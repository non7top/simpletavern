import { describe, expect, it, vi } from 'vitest';
import { memoryStore, makeDumpJson } from '../../test/fixture';
import { readGeneration, readToolCalls } from '../../shared/generation';
import type { Message } from '../../shared/types';
import type { ToolSpec } from '../addons/api';
import type { AddonHost } from '../addons/host';
import { ChatService } from './chat';
import { ContextInfo } from './context';
import { importDump, parseDumpBuffer } from './dump';
import { WriteFailures } from './failures';
import { chatStream, type ChatMeta, resetFoldCache } from './llm';
import { SettingsService } from './settings';
import { activeIndex } from './swipes';
import { MAX_RESULT_CHARS, MAX_TOOL_ROUNDS } from './tools';

interface Body {
  messages: { role: string; content: string | null; tool_calls?: unknown[]; tool_call_id?: string }[];
  tools?: { function: { name: string } }[];
  tool_choice?: string;
}

const stream = (...chunks: unknown[]) =>
  new Response(chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') + 'data: [DONE]\n\n');
const delta = (value: Record<string, unknown>, finish_reason: string | null = null) => ({ choices: [{ delta: value, finish_reason }] });
const say = (text: string) => stream(delta({ content: text }, 'stop'));
const call = (name: string, args: string, text = '') =>
  stream(
    ...(text ? [delta({ content: text })] : []),
    delta({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name, arguments: '' } }] }),
    delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(0, 3) } }] }),
    delta({ tool_calls: [{ index: 0, function: { arguments: args.slice(3) } }] }, 'tool_calls'),
  );

function setup(replies: (body: Body, count: number) => Response, options: { sideEffect?: boolean; result?: string } = {}) {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const settings = new SettingsService(store);
  settings.save({ model: 'test-model', contextTokens: 4096, userName: 'Sam' });
  const thread = store.getThread(1);
  if (thread) store.saveThread({ ...thread, tools: true });
  const requests: Body[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Body;
    requests.push(body);
    return replies(body, requests.length);
  }) as unknown as typeof fetch;
  const run = vi.fn(async (_args: Record<string, unknown>) => options.result ?? 'rolled 7');
  const spec: ToolSpec = { name: 'roll', description: 'Roll', parameters: { type: 'object' }, sideEffect: options.sideEffect, run };
  const host = {
    sections: async () => [],
    beforeGenerate: async () => undefined,
    commands: () => [],
    transformHistory: async (_context: unknown, history: unknown) => history,
    fit: async (_context: unknown, history: unknown) => history,
    afterGenerate: async () => undefined,
    tools: () => [spec],
    runTool: (_name: string, args: Record<string, unknown>) => run(args),
  } as unknown as AddonHost;
  const chat = new ChatService({ store, host, settings, context: new ContextInfo(settings, fetchImpl), failures: new WriteFailures(), emit: () => undefined, fetchImpl });
  const last = () => store.listMessages(1).at(-1) as Message;
  const records = () => readToolCalls(last().customData, Math.max(last().variants.length, 1), activeIndex(last()));
  return { store, chat, settings, requests, run, last, records };
}

