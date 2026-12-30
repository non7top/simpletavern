import { cleanTemplate, formatInstructPrompt } from '../../../shared/instruct';
import { cleanSampler } from '../../../shared/sampler';
import { dataUrl, failure, plainModel, readSse, request, trimSlash } from './common';
import { type Backend, type ChatMeta, type ChatRequest, type Fetch, type LlmConfig, LlmError } from './types';

const base = (config: LlmConfig) => trimSlash(config.baseUrl).replace(/\/(api|v1)$/, '');
const headers = (config: LlmConfig): Record<string, string> => ({ 'Content-Type': 'application/json', ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}) });

async function get<T>(config: LlmConfig, path: string, what: string, fetchImpl: Fetch, signal?: AbortSignal): Promise<T> {
  const response = await request(fetchImpl, `${base(config)}${path}`, { headers: headers(config), signal });
  if (!response.ok) throw await failure(what, response);
  return (await response.json()) as T;
}

const contextLength = async (config: LlmConfig, fetchImpl: Fetch, signal?: AbortSignal): Promise<number> =>
  (await get<{ value: number }>(config, '/api/extra/true_max_context_length', 'Context size request', fetchImpl, signal)).value;

async function chatStream(config: LlmConfig, req: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch, meta: ChatMeta): Promise<string> {
  const images = req.messages.flatMap((message) => message.images ?? []).map((url) => dataUrl(url).data);
  if (images.length) {
    const info = await get<{ vision?: boolean }>(config, '/api/extra/version', 'Version request', fetchImpl, req.signal);
    // Without a vision model the server would ignore the pictures.
    if (info.vision !== true) throw new LlmError('This KoboldCpp server has no vision model loaded, so it cannot read images. Set attached images to "caption" or remove them.');
  }
  const template = config.instruct ?? cleanTemplate(undefined);
  const stop = [...new Set([...template.stop, ...(req.stop ?? [])])];
  const sampler = cleanSampler(req.sampler);
  const genkey = `ST${Math.random().toString(36).slice(2, 10)}`;
  // JSON leaves out the undefined fields.
  const body = {
    prompt: formatInstructPrompt(req.messages as Parameters<typeof formatInstructPrompt>[0], template),
    genkey,
    // Left out, the server picks its own smaller limit and cuts the prompt.
    max_context_length: await contextLength(config, fetchImpl, req.signal),
    max_length: req.maxTokens || undefined,
    temperature: req.temperature,
    top_p: sampler.topP,
    top_k: sampler.topK,
    min_p: sampler.minP,
    typical: sampler.typicalP,
    rep_pen: sampler.repetitionPenalty,
    sampler_seed: sampler.seed,
    mirostat: sampler.mirostat,
    mirostat_tau: sampler.mirostatTau,
    mirostat_eta: sampler.mirostatEta,
    logit_bias: sampler.logitBias,
    stop_sequence: stop.length ? stop : undefined,
    trim_stop: true,
    images: images.length ? images : undefined,
  };
  // Closing the stream is not documented to stop the server, so abort by key.
  const abort = () => {
    void request(fetchImpl, `${base(config)}/api/extra/abort`, { method: 'POST', headers: headers(config), body: JSON.stringify({ genkey }) }).catch(() => undefined);
  };
  req.signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await request(fetchImpl, `${base(config)}/api/extra/generate/stream`, { method: 'POST', headers: headers(config), body: JSON.stringify(body), signal: req.signal });
    if (!response.ok) throw await failure('Generation request', response);
    let text = '';
    let finished = '';
    await readSse(response, (data) => {
      const chunk = JSON.parse(data) as { token?: string; finish_reason?: string | null };
      if (chunk.finish_reason === 'error') throw new LlmError('KoboldCpp reported a generation error');
      if (chunk.finish_reason) {
        finished = chunk.finish_reason;
        meta.finishReason = finished;
      }
      if (chunk.token) {
        text += chunk.token;
        onDelta(chunk.token);
      }
    });
    if (!finished) throw new LlmError('The reply stream ended before it was complete');
    return text;
  } finally {
    req.signal?.removeEventListener('abort', abort);
  }
}

async function listModels(config: LlmConfig, fetchImpl: Fetch) {
  const { result } = await get<{ result: string }>(config, '/api/v1/model', 'Model list', fetchImpl);
  return [plainModel(result, { loaded: true, contextLength: await contextLength(config, fetchImpl) })];
}

export const kobold: Backend = { listModels, chatStream };
