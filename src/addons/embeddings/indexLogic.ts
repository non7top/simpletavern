import { textKey } from './logic';

// An item that a source offers for the index: one message, one lore entry, one note.
export interface IndexItem {
  id: string;
  chatId?: number | null;
  title: string;
  text: string;
}

export interface Chunk {
  itemId: string;
  chunk: number;
  chatId: number | null;
  title: string;
  text: string;
  hash: string;
}

// What the index holds for a chunk, without the vector.
export interface StoredChunk {
  itemId: string;
  chunk: number;
  hash: string;
  model: string;
}

export type ItemState = 'ok' | 'stale' | 'missing';

export interface ItemStatus {
  itemId: string;
  title: string;
  chatId: number | null;
  state: ItemState;
  chunks: number;
}

export interface SourcePlan {
  chunks: Chunk[];
  // Chunks to embed: not indexed yet, or indexed with other text or another model.
  todo: Chunk[];
  // Rows whose item or chunk no longer exists.
  orphans: StoredChunk[];
  items: ItemStatus[];
  counts: { items: number; chunks: number; ok: number; stale: number; missing: number; orphaned: number };
}

export const MAX_CHUNK_CHARS = 1200;

// Paragraphs are kept together up to the limit; a longer paragraph is cut at a sentence end or a space.
export function chunkText(text: string, max = MAX_CHUNK_CHARS): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const pieces: string[] = [];
  for (const paragraph of clean.split(/\n{2,}/)) {
    let rest = paragraph.trim();
    while (rest.length > max) {
      const window = rest.slice(0, max);
      const cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('\n'));
      const space = window.lastIndexOf(' ');
      const end = cut > max / 2 ? cut + 1 : space > max / 2 ? space : max;
      pieces.push(rest.slice(0, end).trim());
      rest = rest.slice(end).trim();
    }
    if (rest) pieces.push(rest);
  }
  const chunks: string[] = [];
  for (const piece of pieces) {
    const last = chunks.length - 1;
    if (last >= 0 && chunks[last].length + piece.length + 2 <= max) chunks[last] = `${chunks[last]}\n\n${piece}`;
    else chunks.push(piece);
  }
  return chunks;
}

export function chunksOf(item: IndexItem): Chunk[] {
  return chunkText(item.text).map((text, chunk) => ({ itemId: item.id, chunk, chatId: item.chatId ?? null, title: item.title, text, hash: textKey('', text) }));
}

// Compares what a source offers now with what the index holds, for one embedding model.
export function planSource(items: IndexItem[], stored: StoredChunk[], model: string): SourcePlan {
  const rows = new Map(stored.map((row) => [`${row.itemId}\u0000${row.chunk}`, row]));
  const chunks: Chunk[] = [];
  const todo: Chunk[] = [];
  const statuses: ItemStatus[] = [];
  const counts = { items: 0, chunks: 0, ok: 0, stale: 0, missing: 0, orphaned: 0 };
  const wanted = new Set<string>();
  for (const item of items) {
    const itemChunks = chunksOf(item);
    if (!itemChunks.length) continue;
    let state: ItemState = 'ok';
    for (const chunk of itemChunks) {
      const key = `${chunk.itemId}\u0000${chunk.chunk}`;
      wanted.add(key);
      chunks.push(chunk);
      const row = rows.get(key);
      if (row && row.hash === chunk.hash && row.model === model) {
        counts.ok++;
        continue;
      }
      todo.push(chunk);
      if (row) {
        counts.stale++;
        state = 'stale';
      } else {
        counts.missing++;
        if (state === 'ok') state = 'missing';
      }
    }
    statuses.push({ itemId: item.id, title: item.title, chatId: item.chatId ?? null, state, chunks: itemChunks.length });
  }
  const orphans = stored.filter((row) => !wanted.has(`${row.itemId}\u0000${row.chunk}`));
  counts.items = statuses.length;
  counts.chunks = chunks.length;
  counts.orphaned = orphans.length;
  return { chunks, todo, orphans, items: statuses, counts };
}

export function encodeVector(vector: number[]): Uint8Array {
  const floats = Float32Array.from(vector);
  return new Uint8Array(floats.buffer.slice(floats.byteOffset, floats.byteOffset + floats.byteLength));
}

export function decodeVector(bytes: Uint8Array): number[] {
  const copy = bytes.slice();
  return Array.from(new Float32Array(copy.buffer, copy.byteOffset, Math.floor(copy.byteLength / 4)));
}

// Several ranked lists in one, by reciprocal rank: an entry near the top of any list, or in many lists, comes first.
export function mergeRanked<T>(lists: T[][], keyOf: (item: T) => string, limit: number): T[] {
  const scores = new Map<string, { item: T; score: number }>();
  for (const list of lists) {
    list.forEach((item, index) => {
      const key = keyOf(item);
      const entry = scores.get(key) ?? { item, score: 0 };
      entry.score += 1 / (60 + index + 1);
      scores.set(key, entry);
    });
  }
  return [...scores.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(limit, 0))
    .map((entry) => entry.item);
}
