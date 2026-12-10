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

// A book is named by "id:<bookId>" (a chat's own book) or "url:<address>" (a book with a link).
export const bookKey = (book: { bookId: number; bookUrl: string }): string => (book.bookUrl ? `url:${book.bookUrl}` : `id:${book.bookId}`);

export function linkedBooks(thread: Thread): string[] {
  const value = thread.linkedLoreBooks;
  return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];
}

// Entries of the thread's own lorebook, the character's lorebook URLs and the books linked to this chat.
export function entriesForThread(entries: LoreEntry[], thread: Thread, character: Character): LoreEntry[] {
  const urls = new Set(character.loreBookUrls ?? []);
  const linked = new Set(linkedBooks(thread));
  return entries.filter((entry) => entry.bookId === thread.loreBookId || (entry.bookUrl !== '' && urls.has(entry.bookUrl)) || linked.has(bookKey(entry)));
}

// An entry with no triggers is always included; otherwise any trigger found in the scanned messages selects it.
// Entries without triggers come first, then the ones whose triggers hit most often, then the ones hit in the newest message.
// recent is the scanned messages, oldest first. The result keeps the entry order of the input for equal scores.
export function rankEntries(entries: LoreEntry[], recent: string[]): LoreEntry[] {
  const messages = recent.map((message) => message.toLowerCase());
  const scored = entries.map((entry, index) => {
    if (entry.triggers.length === 0) return { entry, index, hits: Number.MAX_SAFE_INTEGER, newest: messages.length };
    const found = entry.triggers.map((trigger) => messages.findLastIndex((message) => message.includes(trigger.toLowerCase())));
    return { entry, index, hits: found.filter((position) => position >= 0).length, newest: Math.max(-1, ...found) };
  });
  return scored
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.newest - a.newest || a.index - b.index)
    .map((item) => item.entry);
}
