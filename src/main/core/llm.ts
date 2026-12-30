import { cleanTemplate, formatInstructPrompt, type InstructTemplate } from '../../shared/instruct';
import { type Sampler, samplerBody } from '../../shared/sampler';
import type { ModelInfo } from '../../shared/types';
import { createSseParser } from './sse';

export interface ChatMsg {
  role: 'system' | 'user' | 'assistant';
  content: string;
  // Data URLs, sent as image parts after the text.
  images?: string[];
}

export interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  // 'text' writes the chat out with `instruct` and uses the text-completion endpoint.
  mode?: 'chat' | 'text';
  instruct?: InstructTemplate;
}

export interface ChatRequest {
  model: string;
  messages: ChatMsg[];
  temperature?: number;
  maxTokens?: number;
  sampler?: Sampler;
  stop?: string[];
  // 'none' asks a reasoning model to skip its thinking so the reply fits the token budget.
  reasoningEffort?: 'none';
  onReasoning?: (text: string) => void;
  // Called with each piece of the reply as it arrives; chatOnce still returns the whole text.
  onText?: (text: string) => void;
  signal?: AbortSignal;
}

// What the server said about a streamed reply besides its text.
export interface ChatMeta {
  model?: string;
  finishReason?: string | null;
  promptTokens?: number;
  completionTokens?: number;
  // Reasoning text the server streamed apart from the reply.
  reasoning?: string;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

type Fetch = typeof fetch;

const trimSlash = (text: string) => text.replace(/\/+$/, '');
const apiBase = (config: LlmConfig) => trimSlash(config.baseUrl);
const nativeBase = (config: LlmConfig) => apiBase(config).replace(/\/v1$/, '');

function headers(config: LlmConfig): Record<string, string> {
  const result: Record<string, string> = { 'Content-Type': 'application/json' };
  if (config.apiKey) result.Authorization = `Bearer ${config.apiKey}`;
  return result;
}

// Models whose chat template rejected the system role; later calls fold up front.
const needsFold = new Set<string>();

// Merges system text into the first user message and joins consecutive same-role messages,
// for templates that reject system messages or require strict user/assistant alternation.
export function foldSystem(messages: ChatMsg[]): ChatMsg[] {
  const system: string[] = [];
  const rest: ChatMsg[] = [];
  for (const message of messages) {
    if (message.role === 'system' && rest.length === 0) system.push(message.content);
    else rest.push({ ...message, role: message.role === 'system' ? 'user' : message.role });
  }
  const merged: ChatMsg[] = [];
  for (const message of rest) {
    const last = merged[merged.length - 1];
    if (last && last.role === message.role) {
      last.content += `\n\n${message.content}`;
      if (message.images) last.images = [...(last.images ?? []), ...message.images];
    } else merged.push({ ...message });
  }
  if (system.length) {
    const preface = system.join('\n\n');
    if (merged[0]?.role === 'user') merged[0].content = `${preface}\n\n${merged[0].content}`;
    else merged.unshift({ role: 'user', content: preface });
  }
  return merged;
}

const looksLikeRoleError = (status: number, body: string) =>
  status >= 400 && status < 500 && /role|system|template|conversation|alternat/i.test(body);

export async function listModels(config: LlmConfig, fetchImpl: Fetch = fetch): Promise<ModelInfo[]> {
  const native = await fetchImpl(`${nativeBase(config)}/api/v1/models`, { headers: headers(config) }).catch(() => null);
  if (native?.ok) {
    const json = (await native.json()) as { models?: Record<string, unknown>[] };
    if (Array.isArray(json.models)) {
      return json.models.map((model) => {
        const instances = (model.loaded_instances as { config?: { context_length?: number } }[] | undefined) ?? [];
        const loadedContext = instances[0]?.config?.context_length;
        return {
          key: String(model.key),
          displayName: String(model.display_name ?? model.key),
          type: String(model.type ?? 'llm'),
          loaded: instances.length > 0,
          contextLength: loadedContext ?? (typeof model.max_context_length === 'number' ? model.max_context_length : null),
          sizeBytes: typeof model.size_bytes === 'number' ? model.size_bytes : null,
          details: [model.params_string, (model.quantization as { name?: string } | undefined)?.name].filter(Boolean).join(' '),
        };
      });
    }
  }
  const response = await fetchImpl(`${apiBase(config)}/models`, { headers: headers(config) });
  if (!response.ok) throw new LlmError(`Model list failed: HTTP ${response.status}`, response.status);
  const json = (await response.json()) as { data?: { id: string }[] };
  return (json.data ?? []).map((model) => ({
    key: model.id,
    displayName: model.id,
    type: 'llm',
    loaded: false,
    contextLength: null,
    sizeBytes: null,
    details: '',
  }));
}

async function post(config: LlmConfig, path: string, body: unknown, signal: AbortSignal | undefined, fetchImpl: Fetch): Promise<Response> {
  return fetchImpl(`${apiBase(config)}${path}`, { method: 'POST', headers: headers(config), body: JSON.stringify(body), signal });
}

function wireMessage({ role, content, images }: ChatMsg) {
  if (!images?.length) return { role, content };
  return { role, content: [...(content ? [{ type: 'text', text: content }] : []), ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] };
}

function chatBody(request: ChatRequest, messages: ChatMsg[], stream: boolean) {
  return {
    model: request.model,
    messages: messages.map(wireMessage),
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    ...samplerBody(request.sampler),
    ...(request.stop?.length ? { stop: request.stop } : {}),
    ...(request.reasoningEffort ? { reasoning_effort: request.reasoningEffort } : {}),
  };
}

function completionBody(config: LlmConfig, request: ChatRequest, stream: boolean) {
  const template = config.instruct ?? cleanTemplate(undefined);
  const stop = [...new Set([...template.stop, ...(request.stop ?? [])])];
  return {
    model: request.model,
    prompt: formatInstructPrompt(request.messages, template),
    stream,
    ...(stream ? { stream_options: { include_usage: true } } : {}),
    ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
    ...(request.maxTokens ? { max_tokens: request.maxTokens } : {}),
    ...samplerBody(request.sampler),
    ...(stop.length ? { stop } : {}),
  };
}

async function open(config: LlmConfig, request: ChatRequest, stream: boolean, fetchImpl: Fetch): Promise<Response> {
  const hasImages = request.messages.some((message) => message.images?.length);
  if (config.mode === 'text') {
    if (hasImages) throw new LlmError('The text-completion mode cannot send images. Set attached images to "caption" in Settings > Images.');
    const response = await post(config, '/completions', completionBody(config, request, stream), request.signal, fetchImpl);
    if (!response.ok) throw new LlmError(`Completion request failed: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`, response.status);
    return response;
  }
  const hasSystem = request.messages.some((message) => message.role === 'system');
  const first = needsFold.has(request.model) ? foldSystem(request.messages) : request.messages;
  let response = await post(config, '/chat/completions', chatBody(request, first, stream), request.signal, fetchImpl);
  if (!response.ok && hasSystem && first === request.messages) {
    const body = await response.text();
    if (!looksLikeRoleError(response.status, body)) throw new LlmError(`Chat request failed: HTTP ${response.status} ${body.slice(0, 300)}`, response.status);
    needsFold.add(request.model);
    response = await post(config, '/chat/completions', chatBody(request, foldSystem(request.messages), stream), request.signal, fetchImpl);
  }
  if (!response.ok) {
    const body = await response.text();
    const hint = hasImages ? ' (the model may not accept images; Settings > Images can caption them instead)' : '';
    throw new LlmError(`Chat request failed: HTTP ${response.status} ${body.slice(0, 300)}${hint}`, response.status);
  }
  return response;
}

async function streamOnce(
  config: LlmConfig,
  request: ChatRequest,
  onDelta: (text: string) => void,
  fetchImpl: Fetch = fetch,
  meta: ChatMeta = {},
): Promise<string> {
  const response = await open(config, request, true, fetchImpl);
  if (!response.body) throw new LlmError('The server sent no response body');
  let text = '';
  const parser = createSseParser((data) => {
    if (data === '[DONE]') return;
    const chunk = JSON.parse(data) as {
      model?: string;
      choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }; text?: string | null; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
      error?: { message?: string };
    };
    if (chunk.error) throw new LlmError(chunk.error.message ?? 'The server reported an error');
    if (chunk.model) meta.model = chunk.model;
    const finish = chunk.choices?.[0]?.finish_reason;
    if (finish) meta.finishReason = finish;
    if (typeof chunk.usage?.prompt_tokens === 'number') meta.promptTokens = chunk.usage.prompt_tokens;
    if (typeof chunk.usage?.completion_tokens === 'number') meta.completionTokens = chunk.usage.completion_tokens;
    const thought = chunk.choices?.[0]?.delta?.reasoning_content ?? chunk.choices?.[0]?.delta?.reasoning;
    if (thought) {
      meta.reasoning = (meta.reasoning ?? '') + thought;
      request.onReasoning?.(thought);
    }
    const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.text;
    if (delta) {
      text += delta;
      onDelta(delta);
    }
  });
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.end();
  return text;
}

