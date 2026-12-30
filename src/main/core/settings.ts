import { cleanBackend } from '../../shared/backends';
import { cleanAppearance, DEFAULT_APPEARANCE } from '../../shared/appearance';
import { CORE_LIMIT_DEFAULTS } from '../../shared/limits';
import { cleanTemplate, DEFAULT_INSTRUCT_PRESET, INSTRUCT_PRESETS } from '../../shared/instruct';
import { cleanHotkeys } from '../../shared/hotkeys';
import { cleanQuickReplies } from '../../shared/quickReplies';
import { cleanLibrary } from '../../shared/personas';
import { cleanProfiles } from '../../shared/profiles';
import { cleanScripts } from '../../shared/regexScripts';
import { cleanLayout, cleanLayouts, EMPTY_LAYOUT } from '../../shared/promptLayout';
import { cleanSampler, type Sampler } from '../../shared/sampler';
import type { Settings } from '../../shared/types';
import type { Store } from './store';

export const DEFAULT_SETTINGS: Settings = {
  backend: 'openai',
  baseUrl: 'http://localhost:1234/v1',
  apiKey: '',
  model: '',
  backgroundModel: '',
  mode: 'chat',
  instruct: INSTRUCT_PRESETS[DEFAULT_INSTRUCT_PRESET],
  profiles: {},
  contextTokens: 0,
  userName: 'Anon',
  thinking: 'default',
  sampler: {},
  samplerPresets: {},
  promptLayout: EMPTY_LAYOUT,
  promptPresets: {},
  personas: [],
  defaultPersonaId: '',
  personaByCharacter: {},
  regexScripts: [],
  imageUrl: 'http://localhost:7801',
  imageModel: '',
  imagePromptStyle: 'auto',
  imagePromptCustom: '',
  ignoreCharacterLimits: true,
  hideImages: false,
  imageAttachMode: 'send',
  appearance: DEFAULT_APPEARANCE,
  quickReplies: [],
  hotkeys: {},
  ...CORE_LIMIT_DEFAULTS,
  addonsEnabled: {},
  addonSettings: {},
};

function cleanPresets(value: unknown): Record<string, Sampler> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([name]) => name.trim() !== '').map(([name, sampler]) => [name, cleanSampler(sampler)]));
}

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
      // Profiles saved before connection types must still switch the type.
      this.cache.profiles = cleanProfiles(this.cache.profiles);
    }
    return this.cache;
  }

  save(patch: Partial<Settings>): Settings {
    const current = this.get();
    const next: Settings = {
      ...current,
      ...patch,
      backend: patch.backend === undefined ? current.backend : cleanBackend(patch.backend),
      mode: patch.mode === undefined ? current.mode : patch.mode === 'text' ? 'text' : 'chat',
      instruct: patch.instruct === undefined ? current.instruct : cleanTemplate(patch.instruct),
      profiles: patch.profiles === undefined ? current.profiles : cleanProfiles(patch.profiles),
      sampler: patch.sampler === undefined ? current.sampler : cleanSampler(patch.sampler),
      samplerPresets: patch.samplerPresets === undefined ? current.samplerPresets : cleanPresets(patch.samplerPresets),
      promptLayout: patch.promptLayout === undefined ? current.promptLayout : cleanLayout(patch.promptLayout),
      promptPresets: patch.promptPresets === undefined ? current.promptPresets : cleanLayouts(patch.promptPresets),
      ...(patch.personas === undefined && patch.defaultPersonaId === undefined && patch.personaByCharacter === undefined
        ? {}
        : cleanLibrary({ personas: patch.personas ?? current.personas, defaultPersonaId: patch.defaultPersonaId ?? current.defaultPersonaId, personaByCharacter: patch.personaByCharacter ?? current.personaByCharacter })),
      regexScripts: patch.regexScripts === undefined ? current.regexScripts : cleanScripts(patch.regexScripts),
      appearance: patch.appearance === undefined ? current.appearance : cleanAppearance(patch.appearance),
      quickReplies: patch.quickReplies === undefined ? current.quickReplies : cleanQuickReplies(patch.quickReplies),
      hotkeys: patch.hotkeys === undefined ? current.hotkeys : cleanHotkeys(patch.hotkeys),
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
