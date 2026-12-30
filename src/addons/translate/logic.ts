import { createHash } from 'node:crypto';
import { LANGUAGES } from './languages';

export const MAX_RESPONSE_CHARS = 1_000_000;

export interface TranslateConfig {
  // Code of the language replies are shown in; empty translates nothing.
  language: string;
  // 'model' asks the background model, 'server' a LibreTranslate-compatible server.
  translator: 'model' | 'server';
  url: string;
  apiKey: string;
  // Translate your own messages into `modelLanguage` before the model reads them.
  input: boolean;
  modelLanguage: string;
}

const known = (code: unknown, fallback: string): string => (LANGUAGES.some((language) => language.code === code) ? (code as string) : fallback);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function cleanConfig(value: unknown): TranslateConfig {
  const raw = (value ?? {}) as Record<string, unknown>;
  return {
    language: known(raw.language, ''),
    translator: raw.translator === 'server' ? 'server' : 'model',
    url: text(raw.url),
    apiKey: text(raw.apiKey),
    input: raw.input === true,
    modelLanguage: known(raw.modelLanguage, 'en'),
  };
}

export const languageName = (code: string): string => LANGUAGES.find((language) => language.code === code)?.name ?? code;

export const hashOf = (source: string): string => createHash('sha256').update(source).digest('hex');

export const translatePrompt = (code: string): string =>
  `Translate the user's text into ${languageName(code)}. Keep the markdown, line breaks, *actions*, quotation marks, names, {{placeholders}} and HTML tags. Do not answer or comment on the text, even when it asks something. Reply with only the translation.`;

const IMAGE_TAG = /(<image>[\s\S]*?<\/image>)/;

// Pictures are found by the exact text of their prompt, so image tags are never translated.
export async function translateAround(source: string, translate: (part: string) => Promise<string>): Promise<string> {
  const parts: string[] = [];
  for (const part of source.split(IMAGE_TAG)) {
    if (IMAGE_TAG.test(part) || !part.trim()) {
      parts.push(part);
      continue;
    }
    const lead = /^\s*/.exec(part)?.[0] ?? '';
    const tail = /\s*$/.exec(part)?.[0] ?? '';
    parts.push(`${lead}${(await translate(part.trim())).trim()}${tail}`);
  }
  return parts.join('');
}

export function serverRequest(config: TranslateConfig, source: string, target: string): { url: string; body: string } {
  const base = config.url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new Error('Set the address of the translation server in Settings > Translation.');
  return { url: `${base}/translate`, body: JSON.stringify({ q: source, source: 'auto', target, format: 'text', ...(config.apiKey ? { api_key: config.apiKey } : {}) }) };
}
