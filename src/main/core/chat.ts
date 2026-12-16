import { COMMAND_PATTERN } from '../../shared/commands';
import { IMAGE_STATUS, imagePromptsIn, imageTagsFrom, parseImageCommand } from '../../shared/imagePrompt';
import { NATURAL_INSTRUCTION } from '../../shared/imageStyles';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS, limitOr } from '../../shared/limits';
import { memberIds, nextSpeaker, readGroup } from '../../shared/group';
import { mergeSamplers, samplerInfo } from '../../shared/sampler';
import { GENERATION_KEY, type GenerationInfo, readGeneration, tokensPerSecond, withPrompt, withReasoning } from '../../shared/generation';
import type { Character, ContextUsage, Message, Settings, StreamEvent, Thread } from '../../shared/types';
import { type MacroContext, readVariables } from '../../shared/macros';
import { userNameFor } from '../../shared/names';
import type { ScriptRole } from '../../shared/regexScripts';
import { applyScripts, hasScriptsFor } from './regexRun';
import { fixTypes } from './rows';
import type { AddonHost } from '../addons/host';
import type { ContextInfo } from './context';
import type { WriteFailures } from './failures';
import { type ChatMeta, chatStream, stripThinking } from './llm';
import { assemblePrompt, type GenerationKind, stripSpeakerLabel } from './prompt';
import type { SettingsService } from './settings';
import type { Store } from './store';
import { activeIndex, discardActiveVariant, startNewVariant, switchVariant } from './swipes';
import { estimateTokens } from './tokens';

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

  constructor(private deps: ChatDeps) {}

  isGenerating(threadId: number): boolean {
    return this.running.has(threadId);
  }

  setImageDrawer(draw: (messageId: number, prompt: string) => Promise<void>): void {
    this.drawImage = draw;
  }

  setImageInstruction(instruction: () => Promise<string>): void {
    this.imageInstruction = instruction;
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

  // Plain text is the user's message followed by a reply. /ai, /user and /nar write one message with an optional instruction.
  async send(threadId: number, rawText: string, fromAutoReply = false): Promise<void> {
    const { store, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
    this.stopped.delete(threadId);
    const stripped = rawText.replace(PLACEHOLDER, '');
    const text = stripped.trim();
    const match = COMMAND_PATTERN.exec(stripped.trimStart());
    const imageCommand = match && match[1].toLowerCase() === 'image' ? parseImageCommand(match[2]) : null;
    if (imageCommand) {
      const target = store.insertMessage(threadId, { characterId: -2, name: 'Narrator', message: '', hiddenFrom: ['ai'], instruction: imageCommand.description || null });
      emit('thread-changed', threadId);
      const instructionText = this.imageInstruction ? await this.imageInstruction() : NATURAL_INSTRUCTION;
      await this.generate(threadId, target.id, 'image', imageCommand.description, () => store.deleteMessage(target.id), undefined, { count: imageCommand.count, instruction: instructionText });
      await this.drawPrompts(threadId, target.id);
      return;
    }

    const command = match ? COMMANDS[match[1].toLowerCase()] : undefined;
    if (match && !command) throw new Error(`Unknown command /${match[1]}`);
    let target: Message;
    let kind: GenerationKind = 'ai';
    let instruction = '';
    let speakerId: number | undefined;
    if (command && match) {
      kind = command.kind;
      instruction = match[2].trim();
      const mention = kind === 'ai' ? MENTION.exec(instruction) : null;
      if (mention) {
        if (!store.getCharacter(Number(mention[2]))) throw new Error(`Unknown character ${mention[1]}#${mention[2]}`);
        speakerId = Number(mention[2]);
        instruction = instruction.slice(mention[0].length).trim();
      }
      const speaker = speakerId ?? command.speaker(thread.characterId);
      target = store.insertMessage(threadId, {
        characterId: speaker,
        message: '',
        name: speaker === -2 ? 'Narrator' : null,
        instruction: instruction || null,
      });
    } else if (thread.withoutCharacter === true) {
      // The narrator answers. With no user either, the text is only an instruction, as after /nar.
      kind = 'narrator';
      if (thread.withoutUser === true) instruction = text;
      else if (text) store.insertMessage(threadId, { characterId: -1, message: this.rewrite('input', text, 'user', thread) });
      target = store.insertMessage(threadId, { characterId: -2, message: '', name: 'Narrator', instruction: instruction || null });
    } else {
      const typed = text ? this.rewrite('input', text, 'user', thread) : '';
      if (typed) store.insertMessage(threadId, { characterId: -1, message: typed });
      const replier = this.speakerFor(threadId, true, false);
      if (replier === null) {
        emit('thread-changed', threadId);
        return;
      }
      speakerId = replier;
      target = store.insertMessage(threadId, { characterId: replier, message: '' });
    }
    emit('thread-changed', threadId);
    await this.generate(
      threadId,
      target.id,
      kind,
      instruction,
      () => {
        store.deleteMessage(target.id);
      },
      speakerId,
    );
    if (!fromAutoReply && (!command || kind === 'user')) await this.autoReplies(threadId);
    if (!fromAutoReply && !command && thread.withoutCharacter !== true) await this.groupTurns(threadId, readGroup(thread).turns, false);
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
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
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
    const sampler = mergeSamplers(current.sampler, character.sampler);

    const controller = new AbortController();
    this.running.set(threadId, controller);
    let written = continueFrom ?? '';
    let lastEmit = 0;
    let startedAt = Date.now();
    let firstAt: number | null = null;
    let chunks = 0;
    const meta: ChatMeta = {};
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
      emit('stream', { threadId, messageId: targetId, text, shown: kind === 'image' ? undefined : shownFor(text), reasoning: meta.reasoning ?? '', tokensPerSecond: liveRate(now) } satisfies StreamEvent);
    };

    let failure: unknown = null;
    let usedIds: number[] = [];
    let usedBrief = '';
    let cutOffThought = '';
    try {
      const characters = new Map(store.allCharacters().map((candidate) => [candidate.id, candidate]));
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
        allowThinking: current.thinking !== 'off',
      });
      usedIds = prompt.historyIds;
      usedBrief = prompt.brief;
      emitText(true);
      startedAt = Date.now();
      const attempt = (reasoningEffort?: 'none') =>
        chatStream(
          context.config(),
          { model, messages: prompt.messages, temperature: kind === 'image' ? IMAGE_TEMPERATURE : character.temperature, maxTokens: limit, sampler, stop: prompt.stop, reasoningEffort, onReasoning: () => emitText(false), signal: controller.signal },
          (delta) => {
            const now = Date.now();
            firstAt ??= now;
            chunks++;
            written += delta;
            emitText(false);
          },
          this.deps.fetchImpl,
          meta,
        );
      await attempt(current.thinking === 'off' ? 'none' : undefined);
      // A reasoning model can spend the whole token budget thinking and send no reply; try once more without thinking.
      if (!stripThinking(written) && meta.finishReason === 'length' && (meta.reasoning?.length ?? 0) > 0 && current.thinking !== 'off' && !controller.signal.aborted) {
        cutOffThought = meta.reasoning ?? '';
        written = continueFrom ?? '';
        chunks = 0;
        firstAt = null;
        meta.reasoning = '';
        meta.finishReason = null;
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
      const keepThought = thought !== '';
      if (keepThought) {
        const saved = store.getMessage(targetId);
        if (saved) {
          saved.customData = withReasoning(saved.customData, saved.variants.length, activeIndex(saved), thought);
          fixTypes(saved);
          store.saveMessage(saved);
        }
      }
      if (failure) return fail(failure, !keepThought);
      if (!controller.signal.aborted) {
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
    const completionTokens = meta.completionTokens ?? estimateTokens(written);
    const firstTokenMs = firstAt === null ? null : firstAt - startedAt;
    const totalMs = finishedAt - startedAt;
    const info: GenerationInfo = {
      model,
      responseModel: meta.model ?? null,
      temperature: (kind === 'image' ? IMAGE_TEMPERATURE : character.temperature) ?? null,
      maxTokens: limit ?? -1,
      sampler: samplerInfo(sampler),
      promptTokens: meta.promptTokens ?? null,
      completionTokens,
      tokensEstimated: meta.completionTokens === undefined,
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
      saved.customData = usedBrief ? withPrompt(withThought, saved.variants.length, activeIndex(saved), usedBrief) : withThought;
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