describe('tool calls in a chat', () => {
  it('runs a call whose arguments came in pieces, sends the result back and records it', async () => {
    const { chat, requests, run, last, records } = setup((_body, count) =>
      count === 1 ? call('roll', '{"dice":"d20"}', 'Let me roll.') : say('You got 7.'),
    );
    await chat.send(1, 'Roll');
    expect(run).toHaveBeenCalledWith({ dice: 'd20' });
    expect(requests[0].tools?.[0].function.name).toBe('roll');
    expect(requests[1].messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Let me roll.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'roll', arguments: '{"dice":"d20"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'rolled 7' },
    ]);
    expect(last().message).toBe('Let me roll.\n\nYou got 7.');
    expect(records()).toEqual([{ name: 'roll', arguments: '{"dice":"d20"}', result: 'rolled 7', status: 'ok' }]);
    expect(readGeneration(last().customData)?.completionTokens).toBeGreaterThan(0);
  });

  it('keeps a record per version of a reply', async () => {
    const { chat, records, last } = setup((_body, count) => (count === 1 ? call('roll', '{}') : say(`reply ${count}`)));
    await chat.send(1, 'Roll');
    await chat.regenerate(1);
    expect(last().message).toBe('reply 3');
    expect(records()).toEqual([]);
    chat.swipe(last().id, -1);
    expect(records()).toHaveLength(1);
  });

  it('offers no tools when the chat has them off, for /gen, /user and continue', async () => {
    const { chat, requests, store } = setup(() => say('ok'));
    await chat.send(1, 'Hi');
    await chat.send(1, '/gen something');
    await chat.send(1, '/user wave');
    await chat.continueMessage(1);
    expect(requests.map((body) => !!body.tools)).toEqual([true, false, false, false]);
    await chat.send(1, '/nar rain');
    expect(requests.at(-1)?.tools).toBeDefined();
    const thread = store.getThread(1);
    if (thread) store.saveThread({ ...thread, tools: false });
    await chat.send(1, 'Hi');
    expect(requests.at(-1)?.tools).toBeUndefined();
  });

  it('stops after a few rounds by asking for a plain answer', async () => {
    const { chat, requests, run, last } = setup((body) => (body.tool_choice === 'none' ? say('Enough.') : call('roll', '{}')));
    await chat.send(1, 'Roll forever');
    expect(run).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS);
    expect(requests).toHaveLength(MAX_TOOL_ROUNDS + 1);
    expect(last().message).toBe('Enough.');
  });

  it('keeps the record when the model never writes a reply', async () => {
    const { chat, records, last } = setup(() => call('roll', '{}'));
    await expect(chat.send(1, 'Roll forever')).rejects.toThrow(/kept asking for tools/);
    expect(last().message).toBe('');
    expect(records()).toHaveLength(MAX_TOOL_ROUNDS);
  });

  it('asks before a tool with side effects, and refuses when nobody can be asked', async () => {
    const make = () => setup((body) => (body.messages.at(-1)?.role === 'tool' ? say('done') : call('roll', '{}')), { sideEffect: true });
    const nobody = make();
    await nobody.chat.send(1, 'Go');
    expect(nobody.run).not.toHaveBeenCalled();
    expect(nobody.records()[0].status).toBe('denied');

    const refused = make();
    refused.chat.setToolConfirmer(async () => false);
    await refused.chat.send(1, 'Go');
    expect(refused.run).not.toHaveBeenCalled();

    const allowed = make();
    const confirm = vi.fn(async () => true);
    allowed.chat.setToolConfirmer(confirm);
    await allowed.chat.send(1, 'Go');
    expect(confirm).toHaveBeenCalledOnce();
    expect(allowed.run).toHaveBeenCalledOnce();
  });

  it('ends the loop on Stop while the user is being asked', async () => {
    const { chat, requests, run, records } = setup(() => call('roll', '{}'), { sideEffect: true });
    chat.setToolConfirmer(() => {
      chat.stop(1);
      return new Promise<boolean>(() => undefined);
    });
    await chat.send(1, 'Go');
    expect(run).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(records()[0]).toMatchObject({ status: 'error', result: 'Stopped' });
  });

  it('does not run a tool again when the reply is retried without thinking', async () => {
    const { chat, requests, run, last } = setup((_body, count) => {
      if (count === 1) return call('roll', '{}');
      if (count === 2) return stream(delta({ reasoning_content: 'hmm' }, 'length'));
      return say('Seven.');
    });
    await chat.send(1, 'Roll');
    expect(run).toHaveBeenCalledOnce();
    expect(requests[2].messages.at(-1)).toMatchObject({ role: 'tool', content: 'rolled 7' });
    expect(last().message).toBe('Seven.');
  });

  it('caps a long result and tells the model about a bad call', async () => {
    const long = setup((_body, count) => (count === 1 ? call('roll', '{}') : say('ok')), { result: 'x'.repeat(MAX_RESULT_CHARS * 2) });
    await long.chat.send(1, 'Go');
    expect(long.records()[0].result.length).toBeLessThan(MAX_RESULT_CHARS + 60);
    const bad = setup((_body, count) => (count === 1 ? call('roll', '{"dice"') : count === 2 ? call('nothing', '{}') : say('ok')));
    await bad.chat.send(1, 'Go');
    expect(bad.run).not.toHaveBeenCalled();
    expect(bad.records().map((record) => record.status)).toEqual(['error', 'error']);
  });

  it('says so when the server rejects tools, and adds no reply', async () => {
    const { chat, requests, store } = setup(() => new Response('{"error":"this template does not support tools"}', { status: 400 }));
    const before = store.listMessages(1).length;
    await expect(chat.send(1, 'Go')).rejects.toThrow(/does not support tools.*offered tools/);
    expect(requests).toHaveLength(1);
    expect(store.listMessages(1)).toHaveLength(before + 1);
    resetFoldCache();
  });

  it('refuses in text-completion mode instead of dropping the tools', async () => {
    const { chat, requests, settings } = setup(() => say('ok'));
    settings.save({ mode: 'text' });
    await expect(chat.send(1, 'Go')).rejects.toThrow(/text-completion mode cannot use them/);
    expect(requests).toHaveLength(0);
  });
});

describe('streamed tool calls', () => {
  it('keeps two calls apart, with or without indexes', async () => {
    const read = async (...chunks: unknown[]) => {
      const meta: ChatMeta = {};
      await chatStream({ baseUrl: 'http://x/v1', apiKey: '' }, { model: 'm', messages: [] }, () => undefined, (async () => stream(...chunks)) as unknown as typeof fetch, meta);
      return meta.toolCalls;
    };
    const two = [
      { id: 'a', name: 'one', arguments: '{}' },
      { id: 'b', name: 'two', arguments: '{"n":1}' },
    ];
    expect(
      await read(
        delta({ tool_calls: [{ index: 0, id: 'a', function: { name: 'one', arguments: '{}' } }] }),
        delta({ tool_calls: [{ index: 1, id: 'b', function: { name: 'two', arguments: '{"n":' } }] }),
        delta({ tool_calls: [{ index: 1, function: { arguments: '1}' } }] }),
      ),
    ).toEqual(two);
    expect(await read(delta({ tool_calls: [{ id: 'a', function: { name: 'one', arguments: {} } }, { id: 'b', function: { name: 'two', arguments: { n: 1 } } }] }))).toEqual(two);
  });
});
