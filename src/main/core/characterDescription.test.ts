import { describe, expect, it } from 'vitest';
import type { Settings } from '../../shared/types';
import { addCharToHeadings, buildDescriptionMessages, generateCharacterDescription } from './characterDescription';
import { DEFAULT_SETTINGS } from './settings';

const settingsOf = (patch: Partial<Settings> = {}) => ({
  get: () => ({ ...DEFAULT_SETTINGS, model: 'test-model', ...patch }),
});

const contextOf = (loadedModel: string | null = 'loaded-model') => ({
  config: () => ({ baseUrl: 'http://localhost:1234/v1', apiKey: '' }),
  loadedModel: async () => loadedModel,
});

const jsonReply = (content: string) =>
  new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });

describe('buildDescriptionMessages', () => {
  it('rejects empty inputs', () => {
    expect(() => buildDescriptionMessages({ prompt: '  ', name: '', currentRole: ' ' })).toThrow(/Enter a description idea/);
  });

  it('includes name and idea when creating a new description', () => {
    const [system, user] = buildDescriptionMessages({ prompt: 'grumpy clockmaker', name: 'Mara' });
    expect(system.content).toContain('# Visual Description:');
    expect(system.content).toContain('# Personality Description:');
    expect(system.content).toContain('# Roleplay Behavior Examples:');
    expect(system.content).toContain('5 separate, diverse roleplay moments');
    expect(user.content).toContain('Character name: Mara');
    expect(user.content).toContain('Character idea:\ngrumpy clockmaker');
  });

  it('asks to update an existing description when one is present', () => {
    const [, user] = buildDescriptionMessages({ prompt: 'make her a pirate', currentRole: 'A baker.' });
    expect(user.content).toContain('Current description:\nA baker.');
    expect(user.content).toContain('Update or rewrite the description based on this request:\nmake her a pirate');
  });

  it('supports expanding an existing draft or generating from a name alone', () => {
    expect(buildDescriptionMessages({ prompt: '', currentRole: 'Short draft.' })[1].content).toContain('Expand and polish');
    expect(buildDescriptionMessages({ prompt: '', name: 'Sherlock' })[1].content).toContain('Character name: Sherlock');
  });

  it('uses a customized instruction and allows generating from it without an extra prompt', () => {
    const [system, user] = buildDescriptionMessages({ prompt: '', instruction: 'Write a terse detective bio.' });
    expect(system.content).toBe('Write a terse detective bio.');
    expect(user.content).toContain('Write a roleplay character description');
  });
});

describe('addCharToHeadings', () => {
  it('adds the character placeholder to the three template headings', () => {
    const text = '# Visual Description:\nTall.\n\n# Personality Description:\nCalm.\n\n# Roleplay Behavior Examples:\n1. *waves*';
    expect(addCharToHeadings(text)).toBe(
      '# {{char}} Visual Description:\nTall.\n\n# {{char}} Personality:\nCalm.\n\n# {{char}} Roleplay Behavior Examples:\n1. *waves*',
    );
  });

  it('keeps the short Personality heading and shortens a placeholder one', () => {
    expect(addCharToHeadings('# Personality:\nCalm.')).toBe('# {{char}} Personality:\nCalm.');
    expect(addCharToHeadings('# {{char}} Personality Description:\nCalm.')).toBe('# {{char}} Personality:\nCalm.');
  });

  it('leaves headings that already have it, other headings and body text alone', () => {
    const text = '# {{char}} Visual Description:\nTall.\n\n# Favorite Food:\nPie.\nShe said "# Visual Description:" once.';
    expect(addCharToHeadings(text)).toBe(text);
  });
});

