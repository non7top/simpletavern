import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { describeStorageError, ensureFreeSpace, writeFileVerified } from './storage';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'simpletavern-storage-'));
});
afterEach(() => {
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});

const notRoot = process.getuid?.() !== 0;

describe('describeStorageError', () => {
  it('names the usual storage failures', () => {
    expect(describeStorageError(Object.assign(new Error('database or disk is full'), { errcode: 13 }))).toMatch(/full/);
    expect(describeStorageError(Object.assign(new Error('no space left'), { code: 'ENOSPC' }))).toMatch(/full/);
    expect(describeStorageError(new Error('attempt to write a readonly database'))).toMatch(/read-only/);
    expect(describeStorageError(Object.assign(new Error('x'), { code: 'EROFS' }))).toMatch(/read-only/);
    expect(describeStorageError(Object.assign(new Error('x'), { code: 'EACCES' }))).toMatch(/permission/);
    expect(describeStorageError(new Error('database disk image is malformed'))).toMatch(/damaged/);
    expect(describeStorageError(new Error('unable to open database file'))).toMatch(/cannot be opened/);
  });

  it('leaves other errors alone', () => {
    expect(describeStorageError(new Error('Thread not found'))).toBeNull();
    expect(describeStorageError(undefined)).toBeNull();
  });
});

describe('ensureFreeSpace', () => {
  it('throws only when the free space is known and too small', () => {
    expect(() => ensureFreeSpace(dir, 10 * 1024 * 1024, 'a copy', () => 1024)).toThrow(/Not enough free space/);
    expect(() => ensureFreeSpace(dir, 1024, 'a copy', () => 10 * 1024 * 1024)).not.toThrow();
    expect(() => ensureFreeSpace(dir, 1024, 'a copy', () => null)).not.toThrow();
  });
});

describe('writeFileVerified', () => {
  it('writes the file and leaves no partial copy', () => {
    const file = path.join(dir, 'out.json');
    writeFileVerified(file, Buffer.from('hello'));
    expect(fs.readFileSync(file, 'utf8')).toBe('hello');
    expect(fs.readdirSync(dir)).toEqual(['out.json']);
  });

  it('keeps the old file when there is no room', () => {
    const file = path.join(dir, 'out.json');
    fs.writeFileSync(file, 'old');
    expect(() => writeFileVerified(file, Buffer.from('new'), { free: () => 0 })).toThrow(/Not enough free space/);
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['out.json']);
  });

  it.runIf(notRoot)('fails cleanly in a folder that cannot be written', () => {
    const file = path.join(dir, 'out.json');
    fs.writeFileSync(file, 'old');
    fs.chmodSync(dir, 0o500);
    expect(() => writeFileVerified(file, Buffer.from('new'))).toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['out.json']);
  });
});
