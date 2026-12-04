import type { AddonModule } from '../../main/addons/api';
import { estimateTokens } from '../../main/core/tokens';
import { entriesForThread, matchEntries, parseLore } from './logic';

export const DEFAULTS = { scanMessages: 6, maxTokens: 800 };

export const lorebook: AddonModule = {
  manifest: {
    id: 'lorebook',
    name: 'Lorebook',
    description: 'Adds lore entries to the prompt when their trigger words appear in the recent messages.',
    version: '1.0.0',
    apiVersion: 1,
    defaultEnabled: true,
  },
  register(context) {
    const entries = () => context.store.rawRows('lore').flatMap(({ row }) => parseLore(row) ?? []);
    const used = new Map<number, number[]>();

    context.ipc.handle('stats', () => ({ entries: entries().length }));
    context.ipc.handle('byIds', (args) => {
      const ids = new Set((args as { ids: number[] }).ids);
      return entries()
        .filter((entry) => ids.has(entry.id))
        .map((entry) => ({ id: entry.id, text: entry.text }));
    });

    return {
      promptSections: (prompt) => {
        const settings = context.settings.get(DEFAULTS);
        const available = entriesForThread(entries(), prompt.thread, prompt.character);
        const recent = prompt.messages
          .slice(-settings.scanMessages)
          .map((message) => message.message)
          .join('\n');
        const chosen: typeof available = [];
        let tokens = 0;
        for (const entry of matchEntries(available, recent)) {
          tokens += estimateTokens(entry.text);
          if (tokens > settings.maxTokens) break;
          chosen.push(entry);
        }
        used.set(prompt.thread.id, chosen.map((entry) => entry.id));
        if (!chosen.length) return [];
        return [
          {
            id: 'lorebook:entries',
            text: `Relevant background information:\n${chosen.map((entry) => `- ${entry.text}`).join('\n')}`,
            position: 'system',
            priority: 40,
          },
        ];
      },
      afterGenerate: (event) => {
        const ids = used.get(event.threadId);
        const message = context.store.getMessage(event.messageId);
        if (!ids || !message) return;
        message.loreIdsUsed = ids;
        context.store.saveMessage(message);
      },
    };
  },
};
