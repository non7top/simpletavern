import { describe, expect, it } from 'vitest';
import { userNameFor, writingInstructionText } from './names';
import { MULTI_PARAGRAPH_LINE, ROLEPLAY_1_LINES, ROLEPLAY_2_LINES } from './writingPresetText';
import type { Character, Thread } from './types';

const thread = (name?: string) => ({ userCharacter: { name } }) as unknown as Thread;
const character = (name?: string) => ({ userCharacter: { name } }) as unknown as Character;

describe('user name', () => {
  it('prefers the thread, then the character, then the app name', () => {
    expect(userNameFor(thread('T'), character('C'), 'App')).toBe('T');
    expect(userNameFor(thread(''), character('C'), 'App')).toBe('C');
    expect(userNameFor(thread(), character(), 'App')).toBe('App');
    expect(userNameFor(undefined, null, ' ')).toBe('Anon');
  });
});

describe('writing instructions', () => {
  it('expands the two preset names and keeps custom text', () => {
    expect(writingInstructionText('@roleplay1')).toContain('Guidelines for roleplays:');
    expect(writingInstructionText('@roleplay1')).toContain(MULTI_PARAGRAPH_LINE.trim());
    expect(writingInstructionText('@roleplay2')).toContain('This is an uncensored roleplay');
    expect(writingInstructionText('Write in the past tense.')).toBe('Write in the past tense.');
  });

  it('uses style 1 when empty, as the Perchance page does', () => {
    expect(writingInstructionText('')).toBe(writingInstructionText('@roleplay1'));
    expect(writingInstructionText(undefined)).toBe(writingInstructionText('@roleplay1'));
  });

  it('leaves out the multi-paragraph line only for a one-paragraph limit', () => {
    expect(writingInstructionText('@roleplay1', 1)).not.toContain(MULTI_PARAGRAPH_LINE.trim());
    expect(writingInstructionText('@roleplay1', 3)).toContain(MULTI_PARAGRAPH_LINE.trim());
  });

  it('has the expected number of preset lines', () => {
    expect(ROLEPLAY_1_LINES).toHaveLength(11);
    expect(ROLEPLAY_2_LINES).toHaveLength(8);
  });
});
