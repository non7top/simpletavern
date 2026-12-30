import { describe, expect, it } from 'vitest';
import { type ChatMeta, chatStream, listModels, type LlmConfig } from '../llm';
import { type Call, recorder, sse } from './fixtures';

const config: LlmConfig = { backend: 'kobold', baseUrl: 'http://localhost:5001/api', apiKey: '' };
const token = (text: string, reason: string | null = null) => `event: message\ndata: ${JSON.stringify({ token: text, finish_reason: reason })}\n\n`;
const server =
  (vision: boolean) =>
  ({ url }: Call) => {
    if (url.endsWith('/api/v1/model')) return Response.json({ result: 'koboldcpp/model' });
    if (url.endsWith('/true_max_context_length')) return Response.json({ value: 8192 });
    if (url.endsWith('/api/extra/version')) return Response.json({ result: 'KoboldCpp', version: '1', vision });
    return sse(token(' Hi'), token(' there'), token('', 'length'));
  };
const image = { model: 'm', messages: [{ role: 'user' as const, content: 'x', images: ['data:image/png;base64,QUJD'] }] };

describe('kobold backend', () => {
  it('writes the prompt, maps the sampler and reads tokens', async () => {
    const { calls, fetchImpl } = recorder(server(false));
    const meta: ChatMeta = {};
    const text = await chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'U' }], temperature: 0.5, maxTokens: 30, sampler: { repetitionPenalty: 1.1, seed: 9, presencePenalty: 1 } }, () => undefined, fetchImpl, meta);
    expect(text).toBe(' Hi there');
    expect(meta.finishReason).toBe('length');
    const generate = calls[1];
    expect(generate.url).toBe('http://localhost:5001/api/extra/generate/stream');
    expect(generate.body).toMatchObject({ prompt: '<|im_start|>user\nU<|im_end|>\n<|im_start|>assistant\n', max_context_length: 8192, max_length: 30, temperature: 0.5, rep_pen: 1.1, sampler_seed: 9, stop_sequence: ['<|im_end|>'], trim_stop: true });
    expect(Object.keys(generate.body)).not.toContain('presence_penalty');
  });

  it('sends images only to a server that reads them', async () => {
    const seeing = recorder(server(true));
    await chatStream(config, image, () => undefined, seeing.fetchImpl);
    expect(seeing.calls.at(-1)?.body.images).toEqual(['QUJD']);
    const blind = recorder(server(false));
    await expect(chatStream(config, image, () => undefined, blind.fetchImpl)).rejects.toThrow(/no vision model/);
    expect(blind.calls).toHaveLength(1);
  });

  it('tells the server to abort', async () => {
    const controller = new AbortController();
    const { calls, fetchImpl } = recorder((call) => {
      if (call.url.endsWith('/generate/stream')) controller.abort();
      return server(false)(call);
    });
    await chatStream(config, { model: 'm', messages: [{ role: 'user', content: 'U' }], signal: controller.signal }, () => undefined, fetchImpl);
    const abort = calls.find((call) => call.url.endsWith('/api/extra/abort'));
    expect(abort?.body.genkey).toBe(calls[1].body.genkey);
  });

  it('lists the loaded model with its context size', async () => {
    const { fetchImpl } = recorder(server(false));
    expect(await listModels(config, fetchImpl)).toMatchObject([{ key: 'koboldcpp/model', loaded: true, contextLength: 8192 }]);
  });
});
