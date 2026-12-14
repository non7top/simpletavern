import { describe, expect, it } from 'vitest';
import { entriesForThread, parseLore } from '../../addons/lorebook/logic';
import { memoryStore } from '../../test/fixture';
import { characterFromCard } from './characterCard';
import { createImportedCharacter, loreEntriesFromCard } from './cardImport';

const withBook = (entries: unknown) => characterFromCard({ spec: 'chara_card_v2', spec_version: '2.0', data: { name: 'Mira', description: 'D', character_book: { entries } } });

describe('loreEntriesFromCard', () => {
  it('keeps enabled entries with text, and entries that are always on', () => {
    const character = withBook([
      { keys: ['engine', ' hull '], content: 'Old engine.', enabled: true },
      { keys: [], content: 'Always known.', constant: true },
      { keys: ['x'], content: 'Switched off.', enabled: false },
      { keys: ['y'], content: '   ' },
      { keys: [], content: 'Never fires.' },
    ]);
    expect(loreEntriesFromCard(character)).toEqual([
      { text: 'Old engine.', triggers: ['engine', 'hull'] },
      { text: 'Always known.', triggers: [] },
    ]);
  });

  it('reads entries keyed by number, and a card without a book', () => {
    expect(loreEntriesFromCard(withBook({ 0: { key: ['a'], content: 'A.' } }))).toEqual([{ text: 'A.', triggers: ['a'] }]);
    expect(loreEntriesFromCard(characterFromCard({ name: 'Plain' }))).toEqual([]);
  });
});

describe('createImportedCharacter', () => {
  it('stores the book as lore rows the character uses in every chat', () => {
    const store = memoryStore();
    const created = createImportedCharacter(store, withBook([{ keys: ['engine'], content: 'Old engine.' }, { keys: ['hull'], content: 'Cracked hull.' }]));
    expect(created.loreBookUrls).toHaveLength(1);
    const url = created.loreBookUrls[0];
    expect(url.startsWith('simpletavern-card:')).toBe(true);

    const rows = store.rawRows('lore').flatMap(({ row }) => parseLore(row) ?? []);
    expect(rows.map((entry) => [entry.id, entry.bookUrl, entry.text, entry.triggers])).toEqual([
      [1, url, 'Old engine.', ['engine']],
      [2, url, 'Cracked hull.', ['hull']],
    ]);

    const thread = store.createThread(created.id, 'Chat');
    expect(entriesForThread(rows, thread, created)).toHaveLength(2);
  });

  it('continues the entry ids of the existing lore and adds no book for a card without one', () => {
    const store = memoryStore();
    store.insertRawRow('lore', { id: 7, bookId: 3, bookUrl: '', text: 'Existing.', triggers: [] });
    createImportedCharacter(store, withBook([{ keys: ['a'], content: 'A.' }]));
    expect(store.rawRows('lore').map(({ row }) => row.id)).toEqual([7, 8]);

    const plain = createImportedCharacter(store, characterFromCard({ name: 'Plain' }));
    expect(plain.loreBookUrls).toEqual([]);
    expect(store.rawRows('lore')).toHaveLength(2);
  });
});
