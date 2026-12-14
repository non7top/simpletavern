import { describe, expect, it } from 'vitest';
import type { Character, Message } from '../../shared/types';
import type { AddonContext, HistoryMessage, PromptContext } from '../../main/addons/api';
import { summaries } from './index';

const hooks = summaries.register({ ipc: { handle: () => undefined } } as unknown as AddonContext) ?? {};

const message = (order: number, summary?: string) =>
  ({ id: order, order, threadId: 1, summariesEndingHere: summary ? { '1': summary } : null }) as unknown as Message;
const history = [1, 2, 3].map((order) => ({ id: order, order, role: 'user', content: 'x', tokens: 1 }) as unknown as HistoryMessage);
const promptFor = (method: string) =>
  ({ character: { fitMessagesInContextMethod: method } as Character, messages: [message(1), message(2, 'The story so far.'), message(3)] }) as unknown as PromptContext;

describe('summaries addon per character', () => {
  it('uses stored summaries when the character summarizes old messages', async () => {
    expect(await hooks.promptSections?.(promptFor('summarizeOld'))).toHaveLength(1);
    expect((await hooks.transformHistory?.(promptFor('summarizeOld'), history))?.map((entry) => entry.order)).toEqual([3]);
  });

  it('ignores stored summaries when the character ignores old messages', async () => {
    expect(await hooks.promptSections?.(promptFor('dropOld'))).toEqual([]);
    expect(await hooks.transformHistory?.(promptFor('dropOld'), history)).toEqual(history);
  });
});

describe('Summarize now', () => {
  const press = (count: number, enqueue: () => boolean = () => true) => {
    const handlers = new Map<string, (args: unknown) => unknown>();
    const messages = Array.from({ length: count }, (_, index) => ({ id: index + 1, order: index, threadId: 1, characterId: 1, message: `line ${index}`, name: null, hiddenFrom: [], summariesEndingHere: null }));
    const context = {
      ipc: { handle: (verb: string, handler: (args: unknown) => unknown) => handlers.set(verb, handler) },
      store: {
        getThread: () => ({ id: 1, characterId: 1 }),
        getCharacter: () => ({ id: 1, name: 'Mara' }),
        allCharacters: () => [{ id: 1, name: 'Mara' }],
        listMessages: () => messages,
      },
      settings: { get: (defaults: unknown) => defaults, all: () => ({ userName: 'Sam' }) },
      jobs: { enqueue },
    } as unknown as AddonContext;
    summaries.register(context);
    return handlers.get('summarizeNow')?.({ threadId: 1 }) as { started: boolean; reason: string };
  };

  it('says why when the chat is too short to summarize', () => {
    const result = press(5);
    expect(result.started).toBe(false);
    expect(result.reason).toContain('Nothing to summarize yet: 5 messages are not summarized');
    expect(result.reason).toContain('the newest 6 are always kept');
  });

  it('starts a job when enough old messages exist', () => {
    expect(press(10)).toEqual({ started: true, reason: '' });
  });

  it('says so when a summary of the chat is already queued', () => {
    const result = press(10, () => false);
    expect(result.started).toBe(false);
    expect(result.reason).toContain('already being written');
  });
});
