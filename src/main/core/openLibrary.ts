import fs from 'node:fs';
import path from 'node:path';
import { type Db, dailyBackup, LibraryError, openDb, quickCheck } from './db';
import { describeStorageError } from './storage';

export const databaseFile = (folder: string) => path.join(folder, 'simpletavern.sqlite');

export type ProblemKind = 'missing' | 'unusable' | 'damaged' | 'newer';

export interface OpenProblem {
  kind: ProblemKind;
  message: string;
  canReadOnly: boolean;
  canOpenAnyway: boolean;
  canCreate: boolean;
}

export type OpenMode = 'normal' | 'readonly' | 'anyway';

export type OpenOutcome =
  | { ok: true; db: Db; readOnly: boolean; created: boolean; reason: string | null; warnings: string[] }
  | { ok: false; problem: OpenProblem };

export interface OpenRequest {
  folder: string;
  // True when the user chose the folder: a missing one is reported instead of being created.
  configured: boolean;
  mode?: OpenMode;
  createMissing?: boolean;
  // Why the library is being opened read-only; shown in the banner.
  readOnlyReason?: string;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const problem = (kind: ProblemKind, text: string, extra: Partial<OpenProblem> = {}): OpenOutcome => ({
  ok: false,
  problem: { kind, message: text, canReadOnly: false, canOpenAnyway: false, canCreate: false, ...extra },
});

function openReadOnly(file: string, reason: string): OpenOutcome {
  try {
    const db = openDb(file, { readOnly: true });
    const warnings: string[] = [];
    const wal = `${file}-wal`;
    if (fs.existsSync(wal) && fs.statSync(wal).size > 0) {
      warnings.push('The library was not closed cleanly; the newest changes are in a log file that a read-only open cannot read.');
    }
    return { ok: true, db, readOnly: true, created: false, reason, warnings };
  } catch (error) {
    return problem(error instanceof LibraryError ? 'newer' : 'unusable', `The library cannot be opened read-only either: ${describeStorageError(error) ?? message(error)}`);
  }
}

// Opens the library in `request.folder`, or says why it cannot be done and which fallbacks exist. Never writes to a damaged file.
export function openLibraryFolder(request: OpenRequest): OpenOutcome {
  const { folder, configured, mode = 'normal' } = request;
  const file = databaseFile(folder);
  if (mode === 'readonly') return openReadOnly(file, request.readOnlyReason ?? 'Opened read-only.');

  if (!fs.existsSync(folder)) {
    if (configured && !request.createMissing) {
      return problem('missing', `The library folder does not exist: ${folder}`, { canCreate: true });
    }
    try {
      fs.mkdirSync(folder, { recursive: true });
    } catch (error) {
      return problem('unusable', `The library folder cannot be created: ${describeStorageError(error) ?? message(error)} (${folder})`);
    }
  }

  const created = !fs.existsSync(file);
  let db: Db;
  try {
    db = openDb(file);
  } catch (error) {
    if (error instanceof LibraryError) return problem('newer', error.message);
    const reason = describeStorageError(error) ?? message(error);
    const damaged = reason === 'The library file is damaged.';
    return problem(damaged ? 'damaged' : 'unusable', `The library cannot be opened for writing: ${reason}`, {
      canReadOnly: fs.existsSync(file),
      canOpenAnyway: false,
    });
  }

  if (mode !== 'anyway') {
    let issues: string[];
    try {
      issues = quickCheck(db);
    } catch (error) {
      issues = [message(error)];
    }
    if (issues.length) {
      db.close();
      return problem('damaged', `The library file failed its integrity check:\n${issues.slice(0, 3).join('\n')}`, { canReadOnly: true, canOpenAnyway: true });
    }
  }

  const warnings: string[] = [];
  try {
    dailyBackup(db, file);
  } catch (error) {
    warnings.push(`The daily backup was not made: ${describeStorageError(error) ?? message(error)}`);
  }
  return { ok: true, db, readOnly: false, created, reason: null, warnings };
}
