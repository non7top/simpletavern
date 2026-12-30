import type { AddonContext, AddonModule } from '../../main/addons/api';
import type { Message } from '../../shared/types';
import { cosine, textKey } from './logic';
import { chunksOf, decodeVector, encodeVector, type IndexItem, mergeRanked, planSource, type SourcePlan, type StoredChunk } from './indexLogic';

export const DEFAULTS = { model: '', backend: 'server', auto: true, lastSync: 0 };
const BATCH = 32;
const LOOKUP_CHUNK = 400;
const MAX_PROBLEMS = 300;

// Something that makes vectors. The server backend below is the default; an addon can offer another.
export interface EmbeddingBackend {
  id: string;
  label: string;
  // The model name; with the backend id it identifies the vectors it makes.
  model: () => string;
  available: () => boolean;
  embed: (texts: string[]) => Promise<number[][]>;
}

// Something that offers text to index. The source reads its own format, so the index never needs to.
export interface IndexSource {
  id: string;
  label: string;
  // Items belong to a chat and can be synced for one chat alone.
  perChat?: boolean;
  items: (scope?: { chatId: number }) => IndexItem[];
  read: (ids: string[]) => IndexItem[];
}

export interface SearchHit {
  source: string;
  itemId: string;
  chunk: number;
  chatId: number | null;
  title: string;
  text: string;
  score: number;
}

export interface SearchOptions {
  sources?: string[];
  chatId?: number;
  limit: number;
  min: number;
  // Only these items, by id (for a search in one source).
  itemIds?: string[];
  // Words to match as well as the meaning (hybrid search).
  keywords?: string[];
}

// What other addons get from services.use('embeddings').
export interface EmbeddingService {
  // False until a backend has a model.
  available: () => boolean;
  // Names the vectors in the cache and the index: the model, prefixed with the backend id when it is not the server one.
  model: () => string;
  // One vector per text, from the cache when the model and text were seen before.
  embed: (texts: string[]) => Promise<number[][]>;
  registerBackend: (backend: EmbeddingBackend) => void;
  registerSource: (source: IndexSource) => void;
  // Asks for a background sync of what changed. With a chat, only that chat's items.
  requestSync: (scope?: { chatId: number }) => void;
  // How many chunks of a source are in the index for the current model.
  indexed: (source: string) => number;
  // The same, for each item of the source that has any.
  indexedItems: (source: string) => Map<string, number>;
  // The indexed chunks closest in meaning to the query, with the text read back from the source.
  search: (query: string, options: SearchOptions) => Promise<SearchHit[]>;
}

export interface SourceStatus {
  id: string;
  label: string;
  counts: SourcePlan['counts'];
}

export interface Problem {
  source: string;
  itemId: string;
  title: string;
  chatId: number | null;
  state: 'stale' | 'missing' | 'orphaned';
}

export interface IndexStatus {
  backend: string;
  backends: { id: string; label: string; available: boolean }[];
  model: string;
  // True when the model was chosen from the server's list because none is named.
  picked: boolean;
  auto: boolean;
  running: boolean;
  paused: boolean;
  lastSync: number;
  sources: SourceStatus[];
  problems: Problem[];
  hiddenProblems: number;
  vectors: number;
}

interface IndexRow {
  source: string;
  item_id: string;
  chunk: number;
  chat_id: number | null;
  vector: Uint8Array;
}

