import { describe, expect, it } from 'vitest';
import { pickRecall } from './logic';

const hit = (itemId: string, text: string, score = 0.5) => ({ itemId, text, score });

describe('pickRecall', () => {
  it('skips the newest messages and repeats, keeps the best first within the limit, and returns them oldest first', () => {
    const hits = [hit('9', 'in the prompt'), hit('5', 'best'), hit('5', 'best again'), hit('2', 'second'), hit('7', 'third')];
    const picked = pickRecall(hits, new Set(['9']), { limit: 2, tokens: 1000 });
    expect(picked.map((entry) => entry.itemId)).toEqual(['2', '5']);
  });

  it('skips a message that does not fit the budget and keeps looking', () => {
    const hits = [hit('1', 'x'.repeat(4000)), hit('2', 'short')];
    expect(pickRecall(hits, new Set(), { limit: 5, tokens: 50 }).map((entry) => entry.itemId)).toEqual(['2']);
  });
});
