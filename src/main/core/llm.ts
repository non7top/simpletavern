import { BACKENDS, type BackendType, cleanBackend } from '../../shared/backends';
import type { ModelInfo } from '../../shared/types';
import { anthropic } from './backends/anthropic';
import { gemini } from './backends/gemini';
import { horde } from './backends/horde';
import { kobold } from './backends/kobold';
import { apiBase, headers, openai, post } from './backends/openai';
import { type Backend, type ChatMeta, type ChatRequest, type Fetch, type LlmConfig, LlmError } from './backends/types';

export { foldSystem, resetFoldCache } from './backends/openai';
export { wireTools } from './backends/openai';
export { type ChatMeta, type ChatMsg, type ChatRequest, type LlmConfig, LlmError, type ToolCall, type ToolDefinition } from './backends/types';

const BY_TYPE: Record<BackendType, Backend> = { openai, anthropic, gemini, kobold, horde };
const backendOf = (config: LlmConfig) => BY_TYPE[cleanBackend(config.backend)];

function onlyOpenAi(config: LlmConfig, what: string): void {
  const type = cleanBackend(config.backend);
  if (type !== 'openai') throw new LlmError(`The ${BACKENDS[type].label} connection type has no ${what} here. It needs an OpenAI-compatible server.`);
}

export async function listModels(config: LlmConfig, fetchImpl: Fetch = fetch): Promise<ModelInfo[]> {
  return backendOf(config).listModels(config, fetchImpl);
}

export async function chatStream(config: LlmConfig, request: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch = fetch, meta: ChatMeta = {}): Promise<string> {
  if (request.tools?.length) onlyOpenAi(config, 'tools (turn them off in Chat options)');
  return backendOf(config).chatStream(config, request, onDelta, fetchImpl, meta);
}

// Reads the reply as a stream and returns the whole text: a request that waits for one complete JSON reply is dropped by Node's fetch after 5 minutes of silence.
export async function chatOnce(config: LlmConfig, request: ChatRequest, fetchImpl: Fetch = fetch, meta: ChatMeta = {}): Promise<string> {
  meta.finishReason = null;
  return chatStream(config, request, request.onText ?? (() => undefined), fetchImpl, meta);
}

export async function embed(config: LlmConfig, model: string, input: string[], fetchImpl: Fetch = fetch): Promise<number[][]> {
  onlyOpenAi(config, 'embeddings');
  const response = await post(config, '/embeddings', { model, input }, undefined, fetchImpl);
  if (!response.ok) throw new LlmError(`Embedding request failed: HTTP ${response.status}`, response.status);
  const json = (await response.json()) as { data: { embedding: number[] }[] };
  return json.data.map((item) => item.embedding);
}

// OpenAI-style speech to text: POST /audio/transcriptions with the recording as a file.
export async function transcribe(config: LlmConfig, model: string, audio: Uint8Array, mime: string, fetchImpl: Fetch = fetch): Promise<string> {
  onlyOpenAi(config, 'speech to text');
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
  onlyOpenAi(config, 'text to speech');
  const response = await post(config, '/audio/speech', { model, voice: voice || 'alloy', input, response_format: 'mp3' }, undefined, fetchImpl);
  if (!response.ok) throw new LlmError(`Speech request failed: HTTP ${response.status}`, response.status);
  return { audio: new Uint8Array(await response.arrayBuffer()), mime: response.headers.get('content-type') || 'audio/mpeg' };
}

export const stripThinking = (text: string): string => text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, '').trim();
