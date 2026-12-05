import type { ImageRequest } from '../../shared/imagePrompt';
import { recommendedImageStyle, type ResolvedImageStyle } from '../../shared/imageStyles';

export interface SwarmConfig {
  url: string;
  model: string;
}

export interface SwarmImage {
  bytes: Buffer;
  mime: string;
  model: string;
}

const root = (url: string) => url.trim().replace(/\/+$/, '');

async function post(fetchImpl: typeof fetch, url: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchImpl(`${root(url)}/API/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (error) {
    throw new Error(`Could not reach SwarmUI at ${root(url)}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) throw new Error(`SwarmUI answered ${response.status} for ${path}`);
  const json = (await response.json()) as Record<string, unknown>;
  if (typeof json.error === 'string') throw new Error(`SwarmUI: ${json.error}`);
  return json;
}

async function session(fetchImpl: typeof fetch, url: string): Promise<string> {
  const json = await post(fetchImpl, url, 'GetNewSession', {});
  if (typeof json.session_id !== 'string') throw new Error('SwarmUI did not return a session');
  return json.session_id;
}

export interface SwarmModel {
  name: string;
  architecture: string;
}

export async function listSwarmModelInfo(url: string, fetchImpl: typeof fetch = fetch): Promise<SwarmModel[]> {
  const id = await session(fetchImpl, url);
  const json = await post(fetchImpl, url, 'ListModels', { session_id: id, path: '', depth: 3, subtype: 'Stable-Diffusion', sortBy: 'Name', allowRemote: false, sortReverse: false, dataImages: false });
  const files = Array.isArray(json.files) ? (json.files as { name?: unknown; architecture?: unknown }[]) : [];
  return files.flatMap((file) => (typeof file.name === 'string' ? [{ name: file.name, architecture: typeof file.architecture === 'string' ? file.architecture : '' }] : []));
}

export async function listSwarmModels(url: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  return (await listSwarmModelInfo(url, fetchImpl)).map((model) => model.name);
}

// A model that is already loaded is preferred, because loading another one can fail when memory is tight.
async function loadedSwarmModels(url: string, fetchImpl: typeof fetch): Promise<string[]> {
  const id = await session(fetchImpl, url);
  const json = await post(fetchImpl, url, 'ListLoadedModels', { session_id: id });
  const models = Array.isArray(json.models) ? (json.models as { name?: unknown }[]) : [];
  return models.map((model) => model.name).filter((name): name is string => typeof name === 'string');
}

async function pickSwarmModel(config: SwarmConfig, fetchImpl: typeof fetch): Promise<string> {
  const model = config.model.trim() || (await loadedSwarmModels(config.url, fetchImpl))[0] || (await listSwarmModels(config.url, fetchImpl))[0];
  if (!model) throw new Error('SwarmUI has no models to draw with. Pick one in Settings.');
  return model;
}

// The prompt style that suits the model the next picture would be drawn with.
export async function recommendSwarmStyle(config: SwarmConfig, fetchImpl: typeof fetch = fetch): Promise<{ model: string; architecture: string; style: ResolvedImageStyle }> {
  const model = await pickSwarmModel(config, fetchImpl);
  const architecture = (await listSwarmModelInfo(config.url, fetchImpl)).find((candidate) => candidate.name === model)?.architecture ?? '';
  return { model, architecture, style: recommendedImageStyle(architecture) };
}

export async function generateSwarmImage(config: SwarmConfig, request: ImageRequest, fetchImpl: typeof fetch = fetch): Promise<SwarmImage> {
  const model = await pickSwarmModel(config, fetchImpl);
  const id = await session(fetchImpl, config.url);
  const json = await post(fetchImpl, config.url, 'GenerateText2Image', {
    session_id: id,
    images: 1,
    prompt: request.prompt,
    negativeprompt: request.negative,
    model,
    width: request.width,
    height: request.height,
  });
  const path = Array.isArray(json.images) ? json.images[0] : undefined;
  if (typeof path !== 'string' || !path) throw new Error('SwarmUI returned no image');
  if (path.startsWith('data:')) {
    const match = path.match(/^data:([^;,]+);base64,(.*)$/s);
    if (!match) throw new Error('SwarmUI returned an unreadable image');
    return { bytes: Buffer.from(match[2], 'base64'), mime: match[1], model };
  }
  const response = await fetchImpl(`${root(config.url)}/${path.replace(/^\/+/, '')}`);
  if (!response.ok) throw new Error(`SwarmUI could not serve the image (${response.status})`);
  return { bytes: Buffer.from(await response.arrayBuffer()), mime: response.headers.get('content-type') || 'image/png', model };
}
