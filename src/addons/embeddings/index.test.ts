import { describe, expect, it, vi } from 'vitest';
import type { AddonContext } from '../../main/addons/api';
import { importDump, parseDumpBuffer } from '../../main/core/dump';
import { DEFAULT_SETTINGS } from '../../main/core/settings';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { type EmbeddingService, embeddings, type IndexStatus } from './index';

function setup(model = 'embed-small', loaded = false, extra: Record<string, unknown> = {}) {
  const store = memoryStore();
  if (loaded) importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson({ summaries: true, lore: true }))), 'replace');
  const embed = vi.fn(async (_model: string, input: string[]) => input.map((text) => [text.length, 1]));
  const handlers = new Map<string, (args?: unknown) => unknown>();
  const listeners = new Map<string, (payload: unknown) => void>();
  const jobs: { key: string; run: () => Promise<void> }[] = [];
  const emitted: [string, unknown][] = [];
  const state: Record<string, unknown> = { model, ...extra };
  let service: EmbeddingService | undefined;
  const context = {
    store,
    settings: {
      get: (defaults: object) => ({ ...defaults, ...state }),
      set: (patch: Record<string, unknown>) => void Object.assign(state, patch),
      all: () => DEFAULT_SETTINGS,
    },
    llm: { embed },
    migrate: (statements: string[]) => statements.forEach((statement) => store.db.exec(statement)),
    services: { provide: (_name: string, implementation: unknown) => void (service = implementation as EmbeddingService) },
    ipc: { handle: (verb: string, handler: (args?: unknown) => unknown) => void handlers.set(verb, handler) },
    jobs: { enqueue: (job: { key: string; run: () => Promise<void> }) => (jobs.some((queued) => queued.key === job.key) ? false : (jobs.push(job), true)) },
    events: { emit: (name: string, payload: unknown) => void emitted.push([name, payload]), on: (name: string, listener: (payload: unknown) => void) => void listeners.set(name, listener) },
  } as unknown as AddonContext;
  embeddings.register(context);
  if (!service) throw new Error('service not provided');
  const runJobs = async () => {
    while (jobs.length) await (jobs.shift() as { run: () => Promise<void> }).run();
  };
  const call = (verb: string, args?: unknown) => {
    const handler = handlers.get(verb);
    if (!handler) throw new Error(`no handler ${verb}`);
    return handler(args);
  };
  return { service, embed, handlers, call, state, jobs, runJobs, listeners, emitted, store };
}

describe('embeddings addon', () => {
  it('asks the server only for texts it has not seen, in order, and keeps duplicates in one request', async () => {
    const { service, embed } = setup();
    expect(await service.embed(['aa', 'b', 'aa'])).toEqual([[2, 1], [1, 1], [2, 1]]);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual(['aa', 'b']);
    expect(await service.embed(['b', 'ccc'])).toEqual([[1, 1], [3, 1]]);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(embed.mock.calls[1][1]).toEqual(['ccc']);
  });

  it('batches big requests and rejects a reply with the wrong number of vectors', async () => {
    const { service, embed } = setup();
    await service.embed(Array.from({ length: 70 }, (_, index) => `text ${index}`));
    expect(embed.mock.calls.map((call) => call[1].length)).toEqual([32, 32, 6]);
    embed.mockResolvedValueOnce([[1]]);
    await expect(service.embed(['new one', 'new two'])).rejects.toThrow(/1 vectors for 2 texts/);
  });

  it('is unavailable and refuses to embed until a model is named', async () => {
    const { service, embed } = setup('  ');
    expect(service.available()).toBe(false);
    await expect(service.embed(['x'])).rejects.toThrow(/No embedding model/);
    expect(embed).not.toHaveBeenCalled();
  });

  it('counts the stored vectors, clears them on request and can test the model', async () => {
    const { service, call } = setup();
    await service.embed(['x']);
    expect(call('stats')).toEqual({ vectors: 1 });
    call('clear');
    expect(call('stats')).toEqual({ vectors: 0 });
    expect(await call('test')).toEqual({ dimensions: 2 });
  });
});

