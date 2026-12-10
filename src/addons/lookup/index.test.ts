import { describe, expect, it } from 'vitest';
import type { AddonContext } from '../../main/addons/api';
import { importDump, parseDumpBuffer } from '../../main/core/dump';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { entriesForThread, parseLore } from '../lorebook/logic';
import { lookup } from './index';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

function setup(options: { reply?: string; contextTokens?: number; settings?: Record<string, number> } = {}) {
  const progress: { key: string; reasoning: string; text: string }[] = [];
  const changed: number[] = [];
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson({ lore: true }))), 'replace');
  const handlers = new Map<string, (args: unknown) => unknown>();
  const urls: string[] = [];
  const prompts: { role: string; content: string }[][] = [];
  const limits: unknown[] = [];
  const fetchImpl = (async (url: string) => {
    urls.push(url);
    if (url.includes('anilist.co/c.jpg')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    if (url.includes('prop=extracts') && url.includes('pageids=7')) return json({ query: { pages: { 7: { pageid: 7, title: 'Nana & Kaoru', extract: `Nana & Kaoru is a manga. ${'Filler text. '.repeat(1500)}` } } } });
    return url.includes('wikipedia') ? json({ query: { pages: { 7: { pageid: 7, title: 'Nana & Kaoru', index: 1, extract: 'A manga.' } } } }) : json({ data: { Page: { media: [] } } });
  }) as unknown as typeof fetch;
  const llm = {
    contextTokens: async () => options.contextTokens ?? 8192,
    chat: async (_role: string, messages: { role: string; content: string }[], chatOptions?: { onProgress?: (live: { reasoning: string; text: string }) => void }) => {
      prompts.push(messages);
      limits.push(chatOptions);
      chatOptions?.onProgress?.({ reasoning: 'thinking about it', text: '[' });
      return options.reply ?? JSON.stringify([{ name: 'Series Overview', alwaysActive: true, keywords: ['nana to kaoru'], content: 'A manga.' }, { name: 'Nana Chigusa', alwaysActive: false, keywords: ['nana', 'chigusa'], content: 'A student.' }]);
    },
  };
  lookup.register({ store, fetch: fetchImpl, llm, settings: { get: (defaults: object) => ({ ...defaults, ...options.settings }) }, notify: { progress: (key: string, live: { reasoning: string; text: string }) => progress.push({ key, ...live }), threadChanged: (id: number) => changed.push(id) }, ipc: { handle: (verb: string, handler: (args: unknown) => unknown) => handlers.set(verb, handler) } } as unknown as AddonContext);
  const call = async (verb: string, args: unknown) => handlers.get(verb)?.(args);
  return { store, call, urls, prompts, limits, progress, changed };
}

