import type { ModelInfo } from '../../../shared/types';
import { createSseParser } from '../sse';
import { type ChatMeta, type ChatMsg, type ChatRequest, type Fetch, LlmError } from './types';

export const trimSlash = (text: string) => text.replace(/\/+$/, '');

export async function readSse(response: Response, onData: (data: string) => void): Promise<void> {
  if (!response.body) throw new LlmError('The server sent no response body');
  const parser = createSseParser(onData);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.end();
}

// Key headers other than Authorization follow redirects to another host, so none is followed.
export async function request(fetchImpl: Fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, { ...init, redirect: 'error' });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : error instanceof Error ? error.message : String(error);
    throw new LlmError(`Request to ${url} failed: ${cause} (redirects are not followed)`);
  }
}

export async function failure(what: string, response: Response, hint = ''): Promise<LlmError> {
  const body = await response.text().catch(() => '');
  return new LlmError(`${what} failed: HTTP ${response.status} ${body.slice(0, 300)}${hint}`, response.status);
}

export function dataUrl(url: string): { mime: string; data: string } {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(url);
  if (!match) throw new LlmError('An attached image is not a base64 data URL, so it cannot be sent.');
  return { mime: match[1], data: match[2] };
}

export type Part = { text: string } | { image: string };
export interface Turn {
  role: 'user' | 'assistant';
  parts: Part[];
}

// For services with a separate system field and only two roles: later system notes become user turns and runs of one role are joined.
export function splitSystem(messages: ChatMsg[]): { system: string; turns: Turn[] } {
  const system: string[] = [];
  const turns: Turn[] = [];
  for (const message of messages) {
    if (message.role === 'system' && !message.images?.length && turns.length === 0) {
      if (message.content) system.push(message.content);
      continue;
    }
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const parts: Part[] = [...(message.content ? [{ text: message.content }] : []), ...(message.images ?? []).map((image) => ({ image }))];
    if (!parts.length) continue;
    const last = turns.at(-1);
    if (last?.role === role) last.parts.push(...parts);
    else turns.push({ role, parts });
  }
  if (!turns.length && system.length) return { system: '', turns: [{ role: 'user', parts: [{ text: system.join('\n\n') }] }] };
  return { system: system.join('\n\n'), turns };
}

export function addReasoning(request: ChatRequest, meta: ChatMeta, text: string): void {
  meta.reasoning = (meta.reasoning ?? '') + text;
  request.onReasoning?.(text);
}

export const plainModel = (key: string, more: Partial<ModelInfo> = {}): ModelInfo => ({
  key,
  displayName: key,
  type: 'llm',
  loaded: false,
  contextLength: null,
  sizeBytes: null,
  details: '',
  ...more,
});
