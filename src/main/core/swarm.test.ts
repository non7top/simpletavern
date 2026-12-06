import { describe, expect, it } from 'vitest';
import { generateSwarmImage, listSwarmModels, recommendSwarmStyle } from './swarm';

const request = { prompt: 'a cat', negative: 'blurry', width: 1024, height: 1024 };

function fakeSwarm(overrides: Record<string, unknown> = {}) {
  const calls: { url: string; body?: Record<string, unknown> }[] = [];
  const fetchImpl = (async (url: string, init?: { body?: string }) => {
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url, body });
    const respond = (data: unknown) => new Response(JSON.stringify(data), { status: 200 });
    if (url.endsWith('/API/GetNewSession')) return respond({ session_id: 's1' });
    if (url.endsWith('/API/ListLoadedModels')) return respond({ models: overrides.loaded ?? [] });
    if (url.endsWith('/API/ListModels')) return respond({ files: [{ name: 'a.safetensors', architecture: 'stable-diffusion-xl-v1-base' }, { name: 'b.safetensors', architecture: 'Flux.1-dev' }] });
    if (url.endsWith('/API/GenerateText2Image')) return respond(overrides.generate ?? { images: ['View/local/raw/x.png'] });
    if (url.endsWith('/View/local/raw/x.png')) return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png' } });
    return new Response('nope', { status: 404 });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe('SwarmUI client', () => {
  it('lists model names', async () => {
    expect(await listSwarmModels('http://h:7801/', fakeSwarm().fetchImpl)).toEqual(['a.safetensors', 'b.safetensors']);
  });

  it('sends the request with the chosen model and downloads the picture', async () => {
    const { calls, fetchImpl } = fakeSwarm();
    const image = await generateSwarmImage({ url: 'http://h:7801/', model: 'b.safetensors' }, request, fetchImpl);
    const sent = calls.find((call) => call.url.endsWith('/GenerateText2Image'))?.body;
    expect(sent).toMatchObject({ session_id: 's1', model: 'b.safetensors', prompt: 'a cat', negativeprompt: 'blurry', width: 1024, height: 1024, images: 1 });
    expect([...image.bytes]).toEqual([1, 2, 3]);
    expect(image.mime).toBe('image/png');
  });

  it('prefers the model SwarmUI already has loaded when none is set', async () => {
    const { calls, fetchImpl } = fakeSwarm({ loaded: [{ name: 'b.safetensors' }] });
    await generateSwarmImage({ url: 'http://h:7801', model: '' }, request, fetchImpl);
    expect(calls.find((call) => call.url.endsWith('/GenerateText2Image'))?.body?.model).toBe('b.safetensors');
  });

  it('falls back to the first model when none is set', async () => {
    const { calls, fetchImpl } = fakeSwarm();
    await generateSwarmImage({ url: 'http://h:7801', model: ' ' }, request, fetchImpl);
    expect(calls.find((call) => call.url.endsWith('/GenerateText2Image'))?.body?.model).toBe('a.safetensors');
  });

  it('reports a SwarmUI error and an unreachable server', async () => {
    await expect(generateSwarmImage({ url: 'http://h', model: 'm' }, request, fakeSwarm({ generate: { error: 'No backends' } }).fetchImpl)).rejects.toThrow('SwarmUI: No backends');
    const down = (async () => {
      throw new Error('ECONNREFUSED');
    }) as unknown as typeof fetch;
    await expect(generateSwarmImage({ url: 'http://h', model: 'm' }, request, down)).rejects.toThrow('Could not reach SwarmUI');
  });

  it('recommends tags for an SDXL model and sentences for Flux', async () => {
    const swarm = fakeSwarm();
    expect(await recommendSwarmStyle({ url: 'http://h:7801', model: 'b.safetensors' }, swarm.fetchImpl)).toEqual({ model: 'b.safetensors', architecture: 'Flux.1-dev', style: 'natural' });
    expect(await recommendSwarmStyle({ url: 'http://h:7801', model: '' }, swarm.fetchImpl)).toMatchObject({ model: 'a.safetensors', style: 'tags' });
    const loaded = fakeSwarm({ loaded: [{ name: 'b.safetensors' }] });
    expect(await recommendSwarmStyle({ url: 'http://h:7801', model: '' }, loaded.fetchImpl)).toMatchObject({ model: 'b.safetensors', style: 'natural' });
  });
});
