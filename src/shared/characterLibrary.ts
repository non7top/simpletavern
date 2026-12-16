export type CharacterSort = 'recent' | 'name' | 'created';

export interface LibraryEntry {
  id: number;
  name: string;
  tags: string[];
  favorite: boolean;
  lastMessageTime: number;
  creationTime: number;
}

export interface LibraryFilter {
  needle: string;
  // A character must carry every one of these.
  tags: string[];
  favoritesOnly: boolean;
}

export interface TagChange {
  add: string[];
  remove: string[];
}

export const MAX_TAGS = 30;
export const MAX_TAG_LENGTH = 40;

const sameTag = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const tags: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const tag = item.replace(/[\r\n,]+/g, ' ').trim().slice(0, MAX_TAG_LENGTH).trim();
    if (tag && !tags.some((known) => sameTag(known, tag))) tags.push(tag);
    if (tags.length >= MAX_TAGS) break;
  }
  return tags;
}

export const parseTags = (text: string): string[] => cleanTags(text.split(','));

export const formatTags = (tags: string[] | undefined): string => (tags ?? []).join(', ');

export function changeTags(current: string[] | undefined, change: TagChange): string[] {
  const kept = (current ?? []).filter((tag) => !change.remove.some((gone) => sameTag(gone, tag)));
  return cleanTags([...kept, ...change.add]);
}

// Every tag in use with how many characters carry it, most used first.
export function tagCounts(entries: Pick<LibraryEntry, 'tags'>[]): { tag: string; count: number }[] {
  const counts = new Map<string, { tag: string; count: number }>();
  for (const entry of entries) {
    for (const tag of entry.tags) {
      const key = tag.toLowerCase();
      const seen = counts.get(key);
      if (seen) seen.count += 1;
      else counts.set(key, { tag, count: 1 });
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function matchesFilter(entry: LibraryEntry, filter: LibraryFilter): boolean {
  if (filter.favoritesOnly && !entry.favorite) return false;
  if (!filter.tags.every((wanted) => entry.tags.some((tag) => sameTag(tag, wanted)))) return false;
  const needle = filter.needle.trim().toLowerCase();
  return needle === '' || entry.name.toLowerCase().includes(needle) || entry.tags.some((tag) => tag.toLowerCase().includes(needle));
}

// Favorites come first in every order.
export function sortLibrary<T extends LibraryEntry>(entries: T[], order: CharacterSort): T[] {
  const rank = (entry: T) => (entry.favorite ? 0 : 1);
  const by: Record<CharacterSort, (a: T, b: T) => number> = {
    recent: (a, b) => b.lastMessageTime - a.lastMessageTime || a.id - b.id,
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id - b.id,
    created: (a, b) => b.creationTime - a.creationTime || b.id - a.id,
  };
  return [...entries].sort((a, b) => rank(a) - rank(b) || by[order](a, b));
}
