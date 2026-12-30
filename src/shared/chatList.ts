import type { ThreadSummary } from './types';

export type ChatSort = 'recent' | 'oldest' | 'character' | 'size';

export const CHAT_SORTS: { value: ChatSort; label: string }[] = [
  { value: 'recent', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'character', label: 'Character' },
  { value: 'size', label: 'Most messages' },
];

export const chatSort = (value: unknown): ChatSort => CHAT_SORTS.find((sort) => sort.value === value)?.value ?? 'recent';

// Ties, and chats of one character, stay newest first.
export function sortChats(threads: ThreadSummary[], sort: ChatSort, characterName: (id: number) => string): ThreadSummary[] {
  const newest = (a: ThreadSummary, b: ThreadSummary) => b.lastMessageTime - a.lastMessageTime || b.id - a.id;
  const compare: Record<ChatSort, (a: ThreadSummary, b: ThreadSummary) => number> = {
    recent: newest,
    oldest: (a, b) => -newest(a, b),
    character: (a, b) => characterName(a.characterId).localeCompare(characterName(b.characterId)) || a.characterId - b.characterId || newest(a, b),
    size: (a, b) => b.messageCount - a.messageCount || newest(a, b),
  };
  return [...threads].sort(compare[sort]);
}
