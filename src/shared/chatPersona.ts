import type { ChatPersona, Persona, Thread } from './types';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export const readChatPersona = (thread: Thread): ChatPersona => ({
  userName: text(thread.userCharacter?.name),
  userDescription: text(thread.userCharacter?.roleInstruction),
  userReminder: text(thread.userCharacter?.reminderMessage),
  characterReminder: text(thread.character?.reminderMessage),
  withoutUser: thread.withoutUser === true,
  withoutCharacter: thread.withoutCharacter === true,
});

// Empty values are removed, not stored as "", so the chat falls back to the character's own text.
function withText<T extends object>(base: T, key: string, value: string): T {
  const { [key]: _old, ...rest } = base as Record<string, unknown>;
  return (value.trim() ? { ...rest, [key]: value } : rest) as T;
}

export function applyChatPersona(thread: Thread, fields: ChatPersona): Thread {
  let user: Persona = { ...thread.userCharacter };
  user = withText(user, 'name', fields.userName.trim());
  user = withText(user, 'roleInstruction', fields.userDescription);
  user = withText(user, 'reminderMessage', fields.userReminder);
  const { withoutUser: _old, withoutCharacter: _oldCharacter, ...rest } = thread;
  return {
    ...rest,
    ...(fields.withoutUser ? { withoutUser: true } : {}),
    ...(fields.withoutCharacter ? { withoutCharacter: true } : {}),
    userCharacter: user,
    character: withText({ ...thread.character }, 'reminderMessage', fields.characterReminder),
  } as Thread;
}
