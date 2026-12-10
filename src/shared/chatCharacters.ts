import type { Shortcut } from './types';

const MENTION_SHORTCUT = /^\/ai\s+@.+?#(\d+)(?=\s|$)/i;

// A character joins a chat as a shortcut button that writes "/ai @Name#id", which is how Perchance chats let other characters speak.
export const mentionedCharacterId = (shortcut: Shortcut): number | null => {
  const match = MENTION_SHORTCUT.exec(shortcut.message);
  return match ? Number(match[1]) : null;
};

export const characterShortcut = (character: { id: number; name: string }): Shortcut => ({
  name: character.name.slice(0, 200),
  message: `/ai @${character.name}#${character.id} <optional writing instruction>`,
  insertionType: 'replace',
  autoSend: false,
  type: 'message',
});

export const addCharacterShortcut = (shortcuts: Shortcut[], character: { id: number; name: string }): Shortcut[] =>
  shortcuts.some((shortcut) => mentionedCharacterId(shortcut) === character.id) ? shortcuts : [...shortcuts, characterShortcut(character)];

export const removeCharacterShortcut = (shortcuts: Shortcut[], characterId: number): Shortcut[] =>
  shortcuts.filter((shortcut) => mentionedCharacterId(shortcut) !== characterId);
