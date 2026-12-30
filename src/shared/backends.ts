import type { Sampler } from './sampler';

export type BackendType = 'openai' | 'anthropic' | 'gemini' | 'kobold' | 'horde';

export interface BackendInfo {
  label: string;
  url: string;
  // The app writes the prompt with the instruct template.
  template: boolean;
  temperature: boolean;
  // Sampler settings the service takes; 'all' sends every one.
  samplers: 'all' | (keyof Sampler)[];
  hint: string;
}

export const BACKENDS: Record<BackendType, BackendInfo> = {
  openai: { label: 'OpenAI compatible', url: 'http://localhost:1234/v1', template: false, temperature: true, samplers: 'all', hint: '' },
  anthropic: {
    label: 'Anthropic',
    url: 'https://api.anthropic.com',
    template: false,
    temperature: false,
    samplers: [],
    hint: 'Temperature and sampling settings are not sent: the current API rejects them.',
  },
  gemini: {
    label: 'Google Gemini',
    url: 'https://generativelanguage.googleapis.com',
    template: false,
    temperature: true,
    samplers: ['topP', 'topK', 'seed', 'presencePenalty', 'frequencyPenalty'],
    hint: 'Sends temperature, top P, top K, seed and the presence and frequency penalties. Gemini 3.6 Flash and newer ignore temperature, top P and top K.',
  },
  kobold: {
    label: 'KoboldCpp',
    url: 'http://localhost:5001',
    template: true,
    temperature: true,
    samplers: ['topP', 'topK', 'minP', 'typicalP', 'repetitionPenalty', 'seed', 'mirostat', 'mirostatTau', 'mirostatEta', 'logitBias'],
    hint: 'The frequency and presence penalties are not sent. The API key is the server password, if it has one.',
  },
  horde: {
    label: 'AI Horde',
    url: 'https://aihorde.net/api',
    template: true,
    temperature: true,
    samplers: ['topP', 'topK', 'minP', 'typicalP', 'repetitionPenalty'],
    hint: 'Volunteer workers read your prompts. No streaming and no images. Sends temperature, top P, top K, min P, typical P and repetition penalty. Without a key requests are anonymous and wait longest.',
  },
};

export const cleanBackend = (value: unknown): BackendType => (typeof value === 'string' && Object.hasOwn(BACKENDS, value) ? (value as BackendType) : 'openai');

export function supportedSampler(backend: BackendType | undefined, sampler: Sampler): Sampler {
  const { samplers } = BACKENDS[cleanBackend(backend)];
  if (samplers === 'all') return sampler;
  return Object.fromEntries(Object.entries(sampler).filter(([key]) => samplers.includes(key as keyof Sampler)));
}
