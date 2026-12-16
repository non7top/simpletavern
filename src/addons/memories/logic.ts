import type { ChatMsg } from '../../main/core/llm';
import { estimateTokens } from '../../main/core/tokens';
import { rankBySimilarity } from '../embeddings/logic';

export interface Note {
  id: number;
  messageId: number;
  text: string;
  vector: number[];
}

export const MEMORY_PROMPT =
  'Read the conversation segment below and write short memory notes about what should be remembered later: ' +
  'facts, events, promises, relationships, places and changes. One note per line, each one self-contained and under 40 words, ' +
  'naming who or what it is about. At most 6 lines. No numbering, no commentary. If nothing is worth remembering, write nothing.';

const MAX_NOTE_CHARS = 400;
const MAX_NOTES = 6;

export function memoryMessages(segment: { name: string; content: string }[]): ChatMsg[] {
  return [
    { role: 'system', content: MEMORY_PROMPT },
    { role: 'user', content: segment.map((message) => `${message.name}: ${message.content}`).join('\n\n') },
  ];
}

// The notes in a model's reply: one per line, list marks removed, empty and repeated lines dropped.
export function parseNotes(reply: string): string[] {
  const seen = new Set<string>();
  const notes: string[] = [];
  for (const line of reply.split('\n')) {
    const text = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim().slice(0, MAX_NOTE_CHARS);
    if (!text || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    notes.push(text);
    if (notes.length >= MAX_NOTES) break;
  }
  return notes;
}

// The notes closest in meaning to the query that fit the token budget, best first.
export function pickNotes(notes: Note[], query: number[], options: { limit: number; min: number; tokens: number }): Note[] {
  const picked: Note[] = [];
  let used = 0;
  for (const { item } of rankBySimilarity(query, notes.map((note) => ({ item: note, vector: note.vector })), { limit: options.limit, min: options.min })) {
    const cost = estimateTokens(item.text);
    if (used + cost > options.tokens) continue;
    used += cost;
    picked.push(item);
  }
  return picked;
}

// The unnoted messages to write notes for, or none while fewer than `every` are waiting.
export function pendingSegment<T extends { id: number }>(history: T[], lastNotedId: number, every: number, chunk: number): T[] {
  const pending = history.filter((message) => message.id > lastNotedId);
  return pending.length >= Math.max(every, 1) ? pending.slice(0, Math.max(chunk, 1)) : [];
}
