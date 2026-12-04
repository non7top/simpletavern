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

export function imageSource(images: SavedImages, prompt: string): string | null {
  const entry = images[prompt];
  return typeof entry?.dataUrl === 'string' && entry.dataUrl.startsWith('data:image/') ? entry.dataUrl : null;
}
