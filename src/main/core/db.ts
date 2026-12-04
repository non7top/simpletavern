import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const MIGRATIONS = [
  `
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE dump_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE characters (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    last_message_time INTEGER NOT NULL DEFAULT 0,
    raw TEXT NOT NULL
  );
  CREATE TABLE threads (
    id INTEGER PRIMARY KEY,
    character_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    last_message_time INTEGER NOT NULL DEFAULT 0,
    raw TEXT NOT NULL
  );
  CREATE INDEX threads_character ON threads (character_id);
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY,
    thread_id INTEGER NOT NULL,
    ord INTEGER NOT NULL,
    character_id INTEGER NOT NULL,
    raw TEXT NOT NULL
  );
  CREATE INDEX messages_thread ON messages (thread_id, ord);
  CREATE TABLE raw_rows (
    table_name TEXT NOT NULL,
    seq INTEGER NOT NULL,
    raw TEXT NOT NULL,
    PRIMARY KEY (table_name, seq)
  );
  CREATE TABLE addon_state (id TEXT PRIMARY KEY, schema_version INTEGER NOT NULL);
  `,
];

export function inTransaction<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrate(db: Db): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let version = row.user_version; version < MIGRATIONS.length; version++) {
    inTransaction(db, () => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

export function openDb(file: string): Db {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}
