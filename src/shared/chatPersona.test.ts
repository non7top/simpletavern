import { describe, expect, it } from 'vitest';
import { applyChatPersona, readChatPersona } from './chatPersona';
import { reminderFor, userDescriptionFor, userNameFor, userReminderFor } from './names';
import type { Character, Thread } from './types';

const thread = {
  id: 1,
  name: 'Chat',
  characterId: 5,
  userCharacter: { avatar: { url: 'u.png' }, name: 'Old', extra: 1 },
  character: { avatar: { url: 'c.png' } },
  keep: 'yes',
} as unknown as Thread;

const character = { id: 5, name: 'Mara', reminderMessage: 'Stay in voice.', userCharacter: { name: 'Anon', roleInstruction: 'A knight.', reminderMessage: 'Plain speech.' } } as unknown as Character;

describe('chat persona', () => {
  it('reads what the chat holds and nothing from the character', () => {
    expect(readChatPersona(thread)).toEqual({ userName: 'Old', userDescription: '', userReminder: '', characterReminder: '', withoutUser: false, withoutCharacter: false });
  });

  it('writes the four fields and keeps everything else in the chat', () => {
    const next = applyChatPersona(thread, { userName: ' Sam ', userDescription: 'A tall knight.', userReminder: 'Speak plainly.', characterReminder: 'Be curt.', withoutUser: false, withoutCharacter: false });
    expect(next.userCharacter).toEqual({ avatar: { url: 'u.png' }, extra: 1, name: 'Sam', roleInstruction: 'A tall knight.', reminderMessage: 'Speak plainly.' });
    expect(next.character).toEqual({ avatar: { url: 'c.png' }, reminderMessage: 'Be curt.' });
    expect(next.keep).toBe('yes');
    expect(thread.userCharacter.name).toBe('Old');
  });

  it('removes emptied fields so the chat falls back to the character', () => {
    const filled = applyChatPersona(thread, { userName: 'Sam', userDescription: 'D', userReminder: 'R', characterReminder: 'C', withoutUser: false, withoutCharacter: false });
    const emptied = applyChatPersona(filled, { userName: ' ', userDescription: '', userReminder: '  ', characterReminder: '', withoutUser: false, withoutCharacter: false });
    expect(emptied.userCharacter).toEqual({ avatar: { url: 'u.png' }, extra: 1 });
    expect(emptied.character).toEqual({ avatar: { url: 'c.png' } });
    expect(userNameFor(emptied, character, 'App')).toBe('Anon');
    expect(userDescriptionFor(emptied, character)).toBe('A knight.');
    expect(userReminderFor(emptied, character)).toBe('Plain speech.');
    expect(reminderFor(emptied, character)).toBe('Stay in voice.');
  });

  it('stores the no-user flag only while it is on', () => {
    const fields = { userName: '', userDescription: '', userReminder: '', characterReminder: '' };
    const on = applyChatPersona(thread, { ...fields, withoutUser: true, withoutCharacter: false });
    expect(on.withoutUser).toBe(true);
    expect(readChatPersona(on).withoutUser).toBe(true);
    const off = applyChatPersona(on, { ...fields, withoutUser: false, withoutCharacter: false });
    expect('withoutUser' in off).toBe(false);
    expect(readChatPersona(off).withoutUser).toBe(false);
  });

  it('stores the no-character flag only while it is on', () => {
    const fields = { userName: '', userDescription: '', userReminder: '', characterReminder: '', withoutUser: false };
    const on = applyChatPersona(thread, { ...fields, withoutCharacter: true });
    expect(on.withoutCharacter).toBe(true);
    expect(readChatPersona(on).withoutCharacter).toBe(true);
    const off = applyChatPersona(on, { ...fields, withoutCharacter: false });
    expect('withoutCharacter' in off).toBe(false);
    expect(readChatPersona(off).withoutCharacter).toBe(false);
  });

  it('is what the prompt reads for a chat that has its own text', () => {
    const own = applyChatPersona(thread, { userName: 'Sam', userDescription: 'A tall knight.', userReminder: 'Speak plainly.', characterReminder: 'Be curt.', withoutUser: false, withoutCharacter: false });
    expect(userNameFor(own, character, 'App')).toBe('Sam');
    expect(userDescriptionFor(own, character)).toBe('A tall knight.');
    expect(userReminderFor(own, character)).toBe('Speak plainly.');
    expect(reminderFor(own, character)).toBe('Be curt.');
  });
});
