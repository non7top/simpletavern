import { describe, expect, it } from 'vitest';
import { checkpointsOf } from './checkpoints';

describe('checkpointsOf', () => {
  it('returns the valid checkpoints and ignores the rest', () => {
    expect(checkpointsOf({ checkpoints: [{ messageId: 4, name: 'Before the duel' }, { messageId: 'x', name: 'bad' }, { messageId: 5, name: ' ' }, null] })).toEqual([{ messageId: 4, name: 'Before the duel' }]);
    expect(checkpointsOf({})).toEqual([]);
    expect(checkpointsOf({ checkpoints: 'nope' })).toEqual([]);
  });
});
