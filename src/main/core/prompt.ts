import type { Character, Message, Settings, Thread } from '../../shared/types';
import type { AddonHost } from '../addons/host';
import type { HistoryMessage, PromptContext, PromptSection } from '../addons/api';
import type { ChatMsg } from './llm';
import { reminderFor, userDescriptionFor, userNameFor, userReminderFor, writingInstructionText } from '../../shared/names';
import { estimateTokens } from './tokens';

export type GenerationKind = 'ai' | 'user' | 'narrator';

export interface PromptInput {
  character: Character;
  thread: Thread;
  characters: Map<number, Character>;
  // Messages before the one being written, oldest first.
  messages: Message[];
  settings: Settings;
  contextTokens: number;
  responseTokens: number;
  kind: GenerationKind;
  instruction: string;
}

export interface AssembledPrompt {
  messages: ChatMsg[];
  historyIds: number[];
  systemTokens: number;
  historyTokens: number;
  droppedMessages: number;
}

const SLACK_TOKENS = 64;

export function applyMacros(text: string, characterName: string, userName: string): string {
  return text.replace(/\{\{char\}\}/gi, characterName).replace(/\{\{user\}\}/gi, userName);
}

function speakerName(message: Message, characters: Map<number, Character>, userName: string): string {
  if (message.name) return message.name;
  if (message.characterId === -1) return userName;
  if (message.characterId === -2) return 'Narrator';
  return characters.get(message.characterId)?.name ?? 'Character';
}

// `transcript` keeps every message as plain text; the speaker is in `name`, because the caller prints the names itself.
export function toHistory(input: Pick<PromptInput, 'messages' | 'characters' | 'thread'> & { speakerId?: number; transcript?: boolean }, userName: string): HistoryMessage[] {
  const speakerId = input.speakerId ?? input.thread.characterId;
  const history: HistoryMessage[] = [];
  for (const message of input.messages) {
    if (message.hiddenFrom?.includes('ai')) continue;
    const text = (message.message ?? '').trim();
    if (!text) continue;
    const name = speakerName(message, input.characters, userName);
    const isUser = message.characterId === -1;
    const role = message.characterId === -2 ? 'system' : isUser ? 'user' : 'assistant';
    const otherCharacter = !input.transcript && !isUser && message.characterId !== -2 && message.characterId !== speakerId;
    const content = otherCharacter ? `${name}: ${text}` : text;
    history.push({ id: message.id, order: message.order, role, content, characterId: message.characterId, name, tokens: estimateTokens(content) });
  }
  return history;
}

function generationNote(kind: GenerationKind, character: Character, userName: string, instruction: string, guest: boolean, needsUserTurn: boolean): string {
  const extra = instruction ? ` Instruction: ${instruction}` : '';
  if (kind === 'user') return `[Write the next message from ${userName}'s point of view. Write only that message.${extra}]`;
  if (kind === 'narrator') return `[Write the next narrator message: events and surroundings, without speaking as a character. Write only that message.${extra}]`;
  if (instruction) return `[Writing instruction for ${character.name}'s next message: ${instruction}]`;
  return guest || needsUserTurn ? `[Write the next message as ${character.name}. Write only that message.]` : '';
}

function transcriptTask(kind: GenerationKind, userName: string, characterName: string, instruction: string): string {
  const reply = 'Reply with only the message text, with no name label.';
  if (kind === 'user') {
    const idea = instruction ? `, built on this idea: "${instruction}". Turn the idea into a full message in ${userName}'s own words and actions, in the same style as the chat, and do not just repeat it` : ', in the same style as the chat';
    return `Write the next message from ${userName}${idea}. ${reply}`;
  }
  return `Write the next narrator message: what happens or what the surroundings look like${instruction ? `, following this instruction: ${instruction}` : ''}. Do not speak as ${userName} or ${characterName}. ${reply}`;
}

const bySection = (a: PromptSection, b: PromptSection) => a.priority - b.priority;

