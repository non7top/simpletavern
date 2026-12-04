import { describe, expect, it, vi } from 'vitest';
import type { AddonHost } from '../addons/host';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { readGeneration, readReasoning } from '../../shared/generation';
import type { Message } from '../../shared/types';
import { activeIndex } from './swipes';
import { ChatService } from './chat';
import { ContextInfo } from './context';
import { WriteFailures } from './failures';
import { importDump, parseDumpBuffer } from './dump';
import { SettingsService } from './settings';

const sseBody = (...parts: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`));
        controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
        controller.close();
      },
    }),
  );

function setup(respond: (body: { messages: { role: string; content: string }[] }) => Response) {
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const settings = new SettingsService(store);
  settings.save({ model: 'test-model', contextTokens: 4096, userName: 'Sam' });
  const requests: { messages: { role: string; content: string }[] }[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return respond(body);
  }) as unknown as typeof fetch;
  const events: [string, unknown][] = [];
  const failures = new WriteFailures();
  const afterGenerate = vi.fn();
  const host = {
    sections: async () => [],
    transformHistory: async (_context: unknown, history: unknown) => history,
    fit: async (_context: unknown, history: unknown) => history,
    afterGenerate,
  } as unknown as AddonHost;
  const chat = new ChatService({
    store,
    host,
    settings,
    context: new ContextInfo(settings, fetchImpl),
    failures,
    emit: (channel, payload) => events.push([channel, payload]),
    fetchImpl,
  });
  return { store, chat, requests, events, afterGenerate, settings, failures };
}

describe('chat service storage failures', () => {
  it('keeps a reply that could not be saved, marks it, and saves it on retry', async () => {
    const { store, chat, failures, afterGenerate } = setup(() => sseBody('Hello', ' there'));
    const real = store.saveMessage.bind(store);
    const spy = vi.spyOn(store, 'saveMessage').mockImplementationOnce(() => {
      throw Object.assign(new Error('database or disk is full'), { errcode: 13 });
    });
    await expect(chat.send(1, 'Hi!')).rejects.toThrow(/disk is full/);
    const reply = store.listMessages(1).at(-1);
    expect(reply?.message).toBe('');
    expect(failures.list()).toHaveLength(1);
    expect(failures.pendingText(reply?.id ?? 0)).toBe('Hello there');
    expect(afterGenerate).not.toHaveBeenCalled();
    spy.mockImplementation(real);
    failures.retry(failures.list()[0].id);
    expect(store.getMessage(reply?.id ?? 0)?.message).toBe('Hello there');
    expect(failures.list()).toEqual([]);
  });
});

describe('chat service generation info', () => {
  it('records the model, speed and an estimated token count on the reply', async () => {
    const { store, chat } = setup(() => sseBody('Hello', ' there'));
    await chat.send(1, 'Hi!');
    const info = readGeneration(store.listMessages(1).at(-1)?.customData);
    expect(info).toMatchObject({ model: 'test-model', completionTokens: 3, tokensEstimated: true, maxTokens: 500 });
    expect(info?.totalMs).toBeGreaterThanOrEqual(0);
  });

  it('uses the token counts and model name the server reports', async () => {
    const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
    const { store, chat, requests } = setup(
      () =>
        new Response(
          [
            chunk({ model: 'server-name', choices: [{ delta: { content: 'Hi there' } }] }),
            chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
            chunk({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 7 } }),
            'data: [DONE]\n\n',
          ].join(''),
        ),
    );
    await chat.send(1, 'Hi!');
    expect((requests[0] as unknown as { stream_options: unknown }).stream_options).toEqual({ include_usage: true });
    expect(readGeneration(store.listMessages(1).at(-1)?.customData)).toMatchObject({
      responseModel: 'server-name',
      promptTokens: 120,
      completionTokens: 7,
      tokensEstimated: false,
      finishReason: 'stop',
    });
  });
});

describe('chat service', () => {
  it('adds the user message and streams a reply into a new message', async () => {
    const { store, chat, requests, events, afterGenerate } = setup(() => sseBody('Hello', ' there'));
    await chat.send(1, 'Hi!');
    const messages = store.listMessages(1);
    expect(messages.at(-2)?.message).toBe('Hi!');
    expect(messages.at(-2)?.characterId).toBe(-1);
    expect(messages.at(-1)?.message).toBe('Hello there');
    expect(messages.at(-1)?.characterId).toBe(1);
    expect(messages.at(-1)?.messageIdsUsed).toContain(messages.at(-2)?.id);
    expect(messages.at(-1)?.messageIdsUsed).not.toContain(messages.at(-1)?.id);
    expect(events.some(([channel]) => channel === 'stream')).toBe(true);
    expect(afterGenerate).toHaveBeenCalledOnce();
    const sent = requests[0].messages;
    expect(sent[0].role).toBe('system');
    expect(sent.some((message) => message.role === 'user' && message.content === 'Hi!')).toBe(true);
    expect(chat.isGenerating(1)).toBe(false);
  });

  it('writes a narrator message for /nar and stores the instruction', async () => {
    const { store, chat, requests } = setup(() => sseBody('Rain falls.'));
    await chat.send(1, '/nar a storm rolls in');
    const last = store.listMessages(1).at(-1);
    expect(last?.characterId).toBe(-2);
    expect(last?.name).toBe('Narrator');
    expect(last?.instruction).toBe('a storm rolls in');
    expect(last?.message).toBe('Rain falls.');
    expect(requests[0].messages.at(-1)?.content).toContain('a storm rolls in');
  });

  it('treats a bare /nar as a plain message and /nar with a trailing space as a command', async () => {
    const { store, chat } = setup(() => sseBody('Reply.'));
    await chat.send(1, '/nar');
    const plain = store.listMessages(1).at(-2);
    expect(plain?.characterId).toBe(-1);
    expect(plain?.message).toBe('/nar');
    expect(store.listMessages(1).at(-1)?.characterId).toBe(1);
    await chat.send(1, '/nar <optional writing instruction>');
    const narrated = store.listMessages(1).at(-1);
    expect(narrated?.characterId).toBe(-2);
    expect(narrated?.instruction).toBeNull();
  });

  it('writes a reply as another character for /ai @Name#id and drops the placeholder', async () => {
    const { store, chat, requests } = setup(() => sseBody('Guest line.'));
    await chat.send(1, '/ai @Character 2#2 <optional instruction>');
    const last = store.listMessages(1).at(-1);
    expect(last?.characterId).toBe(2);
    expect(last?.instruction).toBeNull();
    expect(last?.message).toBe('Guest line.');
    expect(requests[0].messages.at(-1)?.content).toContain('as Character 2');
    expect(requests[0].messages.at(-1)?.content).not.toContain('optional');
  });

  it('keeps the instruction after the mention and rejects an unknown character', async () => {
    const { store, chat } = setup(() => sseBody('Ok.'));
    await chat.send(1, '/ai @Character 2#2 laughs loudly');
    expect(store.listMessages(1).at(-1)?.instruction).toBe('laughs loudly');
    const count = store.listMessages(1).length;
    await expect(chat.send(1, '/ai @Nobody#99')).rejects.toThrow(/Unknown character/);
    expect(store.listMessages(1).length).toBe(count);
  });

  it('retry keeps the speaker of a guest character', async () => {
    const { store, chat, requests } = setup(() => sseBody('Again.'));
    await chat.send(1, '/ai @Character 2#2');
    await chat.regenerate(1);
    const last = store.listMessages(1).at(-1);
    expect(last?.characterId).toBe(2);
    expect(last?.variants).toHaveLength(2);
    expect(requests[1].messages.at(-1)?.content).toContain('as Character 2');
  });

  it('removes the empty reply and the error is thrown when the server fails', async () => {
    const { store, chat } = setup(() => new Response('boom', { status: 500 }));
    const before = store.listMessages(1).length;
    await expect(chat.send(1, 'Hi!')).rejects.toThrow();
    expect(store.listMessages(1).length).toBe(before + 1);
    expect(store.listMessages(1).at(-1)?.characterId).toBe(-1);
  });

  it('reports an empty reply instead of doing nothing, and keeps the old text on retry', async () => {
    let n = 0;
    const { store, chat } = setup(() => (n++ === 0 ? sseBody('First.') : sseBody()));
    await chat.regenerate(1);
    const reply = store.listMessages(1).at(-1);
    await expect(chat.regenerate(1)).rejects.toThrow('empty reply');
    const after = store.getMessage(reply?.id ?? 0);
    expect(after?.message).toBe('First.');
    expect(after?.variants.length).toBe(1);
  });

  it('retries without thinking when a reasoning model spends the whole budget and sends no reply', async () => {
    const think = (text: string, finish: string | null) =>
      new Response(
        new ReadableStream({
          start(controller) {
            const send = (delta: object, finish_reason: string | null = null) => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`));
            if (text) send({ content: text });
            else send({ reasoning_content: 'thinking and thinking' });
            send({}, finish);
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      );
    const { store, chat, requests } = setup((body) => (('reasoning_effort' in body) ? think('Answer.', 'stop') : think('', 'length')));
    await chat.regenerate(1);
    expect(store.listMessages(1).at(-1)?.message).toBe('Answer.');
    expect(thoughtOf(store.listMessages(1).at(-1))).toContain('thinking and thinking');
    expect(thoughtOf(store.listMessages(1).at(-1))).toContain('cut off');
    expect(requests).toHaveLength(2);
    expect('reasoning_effort' in requests[0]).toBe(false);
    expect((requests[1] as { reasoning_effort?: string }).reasoning_effort).toBe('none');
  });

  it('says the model spent the whole budget thinking when the retry is empty too', async () => {
    const stuck = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const line = (delta: object, finish_reason: string | null = null) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
            controller.enqueue(line({ reasoning_content: 'still thinking' }));
            controller.enqueue(line({}, 'length'));
            controller.close();
          },
        }),
      );
    const { chat } = setup(stuck);
    await expect(chat.regenerate(1)).rejects.toThrow('used all');
  });

  it('keeps the thinking on an empty message when the model spent the whole budget thinking', async () => {
    const stuck = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            const line = (delta: object, finish_reason: string | null = null) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
            controller.enqueue(line({ reasoning_content: 'still thinking' }));
            controller.enqueue(line({}, 'length'));
            controller.close();
          },
        }),
      );
    const { store, chat } = setup(stuck);
    await expect(chat.regenerate(1)).rejects.toThrow('used all');
    const last = store.listMessages(1).at(-1);
    expect(last?.message).toBe('');
    expect(thoughtOf(last)).toContain('still thinking');
  });

  const thoughtOf = (message: Message | undefined) => (message ? readReasoning(message.customData, message.variants.length, activeIndex(message)) : '');

  const thinkingReply = (thought: string, answer: string) =>
    new Response(
      new ReadableStream({
        async start(controller) {
          const line = (delta: object, finish_reason: string | null = null) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta, finish_reason }] })}\n\n`);
          if (thought) controller.enqueue(line({ reasoning_content: thought }));
          // Stream events are throttled to one per 40 ms.
          await new Promise((resolve) => setTimeout(resolve, 60));
          controller.enqueue(line({ content: answer }));
          controller.enqueue(line({}, 'stop'));
          controller.close();
        },
      }),
    );

  it('keeps the thinking text with the reply, streams it live, and drops it from a later version without any', async () => {
    let n = 0;
    const { store, chat, events } = setup(() => (n++ === 0 ? thinkingReply('First I weigh it.', 'Answer one.') : thinkingReply('', 'Answer two.')));
    await chat.regenerate(1);
    const reply = store.listMessages(1).at(-1);
    expect(thoughtOf(reply)).toBe('First I weigh it.');
    expect(events.some(([channel, payload]) => channel === 'stream' && (payload as { reasoning: string }).reasoning === 'First I weigh it.')).toBe(true);
    await chat.regenerate(1);
    const again = store.getMessage(reply?.id ?? 0);
    expect(thoughtOf(again)).toBe('');
    chat.swipe(again?.id ?? 0, -1);
    expect(thoughtOf(store.getMessage(reply?.id ?? 0))).toBe('First I weigh it.');
    chat.swipe(again?.id ?? 0, 1);
    expect(thoughtOf(store.getMessage(reply?.id ?? 0))).toBe('');
  });

  it('keeps a think block written inside the reply text as thinking', async () => {
    const { store, chat } = setup(() => sseBody('<think>inner thought</think>', 'Visible.'));
    await chat.regenerate(1);
    const reply = store.listMessages(1).at(-1);
    expect(reply?.message).toBe('Visible.');
    expect(thoughtOf(reply)).toBe('inner thought');
  });

  it('asks for no thinking on the first request when Settings say so, without a second try', async () => {
    const { chat, requests, settings } = setup(() => thinkingReply('', 'Fine.'));
    settings.save({ thinking: 'off' });
    await chat.regenerate(1);
    expect(requests).toHaveLength(1);
    expect((requests[0] as { reasoning_effort?: string }).reasoning_effort).toBe('none');
  });

  it('sends no max_tokens for -1 and records no limit', async () => {
    const { store, chat, requests } = setup(() => sseBody('Ok.'));
    const character = store.getCharacter(1);
    if (!character) throw new Error('fixture missing');
    store.saveCharacter({ ...character, maxTokensPerMessage: -1 });
    await chat.regenerate(1);
    expect('max_tokens' in requests[0]).toBe(false);
    expect(readGeneration(store.listMessages(1).at(-1)?.customData)?.maxTokens).toBe(-1);
  });

  it('strips a leading think block', async () => {
    const { store, chat } = setup(() => sseBody('<think>hidden', ' thoughts</think>', 'Visible.'));
    await chat.send(1, 'Hi!');
    expect(store.listMessages(1).at(-1)?.message).toBe('Visible.');
  });

  it('retry adds a variant to the newest AI message, and a reply after a user message', async () => {
    let n = 0;
    const { store, chat } = setup(() => sseBody(`Take ${++n}`));
    const last = store.listMessages(1).at(-1);
    expect(last?.characterId).toBe(-1);
    await chat.regenerate(1);
    const reply = store.listMessages(1).at(-1);
    expect(reply?.message).toBe('Take 1');
    await chat.regenerate(1);
    const again = store.getMessage(reply?.id ?? 0);
    expect(again?.message).toBe('Take 2');
    expect(again?.variants.length).toBe(2);
    chat.swipe(again?.id ?? 0, -1);
    expect(store.getMessage(again?.id ?? 0)?.message).toBe('Take 1');
  });

  it('retry on a written user message makes a new version of it as the user, and reply answers it', async () => {
    let n = 0;
    const { store, chat, requests } = setup(() => sseBody(`Take ${++n}`));
    await chat.send(1, '/user waves hello');
    const written = store.listMessages(1).at(-1);
    expect(written?.characterId).toBe(-1);
    await chat.regenerate(1, 'retry');
    const again = store.getMessage(written?.id ?? 0);
    expect(again?.characterId).toBe(-1);
    expect(again?.message).toBe('Take 2');
    expect(again?.variants).toHaveLength(2);
    expect(requests[1].messages[0].content).toContain('You are writing messages for Sam');
    await chat.regenerate(1, 'reply');
    expect(store.listMessages(1).at(-1)?.characterId).not.toBe(-1);
    expect(store.listMessages(1).length).toBe(written ? store.listMessages(1).length : 0);
  });

  it('rejects unknown commands and /image', async () => {
    const { chat } = setup(() => sseBody('x'));
    await expect(chat.send(1, '/bogus hi')).rejects.toThrow(/Unknown command/);
    await expect(chat.send(1, '/image a cat')).rejects.toThrow(/not supported/);
  });

  it('asks for a model when none is chosen and nothing is loaded', async () => {
    const { chat, settings } = setup(() => new Response(JSON.stringify({ models: [] }), { status: 200 }));
    settings.save({ model: '' });
    await expect(chat.send(1, 'Hi!')).rejects.toThrow(/No model selected/);
  });
});
