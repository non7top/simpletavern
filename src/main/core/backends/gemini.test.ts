import { describe, expect, it } from 'vitest';
import { type ChatMeta, chatStream, listModels, type LlmConfig } from '../llm';
import { recorder, sse } from './fixtures';

const config: LlmConfig = { backend: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com', apiKey: 'k' };
const chunk = (text: string, finishReason?: string) => ({
  candidates: [{ content: { parts: [{ text }], role: 'model' }, index: 0, ...(finishReason ? { finishReason } : {}) }],
  usageMetadata: { promptTokenCount: 4, candidatesTokenCount: 2, totalTokenCount: 6 },
  modelVersion: 'gemini-x-001',
});
const request = { model: 'models/gemini-x', messages: [{ role: 'user' as const, content: 'x' }] };

describe('gemini backend', () => {
  it('maps messages, images, sampler fields and the stream', async () => {
    const { calls, fetchImpl } = recorder(() => sse(chunk('Hel'), chunk('lo', 'STOP')));
    const meta: ChatMeta = {};
    const text = await chatStream(
      config,
      {
        model: 'gemini-x',
        messages: [
          { role: 'system', content: 'S' },
          { role: 'user', content: 'U', images: ['data:image/jpeg;base64,QUJD'] },
          { role: 'assistant', content: 'A' },
        ],
        temperature: 0.7,
        maxTokens: 20,
        sampler: { topP: 0.9, topK: 40, minP: 0.1, seed: 3 },
        stop: ['\n[['],
      },
      () => undefined,
      fetchImpl,
      meta,
    );
    expect(text).toBe('Hello');
    expect(meta).toEqual({ model: 'gemini-x-001', promptTokens: 4, completionTokens: 2, finishReason: 'stop' });
    expect(calls[0].url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse');
    expect(calls[0].headers['x-goog-api-key']).toBe('k');
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].body).toEqual({
      systemInstruction: { parts: [{ text: 'S' }] },
      contents: [
        { role: 'user', parts: [{ text: 'U' }, { inlineData: { mimeType: 'image/jpeg', data: 'QUJD' } }] },
        { role: 'model', parts: [{ text: 'A' }] },
      ],
      generationConfig: { temperature: 0.7, maxOutputTokens: 20, topP: 0.9, topK: 40, seed: 3, stopSequences: ['\n[['] },
    });
  });

  it('asks for minimal thinking and goes without where a model refuses it', async () => {
    const { calls, fetchImpl } = recorder(({ body }) =>
      (body.generationConfig as { thinkingConfig?: unknown }).thinkingConfig
        ? new Response(JSON.stringify({ error: { code: 400, message: 'Thinking level is not supported for this model.', status: 'INVALID_ARGUMENT' } }), { status: 400 })
        : sse(chunk('ok', 'MAX_TOKENS')),
    );
    const meta: ChatMeta = {};
    expect(await chatStream(config, { ...request, reasoningEffort: 'none' }, () => undefined, fetchImpl, meta)).toBe('ok');
    expect(calls[0].body.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'MINIMAL' } });
    expect(meta.finishReason).toBe('length');
  });

  it('reports a blocked prompt and an empty filtered reply', async () => {
    const blocked = recorder(() => sse({ promptFeedback: { blockReason: 'SAFETY' } }));
    await expect(chatStream(config, request, () => undefined, blocked.fetchImpl)).rejects.toThrow(/blocked the prompt: SAFETY/);
    const filtered = recorder(() => sse({ candidates: [{ finishReason: 'PROHIBITED_CONTENT', index: 0 }] }));
    await expect(chatStream(config, request, () => undefined, filtered.fetchImpl)).rejects.toThrow(/PROHIBITED_CONTENT/);
  });

  it('lists models over pages', async () => {
    const { fetchImpl } = recorder(({ url }) =>
      url.includes('pageToken')
        ? Response.json({ models: [{ name: 'models/embed', supportedGenerationMethods: ['embedContent'] }] })
        : Response.json({ models: [{ name: 'models/gemini-x', displayName: 'Gemini X', inputTokenLimit: 1000000, supportedGenerationMethods: ['generateContent'] }], nextPageToken: 'p2' }),
    );
    expect((await listModels(config, fetchImpl)).map((m) => [m.key, m.type, m.contextLength])).toEqual([
      ['gemini-x', 'llm', 1000000],
      ['embed', 'embedding', null],
    ]);
  });
});
