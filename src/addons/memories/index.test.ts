import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { importDump, parseDumpBuffer } from '../../main/core/dump';
import { DEFAULT_SETTINGS } from '../../main/core/settings';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import type { EmbeddingService, IndexSource } from '../embeddings';
import { cosine } from '../embeddings/logic';
import type { IndexItem } from '../embeddings/indexLogic';
import { memories } from './index';

function setup(overrides: Record<string, unknown> = {}, reply = '- Ada hid the key.\n- Sam owes Ada.') {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const handlers = new Map<string, (args: unknown) => unknown>();
  const pending: Promise<void>[] = [];
  const chat = vi.fn(async () => reply);
  const available = { value: true };
  const embed = async (texts: string[]) => texts.map((text) => [text.includes('key') ? 1 : 0, text.includes('owes') ? 1 : 0, 0.01]);
  const sources = new Map<string, IndexSource>();
  // The fake index holds whatever the sources offered at the last requested sync.
  const synced = { items: [] as IndexItem[] };
  const searches: string[] = [];
  const service = {
    available: () => available.value,
    model: () => 'm',
    embed: vi.fn(embed),
    registerSource: (source: IndexSource) => void sources.set(source.id, source),
    requestSync: vi.fn((scope?: { chatId: number }) => {
      synced.items = sources.get('memory')?.items(scope) ?? [];
    }),
    indexed: () => synced.items.length,
    search: async (query: string, options: { itemIds?: string[]; min: number; limit: number }) => {
      searches.push(query);
      const [q] = await embed([query]);
      const hits = [];
      for (const item of synced.items.filter((candidate) => !options.itemIds || options.itemIds.includes(candidate.id))) {
        const [v] = await embed([item.text]);
        const score = cosine(q, v);
        if (score >= options.min) hits.push({ source: 'memory', itemId: item.id, chunk: 0, chatId: item.chatId ?? null, title: item.title, text: item.text, score });
      }
      return hits.sort((a, b) => b.score - a.score).slice(0, options.limit);
    },
  };
  const context = {
    store,
    settings: { get: (defaults: object) => ({ ...defaults, everyMessages: 1, skipRecent: 0, minSimilarity: 0.5, ...overrides }), all: () => DEFAULT_SETTINGS },
    llm: { chat },
    services: { use: () => service as unknown as EmbeddingService },
    jobs: {
      enqueue: (job: { run: () => Promise<void> }) => {
        pending.push(job.run());
        return true;
      },
    },
    ipc: { handle: (verb: string, handler: (args: unknown) => unknown) => void handlers.set(verb, handler) },
    notify: { threadChanged: vi.fn() },
    events: { emit: vi.fn(), on: vi.fn() },
    migrate: (statements: string[]) => statements.forEach((statement) => store.db.exec(statement)),
  } as unknown as AddonContext;
  const hooks = memories.register(context) ?? {};
  const prompt = (text: string) => ({ thread: store.getThread(1), messages: [{ id: 999999, message: text, hiddenFrom: [] }], contextTokens: 8192 }) as unknown as PromptContext;
  const call = (verb: string, args: unknown) => {
    const handler = handlers.get(verb);
    if (!handler) throw new Error(`no handler ${verb}`);
    return handler(args);
  };
  return { store, hooks, call, pending, chat, available, prompt, service, sources, synced, searches };
}

