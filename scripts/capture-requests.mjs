// Records the POST requests and WebSocket frames of every page and frame of the app's remote debugging port.
// Usage: node scripts/capture-requests.mjs <port> <seconds>. Output goes to out/capture/requests.jsonl.
import fs from 'node:fs';
import { listTargets, sleep } from './cdp-lib.mjs';

const [port, seconds] = [process.argv[2] ?? '9222', Number(process.argv[3] ?? 120)];
fs.mkdirSync('out/capture', { recursive: true });
const out = fs.createWriteStream('out/capture/requests.jsonl');
const SECRET = /^(authorization|cookie|set-cookie)$/i;
const attached = new Set();

function attach(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const call = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, method, params }));
  const record = (entry) => {
    out.write(`${JSON.stringify({ target: target.url, ...entry })}\n`);
    console.log(entry.kind, entry.method ?? '', entry.url ?? '', entry.postData ? `${entry.postData.length} bytes` : '');
  };
  const requests = new Map();
  ws.onopen = () => call('Network.enable');
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.method === 'Network.requestWillBeSent') {
      const { request, requestId } = msg.params;
      if (request.method === 'GET' || request.method === 'OPTIONS') return;
      const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !SECRET.test(name)));
      record({ kind: 'request', method: request.method, url: request.url, headers, postData: request.postData ?? null, requestId });
      requests.set(requestId, request);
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
