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
