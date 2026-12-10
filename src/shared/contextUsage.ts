import type { ContextUsage } from './types';

export interface ContextMeterView {
  label: string;
  // 0 to 100, for the width of the bar.
  fill: number;
  level: 'ok' | 'high' | 'full';
  title: string;
}

const HIGH_SHARE = 0.8;
const grouped = (value: number) => Math.round(value).toLocaleString('en-US');

export function describeContext(usage: ContextUsage): ContextMeterView {
  const share = usage.contextTokens > 0 ? usage.promptTokens / usage.contextTokens : 0;
  const full = usage.promptTokens + usage.replyTokens > usage.contextTokens;
  const lines = [
    `Context window: ${grouped(usage.contextTokens)} tokens`,
    `The next reply sends about ${grouped(usage.promptTokens)}: ${grouped(usage.systemTokens)} of instructions and ${grouped(usage.historyTokens)} of chat`,
    usage.replyLimited ? `Kept free for the reply: ${grouped(usage.replyTokens)} (the token limit)` : `Kept free for the reply: ${grouped(usage.replyTokens)} (no token limit is sent)`,
  ];
  if (usage.droppedMessages > 0) lines.push(`${usage.droppedMessages} oldest ${usage.droppedMessages === 1 ? 'message does' : 'messages do'} not fit and ${usage.droppedMessages === 1 ? 'is' : 'are'} left out`);
  if (usage.lastPromptTokens !== null) lines.push(`The server counted ${grouped(usage.lastPromptTokens)} for the last reply`);
  lines.push('These counts are estimates at 4 characters per token.');
  return {
    label: `${grouped(usage.promptTokens)} / ${grouped(usage.contextTokens)} tokens (${Math.round(share * 100)}%)`,
    fill: Math.min(share, 1) * 100,
    level: full ? 'full' : share >= HIGH_SHARE ? 'high' : 'ok',
    title: lines.join('\n'),
  };
}
