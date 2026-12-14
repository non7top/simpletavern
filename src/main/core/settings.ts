import { CORE_LIMIT_DEFAULTS } from '../../shared/limits';
import type { Settings } from '../../shared/types';
import type { Store } from './store';

export const DEFAULT_SETTINGS: Settings = {
  baseUrl: 'http://localhost:1234/v1',
  apiKey: '',
  model: '',
  backgroundModel: '',
  contextTokens: 0,
  userName: 'Anon',
  thinking: 'default',
  imageUrl: 'http://localhost:7801',
  imageModel: '',
  imagePromptStyle: 'auto',
  imagePromptCustom: '',
  ignoreCharacterLimits: true,
  hideImages: false,
  ...CORE_LIMIT_DEFAULTS,
  addonsEnabled: {},
  addonSettings: {},
};

export class SettingsService {
  private cache: Settings | null = null;

  // `tolerateReadErrors` is for a damaged library opened read-only: unreadable settings fall back to the defaults instead of stopping the app.
  constructor(
    private store: Store,
    private tolerateReadErrors = false,
  ) {}

  get(): Settings {
    if (!this.cache) {
      let saved: string | undefined;
      try {
        saved = this.store.getKv('settings');
      } catch (error) {
        if (!this.tolerateReadErrors) throw error;
        return { ...DEFAULT_SETTINGS };
      }
      this.cache = { ...DEFAULT_SETTINGS, ...(saved ? (JSON.parse(saved) as Partial<Settings>) : {}) };
    }
    return this.cache;
  }

  save(patch: Partial<Settings>): Settings {
    const current = this.get();
    const next: Settings = {
      ...current,
      ...patch,
      addonsEnabled: { ...current.addonsEnabled, ...patch.addonsEnabled },
      addonSettings: { ...current.addonSettings, ...patch.addonSettings },
    };
    this.store.setKv('settings', JSON.stringify(next));
    this.cache = next;
    return next;
  }

  reset(store: Store): void {
    this.store = store;
    this.cache = null;
  }
}
