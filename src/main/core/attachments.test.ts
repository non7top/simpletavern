import { describe, expect, it } from 'vitest';
import { attachmentsOf, newAttachments, withAttachments } from '../../shared/attachments';
import { makeDumpJson, memoryStore } from '../../test/fixture';
import { fitSize } from '../../renderer/attachImage';
import type { AddonHost } from '../addons/host';
import { ChatService } from './chat';
import { ContextInfo } from './context';
import { importDump, parseDumpBuffer } from './dump';
import { WriteFailures } from './failures';
import { foldSystem, resetFoldCache } from './llm';
import { DEFAULT_SETTINGS, SettingsService } from './settings';

const PICTURE = 'data:image/jpeg;base64,/9j/4AAQ';

interface Body {
  model: string;
  messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[];
}

const sse = (text: string) => new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`);

function setup(respond: (body: Body) => Response = (body) => sse(body.model === 'eyes' ? 'A red candle.' : 'Nice.')) {
  resetFoldCache();
  const store = memoryStore();
  importDump(store, parseDumpBuffer(Buffer.from(makeDumpJson())), 'replace');
  const settings = new SettingsService(store);
  settings.save({ model: 'test-model', backgroundModel: 'eyes', contextTokens: 8192, userName: 'Sam' });
  const requests: Body[] = [];
  const fetchImpl = (async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return respond(body);
  }) as unknown as typeof fetch;
  const host = {
    sections: async () => [],
    beforeGenerate: async () => undefined,
    commands: () => [],
    transformHistory: async (_context: unknown, history: unknown) => history,
    fit: async (_context: unknown, history: unknown) => history,
    afterGenerate: async () => undefined,
  } as unknown as AddonHost;
  const chat = new ChatService({ store, host, settings, context: new ContextInfo(settings, fetchImpl), failures: new WriteFailures(), emit: () => undefined, fetchImpl });
  const send = (text: string, images = [PICTURE]) => chat.send(1, text, false, newAttachments(images));
  const userMessage = () => store.listMessages(1).findLast((message) => message.characterId === -1);
  return { store, chat, settings, requests, send, userMessage };
}

const parts = (body: Body) => body.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []));

describe('image attachments', () => {
  it('sends an attached image to the chat model as an image part, also on later turns', async () => {
    const { send, chat, requests, userMessage } = setup();
    await send('Look at this');
    expect(attachmentsOf(userMessage()?.customData)).toEqual([{ dataUrl: PICTURE }]);
    expect(parts(requests[0])).toEqual([{ type: 'text', text: 'Look at this' }, { type: 'image_url', image_url: { url: PICTURE } }]);
    await chat.send(1, 'And now?');
    expect(parts(requests[1]).some((part) => part.image_url?.url === PICTURE)).toBe(true);
  });

  it('stores a message that is only an image', async () => {
    const { send, requests, userMessage } = setup();
    await send('');
    expect(userMessage()?.message).toBe('');
    expect(parts(requests[0])).toEqual([{ type: 'image_url', image_url: { url: PICTURE } }]);
  });

  it('captions once with the background model and sends the text instead', async () => {
    const { send, chat, settings, requests } = setup();
    settings.save({ imageAttachMode: 'caption' });
    await send('Look');
    await chat.send(1, 'Well?');
    expect(requests.map((request) => request.model)).toEqual(['eyes', 'test-model', 'test-model']);
    expect(parts(requests[0]).at(-1)?.image_url?.url).toBe(PICTURE);
    expect(parts(requests[1])).toEqual([]);
    expect(JSON.stringify(requests[2].messages)).toContain('Look\\n[Attached image: A red candle.]');
  });

  it('leaves out a hidden image', async () => {
    const { send, chat, store, requests, userMessage } = setup();
    await send('Look');
    const message = userMessage();
    if (!message) throw new Error('no message');
    message.customData = withAttachments(message.customData, [{ dataUrl: PICTURE, hidden: true }]);
    store.saveMessage(message);
    await chat.send(1, 'Again');
    expect(parts(requests[1])).toEqual([]);
  });

  it('puts the images on the single message of a transcript prompt and marks their place', async () => {
    const { send, chat, requests } = setup();
    await send('Look');
    await chat.send(1, '/nar rain');
    const last = requests.at(-1) as Body;
    expect(parts(last)[0].text).toContain('Look [image 1]');
    expect(parts(last)[1].image_url?.url).toBe(PICTURE);
  });

  it('keeps the message and drops the reply when captioning fails', async () => {
    const { send, settings, store, userMessage } = setup(() => new Response('no vision', { status: 500 }));
    settings.save({ imageAttachMode: 'caption' });
    await expect(send('Look')).rejects.toThrow(/Captioning an image with eyes failed/);
    expect(store.listMessages(1).at(-1)?.id).toBe(userMessage()?.id);
  });

  it('fails in text-completion mode instead of dropping the image', async () => {
    const { send, settings, requests } = setup();
    settings.save({ mode: 'text' });
    await expect(send('Look')).rejects.toThrow(/cannot send images/);
    expect(requests).toEqual([]);
  });

  it('refuses images with a command', async () => {
    const { send } = setup();
    await expect(send('/nar rain')).rejects.toThrow(/plain message/);
  });

  it('takes only image data URLs', () => {
    expect(() => newAttachments(['https://example.com/a.png'])).toThrow();
    expect(() => newAttachments(['data:text/html;base64,AAAA'])).toThrow();
    expect(() => newAttachments(Array(5).fill(PICTURE))).toThrow();
    expect(DEFAULT_SETTINGS.imageAttachMode).toBe('send');
  });

  it('keeps the images when system text is folded into the first user message', () => {
    expect(foldSystem([{ role: 'system', content: 'rules' }, { role: 'user', content: 'look', images: [PICTURE] }, { role: 'system', content: 'note' }])).toEqual([{ role: 'user', content: 'rules\n\nlook\n\nnote', images: [PICTURE] }]);
  });

  it('scales only images larger than the limit', () => {
    expect(fitSize(3000, 1500, 1500)).toEqual({ width: 1500, height: 750 });
    expect(fitSize(100, 80, 1500)).toEqual({ width: 100, height: 80 });
  });
});
