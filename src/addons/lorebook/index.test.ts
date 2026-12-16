import { describe, expect, it } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import type { Message } from '../../shared/types';
import { lorebook } from './index';

const row = (id: number, text: string, triggers: string[], tavern?: Record<string, unknown>) => ({ seq: id, row: { id, bookId: 1, bookUrl: '', text, triggers, ...(tavern ? { tavern } : {}) } });

function sections(rows: ReturnType<typeof row>[], recent: (string | Partial<Message>)[], contextTokens: number, settings: Record<string, number> = {}) {
  const context = {
    store: { rawRows: () => rows, listAllThreads: () => [], getThread: () => undefined },
    settings: { get: (defaults: object) => ({ ...defaults, ...settings }) },
    ipc: { handle: () => undefined },
  } as unknown as AddonContext;
  const hooks = lorebook.register(context) ?? {};
  const prompt = {
    character: newCharacterRow({ name: 'C' }, 1, 0),
    thread: newThreadRow({ characterId: 1, name: 'T', loreBookId: 1 }, 1, 0),
    messages: recent.map((message) => (typeof message === 'string' ? { message } : message) as unknown as Message),
    contextTokens,
  } as unknown as PromptContext;
  return hooks.promptSections?.(prompt) as { id: string; text: string; position: string; depth?: number }[];
}

describe('lorebook prompt section', () => {
  it('keeps the best matches when they do not all fit, and skips an entry that is too big instead of stopping', () => {
    const rows = [row(1, 'x'.repeat(400), ['old']), row(2, 'Small new fact.', ['new']), row(3, 'y'.repeat(4000), ['new', 'old']), row(4, 'Another fact.', ['old'])];
    const [section] = sections(rows, ['the old road', 'a new day'], 262144, { maxTokens: 120 });
    expect(section.text).toContain('Small new fact.');
    expect(section.text).toContain('Another fact.');
    expect(section.text).not.toContain('yyyy');
    expect(section.text.indexOf('Small new fact.')).toBeLessThan(section.text.indexOf('Another fact.'));
  });

  it('puts an entry with a depth in the chat, grouped by depth, and the rest in the system message', () => {
    const rows = [row(1, 'System fact.', ['gate']), row(2, 'Near fact.', ['gate'], { depth: 1 }), row(3, 'Far fact.', ['gate'], { depth: 4 }), row(4, 'Near too.', ['gate'], { depth: 1 })];
    const result = sections(rows, ['the gate'], 262144);
    expect(result.map((section) => [section.id, section.position, section.depth])).toEqual([
      ['lorebook:entries', 'system', undefined],
      ['lorebook:depth-1', 'atDepth', 1],
      ['lorebook:depth-4', 'atDepth', 4],
    ]);
    expect(result[1].text).toBe('Relevant background information:\n- Near fact.\n- Near too.');
  });

  it('follows the recursion setting and the cooldown of an entry that an earlier reply used', () => {
    const rows = [row(1, 'The gate opens to the Hollow.', ['gate']), row(2, 'The Hollow has a ferryman.', ['hollow'], { cooldown: 3 })];
    const texts = (result: { text: string }[]) => result.map((section) => section.text).join('\n');
    expect(texts(sections(rows, ['at the gate'], 262144))).not.toContain('ferryman');
    expect(texts(sections(rows, ['at the gate'], 262144, { recursionDepth: 1 }))).toContain('ferryman');
    const used = [{ message: 'at the gate' }, { message: 'ok', loreIdsUsed: [2] }, { message: 'on we go' }];
    expect(texts(sections(rows, used, 262144, { recursionDepth: 1 }))).not.toContain('ferryman');
    const older = [...used, { message: 'more' }, { message: 'more still' }];
    expect(texts(sections(rows, older, 262144, { recursionDepth: 1 }))).toContain('ferryman');
  });

  it('never uses more than a quarter of the context', () => {
    const rows = [row(1, 'a'.repeat(2000), []), row(2, 'Short.', [])];
    const [section] = sections(rows, [], 1000, { maxTokens: 4000 });
    expect(section.text).toContain('Short.');
    expect(section.text).not.toContain('aaaa');
  });
});
