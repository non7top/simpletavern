import { describe, expect, it } from 'vitest';
import { CaptureRecorder } from './perchanceCapture';

function setup() {
  const written: Record<string, unknown>[] = [];
  const sent: { method: string; sessionId?: string }[] = [];
  const counts: number[] = [];
  const recorder = new CaptureRecorder(
    {
      send: async (method, _params, sessionId) => {
        sent.push({ method, sessionId });
        return method === 'Network.streamResourceContent' ? { bufferedData: Buffer.from('the buffered ').toString('base64') } : {};
      },
      write: (entry) => written.push(entry),
    },
    (count) => counts.push(count),
  );
  return { recorder, written, sent, counts };
}

const request = (method: string, url: string, extra: Record<string, unknown> = {}) => ({ requestId: 'r1', request: { method, url, headers: { 'content-type': 'x', Authorization: 'secret', Cookie: 'secret' }, ...extra } });

describe('perchance capture', () => {
  it('enables network and auto-attach on the page, and on every frame that attaches', async () => {
    const { recorder, sent } = setup();
    await recorder.start();
    await recorder.handle('Target.attachedToTarget', { sessionId: 's1' });
    expect(sent).toEqual([
      { method: 'Network.enable', sessionId: undefined },
      { method: 'Target.setAutoAttach', sessionId: undefined },
      { method: 'Network.enable', sessionId: 's1' },
      { method: 'Target.setAutoAttach', sessionId: 's1' },
    ]);
  });

  it('records every request, GET included, without secret headers', async () => {
    const { recorder, written, counts } = setup();
    await recorder.handle('Network.requestWillBeSent', request('GET', 'https://perchance.org/a'));
    await recorder.handle('Network.requestWillBeSent', request('POST', 'https://perchance.org/b', { postData: '{"x":1}' }), 's1');
    expect(written.map((entry) => [entry.method, entry.url, entry.session])).toEqual([
      ['GET', 'https://perchance.org/a', 'page'],
      ['POST', 'https://perchance.org/b', 's1'],
    ]);
    expect(written[1].postData).toBe('{"x":1}');
    expect(Object.keys(written[0].headers as object)).toEqual(['content-type']);
    expect(counts).toEqual([1, 2]);
  });

  it('records the streamed reply of a text generation, also when the page aborts the request, and no other reply', async () => {
    const { recorder, written } = setup();
    const b64 = (text: string) => Buffer.from(text).toString('base64');
    await recorder.handle('Network.requestWillBeSent', request('POST', 'https://text-generation.perchance.org/api/generate?browserId=1'), 's2');
    await recorder.handle('Network.responseReceived', { requestId: 'r1' }, 's2');
    await recorder.handle('Network.dataReceived', { requestId: 'r1', data: b64('first ') }, 's2');
    await recorder.handle('Network.dataReceived', { requestId: 'r1', data: b64('second') }, 's2');
    await recorder.handle('Network.loadingFailed', { requestId: 'r1', errorText: 'net::ERR_ABORTED' }, 's2');
    await recorder.handle('Network.requestWillBeSent', { ...request('POST', 'https://image-generation.perchance.org/api/generate'), requestId: 'r2' }, 's2');
    await recorder.handle('Network.responseReceived', { requestId: 'r2' }, 's2');
    await recorder.handle('Network.loadingFinished', { requestId: 'r2' }, 's2');
    const replies = written.filter((entry) => entry.kind === 'response');
    expect(replies).toHaveLength(1);
    expect(replies[0].body).toBe('the buffered first second');
    expect(replies[0].ended).toBe('net::ERR_ABORTED');
  });
});
