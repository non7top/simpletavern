import type {
  Character,
  CharacterSummary,
  Message,
  NewChatOptions,
  NewCharacter,
  Thread,
  ThreadSummary,
} from '../../shared/types';
import { changeTags, cleanTags } from '../../shared/characterLibrary';
import { type Db, inTransaction } from './db';
import { fixTypes, newCharacterRow, newMessageRow, newThreadRow } from './rows';

type Row = { raw: string };

const parse = <T>(row: unknown): T | undefined => (row ? (JSON.parse((row as Row).raw) as T) : undefined);

export interface RawRow {
  seq: number;
  row: Record<string, unknown>;
}

export class Store {
  constructor(readonly db: Db) {}

  getKv(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  setKv(key: string, value: string): void {
    this.db.prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  nextId(table: 'characters' | 'threads' | 'messages'): number {
    const row = this.db.prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS id FROM ${table}`).get() as { id: number };
    return row.id;
  }

  hasData(): boolean {
    const row = this.db.prepare('SELECT (SELECT COUNT(*) FROM characters) + (SELECT COUNT(*) FROM threads) AS n').get() as { n: number };
    return row.n > 0;
  }

  // Characters

  listCharacters(): CharacterSummary[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.name, c.last_message_time AS lastMessageTime, c.raw,
                (SELECT COUNT(*) FROM threads t WHERE t.character_id = c.id) AS threadCount
         FROM characters c ORDER BY c.last_message_time DESC, c.id`,
      )
      .all() as { id: number; name: string; lastMessageTime: number; raw: string; threadCount: number }[];
    return rows.map((row) => {
      const character = JSON.parse(row.raw) as Character;
      return {
        id: row.id,
        name: row.name,
        avatarUrl: character.avatar?.url ?? '',
        avatarShape: character.avatar?.shape ?? '',
        lastMessageTime: row.lastMessageTime,
        creationTime: character.creationTime ?? 0,
        tags: cleanTags(character.tags),
        favorite: character.favorite === true,
        hidden: character.hidden === true,
        threadCount: row.threadCount,
      };
    });
  }

  // Tags and the favorite flag of several characters at once. An empty tag list or a false flag leaves no key behind.
  updateCharacters(ids: number[], change: { addTags?: string[]; removeTags?: string[]; favorite?: boolean }): void {
    inTransaction(this.db, () => {
      for (const id of ids) {
        const character = this.getCharacter(id);
        if (!character) continue;
        const { tags: _tags, favorite: _favorite, ...rest } = character;
        const tags = changeTags(character.tags, { add: change.addTags ?? [], remove: change.removeTags ?? [] });
        const favorite = change.favorite ?? character.favorite === true;
        this.saveCharacter({ ...rest, ...(tags.length ? { tags } : {}), ...(favorite ? { favorite: true } : {}) } as Character);
      }
    });
  }

  getCharacter(id: number): Character | undefined {
    return parse<Character>(this.db.prepare('SELECT raw FROM characters WHERE id = ?').get(id));
  }

  allCharacters(): Character[] {
    return (this.db.prepare('SELECT raw FROM characters ORDER BY id').all() as Row[]).map((row) => JSON.parse(row.raw) as Character);
  }

  saveCharacter(character: Character): void {
    fixTypes(character);
    this.db
      .prepare('UPDATE characters SET name = ?, last_message_time = ?, raw = ? WHERE id = ?')
      .run(character.name, character.lastMessageTime ?? 0, JSON.stringify(character), character.id);
  }

  insertCharacterRow(character: Character): void {
    fixTypes(character);
    this.db
      .prepare('INSERT INTO characters (id, name, last_message_time, raw) VALUES (?, ?, ?, ?)')
      .run(character.id, character.name, character.lastMessageTime ?? 0, JSON.stringify(character));
  }

  createCharacter(input: NewCharacter, now = Date.now()): Character {
    const character = newCharacterRow(input, this.nextId('characters'), now);
    this.insertCharacterRow(character);
    return character;
  }

  // A new character with the same text, avatar, tags and settings, and no chats. Lore books are shared by their address, not copied.
  duplicateCharacter(id: number, now = Date.now()): Character {
    const source = this.getCharacter(id);
    if (!source || source.hidden === true) throw new Error(`Character ${id} not found`);
    const { id: _id, uuid: _uuid, hidden: _hidden, favorite: _favorite, ...rest } = structuredClone(source);
    const copy = { ...rest, name: `${source.name} (copy)`, creationTime: now, lastMessageTime: 0 };
    const row = newCharacterRow(copy as NewCharacter, this.nextId('characters'), now);
    this.insertCharacterRow(row);
    return row;
  }

  // The character behind chats that have none; made on first use.
  narratorCharacter(now = Date.now()): Character {
    return this.allCharacters().find((character) => character.hidden === true) ?? this.createCharacter({ name: 'Narrator', hidden: true }, now);
  }

  deleteCharacter(id: number): void {
    inTransaction(this.db, () => {
      for (const thread of this.listThreads(id)) this.deleteThread(thread.id);
      this.db.prepare('DELETE FROM characters WHERE id = ?').run(id);
    });
  }

  // Threads

  listThreads(characterId: number): ThreadSummary[] {
    return this.threadSummaries(characterId);
  }

  listAllThreads(): ThreadSummary[] {
    return this.threadSummaries(null);
  }

  private threadSummaries(characterId: number | null): ThreadSummary[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.character_id AS characterId, t.name, t.last_message_time AS lastMessageTime, t.raw,
                (SELECT COUNT(*) FROM messages m WHERE m.thread_id = t.id) AS messageCount
         FROM threads t WHERE (?1 IS NULL OR t.character_id = ?1) ORDER BY t.last_message_time DESC, t.id DESC`,
      )
      .all(characterId) as { id: number; characterId: number; name: string; lastMessageTime: number; raw: string; messageCount: number }[];
    const ids = new Set((this.db.prepare('SELECT id FROM threads').all() as { id: number }[]).map((row) => row.id));
    return rows.map((row) => {
      const thread = JSON.parse(row.raw) as Thread;
      const parentId = (thread.branchedFrom as { threadId?: unknown } | undefined)?.threadId;
      return {
        id: row.id,
        characterId: row.characterId,
        name: row.name,
        lastMessageTime: row.lastMessageTime,
        messageCount: row.messageCount,
        isFav: thread.isFav === true,
        ...(typeof parentId === 'number' && ids.has(parentId) ? { parentId } : {}),
      };
    });
  }

  getThread(id: number): Thread | undefined {
    return parse<Thread>(this.db.prepare('SELECT raw FROM threads WHERE id = ?').get(id));
  }

  saveThread(thread: Thread): void {
    fixTypes(thread);
    this.db
      .prepare('UPDATE threads SET character_id = ?, name = ?, last_message_time = ?, raw = ? WHERE id = ?')
      .run(thread.characterId, thread.name, thread.lastMessageTime ?? 0, JSON.stringify(thread), thread.id);
  }

  insertThreadRow(thread: Thread): void {
    fixTypes(thread);
    this.db
      .prepare('INSERT INTO threads (id, character_id, name, last_message_time, raw) VALUES (?, ?, ?, ?, ?)')
      .run(thread.id, thread.characterId, thread.name, thread.lastMessageTime ?? 0, JSON.stringify(thread));
  }

  // A new thread starts with the character's initial messages, as the Perchance page does.
  createThread(characterId: number, name?: string, now = Date.now(), options: NewChatOptions = {}): Thread {
    const character = this.getCharacter(characterId);
    if (!character) throw new Error(`Character ${characterId} not found`);
    return inTransaction(this.db, () => {
      const thread = newThreadRow(
        {
          characterId,
          ...(options.withoutUser ? { withoutUser: true } : {}),
          ...(options.withoutCharacter ? { withoutCharacter: true } : {}),
          name: name || `Chat ${new Date(now).toISOString().slice(0, 16).replace('T', ' ')}`,
          loreBookId: this.nextId('threads'),
          modelName: character.modelName,
          ...(character.shortcutButtons?.length ? { shortcutButtons: character.shortcutButtons.map((shortcut) => ({ ...shortcut })) } : {}),
        },
        this.nextId('threads'),
        now,
      );
      this.insertThreadRow(thread);
      const authors: Record<string, number> = { ai: characterId, user: -1, system: -2 };
      // The alternate greetings of an imported card become swipes of the first greeting.
      const card = character.importedCard as { alternateGreetings?: unknown } | undefined;
      let alternates = Array.isArray(card?.alternateGreetings) ? card.alternateGreetings.filter((text): text is string => typeof text === 'string' && text.trim() !== '') : [];
      for (const initial of character.initialMessages ?? []) {
        const speaker = authors[initial.author] ?? characterId;
        const swipes = initial.author === 'ai' ? alternates : [];
        if (swipes.length) alternates = [];
        this.insertMessage(thread.id, {
          characterId: speaker,
          message: initial.content,
          name: speaker === -2 ? 'Narrator' : null,
          ...(swipes.length ? { variants: [null, ...swipes] } : {}),
        }, now);
      }
      return thread;
    });
  }

  // A copy of the chat up to and including one message, as an ordinary thread that remembers where it came from.
  // Its own lore entries are copied too, so editing them does not change the parent.
  branchThread(threadId: number, messageId: number, name?: string, now = Date.now()): Thread {
    const parent = this.getThread(threadId);
    if (!parent) throw new Error('Thread not found');
    const messages = this.listMessages(threadId);
    const cut = messages.findIndex((message) => message.id === messageId);
    if (cut < 0) throw new Error('Message not found in this chat');
    return inTransaction(this.db, () => {
      const id = this.nextId('threads');
      const { branchedFrom: _old, checkpoints: _checkpoints, ...rest } = structuredClone(parent);
      const thread = newThreadRow({ ...rest, name: name?.trim() || `${parent.name} (branch)`, loreBookId: id, creationTime: now, lastMessageTime: now, lastViewTime: now, branchedFrom: { threadId, messageId } }, id, now);
      this.insertThreadRow(thread);
      const copies = new Map<number, number>();
      for (const message of messages.slice(0, cut + 1)) {
        const copy = { ...structuredClone(message), id: this.nextId('messages'), threadId: id };
        copies.set(message.id, copy.id);
        this.insertMessageRow(copy);
      }
      for (const message of this.listMessages(id)) {
        if (Array.isArray(message.messageIdsUsed)) message.messageIdsUsed = message.messageIdsUsed.flatMap((used) => copies.get(used) ?? []);
        if (Array.isArray(message.summariesUsed)) message.summariesUsed = message.summariesUsed.flatMap((use) => (copies.has(use.messageId) ? [{ ...use, messageId: copies.get(use.messageId) as number }] : []));
        this.saveMessage(message);
      }
      const lore = this.rawRows('lore');
      let nextLoreId = lore.reduce((max, { row }) => Math.max(max, Number(row.id) || 0), 0);
      for (const { row } of lore) {
        if (row.bookUrl === '' && Number(row.bookId) === parent.loreBookId) this.insertRawRow('lore', { ...structuredClone(row), id: ++nextLoreId, bookId: id });
      }
      return thread;
    });
  }

  deleteThread(id: number): void {
    inTransaction(this.db, () => {
      this.db.prepare('DELETE FROM messages WHERE thread_id = ?').run(id);
      this.db.prepare('DELETE FROM threads WHERE id = ?').run(id);
    });
  }

  // Messages

  listMessages(threadId: number): Message[] {
    const rows = this.db.prepare('SELECT raw FROM messages WHERE thread_id = ? ORDER BY ord, id').all(threadId) as Row[];
    return rows.map((row) => JSON.parse(row.raw) as Message);
  }

  getMessage(id: number): Message | undefined {
    return parse<Message>(this.db.prepare('SELECT raw FROM messages WHERE id = ?').get(id));
  }

  saveMessage(message: Message): void {
    fixTypes(message);
    this.db
      .prepare('UPDATE messages SET thread_id = ?, ord = ?, character_id = ?, raw = ? WHERE id = ?')
      .run(message.threadId, message.order, message.characterId, JSON.stringify(message), message.id);
  }

  insertMessageRow(message: Message): void {
    fixTypes(message);
    this.db
      .prepare('INSERT INTO messages (id, thread_id, ord, character_id, raw) VALUES (?, ?, ?, ?, ?)')
      .run(message.id, message.threadId, message.order, message.characterId, JSON.stringify(message));
  }

  insertMessage(
    threadId: number,
    fields: Partial<Message> & { characterId: number; message: string },
    now = Date.now(),
  ): Message {
    const last = this.db.prepare('SELECT MAX(ord) AS ord FROM messages WHERE thread_id = ?').get(threadId) as { ord: number | null };
    const message = newMessageRow({ ...fields, threadId }, this.nextId('messages'), last.ord === null ? 0 : last.ord + 1, now);
    this.insertMessageRow(message);
    return message;
  }

  deleteMessage(id: number): void {
    this.db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  }

  touchThread(threadId: number, now = Date.now()): void {
    const thread = this.getThread(threadId);
    if (!thread) return;
    thread.lastMessageTime = now;
    this.saveThread(thread);
    const character = this.getCharacter(thread.characterId);
    if (character) {
      character.lastMessageTime = now;
      this.saveCharacter(character);
    }
  }

  // Rows of dump tables the core does not model (lore, summaries, memories, caches, misc).

  rawRows(table: string): RawRow[] {
    const rows = this.db.prepare('SELECT seq, raw FROM raw_rows WHERE table_name = ? ORDER BY seq').all(table) as { seq: number; raw: string }[];
    return rows.map((row) => ({ seq: row.seq, row: JSON.parse(row.raw) as Record<string, unknown> }));
  }

  insertRawRow(table: string, row: Record<string, unknown>): number {
    const next = this.db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM raw_rows WHERE table_name = ?').get(table) as { seq: number };
    this.db.prepare('INSERT INTO raw_rows (table_name, seq, raw) VALUES (?, ?, ?)').run(table, next.seq, JSON.stringify(row));
    return next.seq;
  }

  updateRawRow(table: string, seq: number, row: Record<string, unknown>): void {
    this.db.prepare('UPDATE raw_rows SET raw = ? WHERE table_name = ? AND seq = ?').run(JSON.stringify(row), table, seq);
  }

  deleteRawRow(table: string, seq: number): void {
    this.db.prepare('DELETE FROM raw_rows WHERE table_name = ? AND seq = ?').run(table, seq);
  }
}

export { newMessageRow };