describe('lookup addon', () => {
  it('searches only when asked and rejects a too short query', async () => {
    const { call, urls } = setup();
    await expect(call('search', { query: ' a ' })).rejects.toThrow('two characters');
    expect(urls).toEqual([]);
    const outcome = (await call('search', { query: 'Nana to Kaoru' })) as { results: { title: string }[] };
    expect(outcome.results.map((entry) => entry.title)).toEqual(['Nana & Kaoru']);
  });

  it('adds each entry as its own lore row of the chat, which the lorebook then finds', async () => {
    const { store, call } = setup();
    const result = (await call('add', {
      threadId: 1,
      entries: [
        { name: 'Nana to Kaoru overview', alwaysActive: true, keywords: ['nana to kaoru'], content: 'A manga.' },
        { name: 'Nana Chigusa', alwaysActive: false, keywords: ['nana', 'ab', 'Nana'], content: 'Nana Chigusa is a student.' },
        { name: 'Empty', alwaysActive: false, keywords: ['x'], content: '  ' },
      ],
    })) as { ids: number[] };
    expect(result.ids).toEqual([2, 3]);
    const thread = store.getThread(1);
    const character = store.getCharacter(1);
    if (!thread || !character) throw new Error('fixture missing');
    const entries = entriesForThread(store.rawRows('lore').flatMap(({ row }) => parseLore(row) ?? []), thread, character);
    expect(entries.find((entry) => entry.id === 2)).toMatchObject({ text: 'Nana to Kaoru overview: A manga.', triggers: [], bookId: thread.loreBookId });
    expect(entries.find((entry) => entry.id === 3)).toMatchObject({ text: 'Nana Chigusa is a student.', triggers: ['nana'] });
  });

  it('tells the app the chat changed once its entries are added, and not when nothing was added', async () => {
    const { call, changed } = setup();
    await expect(call('add', { threadId: 1, entries: [{ name: 'A', content: '  ' }] })).rejects.toThrow('nothing to add');
    expect(changed).toEqual([]);
    await call('add', { threadId: 1, entries: [{ name: 'A', alwaysActive: true, content: 'One.' }] });
    expect(changed).toEqual([1]);
  });

  it('saves a valid cover on the first row only and refuses a bad one', async () => {
    const { store, call } = setup();
    const entries = [{ name: 'A', alwaysActive: true, keywords: [], content: 'One.' }, { name: 'B', alwaysActive: true, keywords: [], content: 'Two.' }];
    await call('add', { threadId: 1, entries, cover: 'data:image/jpeg;base64,AQID' });
    const rows = store.rawRows('lore').map(({ row }) => row);
    expect(rows.find((row) => row.id === 2)?.cover).toEqual({ dataUrl: 'data:image/jpeg;base64,AQID' });
    expect(rows.find((row) => row.id === 3)?.cover).toBeUndefined();
    await expect(call('add', { threadId: 1, entries, cover: 'javascript:alert(1)' })).rejects.toThrow('not valid');
    expect(store.rawRows('lore')).toHaveLength(3);
  });

  it('downloads a cover through the allowed hosts only', async () => {
    const { call } = setup();
    expect(await call('cover', { url: 'https://s4.anilist.co/c.jpg' })).toEqual({ dataUrl: 'data:image/jpeg;base64,AQID' });
    await expect(call('cover', { url: 'https://example.com/c.jpg' })).rejects.toThrow('not allowed');
  });

  it('refuses an unknown chat and nothing to add', async () => {
    const { call } = setup();
    await expect(call('add', { threadId: 99, entries: [{ name: 'A', content: 'x' }] })).rejects.toThrow('Thread not found');
    await expect(call('add', { threadId: 1, entries: [{ name: 'A', content: '  ' }] })).rejects.toThrow('nothing to add');
  });

  it('returns the full source text to edit', async () => {
    const { call } = setup();
    const { text } = (await call('source', { source: 'Wikipedia', ref: '7' })) as { text: string };
    expect(text.startsWith('Nana & Kaoru is a manga.')).toBe(true);
    await expect(call('source', { source: 'Wikipedia', ref: '7&x' })).rejects.toThrow('Bad reference');
  });

  it('has the model write entries from the given text, capped to the context', async () => {
    const { call, prompts } = setup({ contextTokens: 8192 });
    const big = `Nana & Kaoru is a manga. ${'Filler text. '.repeat(1500)}`;
    const result = (await call('distill', { title: 'Nana to Kaoru', text: big })) as { entries: { name: string; alwaysActive: boolean; keywords: string[] }[]; sentChars: number; totalChars: number };
    expect(result.entries.map((entry) => entry.name)).toEqual(['Nana to Kaoru overview', 'Nana Chigusa']);
    expect(result.entries[0]).toMatchObject({ alwaysActive: true, keywords: ['nana to kaoru'] });
    expect(result).toMatchObject({ sentChars: 9888, totalChars: big.trim().length, contextTokens: 8192, outputTokens: 4096 });
    expect(prompts[0][0].content).toContain('lorebook archivist');
    expect(prompts[0][1].content).toContain('Nana & Kaoru is a manga.');
    const small = setup({ contextTokens: 4096 });
    const reduced = (await small.call('distill', { title: 'X', text: big })) as { sentChars: number };
    expect(reduced.sentChars).toBeLessThan(4000);
  });

  it('reads as much of the source as the limits and the context allow, and asks for the configured reply size', async () => {
    const huge = `Start. ${'Filler text. '.repeat(20000)}`;
    const wide = setup({ contextTokens: 262144 });
    expect(((await wide.call('distill', { title: 'X', text: huge })) as { sentChars: number }).sentChars).toBe(100000);
    expect(wide.limits[0]).toMatchObject({ maxTokens: 16000 });
    const set = setup({ contextTokens: 262144, settings: { sourceSentChars: 5000, entryTokens: 3000 } });
    expect(((await set.call('distill', { title: 'X', text: huge })) as { sentChars: number }).sentChars).toBe(5000);
    expect(set.limits[0]).toMatchObject({ maxTokens: 3000 });
  });

  it('cuts the shown source at the setting and reports the token budget with it', async () => {
    const { call } = setup({ contextTokens: 8192, settings: { sourceShownChars: 1000 } });
    const result = (await call('source', { source: 'Wikipedia', ref: '7' })) as { text: string; totalChars: number; contextTokens: number; outputTokens: number; readChars: number };
    expect(result.text).toHaveLength(1000);
    expect(result.totalChars).toBeGreaterThan(1000);
    expect(result).toMatchObject({ contextTokens: 8192, outputTokens: 4096, readChars: 9888 });
  });

  it('sends the live thinking and text to the window that asked, and nothing when no key is given', async () => {
    const { call, progress } = setup();
    await call('distill', { title: 'X', text: 'Some text.', progressKey: 'k1' });
    expect(progress).toEqual([{ key: 'k1', reasoning: 'thinking about it', text: '[' }]);
    await call('distill', { title: 'X', text: 'Some text.' });
    expect(progress).toHaveLength(1);
  });

  it('sends the instruction the user edited, and the default when it is empty', async () => {
    const { call, prompts } = setup();
    await call('distill', { title: 'X', text: 'Some text.', instruction: 'Focus on the villains.' });
    await call('distill', { title: 'X', text: 'Some text.', instruction: '' });
    expect(prompts[0][1].content.startsWith('Focus on the villains.')).toBe(true);
    expect(prompts[1][1].content.startsWith('Extract structured lorebook entries')).toBe(true);
  });

  it('fails clearly when the model sends no usable JSON or the input is missing', async () => {
    await expect(setup({ reply: 'Sorry, I cannot.' }).call('distill', { title: 'X', text: 'Some text.' })).rejects.toThrow('usable entries');
    await expect(setup().call('distill', { title: 'X', text: '  ' })).rejects.toThrow('source text is empty');
    await expect(setup().call('distill', { title: ' ', text: 'Some text.' })).rejects.toThrow('No title');
  });
});
