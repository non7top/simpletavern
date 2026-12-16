import { describe, expect, it } from 'vitest';
import { fitTokens, parseNotes, pendingSegment, pickNotes, type VectorNote } from './logic';

const note = (id: number, text: string, vector: number[]): VectorNote => ({ id, messageId: id, text, vector });

describe('memories logic', () => {
  it('reads one note per line and removes list marks, blanks and repeats', () => {
    const reply = '- Ada found the key.\n* Sam lied to Ada.\n1. Ada found the key.\n2) The inn burned down.\n\n  • Sam owes Ada a favour.';
    expect(parseNotes(reply)).toEqual(['Ada found the key.', 'Sam lied to Ada.', 'The inn burned down.', 'Sam owes Ada a favour.']);
    expect(parseNotes('')).toEqual([]);
  });

  it('keeps at most six notes and cuts a very long one', () => {
    const many = Array.from({ length: 9 }, (_, index) => `Note ${index}`).join('\n');
    expect(parseNotes(many)).toHaveLength(6);
    expect(parseNotes('x'.repeat(1000))[0]).toHaveLength(400);
  });

  it('picks the closest notes within the limit, the similarity floor and the token budget', () => {
    const notes = [note(1, 'close', [1, 0]), note(2, 'medium', [1, 1]), note(3, 'far', [0, 1]), note(4, 'x'.repeat(10000), [1, 0.01])];
    const ids = (options: { limit: number; min: number; tokens: number }) => pickNotes(notes, [1, 0], options).map((picked) => picked.id);
    expect(ids({ limit: 10, min: 0.5, tokens: 1000 })).toEqual([1, 2]);
    expect(ids({ limit: 1, min: 0, tokens: 1000 })).toEqual([1]);
    expect(ids({ limit: 10, min: 0.5, tokens: 5000 })).toEqual([1, 4, 2]);
  });

  it('keeps the order and skips a note that does not fit, so a shorter later one can still go in', () => {
    const notes = [{ text: 'short' }, { text: 'x'.repeat(4000) }, { text: 'also short' }];
    expect(fitTokens(notes, 100).map((picked) => picked.text)).toEqual(['short', 'also short']);
  });

  it('waits until enough messages are unnoted, then takes the oldest ones', () => {
    const history = [1, 2, 3, 4, 5, 6].map((id) => ({ id }));
    expect(pendingSegment(history, 2, 5, 10)).toEqual([]);
    expect(pendingSegment(history, 2, 4, 10).map((message) => message.id)).toEqual([3, 4, 5, 6]);
    expect(pendingSegment(history, 0, 4, 2).map((message) => message.id)).toEqual([1, 2]);
  });
});
