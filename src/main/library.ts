import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

interface AppSettings {
  libraryPath?: string;
  recent?: string[];
}

const settingsFile = () => path.join(app.getPath('userData'), 'app-settings.json');

function readSettings(): AppSettings {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) as AppSettings;
  } catch {
    return {};
  }
}

// The library folder holds simpletavern.sqlite. Defaults to a folder inside the app's data directory.
export function getLibraryPath(): string {
  const saved = readSettings().libraryPath;
  const chosen = saved && fs.existsSync(saved) ? saved : path.join(app.getPath('userData'), 'library');
  fs.mkdirSync(chosen, { recursive: true });
  return chosen;
}

export function setLibraryPath(libraryPath: string): void {
  const current = readSettings();
  const recent = [libraryPath, ...(current.recent ?? []).filter((entry) => entry !== libraryPath)].slice(0, 8);
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  const temp = `${settingsFile()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ libraryPath, recent }, null, 2));
  fs.renameSync(temp, settingsFile());
}

export const databaseFile = (libraryPath: string) => path.join(libraryPath, 'simpletavern.sqlite');
