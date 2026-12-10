import { describe, expect, it } from 'vitest';
import { addCharacterShortcut, characterShortcut, mentionedCharacterId, removeCharacterShortcut } from './chatCharacters';
import type { Shortcut } from './types';

const narrator: Shortcut = { name: 'Narrator', message: '/nar <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message' };

describe('chat characters', () => {
  it('builds the /ai mention shortcut that the chat command understands', () => {
    const shortcut = characterShortcut({ id: 7, name: 'Mara Vale' });
    expect(shortcut.message).toBe('/ai @Mara Vale#7 <optional writing instruction>');
    expect(mentionedCharacterId(shortcut)).toBe(7);
  });

  it('does not read the plain character or narrator shortcuts as a mention', () => {
    expect(mentionedCharacterId(narrator)).toBeNull();
    expect(mentionedCharacterId({ ...narrator, message: '/ai <optional writing instruction>' })).toBeNull();
    expect(mentionedCharacterId({ ...narrator, message: '/ai @Mara' })).toBeNull();
  });

  it('adds a character once and removes only that character', () => {
    const mara = { id: 7, name: 'Mara' };
    const added = addCharacterShortcut([narrator], mara);
    expect(added).toHaveLength(2);
    expect(addCharacterShortcut(added, mara)).toBe(added);
    const both = addCharacterShortcut(added, { id: 8, name: 'Tomas' });
    expect(removeCharacterShortcut(both, 7).map((shortcut) => shortcut.name)).toEqual(['Narrator', 'Tomas']);
  });
});
