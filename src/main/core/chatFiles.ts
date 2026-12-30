import { userNameFor } from '../../shared/names';
import { withLibraryPersona } from '../../shared/personas';
import type { Message, MessageMatch, MessageSearch, Settings, Thread } from '../../shared/types';
import { inTransaction } from './db';
import { newThreadRow } from './rows';
import type { Store } from './store';

export const MAX_CHAT_FILE_BYTES = 50 * 1024 * 1024;
export const SEARCH_LIMIT = 200;
const AROUND = 60;

export type ChatFileFormat = 'txt' | 'md' | 'jsonl';

type NameSettings = Pick<Settings, 'userName' | 'personas' | 'defaultPersonaId' | 'personaByCharacter'>;

// The names a chat shows, resolved as the chat window does.
function namesOf(store: Store, thread: Thread, settings: NameSettings) {
  const character = store.getCharacter(thread.characterId);
  const user = userNameFor(withLibraryPersona(thread, settings, (id) => store.getCharacter(id)), character, settings.userName);
  const narrator = thread.systemCharacter?.name?.trim() || character?.systemCharacter?.name?.trim() || 'Narrator';
  const char = character?.name ?? 'Character';
  const others = new Map<number, string>();
  const speaker = (message: Message): string => {
    if (message.characterId === -1) return user;
    if (message.name) return message.name;
    if (message.characterId === -2) return narrator;
    if (!others.has(message.characterId)) others.set(message.characterId, store.getCharacter(message.characterId)?.name ?? char);
    return others.get(message.characterId) as string;
  };
  const filled = (text: string) => text.replace(/\{\{char\}\}/gi, () => char).replace(/\{\{user\}\}/gi, () => user);
  return { user, char, speaker, filled };
}

export function exportChat(store: Store, thread: Thread, messages: Message[], settings: NameSettings, format: ChatFileFormat): string {
  const { user, char, speaker, filled } = namesOf(store, thread, settings);
  if (format === 'txt') return `${messages.map((message) => `${speaker(message)}: ${filled(message.message)}`).join('\n\n')}\n`;
  if (format === 'md') return `${[`# ${thread.name}`, ...messages.map((message) => `**${speaker(message)}:**\n\n${filled(message.message)}`)].join('\n\n')}\n`;
  const header = { user_name: user, character_name: char, create_date: new Date(thread.creationTime || 0).toISOString(), chat_metadata: {} };
  const lines = messages.map((message) => {
    const variants = message.variants ?? [];
    return {
      name: speaker(message),
      is_user: message.characterId === -1,
      is_system: message.hiddenFrom?.includes('ai') === true,
      send_date: new Date(message.creationTime || 0).toISOString(),
      mes: filled(message.message),
      ...(variants.length > 1 ? { swipes: variants.map((variant) => filled(variant ?? message.message)), swipe_id: Math.max(variants.indexOf(null), 0) } : {}),
      extra: message.characterId === -2 ? { type: 'narrator' } : {},
    };
  });
  return `${[header, ...lines].map((line) => JSON.stringify(line)).join('\n')}\n`;
}

export interface ImportedMessage {
  author: 'user' | 'character' | 'narrator';
  // Empty when it is the chat's own character or user.
  name: string;
  text: string;
  time: number | null;
  swipes: string[];
  swipeId: number;
  hidden: boolean;
}

