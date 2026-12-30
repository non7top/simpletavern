import { DatabaseSync } from 'node:sqlite';
import type { ChatFixture } from '../../shared/replayExport';
import { analyze } from '../../shared/replayMetrics';
import type { ReplayTurn } from '../../shared/replayReport';
import type { Settings } from '../../shared/types';
import type { AddonHost } from '../addons/host';
import { ChatService } from './chat';
import { ContextInfo } from './context';
import { migrate } from './db';
import { WriteFailures } from './failures';
import { SettingsService } from './settings';
import { Store } from './store';

export interface ReplayOptions {
  model: string;
  settings: Pick<Settings, 'baseUrl' | 'apiKey' | 'contextTokens' | 'thinking'> & Partial<Pick<Settings, 'backend' | 'mode' | 'instruct'>>;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  onTurn?: (turn: ReplayTurn, index: number) => void;
}

// No addon adds lore or summaries, so every model is given the same prompt from the chat alone.
const plainHost = {
  commands: () => [],
  tools: () => [],
  beforeGenerate: async () => undefined,
  sections: async () => [],
  transformHistory: async (_context: unknown, history: unknown) => history,
  fit: async (_context: unknown, history: unknown) => history,
  afterGenerate: async () => undefined,
} as unknown as AddonHost;

// Runs the steps of a chat through the app's own ChatService, on a throwaway in-memory library.
export async function runReplay(fixture: ChatFixture, options: ReplayOptions): Promise<ReplayTurn[]> {
  const db = new DatabaseSync(':memory:');
  migrate(db);
  const store = new Store(db);
  const settings = new SettingsService(store);
  settings.save({ ...options.settings, model: options.model, userName: fixture.userName });
  const character = store.createCharacter({ ...fixture.character, initialMessages: fixture.firstMessage ? [{ author: 'ai', content: fixture.firstMessage }] : [] } as never);
  const thread = store.createThread(character.id);
  const chat = new ChatService({ store, host: plainHost, settings, context: new ContextInfo(settings, options.fetchImpl), failures: new WriteFailures(), emit: () => undefined, fetchImpl: options.fetchImpl });
  options.signal?.addEventListener('abort', () => chat.stop(thread.id));
  const nameOf = (characterId: number) => (characterId === -1 ? fixture.userName : characterId === -2 ? 'Narrator' : fixture.character.name);
  const turns: ReplayTurn[] = [];
  try {
    for (const step of fixture.steps) {
      if (options.signal?.aborted) break;
      const before = store.listMessages(thread.id).length;
      const started = Date.now();
      let error = '';
      try {
        await chat.send(thread.id, step);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      if (options.signal?.aborted) break;
      const written = store.listMessages(thread.id).slice(before).at(-1);
      const instruction = /^\/\w+\s+(.*)$/s.exec(step.trim())?.[1]?.trim() ?? '';
      const own = written?.characterId === -1 ? fixture.userName : fixture.character.name;
      const other = written?.characterId === -1 ? fixture.character.name : fixture.userName;
      const turn: ReplayTurn = { step, speaker: written ? nameOf(written.characterId) : '', text: written?.message ?? '', ms: Date.now() - started, error, analysis: written?.message ? analyze(written.message, { instruction, own, other }) : null };
      turns.push(turn);
      options.onTurn?.(turn, turns.length - 1);
    }
  } finally {
    db.close();
  }
  return turns;
}
