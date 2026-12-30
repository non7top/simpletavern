import { describe, expect, it } from 'vitest';
import { AddonHost } from '../../main/addons/host';
import { ContextInfo } from '../../main/core/context';
import { assemblePrompt } from '../../main/core/prompt';
import { SettingsService } from '../../main/core/settings';
import { activeIndex, startNewVariant } from '../../main/core/swipes';
import { memoryStore } from '../../test/fixture';
import { objective, type Objective } from '.';
import { parseTasks, saysYes } from './logic';

async function setup() {
  const store = memoryStore();
  const settings = new SettingsService(store);
  settings.save({ addonsEnabled: { objective: true }, model: 'm', contextTokens: 8000 });
  const asked: string[] = [];
  let answer = 'NO';
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
    asked.push(body.messages.at(-1)?.content ?? '');
    const content = body.messages[0].content.startsWith('Split') ? '1. Meet the guard\n2. Get the key' : answer;
    return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`);
  }) as unknown as typeof fetch;
  const host = new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: () => undefined, fetchImpl, log: () => undefined }, [objective]);
  host.start();
  const character = store.createCharacter({ name: 'Aria', roleInstruction: 'A thief.', initialMessages: [] } as never);
  const thread = store.createThread(character.id);
  const say = (characterId: number, message: string) => store.insertMessage(thread.id, { characterId, message });
  const threadId = thread.id;
  const get = async () => (await host.call('objective', 'get', { threadId })) as Objective;
  const done = async () => (await get()).tasks.map((task) => task.done);
  const after = async (messageId: number) => {
    await host.afterGenerate({ threadId, messageId, contextTokens: 8000, responseTokens: 500 });
    await host.jobs.idle();
  };
  const prompt = async (before: number) => {
    const result = await assemblePrompt(host, {
      character,
      thread,
      characters: new Map([[character.id, character]]),
      messages: store.listMessages(threadId).filter((message) => message.order < before),
      settings: settings.get(),
      contextTokens: 8000,
      responseTokens: 500,
      kind: 'ai',
      instruction: '',
    });
    return result.messages.map((message) => message.content).join('\n');
  };
  await host.call('objective', 'save', { threadId, goal: 'Escape the castle' });
  await host.call('objective', 'plan', { threadId });
  return { store, host, threadId, character, say, get, done, after, prompt, asked, answer: (value: string) => (answer = value) };
}

describe('objective addon', () => {
  it('splits the goal and moves to the next task once a reply completes one', async () => {
    const { say, character, after, prompt, done, asked, answer } = await setup();
    say(-1, 'Hello');
    expect(await prompt(99)).toContain('Current objective: Meet the guard');
    const reply = say(character.id, 'The guard nods.');
    await after(reply.id);
    expect(await done()).toEqual([false, false]);
    expect(asked.at(-1)).toContain('Aria: The guard nods.');
    answer('Yes.');
    reply.message += ' We talk.';
    await after(say(character.id, 'We have met.').id);
    expect(await done()).toEqual([true, false]);
    expect(await prompt(99)).toContain('Current objective: Get the key');
  });

  it('reopens a task when the reply that completed it is retried or deleted', async () => {
    const { store, say, character, after, prompt, done, answer } = await setup();
    answer('YES');
    const reply = say(character.id, 'We have met.');
    await after(reply.id);
    expect(await done()).toEqual([true, false]);
    // A retry is written without the old version in its history.
    expect(await prompt(reply.order)).toContain('Current objective: Meet the guard');
    const swiped = store.getMessage(reply.id) as NonNullable<ReturnType<typeof store.getMessage>>;
    startNewVariant(swiped);
    swiped.message = 'Nothing happens.';
    store.saveMessage(swiped);
    expect(activeIndex(swiped)).toBe(1);
    expect(await done()).toEqual([false, false]);
    store.deleteMessage(reply.id);
    expect(await done()).toEqual([false, false]);
  });

  it('edits, ticks, reorders and turns off, and forgets a deleted chat', async () => {
    const { host, threadId, store, get, prompt } = await setup();
    const change = (value: unknown) => host.call('objective', 'task', { threadId, change: value });
    await change({ action: 'add', text: 'Run' });
    await change({ action: 'move', id: 3, by: -1 });
    await change({ action: 'edit', id: 1, text: 'Fool the guard' });
    await change({ action: 'tick', id: 1, done: true });
    await change({ action: 'remove', id: 2 });
    expect((await get()).tasks).toEqual([
      { id: 1, text: 'Fool the guard', done: true },
      { id: 3, text: 'Run', done: false },
    ]);
    await host.call('objective', 'save', { threadId, enabled: false });
    expect(await prompt(99)).not.toContain('Current objective');
    store.deleteThread(threadId);
    expect(store.db.prepare('SELECT COUNT(*) AS rows FROM a_objective_chats').get()).toEqual({ rows: 0 });
  });

  it('reads lists and answers from the model', () => {
    expect(parseTasks('Here you go:\n1) **One**\n- Two\n3. Three', 2)).toEqual(['One', 'Two']);
    expect(parseTasks('One\nTwo', 5)).toEqual(['One', 'Two']);
    expect([saysYes(' **Yes**, done'), saysYes('No, not yet'), saysYes('Yesterday')]).toEqual([true, false, false]);
  });
});
