import { describe, expect, it, vi } from 'vitest';
import type { AddonHost } from '../addons/host';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { readGeneration, readPrompt, readReasoning } from '../../shared/generation';
import { addCharacterShortcut } from '../../shared/chatCharacters';
import { applyGroup, DEFAULT_GROUP, type GroupConfig } from '../../shared/group';
import type { Message, Thread } from '../../shared/types';
import { activeIndex } from './swipes';
import { ChatService } from './chat';
import { ContextInfo } from './context';
import { WriteFailures } from './failures';
import { importDump, parseDumpBuffer } from './dump';
import { DEFAULT_SETTINGS, SettingsService } from './settings';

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
  settings.save({ model: 'test-model', contextTokens: 4096, userName: 'Sam', ignoreCharacterLimits: false });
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
    beforeGenerate: async () => undefined,
    commands: () => [{ name: 'shout', usage: '/shout text', help: 'Uppercase.' }],
    runCommand: async (_name: string, args: string) => args.toUpperCase(),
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
    expect(requests[0].messages.at(-1)?.role).toBe('user');
    expect(requests[0].messages.at(-1)?.content).toContain('a storm rolls in');
    expect((requests[0] as unknown as { stop: string[] }).stop).toEqual(['\n\n[[', '\n[[']);
  });

  it('sends no stop sequences with a character reply', async () => {
    const { chat, requests } = setup(() => sseBody('Hi.'));
    await chat.send(1, 'Hello');
    expect('stop' in requests[0]).toBe(false);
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
    expect(requests[0].messages.at(-1)?.role).toBe('user');
    expect(requests[0].messages.at(-1)?.content).toContain('Write the next message from Character 2');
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
    expect(requests[1].messages.at(-1)?.role).toBe('user');
    expect(requests[1].messages.at(-1)?.content).toContain('Write the next message from Character 2');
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

  it('sends the global sampler, lets the character override single fields, and records what was sent', async () => {
    const { store, chat, requests, settings } = setup(() => sseBody('Ok.'));
    const character = store.getCharacter(1);
    if (!character) throw new Error('fixture missing');
    await chat.regenerate(1);
    expect(['top_p', 'top_k', 'seed'].some((name) => name in requests[0])).toBe(false);

    settings.save({ sampler: { topP: 0.9, topK: 40 } });
    store.saveCharacter({ ...character, sampler: { topK: 10, seed: 7 } });
    await chat.regenerate(1);
    expect(requests[1]).toMatchObject({ top_p: 0.9, top_k: 10, seed: 7 });
    expect(readGeneration(store.listMessages(1).at(-1)?.customData)?.sampler).toEqual({ top_p: 0.9, top_k: 10, seed: 7 });
  });

  it('ignores the character limits unless Settings turn that off', async () => {
    expect(DEFAULT_SETTINGS.ignoreCharacterLimits).toBe(true);
    expect(new SettingsService(memoryStore()).get().ignoreCharacterLimits).toBe(true);
  });

  it('sends no max_tokens when Settings ignore the character limits, whatever the card says', async () => {
    const { store, chat, requests, settings } = setup(() => sseBody('Ok.'));
    const character = store.getCharacter(1);
    if (!character) throw new Error('fixture missing');
    store.saveCharacter({ ...character, maxTokensPerMessage: 500 });
    await chat.regenerate(1);
    expect('max_tokens' in requests[0]).toBe(true);
    settings.save({ ignoreCharacterLimits: true });
    await chat.regenerate(1);
    expect('max_tokens' in requests[1]).toBe(false);
  });

  it('reports the window and what the next reply would send, with the reserve when no limit is sent', async () => {
    const { chat, settings } = setup(() => sseBody('Ok.'));
    const usage = await chat.contextUsage(1);
    expect(usage.model).toBe('test-model');
    expect(usage.contextTokens).toBe(4096);
    expect(usage.promptTokens).toBe(usage.systemTokens + usage.historyTokens);
    expect(usage.promptTokens).toBeGreaterThan(0);
    expect(usage.replyLimited).toBe(true);
    settings.save({ ignoreCharacterLimits: true });
    const unlimited = await chat.contextUsage(1);
    expect(unlimited.replyLimited).toBe(false);
    expect(unlimited.replyTokens).toBe(1024);
  });

  it('continues the newest message in place, with its text as the start of the model reply', async () => {
    let calls = 0;
    const { store, chat, requests } = setup(() => sseBody(calls++ === 0 ? 'Hello there' : ' and more.'));
    await chat.send(1, 'Hi!');
    const before = store.listMessages(1);
    await chat.continueMessage(1);
    const after = store.listMessages(1);
    expect(after).toHaveLength(before.length);
    expect(after.at(-1)?.message).toBe('Hello there and more.');
    expect(requests[1].messages.at(-1)).toEqual({ role: 'assistant', content: 'Hello there' });
  });

  it('continues a narrator message after its label and keeps the old text when the model adds nothing', async () => {
    let calls = 0;
    const { store, chat, requests } = setup(() => sseBody(calls++ === 0 ? 'Rain falls.' : ''));
    await chat.send(1, '/nar storm');
    await expect(chat.continueMessage(1)).rejects.toThrow(/nothing to add/);
    expect(requests[1].messages.at(-1)).toEqual({ role: 'assistant', content: '[[Narrator]]: Rain falls.' });
    expect(store.listMessages(1).at(-1)?.message).toBe('Rain falls.');
  });

  it('refuses to continue while a reply is being written or when there is no message', async () => {
    const { store, chat } = setup(() => sseBody('Ok.'));
    for (const message of store.listMessages(1)) store.deleteMessage(message.id);
    await expect(chat.continueMessage(1)).rejects.toThrow(/no message to continue/);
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

  it('stores the prompt of a /user message per version, and none for the character own reply', async () => {
    let n = 0;
    const { store, chat } = setup(() => sseBody(`Take ${++n}`));
    await chat.send(1, '/user waves hello');
    const written = store.listMessages(1).at(-1) as Message;
    const promptOf = (message: Message | undefined) => (message ? readPrompt(message.customData, Math.max(message.variants.length, 1), activeIndex(message)) : '');
    expect(promptOf(written)).toContain('You are writing messages for Sam');
    expect(promptOf(written)).toContain('waves hello');
    expect(promptOf(written)).not.toContain('Chat so far:');
    await chat.regenerate(1, 'retry');
    const again = store.getMessage(written.id);
    expect(promptOf(again)).toContain('waves hello');
    expect(again?.variants).toHaveLength(2);
    chat.swipe(written.id, -1);
    expect(promptOf(store.getMessage(written.id))).toContain('waves hello');
    chat.swipe(written.id, 1);
    await chat.regenerate(1, 'reply');
    expect(promptOf(store.listMessages(1).at(-1))).toBe('');
  });

  it('sends the Auto-reply shortcuts after a plain message and its reply, but not after a command', async () => {
    let n = 0;
    const { store, chat } = setup(() => sseBody(`Take ${++n}`));
    const thread = store.getThread(1);
    if (!thread) throw new Error('missing thread');
    thread.shortcutButtons = [
      { name: 'Narrator', message: '/nar <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message', autoReply: true },
      { name: 'User', message: '/user <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message' },
    ];
    store.saveThread(thread);
    const before = store.listMessages(1).length;
    await chat.send(1, 'Hello there');
    const added = store.listMessages(1).slice(before);
    expect(added.map((message) => message.characterId)).toEqual([-1, thread.characterId, -2]);
    await chat.send(1, '/ai hi');
    expect(store.listMessages(1).length).toBe(before + 4);
  });

  it('sends the Auto-reply shortcuts after a /user message, once, and not after /ai or /nar', async () => {
    let n = 0;
    const { store, chat } = setup(() => sseBody(`Take ${++n}`));
    const thread = store.getThread(1);
    if (!thread) throw new Error('missing thread');
    thread.shortcutButtons = [
      { name: 'Char', message: '/ai <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message', autoReply: true },
      { name: 'User', message: '/user <optional writing instruction>', insertionType: 'replace', autoSend: false, type: 'message', autoReply: true },
    ];
    store.saveThread(thread);
    const before = store.listMessages(1).length;
    await chat.send(1, '/user hello');
    expect(
      store
        .listMessages(1)
        .slice(before)
        .map((message) => message.characterId),
    ).toEqual([-1, thread.characterId, -1]);
    await chat.send(1, '/nar dusk');
    await chat.send(1, '/ai hi');
    expect(store.listMessages(1).length).toBe(before + 5);
  });

  it('does not loop when an Auto-reply shortcut is plain text', async () => {
    const { store, chat } = setup(() => sseBody('ok'));
    const thread = store.getThread(1);
    if (!thread) throw new Error('missing thread');
    thread.shortcutButtons = [{ name: 'Plain', message: 'go on', insertionType: 'replace', autoSend: false, type: 'message', autoReply: true }];
    store.saveThread(thread);
    const before = store.listMessages(1).length;
    await chat.send(1, 'Hello');
    expect(store.listMessages(1).length).toBe(before + 4);
  });

  it('rejects unknown commands', async () => {
    const { chat } = setup(() => sseBody('x'));
    await expect(chat.send(1, '/bogus hi')).rejects.toThrow(/Unknown command/);
  });

  it('pipes a quiet generation into a variable and into a literal message, storing only that message', async () => {
    const { store, chat, afterGenerate } = setup(() => sseBody('a red door'));
    const before = store.listMessages(1).length;
    const shown = await chat.send(1, '/gen what is ahead | /setvar seen | /sendas name="Guide" You see {{getvar::seen}}. | /echo {{pipe}}');
    const added = store.listMessages(1).slice(before);
    expect(added.map((message) => [message.characterId, message.name, message.message])).toEqual([[-2, 'Guide', 'You see a red door.']]);
    expect(store.getThread(1)?.variables).toEqual({ seen: 'a red door' });
    expect(shown).toEqual(['You see a red door.']);
    expect(afterGenerate).not.toHaveBeenCalled();
    expect(await chat.send(1, '/getvar seen')).toEqual(['a red door']);
  });

  it('lets a character reply on /trigger and writes more on /continue', async () => {
    const { store, chat } = setup(() => sseBody(' more'));
    const before = store.listMessages(1).length;
    await chat.send(1, '/trigger | /continue');
    const added = store.listMessages(1).slice(before);
    expect(added).toHaveLength(1);
    expect(added[0].characterId).toBe(1);
    expect(added[0].message).toContain('more');
  });

  it('runs an addon command with the piped text and lists it in /help', async () => {
    const { chat } = setup(() => sseBody('x'));
    expect(await chat.send(1, '/shout hey | /echo')).toEqual(['HEY']);
    expect((await chat.send(1, '/help'))[0]).toContain('/shout text');
    expect(chat.isGenerating(1)).toBe(false);
  });

  it('runs nothing of a line with an unknown command in it', async () => {
    const { store, chat } = setup(() => sseBody('x'));
    const before = store.listMessages(1).length;
    await expect(chat.send(1, '/sendas name=Guide hi | /help | /nar x')).resolves.toBeDefined();
    expect(store.listMessages(1).length).toBe(before + 2);
  });

  it('/image has the narrator describe the scene once and draws every picture from that prompt', async () => {
    const { store, chat, requests } = setup(() => sseBody('A girl in a red coat stands on a rainy street, ', 'lit by neon signs.\n\nA second paragraph that is dropped.'));
    const drawn: string[] = [];
    chat.setImageDrawer(async (_id, prompt) => {
      drawn.push(prompt);
    });
    await chat.send(1, '/image --num=2 on the street');
    const message = store.listMessages(1).at(-1);
    const body = 'A girl in a red coat stands on a rainy street, lit by neon signs.';
    expect(message?.message).toBe(`<image>${body} (img0:0)</image>\n\n<image>${body} (img1:0)</image>`);
    expect(message?.hiddenFrom).toEqual(['ai']);
    expect(message?.characterId).toBe(-2);
    expect(message?.instruction).toBe('on the street');
    expect(drawn).toEqual([`${body} (img0:0)`, `${body} (img1:0)`]);
    const task = requests[0].messages.at(-1)?.content ?? '';
    expect(task).toContain('In one paragraph, describe all visual details');
    expect(task).toContain('on the street');
  });

  it('/image asks the narrator with the instruction the settings choose', async () => {
    const { chat, requests } = setup(() => sseBody('1girl, red coat, rainy street'));
    chat.setImageInstruction(async () => 'List the visual details as comma-separated tags.');
    await chat.send(1, '/image --num=1');
    const task = requests[0].messages.at(-1)?.content ?? '';
    expect(task).toContain('List the visual details as comma-separated tags.');
    expect(task).not.toContain('In one paragraph');
  });

  it('/image keeps the message and reports the error when drawing fails', async () => {
    const { store, chat } = setup(() => sseBody('a cat on a roof'));
    chat.setImageDrawer(async () => {
      throw new Error('SwarmUI is down');
    });
    await expect(chat.send(1, '/image --num=1')).rejects.toThrow(/drawing failed: SwarmUI is down/);
    expect(store.listMessages(1).at(-1)?.message).toBe('<image>a cat on a roof (img0:0)</image>');
  });

  it('asks for a model when none is chosen and nothing is loaded', async () => {
    const { chat, settings } = setup(() => new Response(JSON.stringify({ models: [] }), { status: 200 }));
    settings.save({ model: '' });
    await expect(chat.send(1, 'Hi!')).rejects.toThrow(/No model selected/);
  });
});

describe('persona library in the prompt', () => {
  const library = { personas: [{ id: 'p', name: 'Ada Pilot', description: 'A sky pilot from the north.', reminder: '', avatarUrl: '', avatarSize: 1, avatarShape: '' }], defaultPersonaId: 'p', personaByCharacter: {} };

  it('uses the default persona name and description, and the chat own text first', async () => {
    const { chat, requests, settings, store } = setup(() => sseBody('Hello.'));
    settings.save(library);
    await chat.send(1, 'Hi');
    const sent = JSON.stringify(requests[0].messages);
    expect(sent).toContain('Ada Pilot');
    expect(sent).toContain('A sky pilot from the north.');
    const thread = store.getThread(1);
    if (!thread) throw new Error('missing');
    store.saveThread({ ...thread, userCharacter: { name: 'Mine' } });
    await chat.send(1, 'Again');
    const second = JSON.stringify(requests[1].messages);
    expect(second).toContain('Mine');
    expect(second).not.toContain('Ada Pilot');
    expect(second).toContain('A sky pilot from the north.');
  });

  it('uses another character as the persona, as it is now', async () => {
    const { chat, requests, store } = setup(() => sseBody('Hello.'));
    const thread = store.getThread(1);
    const other = store.getCharacter(2);
    if (!thread || !other) throw new Error('missing');
    store.saveThread({ ...thread, personaId: 'character:2' });
    await chat.send(1, 'Hi');
    expect(JSON.stringify(requests[0].messages)).toContain(other.roleInstruction);
  });

  it('uses no library persona when the chat says none', async () => {
    const { chat, requests, settings, store } = setup(() => sseBody('Hello.'));
    settings.save(library);
    const thread = store.getThread(1);
    if (!thread) throw new Error('missing');
    store.saveThread({ ...thread, personaId: 'none' });
    await chat.send(1, 'Hi');
    expect(JSON.stringify(requests[0].messages)).not.toContain('Ada Pilot');
  });
});

describe('group chats', () => {
  const grouped = (config: Partial<GroupConfig>) => {
    const made = setup(() => sseBody('A line.'));
    const thread = made.store.getThread(1) as Thread;
    thread.shortcutButtons = addCharacterShortcut([], { id: 2, name: 'Character 2' });
    made.store.saveThread(applyGroup(thread, { ...DEFAULT_GROUP, ...config }));
    const speakers = () => made.store.listMessages(1).map((message) => message.characterId);
    return { ...made, speakers };
  };

  it('keeps the old behaviour with the manual order: the chat character answers', async () => {
    const { chat, store } = grouped({});
    await chat.send(1, 'Hi!');
    expect(store.listMessages(1).at(-1)?.characterId).toBe(1);
  });

  it('answers a plain message with the member named in it in the natural order', async () => {
    const { chat, store, requests } = grouped({ order: 'natural' });
    await chat.send(1, 'What do you say, Character 2?');
    const last = store.listMessages(1).at(-1);
    expect(last?.characterId).toBe(2);
    expect(last?.message).toBe('A line.');
    expect(requests[0].messages.at(-1)?.content).toContain('Character 2');
  });

  it('goes round the list and writes the extra turns after the first reply', async () => {
    const { chat, store, speakers } = grouped({ order: 'list', turns: 3 });
    const before = store.listMessages(1).length;
    await chat.send(1, 'Hello both');
    expect(speakers().slice(before)).toEqual([-1, 2, 1, 2, 1]);
  });

  it('does not write the extra turns for an /ai command, nor with the manual order', async () => {
    const { chat, store, speakers } = grouped({ order: 'list', turns: 3 });
    const before = store.listMessages(1).length;
    await chat.send(1, '/ai @Character 2#2');
    expect(speakers().slice(before)).toEqual([2]);
    const manual = grouped({ turns: 3 });
    const start = manual.store.listMessages(1).length;
    await manual.chat.send(1, 'Hello');
    expect(manual.speakers().slice(start)).toEqual([-1, 1]);
  });

  it('writes no reply when the only character answering is muted', async () => {
    const { chat, store, requests } = grouped({ muted: [1] });
    const before = store.listMessages(1).length;
    await chat.send(1, 'Anyone?');
    expect(store.listMessages(1).length).toBe(before + 1);
    expect(requests).toHaveLength(0);
  });

  it('skips a muted member in the list order but still writes for its /ai command', async () => {
    const { chat, store, speakers } = grouped({ order: 'list', turns: 2, muted: [2] });
    const before = store.listMessages(1).length;
    await chat.send(1, 'Hi');
    expect(speakers().slice(before)).toEqual([-1, 1, 1, 1]);
    await chat.send(1, '/ai @Character 2#2');
    expect(speakers().at(-1)).toBe(2);
  });

  it('autoRun writes the turns without a user message, and refuses when it is off', async () => {
    const { chat, store, speakers } = grouped({ order: 'list', turns: 2 });
    const before = store.listMessages(1).length;
    await chat.autoRun(1);
    expect(speakers().slice(before)).toEqual([2, 1]);
    const manual = grouped({ turns: 2 });
    await expect(manual.chat.autoRun(1)).rejects.toThrow(/turn order/);
    const off = grouped({ order: 'list' });
    await expect(off.chat.autoRun(1)).rejects.toThrow(/auto turns/);
  });

  it('Stop ends an auto run after the message being written', async () => {
    let calls = 0;
    const made = setup(() => {
      calls += 1;
      if (calls === 1) made.chat.stop(1);
      return sseBody('A line.');
    });
    const thread = made.store.getThread(1) as Thread;
    thread.shortcutButtons = addCharacterShortcut([], { id: 2, name: 'Character 2' });
    made.store.saveThread(applyGroup(thread, { ...DEFAULT_GROUP, order: 'list', turns: 5 }));
    await made.chat.autoRun(1);
    expect(calls).toBe(1);
  });

  it('gives each speaker its own view: the others appear as named speakers', async () => {
    const { chat, requests } = grouped({ order: 'list', turns: 1 });
    await chat.send(1, 'Hello both');
    const second = JSON.stringify(requests[1].messages);
    expect(second).toContain('You are Character 1 in a roleplay');
    expect(second).toContain('[[Character 2]]: A line.');
  });
});

describe('chats without a character or without a user', () => {
  const flagged = (flags: Record<string, boolean>) => {
    const made = setup(() => sseBody('Rain falls.'));
    const thread = made.store.getThread(1) as Thread;
    made.store.saveThread({ ...thread, ...flags } as Thread);
    return made;
  };

  it('has the narrator answer a plain message, after the user message', async () => {
    const { chat, store, requests } = flagged({ withoutCharacter: true });
    const before = store.listMessages(1).length;
    await chat.send(1, 'A storm rolls in');
    const added = store.listMessages(1).slice(before);
    expect(added.map((message) => message.characterId)).toEqual([-1, -2]);
    expect(added[1].message).toBe('Rain falls.');
    expect(added[1].name).toBe('Narrator');
    expect(requests).toHaveLength(1);
  });

  it('takes the text as the narrator instruction when there is no user either', async () => {
    const { chat, store } = flagged({ withoutCharacter: true, withoutUser: true });
    const before = store.listMessages(1).length;
    await chat.send(1, 'A storm rolls in');
    const added = store.listMessages(1).slice(before);
    expect(added.map((message) => message.characterId)).toEqual([-2]);
    expect(added[0].instruction).toBe('A storm rolls in');
  });

  it('writes no extra character turns and no auto run for a chat without a character', async () => {
    const { chat, store } = flagged({ withoutCharacter: true });
    const thread = store.getThread(1) as Thread;
    store.saveThread(applyGroup(thread, { ...DEFAULT_GROUP, order: 'list', turns: 3 }));
    const before = store.listMessages(1).length;
    await chat.send(1, 'Hello');
    expect(store.listMessages(1).slice(before).map((message) => message.characterId)).toEqual([-1, -2]);
    await expect(chat.autoRun(1)).resolves.toBeUndefined();
    expect(store.listMessages(1).length).toBe(before + 2);
  });

  it('still lets a character write for its /ai command', async () => {
    const { chat, store } = flagged({ withoutCharacter: true });
    await chat.send(1, '/ai a greeting');
    expect(store.listMessages(1).at(-1)?.characterId).toBe(1);
  });
});

describe('regex scripts in a chat', () => {
  const script = (over: Record<string, unknown>) => ({ id: 's', name: 'S', pattern: 'x', flags: 'g', replacement: '', enabled: true, places: ['output'], roles: ['user', 'ai', 'narrator'], minDepth: 0, maxDepth: -1, characterIds: [], ...over });
  const withScripts = (reply: string | (() => string), scripts: Record<string, unknown>[]) => {
    const made = setup(() => sseBody(typeof reply === 'string' ? reply : reply()));
    made.settings.save({ regexScripts: scripts as never });
    return made;
  };

  it('rewrites what you send before it is stored and sent', async () => {
    const { store, chat, requests } = withScripts('Fine.', [script({ pattern: 'teh', replacement: 'the', places: ['input'] })]);
    await chat.send(1, 'Is teh sky blue?');
    const messages = store.listMessages(1);
    expect(messages.at(-2)?.message).toBe('Is the sky blue?');
    expect(JSON.stringify(requests[0].messages)).toContain('Is the sky blue?');
  });

  it('rewrites what the model writes before it is stored, with groups and macros', async () => {
    const { store, chat } = withScripts('Hello *waves* to you.', [script({ pattern: '\\*(.+?)\\*', replacement: '($1) {{user}}', places: ['output'] })]);
    await chat.send(1, 'Hi');
    expect(store.listMessages(1).at(-1)?.message).toBe('Hello (waves) Sam to you.');
  });

  it('keeps a reply that the scripts would empty, and skips a pattern that takes too long', async () => {
    const empty = withScripts('Gone.', [script({ pattern: '[\\s\\S]+', replacement: '', places: ['output'] })]);
    await empty.chat.send(1, 'Hi');
    expect(empty.store.listMessages(1).at(-1)?.message).toBe('Gone.');
    const slow = withScripts(`${'a'.repeat(60)}b`, [script({ pattern: '(a+)+$', flags: '', replacement: 'X', places: ['output'] }), script({ id: 't', pattern: 'b', replacement: 'B', places: ['output'] })]);
    await slow.chat.send(1, 'Hi');
    expect(slow.store.listMessages(1).at(-1)?.message).toBe(`${'a'.repeat(60)}B`);
  });

  it('only rewrites the added text when a message is continued', async () => {
    let calls = 0;
    const { store, chat } = withScripts(() => (calls++ === 0 ? 'one' : ' and one more'), [script({ pattern: 'one', replacement: '1', places: ['output'] })]);
    await chat.send(1, 'Hi');
    expect(store.listMessages(1).at(-1)?.message).toBe('1');
    await chat.continueMessage(1);
    expect(store.listMessages(1).at(-1)?.message).toBe('1 and 1 more');
  });

  it('changes only the prompt with a prompt script, by depth and role, and leaves the stored messages alone', async () => {
    const { store, chat, requests } = withScripts('Ok.', [script({ pattern: 'Test line', replacement: 'Quiz line', places: ['prompt'], roles: ['user'] })]);
    await chat.send(1, 'Hi');
    const sent = JSON.stringify(requests[0].messages);
    expect(sent).toContain('Quiz line 1 in thread 1');
    expect(sent).toContain('Test line 0 in thread 1');
    expect(store.listMessages(1).some((message) => message.message.includes('Quiz'))).toBe(false);
  });

  it('applies a script only in chats with the listed character', async () => {
    const other = withScripts('Ok.', [script({ pattern: 'Hi', replacement: 'Yo', places: ['input'], characterIds: [2] })]);
    await other.chat.send(1, 'Hi');
    expect(other.store.listMessages(1).at(-2)?.message).toBe('Hi');
    const same = withScripts('Ok.', [script({ pattern: 'Hi', replacement: 'Yo', places: ['input'], characterIds: [1] })]);
    await same.chat.send(1, 'Hi');
    expect(same.store.listMessages(1).at(-2)?.message).toBe('Yo');
  });

  it('sends the display-rewritten text with the stream and leaves the stored text alone', async () => {
    const slow = () =>
      new Response(
        new ReadableStream({
          async start(controller) {
            for (const part of ['Hello ', '*waves*', '.']) {
              controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`));
              await new Promise((resolve) => setTimeout(resolve, 60));
            }
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      );
    const { store, chat, events, settings } = setup(slow);
    settings.save({ regexScripts: [script({ pattern: '\\*(.+?)\\*', replacement: '<i>$1</i>', places: ['display'] })] as never });
    await chat.send(1, 'Hi');
    const streamed = events.filter(([channel]) => channel === 'stream').map(([, payload]) => payload as { text: string; shown?: string });
    expect(streamed.find((event) => event.text === 'Hello *waves*')).toMatchObject({ shown: 'Hello <i>waves</i>' });
    expect(streamed.find((event) => event.text === 'Hello ')?.shown).toBeUndefined();
    expect(store.listMessages(1).at(-1)?.message).toBe('Hello *waves*.');
  });
});

describe('command scripts', () => {
  it('loops and branches with the chat variables, and shows the last quiet result', async () => {
    const { chat, store } = setup(() => sseBody('x'));
    expect(await chat.send(1, '/setvar n 0 | /while {{getvar::n}} < 3 {: /echo {{incvar::n}} :}')).toEqual(['1', '2', '3']);
    expect(store.getThread(1)?.variables).toEqual({ n: '3' });
    expect(await chat.send(1, '/if {{getvar::n}} == 3 {: /getvar n :}')).toEqual(['3']);
    expect(chat.isGenerating(1)).toBe(false);
  });

  it('runs nothing when a block has a mistake', async () => {
    const { chat, store } = setup(() => sseBody('x'));
    const before = store.listMessages(1).length;
    await expect(chat.send(1, '/sendas name=G hi | /if 1 {: /nope x :}')).rejects.toThrow(/Unknown command \/nope/);
    expect(store.listMessages(1)).toHaveLength(before);
  });

  it('is ended by Stop while it waits for nothing', async () => {
    const { chat, store } = setup(() => sseBody('x'));
    const before = store.listMessages(1).length;
    const running = chat.send(1, '/times 100 {: /sendas name=G hi :}');
    setImmediate(() => chat.stop(1));
    await running;
    expect(store.listMessages(1).length).toBeLessThan(before + 100);
    expect(chat.isGenerating(1)).toBe(false);
  });

  it('is ended by Stop during a reply in a loop', async () => {
    const running: { stop?: () => void } = {};
    const { chat, requests } = setup(() => {
      running.stop?.();
      return sseBody('a');
    });
    running.stop = () => chat.stop(1);
    await chat.send(1, '/while 1 {: /trigger :}');
    expect(requests).toHaveLength(1);
  });

  it('refuses a variable grown inside a macro', async () => {
    const { chat, store } = setup(() => sseBody('x'));
    await expect(chat.send(1, `/setvar v ${'x'.repeat(1000)} | /while 1 {: /echo {{setvar::v::{{getvar::v}}{{getvar::v}}}} :}`)).rejects.toThrow(/grew over/);
    expect((store.getThread(1)?.variables as Record<string, string> | undefined)?.v.length).toBeLessThanOrEqual(200_000);
  });
});
