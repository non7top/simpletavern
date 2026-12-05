import type { Analysis } from './replayMetrics';

export interface ReplayTurn {
  step: string;
  speaker: string;
  text: string;
  ms: number;
  error: string;
  analysis: Analysis | null;
}

export interface ReplayRun {
  model: string;
  run: number;
  turns: ReplayTurn[];
}

export interface ReplayProgress {
  model: string;
  run: number;
  index: number;
  total: number;
  turn: ReplayTurn;
}

export interface ReplayResult {
  name: string;
  server: string;
  steps: number;
  runs: ReplayRun[];
}

export const replayFlags = (analysis: Analysis | null): string =>
  analysis ? [analysis.person, analysis.restates ? 'restates' : '', analysis.labelLeak ? 'label' : '', analysis.writesOther ? 'writes-other' : ''].filter(Boolean).join(' ') : '';

export const turnNote = (turn: ReplayTurn): string => (turn.error ? `ERROR ${turn.error}` : replayFlags(turn.analysis));

export function replayReport(result: ReplayResult): string {
  const lines = [`# Replay of "${result.name}"`, '', `Server ${result.server}, ${result.steps} steps.`, ''];
  for (const { model, run, turns } of result.runs) {
    lines.push(`## ${model}, run ${run}`, '', '| step | speaker | seconds | chars | notes |', '|---|---|---|---|---|');
    for (const turn of turns) lines.push(`| \`${turn.step.trim()}\` | ${turn.speaker} | ${(turn.ms / 1000).toFixed(1)} | ${turn.analysis?.length ?? 0} | ${turnNote(turn)} |`);
    lines.push('');
    for (const turn of turns) lines.push(`**${turn.step.trim()}** (${turn.speaker || 'no message'})`, '', turn.text ? turn.text.split('\n').map((line) => `> ${line}`).join('\n') : `> ${turn.error || '(empty)'}`, '');
  }
  return `${lines.join('\n')}\n`;
}
