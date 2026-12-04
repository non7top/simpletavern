import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dailyBackup, inTransaction, LibraryError, migrate, openDb, pruneBackups, quickCheck } from './db';
import { describeStorageError } from './storage';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simpletavern-db-'));
});
afterEach(() => {
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});

const notRoot = process.getuid?.() !== 0;

describe('inTransaction', () => {
  it('rolls back an inner failure without losing the outer work', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (a)');
    inTransaction(db, () => {
      db.exec('INSERT INTO t VALUES (1)');
      expect(() =>
        inTransaction(db, () => {
          db.exec('INSERT INTO t VALUES (2)');
          throw new Error('inner');
        }),
      ).toThrow('inner');
      db.exec('INSERT INTO t VALUES (3)');
    });
    expect(db.prepare('SELECT a FROM t ORDER BY a').all()).toEqual([{ a: 1 }, { a: 3 }]);
  });

  it('rolls everything back when the outer block fails', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE t (a)');
    expect(() =>
      inTransaction(db, () => {
        db.exec('INSERT INTO t VALUES (1)');
        inTransaction(db, () => db.exec('INSERT INTO t VALUES (2)'));
        throw new Error('outer');
      }),
    ).toThrow('outer');
    expect(db.prepare('SELECT COUNT(*) AS n FROM t').get()).toEqual({ n: 0 });
  });
});

describe('openDb', () => {
  it('refuses a library written by a newer version', () => {
    const db = new DatabaseSync(':memory:');
    migrate(db);
    db.exec('PRAGMA user_version = 99');
    expect(() => migrate(db)).toThrow(LibraryError);
  });

  it.runIf(notRoot)('opens read-only in a folder that cannot be written, and refuses to write', () => {
    const file = path.join(dir, 'lib.sqlite');
    const db = openDb(file);
    db.prepare("INSERT INTO kv (key, value) VALUES ('a', 'b')").run();
    db.close();
    fs.chmodSync(dir, 0o500);
    expect(() => openDb(file)).toThrow();
    const readOnly = openDb(file, { readOnly: true });
    expect(readOnly.prepare("SELECT value FROM kv WHERE key = 'a'").get()).toEqual({ value: 'b' });
    let failure: unknown;
    try {
      readOnly.prepare("INSERT INTO kv (key, value) VALUES ('c', 'd')").run();
    } catch (error) {
      failure = error;
    }
    expect(describeStorageError(failure)).toMatch(/read-only/);
    readOnly.close();
  });
});

describe('integrity and backups', () => {
  it('quick_check passes on a sound library and fails on a damaged one', () => {
    const file = path.join(dir, 'lib.sqlite');
    const db = openDb(file);
    for (let i = 0; i < 400; i++) db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(`k${i}`, 'x'.repeat(200));
    expect(quickCheck(db)).toEqual([]);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    const bytes = fs.readFileSync(file);
    bytes.fill(0xff, 8192, 12288);
    fs.writeFileSync(file, bytes);
    const damaged = new DatabaseSync(file);
    let problems: string[] = [];
    try {
      problems = quickCheck(damaged);
    } catch (error) {
      problems = [String(error)];
    }
    expect(problems.length).toBeGreaterThan(0);
    damaged.close();
  });

  it('writes a readable backup, one per day, and prunes old ones', () => {
    const file = path.join(dir, 'lib.sqlite');
    const db = openDb(file);
    db.prepare("INSERT INTO kv (key, value) VALUES ('a', 'b')").run();
    const first = dailyBackup(db, file, new Date('2026-01-01T10:00:00Z'));
    expect(first).toBe(path.join(dir, 'backups', 'daily-2026-01-01.sqlite'));
    expect(dailyBackup(db, file, new Date('2026-01-01T20:00:00Z'))).toBeNull();
    for (let day = 2; day <= 9; day++) dailyBackup(db, file, new Date(`2026-01-0${day}T10:00:00Z`));
    const names = fs.readdirSync(path.join(dir, 'backups')).sort();
    expect(names).toHaveLength(7);
    expect(names[0]).toBe('daily-2026-01-03.sqlite');
    const copy = new DatabaseSync(path.join(dir, 'backups', names[6]));
    expect(copy.prepare("SELECT value FROM kv WHERE key = 'a'").get()).toEqual({ value: 'b' });
    copy.close();
    db.close();
  });

  it('prunes backups by prefix and keeps the newest', () => {
    const backups = path.join(dir, 'backups');
    fs.mkdirSync(backups);
    for (const name of ['before-import-1', 'before-import-2', 'before-import-3', 'daily-1']) fs.writeFileSync(path.join(backups, `${name}.sqlite`), '');
    pruneBackups(backups, 'before-import-', 2);
    expect(fs.readdirSync(backups).sort()).toEqual(['before-import-2.sqlite', 'before-import-3.sqlite', 'daily-1.sqlite']);
  });
});
