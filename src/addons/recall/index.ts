import type { AddonModule } from '../../main/addons/api';
import { limitOr, RECALL_LIMIT_DEFAULTS } from '../../shared/limits';
import type { EmbeddingService } from '../embeddings';
import { pickRecall } from './logic';

export const DEFAULTS = { ...RECALL_LIMIT_DEFAULTS };
const QUERY_MESSAGES = 3;
const QUERY_CHARS = 1500;

export const recall: AddonModule = {
  manifest: {
    id: 'recall',
    name: 'Recall',
    description: 'Adds earlier messages of the chat that are close in meaning to the latest ones, found in the search index. Needs the embeddings addon with a model.',
    version: '1.0.0',
    apiVersion: 1,
    requires: ['embeddings'],
    defaultEnabled: false,
  },
  register(context) {
    return {
      promptSections: async (prompt) => {
        const service = context.services.use<EmbeddingService>('embeddings');
        if (!service?.available() || service.indexed('message') === 0) return [];
        const settings = context.settings.get(DEFAULTS);
        const query = prompt.messages
          .filter((message) => !message.hiddenFrom?.includes('ai') && (message.message ?? '').trim() !== '')
          .slice(-QUERY_MESSAGES)
          .map((message) => message.message.trim())
          .join('\n')
          .slice(-QUERY_CHARS);
        if (!query) return [];
        const keep = limitOr(settings.skipRecent, RECALL_LIMIT_DEFAULTS.skipRecent);
        const skip = new Set((keep > 0 ? prompt.messages.slice(-keep) : []).map((message) => String(message.id)));
        const limit = limitOr(settings.maxMessages, RECALL_LIMIT_DEFAULTS.maxMessages);
        const hits = await service.search(query, {
          sources: ['message'],
          chatId: prompt.thread.id,
          limit: limit + skip.size,
          min: limitOr(settings.minSimilarity, RECALL_LIMIT_DEFAULTS.minSimilarity),
        });
        const budget = Math.min(limitOr(settings.maxTokens, RECALL_LIMIT_DEFAULTS.maxTokens), Math.floor(prompt.contextTokens / 8));
        const picked = pickRecall(hits.map((hit) => ({ itemId: hit.itemId, text: hit.text, score: hit.score })), skip, { limit, tokens: budget });
        if (!picked.length) return [];
        return [{ id: 'recall:messages', text: `Earlier in this chat:\n${picked.map((hit) => `- ${hit.text}`).join('\n')}`, position: 'system', priority: 46 }];
      },
    };
  },
};