describe('embedding index', () => {
  const states = (status: unknown) => (status as IndexStatus).sources.map((source) => [source.id, source.counts.ok, source.counts.missing, source.counts.stale, source.counts.orphaned]);

  it('starts with everything missing, indexes it in the background and then reports it up to date', async () => {
    const { call, runJobs, jobs } = setup('embed-small', true);
    expect(states(call('status'))).toEqual([['message', 0, 12, 0, 0], ['summary', 0, 2, 0, 0], ['character', 0, 2, 0, 0]]);
    await Promise.resolve();
    expect(jobs.map((job) => job.key)).toEqual(['sync']);
    await runJobs();
    const status = call('status') as IndexStatus;
    expect(states(status)).toEqual([['message', 12, 0, 0, 0], ['summary', 2, 0, 0, 0], ['character', 2, 0, 0, 0]]);
    expect(status.problems).toEqual([]);
    expect(status.vectors).toBe(16);
    expect(status.lastSync).toBeGreaterThan(0);
  });

  it('re-embeds only what changed, and drops what is gone', async () => {
    const { call, runJobs, embed, store } = setup('embed-small', true);
    await Promise.resolve();
    await runJobs();
    embed.mockClear();
    const message = store.getMessage(1);
    if (!message) throw new Error('no message');
    store.saveMessage({ ...message, message: 'A new line of text.' });
    store.deleteMessage(2);
    const before = call('status') as IndexStatus;
    expect(before.problems.map((problem) => [problem.source, problem.itemId, problem.state])).toEqual([['message', '1', 'stale'], ['message', '2', 'orphaned']]);
    await call('syncNow');
    await runJobs();
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual(['Character 1: A new line of text.']);
    expect((call('status') as IndexStatus).problems).toEqual([]);
  });

  it('syncs only the chat of a new reply', async () => {
    const { runJobs, embed, listeners, jobs } = setup('embed-small', true, { auto: true });
    await Promise.resolve();
    await runJobs();
    embed.mockClear();
    listeners.get('core:reply')?.({ threadId: 2 });
    expect(jobs.map((job) => job.key)).toEqual(['sync:2']);
    await runJobs();
    expect(embed).not.toHaveBeenCalled();
  });

  it('treats vectors of another model as stale and removes them on request', async () => {
    const { call, runJobs, state } = setup('model-a', true);
    await Promise.resolve();
    await runJobs();
    state.model = 'model-b';
    const status = call('status') as IndexStatus;
    expect(status.sources[0].counts).toMatchObject({ ok: 0, stale: 12 });
    expect(call('removeStale')).toEqual({ removed: 16 });
    expect((call('status') as IndexStatus).vectors).toBe(0);
  });

  it('does nothing without a model or with automatic indexing off, but the button still works', async () => {
    const none = setup('  ', true);
    await Promise.resolve();
    expect(none.jobs).toHaveLength(0);
    expect(() => none.call('syncNow')).toThrow(/No embedding model/);
    const manual = setup('m', true, { auto: false });
    await Promise.resolve();
    expect(manual.jobs).toHaveLength(0);
    manual.call('syncNow');
    expect(manual.jobs).toHaveLength(1);
  });

  it('pauses between batches and continues from where it stopped', async () => {
    const { call, runJobs, embed } = setup('m', true);
    await Promise.resolve();
    embed.mockImplementationOnce(async (_model, input) => {
      call('pause');
      return input.map((text) => [text.length, 1]);
    });
    await runJobs();
    expect((call('status') as IndexStatus).paused).toBe(true);
    expect((call('status') as IndexStatus).vectors).toBe(12);
    call('resume');
    await runJobs();
    const status = call('status') as IndexStatus;
    expect(status.problems).toEqual([]);
    expect(status.paused).toBe(false);
  });

  it('uses a backend that another addon registered, and keeps its vectors apart', async () => {
    const { service, call, runJobs, embed } = setup('m', true);
    await Promise.resolve();
    const local = vi.fn(async (texts: string[]) => texts.map(() => [9, 9]));
    service.registerBackend({ id: 'builtin', label: 'Built in', model: () => 'bge-small', available: () => true, embed: local });
    call('configure', { backend: 'builtin' });
    expect(service.model()).toBe('builtin:bge-small');
    await runJobs();
    expect(local).toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
    expect((call('status') as IndexStatus).problems).toEqual([]);
  });

  it('finds the chunks closest in meaning, and merges in the ones with the keywords', async () => {
    const { service, runJobs, embed } = setup('m', true);
    embed.mockImplementation(async (_model, input) => input.map((text) => [text.includes('line 3') ? 1 : 0, text.includes('thread 2') ? 1 : 0, 0.01]));
    await Promise.resolve();
    await runJobs();
    const hits = await service.search('line 3', { sources: ['message'], limit: 2, min: 0.5 });
    expect(hits.map((hit) => hit.text)).toEqual(['Anon: Test line 3 in thread 1.', 'Anon: Test line 3 in thread 2.']);
    expect(hits.every((hit) => hit.source === 'message' && hit.chatId !== null)).toBe(true);
    const hybrid = await service.search('line 3', { sources: ['message'], limit: 5, min: 0.9, keywords: ['thread 2'] });
    expect(hybrid.some((hit) => hit.text.includes('thread 2'))).toBe(true);
    expect(await service.search('x', { sources: ['message'], chatId: 1, limit: 0, min: 0 })).toEqual([]);
  });

  it('can be extended with a source that reads its own format', async () => {
    const { service, call, runJobs } = setup('m', false);
    service.registerSource({
      id: 'notes',
      label: 'Notes',
      items: () => [{ id: 'a', title: 'Note A', text: 'The key is under the mat.' }],
      read: (ids) => ids.map((id) => ({ id, title: 'Note A', text: 'The key is under the mat.' })),
    });
    await Promise.resolve();
    await runJobs();
    expect((call('status') as IndexStatus).sources.find((source) => source.id === 'notes')?.counts.ok).toBe(1);
    const hits = await service.search('mat', { sources: ['notes'], limit: 3, min: 0 });
    expect(hits[0]).toMatchObject({ source: 'notes', itemId: 'a', chatId: null, title: 'Note A', text: 'The key is under the mat.' });
  });
});
