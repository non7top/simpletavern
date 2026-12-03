// Minimal CDP client for the app's remote debugging port (Node's built-in WebSocket and fetch).
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const listTargets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();

export function connect(wsUrl) {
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

export async function evaluate(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.result?.exceptionDetails) return { error: res.result.exceptionDetails.exception?.description };
  return res.result?.result?.value;
}
