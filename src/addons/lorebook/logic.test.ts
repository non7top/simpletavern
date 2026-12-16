import { describe, expect, it } from 'vitest';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import { cleanOptions, entriesForThread, linkedBooks, type LoreEntry, type LoreOptions, parseLore, rankEntries, triggerMatches } from './logic';

const entry = (id: number, bookId: number, triggers: string[], bookUrl = '', options: LoreOptions = {}): LoreEntry => ({ id, bookId, bookUrl, text: `Entry ${id}`, triggers, options });

describe('lorebook logic', () => {
  it('parses rows and skips empty text', () => {
    expect(parseLore({ id: 3, bookId: 2, text: ' Facts ', triggers: ['a', '', 5] })).toEqual({ id: 3, bookId: 2, bookUrl: '', text: 'Facts', triggers: ['a'], options: {} });
    expect(parseLore({ id: 4, text: '  ' })).toBeNull();
  });

  it('reads the options from the tavern field and drops values that are out of range or equal to the default', () => {
    expect(parseLore({ id: 1, text: 'T', tavern: { regex: true, depth: 2, probability: 40, order: 5, secondary: ['x', ''], secondaryAll: true, sticky: 3, cooldown: 2, disabled: true } })?.options).toEqual({
      regex: true,
      depth: 2,
      probability: 40,
      order: 5,
      secondary: ['x'],
      secondaryAll: true,
      sticky: 3,
      cooldown: 2,
      disabled: true,
    });
    expect(cleanOptions({ probability: 100, order: 100, depth: -1, sticky: 0, secondaryAll: true, wholeWord: 'yes' })).toEqual({});
    expect(cleanOptions('nonsense')).toEqual({});
  });

  it('matches whole words, regular expressions and case-sensitive triggers, and never throws on a bad pattern', () => {
    expect(triggerMatches('cat', 'The concatenation', {})).toBe(true);
    expect(triggerMatches('cat', 'The concatenation', { wholeWord: true })).toBe(false);
    expect(triggerMatches('cat', 'A Cat, sleeping.', { wholeWord: true })).toBe(true);
    expect(triggerMatches('cat', 'A Cat', { caseSensitive: true })).toBe(false);
    expect(triggerMatches('Cat', 'A Cat', { caseSensitive: true, wholeWord: true })).toBe(true);
    expect(triggerMatches('c.t', 'a cut', { wholeWord: true })).toBe(false);
    expect(triggerMatches('dr(agon|ake)', 'Sir Drake', { regex: true })).toBe(true);
    expect(triggerMatches('dr(agon|ake)', 'Sir Drake', { regex: true, caseSensitive: true })).toBe(false);
    expect(triggerMatches('(unclosed', 'anything', { regex: true })).toBe(false);
    expect(triggerMatches('a'.repeat(201), 'a'.repeat(201), { regex: true })).toBe(false);
  });

  it('needs a secondary key as well, any or all of them', () => {
    const any = entry(1, 1, ['king'], '', { secondary: ['crown', 'throne'] });
    const all = entry(2, 1, ['king'], '', { secondary: ['crown', 'throne'], secondaryAll: true });
    const ids = (messages: string[]) => rankEntries([any, all], messages).map((item) => item.id);
    expect(ids(['the king arrives'])).toEqual([]);
    expect(ids(['the king arrives', 'a crown'])).toEqual([1]);
    expect(ids(['the king arrives', 'a crown on the throne'])).toEqual([1, 2]);
  });

  it('skips disabled entries and entries in a cooldown, and keeps a sticky entry for more messages', () => {
    const all = [entry(1, 1, ['fog'], '', { disabled: true }), entry(2, 1, ['fog'], '', { cooldown: 2 }), entry(3, 1, ['fog'], '', { sticky: 2 }), entry(4, 1, ['fog'])];
    const messages = ['thick fog', 'we walk on', 'still walking', 'more walking'];
    expect(rankEntries(all, messages, { scan: 2 }).map((item) => item.id)).toEqual([3]);
    expect(rankEntries(all, messages, { scan: 4 }).map((item) => item.id)).toEqual([2, 3, 4]);
    expect(rankEntries(all, messages, { scan: 4, usedAgo: new Map([[2, 2]]) }).map((item) => item.id)).toEqual([3, 4]);
    expect(rankEntries(all, messages, { scan: 4, usedAgo: new Map([[2, 3]]) }).map((item) => item.id)).toEqual([2, 3, 4]);
    expect(rankEntries(all, messages, { scan: 1 }).map((item) => item.id)).toEqual([]);
  });

  it('uses an entry by its probability and keeps an entry at 100 always', () => {
    const all = [entry(1, 1, ['a'], '', { probability: 30 }), entry(2, 1, ['a'])];
    expect(rankEntries(all, ['a'], { random: () => 0.29 }).map((item) => item.id)).toEqual([1, 2]);
    expect(rankEntries(all, ['a'], { random: () => 0.3 }).map((item) => item.id)).toEqual([2]);
  });

  it('lets matched text trigger more entries for the set number of rounds', () => {
    const a = { ...entry(1, 1, ['gate']), text: 'The gate opens to the Hollow.' };
    const b = { ...entry(2, 1, ['hollow']), text: 'The Hollow is home to the ferryman.' };
    const c = { ...entry(3, 1, ['ferryman']), text: 'He takes coins.' };
    const ids = (recursionDepth: number) => rankEntries([c, b, a], ['at the gate'], { recursionDepth }).map((item) => item.id);
    expect(ids(0)).toEqual([1]);
    expect(ids(1)).toEqual([1, 2]);
    expect(ids(2)).toEqual([1, 2, 3]);
    expect(ids(5)).toEqual([1, 2, 3]);
  });

  it('puts entries with an explicit order first, lower first, and keeps the rest in their rank', () => {
    const all = [entry(1, 1, ['a']), entry(2, 1, ['a'], '', { order: 10 }), entry(3, 1, ['a'], '', { order: 200 }), entry(4, 1, ['a'], '', { order: 1 })];
    expect(rankEntries(all, ['a']).map((item) => item.id)).toEqual([4, 2, 1, 3]);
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
    expect(rankEntries(all, ['We walked to the HARBOUR.']).map((item) => item.id)).toEqual([3, 1]);
  });

  it('ranks entries without triggers first, then by trigger hits, then by how new the matching message is', () => {
    const all = [entry(1, 1, ['old']), entry(2, 1, ['new']), entry(3, 1, ['old', 'new']), entry(4, 1, []), entry(5, 1, ['absent']), entry(6, 1, ['old'])];
    const ranked = rankEntries(all, ['the Old road', 'a NEW day']).map((item) => item.id);
    expect(ranked).toEqual([4, 3, 2, 1, 6]);
  });
});
