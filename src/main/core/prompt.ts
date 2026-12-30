import type { Character, Message, Settings, Thread } from '../../shared/types';
import type { AddonHost } from '../addons/host';
import type { HistoryMessage, PromptContext, PromptSection } from '../addons/api';
import type { ChatMsg } from './llm';
import { reminderFor, userDescriptionFor, userNameFor, userReminderFor, writingInstructionText } from '../../shared/names';
import { noteIsDue, readAuthorsNote } from '../../shared/authorsNote';
import { NATURAL_INSTRUCTION } from '../../shared/imageStyles';
import { applyLayout, cleanLayout, HISTORY_ID, partLabel, type PartRole, type PromptLayout, sectionOrder } from '../../shared/promptLayout';
import type { PromptPart } from '../../shared/generation';
import { expandMacros, readVariables } from '../../shared/macros';
import { withoutThoughts } from '../../shared/thoughts';
import { withLibraryPersona } from '../../shared/personas';
import { rewriteMessages } from './regexRun';
import { estimateTokens } from './tokens';
import { attachmentsOf, captionText } from '../../shared/attachments';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS, limitOr } from '../../shared/limits';

export type GenerationKind = 'ai' | 'user' | 'narrator' | 'image';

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
  // What the narrator is asked to write for an 'image' generation.
  imageInstruction?: string;
  // The text of the message being continued: the reply starts as if the model had already written it.
  continueText?: string;
  // The model may think. A reply that starts from a prefilled speaker label makes most chat templates skip the thinking, so the label is not prefilled.
  allowThinking?: boolean;
  // Tokens the request uses besides the messages, such as tool definitions.
  reservedTokens?: number;
}

// A model that is not given the label may still write it.
export function stripSpeakerLabel(text: string): string {
  return text.replace(/^\s*\[\[[^\]\n]+\]\]:[ \t]*/, '');
}

export interface AssembledPrompt {
  messages: ChatMsg[];
  historyIds: number[];
  systemTokens: number;
  historyTokens: number;
  droppedMessages: number;
  // Ends the reply where the model starts the next speaker's line; empty when the reply has no label to start from.
  stop: string[];
  // For a user, narrator or image message, or a reply in a chat where other characters have spoken: the system text and the task, without the chat. Empty otherwise.
  brief: string;
  // What was sent, in order, for the context view.
  parts: PromptPart[];
}

