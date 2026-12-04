import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { ensureFreeSpace, stamp } from './storage';

export type Db = DatabaseSync;

// A library problem that the user can act on (wrong version, unusable folder), as opposed to a bug.
export class LibraryError extends Error {}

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

const depth = new WeakMap<Db, number>();

// Nested calls use savepoints, so a helper that opens its own transaction can run inside another one.
export function inTransaction<T>(db: Db, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const mark = `sp${level}`;
  db.exec(level === 0 ? 'BEGIN' : `SAVEPOINT ${mark}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    depth.set(db, level);
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${mark}`);
    return result;
  } catch (error) {
    depth.set(db, level);
    try {
      db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${mark}; RELEASE ${mark}`);
    } catch {
      // The original error is the useful one; a failed rollback means the connection is already unusable.
    }
    throw error;
  }
}

export function schemaVersion(db: Db): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

export const LATEST_SCHEMA = MIGRATIONS.length;

export function migrate(db: Db): void {
  const current = schemaVersion(db);
  if (current > MIGRATIONS.length) {
    throw new LibraryError(`This library was written by a newer version of simpletavern (schema ${current}, this version knows ${MIGRATIONS.length}).`);
  }
  for (let version = current; version < MIGRATIONS.length; version++) {
    inTransaction(db, () => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

export const backupDirFor = (file: string) => path.join(path.dirname(file), 'backups');

export interface OpenOptions {
  readOnly?: boolean;
}

// Read-only opens use SQLite's immutable mode: it needs no -wal or -shm files, so it works in a folder that cannot be written.
// Immutable ignores a leftover -wal file, so a library that was not closed cleanly can look slightly older than it is.
export function openDb(file: string, options: OpenOptions = {}): Db {
  if (options.readOnly) {
    const db = new DatabaseSync(`${pathToFileURL(file).href}?immutable=1`, { readOnly: true });
    const version = schemaVersion(db);
    if (version !== MIGRATIONS.length) {
      db.close();
      throw new LibraryError(
        version > MIGRATIONS.length
          ? 'This library was written by a newer version of simpletavern.'
          : 'This library needs an update that cannot be applied while it is read-only.',
      );
    }
    return db;
  }
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    const version = schemaVersion(db);
    if (version > 0 && version < MIGRATIONS.length) backupDb(db, backupDirFor(file), `before-update-v${version}-${stamp()}`);
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}

// Problems quick_check found; empty when the file is sound.
export function quickCheck(db: Db): string[] {
  const rows = db.prepare('PRAGMA quick_check').all() as { quick_check: string }[];
  const messages = rows.map((row) => row.quick_check);
  return messages.length === 1 && messages[0] === 'ok' ? [] : messages;
}

export function dbSize(file: string): number {
  return fs.statSync(file).size;
}

// A consistent copy of the live database. Needs room for a full copy, and fails closed when there is not enough.
export function backupDb(db: Db, directory: string, name: string): string {
  const main = (db.prepare('PRAGMA database_list').get() as { file: string }).file;
  if (main) ensureFreeSpace(path.dirname(directory), Math.ceil(dbSize(main) * 1.2), 'a backup');
  fs.mkdirSync(directory, { recursive: true });
  const target = path.join(directory, `${name}.sqlite`);
  if (fs.existsSync(target)) fs.rmSync(target);
  db.prepare('VACUUM INTO ?').run(target);
  return target;
}

// Keeps the newest `keep` files whose names start with `prefix`; names carry sortable timestamps.
export function pruneBackups(directory: string, prefix: string, keep: number): void {
  if (!fs.existsSync(directory)) return;
  const names = fs
    .readdirSync(directory)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.sqlite'))
    .sort()
    .reverse();
  for (const name of names.slice(keep)) fs.rmSync(path.join(directory, name), { force: true });
}

// One backup per calendar day, kept for a week.
export function dailyBackup(db: Db, file: string, now = new Date()): string | null {
  const directory = backupDirFor(file);
  const name = `daily-${now.toISOString().slice(0, 10)}`;
  if (fs.existsSync(path.join(directory, `${name}.sqlite`))) return null;
  const made = backupDb(db, directory, name);
  pruneBackups(directory, 'daily-', 7);
  return made;
}
