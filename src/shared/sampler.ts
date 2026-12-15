// Sampling settings sent with a chat request. A missing value is not sent, so the server keeps its own default.
export interface Sampler {
  topP?: number;
  topK?: number;
  minP?: number;
  repetitionPenalty?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
}

export interface SamplerField {
  key: keyof Sampler;
  // Name of the field in the request body.
  body: string;
  label: string;
  hint: string;
  min: number;
  max: number;
  step: number;
  integer: boolean;
}

export const SAMPLER_FIELDS: SamplerField[] = [
  { key: 'topP', body: 'top_p', label: 'Top P', hint: 'Keeps the smallest set of words whose chances add up to this. 1 keeps all.', min: 0, max: 1, step: 0.01, integer: false },
  { key: 'topK', body: 'top_k', label: 'Top K', hint: 'Only the K most likely words are considered. 0 turns it off on most servers.', min: 0, max: 1000, step: 1, integer: true },
  { key: 'minP', body: 'min_p', label: 'Min P', hint: 'Drops words less than this share as likely as the best one.', min: 0, max: 1, step: 0.01, integer: false },
  { key: 'repetitionPenalty', body: 'repeat_penalty', label: 'Repetition penalty', hint: 'Above 1 makes repeating recent words less likely. Sent as repeat_penalty.', min: 0, max: 3, step: 0.01, integer: false },
  { key: 'frequencyPenalty', body: 'frequency_penalty', label: 'Frequency penalty', hint: 'Lowers the chance of words in proportion to how often they appeared.', min: -2, max: 2, step: 0.01, integer: false },
  { key: 'presencePenalty', body: 'presence_penalty', label: 'Presence penalty', hint: 'Lowers the chance of any word that appeared at all.', min: -2, max: 2, step: 0.01, integer: false },
  { key: 'seed', body: 'seed', label: 'Seed', hint: 'The same seed and prompt give the same reply on servers that support it.', min: 0, max: 2147483647, step: 1, integer: true },
];

// Only known fields with a number in range survive; anything else is dropped.
export function cleanSampler(value: unknown): Sampler {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const clean: Sampler = {};
  for (const field of SAMPLER_FIELDS) {
    const raw = source[field.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const number = field.integer ? Math.round(raw) : raw;
    if (number >= field.min && number <= field.max) clean[field.key] = number;
  }
  return clean;
}

// A value in `override` replaces the one in `base`; a field missing from `override` keeps the base value.
export const mergeSamplers = (base: Sampler | undefined, override: Sampler | undefined): Sampler => ({ ...cleanSampler(base), ...cleanSampler(override) });

// The request body fields of a sampler.
export function samplerBody(sampler: Sampler | undefined): Record<string, number> {
  const clean = cleanSampler(sampler);
  const body: Record<string, number> = {};
  for (const field of SAMPLER_FIELDS) {
    const value = clean[field.key];
    if (value !== undefined) body[field.body] = value;
  }
  return body;
}

export function describeSampler(sampler: Sampler | undefined): string {
  const body = samplerBody(sampler);
  const parts = Object.entries(body).map(([name, value]) => `${name} ${value}`);
  return parts.length ? parts.join(', ') : 'none (server defaults)';
}
