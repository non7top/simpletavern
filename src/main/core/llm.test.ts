import { beforeEach, describe, expect, it } from 'vitest';
import { INSTRUCT_PRESETS } from '../../shared/instruct';
import { streamReply } from '../../test/fixture';
import { chatOnce, chatStream, foldSystem, listModels, resetFoldCache } from './llm';
import { createSseParser } from './sse';

const config = { baseUrl: 'http://localhost:1234/v1/', apiKey: '' };

const sse = (...chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    }),
  );

const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe('sse parser', () => {
  it('handles events split across chunks and CRLF', () => {
    const seen: string[] = [];
    const parser = createSseParser((data) => seen.push(data));
    parser.push('data: one\r\n\r\nda');
    parser.push('ta: two\n\n: comment\n\ndata: [DONE]');
    parser.end();
    expect(seen).toEqual(['one', 'two', '[DONE]']);
  });
});

describe('foldSystem', () => {
  it('moves leading system text into the first user message and merges runs', () => {
    expect(
      foldSystem([
        { role: 'system', content: 'S1' },
        { role: 'system', content: 'S2' },
        { role: 'user', content: 'U1' },
        { role: 'system', content: 'note' },
        { role: 'assistant', content: 'A1' },
      ]),
    ).toEqual([
      { role: 'user', content: 'S1\n\nS2\n\nU1\n\nnote' },
      { role: 'assistant', content: 'A1' },
    ]);
  });
});

