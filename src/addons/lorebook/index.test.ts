import { describe, expect, it } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import type { Message } from '../../shared/types';
import { lorebook } from './index';

const row = (id: number, text: string, triggers: string[]) => ({ seq: id, row: { id, bookId: 1, bookUrl: '', text, triggers } });

function sections(rows: ReturnType<typeof row>[], recent: string[], contextTokens: number, settings: Record<string, number> = {}) {
  const context = {
    store: { rawRows: () => rows, listAllThreads: () => [], getThread: () => undefined },
    settings: { get: (defaults: object) => ({ ...defaults, ...settings }) },
    ipc: { handle: () => undefined },
  } as unknown as AddonContext;
  const hooks = lorebook.register(context) ?? {};
  const prompt = {
    character: newCharacterRow({ name: 'C' }, 1, 0),
    thread: newThreadRow({ characterId: 1, name: 'T', loreBookId: 1 }, 1, 0),
    messages: recent.map((message) => ({ message }) as unknown as Message),
    contextTokens,
  } as unknown as PromptContext;
  return hooks.promptSections?.(prompt) as { text: string }[];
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

  it('never uses more than a quarter of the context', () => {
    const rows = [row(1, 'a'.repeat(2000), []), row(2, 'Short.', [])];
    const [section] = sections(rows, [], 1000, { maxTokens: 4000 });
    expect(section.text).toContain('Short.');
    expect(section.text).not.toContain('aaaa');
  });
});
