import type { Character, Thread } from '../../shared/types';
import { rankBySimilarity } from '../embeddings/logic';

// Matching and placement options of one entry. They live in the row's `tavern` field, so the rest of the Perchance row is untouched.
export interface LoreOptions {
  disabled?: boolean;
  // Lower comes first in the prompt and is kept first when the token budget is short. 100 when unset.
  order?: number;
  // Triggers are regular expressions.
  regex?: boolean;
  wholeWord?: boolean;
  caseSensitive?: boolean;
  // With secondary keys the entry also needs one of them (or all of them) in the scanned messages.
  secondary?: string[];
  secondaryAll?: boolean;
  // Unset puts the entry in the system message; N puts it N messages from the end of the chat (1 is before the newest message).
  depth?: number;
  // 1 to 99 chance, in percent, that a matching entry is used. Unset or 100 always uses it.
  probability?: number;
  // Keep the entry for this many more messages after the newest message that matches.
  sticky?: number;
  // After a reply used the entry, skip it for this many messages.
  cooldown?: number;
}

export interface LoreEntry {
  id: number;
  bookId: number;
  bookUrl: string;
  text: string;
  triggers: string[];
  options: LoreOptions;
}

export const DEFAULT_ORDER = 100;
const MAX_REGEX_LENGTH = 200;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : []);

function count(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min ? Math.min(Math.floor(value), max) : undefined;
}

export function cleanOptions(value: unknown): LoreOptions {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const options: LoreOptions = {};
  if (source.disabled === true) options.disabled = true;
  if (source.regex === true) options.regex = true;
  if (source.wholeWord === true) options.wholeWord = true;
  if (source.caseSensitive === true) options.caseSensitive = true;
  const secondary = strings(source.secondary);
  if (secondary.length) {
    options.secondary = secondary;
    if (source.secondaryAll === true) options.secondaryAll = true;
  }
  const order = typeof source.order === 'number' && Number.isFinite(source.order) ? Math.max(-100000, Math.min(Math.floor(source.order), 100000)) : undefined;
  if (order !== undefined && order !== DEFAULT_ORDER) options.order = order;
  const depth = count(source.depth, 0, 1000);
  if (depth !== undefined) options.depth = depth;
  const probability = count(source.probability, 0, 100);
  if (probability !== undefined && probability < 100) options.probability = probability;
  const sticky = count(source.sticky, 1, 1000);
  if (sticky !== undefined) options.sticky = sticky;
  const cooldown = count(source.cooldown, 1, 1000);
  if (cooldown !== undefined) options.cooldown = cooldown;
  return options;
}

