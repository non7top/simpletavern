import { limitOr, MEMORIES_LIMIT_DEFAULTS } from '../../shared/limits';
import { userNameFor } from '../../shared/names';
import { withLibraryPersona } from '../../shared/personas';
import type { AddonContext, AddonModule, HistoryMessage } from '../../main/addons/api';
import { stripThinking } from '../../main/core/llm';
import { toHistory } from '../../main/core/prompt';
import type { EmbeddingService } from '../embeddings';
import { fitTokens, memoryMessages, type Note, parseNotes, pendingSegment, pickNotes } from './logic';

export const DEFAULTS = { auto: true, ...MEMORIES_LIMIT_DEFAULTS };
const QUERY_MESSAGES = 3;
const QUERY_CHARS = 1500;
const CHUNK_MESSAGES = 20;

const embeddingsOf = (context: AddonContext) => {
  const service = context.services.use<EmbeddingService>('embeddings');
  return service?.available() ? service : undefined;
};

function threadHistory(context: AddonContext, threadId: number): { history: HistoryMessage[]; messageIds: number[] } | null {
  const { store } = context;
  const thread = store.getThread(threadId);
  const character = thread ? store.getCharacter(thread.characterId) : undefined;
  if (!thread || !character) return null;
  const characters = new Map(store.allCharacters().map((candidate) => [candidate.id, candidate]));
  const messages = store.listMessages(threadId);
  const userName = userNameFor(withLibraryPersona(thread, context.settings.all(), (id) => store.getCharacter(id)), character, context.settings.all().userName);
  return { history: toHistory({ messages, characters, thread }, userName), messageIds: messages.map((message) => message.id) };
}