// A server can open the stream normally and then report a template problem inside it, so the fold retry has to cover that too.
export async function chatStream(config: LlmConfig, request: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch = fetch, meta: ChatMeta = {}): Promise<string> {
  let started = false;
  try {
    return await streamOnce(config, request, (text) => {
      started = true;
      onDelta(text);
    }, fetchImpl, meta);
  } catch (error) {
    const retry = error instanceof LlmError && error.status === undefined && !started && !needsFold.has(request.model) && request.messages.some((message) => message.role === 'system') && looksLikeRoleError(400, error.message);
    if (!retry) throw error;
    needsFold.add(request.model);
    return streamOnce(config, request, onDelta, fetchImpl, meta);
  }
}

// Reads the reply as a stream and returns the whole text: a request that waits for one complete JSON reply is dropped by Node's fetch after 5 minutes of silence.
export async function chatOnce(config: LlmConfig, request: ChatRequest, fetchImpl: Fetch = fetch, meta: ChatMeta = {}): Promise<string> {
  meta.finishReason = null;
  return chatStream(config, request, request.onText ?? (() => undefined), fetchImpl, meta);
}

export async function embed(config: LlmConfig, model: string, input: string[], fetchImpl: Fetch = fetch): Promise<number[][]> {
  const response = await post(config, '/embeddings', { model, input }, undefined, fetchImpl);
  if (!response.ok) throw new LlmError(`Embedding request failed: HTTP ${response.status}`, response.status);
  const json = (await response.json()) as { data: { embedding: number[] }[] };
  return json.data.map((item) => item.embedding);
}

