import { describe, expect, it } from 'vitest';
import type { Message } from '../../shared/types';
import { readParts, readReasoning, withParts, withReasoning } from '../../shared/generation';
import { newMessageRow } from './rows';
import { activeIndex, discardActiveVariant, startNewVariant, switchVariant } from './swipes';

const make = (text: string): Message => newMessageRow({ threadId: 1, characterId: 1, message: text }, 1, 0, 0);

describe('thinking kept per variant', () => {
  const think = (message: Message, text: string) => {
    message.customData = withReasoning(message.customData, message.variants.length, activeIndex(message), text);
  };
  const seen = (message: Message) => readReasoning(message.customData, message.variants.length, activeIndex(message));

  it('follows each version through new, switched and discarded versions', () => {
    const message = make('first');
    think(message, 'thought one');
    startNewVariant(message);
    message.message = 'second';
    expect(seen(message)).toBe('');
    think(message, 'thought two');
    switchVariant(message, -1);
    expect(seen(message)).toBe('thought one');
    switchVariant(message, 1);
    expect(seen(message)).toBe('thought two');
    startNewVariant(message);
    expect(seen(message)).toBe('');
    discardActiveVariant(message);
    expect(seen(message)).toBe('thought two');
    expect((message.customData as Record<string, unknown>).__simpletavernReasoning).toEqual(['thought one', 'thought two']);
  });

  it('reads a single string stored by an older build as the thinking of the active version', () => {
    const message = make('first');
    message.customData = { __simpletavernReasoning: 'old style' };
    expect(seen(message)).toBe('old style');
    startNewVariant(message);
    expect(seen(message)).toBe('');
    switchVariant(message, -1);
    expect(seen(message)).toBe('old style');
  });

  it('removes the key when no version has thinking', () => {
    const message = make('first');
    think(message, 'x');
    think(message, '');
    expect('__simpletavernReasoning' in (message.customData as object)).toBe(false);
  });
});

describe('prompt parts kept per variant', () => {
  it('follows each version', () => {
    const message = make('first');
    const seen = () => readParts(message.customData, message.variants.length, activeIndex(message)).map((part) => part.label);
    message.customData = withParts(message.customData, message.variants.length, activeIndex(message), [{ label: 'one', tokens: 1 }]);
    startNewVariant(message);
    message.message = 'second';
    expect(seen()).toEqual([]);
    switchVariant(message, -1);
    expect(seen()).toEqual(['one']);
    switchVariant(message, 1);
    discardActiveVariant(message);
    expect(seen()).toEqual(['one']);
  });
});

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
