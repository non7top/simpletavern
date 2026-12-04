import type { Character, Message, Settings, Thread } from '../../shared/types';
import type { AddonHost } from '../addons/host';
import type { HistoryMessage, PromptContext, PromptSection } from '../addons/api';
import type { ChatMsg } from './llm';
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

export function toHistory(input: Pick<PromptInput, 'messages' | 'characters' | 'thread'> & { speakerId?: number }, userName: string): HistoryMessage[] {
  const speakerId = input.speakerId ?? input.thread.characterId;
  const history: HistoryMessage[] = [];
  for (const message of input.messages) {
    if (message.hiddenFrom?.includes('ai')) continue;
    const text = (message.message ?? '').trim();
    if (!text) continue;
    const name = speakerName(message, input.characters, userName);
    const role = message.characterId === -1 ? 'user' : message.characterId === -2 ? 'system' : 'assistant';
    const otherCharacter = role === 'assistant' && message.characterId !== speakerId;
    const content = otherCharacter ? `${name}: ${text}` : text;
    history.push({ id: message.id, order: message.order, role, content, characterId: message.characterId, name, tokens: estimateTokens(content) });
  }
  return history;
}

function generationNote(kind: GenerationKind, character: Character, userName: string, instruction: string, guest: boolean): string {
  const extra = instruction ? ` Instruction: ${instruction}` : '';
  if (kind === 'user') return `[Write the next message from ${userName}'s point of view. Write only that message.${extra}]`;
  if (kind === 'narrator') return `[Write the next narrator message: events and surroundings, without speaking as a character. Write only that message.${extra}]`;
  if (instruction) return `[Writing instruction for ${character.name}'s next message: ${instruction}]`;
  return guest ? `[Write the next message as ${character.name}. Write only that message.]` : '';
}

const bySection = (a: PromptSection, b: PromptSection) => a.priority - b.priority;

export async function assemblePrompt(host: AddonHost, input: PromptInput): Promise<AssembledPrompt> {
  const { character, settings } = input;
  const userName = settings.userName || 'User';
  const context: PromptContext = {
    character,
    thread: input.thread,
    userName,
    messages: input.messages,
    settings,
    contextTokens: input.contextTokens,
    responseTokens: input.responseTokens,
  };

  const base: PromptSection[] = [
    { id: 'core:role', text: character.roleInstruction ?? '', position: 'system', priority: 0 },
    { id: 'core:writing', text: character.generalWritingInstructions ?? '', position: 'system', priority: 10 },
    { id: 'core:user', text: `The user is called ${userName}.`, position: 'system', priority: 20 },
    { id: 'core:reminder', text: character.reminderMessage ?? '', position: 'beforeLast', priority: 0 },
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
  const tail = generationNote(input.kind, character, userName, input.instruction, character.id !== input.thread.characterId);

  const fixedTokens = estimateTokens(systemText) + estimateTokens(noteTexts.join('\n')) + estimateTokens(tail) + SLACK_TOKENS;
  const budget = Math.max(input.contextTokens - input.responseTokens - fixedTokens, 0);
  let history = await host.transformHistory(context, toHistory({ ...input, speakerId: character.id }, userName));
  const before = history.length;
  history = await host.fit(context, history, budget);

  const messages: ChatMsg[] = [];
  if (systemText) messages.push({ role: 'system', content: systemText });
  const body: ChatMsg[] = history.map((message) => ({ role: message.role, content: message.content }));
  const notes: ChatMsg[] = noteTexts.map((text) => ({ role: 'system', content: text }));
  if (body.length) body.splice(body.length - 1, 0, ...notes);
  else body.push(...notes);
  messages.push(...body);
  if (tail) messages.push({ role: 'system', content: tail });

  const macro = (text: string) => applyMacros(text, character.name, userName);
  return {
    messages: messages.map((message) => ({ ...message, content: macro(message.content) })),
    historyIds: history.map((message) => message.id),
    systemTokens: fixedTokens,
    historyTokens: history.reduce((sum, message) => sum + message.tokens, 0),
    droppedMessages: before - history.length,
  };
}
