import { addReasoning, dataUrl, failure, plainModel, readSse, request, splitSystem, trimSlash, type Turn } from './common';
import { type Backend, type ChatMeta, type ChatRequest, type Fetch, type LlmConfig, LlmError } from './types';

const VERSION = '2026-10-21';
// max_tokens is required.
const DEFAULT_MAX_TOKENS = 4096;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

const base = (config: LlmConfig) => trimSlash(config.baseUrl).replace(/\/v1$/, '');
const headers = (config: LlmConfig): Record<string, string> => ({
  'Content-Type': 'application/json',
  'anthropic-version': VERSION,
  ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
});

function wire({ role, parts }: Turn) {
  return {
    role,
    content: parts.map((part) => {
      if ('text' in part) return { type: 'text', text: part.text };
      const { mime, data } = dataUrl(part.image);
      if (!IMAGE_TYPES.includes(mime)) throw new LlmError(`Anthropic takes JPEG, PNG, GIF and WebP images, not ${mime}.`);
      return { type: 'image', source: { type: 'base64', media_type: mime, data } };
    }),
  };
}

// Newer models refuse a reply that was started for them, so it is handed over as a request instead.
function withoutPrefill(turns: Turn[]): Turn[] {
  const last = turns.at(-1);
  if (last?.role !== 'assistant') return turns;
  const started = last.parts.map((part) => ('text' in part ? part.text : '')).join('\n\n');
  const ask = { text: `Continue from exactly where this unfinished reply stops, and write only what follows it:\n\n${started}` };
  const before = turns.slice(0, -1);
  const previous = before.at(-1);
  if (previous?.role === 'user') return [...before.slice(0, -1), { role: 'user', parts: [...previous.parts, ask] }];
  return [...before, { role: 'user', parts: [ask] }];
}

async function send(config: LlmConfig, req: ChatRequest, fetchImpl: Fetch): Promise<Response> {
  const split = splitSystem(req.messages);
  let { turns } = split;
  let thinking = req.reasoningEffort === 'none';
  const stop = (req.stop ?? []).filter((item) => item.trim());
  for (;;) {
    const body = {
      model: req.model,
      max_tokens: req.maxTokens || DEFAULT_MAX_TOKENS,
      stream: true,
      ...(split.system ? { system: split.system } : {}),
      messages: turns.map(wire),
      ...(stop.length ? { stop_sequences: stop } : {}),
      ...(thinking ? { thinking: { type: 'disabled' } } : {}),
    };
    const response = await request(fetchImpl, `${base(config)}/v1/messages`, { method: 'POST', headers: headers(config), body: JSON.stringify(body), signal: req.signal });
    if (response.ok) return response;
    const error = await failure('Chat request', response);
    if (response.status === 400 && /prefill|end with a user message/i.test(error.message) && turns.at(-1)?.role === 'assistant') turns = withoutPrefill(turns);
    // Some models cannot turn thinking off; the setting is only a request.
    else if (response.status === 400 && thinking && /thinking/i.test(error.message)) thinking = false;
    else throw error;
  }
}

interface Event {
  type?: string;
  message?: { model?: string; usage?: { input_tokens?: number } };
  delta?: { type?: string; text?: string; thinking?: string; stop_reason?: string | null };
  usage?: { output_tokens?: number };
  error?: { message?: string };
}

const FINISH: Record<string, string> = { end_turn: 'stop', stop_sequence: 'stop', max_tokens: 'length', model_context_window_exceeded: 'length' };

async function chatStream(config: LlmConfig, req: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch, meta: ChatMeta): Promise<string> {
  const response = await send(config, req, fetchImpl);
  let text = '';
  let stopped = false;
  await readSse(response, (data) => {
    const event = JSON.parse(data) as Event;
    if (event.type === 'error') throw new LlmError(event.error?.message ?? 'The server reported an error');
    if (event.type === 'message_start') {
      if (event.message?.model) meta.model = event.message.model;
      if (typeof event.message?.usage?.input_tokens === 'number') meta.promptTokens = event.message.usage.input_tokens;
    }
    if (event.type === 'message_delta') {
      const reason = event.delta?.stop_reason;
      if (reason) meta.finishReason = FINISH[reason] ?? reason;
      if (typeof event.usage?.output_tokens === 'number') meta.completionTokens = event.usage.output_tokens;
    }
    if (event.type === 'message_stop') stopped = true;
    if (event.delta?.type === 'thinking_delta' && event.delta.thinking) addReasoning(req, meta, event.delta.thinking);
    if (event.delta?.type === 'text_delta' && event.delta.text) {
      text += event.delta.text;
      onDelta(event.delta.text);
    }
  });
  if (!stopped) throw new LlmError('The reply stream ended before it was complete');
  return text;
}

async function listModels(config: LlmConfig, fetchImpl: Fetch) {
  const models: { id: string; display_name?: string; max_input_tokens?: number | null }[] = [];
  let after = '';
  for (;;) {
    const response = await request(fetchImpl, `${base(config)}/v1/models?limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`, { headers: headers(config) });
    if (!response.ok) throw await failure('Model list', response);
    const json = (await response.json()) as { data?: typeof models; has_more?: boolean; last_id?: string | null };
    models.push(...(json.data ?? []));
    if (!json.has_more || !json.last_id || json.last_id === after) break;
    after = json.last_id;
  }
  return models.map((model) => plainModel(model.id, { displayName: model.display_name ?? model.id, contextLength: model.max_input_tokens || null }));
}

export const anthropic: Backend = { listModels, chatStream };
