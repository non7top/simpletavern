import { describe, expect, it } from 'vitest';
import { memoryStore, streamReply } from '../../test/fixture';
import { ContextInfo } from '../core/context';
import { SettingsService } from '../core/settings';
import type { AddonContext, AddonModule } from './api';
import { AddonHost } from './host';

function setup(modules: AddonModule[]) {
  const store = memoryStore();
  const settings = new SettingsService(store);
  const events: [string, unknown][] = [];
  const host = new AddonHost({ store, settings, context: new ContextInfo(settings), emit: (c, p) => events.push([c, p]), log: () => undefined }, modules);
  host.start();
  return { store, settings, host, events };
}

const mod = (id: string, extra: Partial<AddonModule['manifest']> = {}, register: AddonModule['register'] = () => undefined): AddonModule => ({
  manifest: { id, name: id, description: '', version: '1', apiVersion: 1, defaultEnabled: true, ...extra },
  register,
});

describe('addon llm calls', () => {
  it('ask for no thinking when Settings say so', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return streamReply('ok');
    }) as unknown as typeof fetch;
    const store = memoryStore();
    const settings = new SettingsService(store);
    settings.save({ model: 'm' });
    let call: () => Promise<string> = async () => '';
    const module = mod('llm-user', {}, (context) => {
      call = () => context.llm.chat('background', [{ role: 'user', content: 'x' }]);
      return undefined;
    });
    new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: () => undefined, fetchImpl, log: () => undefined }, [module]).start();
    await call();
    settings.save({ thinking: 'off' });
    await call();
    expect('reasoning_effort' in bodies[0]).toBe(false);
    expect(bodies[1].reasoning_effort).toBe('none');
  });

  it('report the thinking and the text so far while the reply streams in, and send them to the window', async () => {
    const line = (delta: object) => new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    const fetchImpl = (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(line({ reasoning_content: 'Let me ' }));
            controller.enqueue(line({ reasoning_content: 'think.' }));
            controller.enqueue(line({ content: 'Answer' }));
            controller.enqueue(line({ content: ' done.' }));
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        }),
      )) as unknown as typeof fetch;
    const store = memoryStore();
    const settings = new SettingsService(store);
    settings.save({ model: 'm' });
    const events: { channel: string; payload: unknown }[] = [];
    const seen: { reasoning: string; text: string }[] = [];
    let call: () => Promise<string> = async () => '';
    const module = mod('progress-user', {}, (context) => {
      call = () => context.llm.chat('background', [{ role: 'user', content: 'x' }], { onProgress: (progress) => seen.push({ ...progress }) });
      context.notify.progress('window-1', { reasoning: 'r', text: 't' });
      return undefined;
    });
    new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: (channel, payload) => events.push({ channel, payload }), fetchImpl, log: () => undefined }, [module]).start();
    expect(await call()).toBe('Answer done.');
    expect(seen.at(-1)).toEqual({ reasoning: 'Let me think.', text: 'Answer done.' });
    expect(seen[0]).toEqual({ reasoning: 'Let me ', text: '' });
    expect(events).toContainEqual({ channel: 'addon-progress', payload: { addonId: 'progress-user', key: 'window-1', reasoning: 'r', text: 't' } });
  });
});

