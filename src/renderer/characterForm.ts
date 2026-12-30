import {
  DEFAULT_AVATAR_INSTRUCTION,
  DEFAULT_DESCRIPTION_INSTRUCTION,
  DEFAULT_DESCRIPTION_MAX_TOKENS,
  MAX_DESCRIPTION_MAX_TOKENS,
  MIN_DESCRIPTION_MAX_TOKENS,
} from '../shared/characterDescriptionPrompt';
import { formatTags, parseTags } from '../shared/characterLibrary';
import { formatInitialMessages, parseInitialMessages } from '../shared/initialMessages';
import type { AiGenerationNotes, Avatar, Character, Persona, Shortcut } from '../shared/types';
import { musicEntries, musicValue } from './music';
import { sceneUrl } from './scene';

export interface CharacterForm {
  name: string;
  role: string;
  avatarUrl: string;
  avatarSize: string;
  avatarShape: string;
  maxParagraphs: string;
  userName: string;
  userRole: string;
  userReminder: string;
  userAvatarUrl: string;
  userAvatarSize: string;
  userAvatarShape: string;
  reminder: string;
  writing: string;
  initial: string;
  messageStyle: string;
  background: string;
  music: string;
  imagePrefix: string;
  imageSuffix: string;
  imageTriggers: string;
  lore: string;
  fit: string;
  memory: string;
  shortcuts: string;
  customCode: string;
  systemName: string;
  systemAvatarUrl: string;
  placeholder: string;
  tags: string;
  metaTitle: string;
  metaDescription: string;
  metaImage: string;
  temperature: string;
  maxTokens: string;
  descriptionPrompt: string;
  descriptionInstruction: string;
  descriptionMaxTokens: string;
  avatarPrompt: string;
  avatarInstruction: string;
}

export const WRITING_PRESETS = ['@roleplay1', '@roleplay2'];

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const num = (value: unknown, fallback = ''): string => (typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback);

export function toForm(character: Partial<Character> | null): CharacterForm {
  const c = character ?? {};
  const ai: AiGenerationNotes = c.aiGeneration && typeof c.aiGeneration === 'object' ? c.aiGeneration : {};
  return {
    name: text(c.name),
    role: text(c.roleInstruction),
    avatarUrl: text(c.avatar?.url),
    avatarSize: num(c.avatar?.size, '1'),
    avatarShape: text(c.avatar?.shape) || 'square',
    maxParagraphs: num(c.maxParagraphCountPerMessage),
    userName: text(c.userCharacter?.name),
    userRole: text(c.userCharacter?.roleInstruction),
    userReminder: text(c.userCharacter?.reminderMessage),
    userAvatarUrl: text(c.userCharacter?.avatar?.url),
    userAvatarSize: num(c.userCharacter?.avatar?.size),
    userAvatarShape: text(c.userCharacter?.avatar?.shape) || 'default',
    reminder: text(c.reminderMessage),
    writing: c.generalWritingInstructions === undefined ? WRITING_PRESETS[0] : text(c.generalWritingInstructions),
    initial: formatInitialMessages(c.initialMessages ?? []),
    messageStyle: text(c.messageWrapperStyle),
    background: sceneUrl(c.scene?.background),
    music: musicEntries(c.scene?.music).join('\n'),
    imagePrefix: text(c.imagePromptPrefix),
    imageSuffix: text(c.imagePromptSuffix),
    imageTriggers: text(c.imagePromptTriggers),
    lore: (c.loreBookUrls ?? []).join('\n'),
    fit: text(c.fitMessagesInContextMethod) || 'summarizeOld',
    memory: text(c.autoGenerateMemories) || 'none',
    shortcuts: c.shortcutButtons?.length ? JSON.stringify(c.shortcutButtons, null, 2) : '',
    customCode: text(c.customCode),
    systemName: text(c.systemCharacter?.name),
    systemAvatarUrl: text(c.systemCharacter?.avatar?.url),
    placeholder: text(c.messageInputPlaceholder),
    tags: formatTags(c.tags),
    metaTitle: text(c.metaTitle),
    metaDescription: text(c.metaDescription),
    metaImage: text(c.metaImage),
    temperature: num(c.temperature, '0.8'),
    maxTokens: num(c.maxTokensPerMessage, '-1'),
    descriptionPrompt: text(ai.descriptionPrompt),
    descriptionInstruction: text(ai.descriptionInstruction) || DEFAULT_DESCRIPTION_INSTRUCTION,
    descriptionMaxTokens: num(ai.descriptionMaxTokens, String(DEFAULT_DESCRIPTION_MAX_TOKENS)),
    avatarPrompt: text(ai.avatarPrompt),
    avatarInstruction: text(ai.avatarInstruction) || DEFAULT_AVATAR_INSTRUCTION,
  };
}

