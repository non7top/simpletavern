import { describe, expect, it } from 'vitest';
import { cosine, rankBySimilarity, textKey } from './logic';

describe('embeddings logic', () => {
  it('measures the angle between vectors and treats unusable ones as unrelated', () => {
    expect(cosine([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosine([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosine([1, 1], [-1, -1])).toBeCloseTo(-1);
    expect(cosine([1, 2], [1])).toBe(0);
    expect(cosine([0, 0], [1, 1])).toBe(0);
    expect(cosine([], [])).toBe(0);
  });

  it('ranks by similarity, drops weak matches and keeps the best few', () => {
    const items = [
      { item: 'far', vector: [0, 1] },
      { item: 'near', vector: [1, 0.1] },
      { item: 'same', vector: [1, 0] },
      { item: 'ok', vector: [1, 1] },
    ];
    expect(rankBySimilarity([1, 0], items, { limit: 10, min: 0.5 }).map((scored) => scored.item)).toEqual(['same', 'near', 'ok']);
    expect(rankBySimilarity([1, 0], items, { limit: 2, min: 0 }).map((scored) => scored.item)).toEqual(['same', 'near']);
    expect(rankBySimilarity([1, 0], items, { limit: 0, min: 0 })).toEqual([]);
  });

  it('keys a cache entry by the model and the text', () => {
    expect(textKey('m', 'a')).toBe(textKey('m', 'a'));
    expect(textKey('m', 'a')).not.toBe(textKey('n', 'a'));
    expect(textKey('m', 'a')).not.toBe(textKey('m', 'b'));
  });
});
