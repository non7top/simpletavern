import { estimateTokens } from '../../main/core/tokens';

export interface RecallHit {
  itemId: string;
  text: string;
  score: number;
}

// The hits that fit the token budget, then in the order they were written (message ids grow with time).
export function pickRecall(hits: RecallHit[], skip: Set<string>, options: { limit: number; tokens: number }): RecallHit[] {
  const chosen: RecallHit[] = [];
  let tokens = 0;
  const seen = new Set<string>();
  for (const hit of hits) {
    if (chosen.length >= options.limit) break;
    if (skip.has(hit.itemId) || seen.has(hit.itemId)) continue;
    const cost = estimateTokens(hit.text);
    if (tokens + cost > options.tokens) continue;
    tokens += cost;
    seen.add(hit.itemId);
    chosen.push(hit);
  }
  return chosen.sort((a, b) => Number(a.itemId) - Number(b.itemId));
}
