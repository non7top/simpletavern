import { describe, expect, it } from 'vitest';
import { type ChatMeta, chatStream, listModels, type LlmConfig } from '../llm';
import { recorder, sse } from './fixtures';

const config: LlmConfig = { backend: 'anthropic', baseUrl: 'https://api.anthropic.com/v1/', apiKey: 'k' };
const event = (name: string, data: object) => `event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`;
const reply = (stopReason = 'end_turn') =>
  sse(
    event('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-x', stop_reason: null, stop_sequence: null, usage: { input_tokens: 25, output_tokens: 1 } } }),
    event('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } }),
    event('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'hm' } }),
    event('content_block_stop', { index: 0 }),
    event('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }),
    event('ping', {}),
    event('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'Hello' } }),
    event('content_block_delta', { index: 1, delta: { type: 'text_delta', text: '!' } }),
    event('content_block_stop', { index: 1 }),
    event('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 15 } }),
    event('message_stop', {}),
  );

const refused = (message: string) => new Response(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message } }), { status: 400 });

describe('anthropic backend', () => {
  it('maps messages, images and the stream', async () => {
    const { calls, fetchImpl } = recorder(() => reply('max_tokens'));
    const meta: ChatMeta = {};
    const text = await chatStream(
      config,
      {
        model: 'claude-x',
        messages: [
          { role: 'system', content: 'S' },
          { role: 'assistant', content: 'A' },
          { role: 'user', content: 'U', images: ['data:image/png;base64,QUJD'] },
          { role: 'system', content: 'note' },
        ],
        temperature: 0.7,
        maxTokens: 50,
        sampler: { topP: 0.5 },
        stop: ['\n\n[[', '\n'],
      },
      () => undefined,
      fetchImpl,
      meta,
    );
    expect(text).toBe('Hello!');
    expect(meta).toEqual({ model: 'claude-x', promptTokens: 25, completionTokens: 15, finishReason: 'length', reasoning: 'hm' });
    expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].headers).toMatchObject({ Authorization: 'Bearer k', 'anthropic-version': '2026-10-21' });
    expect(calls[0].body).toEqual({
      model: 'claude-x',
      max_tokens: 50,
      stream: true,
      system: 'S',
      stop_sequences: ['\n\n[['],
      messages: [
        { role: 'assistant', content: [{ type: 'text', text: 'A' }] },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'U' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
            { type: 'text', text: 'note' },
          ],
        },
      ],
    });
  });

  it('refuses an image type it cannot send', async () => {
    const { calls, fetchImpl } = recorder(() => reply());
    const request = { model: 'm', messages: [{ role: 'user' as const, content: 'x', images: ['data:image/bmp;base64,QUJD'] }] };
    await expect(chatStream(config, request, () => undefined, fetchImpl)).rejects.toThrow(/not image\/bmp/);
    expect(calls).toHaveLength(0);
  });

  it('turns a refused prefill into a request and drops a refused thinking setting', async () => {
    const { calls, fetchImpl } = recorder(({ body }) => {
      if (body.thinking) return refused('thinking.type.disabled is not supported for this model.');
      if ((body.messages as { role: string }[]).at(-1)?.role === 'assistant') return refused('This model does not support assistant message prefill. The conversation must end with a user message.');
      return reply();
    });
    const messages = [{ role: 'user' as const, content: 'U' }, { role: 'assistant' as const, content: '[[Bo]]:' }];
    expect(await chatStream(config, { model: 'm', messages, reasoningEffort: 'none' }, () => undefined, fetchImpl)).toBe('Hello!');
    expect(calls).toHaveLength(3);
    expect(calls[2].body.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'U' }, { type: 'text', text: expect.stringContaining('[[Bo]]:') }] }]);
  });

  it('reports an error event and a cut stream', async () => {
    const overloaded = recorder(() => sse(event('error', { error: { type: 'overloaded_error', message: 'Overloaded' } })));
    const request = { model: 'm', messages: [{ role: 'user' as const, content: 'x' }] };
    await expect(chatStream(config, request, () => undefined, overloaded.fetchImpl)).rejects.toThrow('Overloaded');
    const cut = recorder(() => sse(event('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hel' } })));
    await expect(chatStream(config, request, () => undefined, cut.fetchImpl)).rejects.toThrow(/before it was complete/);
  });

  it('lists models over pages', async () => {
    const { calls, fetchImpl } = recorder(({ url }) =>
      url.includes('after_id')
        ? Response.json({ data: [{ type: 'model', id: 'b', display_name: 'B', max_input_tokens: null }], has_more: false, last_id: 'b' })
        : Response.json({ data: [{ type: 'model', id: 'a', display_name: 'A', max_input_tokens: 200000, max_tokens: 64000 }], has_more: true, last_id: 'a' }),
    );
    expect((await listModels(config, fetchImpl)).map((m) => [m.key, m.displayName, m.contextLength])).toEqual([
      ['a', 'A', 200000],
      ['b', 'B', null],
    ]);
    expect(calls[1].url).toBe('https://api.anthropic.com/v1/models?limit=1000&after_id=a');
  });
});
