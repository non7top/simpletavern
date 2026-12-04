// Drives a running app over CDP for scripts/storage.sh. Usage: node storage-check.mjs <port> <scenario> [file]
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const [port, scenario, file] = process.argv.slice(2);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (scenario === 'damage') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  const bytes = fs.readFileSync(file);
  bytes.fill(0xff, 8192, 12288);
  fs.writeFileSync(file, bytes);
  process.exit(0);
}

async function openPage() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((target) => target.type === 'page' && !target.url.startsWith('devtools'));
      if (page) return page;
    } catch {
      // The app is still starting.
    }
    await sleep(500);
  }
  throw new Error('the app opened no window');
}

const page = await openPage();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = reject;
});
let nextId = 1;
const pending = new Map();
ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  pending.get(message.id)?.(message);
};
const evaluate = (expression) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, (message) => (message.result?.exceptionDetails ? reject(new Error(JSON.stringify(message.result.exceptionDetails))) : resolve(message.result?.result?.value)));
    ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  });

const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${scenario}: ${name}${ok ? '' : ` (${detail})`}`);
  if (!ok) failures.push(name);
};

const status = await evaluate('window.simpletavern.library.status()');
if (scenario === 'fresh') {
  check('library opens read-write', status.readOnly === false, JSON.stringify(status));
  await evaluate(`(async () => { for (let i = 0; i < 150; i++) await window.simpletavern.characters.create({ name: 'Character ' + i, roleInstruction: 'x'.repeat(400) }); })()`);
  const list = await evaluate('window.simpletavern.characters.list()');
  check('characters can be created', list.length === 150, String(list.length));
} else if (scenario === 'readonly') {
  check('reports read-only', status.readOnly === true, JSON.stringify(status));
  const list = await evaluate('window.simpletavern.characters.list()');
  check('data is still readable', list.length === 150, String(list.length));
  const error = await evaluate("window.simpletavern.characters.create({ name: 'x' }).then(() => '', (e) => e.message)");
  check('writing is refused with a clear message', /read-only/.test(error), error);
  const failuresList = await evaluate('window.simpletavern.failures.list()');
  check('a refused write is not recorded as a failed save', failuresList.length === 0, JSON.stringify(failuresList));
} else if (scenario === 'damaged') {
  check('opens read-only', status.readOnly === true, JSON.stringify(status));
  check('says why', /integrity check/.test(status.reason ?? ''), String(status.reason));
} else if (scenario === 'created') {
  check('a missing folder is created on request', status.readOnly === false, JSON.stringify(status));
}
ws.close();
process.exit(failures.length ? 1 : 0);