export function parseLore(row: Record<string, unknown>): LoreEntry | null {
  if (typeof row.text !== 'string' || !row.text.trim()) return null;
  return {
    id: Number(row.id),
    bookId: Number(row.bookId ?? 0),
    bookUrl: typeof row.bookUrl === 'string' ? row.bookUrl : '',
    text: row.text.trim(),
    triggers: strings(row.triggers),
    options: cleanOptions(row.tavern),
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

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Whether one trigger is found in one message. A regular expression that is invalid or very long never matches.
export function triggerMatches(trigger: string, message: string, options: LoreOptions): boolean {
  if (options.regex || options.wholeWord) {
    if (options.regex && trigger.length > MAX_REGEX_LENGTH) return false;
    const source = options.regex ? trigger : `(?<![\\p{L}\\p{N}_])${escapeRegex(trigger)}(?![\\p{L}\\p{N}_])`;
    try {
      return new RegExp(source, options.caseSensitive ? 'u' : 'iu').test(message);
    } catch {
      return false;
    }
  }
  return options.caseSensitive ? message.includes(trigger) : message.toLowerCase().includes(trigger.toLowerCase());
}

// Not turned off, and not in a cooldown after a reply used it.
export function isEligible(entry: LoreEntry, usedAgo?: Map<number, number>): boolean {
  const { disabled, cooldown } = entry.options;
  return !disabled && !(cooldown && (usedAgo?.get(entry.id) ?? Number.POSITIVE_INFINITY) <= cooldown);
}

// Entries whose text is close in meaning to the query, best first. vectors[i] belongs to candidates[i].
export function semanticEntries(candidates: LoreEntry[], vectors: number[][], query: number[], options: { limit: number; min: number }): LoreEntry[] {
  const items = candidates.map((entry, index) => ({ item: entry, vector: vectors[index] ?? [] }));
  return rankBySimilarity(query, items, options).map((scored) => scored.item);
}

export interface RankContext {
  // How many of the newest messages are scanned. All of them when unset.
  scan?: number;
  // Rounds in which the text of matched entries can trigger more entries. 0 turns it off.
  recursionDepth?: number;
  // How many messages ago a reply last used an entry (1 is the newest message), for cooldowns.
  usedAgo?: Map<number, number>;
  random?: () => number;
}

interface Scored {
  entry: LoreEntry;
  index: number;
  hits: number;
  newest: number;
}

// An entry with no triggers is always included; otherwise any trigger found in the scanned messages selects it.
// Entries without triggers come first, then the ones whose triggers hit most often, then the ones hit in the newest message,
// then the ones only matched by the text of another entry. An explicit order overrides all of that.
// messages are oldest first. The result keeps the entry order of the input for equal scores.
export function rankEntries(entries: LoreEntry[], messages: string[], context: RankContext = {}): LoreEntry[] {
  const { scan = messages.length, recursionDepth = 0, usedAgo, random = Math.random } = context;
  const candidates = entries.filter((entry) => isEligible(entry, usedAgo));

  const score = (entry: LoreEntry, index: number, pool: string[], first: number): Scored | null => {
    if (entry.triggers.length === 0) return { entry, index, hits: Number.MAX_SAFE_INTEGER, newest: pool.length };
    const from = Math.max(first - (entry.options.sticky ?? 0), 0);
    const window = pool.slice(from);
    const found = entry.triggers.map((trigger) => window.findLastIndex((message) => triggerMatches(trigger, message, entry.options)));
    const hits = found.filter((position) => position >= 0).length;
    if (hits === 0) return null;
    const secondary = entry.options.secondary;
    if (secondary?.length) {
      const seen = secondary.map((key) => window.some((message) => triggerMatches(key, message, entry.options)));
      if (entry.options.secondaryAll ? !seen.every(Boolean) : !seen.some(Boolean)) return null;
    }
    return { entry, index, hits, newest: from + Math.max(...found) };
  };

  const first = Math.max(messages.length - scan, 0);
  const matched = new Map<number, Scored>();
  candidates.forEach((entry, index) => {
    const scored = score(entry, index, messages, first);
    if (scored) matched.set(index, scored);
  });
  const byScore = (a: Scored, b: Scored) => b.hits - a.hits || b.newest - a.newest || a.index - b.index;
  const ranked = [...matched.values()].sort(byScore);

  let added = ranked.map((item) => item.entry.text);
  for (let round = 0; round < recursionDepth && added.length > 0; round++) {
    const next: Scored[] = [];
    candidates.forEach((entry, index) => {
      if (matched.has(index)) return;
      const scored = score(entry, index, added, 0);
      if (scored) next.push(scored);
    });
    next.sort(byScore);
    for (const item of next) matched.set(item.index, item);
    ranked.push(...next);
    added = next.map((item) => item.entry.text);
  }

  return ranked
    .filter((item) => {
      const chance = item.entry.options.probability;
      return chance === undefined || random() * 100 < chance;
    })
    .map((item, position) => ({ item, position }))
    .sort((a, b) => (a.item.entry.options.order ?? DEFAULT_ORDER) - (b.item.entry.options.order ?? DEFAULT_ORDER) || a.position - b.position)
    .map(({ item }) => item.entry);
}

// For a lookup by the model: entries whose triggers are in the query, then entries that hold the most of its words.
export function searchEntries(entries: LoreEntry[], query: string): LoreEntry[] {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])];
  return entries
    .filter((entry) => !entry.options.disabled)
    .map((entry) => {
      const text = entry.text.toLowerCase();
      const triggered = entry.triggers.filter((trigger) => triggerMatches(trigger, query, entry.options)).length;
      return { entry, triggered, found: words.filter((word) => text.includes(word)).length };
    })
    .filter((scored) => scored.triggered || scored.found)
    .sort((a, b) => b.triggered - a.triggered || b.found - a.found)
    .map((scored) => scored.entry);
}
