import { describe, expect, it } from 'vitest';
import { chatSort, sortChats } from './chatList';
import type { ThreadSummary } from './types';

const chat = (id: number, characterId: number, lastMessageTime: number, messageCount: number): ThreadSummary => ({ id, characterId, name: `${id}`, lastMessageTime, messageCount, isFav: false });
const chats = [chat(1, 2, 10, 5), chat(2, 1, 30, 1), chat(3, 2, 20, 9)];
const names = (id: number) => (id === 1 ? 'Zed' : 'Ada');

describe('chat list', () => {
  it('sorts by date, character and size', () => {
    const ids = (sort: Parameters<typeof sortChats>[1]) => sortChats(chats, sort, names).map((entry) => entry.id);
    expect(ids('recent')).toEqual([2, 3, 1]);
    expect(ids('oldest')).toEqual([1, 3, 2]);
    expect(ids('character')).toEqual([3, 1, 2]);
    expect(ids('size')).toEqual([3, 1, 2]);
  });

  it('falls back to newest first for an unknown saved value', () => {
    expect(chatSort('nope')).toBe('recent');
    expect(chatSort('size')).toBe('size');
  });
});
