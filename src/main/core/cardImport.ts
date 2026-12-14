import { randomUUID } from 'node:crypto';
import type { Character, NewCharacter } from '../../shared/types';
import { inTransaction } from './db';
import type { Store } from './store';

export interface CardLoreEntry {
  text: string;
  triggers: string[];
}

// Entries of the card's embedded lorebook that can be used: enabled, with text. "Always on" entries get no triggers.
export function loreEntriesFromCard(character: NewCharacter): CardLoreEntry[] {
  const book = (character.importedCard as { characterBook?: { entries?: unknown } } | undefined)?.characterBook;
  const list = Array.isArray(book?.entries) ? book.entries : book?.entries && typeof book.entries === 'object' ? Object.values(book.entries) : [];
  return list.flatMap((item): CardLoreEntry[] => {
    if (typeof item !== 'object' || item === null) return [];
    const entry = item as Record<string, unknown>;
    const text = typeof entry.content === 'string' ? entry.content.trim() : '';
    if (!text || entry.enabled === false) return [];
    const keys = Array.isArray(entry.keys) ? entry.keys : Array.isArray(entry.key) ? entry.key : [];
    const triggers = keys.flatMap((key) => (typeof key === 'string' && key.trim() ? [key.trim()] : []));
    const constant = entry.constant === true;
    if (!constant && triggers.length === 0) return [];
    return [{ text, triggers: constant ? [] : triggers }];
  });
}

// The character, plus its embedded lorebook as lore rows under a book address that only this character lists.
export function createImportedCharacter(store: Store, fields: NewCharacter): Character {
  const entries = loreEntriesFromCard(fields);
  if (!entries.length) return store.createCharacter(fields);
  const bookUrl = `simpletavern-card:${randomUUID()}`;
  return inTransaction(store.db, () => {
    const created = store.createCharacter({ ...fields, loreBookUrls: [...((fields.loreBookUrls as string[] | undefined) ?? []), bookUrl] });
    let id = store.rawRows('lore').reduce((max, { row }) => Math.max(max, Number(row.id) || 0), 0);
    for (const entry of entries) {
      id += 1;
      store.insertRawRow('lore', { id, bookId: 0, bookUrl, text: entry.text, triggers: entry.triggers, embeddings: {}, $types: { triggers: 'arrayNonindexKeys' } });
    }
    return created;
  });
}
