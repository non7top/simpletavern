import { beforeAll, describe, expect, it } from 'vitest';
import { type ChatMeta, chatStream, embed, listModels, type LlmConfig } from '../llm';
import { type Call, recorder } from './fixtures';
import { hordeTiming } from './horde';

const config: LlmConfig = { backend: 'horde', baseUrl: 'https://aihorde.net/api', apiKey: '' };
const request = { model: 'koboldcpp/m', messages: [{ role: 'user' as const, content: 'U' }] };
const done = { done: true, faulted: false, is_possible: true, generations: [{ text: 'Hi<|im_end|>', model: 'koboldcpp/m', state: 'ok' }] };
const server = (...statuses: object[]) => {
  let next = 0;
  return ({ url }: Call) => {
    if (url.endsWith('/generate/text/async')) return Response.json({ id: 'abc', kudos: 12 }, { status: 202 });
    return Response.json(statuses[Math.min(next++, statuses.length - 1)]);
  };
};

describe('horde backend', () => {
  beforeAll(() => {
    hordeTiming.pollMs = 0;
  });

  it('submits, polls and cuts the stop sequence', async () => {
    const { calls, fetchImpl } = recorder(server({ done: false, is_possible: true }, done));
    const meta: ChatMeta = {};
    const parts: string[] = [];
    expect(await chatStream(config, { ...request, maxTokens: 4, temperature: 1, sampler: { topK: 40, seed: 1 } }, (part) => parts.push(part), fetchImpl, meta)).toBe('Hi');
    expect(parts).toEqual(['Hi']);
    expect(meta.model).toBe('koboldcpp/m');
    expect(calls[0].url).toBe('https://aihorde.net/api/v2/generate/text/async');
    expect(calls[0].headers).toMatchObject({ apikey: '0000000000' });
    expect(calls[0].init.redirect).toBe('error');
    expect(calls[0].body).toMatchObject({ models: ['koboldcpp/m'], context_fit: 'grow', params: { max_length: 16, temperature: 1, top_k: 40 } });
    expect(calls[2].url).toBe('https://aihorde.net/api/v2/generate/text/status/abc');
    expect(calls[2].headers).not.toHaveProperty('apikey');
  });

  it('cancels a request no worker can serve', async () => {
    const { calls, fetchImpl } = recorder(server({ done: false, is_possible: false }));
    await expect(chatStream(config, request, () => undefined, fetchImpl)).rejects.toThrow(/No AI Horde worker/);
    expect(calls.at(-1)?.init.method).toBe('DELETE');
  });

  it('refuses images and embeddings before calling out', async () => {
    const { calls, fetchImpl } = recorder(server(done));
    await expect(chatStream(config, { model: 'm', messages: [{ role: 'user', content: '', images: ['data:image/png;base64,QUJD'] }] }, () => undefined, fetchImpl)).rejects.toThrow(/takes no images/);
    await expect(embed(config, 'm', ['x'], fetchImpl)).rejects.toThrow(/AI Horde connection type has no embeddings/);
    expect(calls).toHaveLength(0);
  });

  it('lists text models', async () => {
    const { fetchImpl } = recorder(() => Response.json([{ name: 'koboldcpp/m', count: 2, type: 'text' }]));
    expect(await listModels(config, fetchImpl)).toMatchObject([{ key: 'koboldcpp/m', details: '2 workers' }]);
  });
});
