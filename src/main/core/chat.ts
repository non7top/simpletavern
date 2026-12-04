import { GENERATION_KEY, type GenerationInfo, tokensPerSecond } from '../../shared/generation';
import type { Message, StreamEvent } from '../../shared/types';
import { fixTypes } from './rows';
import type { AddonHost } from '../addons/host';
import type { ContextInfo } from './context';
import type { WriteFailures } from './failures';
import { type ChatMeta, chatStream } from './llm';
import { assemblePrompt, type GenerationKind } from './prompt';
import type { SettingsService } from './settings';
import type { Store } from './store';
import { discardActiveVariant, startNewVariant, switchVariant } from './swipes';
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

const PLACEHOLDER = /<optional (?:writing )?instruction>/gi;
const MENTION = /^@(.+?)#(\d+)(?=\s|$)\s*/;
const EMIT_INTERVAL_MS = 40;
const LIVE_RATE_MIN_MS = 300;

const stripThinking = (text: string) => text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '').trim();

export class ChatService {
  private running = new Map<number, AbortController>();

  constructor(private deps: ChatDeps) {}

  isGenerating(threadId: number): boolean {
    return this.running.has(threadId);
  }

  stop(threadId: number): void {
    this.running.get(threadId)?.abort();
  }

  swipe(messageId: number, direction: -1 | 1): void {
    const message = this.deps.store.getMessage(messageId);
    if (message && switchVariant(message, direction)) {
      this.deps.store.saveMessage(message);
      this.deps.emit('thread-changed', message.threadId);
    }
  }

  // Plain text is the user's message followed by a reply. /ai, /user and /nar write one message with an optional instruction.
  async send(threadId: number, rawText: string): Promise<void> {
    const { store, emit } = this.deps;
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
    const stripped = rawText.replace(PLACEHOLDER, '');
    const text = stripped.trim();
    // A command needs whitespace after its name, so a bare "/nar" is an ordinary message, as in Perchance.
    const match = /^\/(\w+)[ \t]([\s\S]*)$/.exec(stripped.trimStart());
    if (match && match[1].toLowerCase() === 'image') throw new Error('Image generation is not supported');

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
    } else {
      if (text) store.insertMessage(threadId, { characterId: -1, message: text });
      target = store.insertMessage(threadId, { characterId: thread.characterId, message: '' });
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
  }

  // Writes another version of the newest message, or a reply if the newest message is the user's.
  async regenerate(threadId: number): Promise<void> {
    const { store, emit } = this.deps;
    if (this.running.has(threadId)) throw new Error('A reply is already being written in this thread');
    const thread = store.getThread(threadId);
    if (!thread) throw new Error('Thread not found');
    const last = store.listMessages(threadId).at(-1);
    if (!last || last.characterId === -1) {
      const target = store.insertMessage(threadId, { characterId: thread.characterId, message: '' });
      emit('thread-changed', threadId);
      await this.generate(threadId, target.id, 'ai', '', () => store.deleteMessage(target.id));
      return;
    }
    const snapshot = structuredClone(last);
    startNewVariant(last);
    store.saveMessage(last);
    emit('thread-changed', threadId);
    const kind: GenerationKind = last.characterId === -2 ? 'narrator' : 'ai';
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

  private async generate(threadId: number, targetId: number, kind: GenerationKind, instruction: string, undo: () => void, speakerId?: number): Promise<void> {
    const { store, host, settings, context, emit, failures } = this.deps;
    const fail = (error: unknown): never => {
      undo();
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
    const responseTokens = character.maxTokensPerMessage || 500;

    const controller = new AbortController();
    this.running.set(threadId, controller);
    let written = '';
    let lastEmit = 0;
    let startedAt = Date.now();
    let firstAt: number | null = null;
    let chunks = 0;
    const meta: ChatMeta = {};
    // Chunks stand in for tokens while streaming; the exact count arrives with the server's usage report.
    const liveRate = (now: number) => (firstAt !== null && chunks > 1 && now - firstAt >= LIVE_RATE_MIN_MS ? ((chunks - 1) * 1000) / (now - firstAt) : null);
    const emitText = (force: boolean) => {
      const now = Date.now();
      if (!force && now - lastEmit < EMIT_INTERVAL_MS) return;
      lastEmit = now;
      emit('stream', { threadId, messageId: targetId, text: written, tokensPerSecond: liveRate(now) } satisfies StreamEvent);
    };

    let failure: unknown = null;
    let usedIds: number[] = [];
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
      });
      usedIds = prompt.historyIds;
      emitText(true);
      startedAt = Date.now();
      await chatStream(
        context.config(),
        { model, messages: prompt.messages, temperature: character.temperature, maxTokens: responseTokens, signal: controller.signal },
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
    } catch (error) {
      if (!controller.signal.aborted) failure = error;
    } finally {
      this.running.delete(threadId);
    }

    const text = stripThinking(written);
    if (!text) {
      if (failure) return fail(failure);
      undo();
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
      temperature: character.temperature ?? null,
      maxTokens: responseTokens,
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
      saved.customData = { ...(saved.customData && typeof saved.customData === 'object' ? (saved.customData as Record<string, unknown>) : {}), [GENERATION_KEY]: info };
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
