import { describe, expect, it } from 'vitest';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import { entriesForThread, linkedBooks, matchEntries, parseLore } from './logic';

const entry = (id: number, bookId: number, triggers: string[], bookUrl = '') => ({ id, bookId, bookUrl, text: `Entry ${id}`, triggers });

describe('lorebook logic', () => {
  it('parses rows and skips empty text', () => {
    expect(parseLore({ id: 3, bookId: 2, text: ' Facts ', triggers: ['a', '', 5] })).toEqual({ id: 3, bookId: 2, bookUrl: '', text: 'Facts', triggers: ['a'] });
    expect(parseLore({ id: 4, text: '  ' })).toBeNull();
  });

  it('selects entries of the thread book or the character book URLs', () => {
    const thread = newThreadRow({ characterId: 1, name: 'T', loreBookId: 2 }, 1, 0);
    const character = newCharacterRow({ name: 'C', loreBookUrls: ['https://example.com/lore'] }, 1, 0);
    const all = [entry(1, 2, []), entry(2, 3, []), entry(3, 9, [], 'https://example.com/lore'), entry(4, 9, [], 'https://other.example')];
    expect(entriesForThread(all, thread, character).map((item) => item.id)).toEqual([1, 3]);
  });

  it('also selects entries of the books linked to the thread', () => {
    const thread = { ...newThreadRow({ characterId: 1, name: 'T', loreBookId: 2 }, 1, 0), linkedLoreBooks: ['id:3', 'url:https://linked.example'] };
    const character = newCharacterRow({ name: 'C' }, 1, 0);
    const all = [entry(1, 2, []), entry(2, 3, []), entry(3, 4, []), entry(4, 9, [], 'https://linked.example'), entry(5, 9, [], 'https://other.example')];
    expect(entriesForThread(all, thread, character).map((item) => item.id)).toEqual([1, 2, 4]);
    expect(linkedBooks(newThreadRow({ characterId: 1, name: 'T' }, 1, 0))).toEqual([]);
  });

  it('matches triggers case-insensitively and always includes entries without triggers', () => {
    const all = [entry(1, 1, ['Harbour']), entry(2, 1, ['castle']), entry(3, 1, [])];
    expect(matchEntries(all, 'We walked to the HARBOUR.').map((item) => item.id)).toEqual([1, 3]);
  });
});
