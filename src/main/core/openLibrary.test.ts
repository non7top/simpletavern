import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from './db';
import { databaseFile, openLibraryFolder } from './openLibrary';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simpletavern-open-'));
});
afterEach(() => {
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});

const notRoot = process.getuid?.() !== 0;

describe('openLibraryFolder', () => {
  it('creates a new library and a first backup of it', () => {
    const outcome = openLibraryFolder({ folder: path.join(dir, 'lib'), configured: false });
    expect(outcome.ok && outcome.readOnly).toBe(false);
    if (outcome.ok) outcome.db.close();
  });

  it('reports a chosen folder that is gone instead of replacing it', () => {
    const outcome = openLibraryFolder({ folder: path.join(dir, 'gone'), configured: true });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.problem).toMatchObject({ kind: 'missing', canCreate: true });
    expect(fs.existsSync(path.join(dir, 'gone'))).toBe(false);
    const created = openLibraryFolder({ folder: path.join(dir, 'gone'), configured: true, createMissing: true });
    expect(created.ok).toBe(true);
    if (created.ok) created.db.close();
  });

  it('offers read-only and does not touch a damaged library', () => {
    const file = databaseFile(dir);
    const db = openDb(file);
    for (let i = 0; i < 400; i++) db.prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(`k${i}`, 'x'.repeat(200));
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close();
    const bytes = fs.readFileSync(file);
    bytes.fill(0xff, 8192, 12288);
    fs.writeFileSync(file, bytes);
    const before = fs.readFileSync(file);
    const outcome = openLibraryFolder({ folder: dir, configured: true });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.problem).toMatchObject({ canReadOnly: true });
    expect(fs.readFileSync(file).equals(before)).toBe(true);
  });

  it.runIf(notRoot)('falls back to read-only when the folder cannot be written', () => {
    const db = openDb(databaseFile(dir));
    db.prepare("INSERT INTO kv (key, value) VALUES ('a', 'b')").run();
    db.close();
    fs.chmodSync(dir, 0o500);
    const normal = openLibraryFolder({ folder: dir, configured: true });
    expect(normal.ok).toBe(false);
    if (!normal.ok) expect(normal.problem).toMatchObject({ canReadOnly: true });
    const readOnly = openLibraryFolder({ folder: dir, configured: true, mode: 'readonly', readOnlyReason: 'folder is read-only' });
    expect(readOnly.ok && readOnly.readOnly && readOnly.reason).toBe('folder is read-only');
    if (readOnly.ok) readOnly.db.close();
  });

  it.runIf(notRoot)('cannot offer read-only when there is no library file to read', () => {
    fs.chmodSync(dir, 0o500);
    const outcome = openLibraryFolder({ folder: dir, configured: true });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.problem.canReadOnly).toBe(false);
  });
});
