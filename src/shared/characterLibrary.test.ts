import { describe, expect, it } from 'vitest';
import { changeTags, cleanTags, matchesFilter, parseTags, sortLibrary, tagCounts } from './characterLibrary';

const entry = (id: number, name: string, extra: Record<string, unknown> = {}) => ({ id, name, tags: [], favorite: false, lastMessageTime: 0, creationTime: id * 10, ...extra });

describe('tags', () => {
  it('trims, drops repeats in any case, and splits on commas', () => {
    expect(cleanTags([' Fantasy ', 'fantasy', 'a,b', '', 7])).toEqual(['Fantasy', 'a b']);
    expect(parseTags('elf, Elf ,  , mage')).toEqual(['elf', 'mage']);
    expect(cleanTags('nope')).toEqual([]);
  });
  it('adds and removes without caring about case', () => {
    expect(changeTags(['Elf', 'mage'], { add: ['rogue', 'ELF'], remove: ['MAGE'] })).toEqual(['Elf', 'rogue']);
    expect(changeTags(undefined, { add: ['x'], remove: [] })).toEqual(['x']);
  });
  it('counts the tags in use', () => {
    expect(tagCounts([{ tags: ['elf', 'mage'] }, { tags: ['Elf'] }])).toEqual([
      { tag: 'elf', count: 2 },
      { tag: 'mage', count: 1 },
    ]);
  });
});

describe('matchesFilter', () => {
  const ann = entry(1, 'Ann', { tags: ['Elf', 'mage'], favorite: true });
  it('needs every picked tag, the favorite flag, and the text in the name or a tag', () => {
    expect(matchesFilter(ann, { needle: '', tags: ['elf', 'mage'], favoritesOnly: true })).toBe(true);
    expect(matchesFilter(ann, { needle: '', tags: ['elf', 'rogue'], favoritesOnly: false })).toBe(false);
    expect(matchesFilter(entry(2, 'Bo'), { needle: '', tags: [], favoritesOnly: true })).toBe(false);
    expect(matchesFilter(ann, { needle: 'ma', tags: [], favoritesOnly: false })).toBe(true);
    expect(matchesFilter(ann, { needle: 'zzz', tags: [], favoritesOnly: false })).toBe(false);
  });
});

describe('sortLibrary', () => {
  const list = [entry(1, 'bob', { lastMessageTime: 5 }), entry(2, 'Ann', { lastMessageTime: 9 }), entry(3, 'cy', { lastMessageTime: 1, favorite: true })];
  it('puts favorites first and then follows the order', () => {
    expect(sortLibrary(list, 'recent').map((item) => item.id)).toEqual([3, 2, 1]);
    expect(sortLibrary(list, 'name').map((item) => item.id)).toEqual([3, 2, 1]);
    expect(sortLibrary(list.slice(0, 2), 'name').map((item) => item.id)).toEqual([2, 1]);
    expect(sortLibrary(list, 'created').map((item) => item.id)).toEqual([3, 2, 1]);
    expect(sortLibrary(list.slice(0, 2), 'created').map((item) => item.id)).toEqual([2, 1]);
  });
  it('does not change the list it is given', () => {
    const copy = [...list];
    sortLibrary(list, 'name');
    expect(list).toEqual(copy);
  });
});