describe('chat client', () => {
  beforeEach(resetFoldCache);

  it('streams deltas', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return sse(delta('Hel'), delta('lo'), 'data: [DONE]\n\n');
    }) as unknown as typeof fetch;
    const parts: string[] = [];
    const text = await chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'hi' }], temperature: 0.5, maxTokens: 50 }, (d) => parts.push(d), fake);
    expect(text).toBe('Hello');
    expect(parts).toEqual(['Hel', 'lo']);
    expect(calls[0].url).toBe('http://localhost:1234/v1/chat/completions');
    expect(calls[0].body).toMatchObject({ model: 'm', stream: true, temperature: 0.5, max_tokens: 50 });
  });

  it('sends only the sampler fields that are set', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return sse(delta('Hi'), 'data: [DONE]\n\n');
    }) as unknown as typeof fetch;
    const messages = [{ role: 'user' as const, content: 'x' }];
    await chatStream(config, { model: 'm', messages, sampler: { topP: 0.9, topK: 40, seed: 5 } }, () => undefined, fake);
    expect(bodies[0]).toMatchObject({ top_p: 0.9, top_k: 40, seed: 5 });
    expect('min_p' in bodies[0]).toBe(false);
    await chatStream(config, { model: 'm', messages }, () => undefined, fake);
    expect(['top_p', 'top_k', 'min_p', 'repeat_penalty', 'seed'].some((name) => name in bodies[1])).toBe(false);
  });

  it('writes the chat out with the instruct template and reads text chunks in text mode', async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      const chunk = (text: string) => `data: ${JSON.stringify({ choices: [{ text }] })}\n\n`;
      return sse(chunk('Hel'), chunk('lo'), `data: ${JSON.stringify({ choices: [{ text: '', finish_reason: 'stop' }] })}\n\n`, 'data: [DONE]\n\n');
    }) as unknown as typeof fetch;
    const text = await chatStream(
      { ...config, mode: 'text', instruct: INSTRUCT_PRESETS.ChatML },
      { model: 'm', messages: [{ role: 'system', content: 'S' }, { role: 'user', content: 'U' }], temperature: 0.5, maxTokens: 20, sampler: { topK: 40 }, stop: ['\n\n[['], reasoningEffort: 'none' },
      () => undefined,
      fake,
    );
    expect(text).toBe('Hello');
    expect(calls[0].url).toBe('http://localhost:1234/v1/completions');
    expect(calls[0].body).toMatchObject({
      model: 'm',
      prompt: '<|im_start|>system\nS<|im_end|>\n<|im_start|>user\nU<|im_end|>\n<|im_start|>assistant\n',
      stream: true,
      temperature: 0.5,
      max_tokens: 20,
      top_k: 40,
      stop: ['<|im_end|>', '\n\n[['],
    });
    expect('messages' in calls[0].body).toBe(false);
    expect('reasoning_effort' in calls[0].body).toBe(false);
  });

  it('reports a failed completion request with the status', async () => {
    const fake = (async () => new Response('no such model', { status: 404 })) as unknown as typeof fetch;
    await expect(chatStream({ ...config, mode: 'text' }, { model: 'm', messages: [{ role: 'user', content: 'x' }] }, () => undefined, fake)).rejects.toThrow(/Completion request failed: HTTP 404/);
  });

  it('folds the system text and retries when the template error arrives inside the stream', async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] };
      bodies.push(body);
      if (body.messages.some((message) => message.role === 'system')) {
        return sse(`data: ${JSON.stringify({ error: { message: 'Unable to generate parser for this template. conversation roles must alternate' } })}\n\n`);
      }
      return sse(delta('Arr'), 'data: [DONE]\n\n');
    }) as unknown as typeof fetch;
    const messages = [
      { role: 'system' as const, content: 'Be a pirate.' },
      { role: 'assistant' as const, content: 'Welcome aboard!' },
      { role: 'user' as const, content: 'Hi' },
    ];
    expect(await chatStream(config, { model: 'strict', messages }, () => undefined, fake)).toBe('Arr');
    expect(bodies[1].messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
    expect(await chatStream(config, { model: 'strict', messages }, () => undefined, fake)).toBe('Arr');
    expect(bodies).toHaveLength(3);
    expect(bodies[2].messages[0].role).toBe('user');
  });

  it('collects streamed reasoning text apart from the reply and sends reasoning_effort when asked', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return sse(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'hmm ok' } }] })}\n\n`, delta('Hi'), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
    }) as unknown as typeof fetch;
    const meta: { reasoning?: string } = {};
    const seen: string[] = [];
    const text = await chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'x' }], reasoningEffort: 'none', onReasoning: (part) => seen.push(part) }, () => undefined, fake, meta);
    expect(text).toBe('Hi');
    expect(meta.reasoning).toBe('hmm ok');
    expect(seen).toEqual(['hmm ok']);
    expect(bodies[0].reasoning_effort).toBe('none');
    await chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'x' }] }, () => undefined, fake);
    expect('reasoning_effort' in bodies[1]).toBe(false);
  });

  it('retries once with folded messages when the template rejects the system role', async () => {
    const bodies: { messages: { role: string }[] }[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      bodies.push(body);
      if (body.messages.some((m: { role: string }) => m.role === 'system')) {
        return new Response('{"error":"Conversation roles must alternate; system role not supported by template"}', { status: 400 });
      }
      return streamReply('ok');
    }) as unknown as typeof fetch;
    const request = { model: 'folds', messages: [{ role: 'system' as const, content: 'S' }, { role: 'user' as const, content: 'U' }] };
    expect(await chatOnce(config, request, fake)).toBe('ok');
    expect(bodies).toHaveLength(2);
    expect(bodies[1].messages).toEqual([{ role: 'user', content: 'S\n\nU' }]);
    await chatOnce(config, request, fake);
    expect(bodies).toHaveLength(3);
  });

  it('reads a whole reply and its finish reason through the stream', async () => {
    const fake = (async () => streamReply('Done.', 'length')) as unknown as typeof fetch;
    const meta: { finishReason?: string | null } = {};
    expect(await chatOnce(config, { model: 'x', messages: [{ role: 'user', content: 'u' }] }, fake, meta)).toBe('Done.');
    expect(meta.finishReason).toBe('length');
  });

  it('asks the server for a stream, so bytes arrive while the model thinks', async () => {
    const bodies: { stream?: boolean }[] = [];
    const fake = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return streamReply('ok');
    }) as unknown as typeof fetch;
    await chatOnce(config, { model: 'x', messages: [{ role: 'user', content: 'u' }] }, fake);
    expect(bodies[0].stream).toBe(true);
  });

  it('reports other HTTP errors without retrying', async () => {
    const fake = (async () => new Response('model not found', { status: 404 })) as unknown as typeof fetch;
    await expect(chatOnce(config, { model: 'x', messages: [{ role: 'system', content: 's' }] }, fake)).rejects.toThrow(/HTTP 404/);
  });

  it('lists models from the native endpoint with context lengths', async () => {
    const fake = (async (url: string) => {
      expect(url).toBe('http://localhost:1234/api/v1/models');
      return new Response(
        JSON.stringify({
          models: [
            {
              key: 'a',
              display_name: 'A',
              type: 'llm',
              max_context_length: 8000,
              size_bytes: 14333911424,
              params_string: '24B',
              quantization: { name: 'Q4_K_M' },
              loaded_instances: [{ config: { context_length: 4096 } }],
            },
            { key: 'b', type: 'embedding', max_context_length: 2048, loaded_instances: [] },
          ],
        }),
      );
    }) as unknown as typeof fetch;
    expect(await listModels(config, fake)).toEqual([
      { key: 'a', displayName: 'A', type: 'llm', loaded: true, contextLength: 4096, sizeBytes: 14333911424, details: '24B Q4_K_M' },
      { key: 'b', displayName: 'b', type: 'embedding', loaded: false, contextLength: 2048, sizeBytes: null, details: '' },
    ]);
  });

  it('falls back to the OpenAI model list', async () => {
    const fake = (async (url: string) =>
      url.includes('/api/v1/') ? new Response('nope', { status: 404 }) : new Response(JSON.stringify({ data: [{ id: 'x' }] }))) as unknown as typeof fetch;
    expect((await listModels(config, fake)).map((m) => m.key)).toEqual(['x']);
  });
});

describe('tools on other connection types', () => {
  it('refuses them without sending a request', async () => {
    let requests = 0;
    const fetchImpl = (async () => {
      requests++;
      return new Response();
    }) as typeof fetch;
    const request = { model: 'm', messages: [], tools: [{ name: 'roll', description: '', parameters: {} }] };
    for (const backend of ['anthropic', 'gemini', 'kobold', 'horde'] as const) {
      await expect(chatStream({ baseUrl: 'http://x', apiKey: '', backend }, request, () => undefined, fetchImpl)).rejects.toThrow('Chat options');
    }
    expect(requests).toBe(0);
  });
});
