import type { Message } from '../../shared/types';

export interface SummaryEntry {
  messageId: number;
  order: number;
  level: number;
  text: string;
}

export function collectSummaries(messages: Message[]): SummaryEntry[] {
  const entries: SummaryEntry[] = [];
  for (const message of messages) {
    for (const [level, text] of Object.entries(message.summariesEndingHere ?? {})) {
      if (typeof text === 'string' && text.trim()) entries.push({ messageId: message.id, order: message.order, level: Number(level), text: text.trim() });
    }
  }
  return entries.sort((a, b) => a.order - b.order || a.level - b.level);
}

// A summary at level N covers everything up to its message, so lower levels ending at or before it are redundant.
export function effectiveSummaries(entries: SummaryEntry[]): SummaryEntry[] {
  return entries.filter((entry) => !entries.some((other) => other.level > entry.level && other.order >= entry.order));
}

export function coveredUpTo(effective: SummaryEntry[]): number {
  return effective.reduce((max, entry) => Math.max(max, entry.order), -1);
}

export interface Candidate {
  id: number;
  order: number;
  tokens: number;
}

// The oldest uncovered messages, leaving the newest keepRecent alone and stopping near chunkTokens.
export function pickChunk(uncovered: Candidate[], keepRecent: number, chunkTokens: number, minMessages: number): Candidate[] {
  const eligible = uncovered.slice(0, Math.max(uncovered.length - keepRecent, 0));
  const chunk: Candidate[] = [];
  let used = 0;
  for (const message of eligible) {
    if (chunk.length >= minMessages && used + message.tokens > chunkTokens) break;
    chunk.push(message);
    used += message.tokens;
  }
  return chunk.length >= minMessages ? chunk : [];
}

// Level-1 summaries newer than the newest level-2 one, once there are enough to fold into level 2.
export function pendingForNextLevel(entries: SummaryEntry[], level: number, threshold: number): SummaryEntry[] {
  const upper = entries.filter((entry) => entry.level === level + 1);
  const covered = upper.reduce((max, entry) => Math.max(max, entry.order), -1);
  const pending = entries.filter((entry) => entry.level === level && entry.order > covered);
  return pending.length >= threshold ? pending : [];
}
