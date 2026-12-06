import { describe, expect, it } from 'vitest';
import type { ChatFixture } from '../../shared/replayExport';
import { replayReport } from '../../shared/replayReport';
import { runReplay } from './replay';

const sse = (text: string) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\ndata: [DONE]\n\n`));
        controller.close();
      },
    }),
  );

const fixture: ChatFixture = {
  name: 'Test chat',
  userName: 'Sam',
  character: { name: 'Ann', roleInstruction: 'Be Ann.', generalWritingInstructions: '', reminderMessage: '', maxParagraphCountPerMessage: 0, temperature: 0.7 },
  firstMessage: 'Hi!',
  steps: ['/user wave hello', '/ai ', '/nar ', 'Plain words'],
};
const settings = { baseUrl: 'http://server/v1', apiKey: '', contextTokens: 4096, thinking: 'default' as const };

describe('replay runner', () => {
  it('writes every step with the chosen model and reports each turn', async () => {
    const models: string[] = [];
    const seen: string[] = [];
    let n = 0;
    const fetchImpl = (async (_url: string, init?: RequestInit) => {
      models.push(JSON.parse(String(init?.body)).model);
      return sse(`Take ${++n}`);
    }) as unknown as typeof fetch;
    const turns = await runReplay(fixture, { model: 'model-a', settings, fetchImpl, onTurn: (turn, index) => seen.push(`${index}:${turn.speaker}`) });
    expect(turns.map((turn) => [turn.step.trim(), turn.speaker, turn.text])).toEqual([
      ['/user wave hello', 'Sam', 'Take 1'],
      ['/ai', 'Ann', 'Take 2'],
      ['/nar', 'Narrator', 'Take 3'],
      ['Plain words', 'Ann', 'Take 4'],
    ]);
    expect(new Set(models)).toEqual(new Set(['model-a']));
    expect(seen).toEqual(['0:Sam', '1:Ann', '2:Narrator', '3:Ann']);
    expect(turns[0].analysis?.length).toBe(6);
  });

  it('keeps going when a step fails, and records the error', async () => {
    const fetchImpl = (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch;
    const turns = await runReplay({ ...fixture, steps: ['/user wave hello', '/ai '] }, { model: 'model-a', settings, fetchImpl });
    expect(turns).toHaveLength(2);
    expect(turns.every((turn) => turn.error !== '' && turn.text === '')).toBe(true);
  });

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const turns = await runReplay(fixture, { model: 'model-a', settings, fetchImpl: (async () => sse('x')) as unknown as typeof fetch, signal: controller.signal });
    expect(turns).toEqual([]);
  });

  it('builds a report with a table and the written text for every run', async () => {
    const fetchImpl = (async () => sse('Hello there.\nSecond line.')) as unknown as typeof fetch;
    const turns = await runReplay({ ...fixture, steps: ['/ai '] }, { model: 'model-a', settings, fetchImpl });
    const report = replayReport({ name: 'Test chat', server: 'http://server/v1', steps: 1, runs: [{ model: 'model-a', run: 1, turns }] });
    expect(report).toContain('## model-a, run 1');
    expect(report).toContain('| `/ai` | Ann |');
    expect(report).toContain('> Hello there.\n> Second line.');
  });
});
