import { MULTI_PARAGRAPH_LINE, ROLEPLAY_1_LINES, ROLEPLAY_2_LINES } from './writingPresetText';
import type { Character, Thread } from './types';

// A thread's own override wins, then the character's, then the app-wide name.
export function userNameFor(thread: Thread | undefined, character: Character | null | undefined, appName: string): string {
  return thread?.userCharacter?.name?.trim() || character?.userCharacter?.name?.trim() || appName.trim() || 'Anon';
}

export function userDescriptionFor(thread: Thread | undefined, character: Character | null | undefined): string {
  return String(thread?.userCharacter?.roleInstruction ?? character?.userCharacter?.roleInstruction ?? '').trim();
}

// A chat can carry its own reminder for the chat's character, which replaces the character's.
export function reminderFor(thread: Thread | undefined, character: Character): string {
  const own = thread && thread.characterId === character.id ? thread.character?.reminderMessage?.trim() : '';
  return own || (character.reminderMessage ?? '').trim();
}

export function userReminderFor(thread: Thread | undefined, character: Character | null | undefined): string {
  return String(thread?.userCharacter?.reminderMessage ?? character?.userCharacter?.reminderMessage ?? '').trim();
}

// As on the Perchance page: an empty value means style 1, and the two preset names stand for their text.
export function writingInstructionText(value: string | undefined, maxParagraphs = 0): string {
  const text = (value ?? '').trim() || '@roleplay1';
  if (text === '@roleplay1') return ROLEPLAY_1_LINES.filter((line) => maxParagraphs !== 1 || line !== MULTI_PARAGRAPH_LINE).join('\n').trim();
  if (text === '@roleplay2') return ROLEPLAY_2_LINES.join('\n').trim();
  return text;
}
