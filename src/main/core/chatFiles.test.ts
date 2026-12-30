import { describe, expect, it } from 'vitest';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { exportChat, importChat, parseSillyTavernChat, searchMessages } from './chatFiles';
import { importDump, parseDumpBuffer } from './dump';
import { DEFAULT_SETTINGS } from './settings';

function library() {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const character = store.createCharacter({ name: 'Ada' });
  return { store, character };
}

const settings = { ...DEFAULT_SETTINGS, userName: 'Sam' };
const jsonl = (...rows: object[]) => rows.map((row) => JSON.stringify(row)).join('\n');

const SAMPLE = jsonl(
  { user_name: 'Kim', character_name: 'Seraphina', create_date: '2024-1-5 @15h 20m 10s 0ms', chat_metadata: {} },
  { name: 'Seraphina', is_user: false, send_date: '2024-1-5 @15h 20m 11s 0ms', mes: 'Hello, {{user}}.', swipes: ['Hi.', 'Hello, {{user}}.'], swipe_id: 1 },
  { name: 'Kim', is_user: true, send_date: 1704468100000, mes: 'Where is the Lantern?' },
  { name: 'System', is_user: false, extra: { type: 'narrator' }, send_date: '2024-01-05T15:22:00.000Z', mes: 'Night falls.' },
  { name: 'Guard', is_user: false, is_system: true, mes: 'Halt.' },
);

describe('chat files', () => {
  it('imports a SillyTavern chat into a character with its speakers, swipes and hidden messages', () => {
    const { store, character } = library();
    const thread = importChat(store, character.id, parseSillyTavernChat(SAMPLE), 'Old chat');
    const messages = store.listMessages(thread.id);
    expect(messages.map((message) => [message.characterId, message.name, message.message])).toEqual([
      [character.id, null, 'Hello, {{user}}.'],
      [-1, null, 'Where is the Lantern?'],
      [-2, 'System', 'Night falls.'],
      [character.id, 'Guard', 'Halt.'],
    ]);
    expect(messages[0].variants).toEqual(['Hi.', null]);
    expect(messages[3].hiddenFrom).toEqual(['ai']);
    expect(messages[1].creationTime).toBe(1704468100000);
    expect(store.getThread(thread.id)?.userCharacter?.name).toBe('Kim');
    expect(store.getThread(thread.id)?.name).toBe('Old chat');
  });

  it('refuses a file that is not a chat', () => {
    expect(() => parseSillyTavernChat('nonsense')).toThrow(/line 1/);
    expect(() => parseSillyTavernChat(jsonl({ user_name: 'a', character_name: 'b' }))).toThrow(/no chat messages/);
  });

  it('exports a chat that imports back the same', () => {
    const { store, character } = library();
    const thread = importChat(store, character.id, parseSillyTavernChat(SAMPLE), 'Old chat');
    const written = exportChat(store, thread, store.listMessages(thread.id), settings, 'jsonl');
    const again = parseSillyTavernChat(written);
    expect(again.userName).toBe('Kim');
    expect(again.messages.map((message) => [message.author, message.text, message.hidden])).toEqual([
      ['character', 'Hello, Kim.', false],
      ['user', 'Where is the Lantern?', false],
      ['narrator', 'Night falls.', false],
      ['character', 'Halt.', true],
    ]);
    expect(again.messages[0]).toMatchObject({ swipes: ['Hi.', 'Hello, Kim.'], swipeId: 1, name: '' });
  });

  it('exports plain text and Markdown with names filled in', () => {
    const { store, character } = library();
    const thread = importChat(store, character.id, parseSillyTavernChat(SAMPLE), 'Old chat');
    const messages = store.listMessages(thread.id).slice(0, 2);
    expect(exportChat(store, thread, messages, settings, 'txt')).toBe('Ada: Hello, Kim.\n\nKim: Where is the Lantern?\n');
    expect(exportChat(store, thread, messages, settings, 'md')).toBe('# Old chat\n\n**Ada:**\n\nHello, Kim.\n\n**Kim:**\n\nWhere is the Lantern?\n');
  });

  it('finds text in any chat whatever its case, and says when there are more matches', () => {
    const { store, character } = library();
    const thread = importChat(store, character.id, parseSillyTavernChat(SAMPLE), 'Old chat');
    const found = searchMessages(store, 'lantern', settings);
    expect(found).toEqual({
      more: false,
      matches: [expect.objectContaining({ threadId: thread.id, characterId: character.id, speaker: 'Kim', before: 'Where is the ', match: 'Lantern', after: '?' })],
    });
    expect(searchMessages(store, 'l', settings, 1)).toMatchObject({ more: true, matches: [expect.anything()] });
    expect(searchMessages(store, '  ', settings).matches).toEqual([]);
  });
});
