import { describe, expect, it } from 'vitest';
import type { Message } from '../../shared/types';
import { newMessageRow } from '../../main/core/rows';
import { collectSummaries, coveredUpTo, effectiveSummaries, pendingForNextLevel, pickChunk } from './logic';

const msg = (id: number, summaries: Record<string, string> | null = null): Message =>
  newMessageRow({ threadId: 1, characterId: 1, message: 'x', summariesEndingHere: summaries }, id, id, 0);

describe('summary logic', () => {
  const messages = [
    msg(1),
    msg(2, { '1': 'a' }),
    msg(4, { '1': 'b' }),
    msg(6, { '1': 'c', '2': 'AB C' }),
    msg(8, { '1': 'd' }),
  ];

  it('drops lower levels covered by a higher one', () => {
    const effective = effectiveSummaries(collectSummaries(messages));
    expect(effective.map((entry) => [entry.order, entry.level])).toEqual([[6, 2], [8, 1]]);
    expect(coveredUpTo(effective)).toBe(8);
  });

  it('reports nothing covered without summaries', () => {
    expect(coveredUpTo(effectiveSummaries(collectSummaries([msg(1)])))).toBe(-1);
  });

  it('picks the oldest chunk and leaves recent messages', () => {
    const candidates = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => ({ id, order: id, tokens: 100 }));
    expect(pickChunk(candidates, 2, 250, 2).map((c) => c.id)).toEqual([1, 2]);
    expect(pickChunk(candidates, 7, 250, 2)).toEqual([]);
  });

  it('finds level-1 summaries waiting to be folded into level 2', () => {
    const entries = collectSummaries(messages);
    expect(pendingForNextLevel(entries, 1, 1).map((entry) => entry.order)).toEqual([8]);
    expect(pendingForNextLevel(entries, 1, 2)).toEqual([]);
    const flat = collectSummaries([msg(2, { '1': 'a' }), msg(4, { '1': 'b' }), msg(6, { '1': 'c' })]);
    expect(pendingForNextLevel(flat, 1, 3).map((entry) => entry.order)).toEqual([2, 4, 6]);
  });
});
