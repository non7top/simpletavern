import { describe, expect, it } from 'vitest';
import type { Message } from '../../shared/types';
import { newMessageRow } from './rows';
import { activeIndex, discardActiveVariant, startNewVariant, switchVariant } from './swipes';

const make = (text: string): Message => newMessageRow({ threadId: 1, characterId: 1, message: text }, 1, 0, 0);

describe('swipes', () => {
  it('starts a new variant and keeps the old text', () => {
    const message = make('first');
    startNewVariant(message);
    message.message = 'second';
    expect(message.variants).toEqual(['first', null]);
    expect(activeIndex(message)).toBe(1);
  });

  it('switches between variants and keeps the null slot on the active one', () => {
    const message = make('first');
    startNewVariant(message);
    message.message = 'second';
    expect(switchVariant(message, -1)).toBe(true);
    expect(message.message).toBe('first');
    expect(message.variants).toEqual([null, 'second']);
    expect(switchVariant(message, -1)).toBe(false);
    expect(switchVariant(message, 1)).toBe(true);
    expect(message.message).toBe('second');
    expect(message.variants).toEqual(['first', null]);
  });

  it('discards an empty new variant', () => {
    const message = make('first');
    startNewVariant(message);
    discardActiveVariant(message);
    expect(message.message).toBe('first');
    expect(message.variants).toEqual([null]);
  });

  it('adds a variant after the active one is in the middle', () => {
    const message = make('a');
    startNewVariant(message);
    message.message = 'b';
    switchVariant(message, -1);
    startNewVariant(message);
    message.message = 'c';
    expect(message.variants).toEqual(['a', 'b', null]);
  });
});
