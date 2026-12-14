import { describe, expect, it } from 'vitest';
import { describeContext } from './contextUsage';
import type { ContextUsage } from './types';

const usage = (change: Partial<ContextUsage> = {}): ContextUsage => ({
  model: 'm',
  contextTokens: 131072,
  promptTokens: 13107,
  systemTokens: 1000,
  historyTokens: 12107,
  replyTokens: 2048,
  replyLimited: false,
  droppedMessages: 0,
  lastPromptTokens: null,
  ...change,
});

describe('describeContext', () => {
  it('shows the estimate against the window and fills the bar to its share', () => {
    const view = describeContext(usage());
    expect(view.label).toBe('13,107 / 131,072 tokens (10%)');
    expect(view.fill).toBeCloseTo(10, 1);
    expect(view.level).toBe('ok');
    expect(view.title).toContain('Context window: 131,072 tokens');
    expect(view.title).toContain('no token limit is sent');
  });

  it('warns from 80 percent and when the reply no longer fits', () => {
    expect(describeContext(usage({ promptTokens: 110000 })).level).toBe('high');
    expect(describeContext(usage({ promptTokens: 130000 })).level).toBe('full');
  });

  it('caps the bar at the full width and names dropped messages and the server count', () => {
    const view = describeContext(usage({ promptTokens: 200000, droppedMessages: 3, lastPromptTokens: 120345, replyLimited: true }));
    expect(view.fill).toBe(100);
    expect(view.title).toContain('3 oldest messages do not fit and are left out');
    expect(view.title).toContain('The server counted 120,345 for the last reply');
    expect(view.title).toContain('(the token limit)');
  });

  it('does not divide by a missing window', () => {
    expect(describeContext(usage({ contextTokens: 0 })).fill).toBe(0);
  });
});
