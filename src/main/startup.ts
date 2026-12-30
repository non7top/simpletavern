import { dialog } from 'electron';
import type { Db } from './core/db';
import { type OpenMode, type OpenProblem, openLibraryFolder } from './core/openLibrary';
import { setLibraryPath } from './library';

export interface OpenedLibrary {
  path: string;
  db: Db;
  readOnly: boolean;
  created: boolean;
  reason: string | null;
  warnings: string[];
}

type Choice = 'create' | 'readonly' | 'other' | 'anyway' | 'quit';

async function ask(problem: OpenProblem, folder: string, forced: Choice | undefined): Promise<Choice> {
  if (forced) return forced;
  const options: { label: string; choice: Choice }[] = [];
  if (problem.canCreate) options.push({ label: 'Create the folder', choice: 'create' });
  if (problem.canReadOnly) options.push({ label: 'Open read-only', choice: 'readonly' });
  options.push({ label: 'Choose another folder...', choice: 'other' });
  if (problem.canOpenAnyway) options.push({ label: 'Open anyway (can make the damage worse)', choice: 'anyway' });
  options.push({ label: 'Quit', choice: 'quit' });
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: 'simpletavern',
    message: 'The library cannot be opened',
    detail: `${problem.message}\n\nFolder: ${folder}`,
    buttons: options.map((option) => option.label),
    defaultId: 0,
    cancelId: options.length - 1,
    noLink: true,
  });
  return options[response].choice;
}

// Opens the library, asking the user what to do when it cannot be opened normally. Null means the user quit.
export async function openLibraryInteractive(initial: { path: string; configured: boolean }): Promise<OpenedLibrary | null> {
  let { path: folder, configured } = initial;
  let mode: OpenMode = 'normal';
  let createMissing = false;
  let readOnlyReason: string | undefined;
  // SIMPLETAVERN_STARTUP_CHOICE answers the first prompt, for automated runs; a second prompt quits instead of looping.
  let forced = process.env.SIMPLETAVERN_STARTUP_CHOICE as Choice | undefined;
  const extraWarnings: string[] = [];
  for (;;) {
    const outcome = openLibraryFolder({ folder, configured, mode, createMissing, readOnlyReason });
    if (outcome.ok) {
      const { ok: _ok, ...opened } = outcome;
      return { path: folder, ...opened, warnings: [...extraWarnings, ...opened.warnings] };
    }
    const choice = await ask(outcome.problem, folder, forced);
    forced = forced ? 'quit' : undefined;
    if (choice === 'quit') return null;
    if (choice === 'create') createMissing = true;
    else if (choice === 'readonly') {
      mode = 'readonly';
      readOnlyReason = outcome.problem.message;
    } else if (choice === 'anyway') mode = 'anyway';
    else {
      const picked = await dialog.showOpenDialog({ title: 'Choose the library folder', properties: ['openDirectory', 'createDirectory'], defaultPath: folder });
      if (picked.canceled || !picked.filePaths[0]) continue;
      folder = picked.filePaths[0];
      configured = true;
      mode = 'normal';
      createMissing = false;
      readOnlyReason = undefined;
      try {
        setLibraryPath(folder);
      } catch (error) {
        extraWarnings.push(`The chosen folder could not be remembered for the next start: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