describe('generateCharacterDescription', () => {
  it('stores the generated headings with the character placeholder', async () => {
    const fetchImpl = (async () => jsonReply('# Visual Description:\nTall.\n\n# Personality Description:\nCalm.')) as typeof fetch;
    const text = await generateCharacterDescription({ settings: settingsOf({ thinking: 'off' }), context: contextOf(), fetchImpl }, { prompt: 'archivist' });
    expect(text).toBe('# {{char}} Visual Description:\nTall.\n\n# {{char}} Personality:\nCalm.');
  });

  it('falls back to the loaded model and errors when none is available', async () => {
    const seenModels: string[] = [];
    const fetchImpl = (async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      seenModels.push(body.model);
      return jsonReply('{{char}} is a sharp-tongued watchmaker.');
    }) as typeof fetch;

    const text = await generateCharacterDescription(
      { settings: settingsOf({ model: '' }), context: contextOf('server-model'), fetchImpl },
      { prompt: 'watchmaker' },
    );
    expect(text).toBe('{{char}} is a sharp-tongued watchmaker.');
    expect(seenModels).toEqual(['server-model']);

    await expect(
      generateCharacterDescription({ settings: settingsOf({ model: '' }), context: contextOf(null), fetchImpl }, { prompt: 'watchmaker' }),
    ).rejects.toThrow(/No model selected/);
  });

  it('strips think blocks and retries without thinking when a reasoning reply is empty', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      return jsonReply(body.reasoning_effort === 'none' ? '<think>brief</think>A quiet archivist.' : '<think>cut off before answering');
    }) as typeof fetch;

    const text = await generateCharacterDescription({ settings: settingsOf(), context: contextOf(), fetchImpl }, { prompt: 'archivist' });
    expect(text).toBe('A quiet archivist.');
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).not.toHaveProperty('reasoning_effort');
    expect(bodies[1].reasoning_effort).toBe('none');
  });

  it('retries without thinking when thinking used up the token budget', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      bodies.push(body);
      const cut = body.reasoning_effort !== 'none';
      return new Response(JSON.stringify({ choices: [{ message: { content: cut ? 'A half-written desc' : 'A full description.' }, finish_reason: cut ? 'length' : 'stop' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const text = await generateCharacterDescription({ settings: settingsOf(), context: contextOf(), fetchImpl }, { prompt: 'archivist' });
    expect(text).toBe('A full description.');
    expect(bodies).toHaveLength(2);
    expect(bodies[0].max_tokens).toBeGreaterThanOrEqual(4000);
  });

  it('sends the requested token limit, clamped to a sane range', async () => {
    const limits: unknown[] = [];
    const fetchImpl = (async (_url, init) => {
      limits.push((JSON.parse(String(init?.body)) as Record<string, unknown>).max_tokens);
      return jsonReply('A quiet archivist.');
    }) as typeof fetch;
    const deps = { settings: settingsOf({ thinking: 'off' }), context: contextOf(), fetchImpl };

    await generateCharacterDescription(deps, { prompt: 'archivist', maxTokens: 6000 });
    await generateCharacterDescription(deps, { prompt: 'archivist', maxTokens: 5 });
    await generateCharacterDescription(deps, { prompt: 'archivist', maxTokens: Number.NaN });
    expect(limits).toEqual([6000, 256, 4000]);
  });

  it('errors instead of returning a reply that is still cut off', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: 'A half-written desc' }, finish_reason: 'length' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await expect(
      generateCharacterDescription({ settings: settingsOf({ thinking: 'off' }), context: contextOf(), fetchImpl }, { prompt: 'archivist' }),
    ).rejects.toThrow(/token limit/);
  });

  it('respects thinking off on the first call and errors when still empty', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return jsonReply('   ');
    }) as typeof fetch;

    await expect(
      generateCharacterDescription({ settings: settingsOf({ thinking: 'off' }), context: contextOf(), fetchImpl }, { prompt: 'archivist' }),
    ).rejects.toThrow(/empty description/);
    expect(bodies).toHaveLength(1);
    expect(bodies[0].reasoning_effort).toBe('none');
  });
});
