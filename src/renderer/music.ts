import { sceneUrl } from './scene';

// scene.music keeps the first address in url, as Perchance does; further playlist entries go in playlist.
export function musicEntries(value: unknown): string[] {
  const more = value && typeof value === 'object' ? (value as { playlist?: unknown }).playlist : undefined;
  return [sceneUrl(value), ...(Array.isArray(more) ? more : [])]
    .flatMap((entry) => (typeof entry === 'string' ? entry.split(/\r?\n/) : []))
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function musicValue(old: unknown, text: string): Record<string, unknown> {
  const { playlist: _p, ...rest } = (old && typeof old === 'object' ? old : {}) as Record<string, unknown>;
  const [url = '', ...more] = musicEntries(text);
  return { ...rest, url, ...(more.length ? { playlist: more } : {}) };
}

const fromPath = (path: string) => `file:///${path.replace(/^\//, '').split('/').map(encodeURIComponent).join('/').replace(/^([a-z])%3A/i, '$1:')}`;

// Returns '' for what must not be loaded; a file on another machine is refused, since opening a share signs in to it.
export function trackSource(entry: string): string {
  const text = entry.trim().replace(/^"(.*)"$/, '$1');
  if (/^(https?:\/\/|data:audio\/)/i.test(text)) return text;
  if (/^[a-z]:[\\/]/i.test(text)) return fromPath(text.replace(/\\/g, '/'));
  if (/^\/(?![\\/])/.test(text)) return fromPath(text);
  if (!/^file:/i.test(text) || !URL.canParse(text)) return '';
  const url = new URL(text);
  return url.host === '' && !/^\/(\/|%2f|%5c)/i.test(url.pathname) ? url.href : '';
}

export const musicTracks = (value: unknown): string[] => musicEntries(value).map(trackSource).filter(Boolean);

export interface MusicPrefs {
  on: boolean;
  volume: number;
  muted: boolean;
  stopOnBlur: boolean;
}

export function readMusicPrefs(saved: string | null): MusicPrefs {
  let source: Partial<Record<keyof MusicPrefs, unknown>> = {};
  try {
    source = JSON.parse(saved ?? '{}') ?? {};
  } catch {
    // A damaged value means the defaults, which keep music off.
  }
  const volume = typeof source.volume === 'number' && Number.isFinite(source.volume) ? source.volume : 0.5;
  return { on: source.on === true, volume: Math.min(Math.max(volume, 0), 1), muted: source.muted === true, stopOnBlur: source.stopOnBlur === true };
}
