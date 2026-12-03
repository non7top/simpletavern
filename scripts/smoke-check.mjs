// Drives the running app over CDP: reads the URL bar, navigates, opens the dev console with F12.
const PORT = process.argv[2];
const base = `http://127.0.0.1:${PORT}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const targets = async () => (await fetch(`${base}/json/list`)).json();

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  const opened = new Promise((resolve) => {
    ws.onopen = resolve;
  });
  const send = async (method, params = {}) => {
    await opened;
    return new Promise((resolve) => {
      id += 1;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  };
  return { send, close: () => ws.close() };
}

const evaluate = async (cdp, expression) => {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  return res.result?.result?.value;
};

const list = await targets();
const toolbar = list.find((t) => t.type === 'page' && t.url.startsWith('file://'));
const page = list.find((t) => t.type === 'page' && t.url.startsWith('https://perchance.org'));
if (!toolbar || !page) {
  console.log('FAIL: toolbar or page target missing', list.map((t) => t.type + ' ' + t.url));
  process.exit(1);
}

const bar = connect(toolbar.webSocketDebuggerUrl);
console.log('url bar value:', await evaluate(bar, "document.querySelector('.url').value"));

const before = (await targets()).filter((t) => t.url.startsWith('devtools://')).length;
const pageCdp = connect(page.webSocketDebuggerUrl);
for (const type of ['rawKeyDown', 'keyUp']) {
  await pageCdp.send('Input.dispatchKeyEvent', { type, key: 'F12', code: 'F12', windowsVirtualKeyCode: 123 });
}
await sleep(3000);
const after = (await targets()).filter((t) => t.url.startsWith('devtools://')).length;
console.log('devtools targets before/after F12:', before, after);

console.log('go() result:', await evaluate(bar, "window.simpletavern.go('example.com')"));
console.log('go(javascript:) result:', await evaluate(bar, "window.simpletavern.go('javascript:alert(1)')"));
await sleep(4000);
console.log('page target urls:', (await targets()).filter((t) => t.type === 'page').map((t) => t.url));
console.log('url bar value after go:', await evaluate(bar, "document.querySelector('.url').value"));
bar.close();
pageCdp.close();
