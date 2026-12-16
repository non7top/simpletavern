import { describe, expect, it } from 'vitest';
import { applyAuthorsNote, cleanNote, EMPTY_NOTE, noteIsDue, readAuthorsNote } from './authorsNote';
import type { Thread } from './types';

const thread = (extra: Record<string, unknown> = {}) => ({ id: 1, name: 'Chat', ...extra }) as unknown as Thread;

describe("author's note", () => {
  it('reads defaults from a chat without a note and ignores junk', () => {
    expect(readAuthorsNote(thread())).toEqual(EMPTY_NOTE);
    expect(cleanNote({ text: 5, place: 'sideways', depth: -3, every: 0 })).toEqual({ text: '', place: 'depth', depth: 0, every: 1 });
    expect(cleanNote({ text: 'hi', place: 'system', depth: 2.7, every: 3 })).toEqual({ text: 'hi', place: 'system', depth: 2, every: 3 });
  });

  it('stores a note on the chat and removes it again when the text is empty', () => {
    const saved = applyAuthorsNote(thread({ keep: 1 }), { text: 'Stay calm.', place: 'depth', depth: 2, every: 1 });
    expect(saved.authorsNote).toEqual({ text: 'Stay calm.', place: 'depth', depth: 2, every: 1 });
    expect(saved.keep).toBe(1);
    const cleared = applyAuthorsNote(saved, { ...EMPTY_NOTE, text: '  ' });
    expect('authorsNote' in cleared).toBe(false);
    expect(cleared.keep).toBe(1);
  });

  it('is due every time, or only when the count of user messages is a multiple', () => {
    const note = { ...EMPTY_NOTE, text: 'x' };
    expect([0, 1, 2].map((count) => noteIsDue(note, count))).toEqual([true, true, true]);
    const third = { ...note, every: 3 };
    expect([0, 1, 2, 3, 4, 6].map((count) => noteIsDue(third, count))).toEqual([false, false, false, true, false, true]);
    expect(noteIsDue({ ...note, text: '' }, 3)).toBe(false);
  });
});
