// Drives the running app over CDP: optional dump round trip, then a chat with streaming, swipes and edits.
import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { connect, listTargets, sleep } from './cdp-lib.mjs';

const [rendererPort, inspectPort, profile, dumpFile] = process.argv.slice(2);
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` (${detail})` : ''}`);
  if (!ok) failures += 1;
};
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
const plain = (buffer) => (buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer) : buffer);

const renderer = connect((await listTargets(rendererPort)).find((t) => t.type === 'page' && t.url.startsWith('file://')).webSocketDebuggerUrl);
const main = connect((await listTargets(inspectPort))[0].webSocketDebuggerUrl);

async function run(cdp, expression, commandLine = false) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: commandLine });
  const out = res.result;
  if (out?.exceptionDetails) throw new Error(out.exceptionDetails.exception?.description ?? 'evaluate failed');
  return out?.result?.value;
}
const inApp = (expression) => run(renderer, expression);
const list = (threadId) => inApp(`window.simpletavern.messages.list(${threadId})`);

console.log('patch dialogs:', await run(main, `(() => {
  const { dialog } = require('electron');
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [globalThis.__open] });
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: globalThis.__save });
  return 'ok';
})()`, true));

if (dumpFile) {
  await run(main, `globalThis.__open = ${JSON.stringify(dumpFile)}; globalThis.__save = ${JSON.stringify(`${profile}/roundtrip.json.gz`)}; 1`);
  const preview = await inApp('window.simpletavern.dump.pick()');
  console.log('preview:', JSON.stringify({ ...preview, fileName: '<hidden>' }));
  const result = await inApp("window.simpletavern.dump.apply('replace')");
  console.log('imported:', result.characters, 'characters', result.threads, 'threads', result.messages, 'messages');
  const saved = await inApp('window.simpletavern.dump.export()');
  const original = plain(fs.readFileSync(dumpFile));
  const exported = plain(fs.readFileSync(saved));
  const identical = Buffer.compare(original, exported) === 0;
  check('export of an imported dump is byte-identical', identical, `${sha(original)} vs ${sha(exported)}`);
  if (!identical) fs.writeFileSync('out/e2e/roundtrip.json', exported);
}

await run(main, `globalThis.__save = ${JSON.stringify(`${profile}/chat-roundtrip.json.gz`)}; 1`);
const settings = await inApp(`window.simpletavern.settings.save({ baseUrl: 'http://localhost:1234/v1', userName: 'Tester', model: ${JSON.stringify(process.env.E2E_MODEL ?? '')} })`);
check('settings saved', settings.userName === 'Tester');
const test = await inApp('window.simpletavern.settings.testConnection()');
check('model server reachable', test.ok, test.message);

const character = await inApp(`window.simpletavern.characters.create({ name: 'E2E Pirate', roleInstruction: 'You are a cheerful pirate captain. Answer in at most two short sentences.', initialMessages: [{ author: 'ai', content: 'Arr, welcome aboard!' }], maxTokensPerMessage: 120 })`);
const thread = await inApp(`window.simpletavern.threads.create(${character.id}, 'E2E chat')`);
let messages = await list(thread.id);
check('new thread starts with the character greeting', messages.length === 1 && messages[0].message === 'Arr, welcome aboard!');

await inApp('(() => { window.__events = 0; window.simpletavern.on.stream(() => { window.__events += 1; }); })()');
const sendStart = Date.now();
await inApp(`window.simpletavern.chat.send(${thread.id}, 'What is your ship called?')`);
messages = await list(thread.id);
check('send adds a user message and a reply', messages.length === 3 && messages[1].characterId === -1 && messages[2].message.trim().length > 0, `${Date.now() - sendStart} ms`);
console.log('reply:', JSON.stringify(messages[2]?.message));
const events = await inApp('window.__events');
check('reply was streamed', events > 1, String(events));

await inApp(`window.simpletavern.chat.regenerate(${thread.id})`);
messages = await list(thread.id);
check('retry keeps one reply with two variants', messages.length === 3 && messages[2].variants.length === 2, JSON.stringify(messages[2].variants.map((v) => (v === null ? null : 'text'))));
await inApp(`window.simpletavern.messages.swipe(${messages[2].id}, -1)`);
const swiped = (await list(thread.id))[2];
check('swipe changes the shown text', swiped.message !== messages[2].message);

await inApp(`window.simpletavern.chat.send(${thread.id}, '/nar The wind picks up.')`);
messages = await list(thread.id);
check('/nar adds a narrator message', messages.at(-1).characterId === -2 && messages.at(-1).message.trim().length > 0, JSON.stringify(messages.at(-1).message.slice(0, 80)));

const exported = await inApp('window.simpletavern.dump.export()');
check('export writes a file', Boolean(exported) && fs.existsSync(exported), exported);

const origin = await inApp('performance.timeOrigin');
await renderer.send('Page.reload');
await sleep(3000);
check('page reloaded', (await inApp('performance.timeOrigin')) !== origin);
console.log('model after reload:', JSON.stringify((await inApp('window.simpletavern.settings.get()')).model));
const ui = await inApp("(() => { const sidebar = document.querySelector('.sidebar')?.innerText ?? ''; return { sidebar: sidebar.length > 0, hasCharacter: sidebar.includes('E2E Pirate') }; })()");
check('UI lists the character after reload', ui.sidebar && ui.hasCharacter);
await inApp("(() => { [...document.querySelectorAll('.card-main')].find((b) => b.innerText.includes('E2E Pirate'))?.click(); })()");
await sleep(1500);
const view = await inApp("(() => ({ messages: document.querySelectorAll('.message').length, composer: Boolean(document.querySelector('.composer textarea')) }))()");
check('UI opens the chat and shows messages', view.messages >= 3 && view.composer, JSON.stringify(view));
console.log('chat head:', JSON.stringify(await inApp("document.querySelector('.chat-head')?.innerText")));
const shot = await renderer.send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('out/e2e/chat.png', Buffer.from(shot.result.data, 'base64'));

const key = (type, extra) => renderer.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...extra });
const idle = async () => {
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    if (!(await inApp(`window.simpletavern.chat.isGenerating(${thread.id})`))) return;
  }
};
await inApp("document.querySelector('.composer textarea').focus()");
await renderer.send('Input.insertText', { text: 'line one' });
await key('keyDown', { modifiers: 8, text: '\r' });
await key('keyUp', { modifiers: 8 });
await renderer.send('Input.insertText', { text: 'line two' });
const draft = await inApp("document.querySelector('.composer textarea').value");
check('Shift+Enter adds a newline and does not send', draft === 'line one\nline two', JSON.stringify(draft));
await inApp("(() => { const t = document.querySelector('.composer textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ''); t.dispatchEvent(new Event('input', { bubbles: true })); })()");
await inApp("(() => { [...document.querySelectorAll('.composer-actions button')].find((b) => b.innerText === 'Impersonate').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 600, clientY: 700 })); })()");
await sleep(300);
const menuText = await inApp("document.querySelector('.context-menu')?.innerText");
check('right-click offers Make default', menuText === 'Make default', JSON.stringify(menuText));
await inApp("document.querySelector('.context-menu button').click()");
await sleep(300);
const defaults = await inApp("(() => ({ stored: localStorage.getItem('composerDefault'), primary: document.querySelector('.composer-actions .btn-primary')?.innerText, menuGone: !document.querySelector('.context-menu') }))()");
check('Make default switches the primary button', defaults.stored === 'impersonate' && defaults.primary === 'Impersonate' && defaults.menuGone, JSON.stringify(defaults));
await inApp("[...document.querySelectorAll('.composer-actions button')].find((b) => b.innerText === 'Send').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: window.innerWidth - 2, clientY: window.innerHeight - 2 }))");
await sleep(200);
const edge = await inApp("(() => { const r = document.querySelector('.context-menu')?.getBoundingClientRect(); return r && { right: r.right, bottom: r.bottom, width: window.innerWidth, height: window.innerHeight }; })()");
check('a menu opened at the window corner stays inside the window', edge && edge.right <= edge.width && edge.bottom <= edge.height, JSON.stringify(edge));
await inApp("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
await sleep(200);
await inApp("document.querySelector('.composer textarea').focus()");
const before = (await list(thread.id)).length;
await key('keyDown', { text: '\r' });
await key('keyUp');
await sleep(500);
await idle();
let after = await list(thread.id);
check('Enter runs the default button (Impersonate writes a user message)', after.length === before + 1 && after.at(-1).characterId === -1 && after.at(-1).message.trim().length > 0, JSON.stringify(after.at(-1)?.message.slice(0, 60)));
await key('keyDown', { modifiers: 2, text: '\r' });
await key('keyUp', { modifiers: 2 });
await sleep(500);
await idle();
const final = await list(thread.id);
check('Ctrl+Enter runs the other button (Send gets a reply)', final.length === after.length + 1 && final.at(-1).characterId > 0 && final.at(-1).message.trim().length > 0, JSON.stringify(final.at(-1)?.message.slice(0, 60)));

const fkey = async (n) => {
  for (const type of ['rawKeyDown', 'keyUp']) await renderer.send('Input.dispatchKeyEvent', { type, key: `F${n}`, code: `F${n}`, windowsVirtualKeyCode: 111 + n });
};
const draftText = () => inApp("document.querySelector('.composer textarea').value");
await fkey(1);
await sleep(300);
const first = await draftText();
check('F1 puts the first badge template in the box', first === '/ai <optional writing instruction>', JSON.stringify(first));
const selected = await inApp("(() => { const box = document.querySelector('.composer textarea'); return box.value.slice(box.selectionStart, box.selectionEnd); })()");
check('the placeholder is selected so typing replaces it', selected === '<optional writing instruction>', JSON.stringify(selected));
await inApp("[...document.querySelectorAll('.shortcuts button')].find((b) => b.innerText.startsWith('Narrator')).click()");
await sleep(300);
const second = await inApp("(() => ({ text: document.querySelector('.composer textarea').value, armed: document.querySelector('.shortcuts button.armed')?.innerText }))()");
check('clicking a badge brings its template to the box', second.text === '/nar <optional writing instruction>' && second.armed?.startsWith('Narrator'), JSON.stringify(second));
await inApp("(() => { const t = document.querySelector('.composer textarea'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, '/nar'); t.dispatchEvent(new Event('input', { bubbles: true })); })()");
const sentBefore = (await list(thread.id)).length;
await inApp("[...document.querySelectorAll('.shortcuts button')].find((b) => b.innerText.startsWith('Narrator')).click()");
await sleep(500);
const refilled = await draftText();
check('a badge click with just /nar in the box fills the template and does not send', refilled === '/nar <optional writing instruction>' && (await list(thread.id)).length === sentBefore, JSON.stringify(refilled));
const beforeBadge = (await list(thread.id)).length;
await fkey(3);
let liveRate = '';
for (let i = 0; i < 40 && !liveRate; i++) {
  await sleep(100);
  liveRate = await inApp("(document.querySelector('.composer-actions .btn-danger-solid') && [...document.querySelectorAll('.message')].at(-1).querySelector('.rate')?.innerText) || ''");
}
check('a speed shows while the reply is still streaming', /tok\/s/.test(liveRate), JSON.stringify(liveRate));
await idle();
const viaBadge = await list(thread.id);
check('using the badge again (F3) sends it and the placeholder is dropped', viaBadge.length === beforeBadge + 1 && viaBadge.at(-1).characterId === -2 && viaBadge.at(-1).instruction === null && viaBadge.at(-1).message.trim().length > 0, JSON.stringify(viaBadge.at(-1)?.message.slice(0, 60)));
check('the box is empty after sending', (await draftText()) === '');

const generation = viaBadge.at(-1).customData?.__simpletavernGeneration;
check('a reply records the model, token counts and speed', Boolean(generation) && generation.completionTokens > 0 && generation.promptTokens > 0 && generation.tokensEstimated === false && generation.totalMs > 0, JSON.stringify(generation));
const rateShown = await inApp("[...document.querySelectorAll('.message:not(.message-user)')].at(-1).querySelector('.rate')?.innerText ?? ''");
check('the reply shows its speed', /tok\/s|tokens/.test(rateShown), JSON.stringify(rateShown));
const models = await inApp('window.simpletavern.settings.listModels()');
check('the model list carries sizes', Array.isArray(models) && models.some((model) => model.sizeBytes > 0 && model.details), JSON.stringify(models?.[0]));

await inApp("[...document.querySelectorAll('.message:not(.message-user)')].at(-1).querySelector('button[title^=\"What the character used\"]').click()");
await sleep(500);
const context = await inApp("(() => { const d = document.querySelector('.context'); return d ? { text: d.innerText, summary: d.querySelector('details summary')?.innerText ?? '' } : null; })()");
check('the brain button shows what the character used', Boolean(context) && /Instruction used/i.test(context.text) && /Show \d+ messages/.test(context.summary), JSON.stringify(context?.summary));
check('the brain dialog shows what the reply was written with', /Written with/.test(context.text) && /Tokens in the prompt: \d+/.test(context.text), JSON.stringify(context.text.slice(0, 200)));
await inApp("document.querySelector('.dialog-head button').click()");

await inApp("(() => { [...document.querySelectorAll('.tabs button')].find((b) => b.innerText === 'Characters')?.click(); })()");
await sleep(500);
const listed = await inApp("[...document.querySelectorAll('.sidebar-list .card-title')].map((n) => n.innerText)");
check('Characters tab lists the character', listed.includes('E2E Pirate'), JSON.stringify(listed));
const shot2 = await renderer.send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync('out/e2e/characters.png', Buffer.from(shot2.result.data, 'base64'));

if (dumpFile) {
  const count = await inApp("document.querySelectorAll('.card-main').length");
  for (let index = 0; index < count; index++) {
    await inApp("(() => { [...document.querySelectorAll('.tabs button')].find((b) => b.innerText === 'Characters')?.click(); })()");
    await sleep(300);
    await inApp(`document.querySelectorAll('.card-main')[${index}].click()`);
    await sleep(1500);
    const avatars = await inApp("(() => { const imgs = [...document.querySelectorAll('.messages img.avatar')]; return { messages: document.querySelectorAll('.message').length, images: imgs.length, loaded: imgs.filter((i) => i.complete && i.naturalWidth > 0).length, letters: document.querySelectorAll('.messages .avatar-letter').length, pictures: document.querySelectorAll('.message-image img').length, picturesLoaded: [...document.querySelectorAll('.message-image img')].filter((i) => i.complete && i.naturalWidth > 0).length, notGenerated: document.querySelectorAll('.image-missing').length, rawTags: [...document.querySelectorAll('.message-text')].filter((n) => n.innerText.includes('<image>')).length }; })()");
    console.log(`imported character ${index + 1} chat avatars:`, JSON.stringify(avatars));
    await inApp("[...document.querySelectorAll('.message:not(.message-user)')].at(-1)?.querySelector('button[title^=\"What the character used\"]')?.click()");
    await sleep(500);
    const brain = await inApp("(() => { const d = document.querySelector('.context'); return d ? { sections: [...d.querySelectorAll('h3')].map((h) => h.innerText), summaries: [...d.querySelectorAll('p.pre b')].length, messages: d.querySelector('details summary')?.innerText ?? '' } : null; })()");
    console.log(`imported character ${index + 1} brain dialog:`, JSON.stringify(brain));
    await inApp("document.querySelector('.dialog-head button')?.click()");
    if (index === 1) {
      await inApp("document.querySelector('.message-image')?.scrollIntoView({ block: 'center' })");
      await sleep(500);
      const shot3 = await renderer.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync('out/e2e/imported.png', Buffer.from(shot3.result.data, 'base64'));
    }
  }
}

renderer.close();
main.close();
console.log(failures ? `${failures} check(s) failed` : 'all checks passed');
process.exit(failures ? 1 : 0);