export interface ImportedChat {
  userName: string;
  messages: ImportedMessage[];
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

// SillyTavern has written the date as milliseconds, as ISO text and as "2024-1-5 @15h 20m 10s 123ms".
function sendTime(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const raw = text(value);
  const old = /^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s/.exec(raw);
  if (old) return new Date(Number(old[1]), Number(old[2]) - 1, Number(old[3]), Number(old[4]), Number(old[5]), Number(old[6])).getTime();
  const parsed = Date.parse(raw.replace(/(\d)(am|pm)\b/i, '$1 $2'));
  return Number.isNaN(parsed) ? null : parsed;
}

export function parseSillyTavernChat(content: string): ImportedChat {
  const rows = content
    .replace(/^\uFEFF/, '')
    .split('\n')
    .flatMap((line, index) => {
      if (!line.trim()) return [];
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error(`This is not a SillyTavern chat: line ${index + 1} is not JSON.`);
      }
      return row && typeof row === 'object' && !Array.isArray(row) ? [row as Record<string, unknown>] : [];
    });
  const header = rows.find((row) => typeof row.mes !== 'string');
  const characterName = text(header?.character_name);
  const lines = rows.filter((row) => typeof row.mes === 'string');
  if (!lines.length) throw new Error('This file has no chat messages.');
  const headerUser = text(header?.user_name) === 'unused' ? '' : text(header?.user_name);
  const userName = text(lines.find((row) => row.is_user === true)?.name) || headerUser;
  const messages = lines.map((row): ImportedMessage => {
    const extra = (row.extra ?? {}) as Record<string, unknown>;
    const author = row.is_user === true ? 'user' : extra.type === 'narrator' ? 'narrator' : 'character';
    const name = text(row.name);
    const swipes = Array.isArray(row.swipes) ? row.swipes.map(text) : [];
    const swipeId = typeof row.swipe_id === 'number' && row.swipe_id >= 0 && row.swipe_id < swipes.length ? Math.floor(row.swipe_id) : 0;
    const own = (author === 'user' && name === userName) || (author === 'character' && name === characterName);
    return { author, name: own ? '' : name, text: text(row.mes), time: sendTime(row.send_date), swipes: swipes.length > 1 ? swipes : [], swipeId, hidden: row.is_system === true };
  });
  return { userName, messages };
}

export function importChat(store: Store, characterId: number, chat: ImportedChat, name: string, now = Date.now()): Thread {
  const character = store.getCharacter(characterId);
  if (!character) throw new Error(`Character ${characterId} not found`);
  return inTransaction(store.db, () => {
    const id = store.nextId('threads');
    const times = chat.messages.flatMap((message) => message.time ?? []);
    const last = times.length ? Math.max(...times) : now;
    const thread = newThreadRow(
      {
        characterId,
        name,
        loreBookId: id,
        creationTime: times.length ? Math.min(...times) : now,
        lastMessageTime: last,
        modelName: character.modelName,
        ...(character.hidden === true ? { withoutCharacter: true } : {}),
        ...(chat.userName && chat.userName !== 'You' && chat.userName !== 'User' ? { userCharacter: { avatar: {}, name: chat.userName } } : {}),
      },
      id,
      now,
    );
    store.insertThreadRow(thread);
    for (const message of chat.messages) {
      const author = message.author === 'user' ? -1 : message.author === 'narrator' ? -2 : characterId;
      store.insertMessage(
        id,
        {
          characterId: author,
          message: message.text,
          name: message.name && message.name !== character.name ? message.name : author === -2 ? 'Narrator' : null,
          ...(message.swipes.length ? { variants: message.swipes.map((swipe, index) => (index === message.swipeId ? null : swipe)) } : {}),
          ...(message.hidden ? { hiddenFrom: ['ai'] } : {}),
        },
        message.time ?? now,
      );
    }
    if (last > (character.lastMessageTime ?? 0)) store.saveCharacter({ ...character, lastMessageTime: last });
    return thread;
  });
}

// Plain substring search in the text of every message, the most recently used chats first.
export function searchMessages(store: Store, query: string, settings: NameSettings, limit = SEARCH_LIMIT): MessageSearch {
  const needle = query.trim().toLowerCase();
  const matches: MessageMatch[] = [];
  if (!needle) return { matches, more: false };
  for (const summary of store.listAllThreads()) {
    const thread = store.getThread(summary.id);
    if (!thread) continue;
    const { speaker, filled } = namesOf(store, thread, settings);
    for (const message of store.listMessages(thread.id)) {
      const body = filled(message.message ?? '');
      const at = body.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      if (matches.length >= limit) return { matches, more: true };
      const end = at + needle.length;
      matches.push({
        threadId: thread.id,
        characterId: thread.characterId,
        messageId: message.id,
        threadName: thread.name,
        speaker: speaker(message),
        before: `${at > AROUND ? '...' : ''}${body.slice(Math.max(at - AROUND, 0), at)}`,
        match: body.slice(at, end),
        after: `${body.slice(end, end + AROUND)}${end + AROUND < body.length ? '...' : ''}`,
      });
    }
  }
  return { matches, more: false };
}
