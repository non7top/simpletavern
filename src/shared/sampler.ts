// Sampling settings sent with a chat request. A missing value is not sent, so the server keeps its own default.
export interface Sampler {
  topP?: number;
  topK?: number;
  minP?: number;
  repetitionPenalty?: number;
  frequencyPenalty?: number;
  presencePenalty?: number;
  seed?: number;
  typicalP?: number;
  mirostat?: number;
  mirostatTau?: number;
  mirostatEta?: number;
  cfgScale?: number;
  negativePrompt?: string;
  bannedStrings?: string[];
  // Token id or word to bias, sent as logit_bias. Only llama.cpp turns a word into token ids itself.
  logitBias?: Record<string, number>;
}

export const BIAS_MIN = -100;
export const BIAS_MAX = 100;
export const BIAS_TOKENS_MAX = 300;

export interface SamplerField {
  key: Exclude<keyof Sampler, 'logitBias' | 'negativePrompt' | 'bannedStrings'>;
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
  { key: 'typicalP', body: 'typical_p', label: 'Typical P', hint: 'Locally typical sampling. 1 turns it off. Documented by llama.cpp servers; LM Studio does not list it for chat requests.', min: 0, max: 1, step: 0.01, integer: false },
  { key: 'mirostat', body: 'mirostat', label: 'Mirostat mode', hint: '0 off, 1 or 2 keeps the surprise of the text steady. Sent as mirostat (llama.cpp) and mirostat_mode (KoboldCpp, text-generation-webui). LM Studio does not list either.', min: 0, max: 2, step: 1, integer: true },
  { key: 'mirostatTau', body: 'mirostat_tau', label: 'Mirostat tau', hint: 'The target surprise. llama.cpp defaults to 5.', min: 0, max: 20, step: 0.1, integer: false },
  { key: 'mirostatEta', body: 'mirostat_eta', label: 'Mirostat eta', hint: 'How fast Mirostat adjusts. llama.cpp defaults to 0.1.', min: 0, max: 1, step: 0.01, integer: false },
  { key: 'cfgScale', body: 'guidance_scale', label: 'CFG scale', hint: 'Classifier-free guidance; 1 is off. Sent as guidance_scale: read by KoboldCpp, and by text-generation-webui with its Transformers and ExLlamav3_HF loaders. llama.cpp, LM Studio and TabbyAPI do not list it.', min: 0, max: 10, step: 0.05, integer: false },
];

const inRange = (bias: unknown): boolean => typeof bias === 'number' && Number.isFinite(bias) && bias >= BIAS_MIN && bias <= BIAS_MAX;

// Lines of `token id or word=bias`, and back. A space before a word is part of it. Bad lines are skipped.
export function parseBias(text: string): Record<string, number> {
  const entries: [string, number][] = [];
  for (const line of text.split(/\r?\n/)) {
    const at = line.lastIndexOf('=');
    if (at < 0) continue;
    const word = line.slice(0, at).trimEnd();
    const number = line.slice(at + 1).trim();
    if (word && number !== '' && inRange(Number(number))) entries.push([/^\d+$/.test(word.trim()) ? word.trim() : word, Number(number)]);
  }
  return Object.fromEntries(entries);
}

export const formatBias = (bias: Record<string, number> | undefined): string =>
  Object.entries(bias ?? {})
    .map(([token, value]) => `${token}=${value}`)
    .join('\n');

function cleanBias(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>).filter(([token, bias]) => token.trim() !== '' && inRange(bias));
  return Object.fromEntries(entries.slice(0, BIAS_TOKENS_MAX) as [string, number][]);
}

// One string per line; spaces are part of a string, blank lines are not.
export const parseBanned = (text: string): string[] => text.split(/\r?\n/).filter((line) => line.trim() !== '');

// Only known fields with a usable value survive; anything else is dropped.
export function cleanSampler(value: unknown): Sampler {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const clean: Sampler = {};
  for (const field of SAMPLER_FIELDS) {
    const raw = source[field.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const number = field.integer ? Math.round(raw) : raw;
    if (number >= field.min && number <= field.max) clean[field.key] = number;
  }
  const bias = cleanBias(source.logitBias);
  if (Object.keys(bias).length) clean.logitBias = bias;
  if (typeof source.negativePrompt === 'string' && source.negativePrompt.trim() !== '') clean.negativePrompt = source.negativePrompt;
  const banned = Array.isArray(source.bannedStrings) ? source.bannedStrings.filter((item): item is string => typeof item === 'string' && item.trim() !== '') : [];
  if (banned.length) clean.bannedStrings = banned;
  return clean;
}

// A value in `override` replaces the one in `base`; a field missing from `override` keeps the base value.
export const mergeSamplers = (base: Sampler | undefined, override: Sampler | undefined): Sampler => ({ ...cleanSampler(base), ...cleanSampler(override) });

type BodyValue = number | string | string[] | Record<string, number>;

// The request body fields of a sampler.
export function samplerBody(sampler: Sampler | undefined): Record<string, BodyValue> {
  const clean = cleanSampler(sampler);
  const body: Record<string, BodyValue> = {};
  for (const field of SAMPLER_FIELDS) {
    const value = clean[field.key];
    if (value !== undefined) body[field.body] = value;
  }
  // KoboldCpp's OpenAI endpoints overwrite mirostat with mirostat_mode, and text-generation-webui only knows the latter.
  if (clean.mirostat !== undefined) body.mirostat_mode = clean.mirostat;
  if (clean.logitBias) body.logit_bias = clean.logitBias;
  if (clean.negativePrompt) body.negative_prompt = clean.negativePrompt;
  if (clean.bannedStrings) body.banned_strings = clean.bannedStrings;
  return body;
}

// What is kept with a reply about the sampler: the numbers, and the size of the token bias, banned list and negative prompt.
export function samplerInfo(sampler: Sampler | undefined): Record<string, number> {
  const info: Record<string, number> = {};
  for (const [name, value] of Object.entries(samplerBody(sampler))) {
    if (name === 'mirostat_mode') continue;
    if (typeof value === 'number') info[name] = value;
    else if (typeof value === 'string') info[`${name}_chars`] = value.length;
    else if (Array.isArray(value)) info[`${name}_count`] = value.length;
    else info[`${name}_entries`] = Object.keys(value).length;
  }
  return info;
}

export function describeSampler(sampler: Sampler | undefined): string {
  const parts = Object.entries(samplerInfo(sampler)).map(([name, value]) => `${name} ${value}`);
  return parts.length ? parts.join(', ') : 'none (server defaults)';
}
