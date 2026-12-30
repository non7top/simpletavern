import { describe, expect, it } from 'vitest';
import { AddonHost } from '../../main/addons/host';
import { ContextInfo } from '../../main/core/context';
import { SettingsService } from '../../main/core/settings';
import { startNewVariant, switchVariant } from '../../main/core/swipes';
import { memoryStore } from '../../test/fixture';
import { expressions, type Shown } from '.';
import { keywordPick, readAnswer } from './logic';

const picture = (name: string) => `data:image/png;base64,${name}`;

async function setup(emotions = ['neutral', 'happy', 'sad']) {
  const store = memoryStore();
  const settings = new SettingsService(store);
  settings.save({ model: 'm', contextTokens: 8000 });
  let answer = 'happy';
  let calls = 0;
  const fetchImpl = (async () => {
    calls++;
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: answer } }] })}\n\ndata: [DONE]\n\n`);
  }) as unknown as typeof fetch;
  const host = new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: () => undefined, fetchImpl, log: () => undefined }, [expressions]);
  host.start();
  const character = store.createCharacter({ name: 'Aria', initialMessages: [] } as never);
  const threadId = store.createThread(character.id).id;
  for (const emotion of emotions) await host.call('expressions', 'set', { characterId: character.id, emotion, image: picture(emotion) });
  const say = (characterId: number, message: string) => store.insertMessage(threadId, { characterId, message });
  const current = async () => {
    const shown = (await host.call('expressions', 'current', { threadId })) as Shown | null;
    await host.jobs.idle();
    return shown?.emotion ?? null;
  };
  const after = async (messageId: number) => {
    await host.afterGenerate({ threadId, messageId, contextTokens: 8000, responseTokens: 500 });
    await host.jobs.idle();
  };
  const rows = (table: string) => (store.db.prepare(`SELECT COUNT(*) AS rows FROM ${table}`).get() as { rows: number }).rows;
  return { store, host, character, threadId, say, current, after, rows, calls: () => calls, answer: (value: string) => (answer = value) };
}

describe('expressions addon', () => {
  it('asks the model about each new reply and keeps the pick of each swipe', async () => {
    const { store, character, say, current, after, calls, answer } = await setup();
    expect(await current()).toBeNull();
    const reply = say(character.id, 'What a day.');
    await after(reply.id);
    expect(await current()).toBe('happy');
    const swiped = store.getMessage(reply.id) as NonNullable<ReturnType<typeof store.getMessage>>;
    startNewVariant(swiped);
    swiped.message = 'Oh no.';
    store.saveMessage(swiped);
    answer('<think>hmm</think> Sad.');
    await after(reply.id);
    say(-1, 'Cheer up');
    expect(await current()).toBe('sad');
    switchVariant(swiped, -1);
    store.saveMessage(swiped);
    expect(await current()).toBe('happy');
    expect(calls()).toBe(2);
  });

  it('keeps the last face until a reply is judged, and asks about it once', async () => {
    const { character, say, current, after, calls, answer } = await setup();
    await after(say(character.id, 'One').id);
    answer('sad');
    say(character.id, 'Two');
    expect(await current()).toBe('happy');
    expect(await current()).toBe('sad');
    expect(calls()).toBe(2);
  });

  it('matches words without a model, and can be hidden', async () => {
    const { host, character, say, current, after, calls } = await setup();
    await host.call('expressions', 'configure', { method: 'keywords' });
    const reply = say(character.id, 'She smiles at you.');
    await after(reply.id);
    expect(await current()).toBe('happy');
    say(character.id, 'She shrugs.');
    expect(await current()).toBe('neutral');
    await host.call('expressions', 'configure', { show: false });
    expect(await current()).toBeNull();
    expect(calls()).toBe(0);
  });

  it('shows nothing and calls nothing for a character without pictures', async () => {
    const { character, say, current, after, calls } = await setup([]);
    await after(say(character.id, 'She smiles.').id);
    expect(await current()).toBeNull();
    expect(calls()).toBe(0);
  });

  it('refuses what is not a picture, and forgets deleted messages and characters', async () => {
    const { store, host, character, say, after, rows } = await setup();
    await expect(host.call('expressions', 'set', { characterId: character.id, emotion: 'happy', image: 'https://x/a.png' })).rejects.toThrow('image');
    await expect(host.call('expressions', 'set', { characterId: character.id, emotion: '<b>', image: picture('a') })).rejects.toThrow('emotion');
    const reply = say(character.id, 'Hi');
    await after(reply.id);
    expect(rows('a_expressions_picks')).toBe(1);
    store.deleteMessage(reply.id);
    expect(rows('a_expressions_picks')).toBe(0);
    await after(say(character.id, 'Hi again').id);
    store.deleteCharacter(character.id);
    expect([rows('a_expressions_images'), rows('a_expressions_picks')]).toEqual([0, 0]);
  });

  it('leaves the answer alone when the reply changed meanwhile', async () => {
    const { store, host, character, say, rows, threadId } = await setup();
    const reply = say(character.id, 'Hi');
    const done = host.afterGenerate({ threadId, messageId: reply.id, contextTokens: 8000, responseTokens: 500 });
    store.saveMessage({ ...reply, message: 'Changed' });
    await done;
    await host.jobs.idle();
    expect(rows('a_expressions_picks')).toBe(0);
  });

  it('reads replies and answers', () => {
    const all = ['neutral', 'happy', 'sad', 'sleepy'];
    expect(keywordPick('She cried, then smiled.', all)).toBe('happy');
    expect(keywordPick('Crying, she sobs and smiles.', all)).toBe('sad');
    expect(keywordPick('So sleepy today.', all)).toBe('sleepy');
    expect(keywordPick('Unsmiled.', all)).toBe('neutral');
    expect(readAnswer('I would say: Sad, not happy', all)).toBe('sad');
    expect(readAnswer('confused', all)).toBe('neutral');
  });
});
