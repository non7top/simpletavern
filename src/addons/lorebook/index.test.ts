import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { newCharacterRow, newThreadRow } from '../../main/core/rows';
import type { Message } from '../../shared/types';
import type { EmbeddingService } from '../embeddings';
import { lorebook } from './index';

const row = (id: number, text: string, triggers: string[], tavern?: Record<string, unknown>) => ({ seq: id, row: { id, bookId: 1, bookUrl: '', text, triggers, ...(tavern ? { tavern } : {}) } });

async function sections(rows: ReturnType<typeof row>[], recent: (string | Partial<Message>)[], contextTokens: number, settings: Record<string, number> = {}, service?: EmbeddingService, log = vi.fn()) {
  const context = {
    store: { rawRows: () => rows, listAllThreads: () => [], getThread: () => undefined },
    settings: { get: (defaults: object) => ({ ...defaults, ...settings }) },
    services: { use: () => service },
    log,
    ipc: { handle: () => undefined },
    tools: { register: () => undefined },
  } as unknown as AddonContext;
  const hooks = lorebook.register(context) ?? {};
  const prompt = {
    character: newCharacterRow({ name: 'C' }, 1, 0),
    thread: newThreadRow({ characterId: 1, name: 'T', loreBookId: 1 }, 1, 0),
    messages: recent.map((message) => (typeof message === 'string' ? { message } : message) as unknown as Message),
    contextTokens,
  } as unknown as PromptContext;
  return (await hooks.promptSections?.(prompt)) as { id: string; text: string; position: string; depth?: number }[];
}

describe('lorebook prompt section', () => {
  it('keeps the best matches when they do not all fit, and skips an entry that is too big instead of stopping', async () => {
    const rows = [row(1, 'x'.repeat(400), ['old']), row(2, 'Small new fact.', ['new']), row(3, 'y'.repeat(4000), ['new', 'old']), row(4, 'Another fact.', ['old'])];
    const [section] = await sections(rows, ['the old road', 'a new day'], 262144, { maxTokens: 120 });
    expect(section.text).toContain('Small new fact.');
    expect(section.text).toContain('Another fact.');
    expect(section.text).not.toContain('yyyy');
    expect(section.text.indexOf('Small new fact.')).toBeLessThan(section.text.indexOf('Another fact.'));
  });

  it('puts an entry with a depth in the chat, grouped by depth, and the rest in the system message', async () => {
    const rows = [row(1, 'System fact.', ['gate']), row(2, 'Near fact.', ['gate'], { depth: 1 }), row(3, 'Far fact.', ['gate'], { depth: 4 }), row(4, 'Near too.', ['gate'], { depth: 1 })];
    const result = await sections(rows, ['the gate'], 262144);
    expect(result.map((section) => [section.id, section.position, section.depth])).toEqual([
      ['lorebook:entries', 'system', undefined],
      ['lorebook:depth-1', 'atDepth', 1],
      ['lorebook:depth-4', 'atDepth', 4],
    ]);
    expect(result[1].text).toBe('Relevant background information:\n- Near fact.\n- Near too.');
  });

  it('follows the recursion setting and the cooldown of an entry that an earlier reply used', async () => {
    const rows = [row(1, 'The gate opens to the Hollow.', ['gate']), row(2, 'The Hollow has a ferryman.', ['hollow'], { cooldown: 3 })];
    const texts = (result: { text: string }[]) => result.map((section) => section.text).join('\n');
    expect(texts(await sections(rows, ['at the gate'], 262144))).not.toContain('ferryman');
    expect(texts(await sections(rows, ['at the gate'], 262144, { recursionDepth: 1 }))).toContain('ferryman');
    const used = [{ message: 'at the gate' }, { message: 'ok', loreIdsUsed: [2] }, { message: 'on we go' }];
    expect(texts(await sections(rows, used, 262144, { recursionDepth: 1 }))).not.toContain('ferryman');
    const older = [...used, { message: 'more' }, { message: 'more still' }];
    expect(texts(await sections(rows, older, 262144, { recursionDepth: 1 }))).toContain('ferryman');
  });

  it('never uses more than a quarter of the context', async () => {
    const rows = [row(1, 'a'.repeat(2000), []), row(2, 'Short.', [])];
    const [section] = await sections(rows, [], 1000, { maxTokens: 4000 });
    expect(section.text).toContain('Short.');
    expect(section.text).not.toContain('aaaa');
  });
});

describe('lorebook search by meaning', () => {
  const rows = [row(1, 'The dragon sleeps under the mountain.', ['dragon']), row(2, 'Wyrm lore: fire breath.', ['wyrm']), row(3, 'Bread is baked at dawn.', ['bread']), row(4, 'A turned off wyrm note.', ['zzz'], { disabled: true })];
  const embed = vi.fn(async (texts: string[]) => texts.map((text) => [text.includes('wyrm') || text.includes('Wyrm') || text.includes('fire') ? 1 : 0, text.includes('bread') || text.includes('Bread') ? 1 : 0, 0.01]));
  const service = (available = true, extra: object = {}) => ({ available: () => available, model: () => 'm', embed, registerSource: vi.fn(), requestSync: vi.fn(), indexed: () => 0, ...extra }) as unknown as EmbeddingService;
  const on = { semanticEntries: 2, semanticMin: 0.5 };

  it('adds entries close in meaning after the ones whose trigger words matched', async () => {
    const [section] = await sections(rows, ['I look for a dragon', 'it spits fire'], 262144, on, service());
    expect(section.text).toBe('Relevant background information:\n- The dragon sleeps under the mountain.\n- Wyrm lore: fire breath.');
    const asked = embed.mock.calls.at(-1)?.[0] ?? [];
    expect(asked).toHaveLength(1 + 2);
    expect(asked.join('\n')).not.toContain('turned off');
  });

  it('is off by default, without a model, and when the server fails, and then keeps the keyword entries', async () => {
    embed.mockClear();
    const messages = ['it spits fire', 'a dragon'];
    expect((await sections(rows, messages, 262144, {}, service()))[0].text).not.toContain('Wyrm');
    expect((await sections(rows, messages, 262144, on, service(false)))[0].text).not.toContain('Wyrm');
    expect(embed).not.toHaveBeenCalled();
    const log = vi.fn();
    embed.mockRejectedValueOnce(new Error('server down'));
    const [section] = await sections(rows, messages, 262144, on, service(), log);
    expect(section.text).toBe('Relevant background information:\n- The dragon sleeps under the mountain.');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('server down'));
  });

  it('reads the entries back from the index when it holds them, limited to the entries of this chat', async () => {
    const search = vi.fn(async () => [{ source: 'lore', itemId: '2', chunk: 0, chatId: null, title: '', text: '', score: 0.9 }]);
    const [section] = await sections(rows, ['I look for a dragon'], 262144, on, service(true, { indexed: () => 4, search }));
    expect(section.text).toBe('Relevant background information:\n- The dragon sleeps under the mountain.\n- Wyrm lore: fire breath.');
    expect(search).toHaveBeenCalledWith(expect.stringContaining('dragon'), { sources: ['lore'], itemIds: ['2', '3'], limit: 2, min: 0.5 });
    expect(embed).not.toHaveBeenCalled();
  });

  it('offers its entries to the index and asks for a sync, and tolerates a missing embeddings addon', async () => {
    const fake = service();
    await sections(rows, ['x'], 262144, on, fake);
    expect(fake.registerSource).toHaveBeenCalledWith(expect.objectContaining({ id: 'lore' }));
    await expect(sections(rows, ['x'], 262144, on, undefined)).resolves.toBeDefined();
  });
});