export const embeddings: AddonModule = {
  manifest: {
    id: 'embeddings',
    name: 'Embeddings',
    description: 'Turns text into vectors with an embedding model, keeps an index of what you import and write, and tracks what is indexed. Needs a model name in Settings.',
    version: '2.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    context.migrate([
      'CREATE TABLE a_embeddings_cache (key TEXT PRIMARY KEY, model TEXT NOT NULL, vector TEXT NOT NULL)',
      `CREATE TABLE a_embeddings_index (
        source TEXT NOT NULL, item_id TEXT NOT NULL, chunk INTEGER NOT NULL, chat_id INTEGER, hash TEXT NOT NULL,
        model TEXT NOT NULL, dims INTEGER NOT NULL, vector BLOB NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (source, item_id, chunk)
      ); CREATE INDEX a_embeddings_index_chat ON a_embeddings_index (source, chat_id)`,
    ]);
    const db = context.store.db;
    const backends = new Map<string, EmbeddingBackend>();
    const sources = new Map<string, IndexSource>();
    let running = false;
    let paused = false;
    let dirty: { chatId?: number } | 'all' | null = null;

    const settings = () => context.settings.get(DEFAULTS);
    const backend = (): EmbeddingBackend | undefined => backends.get(String(settings().backend)) ?? backends.get('server');
    const modelName = () => backend()?.model().trim() ?? '';
    const modelKey = (): string => {
      const active = backend();
      const name = modelName();
      return !active || !name ? '' : active.id === 'server' ? name : `${active.id}:${name}`;
    };
    const available = () => modelKey() !== '' && (backend()?.available() ?? false);

    // With no model named, the server's loaded embedding model, else its first one.
    let picked = '';
    const pickModel = async (): Promise<void> => {
      picked = '';
      if (String(settings().model ?? '').trim()) return;
      try {
        const offered = (await context.llm.models()).filter((entry) => entry.type === 'embedding');
        picked = (offered.find((entry) => entry.loaded) ?? offered[0])?.key ?? '';
      } catch {
        picked = '';
      }
    };
    const serverModel = () => String(settings().model ?? '').trim() || picked;

    backends.set('server', {
      id: 'server',
      label: 'Server (/embeddings of the configured server)',
      model: serverModel,
      available: () => serverModel() !== '',
      embed: (texts) => context.llm.embed(serverModel(), texts),
    });

    const cached = (keys: string[]): Map<string, number[]> => {
      const found = new Map<string, number[]>();
      for (let start = 0; start < keys.length; start += LOOKUP_CHUNK) {
        const chunk = keys.slice(start, start + LOOKUP_CHUNK);
        const rows = db.prepare(`SELECT key, vector FROM a_embeddings_cache WHERE key IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as { key: string; vector: string }[];
        for (const row of rows) found.set(row.key, JSON.parse(row.vector) as number[]);
      }
      return found;
    };

    const embedWith = async (active: EmbeddingBackend, texts: string[]): Promise<number[][]> => {
      const vectors = await active.embed(texts);
      if (vectors.length !== texts.length) throw new Error(`The embedding backend returned ${vectors.length} vectors for ${texts.length} texts.`);
      return vectors;
    };

    const embed = async (texts: string[]): Promise<number[][]> => {
      const active = backend();
      const name = modelKey();
      if (!active || !available()) throw new Error('No embedding model is set. Name one in Settings, under Embeddings.');
      const inputs = texts.map((text) => text.trim() || ' ');
      const keys = inputs.map((text) => textKey(name, text));
      const known = cached([...new Set(keys)]);
      const missing = [...new Map(keys.flatMap((key, index) => (known.has(key) ? [] : [[key, inputs[index]] as const]))).entries()];
      for (let start = 0; start < missing.length; start += BATCH) {
        const batch = missing.slice(start, start + BATCH);
        const vectors = await embedWith(active, batch.map(([, text]) => text));
        const insert = db.prepare('INSERT OR REPLACE INTO a_embeddings_cache (key, model, vector) VALUES (?, ?, ?)');
        batch.forEach(([key], index) => {
          known.set(key, vectors[index]);
          insert.run(key, name, JSON.stringify(vectors[index]));
        });
      }
      return keys.map((key) => known.get(key) as number[]);
    };

    const storedFor = (source: string, scope?: { chatId: number }): StoredChunk[] => {
      const rows = (scope
        ? db.prepare('SELECT item_id, chunk, hash, model FROM a_embeddings_index WHERE source = ? AND chat_id = ?').all(source, scope.chatId)
        : db.prepare('SELECT item_id, chunk, hash, model FROM a_embeddings_index WHERE source = ?').all(source)) as { item_id: string; chunk: number; hash: string; model: string }[];
      return rows.map((row) => ({ itemId: row.item_id, chunk: row.chunk, hash: row.hash, model: row.model }));
    };

    const dropRows = (source: string, rows: { itemId: string; chunk: number }[]) => {
      const remove = db.prepare('DELETE FROM a_embeddings_index WHERE source = ? AND item_id = ? AND chunk = ?');
      for (const row of rows) remove.run(source, row.itemId, row.chunk);
    };

    const progress = (payload: Record<string, unknown>) => context.events.emit('progress', payload);

    const syncOnce = async (scope?: { chatId: number }): Promise<void> => {
      const active = backend();
      const key = modelKey();
      if (!active || !available()) return;
      const chosen = [...sources.values()].filter((source) => !scope || source.perChat);
      const plans = chosen.map((source) => ({ source, plan: planSource(source.items(scope), storedFor(source.id, scope), key) }));
      const total = plans.reduce((sum, { plan }) => sum + plan.todo.length, 0);
      let done = 0;
      for (const { source, plan } of plans) {
        dropRows(source.id, plan.orphans);
        for (let start = 0; start < plan.todo.length; start += BATCH) {
          if (paused) {
            progress({ state: 'paused', done, total });
            return;
          }
          const batch = plan.todo.slice(start, start + BATCH);
          const vectors = await embedWith(active, batch.map((chunk) => chunk.text));
          const insert = db.prepare(
            'INSERT OR REPLACE INTO a_embeddings_index (source, item_id, chunk, chat_id, hash, model, dims, vector, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          );
          const now = Date.now();
          batch.forEach((chunk, index) => insert.run(source.id, chunk.itemId, chunk.chunk, chunk.chatId, chunk.hash, key, vectors[index].length, encodeVector(vectors[index]), now));
          done += batch.length;
          progress({ state: 'running', done, total, source: source.id });
        }
      }
      if (!scope) context.settings.set({ lastSync: Date.now() });
      progress({ state: 'idle', done, total });
    };

    // Work asked for while a pass runs: one chat stays one chat, anything more becomes a full pass.
    const markDirty = (scope?: { chatId: number }) => {
      dirty = !scope || dirty === 'all' || (dirty && dirty.chatId !== scope.chatId) ? 'all' : scope;
    };

    const runSync = async (scope?: { chatId: number }): Promise<void> => {
      if (running) {
        markDirty(scope);
        return;
      }
      running = true;
      try {
        let next: { chatId?: number } | 'all' | undefined = scope ?? 'all';
        while (next) {
          await syncOnce(next === 'all' ? undefined : { chatId: next.chatId as number });
          next = dirty ?? undefined;
          dirty = null;
        }
      } catch (error) {
        progress({ state: 'error', message: error instanceof Error ? error.message : String(error) });
        throw error;
      } finally {
        running = false;
      }
    };

    const requestSync = (scope?: { chatId: number }) => {
      if (!settings().auto || !available()) return;
      // The queue drops a job whose key is running, so hand the request to that pass.
      if (running) return markDirty(scope);
      context.jobs.enqueue({ key: scope ? `sync:${scope.chatId}` : 'sync', label: 'Indexing', run: () => runSync(scope) });
    };

    const rowsFor = (options: SearchOptions): IndexRow[] => {
      const wanted = options.sources?.length ? options.sources : [...sources.keys()];
      const rows: IndexRow[] = [];
      for (const source of wanted) {
        const found = (options.chatId === undefined
          ? db.prepare('SELECT source, item_id, chunk, chat_id, vector FROM a_embeddings_index WHERE source = ? AND model = ?').all(source, modelKey())
          : db.prepare('SELECT source, item_id, chunk, chat_id, vector FROM a_embeddings_index WHERE source = ? AND model = ? AND chat_id = ?').all(source, modelKey(), options.chatId)) as unknown as IndexRow[];
        rows.push(...found);
      }
      const only = options.itemIds ? new Set(options.itemIds) : null;
      return only ? rows.filter((row) => only.has(row.item_id)) : rows;
    };

    const search = async (query: string, options: SearchOptions): Promise<SearchHit[]> => {
      if (!available() || options.limit < 1) return [];
      const rows = rowsFor(options);
      if (!rows.length) return [];
      const [queryVector] = await embed([query]);
      const all = rows.map((row) => ({ row, score: cosine(queryVector, decodeVector(row.vector)) })).sort((a, b) => b.score - a.score);
      const ranked = all.filter((entry) => entry.score >= options.min);
      const resolve = (entries: typeof ranked): SearchHit[] => {
        const bySource = new Map<string, Set<string>>();
        for (const { row } of entries) bySource.set(row.source, (bySource.get(row.source) ?? new Set()).add(row.item_id));
        const items = new Map<string, IndexItem>();
        for (const [id, ids] of bySource) for (const item of sources.get(id)?.read([...ids]) ?? []) items.set(`${id}\u0000${item.id}`, item);
        return entries.flatMap(({ row, score }) => {
          const item = items.get(`${row.source}\u0000${row.item_id}`);
          const chunk = item ? chunksOf(item)[row.chunk] : undefined;
          return item && chunk ? [{ source: row.source, itemId: row.item_id, chunk: row.chunk, chatId: row.chat_id, title: item.title, text: chunk.text, score }] : [];
        });
      };
      const meaning = resolve(ranked.slice(0, options.limit * 2));
      const words = (options.keywords ?? []).map((word) => word.toLowerCase()).filter(Boolean);
      if (!words.length) return meaning.slice(0, options.limit);
      // A keyword match counts even when its meaning is far from the query.
      const byWords = resolve(all.slice(0, 500)).filter((hit) => words.some((word) => hit.text.toLowerCase().includes(word)));
      return mergeRanked([meaning, byWords], (hit) => `${hit.source}\u0000${hit.itemId}\u0000${hit.chunk}`, options.limit);
    };

    const service: EmbeddingService = {
      available,
      model: modelKey,
      embed,
      registerBackend: (added) => void backends.set(added.id, added),
      registerSource: (added) => {
        sources.set(added.id, added);
      },
      requestSync,
      indexed: (source) => (db.prepare('SELECT COUNT(*) AS count FROM a_embeddings_index WHERE source = ? AND model = ?').get(source, modelKey()) as { count: number }).count,
      indexedItems: (source) =>
        new Map(
          (db.prepare('SELECT item_id, COUNT(*) AS count FROM a_embeddings_index WHERE source = ? AND model = ? GROUP BY item_id').all(source, modelKey()) as { item_id: string; count: number }[]).map(
            (row) => [row.item_id, row.count],
          ),
        ),
      search,
    };
    context.services.provide('embeddings', service);
    registerCoreSources(context, service);

    const status = (): IndexStatus => {
      const key = modelKey();
      const problems: Problem[] = [];
      const sourceStatus: SourceStatus[] = [];
      for (const source of sources.values()) {
        const plan = planSource(source.items(), storedFor(source.id), key);
        sourceStatus.push({ id: source.id, label: source.label, counts: plan.counts });
        for (const item of plan.items) if (item.state !== 'ok') problems.push({ source: source.id, itemId: item.itemId, title: item.title, chatId: item.chatId, state: item.state });
        for (const row of plan.orphans) problems.push({ source: source.id, itemId: row.itemId, title: `${source.label} ${row.itemId}`, chatId: null, state: 'orphaned' });
      }
      return {
        backend: backend()?.id ?? 'server',
        backends: [...backends.values()].map((entry) => ({ id: entry.id, label: entry.label, available: entry.available() })),
        model: key,
        picked: picked !== '' && backend()?.id === 'server',
        auto: settings().auto === true,
        running,
        paused,
        lastSync: Number(settings().lastSync) || 0,
        sources: sourceStatus,
        problems: problems.slice(0, MAX_PROBLEMS),
        hiddenProblems: Math.max(problems.length - MAX_PROBLEMS, 0),
        vectors: (db.prepare('SELECT COUNT(*) AS count FROM a_embeddings_index').get() as { count: number }).count,
      };
    };

    context.ipc.handle('test', async () => {
      await pickModel();
      const [vector] = await embed(['The quick brown fox.']);
      return { dimensions: vector.length };
    });
    context.ipc.handle('stats', () => ({ vectors: (db.prepare('SELECT COUNT(*) AS count FROM a_embeddings_cache').get() as { count: number }).count }));
    context.ipc.handle('clear', () => {
      db.prepare('DELETE FROM a_embeddings_cache').run();
    });
    context.ipc.handle('configure', async (args) => {
      const { model, backend: chosen, auto } = (args ?? {}) as { model?: unknown; backend?: unknown; auto?: unknown };
      context.settings.set({
        ...(typeof model === 'string' ? { model: model.trim() } : {}),
        ...(typeof chosen === 'string' && backends.has(chosen) ? { backend: chosen } : {}),
        ...(typeof auto === 'boolean' ? { auto } : {}),
      });
      await pickModel();
      requestSync();
    });
    context.ipc.handle('status', () => status());
    // Whether a sync would start by itself now, without the cost of a full status.
    context.ipc.handle('willIndex', () => settings().auto === true && available());
    context.ipc.handle('syncNow', async () => {
      paused = false;
      await pickModel();
      if (!available()) throw new Error('No embedding model is set.');
      context.jobs.enqueue({ key: 'sync', label: 'Indexing', run: () => runSync() });
    });
    context.ipc.handle('pause', () => {
      paused = true;
    });
    context.ipc.handle('resume', () => {
      paused = false;
      requestSync();
    });
    // Rows made by another model or backend, and rows whose item is gone.
    context.ipc.handle('removeStale', () => {
      const key = modelKey();
      let removed = db.prepare('DELETE FROM a_embeddings_index WHERE model != ?').run(key).changes as number;
      for (const source of sources.values()) {
        const plan = planSource(source.items(), storedFor(source.id), key);
        dropRows(source.id, plan.orphans);
        removed += plan.orphans.length;
      }
      return { removed };
    });
    context.ipc.handle('clearIndex', (args) => {
      const { source } = (args ?? {}) as { source?: unknown };
      if (typeof source === 'string') db.prepare('DELETE FROM a_embeddings_index WHERE source = ?').run(source);
      else db.prepare('DELETE FROM a_embeddings_index').run();
      requestSync();
    });

    context.events.on('core:reply', (event) => requestSync({ chatId: (event as { threadId: number }).threadId }));
    context.events.on('core:imported', () => requestSync());
    // Other addons register their sources while the addons start; the first pass runs after that.
    void Promise.resolve()
      .then(pickModel)
      .then(() => requestSync());
    return undefined;
  },
};

function registerCoreSources(context: AddonContext, service: EmbeddingService): void {
  const { store } = context;
  const speaker = (message: Message, names: Map<number, string>): string => {
    if (message.name) return message.name;
    if (message.characterId === -1) return context.settings.all().userName;
    if (message.characterId === -2) return 'Narrator';
    return names.get(message.characterId) ?? '';
  };
  const characterNames = () => new Map(store.allCharacters().map((character) => [character.id, character.name]));
  const chatIds = (scope?: { chatId: number }): { id: number; name: string }[] =>
    scope ? [{ id: scope.chatId, name: store.getThread(scope.chatId)?.name ?? '' }] : store.listAllThreads().map((thread) => ({ id: thread.id, name: thread.name }));

  service.registerSource({
    id: 'message',
    label: 'Messages',
    perChat: true,
    items: (scope) => {
      const names = characterNames();
      return chatIds(scope).flatMap((chat) =>
        store.listMessages(chat.id).map((message) => ({
          id: String(message.id),
          chatId: chat.id,
          title: `${chat.name || `Chat ${chat.id}`}: ${speaker(message, names)}`.trim(),
          text: `${speaker(message, names)}: ${message.message}`,
        })),
      );
    },
    read: (ids) => {
      const names = characterNames();
      return ids.flatMap((id) => {
        const message = store.getMessage(Number(id));
        return message ? [{ id, chatId: message.threadId, title: speaker(message, names), text: `${speaker(message, names)}: ${message.message}` }] : [];
      });
    },
  });

  const summaryItems = (messages: Message[], chatId: number): IndexItem[] =>
    messages.flatMap((message) => Object.entries(message.summariesEndingHere ?? {}).map(([level, text]) => ({ id: `${message.id}:${level}`, chatId, title: `Summary, level ${level}`, text })));
  service.registerSource({
    id: 'summary',
    label: 'Summaries',
    perChat: true,
    items: (scope) => chatIds(scope).flatMap((chat) => summaryItems(store.listMessages(chat.id), chat.id)),
    read: (ids) =>
      ids.flatMap((id) => {
        const message = store.getMessage(Number(id.split(':')[0]));
        return message ? summaryItems([message], message.threadId).filter((item) => item.id === id) : [];
      }),
  });

  const characterItem = (id: number, name: string, parts: string[]): IndexItem => ({ id: String(id), chatId: null, title: name, text: [name, ...parts].filter((part) => part.trim()).join('\n\n') });
  service.registerSource({
    id: 'character',
    label: 'Characters',
    items: () => store.allCharacters().map((character) => characterItem(character.id, character.name, [character.roleInstruction, character.reminderMessage])),
    read: (ids) =>
      ids.flatMap((id) => {
        const character = store.getCharacter(Number(id));
        return character ? [characterItem(character.id, character.name, [character.roleInstruction, character.reminderMessage])] : [];
      }),
  });
}
