import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import { importDump, parseDumpBuffer } from '../../main/core/dump';
import { DEFAULT_SETTINGS } from '../../main/core/settings';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import type { EmbeddingService } from '../embeddings';
import { memories } from './index';

function setup(overrides: Record<string, unknown> = {}, reply = '- Ada hid the key.\n- Sam owes Ada.') {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const handlers = new Map<string, (args: unknown) => unknown>();
  const pending: Promise<void>[] = [];
  const chat = vi.fn(async () => reply);
  const available = { value: true };
  const service = {
    available: () => available.value,
    model: () => 'm',
    embed: async (texts: string[]) => texts.map((text) => [text.includes('key') ? 1 : 0, text.includes('owes') ? 1 : 0, 0.01]),
  } as unknown as EmbeddingService;
  const context = {
    store,
    settings: { get: (defaults: object) => ({ ...defaults, everyMessages: 1, skipRecent: 0, minSimilarity: 0.5, ...overrides }), all: () => DEFAULT_SETTINGS },
    llm: { chat },
    services: { use: () => service },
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
  return { store, hooks, call, pending, chat, available, prompt };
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