// OpenAI-style speech to text: POST /audio/transcriptions with the recording as a file.
export async function transcribe(config: LlmConfig, model: string, audio: Uint8Array, mime: string, fetchImpl: Fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append('model', model);
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), mime.includes('ogg') ? 'speech.ogg' : 'speech.webm');
  const { Authorization } = headers(config);
  const response = await fetchImpl(`${apiBase(config)}/audio/transcriptions`, { method: 'POST', headers: Authorization ? { Authorization } : {}, body: form });
  if (!response.ok) throw new LlmError(`Transcription request failed: HTTP ${response.status}`, response.status);
  return ((await response.json()) as { text?: string }).text?.trim() ?? '';
}

// OpenAI-style text to speech: POST /audio/speech returns the audio bytes.
export async function synthesize(config: LlmConfig, model: string, voice: string, input: string, fetchImpl: Fetch = fetch): Promise<{ audio: Uint8Array; mime: string }> {
  const response = await post(config, '/audio/speech', { model, voice: voice || 'alloy', input, response_format: 'mp3' }, undefined, fetchImpl);
  if (!response.ok) throw new LlmError(`Speech request failed: HTTP ${response.status}`, response.status);
  return { audio: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') || 'audio/mpeg' };
}

export const stripThinking = (text: string): string => text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '').trim();

export function resetFoldCache(): void {
  needsFold.clear();
}
