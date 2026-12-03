import type { Character, Thread } from '../../shared/types';

export interface LoreEntry {
  id: number;
  bookId: number;
  bookUrl: string;
  text: string;
  triggers: string[];
}

export function parseLore(row: Record<string, unknown>): LoreEntry | null {
  if (typeof row.text !== 'string' || !row.text.trim()) return null;
  return {
    id: Number(row.id),
    bookId: Number(row.bookId ?? 0),
    bookUrl: typeof row.bookUrl === 'string' ? row.bookUrl : '',
    text: row.text.trim(),
    triggers: Array.isArray(row.triggers) ? row.triggers.filter((trigger): trigger is string => typeof trigger === 'string' && trigger.trim() !== '') : [],
  };
}

// Entries that belong to the thread's lorebook or to one of the character's lorebook URLs.
export function entriesForThread(entries: LoreEntry[], thread: Thread, character: Character): LoreEntry[] {
  const urls = new Set(character.loreBookUrls ?? []);
  return entries.filter((entry) => entry.bookId === thread.loreBookId || (entry.bookUrl !== '' && urls.has(entry.bookUrl)));
}

// An entry with no triggers is always included; otherwise any trigger found in the recent text selects it.
export function matchEntries(entries: LoreEntry[], recentText: string): LoreEntry[] {
  const text = recentText.toLowerCase();
  return entries.filter((entry) => entry.triggers.length === 0 || entry.triggers.some((trigger) => text.includes(trigger.toLowerCase())));
}
