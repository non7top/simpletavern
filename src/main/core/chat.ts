import { type Attachment, withAttachments } from '../../shared/attachments';
import { commandHelp, type CommandInfo, CORE_COMMANDS, type ParsedCommand, parseCommands } from '../../shared/commands';
import { checkLength, compileScript, runScript } from '../../shared/script';
import { IMAGE_STATUS, imagePromptsIn, imageTagsFrom, parseImageCommand } from '../../shared/imagePrompt';
import { NATURAL_INSTRUCTION } from '../../shared/imageStyles';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS, limitOr } from '../../shared/limits';
import { memberIds, nextSpeaker, readGroup } from '../../shared/group';
import { BACKENDS, cleanBackend, supportedSampler } from '../../shared/backends';
import { mergeSamplers, samplerInfo } from '../../shared/sampler';
import { GENERATION_KEY, type GenerationInfo, type PromptPart, readGeneration, tokensPerSecond, withParts, withPrompt, withReasoning, withToolCalls } from '../../shared/generation';
import type { Character, ContextUsage, Message, Settings, StreamEvent, Thread } from '../../shared/types';
import { expandMacros, type MacroContext, readVariables } from '../../shared/macros';
import { userNameFor } from '../../shared/names';
import type { ToolRecord } from '../../shared/toolCalls';
import type { ScriptRole } from '../../shared/regexScripts';
import { applyScripts, hasScriptsFor } from './regexRun';
import { fixTypes } from './rows';
import type { ToolSpec } from '../addons/api';
import type { AddonHost } from '../addons/host';
import { captionImages } from './captions';
import type { ContextInfo } from './context';
import type { WriteFailures } from './failures';
import { type ChatMeta, type ChatMsg, chatStream, stripThinking, wireTools } from './llm';
import { assemblePrompt, type GenerationKind, stripSpeakerLabel } from './prompt';
import type { SettingsService } from './settings';
import type { Store } from './store';
import { activeIndex, discardActiveVariant, startNewVariant, switchVariant } from './swipes';
import { estimateTokens } from './tokens';
import { MAX_CALLS_PER_ROUND, MAX_TOOL_ROUNDS, runToolCall, type ToolConfirmer } from './tools';

export interface ChatDeps {
  store: Store;
  host: AddonHost;
  settings: SettingsService;
  context: ContextInfo;
  failures: WriteFailures;
  emit: (channel: string, payload: unknown) => void;
  fetchImpl?: typeof fetch;
}

interface Command {
  kind: GenerationKind;
  instruction: string;
  speaker: (characterId: number) => number;
}

const COMMANDS: Record<string, Command> = {
  ai: { kind: 'ai', instruction: '', speaker: (characterId) => characterId },
  user: { kind: 'user', instruction: '', speaker: () => -1 },
  nar: { kind: 'narrator', instruction: '', speaker: () => -2 },
  sys: { kind: 'narrator', instruction: '', speaker: () => -2 },
};

// A limit of -1 means none: nothing is sent, and a quarter of the context (at most the reserve in Settings) is kept free for the reply.
function replyBudget(character: Character, current: Settings, contextTokens: number): { limit: number | undefined; responseTokens: number } {
  const cardLimit = character.maxTokensPerMessage;
  const limit = current.ignoreCharacterLimits || !(cardLimit > 0) ? undefined : cardLimit;
  const reserve = limitOr(current.unlimitedReplyReserve, CORE_LIMIT_DEFAULTS.unlimitedReplyReserve, CORE_LIMIT_FIELDS[0]);
  return { limit, responseTokens: limit ?? Math.min(Math.floor(contextTokens / 4), reserve) };
}

const cutOffNote = (limit: number | undefined) =>
  `(The model used up ${limit ? `all ${limit} tokens of "Max tokens per message"` : 'the token limit of the server'} while thinking, so the reply was written again with thinking off. This is the thinking that was cut off.)`;
const toolTokens = (tools: ToolSpec[]) => (tools.length ? estimateTokens(JSON.stringify(wireTools(tools))) : 0);
const PLACEHOLDER = /<optional (?:writing )?instruction>/gi;
const MENTION = /^@(.+?)#(\d+)(?=\s|$)\s*/;
const IMAGE_TEMPERATURE = 0.6;
const EMIT_INTERVAL_MS = 40;
const LIVE_RATE_MIN_MS = 300;

export class ChatService {
  private running = new Map<number, AbortController>();
  private drawImage: ((messageId: number, prompt: string) => Promise<void>) | null = null;
  private imageInstruction: (() => Promise<string>) | null = null;
  private stopped = new Set<number>();
  private confirmTool: ToolConfirmer | null = null;
  // Chats with a command line running, between its commands too.
  private scripting = new Set<number>();

  constructor(private deps: ChatDeps) {}

  isGenerating(threadId: number): boolean {
    return this.running.has(threadId) || this.scripting.has(threadId);
  }