export async function assemblePrompt(host: AddonHost, input: PromptInput): Promise<AssembledPrompt> {
  const { character, settings } = input;
  const userName = userNameFor(input.thread, character, settings.userName);
  const userDescription = userDescriptionFor(input.thread, character);
  const userReminder = userReminderFor(input.thread, character);
  const context: PromptContext = {
    character,
    thread: input.thread,
    userName,
    messages: input.messages,
    settings,
    contextTokens: input.contextTokens,
    responseTokens: input.responseTokens,
  };

  // When the AI writes the user's message or the narrator's, the character is only a party in the story, and the chat
  // goes in as one transcript with one task. Small models lose track of who speaks when the chat roles are swapped.
  const asUser = input.kind === 'user';
  const transcript = asUser || input.kind === 'narrator';
  const roleText = character.roleInstruction ?? '';
  const intro = asUser
    ? `You are writing messages for ${userName} in a roleplay with ${character.name}. Write only as ${userName}: their words, actions and thoughts. Never write ${character.name}'s words, actions or reactions.`
    : `You are the narrator of a roleplay between ${userName} and ${character.name}. Describe events and surroundings. Never speak, act or think as ${userName} or ${character.name}.`;
  const base: PromptSection[] = [
    transcript ? { id: 'core:impersonate', text: intro, position: 'system', priority: 0 } : { id: 'core:role', text: roleText, position: 'system', priority: 0 },
    ...(transcript ? [{ id: 'core:role', text: roleText ? `About ${character.name}${asUser ? ', the other character' : ''}: ${roleText}` : '', position: 'system' as const, priority: 5 }] : []),
    { id: 'core:writing', text: writingInstructionText(character.generalWritingInstructions, character.maxParagraphCountPerMessage), position: 'system', priority: 10 },
    {
      id: 'core:user',
      text: transcript ? (userDescription ? `About ${userName}: ${userDescription}` : '') : userDescription ? `The user is called ${userName}. ${userDescription}` : `The user is called ${userName}.`,
      position: 'system',
      priority: 20,
    },
    { id: 'core:reminder', text: transcript ? '' : reminderFor(input.thread, character), position: 'beforeLast', priority: 0 },
    { id: 'core:user-reminder', text: asUser && userReminder ? `Reminder for writing ${userName}'s messages: ${userReminder}` : '', position: 'beforeLast', priority: 5 },
  ];
  if (character.maxParagraphCountPerMessage > 0) {
    base.push({
      id: 'core:paragraphs',
      text: `Write at most ${character.maxParagraphCountPerMessage} paragraphs per message.`,
      position: 'system',
      priority: 30,
    });
  }
  const sections = [...base, ...(await host.sections(context))].filter((section) => section.text.trim());
  const systemText = sections
    .filter((section) => section.position === 'system')
    .sort(bySection)
    .map((section) => section.text.trim())
    .join('\n\n');
  const noteTexts = sections
    .filter((section) => section.position === 'beforeLast')
    .sort(bySection)
    .map((section) => section.text.trim());
  const transformed = await host.transformHistory(context, toHistory({ ...input, speakerId: character.id, transcript }, userName));
  // A prompt that ends on the character's own message makes some models stop at once with no text.
  const needsUserTurn = transformed.at(-1)?.role !== 'user';
  const task = transcript ? transcriptTask(input.kind, userName, character.name, input.instruction) : '';
  const tail = transcript ? task : generationNote(input.kind, character, userName, input.instruction, character.id !== input.thread.characterId, needsUserTurn);

  const fixedTokens = estimateTokens(systemText) + estimateTokens(noteTexts.join('\n')) + estimateTokens(tail) + SLACK_TOKENS;
  const budget = Math.max(input.contextTokens - input.responseTokens - fixedTokens, 0);
  let history = transformed;
  const before = history.length;
  history = await host.fit(context, history, budget);

  const messages: ChatMsg[] = [];
  if (systemText) messages.push({ role: 'system', content: systemText });
  if (transcript) {
    const chat = history.map((message) => `${message.name}: ${message.content}`).join('\n\n');
    messages.push({ role: 'user', content: ['Chat so far:', chat || '(nothing has been said yet)', '---', ...noteTexts, task].join('\n\n') });
  } else {
    const body: ChatMsg[] = history.map((message) => ({ role: message.role, content: message.content }));
    const notes: ChatMsg[] = noteTexts.map((text) => ({ role: 'system', content: text }));
    if (body.length) body.splice(body.length - 1, 0, ...notes);
    else body.push(...notes);
    messages.push(...body);
    if (tail) messages.push({ role: 'system', content: tail });
  }

  const macro = (text: string) => applyMacros(text, character.name, userName);
  return {
    messages: messages.map((message) => ({ ...message, content: macro(message.content) })),
    historyIds: history.map((message) => message.id),
    systemTokens: fixedTokens,
    historyTokens: history.reduce((sum, message) => sum + message.tokens, 0),
    droppedMessages: before - history.length,
  };
}
