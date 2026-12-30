import fs from 'node:fs';
import path from 'node:path';
import { cleanTheme, type Theme } from '../../shared/appearance';
import { writeFileVerified } from './storage';

const MAX_THEME_BYTES = 64 * 1024;

export const themesDir = (libraryPath: string): string => path.join(libraryPath, 'themes');

export function listThemes(libraryPath: string): Theme[] {
  const dir = themesDir(libraryPath);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.toLowerCase().endsWith('.json'))
    .sort()
    .flatMap((file) => {
      try {
        const full = path.join(dir, file);
        if (fs.statSync(full).size > MAX_THEME_BYTES) return [];
        const theme = cleanTheme(JSON.parse(fs.readFileSync(full, 'utf8')));
        return theme ? [theme] : [];
      } catch {
        return [];
      }
    });
}

export function saveTheme(libraryPath: string, value: unknown): Theme {
  const theme = cleanTheme(value);
  if (!theme) throw new Error('A theme needs a name and at least one color.');
  const slug = theme.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim();
  if (!slug) throw new Error('A theme name needs a letter or a digit.');
  fs.mkdirSync(themesDir(libraryPath), { recursive: true });
  writeFileVerified(path.join(themesDir(libraryPath), `${slug}.json`), Buffer.from(`${JSON.stringify(theme, null, 2)}\n`));
  return theme;
}