describe('memories addon', () => {
  it('writes notes in the background after a reply, then adds the ones close in meaning to the latest messages', async () => {
    const { hooks, call, pending, chat, prompt } = setup();
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    expect(chat).toHaveBeenCalledTimes(1);
    const listed = call('list', { threadId: 1 }) as { text: string }[];
    expect(listed.map((entry) => entry.text)).toEqual(['Ada hid the key.', 'Sam owes Ada.']);

    const sections = await hooks.promptSections?.(prompt('Where is the key?'));
    expect(sections).toHaveLength(1);
    expect((sections as { text: string }[])[0].text).toBe('Remembered from earlier in the story:\n- Ada hid the key.');
    expect(await hooks.promptSections?.(prompt('Nice weather.'))).toEqual([]);
  });

  it('does not write the same messages twice, and keeps a removed note removed', async () => {
    const { hooks, call, pending, chat } = setup();
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    const [first] = call('list', { threadId: 1 }) as { id: number }[];
    call('remove', { id: first.id });
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    expect(chat).toHaveBeenCalledTimes(1);
    expect((call('list', { threadId: 1 }) as { text: string }[]).map((entry) => entry.text)).toEqual(['Sam owes Ada.']);
  });

  it('does nothing without an embedding model, or with automatic notes turned off', async () => {
    const off = setup({ auto: false });
    off.hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    expect(off.pending).toHaveLength(0);
    const none = setup();
    none.available.value = false;
    none.hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    expect(none.pending).toHaveLength(0);
    expect(await none.hooks.promptSections?.(none.prompt('key'))).toEqual([]);
    expect(await none.call('writeNow', { threadId: 1 })).toMatchObject({ started: false });
  });

  it('offers its notes to the shared index as the memory source and asks for a sync after writing and after a removal', async () => {
    const { hooks, call, pending, sources, service } = setup();
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    const source = sources.get('memory');
    expect(source).toMatchObject({ id: 'memory', perChat: true });
    const items = source?.items() ?? [];
    expect(items.map((item) => [item.text, item.chatId])).toEqual([['Ada hid the key.', 1], ['Sam owes Ada.', 1]]);
    expect(source?.items({ chatId: 2 })).toEqual([]);
    expect(source?.read([items[1].id]).map((item) => item.text)).toEqual(['Sam owes Ada.']);
    expect(source?.read([])).toEqual([]);
    expect(service.requestSync).toHaveBeenLastCalledWith({ chatId: 1 });

    call('remove', { id: Number(items[0].id) });
    expect(service.requestSync).toHaveBeenCalledTimes(2);
    expect(source?.items().map((item) => item.text)).toEqual(['Sam owes Ada.']);
  });

  it('searches the index when it holds notes, and embeds the notes now before its first sync', async () => {
    const { hooks, pending, prompt, service, synced, searches } = setup();
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    expect(service.embed).not.toHaveBeenCalled();
    const indexed = await hooks.promptSections?.(prompt('Where is the key?'));
    expect(searches).toEqual(['Where is the key?']);
    expect((indexed as { text: string }[])[0].text).toContain('Ada hid the key.');
    expect(service.embed).not.toHaveBeenCalled();

    synced.items = [];
    const before = await hooks.promptSections?.(prompt('Where is the key?'));
    expect(searches).toHaveLength(1);
    expect(service.embed).toHaveBeenCalledTimes(1);
    expect((before as { text: string }[])[0].text).toContain('Ada hid the key.');
  });

  it('drops the notes of a deleted chat, so a new chat with its id does not get them', async () => {
    const { hooks, call, pending, store } = setup();
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    store.deleteThread(1);
    expect(call('list', { threadId: 1 })).toEqual([]);
  });

  it('leaves out notes about messages that are still in the prompt', async () => {
    const settings: Record<string, unknown> = { skipRecent: 0 };
    const { hooks, pending, store, prompt } = setup(settings);
    hooks.afterGenerate?.({ threadId: 1, messageId: 1, contextTokens: 8192, responseTokens: 200 });
    await Promise.all(pending);
    const lastId = store.listMessages(1).at(-1)?.id ?? 0;
    const recent = { ...prompt('Where is the key?'), messages: [{ id: lastId, message: 'Where is the key?', hiddenFrom: [] }] } as unknown as PromptContext;
    expect(await hooks.promptSections?.(recent)).toHaveLength(1);
    settings.skipRecent = 5;
    expect(await hooks.promptSections?.(recent)).toEqual([]);
  });
});
