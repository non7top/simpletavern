import { type LlmConfig, listModels } from './llm';
import type { SettingsService } from './settings';

const FALLBACK_CONTEXT = 8192;
const CACHE_MS = 30_000;

// Context window in tokens: the user's override, else what the server reports for the model.
export class ContextInfo {
  private cached: { at: number; models: Awaited<ReturnType<typeof listModels>> } | null = null;

  constructor(
    private settings: SettingsService,
    private fetchImpl: typeof fetch = fetch,
  ) {}

  config(): LlmConfig {
    const { backend, baseUrl, apiKey, mode, instruct } = this.settings.get();
    return { backend, baseUrl, apiKey, mode, instruct };
  }

  async models() {
    if (!this.cached || Date.now() - this.cached.at > CACHE_MS) {
      this.cached = { at: Date.now(), models: await listModels(this.config(), this.fetchImpl) };
    }
    return this.cached.models;
  }

  async tokens(model: string): Promise<number> {
    const override = this.settings.get().contextTokens;
    if (override > 0) return override;
    try {
      const found = (await this.models()).find((candidate) => candidate.key === model);
      return found?.contextLength ?? FALLBACK_CONTEXT;
    } catch {
      return FALLBACK_CONTEXT;
    }
  }

  // The model to use when none is chosen: the first one the server has loaded.
  async loadedModel(): Promise<string | null> {
    try {
      const loaded = (await this.models()).find((model) => model.loaded && model.type === 'llm');
      return loaded?.key ?? null;
    } catch {
      return null;
    }
  }

  forget(): void {
    this.cached = null;
  }
}