  private commandList(): CommandInfo[] {
    const added = this.deps.host.commands().filter((command) => !CORE_COMMANDS.some((core) => core.name === command.name));
    return [...CORE_COMMANDS, ...added];
  }

  setImageDrawer(draw: (messageId: number, prompt: string) => Promise<void>): void {
    this.drawImage = draw;
  }

  setImageInstruction(instruction: () => Promise<string>): void {
    this.imageInstruction = instruction;
  }

  // Without one, tools with side effects are refused.
  setToolConfirmer(confirm: ToolConfirmer): void {
    this.confirmTool = confirm;
  }

  private toolsFor(thread: Thread) {
    return thread.tools === true ? this.deps.host.tools() : [];
  }

  private macrosFor(thread: Thread, speaker?: Character): MacroContext {
    const { store, settings } = this.deps;
    const main = store.getCharacter(thread.characterId);
    const shown = store.listMessages(thread.id).filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '');
    return {
      char: (speaker ?? main)?.name ?? '',
      user: userNameFor(thread, main ?? null, settings.get().userName),
      lastMessage: shown.at(-1)?.message.trim() ?? '',
      input: shown.findLast((message) => message.characterId === -1)?.message.trim() ?? '',
      variables: readVariables(thread),
    };
  }

  // The text of a message that is being stored after the scripts for `place`. A reply the scripts would empty is kept as written.
  private rewrite(place: 'input' | 'output', text: string, role: ScriptRole, thread: Thread, speaker?: Character): string {
    const scripts = this.deps.settings.get().regexScripts;
    if (!hasScriptsFor(scripts, place)) return text;
    const { text: result } = applyScripts(scripts, text, { place, role, depth: 0, chatCharacterId: thread.characterId }, this.macrosFor(thread, speaker));
    return result.trim() === '' && text.trim() !== '' && place === 'output' ? text : result;
  }

  // Stop also skips the pictures not yet drawn; the one being drawn finishes.
  stop(threadId: number): void {
    this.stopped.add(threadId);
    this.running.get(threadId)?.abort();
  }

  // What the next reply in the chat would send, from the same prompt the reply itself is built from.
  async contextUsage(threadId: number): Promise<ContextUsage> {
    const { store, host, settings, context } = this.deps;
    const thread = store.getThread(threadId);
    const character = thread ? store.getCharacter(thread.characterId) : undefined;
    if (!thread || !character) throw new Error('Thread or character not found');
    const current = settings.get();
    const model = current.model || (await context.loadedModel()) || '';
    const contextTokens = await context.tokens(model);
    const { limit, responseTokens } = replyBudget(character, current, contextTokens);
    const messages = store.listMessages(threadId);
    const prompt = await assemblePrompt(host, {
      character,
      thread,
      characters: new Map(store.allCharacters().map((candidate) => [candidate.id, candidate])),
      messages,
      settings: current,
      contextTokens,
      responseTokens,
      kind: 'ai',
      instruction: '',
      reservedTokens: context.config().mode === 'text' ? 0 : toolTokens(this.toolsFor(thread)),
    });
    const lastPromptTokens = [...messages].reverse().map((message) => readGeneration(message.customData)?.promptTokens).find((value) => typeof value === 'number') ?? null;
    return {
      model,
      contextTokens,
      promptTokens: prompt.systemTokens + prompt.historyTokens,
      systemTokens: prompt.systemTokens,
      historyTokens: prompt.historyTokens,
      replyTokens: responseTokens,
      replyLimited: limit !== undefined,
      droppedMessages: prompt.droppedMessages,
      lastPromptTokens,
    };
  }

  swipe(messageId: number, direction: -1 | 1): void {
    const message = this.deps.store.getMessage(messageId);
    if (message && switchVariant(message, direction)) {
      this.deps.store.saveMessage(message);
      this.deps.emit('thread-changed', message.threadId);
    }
  }

  // Plain text is the user's message followed by a reply. A line starting with a command runs it, and the ones piped after it.
  // Returns the text the commands want shown.
  async send(threadId: number, rawText: string, fromAutoReply = false, images: Attachment[] = []): Promise<string[]> {
    const { store, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    if (this.isGenerating(threadId)) throw new Error('A reply is already being written in this thread');
    this.stopped.delete(threadId);
    const stripped = rawText.replace(PLACEHOLDER, '');
    const commands = parseCommands(stripped, this.commandList());
    if (commands) {
      if (images.length) throw new Error('Images go with a plain message, not with a command');
      return this.runCommands(threadId, commands, fromAutoReply);
    }
    if (images.length && thread.withoutUser === true && thread.withoutCharacter === true) throw new Error('This chat has no user, so images cannot be attached');
    const attached = images.length ? { customData: withAttachments({}, images) } : {};

    const text = stripped.trim();
    let kind: GenerationKind = 'ai';
    let instruction = '';
    let speakerId: number | undefined;
    let target: Message;
    if (thread.withoutCharacter === true) {
      // The narrator answers. With no user either, the text is only an instruction, as after /nar.
      kind = 'narrator';
      if (thread.withoutUser === true) instruction = text;
      else if (text || images.length) store.insertMessage(threadId, { characterId: -1, message: this.rewrite('input', text, 'user', thread), ...attached });
      target = store.insertMessage(threadId, { characterId: -2, message: '', name: 'Narrator', instruction: instruction || null });
    } else {
      const typed = text ? this.rewrite('input', text, 'user', thread) : '';
      if (typed || images.length) store.insertMessage(threadId, { characterId: -1, message: typed, ...attached });
      const replier = this.speakerFor(threadId, true, false);
      if (replier === null) {
        emit('thread-changed', threadId);
        return [];
      }
      speakerId = replier;
      target = store.insertMessage(threadId, { characterId: replier, message: '' });
    }
    emit('thread-changed', threadId);
    await this.generate(threadId, target.id, kind, instruction, () => store.deleteMessage(target.id), speakerId);
    if (!fromAutoReply) await this.autoReplies(threadId);
    if (!fromAutoReply && thread.withoutCharacter !== true) await this.groupTurns(threadId, readGroup(thread).turns, false);
    return [];
  }

  // Each command gets the result of the one before. An error or Stop ends the line. A line that does not parse runs nothing.
  private async runCommands(threadId: number, commands: ParsedCommand[], fromAutoReply: boolean): Promise<string[]> {
    const steps = compileScript(commands, this.commandList());
    const shown: string[] = [];
    let last = '';
    let wroteUser = false;
    let pipe = '';
    this.scripting.add(threadId);
    try {
      pipe = await runScript(steps, {
        run: (command, piped) => {
          last = command.name;
          wroteUser ||= command.name === 'user';
          return this.runCommand(threadId, command, piped, shown);
        },
        expand: (text, piped) => this.expandIn(threadId, text, piped),
        // The turn of the event loop lets a Stop arrive during a script that never waits for anything.
        stopped: async () => {
          await new Promise((resolve) => setImmediate(resolve));
          return this.stopped.has(threadId);
        },
      });
    } finally {
      this.scripting.delete(threadId);
    }
    // These two add nothing to the chat, so their result at the end of a line would be lost.
    if (['gen', 'getvar'].includes(last) && pipe) shown.push(pipe);
    if (!fromAutoReply && wroteUser) await this.autoReplies(threadId);
    return shown;
  }

  private expandIn(threadId: number, text: string, pipe: string): string {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    const context = { ...this.macrosFor(thread), pipe };
    const before = JSON.stringify(context.variables);
    const result = checkLength(expandMacros(text, context));
    if (JSON.stringify(context.variables) !== before) {
      Object.values(context.variables ?? {}).forEach(checkLength);
      this.saveVariables(threadId, context.variables ?? {});
    }
    return result;
  }

  private async runCommand(threadId: number, { name, args }: ParsedCommand, pipe: string, shown: string[]): Promise<string> {
    const { store, host, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    const given = checkLength(args ? args.replace(/\{\{pipe\}\}/gi, () => pipe) : pipe);
    // Text used as it is gets its macros now; an instruction keeps them until the prompt is built.
    const expand = (text: string): string => this.expandIn(threadId, text, pipe);
    const newest = () => store.listMessages(threadId).at(-1)?.message ?? '';

    switch (name) {
      case 'ai':
      case 'user':
      case 'nar':
      case 'sys':
        return this.writeMessage(threadId, COMMANDS[name], given);
      case 'image':
        return this.writeImage(threadId, given);
      case 'sendas': {
        const sender = this.senderOf(args);
        const message = expand(sender.rest || pipe).trim();
        if (!message) throw new Error('/sendas needs a text');
        store.insertMessage(threadId, { characterId: sender.characterId, name: sender.name, message });
        store.touchThread(threadId);
        emit('thread-changed', threadId);
        return message;
      }
      case 'continue':
        await this.continueMessage(threadId);
        return newest();
      case 'trigger': {
        const mention = MENTION.exec(args);
        if (args && !mention) throw new Error('/trigger takes @Name#id or nothing');
        if (mention && !store.getCharacter(Number(mention[2]))) throw new Error(`Unknown character ${mention[1]}#${mention[2]}`);
        const speaker = mention ? Number(mention[2]) : thread.withoutCharacter === true ? -2 : (this.speakerFor(threadId, true, true) ?? thread.characterId);
        const target = store.insertMessage(threadId, { characterId: speaker, message: '', name: speaker === -2 ? 'Narrator' : null });
        emit('thread-changed', threadId);
        await this.generate(threadId, target.id, speaker === -2 ? 'narrator' : 'ai', '', () => store.deleteMessage(target.id), speaker === -2 ? undefined : speaker);
        return store.getMessage(target.id)?.message ?? '';
      }
      case 'gen':
        if (!given) throw new Error('/gen needs an instruction');
        return this.generateQuietly(threadId, given);
      case 'echo': {
        const text = expand(args || pipe);
        if (text) shown.push(text);
        return text;
      }
      case 'setvar': {
        const match = /^([^\s{}=]+)(?:\s+([\s\S]*))?$/.exec(args);
        if (!match) throw new Error('/setvar needs a name without spaces, braces or =, then a value');
        const value = expand(match[2] ?? pipe);
        const current = store.getThread(threadId);
        this.saveVariables(threadId, { ...readVariables(current ?? thread), [match[1]]: value });
        return value;
      }
      case 'getvar':
        if (!given) throw new Error('/getvar needs a name');
        return readVariables(thread)[given.trim()] ?? '';
      case 'help': {
        const text = commandHelp(this.commandList());
        shown.push(text);
        return text;
      }
      default:
        return String((await host.runCommand(name, given, { threadId, pipe })) ?? '');
    }
  }

  private saveVariables(threadId: number, variables: Record<string, string>): void {
    const { store, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) return;
    store.saveThread({ ...thread, variables });
    emit('thread-changed', threadId);
  }

  private senderOf(args: string): { characterId: number; name: string | null; rest: string } {
    const { store } = this.deps;
    const mention = MENTION.exec(args);
    if (mention) {
      if (!store.getCharacter(Number(mention[2]))) throw new Error(`Unknown character ${mention[1]}#${mention[2]}`);
      return { characterId: Number(mention[2]), name: null, rest: args.slice(mention[0].length).trim() };
    }
    const named = /^name=(?:"([^"]+)"|(\S+))\s*/i.exec(args);
    if (!named) throw new Error('/sendas needs @Name#id or name="Name" before the text');
    const name = named[1] ?? named[2];
    const matches = store.allCharacters().filter((character) => character.name.toLowerCase() === name.toLowerCase());
    const rest = args.slice(named[0].length).trim();
    return matches.length === 1 ? { characterId: matches[0].id, name: null, rest } : { characterId: -2, name, rest };
  }

  private async writeImage(threadId: number, args: string): Promise<string> {
    const { store, emit } = this.deps;
    const request = parseImageCommand(args);
    const target = store.insertMessage(threadId, { characterId: -2, name: 'Narrator', message: '', hiddenFrom: ['ai'], instruction: request.description || null });
    emit('thread-changed', threadId);
    const instructionText = this.imageInstruction ? await this.imageInstruction() : NATURAL_INSTRUCTION;
    await this.generate(threadId, target.id, 'image', request.description, () => store.deleteMessage(target.id), undefined, { count: request.count, instruction: instructionText });
    await this.drawPrompts(threadId, target.id);
    return store.getMessage(target.id)?.message ?? '';
  }

  // /ai, /user and /nar: one message with an optional instruction.
  private async writeMessage(threadId: number, command: Command, args: string): Promise<string> {
    const { store, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    let instruction = args.trim();
    let speakerId: number | undefined;
    const mention = command.kind === 'ai' ? MENTION.exec(instruction) : null;
    if (mention) {
      if (!store.getCharacter(Number(mention[2]))) throw new Error(`Unknown character ${mention[1]}#${mention[2]}`);
      speakerId = Number(mention[2]);
      instruction = instruction.slice(mention[0].length).trim();
    }
    const speaker = speakerId ?? command.speaker(thread.characterId);
    const target = store.insertMessage(threadId, { characterId: speaker, message: '', name: speaker === -2 ? 'Narrator' : null, instruction: instruction || null });
    emit('thread-changed', threadId);
    await this.generate(threadId, target.id, command.kind, instruction, () => store.deleteMessage(target.id), speakerId);
    return store.getMessage(target.id)?.message ?? '';
  }

  // A reply that is returned and not stored, so no message, summary or memory comes of it.
  private async generateQuietly(threadId: number, instruction: string): Promise<string> {
    const { store, host, settings, context } = this.deps;
    const thread = store.getThread(threadId);
    const character = thread ? store.getCharacter(thread.characterId) : undefined;
    if (!thread || !character) throw new Error('Thread or character not found');
    const current = settings.get();
    const model = current.model || (await context.loadedModel());
    if (!model) throw new Error('No model selected. Open Settings and choose one, or load a model in the server.');
    const contextTokens = await context.tokens(model);
    const { limit, responseTokens } = replyBudget(character, current, contextTokens);
    const controller = new AbortController();
    this.running.set(threadId, controller);
    let written = '';
    try {
      const characters = new Map(store.allCharacters().map((candidate) => [candidate.id, candidate]));
      await this.captionAttached(store.listMessages(threadId), model, controller.signal);
      const prompt = await assemblePrompt(host, { character, thread, characters, messages: store.listMessages(threadId), settings: current, contextTokens, responseTokens, kind: 'ai', instruction });
      await chatStream(
        context.config(),
        { model, messages: prompt.messages, temperature: character.temperature, maxTokens: limit, sampler: mergeSamplers(current.sampler, character.sampler), stop: prompt.stop, reasoningEffort: current.thinking === 'off' ? 'none' : undefined, signal: controller.signal },
        (delta) => {
          written += delta;
        },
        this.deps.fetchImpl,
      );
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      this.running.delete(threadId);
    }
    return stripSpeakerLabel(stripThinking(written));
  }

  private async captionAttached(messages: Message[], mainModel: string, signal: AbortSignal): Promise<void> {
    const { store, settings, context, fetchImpl } = this.deps;
    const current = settings.get();
    if (current.imageAttachMode !== 'caption') return;
    const maxTokens = limitOr(current.imageCaptionTokens, CORE_LIMIT_DEFAULTS.imageCaptionTokens, CORE_LIMIT_FIELDS[4]);
    await captionImages(store, messages, context.config(), { model: current.backgroundModel || mainModel, maxTokens, reasoningEffort: current.thinking === 'off' ? 'none' : undefined, signal }, fetchImpl);
  }

  // The member who writes next by the chat's turn order, or null when nobody does.
  private speakerFor(threadId: number, mustReply: boolean, auto: boolean): number | null {
    const { store } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread || thread.withoutCharacter === true) return null;
    const members = memberIds(thread).flatMap((id) => {
      const member = store.getCharacter(id);
      return member ? [{ id, name: member.name }] : [];
    });
    return nextSpeaker({ members, config: readGroup(thread), messages: store.listMessages(threadId), mustReply, auto });
  }

  // Members keep replying, up to `turns` messages; a turn nobody wants, an error or Stop ends the run.
  private async groupTurns(threadId: number, turns: number, mustReplyFirst: boolean): Promise<void> {
    const { store, emit } = this.deps;
    for (let turn = 0; turn < turns && !this.stopped.has(threadId); turn += 1) {
      const speaker = this.speakerFor(threadId, mustReplyFirst && turn === 0, true);
      if (speaker === null) return;
      const target = store.insertMessage(threadId, { characterId: speaker, message: '' });
      emit('thread-changed', threadId);
      await this.generate(threadId, target.id, 'ai', '', () => store.deleteMessage(target.id), speaker);
    }
  }

  // The Auto button: members write the next messages without a message from the user.
  async autoRun(threadId: number): Promise<void> {
    const thread = this.deps.store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    if (this.isGenerating(threadId)) throw new Error('A reply is already being written in this thread');
    const group = readGroup(thread);
    if (group.order === 'manual') throw new Error('Choose a turn order other than manual in Chat options first.');
    if (group.turns < 1) throw new Error('Set the number of auto turns in Chat options first.');
    this.stopped.delete(threadId);
    await this.groupTurns(threadId, group.turns, true);
  }

  // Shortcuts marked Auto-reply are sent in order after a plain message and its reply, or after a /user message; Stop ends the run.
  private async autoReplies(threadId: number): Promise<void> {
    for (const shortcut of this.deps.store.getThread(threadId)?.shortcutButtons ?? []) {
      if (shortcut.autoReply !== true || this.stopped.has(threadId)) continue;
      await this.send(threadId, shortcut.message, true);
    }
  }

  // Writes another version of the newest message. After a user message, 'reply' writes the character's answer and 'retry' rewrites the user message itself.
  async regenerate(threadId: number, mode: 'retry' | 'reply' = 'reply'): Promise<void> {
    const { store, emit } = this.deps;
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    const last = store.listMessages(threadId).at(-1);
    if (!last || (last.characterId === -1 && mode === 'reply')) {
      const target = store.insertMessage(threadId, { characterId: thread.characterId, message: '' });
      emit('thread-changed', threadId);
      await this.generate(threadId, target.id, 'ai', '', () => store.deleteMessage(target.id));
      return;
    }
    const snapshot = structuredClone(last);
    startNewVariant(last);
    store.saveMessage(last);
    emit('thread-changed', threadId);
    const kind: GenerationKind = last.characterId === -2 ? 'narrator' : last.characterId === -1 ? 'user' : 'ai';
    await this.generate(
      threadId,
      last.id,
      kind,
      last.instruction ?? '',
      () => {
        const current = store.getMessage(last.id);
        if (current) {
          discardActiveVariant(current);
          store.saveMessage(current);
        } else {
          store.insertMessageRow(snapshot);
        }
      },
      last.characterId > 0 ? last.characterId : undefined,
    );
  }

  // Writes more of the newest message, from where it ends, in the same version of it. Stop keeps what was added so far.
  async continueMessage(threadId: number): Promise<void> {
    const { store } = this.deps;
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
    if (!store.getThread(threadId)) throw new Error('Thread not found');
    const last = store.listMessages(threadId).at(-1);
    if (!last || !last.message.trim()) throw new Error('There is no message to continue');
    this.stopped.delete(threadId);
    const original = last.message;
    const kind: GenerationKind = last.characterId === -2 ? 'narrator' : last.characterId === -1 ? 'user' : 'ai';
    await this.generate(
      threadId,
      last.id,
      kind,
      last.instruction ?? '',
      () => {
        const current = store.getMessage(last.id);
        if (current) {
          current.message = original;
          store.saveMessage(current);
        }
      },
      last.characterId > 0 ? last.characterId : undefined,
      undefined,
      original,
    );
  }

  // A failed picture keeps the message, which has a Draw button for each prompt.
  private async drawPrompts(threadId: number, messageId: number): Promise<void> {
    const { store, emit } = this.deps;
    if (!this.drawImage) return;
    let failure: unknown = null;
    for (const prompt of imagePromptsIn(store.getMessage(messageId)?.message ?? '')) {
      if (this.stopped.has(threadId)) break;
      try {
        await this.drawImage(messageId, prompt);
      } catch (error) {
        failure ??= error;
      }
      emit('thread-changed', threadId);
    }
    if (failure) throw new Error(`The image prompts were written, but drawing failed: ${failure instanceof Error ? failure.message : String(failure)}`);
  }

  private async generate(threadId: number, targetId: number, kind: GenerationKind, instruction: string, undo: () => void, speakerId?: number, image?: { count: number; instruction: string }, continueFrom?: string): Promise<void> {
    const { store, host, settings, context, emit, failures } = this.deps;
    const fail = (error: unknown, discard = true): never => {
      if (discard) undo();
      emit('thread-changed', threadId);
      throw error instanceof Error ? error : new Error(String(error));
    };

    const thread = store.getThread(threadId);
    const target = store.getMessage(targetId);
    const character = thread ? store.getCharacter(speakerId ?? thread.characterId) : undefined;
    if (!thread || !target || !character) return fail(new Error('Thread or character not found'));

    const current = settings.get();
    const model = current.model || (await context.loadedModel());
    if (!model) return fail(new Error('No model selected. Open Settings and choose one, or load a model in the server.'));
    const contextTokens = await context.tokens(model);
    const { limit, responseTokens } = replyBudget(character, current, contextTokens);
    const sampler = supportedSampler(current.backend, mergeSamplers(current.sampler, character.sampler));
    const tools = (kind === 'ai' || kind === 'narrator') && continueFrom === undefined ? this.toolsFor(thread) : [];
    if (tools.length && context.config().mode === 'text') {
      return fail(new Error('Tools are on for this chat, but the text-completion mode cannot use them. Turn tools off in Chat options, or use the chat mode in Settings.'));
    }

    const controller = new AbortController();
    this.running.set(threadId, controller);
    let written = continueFrom ?? '';
    let lastEmit = 0;
    let startedAt = Date.now();
    let firstAt: number | null = null;
    let chunks = 0;
    const meta: ChatMeta = {};
    const records: ToolRecord[] = [];
    let rounds = 0;
    // Completion tokens of the rounds that ended in tool calls; undefined once a server leaves one out.
    let roundTokens: number | undefined = 0;
    // Chunks stand in for tokens while streaming; the exact count arrives with the server's usage report.
    const liveRate = (now: number) => (firstAt !== null && chunks > 1 && now - firstAt >= LIVE_RATE_MIN_MS ? ((chunks - 1) * 1000) / (now - firstAt) : null);
    const displayScripts = kind === 'image' ? [] : current.regexScripts;
    const displayMacros = hasScriptsFor(displayScripts, 'display') ? this.macrosFor(thread, character) : null;
    const shownFor = (text: string): string | undefined => {
      if (!displayMacros) return undefined;
      const shown = applyScripts(displayScripts, text, { place: 'display', role: kind === 'user' ? 'user' : kind === 'narrator' ? 'narrator' : 'ai', depth: 0, chatCharacterId: thread.characterId }, displayMacros).text;
      return shown === text ? undefined : shown;
    };
    const emitText = (force: boolean) => {
      const now = Date.now();
      if (!force && now - lastEmit < EMIT_INTERVAL_MS) return;
      lastEmit = now;
      const text = kind === 'image' ? IMAGE_STATUS : written;
      emit('stream', { threadId, messageId: targetId, text, shown: kind === 'image' ? undefined : shownFor(text), reasoning: meta.reasoning ?? '', tokensPerSecond: liveRate(now), ...(records.length ? { toolCalls: records } : {}) } satisfies StreamEvent);
    };

    let failure: unknown = null;
    let usedIds: number[] = [];
    let usedBrief = '';
    let usedParts: PromptPart[] = [];
    let cutOffThought = '';
    try {
      const characters = new Map(store.allCharacters().map((candidate) => [candidate.id, candidate]));
      await host.beforeGenerate({ threadId, messageId: targetId });
      await this.captionAttached(store.listMessages(threadId).filter((message) => message.order < target.order), model, controller.signal);
      const history = store.listMessages(threadId).filter((message) => message.order < target.order && message.id !== targetId);
      const prompt = await assemblePrompt(host, {
        character,
        thread,
        characters,
        messages: history,
        settings: current,
        contextTokens,
        responseTokens,
        kind,
        instruction,
        imageInstruction: image?.instruction,
        continueText: continueFrom,
        // A prefilled speaker label cannot be followed by tool calls.
        allowThinking: current.thinking !== 'off' || tools.length > 0,
        reservedTokens: toolTokens(tools),
      });
      usedIds = prompt.historyIds;
      usedBrief = prompt.brief;
      usedParts = prompt.parts;
      emitText(true);
      startedAt = Date.now();
      // Kept across the retry below, so a tool never runs twice for one reply.
      const convo: ChatMsg[] = [...prompt.messages];
      const attempt = async (reasoningEffort?: 'none') => {
        for (;;) {
          const from = written.length;
          const gap = rounds > 0 && written ? '\n\n' : '';
          let part = '';
          meta.finishReason = null;
          meta.completionTokens = undefined;
          await chatStream(
            context.config(),
            {
              model,
              messages: convo,
              temperature: kind === 'image' ? IMAGE_TEMPERATURE : character.temperature,
              maxTokens: limit,
              sampler,
              stop: prompt.stop,
              reasoningEffort,
              onReasoning: () => emitText(false),
              signal: controller.signal,
              ...(tools.length ? { tools, toolChoice: rounds >= MAX_TOOL_ROUNDS ? ('none' as const) : undefined } : {}),
            },
            (delta) => {
              const now = Date.now();
              firstAt ??= now;
              chunks++;
              written += part ? delta : gap + delta;
              part += delta;
              emitText(false);
            },
            this.deps.fetchImpl,
            meta,
          );
          if (!tools.length) return;
          const calls = meta.toolCalls ?? [];
          // Thinking written inline would otherwise end up in the middle of the reply.
          const inline = rounds > 0 || calls.length ? /^\s*<think>([\s\S]*?)<\/think>\s*/i.exec(part) : null;
          if (inline) {
            meta.reasoning = (meta.reasoning ?? '') + inline[1];
            part = part.slice(inline[0].length);
            written = written.slice(0, from) + (part ? gap + part : '');
          }
          // Calls cut off by the length limit have broken arguments.
          if (!calls.length || rounds >= MAX_TOOL_ROUNDS || meta.finishReason === 'length' || controller.signal.aborted) return;
          rounds++;
          roundTokens = roundTokens === undefined || meta.completionTokens === undefined ? undefined : roundTokens + meta.completionTokens;
          const numbered = calls.map((call, index) => ({ ...call, id: call.id || `call_${rounds}_${index}` }));
          convo.push({ role: 'assistant', content: part, toolCalls: numbered });
          const pausedAt = Date.now();
          for (const [index, call] of numbered.entries()) {
            if (controller.signal.aborted) return;
            if (index >= MAX_CALLS_PER_ROUND) {
              convo.push({ role: 'tool', toolCallId: call.id, content: 'Not run: too many calls at once.' });
              continue;
            }
            const record = await runToolCall(host, tools, call, { threadId, characterId: character.id, chatName: thread.name, signal: controller.signal, confirm: this.confirmTool });
            records.push(record);
            convo.push({ role: 'tool', toolCallId: call.id, content: record.result });
            emitText(true);
          }
          if (controller.signal.aborted) return;
          // The speed is about writing, not about waiting for tools and dialogs.
          const paused = Date.now() - pausedAt;
          startedAt += paused;
          if (firstAt !== null) firstAt += paused;
        }
      };
      await attempt(current.thinking === 'off' ? 'none' : undefined);
      // A reasoning model can spend the whole token budget thinking and send no reply; try once more without thinking.
      if (!stripThinking(written) && meta.finishReason === 'length' && (meta.reasoning?.length ?? 0) > 0 && current.thinking !== 'off' && !controller.signal.aborted) {
        cutOffThought = meta.reasoning ?? '';
        written = continueFrom ?? '';
        chunks = 0;
        firstAt = null;
        meta.reasoning = '';
        startedAt = Date.now();
        await attempt('none');
      }
    } catch (error) {
      if (!controller.signal.aborted) failure = error;
    } finally {
      this.running.delete(threadId);
    }

    const cleaned = kind === 'image' ? imageTagsFrom(stripThinking(written), image?.count ?? 1) : continueFrom !== undefined ? stripThinking(written) : stripSpeakerLabel(stripThinking(written));
    const role: ScriptRole = kind === 'user' ? 'user' : kind === 'narrator' ? 'narrator' : 'ai';
    // A continued message was rewritten when it was first stored, so only the added part is.
    const text =
      kind === 'image' ? cleaned : continueFrom !== undefined && cleaned.startsWith(continueFrom) ? continueFrom + this.rewrite('output', cleaned.slice(continueFrom.length), role, thread, character) : continueFrom !== undefined ? cleaned : this.rewrite('output', cleaned, role, thread, character);
    const thought =
      meta.reasoning?.trim() ||
      /^\s*<think>([\s\S]*?)<\/think>/i.exec(written)?.[1].trim() ||
      (cutOffThought.trim() ? `${cutOffNote(limit)}\n\n${cutOffThought.trim()}` : '');
    if (continueFrom !== undefined && text.trim() === continueFrom.trim()) {
      if (failure) return fail(failure, false);
      emit('thread-changed', threadId);
      if (controller.signal.aborted) return;
      throw new Error(`The model had nothing to add to this message (finish reason: ${meta.finishReason ?? 'none'}).`);
    }
    if (!text) {
      // A tool that ran may have changed something, so its record stays with the empty message.
      const keepThought = thought !== '' || records.length > 0;
      if (keepThought) {
        const saved = store.getMessage(targetId);
        if (saved) {
          saved.customData = withReasoning(saved.customData, saved.variants.length, activeIndex(saved), thought);
          if (records.length) saved.customData = withToolCalls(saved.customData, saved.variants.length, activeIndex(saved), records);
          fixTypes(saved);
          store.saveMessage(saved);
        }
      }
      if (failure) return fail(failure, !keepThought);
      if (!controller.signal.aborted) {
        if (rounds >= MAX_TOOL_ROUNDS && meta.toolCalls) return fail(new Error(`The model kept asking for tools after ${MAX_TOOL_ROUNDS} rounds and wrote no reply.`), !keepThought);
        const thinking = (meta.reasoning?.length ?? 0) > 0 && meta.finishReason === 'length';
        const used = limit ? ` The model used all ${limit} tokens thinking.` : ' The model ran into the length limit of the server while thinking.';
        const hint = !thinking ? ' Try again.' : current.thinking === 'off' ? `${used} Thinking is off in Settings but this model kept going. Raise "Max tokens per message".` : `${used} Raise "Max tokens per message" or turn thinking off in Settings.`;
        return fail(new Error(`The model sent an empty reply (finish reason: ${meta.finishReason ?? 'none'}), so no text was added.${hint}`), !keepThought);
      }
      if (!keepThought) undo();
      emit('thread-changed', threadId);
      return;
    }
    const finishedAt = Date.now();
    const reported = meta.completionTokens === undefined || roundTokens === undefined ? undefined : roundTokens + meta.completionTokens;
    const completionTokens = reported ?? estimateTokens(written);
    const firstTokenMs = firstAt === null ? null : firstAt - startedAt;
    const totalMs = finishedAt - startedAt;
    const info: GenerationInfo = {
      model,
      responseModel: meta.model ?? null,
      temperature: BACKENDS[cleanBackend(current.backend)].temperature ? ((kind === 'image' ? IMAGE_TEMPERATURE : character.temperature) ?? null) : null,
      maxTokens: limit ?? -1,
      sampler: samplerInfo(sampler),
      promptTokens: meta.promptTokens ?? null,
      completionTokens,
      tokensEstimated: reported === undefined,
      firstTokenMs,
      totalMs,
      tokensPerSecond: tokensPerSecond(completionTokens, firstTokenMs, totalMs),
      finishReason: controller.signal.aborted ? 'stopped' : (meta.finishReason ?? null),
      at: finishedAt,
    };
    const persist = () => {
      const saved = store.getMessage(targetId);
      if (!saved) return false;
      const data = { ...(saved.customData && typeof saved.customData === 'object' ? (saved.customData as Record<string, unknown>) : {}), [GENERATION_KEY]: info };
      const withThought = withReasoning(data, saved.variants.length, activeIndex(saved), thought);
      const withBrief = usedBrief ? withPrompt(withThought, saved.variants.length, activeIndex(saved), usedBrief) : withThought;
      saved.customData = withParts(withBrief, saved.variants.length, activeIndex(saved), usedParts);
      if (records.length) saved.customData = withToolCalls(saved.customData, saved.variants.length, activeIndex(saved), records);
      saved.message = text;
      saved.messageIdsUsed = usedIds;
      fixTypes(saved);
      store.saveMessage(saved);
      store.touchThread(threadId);
      return true;
    };
    let stored: boolean;
    try {
      stored = failures.guard(`message:${targetId}`, `Reply in "${thread.name}"`, persist, { messageId: targetId, text });
    } catch (error) {
      emit('thread-changed', threadId);
      throw error;
    }
    if (!stored) return;
    emit('thread-changed', threadId);
    emit('library-changed', null);
    await host.afterGenerate({ threadId, messageId: targetId, contextTokens, responseTokens });
    if (failure) throw failure instanceof Error ? failure : new Error(String(failure));
  }
}