describe('addon host', () => {
  it('registers addons after the ones they require', () => {
    const order: string[] = [];
    const { host } = setup([
      mod('b', { requires: ['a'] }, () => void order.push('b')),
      mod('a', {}, () => void order.push('a')),
    ]);
    expect(order).toEqual(['a', 'b']);
    expect(host.list().every((info) => info.available)).toBe(true);
  });

  it('leaves addons unavailable when a requirement is missing or disabled', () => {
    const { host } = setup([mod('b', { requires: ['a'] }), mod('a', { defaultEnabled: false })]);
    expect(host.list().map((info) => [info.id, info.enabled, info.available])).toEqual([
      ['b', true, false],
      ['a', false, false],
    ]);
    host.setEnabled('a', true);
    expect(host.list().every((info) => info.available)).toBe(true);
  });

  it('refuses to disable required addons', () => {
    const { host } = setup([mod('core', { canDisable: false })]);
    expect(() => host.setEnabled('core', false)).toThrow(/cannot be disabled/);
  });

  it('isolates a failing hook and keeps the others running', async () => {
    const { host } = setup([
      mod('bad', {}, () => ({
        promptSections: () => {
          throw new Error('boom');
        },
      })),
      mod('good', {}, () => ({ promptSections: () => [{ id: 'g', text: 'hi', position: 'system', priority: 1 }] })),
    ]);
    const sections = await host.sections({} as never);
    expect(sections.map((section) => section.id)).toEqual(['g']);
    expect(host.errors()[0]).toMatchObject({ addonId: 'bad', hook: 'promptSections', message: 'boom' });
  });

  it('uses the first enabled contextFit and chains transformHistory', async () => {
    const { host } = setup([
      mod('t1', {}, () => ({ transformHistory: (_c, h) => h.slice(1) })),
      mod('t2', {}, () => ({ transformHistory: (_c, h) => h.slice(1) })),
      mod('fit1', {}, () => ({ contextFit: (_c, h) => h.slice(-1) })),
      mod('fit2', {}, () => ({ contextFit: () => [] })),
    ]);
    const history = [1, 2, 3, 4].map((id) => ({ id, order: id, role: 'user' as const, content: '', characterId: -1, name: '', tokens: 1 }));
    expect((await host.transformHistory({} as never, history)).map((m) => m.id)).toEqual([3, 4]);
    expect((await host.fit({} as never, history, 10)).map((m) => m.id)).toEqual([4]);
  });

  it('routes addon ipc calls, namespaces migrations and services', async () => {
    const { host, store } = setup([
      mod('a', {}, (ctx) => {
        ctx.ipc.handle('ping', (args) => ({ pong: args }));
        ctx.migrate(['CREATE TABLE a_a_things (id INTEGER)', 'ALTER TABLE a_a_things ADD COLUMN name TEXT']);
        ctx.services.provide('thing', { answer: 42 });
      }),
      mod('b', { requires: ['a'] }, (ctx) => {
        ctx.ipc.handle('ask', () => ctx.services.use<{ answer: number }>('thing')?.answer);
      }),
    ]);
    expect(await host.call('a', 'ping', 1)).toEqual({ pong: 1 });
    expect(await host.call('b', 'ask', null)).toBe(42);
    expect(store.db.prepare('SELECT schema_version FROM addon_state WHERE id = ?').get('a')).toEqual({ schema_version: 2 });
    host.start();
    expect(store.db.prepare('SELECT COUNT(*) AS n FROM a_a_things').get()).toEqual({ n: 0 });
    await expect(host.call('a', 'missing', null)).rejects.toThrow(/no handler/);
  });

  it('runs jobs one at a time and ignores duplicates', async () => {
    const order: string[] = [];
    const { host } = setup([mod('a')]);
    const slow = (name: string) => async () => {
      order.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push(`end ${name}`);
    };
    host.jobs.enqueue({ key: 'a:1', label: 'one', run: slow('1') });
    expect(host.jobs.enqueue({ key: 'a:1', label: 'dup', run: slow('dup') })).toBe(false);
    host.jobs.enqueue({ key: 'a:2', label: 'two', run: slow('2') });
    await host.jobs.idle();
    expect(order).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
  });
});

describe('addons reaching each other', () => {
  it('call another addon, and fail when it is off', async () => {
    let caller: AddonContext | undefined;
    const { host, settings } = setup([
      mod('a', {}, (context) => {
        context.ipc.handle('double', (args) => (args as number) * 2);
        return undefined;
      }),
      mod('b', {}, (context) => {
        caller = context;
        return undefined;
      }),
    ]);
    expect(caller?.addons.available('a')).toBe(true);
    expect(await caller?.addons.call('a', 'double', 4)).toBe(8);
    settings.save({ addonsEnabled: { a: false } });
    host.start();
    expect(caller?.addons.available('a')).toBe(false);
    await expect(caller?.addons.call('a', 'double', 4)).rejects.toThrow('no handler');
  });

  it('deliver events to listening addons and the window, with the sender as prefix', async () => {
    const seen: unknown[] = [];
    let sender: AddonContext | undefined;
    const { host, events } = setup([
      mod('speaker', {}, (context) => {
        sender = context;
        return undefined;
      }),
      mod('listener', {}, (context) => {
        context.events.on('speaker:said', (payload) => void seen.push(payload));
        context.events.on('core:reply', (payload) => void seen.push(['reply', payload]));
        return undefined;
      }),
    ]);
    sender?.events.emit('said', { text: 'hi' });
    await host.afterGenerate({ threadId: 1, messageId: 2, contextTokens: 3, responseTokens: 4 });
    expect(seen).toEqual([{ text: 'hi' }, ['reply', { threadId: 1, messageId: 2, contextTokens: 3, responseTokens: 4 }]]);
    expect(events).toContainEqual(['addon-event', { name: 'speaker:said', payload: { text: 'hi' } }]);
  });

  it('log a failing listener and still reach the others', () => {
    const seen: string[] = [];
    let sender: AddonContext | undefined;
    const { host } = setup([
      mod('first', {}, (context) => {
        sender = context;
        context.events.on('first:go', () => {
          throw new Error('broken');
        });
        return undefined;
      }),
      mod('second', {}, (context) => {
        context.events.on('first:go', () => void seen.push('second'));
        return undefined;
      }),
    ]);
    sender?.events.emit('go');
    expect(seen).toEqual(['second']);
    expect(host.errors()).toMatchObject([{ addonId: 'first', message: 'broken' }]);
  });
});