// The default instructions are not stored, so a later improvement to them reaches characters that never customized them.
function aiNotes(base: AiGenerationNotes | undefined, form: CharacterForm): AiGenerationNotes {
  const custom = (value: string, fallback: string) => (value.trim() && value.trim() !== fallback ? value : undefined);
  const notes: AiGenerationNotes = {
    ...base,
    descriptionPrompt: form.descriptionPrompt,
    descriptionInstruction: custom(form.descriptionInstruction, DEFAULT_DESCRIPTION_INSTRUCTION),
    descriptionMaxTokens: number(form.descriptionMaxTokens, 'Description max tokens', MIN_DESCRIPTION_MAX_TOKENS, MAX_DESCRIPTION_MAX_TOKENS),
    avatarPrompt: form.avatarPrompt,
    avatarInstruction: custom(form.avatarInstruction, DEFAULT_AVATAR_INSTRUCTION),
  };
  return Object.fromEntries(Object.entries(notes).filter(([, value]) => value !== undefined)) as AiGenerationNotes;
}

function parseShortcuts(source: string): Shortcut[] {
  if (!source.trim()) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    throw new Error('Shortcut buttons must be a JSON list, or empty to use the defaults.');
  }
  const valid = Array.isArray(parsed) && parsed.every((item) => item && typeof item.name === 'string' && typeof item.message === 'string');
  if (!valid) throw new Error('Each shortcut button needs a "name" and a "message".');
  return parsed as Shortcut[];
}

function number(source: string, label: string, min: number, max: number): number {
  const value = Number(source);
  if (source.trim() === '' || !Number.isFinite(value) || value < min || value > max) throw new Error(`${label} must be a number from ${min} to ${max}.`);
  return value;
}

// Keeps the fields the form does not show; empty optional fields are removed rather than stored as "".
function persona(base: Persona | undefined, fields: { name: string; role?: string; reminder?: string; url: string; size: string; shape: string }) {
  const { name: _n, roleInstruction: _r, reminderMessage: _m, avatar: _a, ...rest } = base ?? {};
  const { size: _s, shape: _p, url: _u, ...avatarRest } = base?.avatar ?? {};
  const avatar: Avatar = { ...avatarRest };
  if (fields.url.trim()) avatar.url = fields.url.trim();
  if (fields.size.trim()) avatar.size = number(fields.size, 'Avatar size', 0.25, 8);
  if (fields.shape && fields.shape !== 'default') avatar.shape = fields.shape;
  const out: Persona & { avatar: Avatar } = { ...rest, avatar };
  if (fields.name.trim()) out.name = fields.name.trim();
  if (fields.role?.trim()) out.roleInstruction = fields.role;
  if (fields.reminder?.trim()) out.reminderMessage = fields.reminder;
  return out;
}

export function applyForm(base: Partial<Character>, form: CharacterForm): Partial<Character> & { name: string } {
  if (!form.name.trim()) throw new Error('Give the character a name.');
  const maxParagraphs = form.maxParagraphs ? Number(form.maxParagraphs) : undefined;
  const types = { ...base.$types };
  if (maxParagraphs === undefined) types.maxParagraphCountPerMessage = 'undef';
  else delete types.maxParagraphCountPerMessage;
  const scene = base.scene ?? {};
  const urlObject = (old: unknown, url: string) => ({ ...(old && typeof old === 'object' ? old : {}), url: url.trim() });
  const avatarKept: Avatar = { ...base.avatar, url: form.avatarUrl.trim(), size: number(form.avatarSize, 'Avatar size', 0.25, 8), shape: form.avatarShape };

  return {
    ...base,
    name: form.name.trim(),
    tags: parseTags(form.tags),
    roleInstruction: form.role,
    avatar: avatarKept,
    maxParagraphCountPerMessage: maxParagraphs,
    userCharacter: persona(base.userCharacter, { name: form.userName, role: form.userRole, reminder: form.userReminder, url: form.userAvatarUrl, size: form.userAvatarSize, shape: form.userAvatarShape }),
    systemCharacter: persona(base.systemCharacter, { name: form.systemName, url: form.systemAvatarUrl, size: '', shape: '' }),
    reminderMessage: form.reminder,
    generalWritingInstructions: form.writing,
    initialMessages: parseInitialMessages(form.initial),
    messageWrapperStyle: form.messageStyle,
    scene: { ...scene, background: urlObject(scene.background, form.background), music: musicValue(scene.music, form.music) },
    imagePromptPrefix: form.imagePrefix,
    imagePromptSuffix: form.imageSuffix,
    imagePromptTriggers: form.imageTriggers,
    loreBookUrls: form.lore.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    fitMessagesInContextMethod: form.fit,
    autoGenerateMemories: form.memory,
    shortcutButtons: parseShortcuts(form.shortcuts),
    customCode: form.customCode,
    messageInputPlaceholder: form.placeholder,
    metaTitle: form.metaTitle,
    metaDescription: form.metaDescription,
    metaImage: form.metaImage,
    temperature: number(form.temperature, 'Temperature', 0, 2),
    maxTokensPerMessage: form.maxTokens.trim() === '-1' ? -1 : number(form.maxTokens, 'Max tokens per message (or -1 for no limit)', 16, 1000000),
    aiGeneration: aiNotes(base.aiGeneration, form),
    $types: types,
  };
}
