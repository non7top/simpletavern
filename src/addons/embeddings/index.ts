import type { AddonModule } from '../../main/addons/api';
import { textKey } from './logic';

export const DEFAULTS = { model: '' };
const BATCH = 32;
const LOOKUP_CHUNK = 400;

// What other addons get from services.use('embeddings').
export interface EmbeddingService {
  // False until an embedding model is named in Settings.
  available: () => boolean;
  model: () => string;
  // One vector per text, from the cache when the model and text were seen before.
  embed: (texts: string[]) => Promise<number[][]>;
}

export const embeddings: AddonModule = {
  manifest: {
    id: 'embeddings',
    name: 'Embeddings',
    description: 'Turns text into vectors with an embedding model on the configured server and keeps them for the addons that search by meaning. Needs a model name below.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    context.migrate(['CREATE TABLE a_embeddings_cache (key TEXT PRIMARY KEY, model TEXT NOT NULL, vector TEXT NOT NULL)']);
    const model = () => context.settings.get(DEFAULTS).model.trim();

    const cached = (keys: string[]): Map<string, number[]> => {
      const found = new Map<string, number[]>();
      for (let start = 0; start < keys.length; start += LOOKUP_CHUNK) {
        const chunk = keys.slice(start, start + LOOKUP_CHUNK);
        const rows = context.store.db.prepare(`SELECT key, vector FROM a_embeddings_cache WHERE key IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as { key: string; vector: string }[];
        for (const row of rows) found.set(row.key, JSON.parse(row.vector) as number[]);
      }
      return found;
    };

    const service: EmbeddingService = {
      available: () => model() !== '',
      model,
      embed: async (texts) => {
        const name = model();
        if (!name) throw new Error('No embedding model is set. Name one in Settings, under Embeddings.');
        const inputs = texts.map((text) => text.trim() || ' ');
        const keys = inputs.map((text) => textKey(name, text));
        const known = cached([...new Set(keys)]);
        const missing = [...new Map(keys.flatMap((key, index) => (known.has(key) ? [] : [[key, inputs[index]] as const]))).entries()];
        for (let start = 0; start < missing.length; start += BATCH) {
          const batch = missing.slice(start, start + BATCH);
          const vectors = await context.llm.embed(name, batch.map(([, text]) => text));
          if (vectors.length !== batch.length) throw new Error(`The server returned ${vectors.length} vectors for ${batch.length} texts.`);
          const insert = context.store.db.prepare('INSERT OR REPLACE INTO a_embeddings_cache (key, model, vector) VALUES (?, ?, ?)');
          batch.forEach(([key], index) => {
            known.set(key, vectors[index]);
            insert.run(key, name, JSON.stringify(vectors[index]));
          });
        }
        return keys.map((key) => known.get(key) as number[]);
      },
    };
    context.services.provide('embeddings', service);

    context.ipc.handle('test', async () => {
      const [vector] = await service.embed(['The quick brown fox.']);
      return { dimensions: vector.length };
    });
    context.ipc.handle('stats', () => ({ vectors: (context.store.db.prepare('SELECT COUNT(*) AS count FROM a_embeddings_cache').get() as { count: number }).count }));
    context.ipc.handle('clear', () => {
      context.store.db.prepare('DELETE FROM a_embeddings_cache').run();
    });
    return undefined;
  },
};