const SLACK_TOKENS = 64;
const STOP_AT_NEXT_SPEAKER = ['\n\n[[', '\n[['];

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
// With `imageTokens` set the attached pictures go along; without it their captions stand in for them.
export function toHistory(input: Pick<PromptInput, 'messages' | 'characters' | 'thread'> & { speakerId?: number; transcript?: boolean; captioned?: boolean; imageTokens?: number }, userName: string): HistoryMessage[] {
  const speakerId = input.speakerId ?? input.thread.characterId;
  const history: HistoryMessage[] = [];
  for (const message of input.messages) {
    if (message.hiddenFrom?.includes('ai')) continue;
    const isUser = message.characterId === -1;
    const guest = !isUser && message.characterId !== -2 && message.characterId !== speakerId;
    const attached = attachmentsOf(message.customData).filter((attachment) => !attachment.hidden);
    const images = input.imageTokens === undefined ? [] : attached.map((attachment) => attachment.dataUrl);
    const captions = input.imageTokens === undefined ? attached.filter((attachment) => input.captioned || attachment.caption).map((attachment) => captionText(attachment.caption)) : [];
    const own = guest ? withoutThoughts((message.message ?? '').trim()) : (message.message ?? '').trim();
    const text = [own, ...captions].filter(Boolean).join('\n');
    if (!text && !images.length) continue;
    const name = speakerName(message, input.characters, userName);
    const role = message.characterId === -2 ? 'system' : isUser ? 'user' : 'assistant';
    const otherCharacter = !input.transcript && guest;
    const content = otherCharacter ? `${name}: ${text}` : text;
    const tokens = estimateTokens(content) + images.length * (input.imageTokens ?? 0);
    history.push({ id: message.id, order: message.order, role, content, characterId: message.characterId, name, tokens, ...(images.length ? { images } : {}) });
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

function transcriptTask(kind: GenerationKind, userName: string, characterName: string, instruction: string, imageInstruction: string): string {
  if (kind === 'image') {
    const focus = instruction ? ` Focus on this: ${instruction}` : '';
    return `Write the next narrator message. It must be a rewritten and expanded version of the following instruction, using all of its details: "${imageInstruction}"${focus} Reply with only that one message, with no name label.`;
  }
  const reply = 'Reply with only the message text, with no name label.';
  if (kind === 'user') {
    const idea = instruction ? `. It must be a rewritten and expanded version of this idea: "${instruction}". Creatively interpret and expand upon all details of the idea, in the same style as the chat, and do not just repeat it` : ', in the same style as the chat';
    const notCharacter = `${characterName} has not answered yet, so write nothing from ${characterName}: only ${userName}'s own words and actions.`;
    return `Write the next message from ${userName} (not ${characterName})${idea}. ${notCharacter} ${reply}`;
  }
  if (kind === 'ai') {
    return `Write the next message from ${characterName}${instruction ? `, following this instruction: ${instruction}` : ''}. Write only ${characterName}'s own words, actions and thoughts, and do not continue or repeat what the other characters wrote. ${reply}`;
  }
  return `Write the next narrator message: what happens or what the surroundings look like${instruction ? `, following this instruction: ${instruction}` : ''}. Do not speak as ${userName} or ${characterName}. ${reply}`;
}

// The chat's own preset when it has one that still exists, else the layout set in Settings.
function layoutFor(settings: Settings, thread: Thread): PromptLayout {
  const preset = typeof thread.promptPreset === 'string' ? settings.promptPresets?.[thread.promptPreset] : undefined;
  return cleanLayout(preset ?? settings.promptLayout);
}

// Each note goes `depth` messages from the end of the body; notes for the same place keep their order. An empty body gets them all.
export function insertNotes(body: ChatMsg[], notes: { text: string; depth: number; role?: PartRole }[]): ChatMsg[] {
  const result: ChatMsg[] = [];
  body.forEach((message, index) => {
    for (const note of notes) if (Math.max(0, body.length - note.depth) === index) result.push({ role: note.role ?? 'system', content: note.text });
    result.push(message);
  });
  for (const note of notes) if (body.length === 0 || note.depth === 0) result.push({ role: note.role ?? 'system', content: note.text });
  return result;
}

// The prompt scripts rewrite the text of the earlier messages for this prompt only; the stored messages stay as they are.
function withPromptScripts(input: PromptInput, userName: string): PromptInput {
  const changed = rewriteMessages(input.settings.regexScripts, 'prompt', input.messages, input.thread.characterId, { char: input.character.name, user: userName, variables: readVariables(input.thread) });
  if (changed.size === 0) return input;
  return { ...input, messages: input.messages.map((message) => (changed.has(message.id) ? { ...message, message: changed.get(message.id) ?? message.message } : message)) };
}

export async function assemblePrompt(host: AddonHost, given: PromptInput): Promise<AssembledPrompt> {
  const withPersona: PromptInput = { ...given, thread: withLibraryPersona(given.thread, given.settings, (id) => given.characters.get(id)) };
  const { character, settings } = withPersona;
  const userName = userNameFor(withPersona.thread, character, settings.userName);
  const input = withPromptScripts(withPersona, userName);
  const maxParagraphs = settings.ignoreCharacterLimits ? 0 : character.maxParagraphCountPerMessage;
  const continueText = input.continueText?.trimEnd() ?? '';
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
  const asImage = input.kind === 'image';
  // Another character's messages sent as the assistant's own turns get continued as if they were this character's, thoughts and ideas included.
  const crowded = input.kind === 'ai' && input.messages.some((message) => message.characterId > 0 && message.characterId !== character.id && !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '');
  const transcript = asUser || asImage || input.kind === 'narrator' || crowded;
  const narrated = input.messages.some((message) => message.characterId === -2 && !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '');
  const aware = input.kind === 'ai' && (crowded || narrated);
  const roleText = character.roleInstruction ?? '';
  // In a chat without a user the prompt never names one, so the model does not try to write one into the scene.
  const noUser = input.thread.withoutUser === true && !asUser;
  const intro = asUser
    ? `You are writing messages for ${userName} in a roleplay with ${character.name}. Write only as ${userName}: their words, actions and thoughts. Never write ${character.name}'s words, actions or reactions.`
    : crowded
      ? `You are ${character.name} in a roleplay with ${noUser ? 'other characters' : `${userName} and other characters`}. Write only ${character.name}'s own words, actions and thoughts. The other characters show only what they say and do: you cannot know what they think or plan, and you never continue their messages as your own.`
      : noUser
        ? `You are the narrator of a roleplay about ${character.name} and the other characters. Describe events and surroundings. Never speak, act or think as a character.`
        : `You are the narrator of a roleplay between ${userName} and ${character.name}. Describe events and surroundings. Never speak, act or think as ${userName} or ${character.name}.`;
  const base: PromptSection[] = [
    transcript ? { id: 'core:impersonate', text: intro, position: 'system', priority: 0 } : { id: 'core:role', text: roleText, position: 'system', priority: 0 },
    ...(transcript ? [{ id: 'core:role', text: roleText ? `About ${character.name}${asUser ? ', the other character' : crowded ? ', the character you play' : ''}: ${roleText}` : '', position: 'system' as const, priority: 5 }] : []),
    {
      id: 'core:awareness',
      text: aware ? `What the Narrator describes, and what the other characters say and do in front of ${character.name}, is happening around ${character.name}. ${character.name} notices it and reacts in character. Only the private thoughts of others are hidden.` : '',
      position: 'system',
      priority: 6,
    },
    { id: 'core:writing', text: asImage ? '' : writingInstructionText(character.generalWritingInstructions, maxParagraphs), position: 'system', priority: 10 },
    {
      id: 'core:user',
      text: noUser ? '' : transcript ? (userDescription ? `About ${userName}: ${userDescription}` : '') : userDescription ? `The user is called ${userName}. ${userDescription}` : `The user is called ${userName}.`,
      position: 'system',
      priority: 20,
    },
    {
      id: 'core:no-user',
      text: noUser ? 'Nobody else takes part in this roleplay: the characters talk only to each other. Never address, mention or write a user, a player or a reader.' : '',
      position: 'system',
      priority: 25,
    },
    { id: 'core:reminder', text: transcript && !crowded ? '' : reminderFor(input.thread, character), position: 'beforeLast', priority: 0 },
    { id: 'core:user-reminder', text: asUser && userReminder ? `Reminder for writing ${userName}'s messages: ${userReminder}` : '', position: 'beforeLast', priority: 5 },
  ];
  const note = readAuthorsNote(input.thread);
  const userCount = input.messages.filter((message) => message.characterId === -1 && !message.hiddenFrom?.includes('ai')).length;
  if (!asImage && noteIsDue(note, userCount)) {
    base.push({ id: 'core:authors-note', text: note.text, position: note.place === 'system' ? 'system' : 'atDepth', depth: note.depth, priority: 40 });
  }
  if (maxParagraphs > 0 && !asImage) {
    base.push({
      id: 'core:paragraphs',
      text: `Write at most ${maxParagraphs} paragraphs per message.`,
      position: 'system',
      priority: 30,
    });
  }
  const layout = layoutFor(settings, input.thread);
  const sections = applyLayout<PromptSection & { role?: PartRole }>([...base, ...(await host.sections(context))].filter((section) => section.text.trim()), layout);
  const bySectionOrder = sectionOrder<PromptSection>(layout);
  const systemSections = sections.filter((section) => section.position === 'system').sort(bySectionOrder);
  const systemText = systemSections.map((section) => section.text.trim()).join('\n\n');
  const notes = sections
    .filter((section) => section.position === 'beforeLast' || section.position === 'atDepth')
    .sort(bySectionOrder)
    .map((section) => ({ id: section.id, role: section.role, text: section.text.trim(), depth: section.position === 'atDepth' ? Math.max(0, Math.floor(section.depth ?? 1)) : 1 }));
  const noteTexts = notes.map((note) => note.text);
  const imageTokens = settings.imageAttachMode === 'caption' ? undefined : limitOr(settings.imageAttachTokens, CORE_LIMIT_DEFAULTS.imageAttachTokens, CORE_LIMIT_FIELDS[3]);
  const transformed = await host.transformHistory(context, toHistory({ ...input, speakerId: character.id, transcript, captioned: true, imageTokens }, userName));
  // A prompt that ends on the character's own message makes some models stop at once with no text.
  const needsUserTurn = transformed.at(-1)?.role !== 'user';
  const task = transcript ? transcriptTask(input.kind, userName, character.name, input.instruction, input.imageInstruction ?? NATURAL_INSTRUCTION) : '';
  const tail = transcript ? task : generationNote(input.kind, character, userName, input.instruction, character.id !== input.thread.characterId, needsUserTurn);

  const fixedTokens = estimateTokens(systemText) + estimateTokens(noteTexts.join('\n')) + estimateTokens(tail) + SLACK_TOKENS + (input.reservedTokens ?? 0);
  const budget = Math.max(input.contextTokens - input.responseTokens - fixedTokens, 0);
  const withHistory = !layout.off.includes(HISTORY_ID);
  const before = withHistory ? transformed.length : 0;
  const history = withHistory ? await host.fit(context, transformed, budget) : [];

  // The reply starts after a speaker label the app writes, as Perchance does, so the model cannot answer as the other character.
  const speakerLabel = asUser ? userName : input.kind === 'narrator' ? 'Narrator' : crowded ? character.name : '';
  const prefill = speakerLabel ? `[[${speakerLabel}]]:` : '';
  const prefilled = prefill !== '' && (!input.allowThinking || continueText !== '');
  // Prompt text gets every macro; the chat messages only get the names, so a dice roll or the time in an old message never changes.
  // Variables set while building the prompt last for this prompt only.
  const variables = readVariables(input.thread);
  const shown = input.messages.filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '');
  const macroContext = {
    char: character.name,
    user: userName,
    lastMessage: shown.at(-1)?.message.trim() ?? '',
    input: shown.findLast((message) => message.characterId === -1)?.message.trim() ?? '',
    variables,
  };
  const full = (text: string) => expandMacros(text, macroContext);
  const names = (text: string) => applyMacros(text, character.name, userName);
  const systemOut = full(systemText);
  const notesOut = notes.map((note) => ({ ...note, text: full(note.text) }));
  const taskOut = full(task);
  const tailOut = transcript ? taskOut : full(tail);
  const messages: ChatMsg[] = [];
  if (systemOut) messages.push({ role: 'system', content: systemOut });
  if (transcript) {
    // The whole chat is one message here, so the pictures go with it and the text says where each belongs.
    const images: string[] = [];
    const chat = history
      .map((message) => {
        const marks = (message.images ?? []).map((image) => `[image ${images.push(image)}]`);
        return `[[${message.name}]]: ${[names(message.content), ...marks].filter(Boolean).join(' ')}`;
      })
      .join('\n\n');
    const soFar = withHistory ? ['Chat so far:', chat || '(nothing has been said yet)', '---'] : [];
    messages.push({ role: 'user', content: [...soFar, ...notesOut.map((note) => note.text), taskOut].join('\n\n'), ...(images.length ? { images } : {}) });
    if (prefilled) messages.push({ role: 'assistant', content: names(continueText ? `${prefill} ${continueText}` : prefill) });
  } else {
    const body: ChatMsg[] = history.map((message) => ({ role: message.role, content: names(message.content), ...(message.images ? { images: message.images } : {}) }));
    messages.push(...insertNotes(body, notesOut));
    if (continueText) messages.push({ role: 'assistant', content: names(continueText) });
    else if (tailOut) messages.push({ role: 'system', content: tailOut });
  }

  const brief = transcript ? names(`System message:\n${systemOut}\n\nTask, after the chat:\n${[...notesOut.map((note) => note.text), taskOut].join('\n\n')}${prefilled ? `\n\nThe reply starts after: ${prefill}` : ''}`) : '';
  const historyTokens = history.reduce((sum, message) => sum + message.tokens, 0);
  const part = (label: string, text: string): PromptPart => ({ label, tokens: estimateTokens(text) });
  const notePart = (note: (typeof notes)[number]) => {
    const where = transcript ? '' : note.depth === 0 ? ' (after the newest message)' : ` (${note.depth} from the end)`;
    return part(`${partLabel(note.id, layout)}${where}`, note.text);
  };
  // Notes go by depth among the messages; one deeper than the chat goes before all of it.
  const deepestFirst = transcript ? notes : [...notes].sort((a, b) => b.depth - a.depth);
  const above = (note: (typeof notes)[number]) => !transcript && history.length > 0 && note.depth >= history.length;
  const parts = [
    ...systemSections.map((section) => part(partLabel(section.id, layout), section.text.trim())),
    ...deepestFirst.filter(above).map(notePart),
    ...(withHistory ? [{ label: `Chat history (${history.length} ${history.length === 1 ? 'message' : 'messages'})`, tokens: historyTokens }] : []),
    ...deepestFirst.filter((note) => !above(note)).map(notePart),
    ...(tail && (transcript || !continueText) ? [part(transcript ? 'Task' : 'Closing instruction', tail)] : []),
  ];
  return {
    parts,
    brief,
    stop: prefill ? STOP_AT_NEXT_SPEAKER : [],
    messages,
    historyIds: history.map((message) => message.id),
    systemTokens: fixedTokens,
    historyTokens,
    droppedMessages: before - history.length,
  };
}
