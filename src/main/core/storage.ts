import fs from 'node:fs';
import path from 'node:path';

export const MB = 1024 * 1024;

export const stamp = (now = new Date()) => now.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');

// Free bytes on the disk holding `directory`, or null when the platform does not say.
export function freeBytes(directory: string): number | null {
  try {
    const stats = fs.statfsSync(directory);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

export function ensureFreeSpace(directory: string, needed: number, what: string, free: (directory: string) => number | null = freeBytes): void {
  const have = free(directory);
  if (have !== null && have < needed) {
    throw new Error(`Not enough free space for ${what}: need ${Math.ceil(needed / MB)} MB, ${Math.floor(have / MB)} MB free.`);
  }
}

// A short reason when the error comes from storage (full disk, read-only, permissions, I/O, damage), otherwise null.
export function describeStorageError(error: unknown): string | null {
  const { code, message, errcode } = (error ?? {}) as { code?: unknown; message?: unknown; errcode?: unknown };
  const text = `${String(code ?? '')} ${String(message ?? '')}`.toLowerCase();
  const primary = typeof errcode === 'number' ? errcode & 0xff : 0;
  if (primary === 13 || /enospc|disk is full|not enough free space|edquot/.test(text)) return 'The disk is full.';
  if (primary === 8 || /erofs|readonly database|read-only/.test(text)) return 'The library is read-only.';
  if (/eacces|eperm|permission denied/.test(text)) return 'There is no permission to write there.';
  if (primary === 10 || /disk i\/o error|\beio\b/.test(text)) return 'The disk reported an I/O error.';
  if (primary === 11 || primary === 26 || /malformed|not a database/.test(text)) return 'The library file is damaged.';
  if (primary === 14 || /unable to open database|cannot open database/.test(text)) return 'The library file cannot be opened.';
  return null;
}

export const isStorageError = (error: unknown) => describeStorageError(error) !== null;

export interface AtomicOptions {
  free?: (directory: string) => number | null;
}

// Writes next to the target, reads it back, then renames over it, so a failure leaves the old file alone and no partial copy behind.
export function writeFileVerified(file: string, data: Buffer, options: AtomicOptions = {}): void {
  const directory = path.dirname(file);
  ensureFreeSpace(directory, Math.ceil(data.length * 1.05) + MB, 'the file', options.free);
  const partial = `${file}.partial`;
  try {
    const handle = fs.openSync(partial, 'w');
    try {
      fs.writeSync(handle, data);
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    if (!fs.readFileSync(partial).equals(data)) throw new Error('The file read back differently from what was written.');
    fs.renameSync(partial, file);
  } catch (error) {
    fs.rmSync(partial, { force: true });
    throw error;
  }
}
