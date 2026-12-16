// Opens Settings in the running app over CDP, visits the pages named on the command line and saves a screenshot of each.
import fs from 'node:fs';
import { connect, listTargets, sleep } from './cdp-lib.mjs';

const [rendererPort, inspectPort, outDir, ...pages] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });

const run = async (cdp, expression, commandLine = false) => {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, includeCommandLineAPI: commandLine });
  if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.exception?.description ?? 'evaluate failed');
  return res.result?.result?.value;
};

const renderer = connect((await listTargets(rendererPort)).find((t) => t.type === 'page' && t.url.endsWith('/index.html')).webSocketDebuggerUrl);
const main = connect((await listTargets(inspectPort))[0].webSocketDebuggerUrl);

console.log(
  'menu command:',
  await run(
    main,
    `(() => { const { BrowserWindow } = require('electron'); const urls = BrowserWindow.getAllWindows().map((w) => w.webContents.getURL()); const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html')); if (win) win.webContents.send('ev:menu', 'settings'); return JSON.stringify({ urls, sent: !!win }); })()`,
    true,
  ),
);
for (let i = 0; i < 20 && !(await run(renderer, "!!document.querySelector('.settings-nav')")); i += 1) await sleep(500);
console.log('settings open:', await run(renderer, "!!document.querySelector('.settings-nav')"));
console.log('pages:', await run(renderer, "[...document.querySelectorAll('.settings-nav button')].map((b) => b.textContent).join(' | ')"));

for (const page of pages) {
  const clicked = await run(renderer, `(() => { const b = [...document.querySelectorAll('.settings-nav button')].find((x) => x.textContent === ${JSON.stringify(page)}); if (!b) return false; b.click(); return true; })()`);
  await sleep(600);
  console.log(`--- ${page}: clicked=${clicked}`);
  console.log(await run(renderer, "document.querySelector('.settings-page')?.innerText.slice(0, 900) ?? '(no page)'"));
  const shot = await renderer.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${outDir}/${page.replace(/\W+/g, '-').toLowerCase()}.png`, Buffer.from(shot.result.data, 'base64'));
}
renderer.close();
main.close();
