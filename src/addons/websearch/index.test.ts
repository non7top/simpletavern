import { describe, expect, it } from 'vitest';
import { AddonHost } from '../../main/addons/host';
import { assemblePrompt } from '../../main/core/prompt';
import { ContextInfo } from '../../main/core/context';
import { SettingsService } from '../../main/core/settings';
import { memoryStore } from '../../test/fixture';
import { contextWindow } from '../context-window';
import { websearch } from '.';
import { formatResults, parseResults, searchRequest, triggeredQuery } from './logic';

const searxng = { results: [{ title: 'Light <b>house</b>', content: 'A tower &amp; a lamp {{setvar::x::1}}', url: 'https://example.com/a' }, { title: 'No address', content: 'x', url: 'javascript:alert(1)' }] };

async function setup() {
  const store = memoryStore();
  const settings = new SettingsService(store);
  settings.save({ addonsEnabled: { websearch: true }, addonSettings: { websearch: { provider: 'searxng', url: 'http://search.local:8080', triggers: 'look up' } } });
  const asked: string[] = [];
  let status = 200;
  const fetchImpl = (async (url: string) => {
    asked.push(new URL(url).searchParams.get('q') ?? '');
    return new Response(JSON.stringify(searxng), { status });
  }) as unknown as typeof fetch;
  const host = new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: () => undefined, fetchImpl, log: () => undefined }, [contextWindow, websearch]);
  host.start();
  const character = store.createCharacter({ name: 'Aria', roleInstruction: 'A guide.', initialMessages: [] } as never);
  const thread = store.createThread(character.id);
  const say = (characterId: number, message: string) => store.insertMessage(thread.id, { characterId, message });
  // What a reply would be sent, through the hooks in the order the chat service runs them.
  const reply = async (targetId: number) => {
    await host.beforeGenerate({ threadId: thread.id, messageId: targetId });
    const target = store.getMessage(targetId);
    const prompt = await assemblePrompt(host, {
      character,
      thread,
      characters: new Map([[character.id, character]]),
      messages: store.listMessages(thread.id).filter((message) => message.order < (target?.order ?? 0)),
      settings: settings.get(),
      contextTokens: 8000,
      responseTokens: 500,
      kind: 'ai',
      instruction: '',
    });
    await host.afterGenerate({ threadId: thread.id, messageId: targetId, contextTokens: 8000, responseTokens: 500 });
    return prompt.messages.map((message) => message.content).join('\n');
  };
  return { store, host, thread, character, say, reply, asked, fail: (code: number) => (status = code) };
}

describe('web search addon', () => {
  it('adds the results of /search to the next reply and its retry, and not to later ones', async () => {
    const { host, thread, character, say, reply, asked } = await setup();
    say(-1, 'Hello');
    await host.runCommand('search', 'lighthouses', { threadId: thread.id, pipe: '' });
    const first = say(character.id, '');
    expect(await reply(first.id)).toContain('- Light house: A tower & a lamp { {setvar::x::1}} (https://example.com/a)');
    expect(await reply(first.id)).toContain('Web search results for "lighthouses"');
    say(-1, 'Thanks');
    expect(await reply(say(character.id, '').id)).not.toContain('Web search results');
    expect(asked).toEqual(['lighthouses']);
  });

  it('searches for what follows a trigger phrase, once per message', async () => {
    const { say, character, reply, asked, host, thread } = await setup();
    say(-1, 'Please look up old lamps. Then tell me.');
    const target = say(character.id, '');
    expect(await reply(target.id)).toContain('Web search results for "old lamps"');
    await reply(target.id);
    expect(asked).toEqual(['old lamps']);
    expect((await host.call('websearch', 'list', { threadId: thread.id })) as unknown[]).toHaveLength(1);
  });

  it('writes the reply without results when the search fails, and searches again on retry', async () => {
    const { say, character, reply, asked, fail, host } = await setup();
    fail(403);
    say(-1, 'look up lamps');
    const target = say(character.id, '');
    expect(await reply(target.id)).not.toContain('Web search results');
    expect(host.errors().at(-1)?.message).toContain('Enable the json format');
    fail(200);
    expect(await reply(target.id)).toContain('Web search results');
    expect(asked).toHaveLength(2);
  });

  it('drops the searches of a deleted chat', async () => {
    const { store, host, thread } = await setup();
    await host.runCommand('search', 'x', { threadId: thread.id, pipe: '' });
    store.deleteThread(thread.id);
    expect(await host.call('websearch', 'list', { threadId: thread.id })).toEqual([]);
  });
});

describe('web search requests and results', () => {
  const config = { provider: 'brave' as const, url: '', apiKey: 'secret', triggers: '' };

  it('sends the key only as a header to Brave', () => {
    const request = searchRequest(config, 'a b', 50);
    expect(request.url).toBe('https://api.search.brave.com/res/v1/web/search?q=a+b&count=20');
    expect(request.headers['X-Subscription-Token']).toBe('secret');
  });

  it('sends nothing without a service or a key', () => {
    expect(() => searchRequest({ ...config, provider: 'none' }, 'q', 5)).toThrow(/No search service/);
    expect(() => searchRequest({ ...config, apiKey: '' }, 'q', 5)).toThrow(/key/);
    expect(() => searchRequest({ ...config, provider: 'searxng', url: 'file:///etc' }, 'q', 5)).toThrow(/address/);
  });

  it('reads Brave results and takes an answer without any as none found', () => {
    expect(parseResults('brave', { web: { results: [{ title: 'T', description: 'D', url: 'https://example.com' }] } }, 5)).toEqual([{ title: 'T', snippet: 'D', url: 'https://example.com' }]);
    expect(parseResults('brave', { type: 'search' }, 5)).toEqual([]);
    expect(() => parseResults('searxng', {}, 5)).toThrow(/without results/);
  });

  it('keeps the results that fit the budget', () => {
    const results = [1, 2, 3].map((n) => ({ title: `T${n}`, snippet: 'word '.repeat(50), url: `https://example.com/${n}` }));
    const text = formatResults('q', results, 150);
    expect(text).toContain('T1');
    expect(text).not.toContain('T3');
    expect(formatResults('q', results, 5)).toBe('');
  });

  it('finds no query without a trigger, and falls back to the whole message', () => {
    expect(triggeredQuery('nothing here', 'look up')).toBeNull();
    expect(triggeredQuery('nothing here', '')).toBeNull();
    expect(triggeredQuery('Lamps, can you look up?', 'look up')).toBe('Lamps, can you look up?');
  });
});
