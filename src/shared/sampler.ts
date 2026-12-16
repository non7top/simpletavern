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
  // Token id to bias, sent as logit_bias. A word has to be turned into token ids with the model's own tokenizer first.
  logitBias?: Record<string, number>;
}

export const BIAS_MIN = -100;
export const BIAS_MAX = 100;
export const BIAS_TOKENS_MAX = 300;

export interface SamplerField {
  key: Exclude<keyof Sampler, 'logitBias'>;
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
  { key: 'mirostat', body: 'mirostat', label: 'Mirostat mode', hint: '0 off, 1 or 2 keeps the surprise of the text steady. Documented by llama.cpp servers; LM Studio does not list it for chat requests.', min: 0, max: 2, step: 1, integer: true },
  { key: 'mirostatTau', body: 'mirostat_tau', label: 'Mirostat tau', hint: 'The target surprise. llama.cpp defaults to 5.', min: 0, max: 20, step: 0.1, integer: false },
  { key: 'mirostatEta', body: 'mirostat_eta', label: 'Mirostat eta', hint: 'How fast Mirostat adjusts. llama.cpp defaults to 0.1.', min: 0, max: 1, step: 0.01, integer: false },
];

// Lines of `token id=bias`, and back. Bad lines are skipped.
export function parseBias(text: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at < 0) continue;
    const token = line.slice(0, at).trim();
    const bias = Number(line.slice(at + 1).trim());
    if (/^\d+$/.test(token) && line.slice(at + 1).trim() !== '' && Number.isFinite(bias) && bias >= BIAS_MIN && bias <= BIAS_MAX) result[token] = bias;
  }
  return result;
}

export const formatBias = (bias: Record<string, number> | undefined): string =>
  Object.entries(bias ?? {})
    .map(([token, value]) => `${token}=${value}`)
    .join('\n');

function cleanBias(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const entries = Object.entries(value as Record<string, unknown>).filter(([token, bias]) => /^\d+$/.test(token) && typeof bias === 'number' && Number.isFinite(bias) && bias >= BIAS_MIN && bias <= BIAS_MAX);
  return Object.fromEntries(entries.slice(0, BIAS_TOKENS_MAX) as [string, number][]);
}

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
  const bias = cleanBias(source.logitBias);
  if (Object.keys(bias).length) clean.logitBias = bias;
  return clean;
}

// A value in `override` replaces the one in `base`; a field missing from `override` keeps the base value.
export const mergeSamplers = (base: Sampler | undefined, override: Sampler | undefined): Sampler => ({ ...cleanSampler(base), ...cleanSampler(override) });

// The request body fields of a sampler.
export function samplerBody(sampler: Sampler | undefined): Record<string, number | Record<string, number>> {
  const clean = cleanSampler(sampler);
  const body: Record<string, number | Record<string, number>> = {};
  for (const field of SAMPLER_FIELDS) {
    const value = clean[field.key];
    if (value !== undefined) body[field.body] = value;
  }
  if (clean.logitBias) body.logit_bias = clean.logitBias;
  return body;
}

// What is kept with a reply about the sampler: the numbers, and how many tokens had a bias.
export function samplerInfo(sampler: Sampler | undefined): Record<string, number> {
  const info: Record<string, number> = {};
  for (const [name, value] of Object.entries(samplerBody(sampler))) info[name === 'logit_bias' ? 'logit_bias_tokens' : name] = typeof value === 'number' ? value : Object.keys(value).length;
  return info;
}

export function describeSampler(sampler: Sampler | undefined): string {
  const parts = Object.entries(samplerInfo(sampler)).map(([name, value]) => `${name} ${value}`);
  return parts.length ? parts.join(', ') : 'none (server defaults)';
}
