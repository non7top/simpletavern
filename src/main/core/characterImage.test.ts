import { describe, expect, it } from 'vitest';
import { streamReply } from '../../test/fixture';
import type { Settings } from '../../shared/types';
import { buildAvatarPromptMessages, generateCharacterImage } from './characterImage';
import { DEFAULT_SETTINGS } from './settings';

const settingsOf = (patch: Partial<Settings> = {}) => ({
  get: () => ({ ...DEFAULT_SETTINGS, model: 'test-model', imageUrl: 'http://swarm:7801', ...patch }),
});

const contextOf = (loadedModel: string | null = 'loaded-model') => ({
  config: () => ({ baseUrl: 'http://llm:1234/v1', apiKey: '' }),
  loadedModel: async () => loadedModel,
});

const json = (data: unknown) =>
  new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('buildAvatarPromptMessages', () => {
  it('includes character details, shape, and style hint', () => {
    const [system, user] = buildAvatarPromptMessages(
      { prompt: 'smirking in candlelight', name: 'Lyra', currentRole: 'Dark red skin.', shape: 'portrait' },
      'Format as comma-separated Danbooru-style tags.',
    );
    expect(system.content).toContain('character portrait avatar');
    expect(user.content).toContain('Character name: Lyra');
    expect(user.content).toContain('Dark red skin.');
    expect(user.content).toContain('vertical 2:3 portrait');
    expect(user.content).toContain('smirking in candlelight');
    expect(user.content).toContain('Danbooru-style tags');
  });

  it('uses a custom instruction verbatim without appending style override', () => {
    const [system, user] = buildAvatarPromptMessages({ prompt: 'a knight', instruction: 'Custom visual prompt rules.' }, 'Format as tags.');
    expect(system.content).toBe('Custom visual prompt rules.');
    expect(user.content).not.toContain('Format as tags.');
  });
});

describe('generateCharacterImage', () => {
  it('rejects completely empty input', async () => {
    await expect(
      generateCharacterImage({ settings: settingsOf(), context: contextOf() }, { prompt: ' ', name: '', currentRole: '' }),
    ).rejects.toThrow(/Enter an image prompt/);
  });

  it('uses the LLM prompt writer and SwarmUI with portrait sizing', async () => {
    const swarmBodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/API/GetNewSession')) return json({ session_id: 's1' });
      if (url.endsWith('/API/ListLoadedModels')) return json({ models: [{ name: 'sdxl-base.safetensors' }] });
      if (url.endsWith('/API/ListModels')) return json({ files: [{ name: 'sdxl-base.safetensors', architecture: 'stable-diffusion-xl' }] });
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
        expect(body.messages[1].content).toContain('Danbooru-style tags');
        return streamReply('1girl, red skin, velvet dress');
      }
      if (url.endsWith('/API/GenerateText2Image')) {
        swarmBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ images: ['data:image/png;base64,aGVsbG8='] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    const result = await generateCharacterImage(
      { settings: settingsOf(), context: contextOf(), fetchImpl },
      { prompt: '', name: 'Lyra', currentRole: 'Succubus', shape: 'portrait', prefix: 'masterpiece,' },
    );
    expect(result.prompt).toBe('masterpiece, 1girl, red skin, velvet dress');
    expect(result.bytes.toString('utf8')).toBe('hello');
    expect(swarmBodies[0]).toMatchObject({ prompt: 'masterpiece, 1girl, red skin, velvet dress', width: 832, height: 1216 });
  });

  it('falls back to sending a direct prompt to SwarmUI when no chat model is selected', async () => {
    const swarmBodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/API/GetNewSession')) return json({ session_id: 's1' });
      if (url.endsWith('/API/ListLoadedModels')) return json({ models: [{ name: 'flux.safetensors' }] });
      if (url.endsWith('/API/ListModels')) return json({ files: [{ name: 'flux.safetensors', architecture: 'flux' }] });
      if (url.endsWith('/API/GenerateText2Image')) {
        swarmBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return json({ images: ['data:image/png;base64,b2s='] });
      }
      throw new Error(`Unexpected URL ${url}`);
    }) as typeof fetch;

    const result = await generateCharacterImage(
      { settings: settingsOf({ model: '' }), context: contextOf(null), fetchImpl },
      { prompt: 'oil painting of a bearded clockmaker', shape: 'square' },
    );
    expect(result.prompt).toBe('oil painting of a bearded clockmaker');
    expect(swarmBodies[0]).toMatchObject({ width: 1024, height: 1024 });
  });
});
