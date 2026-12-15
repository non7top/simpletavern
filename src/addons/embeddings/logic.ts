import { createHash } from 'node:crypto';

export const textKey = (model: string, text: string): string => createHash('sha256').update(`${model}\n${text}`).digest('hex');

export function cosine(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index] * b[index];
    normA += a[index] * a[index];
    normB += b[index] * b[index];
  }
  return normA === 0 || normB === 0 ? 0 : dot / Math.sqrt(normA * normB);
}

export interface Scored<T> {
  item: T;
  score: number;
}

// The items most similar to the query, best first, with at least `min` similarity.
export function rankBySimilarity<T>(query: number[], items: { item: T; vector: number[] }[], options: { limit: number; min: number }): Scored<T>[] {
  return items
    .map(({ item, vector }) => ({ item, score: cosine(query, vector) }))
    .filter((scored) => scored.score >= options.min)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(options.limit, 0));
}
