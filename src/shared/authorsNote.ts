import type { Thread } from './types';

export interface AuthorsNote {
  text: string;
  // 'system' joins the system message; 'depth' puts it that many messages from the end of the chat.
  place: 'system' | 'depth';
  depth: number;
  // Sent with every Nth message of the user; 1 is every message.
  every: number;
}

export const NOTE_TEXT_MAX = 20000;
export const NOTE_DEPTH_MAX = 200;
export const NOTE_EVERY_MAX = 1000;

export const EMPTY_NOTE: AuthorsNote = { text: '', place: 'depth', depth: 4, every: 1 };

const whole = (value: unknown, fallback: number, min: number, max: number): number => {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(Math.max(number, min), max);
};

export function cleanNote(value: unknown): AuthorsNote {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return {
    text: typeof input.text === 'string' ? input.text.slice(0, NOTE_TEXT_MAX) : '',
    place: input.place === 'system' ? 'system' : 'depth',
    depth: whole(input.depth, EMPTY_NOTE.depth, 0, NOTE_DEPTH_MAX),
    every: whole(input.every, 1, 1, NOTE_EVERY_MAX),
  };
}

export const readAuthorsNote = (thread: Thread): AuthorsNote => cleanNote(thread.authorsNote);

// A chat without a note stores nothing, so it exports like one that never had the option.
export function applyAuthorsNote(thread: Thread, note: AuthorsNote): Thread {
  const { authorsNote: _old, ...rest } = thread;
  const clean = cleanNote(note);
  return (clean.text.trim() ? { ...rest, authorsNote: clean } : rest) as Thread;
}

// With `every` above 1 the note goes out when the count of the user's messages is a multiple of it.
export const noteIsDue = (note: AuthorsNote, userMessages: number): boolean => note.text.trim() !== '' && (note.every <= 1 || (userMessages > 0 && userMessages % note.every === 0));
