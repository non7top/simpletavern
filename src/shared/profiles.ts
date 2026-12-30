import { type BackendType, cleanBackend } from './backends';
import { cleanTemplate, type InstructTemplate } from './instruct';

// The connection fields of Settings that a saved profile switches as one.
export interface ConnectionProfile {
  backend: BackendType;
  baseUrl: string;
  apiKey: string;
  model: string;
  backgroundModel: string;
  contextTokens: number;
  mode: 'chat' | 'text';
  instruct: InstructTemplate;
}

interface ProfileSource {
  backend?: BackendType;
  baseUrl: string;
  apiKey: string;
  model: string;
  backgroundModel: string;
  contextTokens: number;
  mode: 'chat' | 'text';
  instruct: InstructTemplate;
}

export const profileOf = (settings: ProfileSource): ConnectionProfile => ({
  backend: cleanBackend(settings.backend),
  baseUrl: settings.baseUrl,
  apiKey: settings.apiKey,
  model: settings.model,
  backgroundModel: settings.backgroundModel,
  contextTokens: settings.contextTokens,
  mode: settings.mode,
  instruct: settings.instruct,
});

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function cleanProfile(value: unknown): ConnectionProfile {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const tokens = typeof source.contextTokens === 'number' && Number.isFinite(source.contextTokens) && source.contextTokens >= 0 ? Math.floor(source.contextTokens) : 0;
  return {
    backend: cleanBackend(source.backend),
    baseUrl: text(source.baseUrl),
    apiKey: text(source.apiKey),
    model: text(source.model),
    backgroundModel: text(source.backgroundModel),
    contextTokens: tokens,
    mode: source.mode === 'text' ? 'text' : 'chat',
    instruct: cleanTemplate(source.instruct),
  };
}

export function cleanProfiles(value: unknown): Record<string, ConnectionProfile> {
  if (!value || typeof value !== 'object') return {};
  const entries = Object.entries(value as Record<string, unknown>).filter(([name]) => name.trim() !== '');
  return Object.fromEntries(entries.map(([name, profile]) => [name, cleanProfile(profile)]));
}

// The name of the saved profile whose values equal the current connection settings, if any.
export function matchingProfile(settings: ProfileSource, profiles: Record<string, ConnectionProfile>): string | null {
  const current = JSON.stringify(cleanProfile(profileOf(settings)));
  return Object.keys(profiles).find((name) => JSON.stringify(cleanProfile(profiles[name])) === current) ?? null;
}
