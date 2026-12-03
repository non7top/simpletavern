import { gunzipSync, gzipSync } from 'node:zlib';
import type { Character, DumpPreview, ImportMode, ImportResult, Message, Thread } from '../../shared/types';
import { inTransaction } from './db';
import type { Store } from './store';

export class DumpError extends Error {}

export const DEFAULT_TABLES = [
  { name: 'characters', schema: '++id,modelName,fitMessagesInContextMethod,uuid,creationTime,lastMessageTime,folderPath' },
  { name: 'threads', schema: '++id,name,characterId,creationTime,lastMessageTime,lastViewTime,folderPath' },
  { name: 'messages', schema: '++id,threadId,characterId,creationTime,order' },
  { name: 'misc', schema: 'key' },
  { name: 'summaries', schema: 'hash,threadId' },
  { name: 'memories', schema: '++id,[summaryHash+threadId],[characterId+status],[threadId+status],[threadId+index],threadId' },
  { name: 'lore', schema: '++id,bookId,bookUrl' },
  { name: 'textEmbeddingCache', schema: '++id,textHash,&[textHash+modelName]' },
  { name: 'textCompressionCache', schema: '++id,uncompressedTextHash,&[uncompressedTextHash+modelName+tokenLimit]' },
];

const SUPPORTED = { formatName: 'dexie', formatVersion: 1, databaseName: 'chatbot-ui-v1', databaseVersion: 90 };
const CORE_TABLES = new Set(['characters', 'threads', 'messages']);

type Row = Record<string, unknown>;

export interface ParsedDump {
  formatName: string;
  formatVersion: number;
  databaseName: string;
  databaseVersion: number;
  tables: { name: string; schema: string; rowCount: number }[];
  data: { tableName: string; inbound: boolean; rows: Row[] }[];
}

export function parseDumpBuffer(buffer: Buffer): ParsedDump {
  const gzipped = buffer.length > 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
  let text: string;
  try {
    text = (gzipped ? gunzipSync(buffer) : buffer).toString('utf8');
  } catch {
    throw new DumpError('The file looks gzipped but could not be decompressed');
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new DumpError('The file is not valid JSON');
  }
  return validateDump(json);
}

export function validateDump(json: unknown): ParsedDump {
  const root = json as { formatName?: unknown; formatVersion?: unknown; data?: Record<string, unknown> };
  if (!root || root.formatName !== SUPPORTED.formatName) {
    throw new DumpError(`Not a Dexie export (formatName is ${JSON.stringify(root?.formatName)})`);
  }
  if (root.formatVersion !== SUPPORTED.formatVersion) {
    throw new DumpError(`Unsupported Dexie export format version ${JSON.stringify(root.formatVersion)} (supported: ${SUPPORTED.formatVersion})`);
  }
  const data = root.data;
  if (!data || data.databaseName !== SUPPORTED.databaseName) {
    throw new DumpError(`Not a Perchance chat export (database is ${JSON.stringify(data?.databaseName)})`);
  }
  if (data.databaseVersion !== SUPPORTED.databaseVersion) {
    throw new DumpError(`Unsupported Perchance database version ${JSON.stringify(data.databaseVersion)} (supported: ${SUPPORTED.databaseVersion})`);
  }
  if (!Array.isArray(data.tables) || !Array.isArray(data.data)) throw new DumpError('The export has no tables');
  const dump: ParsedDump = {
    formatName: root.formatName,
    formatVersion: root.formatVersion,
    databaseName: data.databaseName,
    databaseVersion: data.databaseVersion,
    tables: data.tables as ParsedDump['tables'],
    data: data.data as ParsedDump['data'],
  };
  for (const entry of dump.data) {
    if (typeof entry.tableName !== 'string' || !Array.isArray(entry.rows)) throw new DumpError('A table entry in the export is malformed');
  }
  return dump;
}

const rowsOf = (dump: ParsedDump, table: string) => dump.data.find((entry) => entry.tableName === table)?.rows ?? [];

