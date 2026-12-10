import { gunzipSync } from 'node:zlib';
import type { NewCharacter } from '../../shared/types';

const SHARE_HOSTS = new Set(['perchance.org', 'www.perchance.org']);
const SHARE_DATA = /^(?:(.*)~)?([0-9a-f]{16,64})\.gz$/i;
const FILE_HOST = 'https://user-uploads.perchance.org/file';
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const MAX_JSON_BYTES = 50 * 1024 * 1024;

type Kind = 'string' | 'number' | 'boolean' | 'array' | 'object';

// Fields copied from a shared card; anything else in the file is dropped.
const FIELDS: Record<string, Kind> = {
  name: 'string',
  roleInstruction: 'string',
  reminderMessage: 'string',
  generalWritingInstructions: 'string',
  maxParagraphCountPerMessage: 'number',
  initialMessages: 'array',
  shortcutButtons: 'array',
  loreBookUrls: 'array',
  avatar: 'object',
  scene: 'object',
  userCharacter: 'object',
  systemCharacter: 'object',
  temperature: 'number',
  maxTokensPerMessage: 'number',
  fitMessagesInContextMethod: 'string',
  autoGenerateMemories: 'string',
  messageWrapperStyle: 'string',
  messageInputPlaceholder: 'string',
  imagePromptPrefix: 'string',
  imagePromptSuffix: 'string',
  imagePromptTriggers: 'string',
  customCode: 'string',
  metaTitle: 'string',
  metaDescription: 'string',
  metaImage: 'string',
  streamingResponse: 'boolean',
};

const isKind = (value: unknown, kind: Kind): boolean => {
  if (kind === 'array') return Array.isArray(value);
  if (kind === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value);
  if (kind === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeof value === kind;
};

// Reads a link like https://perchance.org/ai-character-chat?data=Name~<hash>.gz; returns null for anything else.
export function parseShareLink(input: string): { hash: string; label: string } | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (!SHARE_HOSTS.has(url.hostname.toLowerCase()) || url.pathname.replace(/\/+$/, '') !== '/ai-character-chat') return null;
  const match = SHARE_DATA.exec(url.searchParams.get('data') ?? '');
  return match ? { hash: match[2].toLowerCase(), label: match[1] ?? '' } : null;
}

// Turns the downloaded file (gzipped JSON with an "addCharacter" object) into fields for a new character.
export function characterFromShareFile(file: Buffer): NewCharacter {
  let parsed: unknown;
  try {
    parsed = JSON.parse(gunzipSync(file, { maxOutputLength: MAX_JSON_BYTES }).toString('utf8'));
  } catch {
    throw new Error('That link did not give a readable Perchance character file.');
  }
  const card = (parsed as { addCharacter?: unknown } | null)?.addCharacter;
  if (!isKind(card, 'object')) throw new Error('That file has no character in it.');
  const source = card as Record<string, unknown>;
  if (typeof source.name !== 'string' || !source.name.trim()) throw new Error('The shared character has no name.');

  const fields: Record<string, unknown> = {};
  for (const [key, kind] of Object.entries(FIELDS)) {
    if (isKind(source[key], kind)) fields[key] = source[key];
  }
  return fields as NewCharacter;
}

export async function fetchSharedCharacter(link: string, fetchImpl: typeof fetch = fetch): Promise<NewCharacter> {
  const share = parseShareLink(link);
  if (!share) throw new Error('Not a Perchance character link. It should look like https://perchance.org/ai-character-chat?data=Name~<id>.gz');
  const response = await fetchImpl(`${FILE_HOST}/${share.hash}.gz`, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Perchance did not return that character (HTTP ${response.status}).`);
  const declared = Number(response.headers.get('content-length'));
  if (declared > MAX_DOWNLOAD_BYTES) throw new Error('That character file is too large to import.');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > MAX_DOWNLOAD_BYTES) throw new Error('That character file is too large to import.');
  return characterFromShareFile(body);
}
