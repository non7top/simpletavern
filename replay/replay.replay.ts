// Replays a chat against one or more models of a local server, through the app's own ChatService, and writes a report to out/replay/.
// Run with `make replay`. Environment: REPLAY_MODELS (comma list or "all", default the first model listed), REPLAY_RUNS, REPLAY_CHAT, REPLAY_URL.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'vitest';
import { listModels } from '../src/main/core/llm';
import { runReplay } from '../src/main/core/replay';
import type { ChatFixture } from '../src/shared/replayExport';
import { type ReplayRun, replayReport, turnNote } from '../src/shared/replayReport';

const baseUrl = process.env.REPLAY_URL || 'http://localhost:1234/v1';
const chatFile = process.env.REPLAY_CHAT || 'replay/chats/chloe-anon.json';
const runs = Math.max(Number(process.env.REPLAY_RUNS || 1), 1);
const requested = (process.env.REPLAY_MODELS || '').split(',').map((model) => model.trim()).filter(Boolean);
const fixture = JSON.parse(fs.readFileSync(chatFile, 'utf8')) as ChatFixture;

describe('replay', () => {
  it(`replays "${fixture.name}"`, async () => {
    const available = (await listModels({ baseUrl, apiKey: '' })).filter((model) => model.type === 'llm' && !/draft/i.test(model.key)).map((model) => model.key);
    const models = requested.length === 0 ? available.slice(0, 1) : requested.includes('all') ? available : requested;
    if (models.length === 0) throw new Error(`No model found at ${baseUrl}`);
    const done: ReplayRun[] = [];
    for (const model of models) {
      for (let run = 1; run <= runs; run++) {
        const turns = await runReplay(fixture, { model, settings: { baseUrl, apiKey: '', contextTokens: 8192, thinking: 'default' } });
        done.push({ model, run, turns });
        console.log(`${model} run ${run}: ${turns.map((turn) => `${turn.step.trim().split(' ')[0]}:${turnNote(turn) || '-'}`).join(' | ')}`);
      }
    }
    fs.mkdirSync('out/replay', { recursive: true });
    const file = path.join('out/replay', `replay-${new Date().toISOString().replace(/[:.]/g, '-')}.md`);
    fs.writeFileSync(file, replayReport({ name: fixture.name, server: baseUrl, steps: fixture.steps.length, runs: done }));
    console.log(`report: ${file}`);
  });
});
