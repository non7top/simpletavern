import { describe, expect, it, vi } from 'vitest';
import type { AddonContext, PromptContext } from '../../main/addons/api';
import type { Message } from '../../shared/types';
import type { EmbeddingService } from '../embeddings';
import { recall } from './index';

function setup(service: Partial<EmbeddingService> | undefined, settings: Record<string, number> = {}) {
  const context = {
    settings: { get: (defaults: object) => ({ ...defaults, ...settings }) },
    services: { use: () => service },
  } as unknown as AddonContext;
  const hooks = recall.register(context) ?? {};
  const prompt = (ids: number[]) =>
    ({ thread: { id: 7 }, messages: ids.map((id) => ({ id, message: `message ${id}`, hiddenFrom: [] }) as unknown as Message), contextTokens: 8192 }) as unknown as PromptContext;
  return { hooks, prompt };
}

describe('recall addon', () => {
  const hit = (itemId: string, text: string) => ({ source: 'message', itemId, chunk: 0, chatId: 7, title: '', text, score: 0.8 });

  it('adds old messages of this chat from the index, leaving out the newest ones that are still in the prompt', async () => {
    const search = vi.fn(async () => [hit('3', 'Ada: The key is in the well.'), hit('30', 'Sam: still in the prompt')]);
    const { hooks, prompt } = setup({ available: () => true, indexed: () => 40, search } as unknown as EmbeddingService, { skipRecent: 2 });
    const sections = await hooks.promptSections?.(prompt([1, 2, 29, 30]));
    expect(sections).toEqual([{ id: 'recall:messages', text: 'Earlier in this chat:\n- Ada: The key is in the well.', position: 'system', priority: 46 }]);
    expect(search).toHaveBeenCalledWith(expect.stringContaining('message 30'), expect.objectContaining({ sources: ['message'], chatId: 7, min: 0.4 }));
  });

  it('does nothing without a model, without an index, or without the embeddings addon', async () => {
    const search = vi.fn(async () => []);
    expect(await setup({ available: () => false, indexed: () => 5, search } as unknown as EmbeddingService).hooks.promptSections?.(setup(undefined).prompt([1]))).toEqual([]);
    expect(await setup({ available: () => true, indexed: () => 0, search } as unknown as EmbeddingService).hooks.promptSections?.(setup(undefined).prompt([1]))).toEqual([]);
    expect(await setup(undefined).hooks.promptSections?.(setup(undefined).prompt([1]))).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});
