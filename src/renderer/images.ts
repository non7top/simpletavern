import { IMAGE_STATUS, imagePromptsIn } from '../shared/imagePrompt';
export type Piece = { kind: 'text'; text: string } | { kind: 'image'; prompt: string };

export interface SavedImages {
  [prompt: string]: { dataUrl?: string } | undefined;
}

const TAG = /<image>([\s\S]*?)<\/image>/g;

// Perchance writes <image>prompt</image> in the text and keeps the picture in customData.__savedImages[prompt].dataUrl.
export function splitImages(text: string): Piece[] {
  const pieces: Piece[] = [];
  let last = 0;
  for (const match of text.matchAll(TAG)) {
    const before = text.slice(last, match.index);
    if (before.trim()) pieces.push({ kind: 'text', text: before });
    pieces.push({ kind: 'image', prompt: match[1].trim() });
    last = (match.index ?? 0) + match[0].length;
  }
  const rest = text.slice(last);
  if (rest.trim() || pieces.length === 0) pieces.push({ kind: 'text', text: rest });
  return pieces;
}

export function savedImages(customData: unknown): SavedImages {
  const saved = (customData as { __savedImages?: unknown } | null | undefined)?.__savedImages;
  return saved && typeof saved === 'object' ? (saved as SavedImages) : {};
}

export function keptImages(customData: unknown): Record<string, boolean> {
  const kept = (customData as { __keptImages?: unknown } | null | undefined)?.__keptImages;
  return kept && typeof kept === 'object' ? (kept as Record<string, boolean>) : {};
}

export interface SentRequest {
  prompt: string;
  negative: string;
  width: number;
  height: number;
  model: string;
}

export function imageRequests(customData: unknown): Record<string, SentRequest | undefined> {
  const sent = (customData as { __imageRequests?: unknown } | null | undefined)?.__imageRequests;
  return sent && typeof sent === 'object' ? (sent as Record<string, SentRequest>) : {};
}

const DRAWING_STALE_MS = 10 * 60 * 1000;

// A flag left by a crash is ignored after a while.
export function drawingImages(customData: unknown, now = Date.now()): Set<string> {
  const flags = (customData as { __drawingImages?: unknown } | null | undefined)?.__drawingImages;
  if (!flags || typeof flags !== 'object') return new Set();
  return new Set(Object.entries(flags as Record<string, unknown>).filter(([, at]) => typeof at === 'number' && now - at < DRAWING_STALE_MS).map(([prompt]) => prompt));
}

// What the chat is doing about images right now, for the status line above the composer.
export function imageStatus(messages: { id?: number; message: string; [key: string]: unknown }[], stream: { messageId: number; text: string } | null, now = Date.now()): string | null {
  if (stream?.text === IMAGE_STATUS && !messages.find((message) => message.id === stream.messageId)?.message) return 'Writing the image prompt...';
  for (const message of messages) {
    const drawing = drawingImages(message.customData, now);
    if (drawing.size === 0) continue;
    const prompts = imagePromptsIn(message.message ?? '');
    const index = prompts.findIndex((prompt) => drawing.has(prompt));
    return prompts.length > 1 && index >= 0 ? `Drawing image ${index + 1} of ${prompts.length}...` : 'Drawing the image...';
  }
  return null;
}

export function imageSource(images: SavedImages, prompt: string): string | null {
  const entry = images[prompt];
  return typeof entry?.dataUrl === 'string' && entry.dataUrl.startsWith('data:image/') ? entry.dataUrl : null;
}