export const memories: AddonModule = {
  manifest: {
    id: 'memories',
    name: 'Memories',
    description:
      'Writes short notes about the chat in the background with the background model, and adds the ones closest in meaning to the latest messages to the prompt. Needs the Embeddings addon with a model name.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
    requires: ['embeddings'],
  },
  register(context) {
    context.migrate([
      'CREATE TABLE a_memories_notes (id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL, message_id INTEGER NOT NULL, model TEXT NOT NULL, text TEXT NOT NULL, vector TEXT NOT NULL)',
      'CREATE INDEX a_memories_notes_thread ON a_memories_notes (thread_id)',
      // The vectors live in the shared index now; the index makes them again from the note text on its next sync.
      'ALTER TABLE a_memories_notes DROP COLUMN vector',
      // The id of a deleted chat is used again, so its notes go with it, also while the addon is off.
      `CREATE TRIGGER a_memories_chat_gone AFTER DELETE ON threads BEGIN
        DELETE FROM a_memories_notes WHERE thread_id = OLD.id;
      END`,
    ]);
    const { db } = context.store;
    db.prepare('DELETE FROM a_memories_notes WHERE thread_id NOT IN (SELECT id FROM threads)').run();

    const notesOf = (threadId: number): Note[] =>
      db.prepare("SELECT id, message_id AS messageId, text FROM a_memories_notes WHERE thread_id = ? AND text <> '' ORDER BY id").all(threadId) as unknown as Note[];

    type NoteRow = { id: number; threadId: number; text: string };
    const noteItems = (rows: NoteRow[]) => rows.map((row) => ({ id: String(row.id), chatId: row.threadId, title: row.text.slice(0, 60), text: row.text }));
    context.services.use<EmbeddingService>('embeddings')?.registerSource({
      id: 'memory',
      label: 'Memory notes',
      perChat: true,
      items: (scope) =>
        noteItems(
          (scope
            ? db.prepare("SELECT id, thread_id AS threadId, text FROM a_memories_notes WHERE text <> '' AND thread_id = ? ORDER BY id").all(scope.chatId)
            : db.prepare("SELECT id, thread_id AS threadId, text FROM a_memories_notes WHERE text <> '' ORDER BY id").all()) as unknown as NoteRow[],
        ),
      read: (ids) =>
        ids.length === 0
          ? []
          : noteItems(db.prepare(`SELECT id, thread_id AS threadId, text FROM a_memories_notes WHERE text <> '' AND id IN (${ids.map(() => '?').join(',')})`).all(...ids.map(Number)) as unknown as NoteRow[]),
    });

    const lastNotedId = (threadId: number): number => (db.prepare('SELECT COALESCE(MAX(message_id), 0) AS id FROM a_memories_notes WHERE thread_id = ?').get(threadId) as { id: number }).id;

    // A row with empty text marks messages as done: a block that gave no notes, or a note the user removed, is not written again.
    async function writeOnce(threadId: number, force: boolean): Promise<boolean> {
      const embeddings = embeddingsOf(context);
      const data = threadHistory(context, threadId);
      if (!embeddings || !data) return false;
      const settings = context.settings.get(DEFAULTS);
      const keep = force ? 0 : limitOr(settings.skipRecent, MEMORIES_LIMIT_DEFAULTS.skipRecent);
      const candidates = keep > 0 ? data.history.slice(0, Math.max(data.history.length - keep, 0)) : data.history;
      const segment = pendingSegment(candidates, lastNotedId(threadId), force ? 1 : limitOr(settings.everyMessages, MEMORIES_LIMIT_DEFAULTS.everyMessages), CHUNK_MESSAGES);
      if (!segment.length) return false;
      const reply = stripThinking(await context.llm.chat('background', memoryMessages(segment), { temperature: 0.3, maxTokens: limitOr(settings.noteTokens, MEMORIES_LIMIT_DEFAULTS.noteTokens) }));
      const texts = parseNotes(reply);
      const messageId = segment[segment.length - 1].id;
      const insert = db.prepare('INSERT INTO a_memories_notes (thread_id, message_id, model, text) VALUES (?, ?, ?, ?)');
      if (texts.length) texts.forEach((text) => insert.run(threadId, messageId, embeddings.model(), text));
      else insert.run(threadId, messageId, embeddings.model(), '');
      embeddings.requestSync({ chatId: threadId });
      context.notify.threadChanged(threadId);
      context.events.emit('written', { threadId, notes: texts.length });
      return true;
    }

    async function writeAll(threadId: number, force: boolean): Promise<void> {
      for (let round = 0; round < 20; round++) if (!(await writeOnce(threadId, force && round === 0))) break;
    }

    context.ipc.handle('list', (args) => {
      const threadId = Number((args as { threadId: number }).threadId);
      return (db.prepare("SELECT id, message_id AS messageId, text FROM a_memories_notes WHERE thread_id = ? AND text <> '' ORDER BY id").all(threadId) as { id: number; messageId: number; text: string }[]);
    });
    context.ipc.handle('remove', (args) => {
      const id = Number((args as { id: number }).id);
      const row = db.prepare('SELECT thread_id AS threadId FROM a_memories_notes WHERE id = ?').get(id) as { threadId: number } | undefined;
      db.prepare("UPDATE a_memories_notes SET text = '' WHERE id = ?").run(id);
      if (row) context.services.use<EmbeddingService>('embeddings')?.requestSync({ chatId: row.threadId });
    });
    context.ipc.handle('writeNow', (args) => {
      const threadId = Number((args as { threadId: number }).threadId);
      if (!embeddingsOf(context)) return { started: false, reason: 'Name an embedding model in Settings, under Embeddings, first.' };
      const queued = context.jobs.enqueue({ key: `thread-${threadId}`, label: 'Writing memories', run: () => writeAll(threadId, true) });
      return queued ? { started: true, reason: '' } : { started: false, reason: 'Memories of this chat are already being written.' };
    });

    return {
      promptSections: async (prompt) => {
        const embeddings = embeddingsOf(context);
        if (!embeddings) return [];
        const settings = context.settings.get(DEFAULTS);
        const recent = limitOr(settings.skipRecent, MEMORIES_LIMIT_DEFAULTS.skipRecent);
        const skip = new Set((recent > 0 ? prompt.messages.slice(-recent) : []).map((message) => message.id));
        const notes = notesOf(prompt.thread.id).filter((note) => !skip.has(note.messageId));
        if (!notes.length) return [];
        const query = prompt.messages
          .filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '')
          .slice(-QUERY_MESSAGES)
          .map((message) => message.message.trim())
          .join('\n')
          .slice(-QUERY_CHARS);
        if (!query) return [];
        const budget = Math.min(limitOr(settings.maxTokens, MEMORIES_LIMIT_DEFAULTS.maxTokens), Math.floor(prompt.contextTokens / 8));
        const limit = limitOr(settings.maxNotes, MEMORIES_LIMIT_DEFAULTS.maxNotes);
        const min = limitOr(settings.minSimilarity, MEMORIES_LIMIT_DEFAULTS.minSimilarity);
        let picked: Note[];
        // From the index when it holds notes; until its first sync after an upgrade, by embedding the notes now.
        if (embeddings.indexed('memory') > 0) {
          const byId = new Map(notes.map((note) => [String(note.id), note]));
          const hits = await embeddings.search(query, { sources: ['memory'], chatId: prompt.thread.id, itemIds: [...byId.keys()], limit, min });
          picked = fitTokens(hits.flatMap((hit) => byId.get(hit.itemId) ?? []), budget);
        } else {
          const [vector, ...vectors] = await embeddings.embed([query, ...notes.map((note) => note.text)]);
          picked = pickNotes(notes.map((note, index) => ({ ...note, vector: vectors[index] })), vector, { limit, min, tokens: budget });
        }
        if (!picked.length) return [];
        return [{ id: 'memories:notes', text: `Remembered from earlier in the story:\n${picked.map((note) => `- ${note.text}`).join('\n')}`, position: 'system', priority: 45 }];
      },
      afterGenerate: (event) => {
        const settings = context.settings.get(DEFAULTS);
        if (!settings.auto || !embeddingsOf(context)) return;
        context.jobs.enqueue({ key: `thread-${event.threadId}`, label: 'Writing memories', run: () => writeAll(event.threadId, false) });
      },
    };
  },
};