export function previewDump(dump: ParsedDump, fileName: string, libraryHasData: boolean): DumpPreview {
  const otherRows: Record<string, number> = {};
  for (const entry of dump.data) {
    if (!CORE_TABLES.has(entry.tableName) && entry.rows.length) otherRows[entry.tableName] = entry.rows.length;
  }
  return {
    fileName,
    characters: rowsOf(dump, 'characters').length,
    threads: rowsOf(dump, 'threads').length,
    messages: rowsOf(dump, 'messages').length,
    otherRows,
    libraryHasData,
  };
}

function clearLibrary(store: Store): void {
  for (const table of ['characters', 'threads', 'messages', 'raw_rows', 'dump_meta']) store.db.exec(`DELETE FROM ${table}`);
}

function setMeta(store: Store, dump: ParsedDump): void {
  const set = store.db.prepare('INSERT OR REPLACE INTO dump_meta (key, value) VALUES (?, ?)');
  set.run('format', JSON.stringify({ formatName: dump.formatName, formatVersion: dump.formatVersion }));
  set.run('database', JSON.stringify({ databaseName: dump.databaseName, databaseVersion: dump.databaseVersion }));
  const actual = (name: string) => dump.data.find((entry) => entry.tableName === name)?.rows.length ?? 0;
  set.run('tables', JSON.stringify(dump.tables.map((table) => ({ name: table.name, schema: table.schema, rowCount: table.rowCount, rows: actual(table.name) }))));
  set.run('data_order', JSON.stringify(dump.data.map((entry) => ({ tableName: entry.tableName, inbound: entry.inbound }))));
}

function remapIds(list: unknown, map: Map<number, number>): unknown {
  return Array.isArray(list) ? list.map((id) => (typeof id === 'number' ? (map.get(id) ?? id) : id)) : list;
}

export function importDump(store: Store, dump: ParsedDump, mode: ImportMode): ImportResult {
  const result: ImportResult = { characters: 0, threads: 0, messages: 0, skippedRows: 0, warnings: [] };
  inTransaction(store.db, () => {
    if (mode === 'replace') {
      clearLibrary(store);
      setMeta(store, dump);
      for (const entry of dump.data) {
        if (CORE_TABLES.has(entry.tableName)) continue;
        for (const row of entry.rows) store.insertRawRow(entry.tableName, row);
      }
      for (const row of rowsOf(dump, 'characters') as unknown as Character[]) store.insertCharacterRow(row);
      for (const row of rowsOf(dump, 'threads') as unknown as Thread[]) store.insertThreadRow(row);
      for (const row of rowsOf(dump, 'messages') as unknown as Message[]) store.insertMessageRow(row);
      result.characters = rowsOf(dump, 'characters').length;
      result.threads = rowsOf(dump, 'threads').length;
      result.messages = rowsOf(dump, 'messages').length;
      return;
    }

    const characterIds = new Map<number, number>();
    const threadIds = new Map<number, number>();
    const messageIds = new Map<number, number>();
    let nextCharacter = store.nextId('characters');
    let nextThread = store.nextId('threads');
    let nextMessage = store.nextId('messages');
    const characters = rowsOf(dump, 'characters') as unknown as Character[];
    const threads = rowsOf(dump, 'threads') as unknown as Thread[];
    const messages = rowsOf(dump, 'messages') as unknown as Message[];
    for (const row of characters) characterIds.set(row.id, nextCharacter++);
    for (const row of threads) threadIds.set(row.id, nextThread++);
    for (const row of messages) messageIds.set(row.id, nextMessage++);
    for (const row of characters) {
      row.id = characterIds.get(row.id) as number;
      store.insertCharacterRow(row);
      result.characters++;
    }
    for (const row of threads) {
      const character = characterIds.get(row.characterId);
      if (character === undefined) {
        result.warnings.push(`Thread "${row.name}" refers to a missing character and was skipped`);
        threadIds.delete(row.id);
        continue;
      }
      row.id = threadIds.get(row.id) as number;
      row.characterId = character;
      store.insertThreadRow(row);
      result.threads++;
    }
    for (const row of messages) {
      const thread = threadIds.get(row.threadId);
      if (thread === undefined) continue;
      row.id = messageIds.get(row.id) as number;
      row.threadId = thread;
      if (row.characterId > 0) row.characterId = characterIds.get(row.characterId) ?? row.characterId;
      if (Array.isArray(row.summariesUsed)) {
        row.summariesUsed = row.summariesUsed.map((use) => ({ ...use, messageId: messageIds.get(use.messageId) ?? use.messageId }));
      }
      row.messageIdsUsed = remapIds(row.messageIdsUsed, messageIds) as number[];
      store.insertMessageRow(row);
      result.messages++;
    }
    for (const entry of dump.data) {
      if (CORE_TABLES.has(entry.tableName) || entry.rows.length === 0) continue;
      result.skippedRows += entry.rows.length;
      result.warnings.push(`${entry.rows.length} rows in "${entry.tableName}" were not merged (use Replace to bring them in)`);
    }
  });
  return result;
}

