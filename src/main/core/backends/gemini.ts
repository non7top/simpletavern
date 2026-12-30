import { cleanSampler } from '../../../shared/sampler';
import { addReasoning, dataUrl, failure, plainModel, readSse, request, splitSystem, trimSlash, type Turn } from './common';
import { type Backend, type ChatMeta, type ChatRequest, type Fetch, type LlmConfig, LlmError } from './types';

const base = (config: LlmConfig) => `${trimSlash(config.baseUrl).replace(/\/v1beta$/, '')}/v1beta`;
const headers = (config: LlmConfig): Record<string, string> => ({ 'Content-Type': 'application/json', ...(config.apiKey ? { 'x-goog-api-key': config.apiKey } : {}) });

const wire = ({ role, parts }: Turn) => ({
  role: role === 'assistant' ? 'model' : 'user',
  parts: parts.map((part) => {
    if ('text' in part) return { text: part.text };
    const { mime, data } = dataUrl(part.image);
    return { inlineData: { mimeType: mime, data } };
  }),
});

function body(req: ChatRequest, lessThinking: boolean) {
  const { system, turns } = splitSystem(req.messages);
  const sampler = cleanSampler(req.sampler);
  const stop = (req.stop ?? []).filter(Boolean);
  if (stop.length > 5) throw new LlmError('Gemini takes at most 5 stop sequences.');
  // JSON leaves out the undefined fields.
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents: turns.map(wire),
    generationConfig: {
      temperature: req.temperature,
      maxOutputTokens: req.maxTokens || undefined,
      topP: sampler.topP,
      topK: sampler.topK,
      seed: sampler.seed,
      presencePenalty: sampler.presencePenalty,
      frequencyPenalty: sampler.frequencyPenalty,
      stopSequences: stop.length ? stop : undefined,
      thinkingConfig: lessThinking ? { thinkingLevel: 'MINIMAL' } : undefined,
    },
  };
}

async function send(config: LlmConfig, req: ChatRequest, fetchImpl: Fetch): Promise<Response> {
  const url = `${base(config)}/models/${encodeURIComponent(req.model.replace(/^models\//, ''))}:streamGenerateContent?alt=sse`;
  let lessThinking = req.reasoningEffort === 'none';
  for (;;) {
    const response = await request(fetchImpl, url, { method: 'POST', headers: headers(config), body: JSON.stringify(body(req, lessThinking)), signal: req.signal });
    if (response.ok) return response;
    const error = await failure('Chat request', response);
    // Not every model takes a thinking level; the setting is only a request.
    if (!(response.status === 400 && lessThinking && /thinking/i.test(error.message))) throw error;
    lessThinking = false;
  }
}

interface Chunk {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  modelVersion?: string;
  error?: { message?: string };
}

const FINISH: Record<string, string> = { STOP: 'stop', MAX_TOKENS: 'length' };

async function chatStream(config: LlmConfig, req: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch, meta: ChatMeta): Promise<string> {
  const response = await send(config, req, fetchImpl);
  let text = '';
  let finished = '';
  await readSse(response, (data) => {
    const chunk = JSON.parse(data) as Chunk;
    if (chunk.error) throw new LlmError(chunk.error.message ?? 'The server reported an error');
    if (chunk.promptFeedback?.blockReason) throw new LlmError(`Gemini blocked the prompt: ${chunk.promptFeedback.blockReason}`);
    if (chunk.modelVersion) meta.model = chunk.modelVersion;
    if (typeof chunk.usageMetadata?.promptTokenCount === 'number') meta.promptTokens = chunk.usageMetadata.promptTokenCount;
    if (typeof chunk.usageMetadata?.candidatesTokenCount === 'number') meta.completionTokens = chunk.usageMetadata.candidatesTokenCount;
    const candidate = chunk.candidates?.[0];
    for (const part of candidate?.content?.parts ?? []) {
      if (!part.text) continue;
      if (part.thought) addReasoning(req, meta, part.text);
      else {
        text += part.text;
        onDelta(part.text);
      }
    }
    if (candidate?.finishReason) {
      finished = candidate.finishReason;
      meta.finishReason = FINISH[finished] ?? finished.toLowerCase();
    }
  });
  if (!finished) throw new LlmError('The reply stream ended before it was complete');
  if (!text && !FINISH[finished]) throw new LlmError(`Gemini sent no text (finish reason: ${finished})`);
  return text;
}

async function listModels(config: LlmConfig, fetchImpl: Fetch) {
  const models: { name: string; displayName?: string; inputTokenLimit?: number; supportedGenerationMethods?: string[] }[] = [];
  let token = '';
  for (;;) {
    const response = await request(fetchImpl, `${base(config)}/models?pageSize=1000${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, { headers: headers(config) });
    if (!response.ok) throw await failure('Model list', response);
    const json = (await response.json()) as { models?: typeof models; nextPageToken?: string };
    models.push(...(json.models ?? []));
    if (!json.nextPageToken || json.nextPageToken === token) break;
    token = json.nextPageToken;
  }
  return models.map((model) => {
    const key = model.name.replace(/^models\//, '');
    const type = model.supportedGenerationMethods?.includes('generateContent') === false ? 'embedding' : 'llm';
    return plainModel(key, { displayName: model.displayName ?? key, type, contextLength: model.inputTokenLimit ?? null });
  });
}

export const gemini: Backend = { listModels, chatStream };
