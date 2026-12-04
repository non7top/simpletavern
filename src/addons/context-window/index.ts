import type { AddonModule, HistoryMessage } from '../../main/addons/api';

// Keeps the newest messages that fit the budget, always at least the newest one.
export function fitSliding(history: HistoryMessage[], budgetTokens: number): HistoryMessage[] {
  const kept: HistoryMessage[] = [];
  let used = 0;
  for (let index = history.length - 1; index >= 0; index--) {
    const message = history[index];
    if (kept.length > 0 && used + message.tokens > budgetTokens) break;
    kept.unshift(message);
    used += message.tokens;
  }
  return kept;
}

export const contextWindow: AddonModule = {
  manifest: {
    id: 'context-window',
    name: 'Context window',
    description: 'Drops the oldest messages when the history does not fit the model context.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
    canDisable: false,
  },
  register: () => ({ contextFit: (_context, history, budget) => fitSliding(history, budget) }),
};
