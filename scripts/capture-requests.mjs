// Records every request, the streamed replies of text-generation and the WebSocket frames of every page and frame of the app's remote debugging port.
// Usage: node scripts/capture-requests.mjs <port> <seconds>. Output goes to out/capture/requests.jsonl; an earlier non-empty file is kept as requests-<time>.jsonl.
import fs from 'node:fs';
import { listTargets, sleep } from './cdp-lib.mjs';

const [port, seconds] = [process.argv[2] ?? '9222', Number(process.argv[3] ?? 120)];
const file = 'out/capture/requests.jsonl';
fs.mkdirSync('out/capture', { recursive: true });
if (fs.existsSync(file) && fs.statSync(file).size > 0) fs.renameSync(file, `out/capture/requests-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
const out = fs.createWriteStream(file);
const SECRET = /^(authorization|cookie|set-cookie)$/i;
const TEXT_GENERATION = /text-generation\.perchance\.org\/api\/generate/;
const attached = new Set();

function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const call = (method, params = {}) => {
    ws.send(JSON.stringify({ id: ++id, method, params }));
    return id;
  };
  const record = (entry) => {
    out.write(`${JSON.stringify({ at: new Date().toISOString(), target: target.url, ...entry })}\n`);
    console.log(entry.kind, entry.method ?? '', entry.url ?? '', entry.postData ? `${entry.postData.length} bytes` : '');
  };
  const urls = new Map();
  const replies = new Map();
  const streaming = new Map();
  const append = (requestId, base64) => {
    const reply = replies.get(requestId);
    if (reply) reply.text += reply.decoder.decode(Buffer.from(base64, 'base64'), { stream: true });
  };
  ws.onopen = () => call('Network.enable');
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id !== undefined && streaming.has(msg.id)) {
      const requestId = streaming.get(msg.id);
      streaming.delete(msg.id);
      if (msg.result?.bufferedData) append(requestId, msg.result.bufferedData);
    } else if (msg.method === 'Network.requestWillBeSent') {
      const { request, requestId } = msg.params;
      const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !SECRET.test(name)));
      urls.set(requestId, request.url);
      record({ kind: 'request', method: request.method, url: request.url, headers, postData: request.postData ?? null, requestId });
    } else if (msg.method === 'Network.responseReceived') {
      const { requestId } = msg.params;
      if (!TEXT_GENERATION.test(urls.get(requestId) ?? '')) return;
      replies.set(requestId, { decoder: new TextDecoder(), text: '' });
      streaming.set(call('Network.streamResourceContent', { requestId }), requestId);
    } else if (msg.method === 'Network.dataReceived') {
      if (typeof msg.params.data === 'string') append(msg.params.requestId, msg.params.data);
    } else if (msg.method === 'Network.loadingFinished' || msg.method === 'Network.loadingFailed') {
      // Perchance aborts its own request once the stop sequence arrives, so a finished reply usually ends as loadingFailed.
      const { requestId } = msg.params;
      const reply = replies.get(requestId);
      if (!reply) return;
      replies.delete(requestId);
      record({ kind: 'response', url: urls.get(requestId), requestId, body: reply.text, ended: msg.method === 'Network.loadingFailed' ? (msg.params.errorText ?? 'failed') : 'finished' });
    } else if (msg.method === 'Network.webSocketCreated') {
      record({ kind: 'ws-open', url: msg.params.url });
    } else if (msg.method === 'Network.webSocketFrameSent') {
      record({ kind: 'ws-sent', postData: msg.params.response.payloadData });
    } else if (msg.method === 'Network.webSocketFrameReceived') {
      record({ kind: 'ws-received', postData: msg.params.response.payloadData.slice(0, 2000) });
    }
  };
  ws.onerror = () => attached.delete(target.id);
}

const end = Date.now() + seconds * 1000;
while (Date.now() < end) {
  for (const target of await listTargets(port)) {
    if (attached.has(target.id) || !target.webSocketDebuggerUrl || !['page', 'iframe', 'worker', 'service_worker'].includes(target.type)) continue;
    attached.add(target.id);
    attach(target);
  }
  await sleep(1000);
}
out.end();
process.exit(0);
