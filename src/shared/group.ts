import { mentionedCharacterId } from './chatCharacters';
import type { Message, Thread } from './types';

export type TurnOrder = 'natural' | 'list' | 'manual';

export interface GroupConfig {
  order: TurnOrder;
  // Characters that are not picked by the automatic order. /ai @Name still makes one speak.
  muted: number[];
  // Chance to speak when nobody was addressed, 0 to 100, by character id. A character without an entry has DEFAULT_TALK.
  talk: Record<string, number>;
  // Replies written after the first one when you send a message, and by the Auto button. 0 turns the auto mode off.
  turns: number;
}

export const DEFAULT_TALK = 50;
export const MAX_TURNS = 20;
export const DEFAULT_GROUP: GroupConfig = { order: 'manual', muted: [], talk: {}, turns: 0 };

const whole = (value: unknown, min: number, max: number): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(Math.floor(value), min), max) : null);

export function cleanGroup(value: unknown): GroupConfig {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const order: TurnOrder = input.order === 'natural' || input.order === 'list' ? input.order : 'manual';
  const muted = Array.isArray(input.muted) ? [...new Set(input.muted.filter((id): id is number => Number.isInteger(id) && id > 0))].sort((a, b) => a - b) : [];
  const talk: Record<string, number> = {};
  if (input.talk && typeof input.talk === 'object' && !Array.isArray(input.talk)) {
    for (const [key, raw] of Object.entries(input.talk)) {
      const chance = whole(raw, 0, 100);
      if (/^[1-9]\d*$/.test(key) && chance !== null && chance !== DEFAULT_TALK) talk[key] = chance;
    }
  }
  return { order, muted, talk, turns: whole(input.turns, 0, MAX_TURNS) ?? 0 };
}

export const readGroup = (thread: Thread): GroupConfig => cleanGroup(thread.group);

// A chat left at the defaults stores nothing, so it exports like one that never had the option.
export function applyGroup(thread: Thread, config: GroupConfig): Thread {
  const { group: _old, ...rest } = thread;
  const clean = cleanGroup(config);
  return (JSON.stringify(clean) === JSON.stringify(DEFAULT_GROUP) ? rest : { ...rest, group: clean }) as Thread;
}

// The chat's character first, then the ones added with a button, each once, in button order.
export function memberIds(thread: Thread): number[] {
  const ids = [thread.characterId];
  for (const shortcut of thread.shortcutButtons ?? []) {
    const id = mentionedCharacterId(shortcut);
    if (id !== null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

export const talkOf = (config: GroupConfig, id: number): number => config.talk[String(id)] ?? DEFAULT_TALK;

export interface Member {
  id: number;
  name: string;
}

export interface TurnInput {
  members: Member[];
  config: GroupConfig;
  // The chat so far, oldest first. Messages hidden from the model are ignored.
  messages: Pick<Message, 'characterId' | 'message' | 'hiddenFrom'>[];
  // Someone has to answer (you just wrote), so a failed chance roll does not leave the chat without a reply.
  mustReply: boolean;
  // Auto mode: the manual order has no automatic speaker.
  auto?: boolean;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? '';

function positionOf(text: string, word: string): number {
  if (!word) return -1;
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(word)}(?![\\p{L}\\p{N}])`, 'iu').exec(text)?.index ?? -1;
}

// Where the member is addressed: by full name, or by first word ("Alice" finds "Alice Smith") when that word is at least
// three letters and no other member starts with it. A full name beats a first word, whatever their positions.
function mentionAt(text: string, member: Member, everyone: Member[]): { at: number; full: boolean } {
  const full = positionOf(text, member.name.trim());
  if (full >= 0) return { at: full, full: true };
  const first = firstWord(member.name);
  const shared = everyone.some((other) => other.id !== member.id && firstWord(other.name).toLowerCase() === first.toLowerCase());
  return { at: first.length >= 3 && !shared ? positionOf(text, first) : -1, full: false };
}

// Who writes the next message: a member's id, or null when nobody should.
export function nextSpeaker(input: TurnInput, random: () => number = Math.random): number | null {
  const { members, config } = input;
  const main = members[0];
  if (!main) return null;
  if (config.order === 'manual') return input.auto || config.muted.includes(main.id) ? null : main.id;
  const awake = members.filter((member) => !config.muted.includes(member.id));
  if (awake.length === 0) return null;
  const shown = input.messages.filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '');
  const last = shown.at(-1);
  const lastCharacter = shown.findLast((message) => message.characterId > 0)?.characterId;

  if (config.order === 'list') {
    const from = members.findIndex((member) => member.id === lastCharacter);
    for (let step = 1; step <= members.length; step += 1) {
      const member = members[(from + step + members.length) % members.length];
      if (!config.muted.includes(member.id)) return member.id;
    }
    return null;
  }

  const lastAuthor = last && last.characterId > 0 ? last.characterId : null;
  const others = awake.filter((member) => member.id !== lastAuthor);
  const candidates = others.length > 0 ? others : awake;
  const addressed = last
    ? candidates
        .map((member) => ({ member, ...mentionAt(last.message ?? '', member, members) }))
        .filter((entry) => entry.at >= 0)
        .sort((a, b) => Number(b.full) - Number(a.full) || a.at - b.at)
    : [];
  if (addressed.length > 0) return addressed[0].member.id;

  const shuffled = [...candidates];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[other]] = [shuffled[other], shuffled[index]];
  }
  const speaker = shuffled.find((member) => random() * 100 < talkOf(config, member.id));
  if (speaker) return speaker.id;
  if (!input.mustReply) return null;
  return shuffled.reduce((best, member) => (talkOf(config, member.id) > talkOf(config, best.id) ? member : best)).id;
}
