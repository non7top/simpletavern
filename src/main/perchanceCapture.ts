const SECRET_HEADER = /^(authorization|cookie|set-cookie)$/i;
const TEXT_GENERATION = /text-generation\.perchance\.org\/api\/generate/;
const ignore = (): undefined => undefined;

export interface CaptureIo {
  send: (method: string, params: Record<string, unknown>, sessionId?: string) => Promise<unknown>;
  write: (entry: Record<string, unknown>) => void;
}

interface EventParams {
  sessionId?: string;
  requestId?: string;
  url?: string;
  data?: string;
  errorText?: string;
  request?: { method: string; url: string; headers: Record<string, string>; postData?: string };
  response?: { payloadData?: string };
}

// Records every request, every WebSocket frame and the streamed reply of each text generation, of a page and of all its frames and workers.
export class CaptureRecorder {
  count = 0;
  private urls = new Map<string, string>();
  private replies = new Map<string, { decoder: TextDecoder; text: string }>();

  constructor(
    private io: CaptureIo,
    private onCount: (count: number) => void = ignore,
  ) {}

  async start(): Promise<void> {
    await this.attach(undefined);
  }

  private async attach(sessionId: string | undefined): Promise<void> {
    await this.io.send('Network.enable', {}, sessionId);
    await this.io.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, sessionId);
  }

  private append(key: string, base64: string): void {
    const reply = this.replies.get(key);
    if (reply) reply.text += reply.decoder.decode(Buffer.from(base64, 'base64'), { stream: true });
  }

  private record(entry: Record<string, unknown>, counted: boolean): void {
    this.io.write({ at: new Date().toISOString(), ...entry });
    if (counted) this.onCount(++this.count);
  }

  async handle(method: string, params: unknown, sessionId?: string): Promise<void> {
    const data = params as EventParams;
    const session = sessionId ?? 'page';
    const key = `${sessionId}:${data.requestId}`;
    if (method === 'Target.attachedToTarget') {
      await this.attach(data.sessionId).catch(ignore);
    } else if (method === 'Network.requestWillBeSent' && data.request) {
      const { request } = data;
      const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !SECRET_HEADER.test(name)));
      this.urls.set(key, request.url);
      this.record({ kind: 'request', method: request.method, url: request.url, headers, postData: request.postData ?? null, requestId: data.requestId, session }, true);
    } else if (method === 'Network.responseReceived') {
      if (!TEXT_GENERATION.test(this.urls.get(key) ?? '')) return;
      this.replies.set(key, { decoder: new TextDecoder(), text: '' });
      const buffered = (await this.io.send('Network.streamResourceContent', { requestId: data.requestId }, sessionId).catch(() => null)) as { bufferedData?: string } | null;
      if (buffered?.bufferedData) this.append(key, buffered.bufferedData);
    } else if (method === 'Network.dataReceived') {
      if (typeof data.data === 'string') this.append(key, data.data);
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') {
      // Perchance aborts its own request once the stop sequence arrives, so a finished reply usually ends as loadingFailed.
      const reply = this.replies.get(key);
      if (!reply) return;
      this.replies.delete(key);
      this.record({ kind: 'response', url: this.urls.get(key), requestId: data.requestId, body: reply.text, ended: method === 'Network.loadingFailed' ? (data.errorText ?? 'failed') : 'finished', session }, false);
    } else if (method === 'Network.webSocketCreated') {
      this.record({ kind: 'ws-open', url: data.url, session }, true);
    } else if (method === 'Network.webSocketFrameSent') {
      this.record({ kind: 'ws-sent', postData: data.response?.payloadData ?? null, session }, true);
    } else if (method === 'Network.webSocketFrameReceived') {
      this.record({ kind: 'ws-received', postData: String(data.response?.payloadData ?? '').slice(0, 2000), session }, true);
    }
  }
}
