import { describe, expect, it } from 'vitest';
import { bindHotkey, comboOf, hotkeyMap } from './hotkeys';

const press = (key: string, mods: { ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean } = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...mods });

describe('hotkeys', () => {
  it('names function keys and modified keys, and refuses plain or reserved ones', () => {
    expect(comboOf(press('F3'))).toBe('F3');
    expect(comboOf(press('k', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K');
    expect(comboOf(press('k'))).toBe('');
    expect(comboOf(press('K', { shiftKey: true }))).toBe('');
    expect(comboOf(press('F11'))).toBe('');
    expect(comboOf(press('c', { ctrlKey: true }))).toBe('');
    expect(comboOf(press('Control', { ctrlKey: true }))).toBe('');
  });

  it('moves a key from the action that had it', () => {
    const changes = bindHotkey({}, 'continue', 'F1');
    expect(hotkeyMap(changes)).toMatchObject({ continue: 'F1', button1: '', button2: 'F2' });
  });
});
