import { limitOr, MEMORIES_LIMIT_DEFAULTS } from '../../shared/limits';
import { userNameFor } from '../../shared/names';
import { withLibraryPersona } from '../../shared/personas';
import type { AddonContext, AddonModule, HistoryMessage } from '../../main/addons/api';
import { stripThinking } from '../../main/core/llm';
import { toHistory } from '../../main/core/prompt';
import type { EmbeddingService } from '../embeddings';
import { memoryMessages, type Note, parseNotes, pendingSegment, pickNotes } from './logic';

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
    ]);
    const { db } = context.store;
    db.prepare('DELETE FROM a_memories_notes WHERE thread_id NOT IN (SELECT id FROM threads)').run();

    const notesOf = (threadId: number, model: string): Note[] =>
      (db.prepare('SELECT id, message_id AS messageId, text, vector FROM a_memories_notes WHERE thread_id = ? AND model = ? ORDER BY id').all(threadId, model) as { id: number; messageId: number; text: string; vector: string }[]).map((row) => ({
        id: row.id,
        messageId: row.messageId,
        text: row.text,
        vector: JSON.parse(row.vector) as number[],
      }));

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
      if (texts.length) {
        const vectors = await embeddings.embed(texts);
        const insert = db.prepare('INSERT INTO a_memories_notes (thread_id, message_id, model, text, vector) VALUES (?, ?, ?, ?, ?)');
        texts.forEach((text, index) => insert.run(threadId, messageId, embeddings.model(), text, JSON.stringify(vectors[index])));
      } else {
        db.prepare('INSERT INTO a_memories_notes (thread_id, message_id, model, text, vector) VALUES (?, ?, ?, ?, ?)').run(threadId, messageId, embeddings.model(), '', '[]');
      }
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
      db.prepare("UPDATE a_memories_notes SET text = '', vector = '[]' WHERE id = ?").run(Number((args as { id: number }).id));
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
        const notes = notesOf(prompt.thread.id, embeddings.model()).filter((note) => note.text !== '' && !skip.has(note.messageId));
        if (!notes.length) return [];
        const query = prompt.messages
          .filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '')
          .slice(-QUERY_MESSAGES)
          .map((message) => message.message.trim())
          .join('\n')
          .slice(-QUERY_CHARS);
        if (!query) return [];
        const [vector] = await embeddings.embed([query]);
        const budget = Math.min(limitOr(settings.maxTokens, MEMORIES_LIMIT_DEFAULTS.maxTokens), Math.floor(prompt.contextTokens / 8));
        const picked = pickNotes(notes, vector, { limit: limitOr(settings.maxNotes, MEMORIES_LIMIT_DEFAULTS.maxNotes), min: limitOr(settings.minSimilarity, MEMORIES_LIMIT_DEFAULTS.minSimilarity), tokens: budget });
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
