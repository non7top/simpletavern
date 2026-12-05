import { userNameFor } from './names';
import type { Character, Message, Thread } from './types';

// The file `make replay` reads: the character, the user's name and the commands that rewrite the chat.
export interface ChatFixture {
  name: string;
  userName: string;
  character: { name: string; roleInstruction: string; generalWritingInstructions: string; reminderMessage: string; maxParagraphCountPerMessage: number; temperature: number };
  firstMessage: string;
  steps: string[];
}

const imageCount = (text: string) => (text.match(/<image>/gi) ?? []).length;

// The opening message of the character is kept as it is. Every later message becomes one step; a plain message of the user
// and the reply that follows it are one step, because sending the plain text writes both.
export function buildReplay(thread: Thread, character: Character, messages: Message[], appUserName: string): ChatFixture {
  const written = messages.filter((message) => (message.message ?? '').trim() !== '');
  const opening = written[0]?.characterId === thread.characterId && !written[0].instruction ? written[0] : undefined;
  const rest = opening ? written.slice(1) : written;
  const steps: string[] = [];
  for (let index = 0; index < rest.length; index++) {
    const message = rest[index];
    const instruction = (message.instruction ?? '').trim();
    if (message.characterId === -1) {
      if (instruction) {
        steps.push(`/user ${instruction}`);
        continue;
      }
      steps.push(message.message.trim());
      const next = rest[index + 1];
      if (next && next.characterId === thread.characterId && !next.instruction) index++;
    } else if (message.characterId === -2) {
      if (message.hiddenFrom?.includes('ai') && imageCount(message.message) > 0) steps.push(`/image --num=${imageCount(message.message)}${instruction ? ` ${instruction}` : ''}`);
      else steps.push(`/nar ${instruction}`);
    } else if (message.characterId === thread.characterId) {
      steps.push(`/ai ${instruction}`);
    }
  }
  return {
    name: thread.name,
    userName: userNameFor(thread, character, appUserName),
    character: {
      name: character.name,
      roleInstruction: character.roleInstruction ?? '',
      generalWritingInstructions: character.generalWritingInstructions ?? '',
      reminderMessage: character.reminderMessage ?? '',
      maxParagraphCountPerMessage: character.maxParagraphCountPerMessage ?? 0,
      temperature: character.temperature ?? 0.8,
    },
    firstMessage: opening?.message.trim() ?? '',
    steps,
  };
}
