import { describe, expect, it } from 'vitest';
import { formatShortcuts, parseShortcuts } from './shortcuts';
import type { Shortcut } from './types';

const list: Shortcut[] = [
  { name: 'Narrator', message: '/nar <optional writing instruction>', insertionType: 'replace', autoSend: false, clearAfterSend: false, type: 'message' },
  { name: 'Cricket', message: '/ai @Roleplayer#3 first\nsecond', insertionType: 'replace', autoSend: true, clearAfterSend: true, type: 'message', autoReply: true },
];

describe('shortcut editor text', () => {
  it('round trips', () => {
    expect(parseShortcuts(formatShortcuts(list))).toEqual([{ ...list[0] }, { ...list[1] }]);
  });

  it('writes one block per shortcut with the fields on their own lines', () => {
    const text = formatShortcuts(list);
    expect(text.split('\n\n')).toHaveLength(2);
    expect(text).toContain('@name=Cricket\n@message=/ai @Roleplayer#3 first\\nsecond\n@insertionType=replace\n@autoSend=yes\n@clearAfterSend=yes\n@autoReply=yes');
  });

  it('reads yes and no, defaults the rest, and rejects a block with no name or message', () => {
    const parsed = parseShortcuts('@name=A\n@message=/ai hi\n\n@name=B\n@message=/nar x\n@autoSend=yes');
    expect(parsed.map((shortcut) => [shortcut.name, shortcut.autoSend, shortcut.insertionType])).toEqual([['A', false, 'replace'], ['B', true, 'replace']]);
    expect(() => parseShortcuts('@name=A')).toThrow(/Shortcut 1/);
  });
});
