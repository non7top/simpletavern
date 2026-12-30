import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listThemes, saveTheme, themesDir } from './themes';

let library: string;
beforeEach(() => {
  library = fs.mkdtempSync(path.join(os.tmpdir(), 'themes-'));
});
afterEach(() => fs.rmSync(library, { recursive: true, force: true }));

describe('theme files', () => {
  it('saves a theme and reads it back, skipping files that are not themes', () => {
    expect(listThemes(library)).toEqual([]);
    saveTheme(library, { name: 'Forest', dark: true, colors: { bg: '#010' } });
    fs.writeFileSync(path.join(themesDir(library), 'broken.json'), '{');
    fs.writeFileSync(path.join(themesDir(library), 'other.json'), '{"a":1}');
    expect(listThemes(library)).toEqual([{ name: 'Forest', dark: true, colors: { bg: '#010' } }]);
  });

  it('keeps a name with path characters inside the themes folder', () => {
    saveTheme(library, { name: '../../escape', colors: { bg: '#000' } });
    expect(fs.readdirSync(themesDir(library))).toEqual(['escape.json']);
    expect(() => saveTheme(library, { name: '..', colors: { bg: '#000' } })).toThrow(/letter or a digit/);
  });
});
