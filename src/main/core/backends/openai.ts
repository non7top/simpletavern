import { cleanTemplate, formatInstructPrompt } from '../../../shared/instruct';
import { samplerBody } from '../../../shared/sampler';
import type { ModelInfo } from '../../../shared/types';
import { readSse, trimSlash } from './common';
import { type Backend, type ChatMeta, type ChatMsg, type ChatRequest, type Fetch, type LlmConfig, LlmError, type ToolCall, type ToolDefinition } from './types';

export const apiBase = (config: LlmConfig) => trimSlash(config.baseUrl);
const nativeBase = (config: LlmConfig) => apiBase(config).replace(/\/v1$/, '');

export function headers(config: LlmConfig): Record<string, string> {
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
    if (last && last.role === message.role && message.role !== 'tool' && !last.toolCalls && !message.toolCalls) {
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

async function listModels(config: LlmConfig, fetchImpl: Fetch = fetch): Promise<ModelInfo[]> {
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

export async function post(config: LlmConfig, path: string, body: unknown, signal: AbortSignal | undefined, fetchImpl: Fetch): Promise<Response> {
  return fetchImpl(`${apiBase(config)}${path}`, { method: 'POST', headers: headers(config), body: JSON.stringify(body), signal });
}

const toolHint = ' (this request offered tools, which the server or model may not support; tools can be turned off in Chat options)';
const aboutTools = (request: ChatRequest, body: string) => !!request.tools?.length && /tool|function/i.test(body);

export function wireTools(tools: ToolDefinition[]) {
  return tools.map(({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } }));
}

function wireMessage({ role, content, images, toolCalls, toolCallId }: ChatMsg) {
  if (role === 'tool') return { role, tool_call_id: toolCallId, content };
  if (toolCalls?.length) return { role, content: content || null, tool_calls: toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) };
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
    ...(request.tools?.length ? { tools: wireTools(request.tools), ...(request.toolChoice ? { tool_choice: request.toolChoice } : {}) } : {}),
  };
}

function completionBody(config: LlmConfig, request: ChatRequest, stream: boolean) {
  const template = config.instruct ?? cleanTemplate(undefined);
  const stop = [...new Set([...template.stop, ...(request.stop ?? [])])];
  return {
    model: request.model,
    prompt: formatInstructPrompt(request.messages as Parameters<typeof formatInstructPrompt>[0], template),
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
    if (request.tools?.length) throw new LlmError('The text-completion mode cannot use tools. Turn tools off in Chat options or use the chat mode.');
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
    if (aboutTools(request, body) || !looksLikeRoleError(response.status, body)) throw new LlmError(`Chat request failed: HTTP ${response.status} ${body.slice(0, 300)}${request.tools?.length ? toolHint : ''}`, response.status);
    needsFold.add(request.model);
    response = await post(config, '/chat/completions', chatBody(request, foldSystem(request.messages), stream), request.signal, fetchImpl);
  }
  if (!response.ok) {
    const body = await response.text();
    const hint = hasImages ? ' (the model may not accept images; Settings > Images can caption them instead)' : '';
    throw new LlmError(`Chat request failed: HTTP ${response.status} ${body.slice(0, 300)}${hint}${request.tools?.length ? toolHint : ''}`, response.status);
  }
  return response;
}

interface ToolCallDelta {
  index?: number;
  id?: string;
  function?: { name?: string; arguments?: unknown };
}

async function streamOnce(
  config: LlmConfig,
  request: ChatRequest,
  onDelta: (text: string) => void,
  fetchImpl: Fetch = fetch,
  meta: ChatMeta = {},
): Promise<string> {
  const response = await open(config, request, true, fetchImpl);
  let text = '';
  const calls: { index: number; call: ToolCall }[] = [];
  meta.toolCalls = undefined;
  // The first piece of a call names it; later ones only add to the arguments.
  const addCall = (piece: ToolCallDelta, position: number) => {
    const index = piece.index ?? position;
    let entry = calls.findLast((candidate) => candidate.index === index);
    if (!entry || (piece.id && entry.call.id && piece.id !== entry.call.id)) {
      entry = { index, call: { id: '', name: '', arguments: '' } };
      calls.push(entry);
    }
    entry.call.id ||= piece.id ?? '';
    entry.call.name ||= piece.function?.name ?? '';
    const args = piece.function?.arguments;
    if (args) entry.call.arguments += typeof args === 'string' ? args : JSON.stringify(args);
  };
  await readSse(response, (data) => {
    if (data === '[DONE]') return;
    const chunk = JSON.parse(data) as {
      model?: string;
      choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null; tool_calls?: ToolCallDelta[] | null }; text?: string | null; finish_reason?: string | null }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
      error?: { message?: string };
    };
    if (chunk.error) throw new LlmError(`${chunk.error.message ?? 'The server reported an error'}${request.tools?.length ? toolHint : ''}`);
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
    chunk.choices?.[0]?.delta?.tool_calls?.forEach(addCall);
    const delta = chunk.choices?.[0]?.delta?.content ?? chunk.choices?.[0]?.text;
    if (delta) {
      text += delta;
      onDelta(delta);
    }
  });
  const made = calls.filter((entry) => entry.call.name).map((entry) => entry.call);
  if (made.length) meta.toolCalls = made;
  return text;
}

// A server can open the stream normally and then report a template problem inside it, so the fold retry has to cover that too.
async function chatStream(config: LlmConfig, request: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch = fetch, meta: ChatMeta = {}): Promise<string> {
  let started = false;
  try {
    return await streamOnce(config, request, (text) => {
      started = true;
      onDelta(text);
    }, fetchImpl, meta);
  } catch (error) {
    const retry = error instanceof LlmError && error.status === undefined && !started && !needsFold.has(request.model) && !aboutTools(request, error.message) && request.messages.some((message) => message.role === 'system') && looksLikeRoleError(400, error.message.replace(toolHint, ''));
    if (!retry) throw error;
    needsFold.add(request.model);
    return streamOnce(config, request, onDelta, fetchImpl, meta);
  }
}

export function resetFoldCache(): void {
  needsFold.clear();
}

export const openai: Backend = { listModels, chatStream };
