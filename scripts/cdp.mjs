// Usage: node scripts/cdp.mjs <port> list
//        node scripts/cdp.mjs <port> eval <url-substring> <expression>
import { connect, evaluate, listTargets } from './cdp-lib.mjs';

const [port, command, match, expression] = process.argv.slice(2);
const targets = await listTargets(port);

if (command === 'list') {
  for (const t of targets) console.log(t.type, '|', t.title, '|', t.url);
} else if (command === 'eval') {
  const target = targets.find((t) => t.url.includes(match));
  if (!target) {
    console.error('no target matches', match);
    process.exit(1);
  }
  const cdp = connect(target.webSocketDebuggerUrl);
  console.log(JSON.stringify(await evaluate(cdp, expression), null, 2));
  cdp.close();
} else {
  console.error('commands: list, eval');
  process.exit(1);
}
