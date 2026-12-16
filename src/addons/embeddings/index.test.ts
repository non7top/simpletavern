import { describe, expect, it, vi } from 'vitest';
import type { AddonContext } from '../../main/addons/api';
import { memoryStore } from '../../test/fixture';
import { type EmbeddingService, embeddings } from './index';

function setup(model = 'embed-small') {
  const store = memoryStore();
  const embed = vi.fn(async (_model: string, input: string[]) => input.map((text) => [text.length, 1]));
  const handlers = new Map<string, () => unknown>();
  let service: EmbeddingService | undefined;
  const context = {
    store,
    settings: { get: (defaults: object) => ({ ...defaults, model }) },
    llm: { embed },
    migrate: (statements: string[]) => statements.forEach((statement) => store.db.exec(statement)),
    services: { provide: (_name: string, implementation: unknown) => void (service = implementation as EmbeddingService) },
    ipc: { handle: (verb: string, handler: () => unknown) => void handlers.set(verb, handler) },
  } as unknown as AddonContext;
  embeddings.register(context);
  if (!service) throw new Error('service not provided');
  return { service, embed, handlers };
}

describe('embeddings addon', () => {
  it('asks the server only for texts it has not seen, in order, and keeps duplicates in one request', async () => {
    const { service, embed } = setup();
    expect(await service.embed(['aa', 'b', 'aa'])).toEqual([[2, 1], [1, 1], [2, 1]]);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0][1]).toEqual(['aa', 'b']);
    expect(await service.embed(['b', 'ccc'])).toEqual([[1, 1], [3, 1]]);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(embed.mock.calls[1][1]).toEqual(['ccc']);
  });

  it('batches big requests and rejects a reply with the wrong number of vectors', async () => {
    const { service, embed } = setup();
    await service.embed(Array.from({ length: 70 }, (_, index) => `text ${index}`));
    expect(embed.mock.calls.map((call) => call[1].length)).toEqual([32, 32, 6]);
    embed.mockResolvedValueOnce([[1]]);
    await expect(service.embed(['new one', 'new two'])).rejects.toThrow(/1 vectors for 2 texts/);
  });

  it('is unavailable and refuses to embed until a model is named', async () => {
    const { service, embed } = setup('  ');
    expect(service.available()).toBe(false);
    await expect(service.embed(['x'])).rejects.toThrow(/No embedding model/);
    expect(embed).not.toHaveBeenCalled();
  });

  it('counts the stored vectors, clears them on request and can test the model', async () => {
    const { service, handlers } = setup();
    await service.embed(['x']);
    expect(handlers.get('stats')?.()).toEqual({ vectors: 1 });
    handlers.get('clear')?.();
    expect(handlers.get('stats')?.()).toEqual({ vectors: 0 });
    expect(await (handlers.get('test') as () => Promise<unknown>)()).toEqual({ dimensions: 2 });
  });
});
