import { describe, expect, it } from 'vitest';
import { actionForKey } from './keys';

const key = (extra: Partial<Parameters<typeof actionForKey>[0]> = {}) => ({ key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, ...extra });

describe('actionForKey', () => {
  it('runs the default action on Enter', () => {
    expect(actionForKey(key(), 'send')).toBe('send');
    expect(actionForKey(key(), 'impersonate')).toBe('impersonate');
  });

  it('runs the other action on Ctrl+Enter', () => {
    expect(actionForKey(key({ ctrlKey: true }), 'send')).toBe('impersonate');
    expect(actionForKey(key({ ctrlKey: true }), 'impersonate')).toBe('send');
    expect(actionForKey(key({ metaKey: true }), 'send')).toBe('impersonate');
  });

  it('leaves Shift+Enter, other keys and IME composition alone', () => {
    expect(actionForKey(key({ shiftKey: true }), 'send')).toBeNull();
    expect(actionForKey(key({ shiftKey: true, ctrlKey: true }), 'send')).toBeNull();
    expect(actionForKey(key({ key: 'a' }), 'send')).toBeNull();
    expect(actionForKey(key({ isComposing: true }), 'send')).toBeNull();
  });
});
