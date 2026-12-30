import { describe, expect, it } from 'vitest';
import { AddonHost } from '../../main/addons/host';
import { ContextInfo } from '../../main/core/context';
import { SettingsService } from '../../main/core/settings';
import { memoryStore } from '../../test/fixture';
import { translate } from '.';
import { cleanConfig, serverRequest, translateAround } from './logic';

async function setup(config: Record<string, unknown> = {}) {
  const store = memoryStore();
  const settings = new SettingsService(store);
  settings.save({ addonsEnabled: { translate: true }, addonSettings: { translate: { language: 'de', translator: 'server', url: 'http://translate.local:5000/', input: true, ...config } } });
  const asked: { q: string; target: string }[] = [];
  let status = 200;
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    asked.push({ q: body.q, target: body.target });
    return new Response(JSON.stringify({ translatedText: `${body.target}:${body.q}` }), { status });
  }) as unknown as typeof fetch;
  const host = new AddonHost({ store, settings, context: new ContextInfo(settings, fetchImpl), emit: () => undefined, fetchImpl, log: () => undefined }, [translate]);
  host.start();
  const character = store.createCharacter({ name: 'Aria', roleInstruction: 'A guide.', initialMessages: [] } as never);
  const thread = store.createThread(character.id);
  const say = (characterId: number, message: string) => store.insertMessage(thread.id, { characterId, message });
  const read = (id: number) => store.getMessage(id) as NonNullable<ReturnType<typeof store.getMessage>>;
  const shown = (id: number) => host.displayText(read(id));
  const before = (messageId: number) => host.beforeGenerate({ threadId: thread.id, messageId });
  const after = async (messageId: number) => {
    await host.afterGenerate({ threadId: thread.id, messageId, contextTokens: 8000, responseTokens: 500 });
    await host.jobs.idle();
  };
  return { store, host, thread, character, say, read, shown, before, after, asked, fail: (code: number) => (status = code) };
}

describe('translation addon', () => {
  it('shows a reply translated and keeps the original, once per text', async () => {
    const { say, character, after, shown, read, asked, host } = await setup();
    const reply = say(character.id, 'Hello <image>a lamp</image> there');
    await after(reply.id);
    await after(reply.id);
    expect(shown(reply.id)).toBe('de:Hello <image>a lamp</image> de:there');
    expect(read(reply.id).message).toBe('Hello <image>a lamp</image> there');
    expect(asked).toHaveLength(2);
    await host.call('translate', 'original', { id: reply.id, on: true });
    expect(shown(reply.id)).toBeNull();
  });

  it('stores your message translated, once, and shows what you typed', async () => {
    const { say, character, before, shown, read, asked } = await setup();
    const typed = say(-1, 'Hallo');
    const target = say(character.id, '');
    await before(target.id);
    await before(target.id);
    expect(read(typed.id).message).toBe('en:Hallo');
    expect(shown(typed.id)).toBe('Hallo');
    expect(asked).toEqual([{ q: 'Hallo', target: 'en' }]);
  });

  it('writes no reply when your message cannot be translated', async () => {
    const { say, character, before, read, fail } = await setup();
    fail(500);
    const typed = say(-1, 'Hallo');
    await expect(before(say(character.id, '').id)).rejects.toThrow(/answered 500/);
    expect(read(typed.id).message).toBe('Hallo');
  });

  it('leaves messages alone without a language, and drops rows with their message', async () => {
    const off = await setup({ language: '' });
    const reply = off.say(off.character.id, 'Hello');
    await off.after(reply.id);
    expect(off.asked).toEqual([]);
    const on = await setup();
    const other = on.say(on.character.id, 'Hello');
    await on.after(other.id);
    on.store.deleteMessage(other.id);
    expect(on.store.db.prepare('SELECT COUNT(*) AS rows FROM a_translate_texts').get()).toEqual({ rows: 0 });
  });

  it('cleans settings and builds the server request', async () => {
    expect(cleanConfig({ language: 'xx', modelLanguage: 'xx' })).toMatchObject({ language: '', modelLanguage: 'en', translator: 'model' });
    expect(serverRequest(cleanConfig({ url: 'http://h:1//', apiKey: 'k' }), 'hi', 'fr')).toEqual({ url: 'http://h:1/translate', body: '{"q":"hi","source":"auto","target":"fr","format":"text","api_key":"k"}' });
    expect(() => serverRequest(cleanConfig({ url: 'file:///etc' }), 'hi', 'fr')).toThrow();
    expect(await translateAround('  a  \n', async () => 'b')).toBe('  b  \n');
  });
});