interface MetaTable {
  name: string;
  schema: string;
  // Source rowCount and the rows that actually came with it; Dexie can report a count the rows do not match.
  rowCount?: number;
  rows?: number;
}

function readMeta<T>(store: Store, key: string, fallback: T): T {
  const row = store.db.prepare('SELECT value FROM dump_meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as T) : fallback;
}

// Rebuilds the Dexie export from the stored raw rows, so fields the app does not know survive a round trip.
export function exportDump(store: Store): string {
  const format = readMeta(store, 'format', { formatName: SUPPORTED.formatName, formatVersion: SUPPORTED.formatVersion });
  const database = readMeta(store, 'database', { databaseName: SUPPORTED.databaseName, databaseVersion: SUPPORTED.databaseVersion });
  const tables = readMeta<MetaTable[]>(store, 'tables', DEFAULT_TABLES);
  const order = readMeta(
    store,
    'data_order',
    tables.map((table) => ({ tableName: table.name, inbound: true })),
  );
  const rowsFor = (table: string): string[] => {
    const query: Record<string, string> = {
      characters: 'SELECT raw FROM characters ORDER BY id',
      threads: 'SELECT raw FROM threads ORDER BY id',
      messages: 'SELECT raw FROM messages ORDER BY id',
    };
    if (query[table]) return (store.db.prepare(query[table]).all() as { raw: string }[]).map((row) => row.raw);
    return (store.db.prepare('SELECT raw FROM raw_rows WHERE table_name = ? ORDER BY seq').all(table) as { raw: string }[]).map((row) => row.raw);
  };
  const rows = new Map<string, string[]>();
  for (const table of tables) rows.set(table.name, rowsFor(table.name));
  const rowCountFor = (table: MetaTable) => {
    const current = rows.get(table.name)?.length ?? 0;
    return table.rowCount === undefined || table.rows === undefined ? current : Math.max(table.rowCount + current - table.rows, 0);
  };
  const tableJson = tables.map((table) => JSON.stringify({ name: table.name, schema: table.schema, rowCount: rowCountFor(table) }));
  const dataJson = order.map(
    (entry) => `{"tableName":${JSON.stringify(entry.tableName)},"inbound":${entry.inbound},"rows":[${(rows.get(entry.tableName) ?? rowsFor(entry.tableName)).join(',')}]}`,
  );
  return (
    `{"formatName":${JSON.stringify(format.formatName)},"formatVersion":${format.formatVersion},` +
    `"data":{"databaseName":${JSON.stringify(database.databaseName)},"databaseVersion":${database.databaseVersion},` +
    `"tables":[${tableJson.join(',')}],"data":[${dataJson.join(',')}]}}`
  );
}

export function exportDumpBuffer(store: Store, gzip: boolean): Buffer {
  const text = Buffer.from(exportDump(store), 'utf8');
  return gzip ? gzipSync(text) : text;
}
