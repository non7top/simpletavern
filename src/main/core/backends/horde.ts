import { cleanTemplate, formatInstructPrompt } from '../../../shared/instruct';
import { cleanSampler } from '../../../shared/sampler';
import { failure, plainModel, request, trimSlash } from './common';
import { type Backend, type ChatMeta, type ChatRequest, type Fetch, type LlmConfig, LlmError } from './types';

const ANONYMOUS_KEY = '0000000000';
const CLIENT_AGENT = 'simpletavern:1:github.com/non7top/simpletavern';
// The service allows 60 status reads a minute for one request.
export const hordeTiming = { pollMs: 2000 };

const base = (config: LlmConfig) => `${trimSlash(config.baseUrl).replace(/\/v2$/, '')}/v2`;
const agent = { 'Client-Agent': CLIENT_AGENT };

interface Status {
  done?: boolean;
  faulted?: boolean;
  is_possible?: boolean;
  generations?: { text?: string; model?: string; state?: string }[];
}

const wait = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
    if (signal?.aborted) stop();
  });

async function poll(url: string, signal: AbortSignal | undefined, fetchImpl: Fetch): Promise<Status> {
  for (;;) {
    await wait(hordeTiming.pollMs, signal);
    const response = await request(fetchImpl, url, { headers: agent, signal });
    if (response.status === 429) continue;
    if (!response.ok) throw await failure('AI Horde status request', response);
    const status = (await response.json()) as Status;
    if (status.faulted) throw new LlmError('AI Horde could not complete the request');
    if (status.done) return status;
    if (status.is_possible === false) throw new LlmError('No AI Horde worker online can serve this request. Pick another model, or lower the reply or context size.');
  }
}

// The returned text includes the stop sequence.
const cutAtStop = (text: string, stop: string[]) => stop.reduce((result, item) => (result.includes(item) ? result.slice(0, result.indexOf(item)) : result), text);

async function chatStream(config: LlmConfig, req: ChatRequest, onDelta: (text: string) => void, fetchImpl: Fetch, meta: ChatMeta): Promise<string> {
  if (req.messages.some((message) => message.images?.length)) throw new LlmError("AI Horde's text API takes no images. Remove the image from the prompt or use another connection.");
  const template = config.instruct ?? cleanTemplate(undefined);
  const stop = [...new Set([...template.stop, ...(req.stop ?? [])])].filter(Boolean);
  const sampler = cleanSampler(req.sampler);
  // The service takes 16 tokens or more.
  const maxLength = req.maxTokens ? Math.max(req.maxTokens, 16) : undefined;
  // JSON leaves out the undefined fields.
  const body = {
    prompt: formatInstructPrompt(req.messages as Parameters<typeof formatInstructPrompt>[0], template),
    models: [req.model],
    // The default context is 2048 and a longer prompt would be cut from the front.
    context_fit: 'grow',
    params: {
      max_length: maxLength,
      max_context_length: maxLength && maxLength > 2048 ? maxLength : undefined,
      temperature: req.temperature,
      top_p: sampler.topP,
      top_k: sampler.topK,
      min_p: sampler.minP,
      typical: sampler.typicalP,
      rep_pen: sampler.repetitionPenalty,
      stop_sequence: stop.length ? stop : undefined,
    },
  };
  const submitted = await request(fetchImpl, `${base(config)}/generate/text/async`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: config.apiKey || ANONYMOUS_KEY, ...agent },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  if (!submitted.ok) throw await failure('AI Horde request', submitted);
  const { id } = (await submitted.json()) as { id?: string };
  if (!id) throw new LlmError('AI Horde sent no request id');
  const url = `${base(config)}/generate/text/status/${encodeURIComponent(id)}`;
  let status: Status;
  try {
    status = await poll(url, req.signal, fetchImpl);
  } catch (error) {
    // Queued work costs kudos until it is cancelled.
    void request(fetchImpl, url, { method: 'DELETE', headers: agent }).catch(() => undefined);
    throw error;
  }
  const generation = status.generations?.[0];
  if (!generation) throw new LlmError('AI Horde finished without a reply');
  if (generation.state === 'censored' || generation.state === 'csam') throw new LlmError('The AI Horde worker censored the reply');
  if (generation.model) meta.model = generation.model;
  const text = cutAtStop(generation.text ?? '', stop);
  if (text) onDelta(text);
  return text;
}

async function listModels(config: LlmConfig, fetchImpl: Fetch) {
  const response = await request(fetchImpl, `${base(config)}/status/models?type=text`, { headers: agent });
  if (!response.ok) throw await failure('Model list', response);
  const json = (await response.json()) as { name: string; count?: number }[];
  return json.map((model) => plainModel(model.name, { details: `${model.count ?? 0} workers` }));
}

export const horde: Backend = { listModels, chatStream };
