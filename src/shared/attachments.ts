// Pictures attached to a message, kept in its customData so they are copied, exported and deleted with it.
export const ATTACHMENTS_KEY = '__attachments';
export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_CHARS = 12 * 1024 * 1024;

export interface Attachment {
  dataUrl: string;
  // Written by the background model the first time a caption is needed.
  caption?: string;
  // Stays in the chat but is left out of prompts.
  hidden?: boolean;
}

const IMAGE_DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;

export function attachmentsOf(customData: unknown): Attachment[] {
  const list = (customData as Record<string, unknown> | null | undefined)?.[ATTACHMENTS_KEY];
  return Array.isArray(list) ? list.filter((item): item is Attachment => typeof (item as Attachment | null)?.dataUrl === 'string') : [];
}

export function withAttachments(customData: unknown, list: Attachment[]): Record<string, unknown> {
  const { [ATTACHMENTS_KEY]: _old, ...rest } = (customData && typeof customData === 'object' ? customData : {}) as Record<string, unknown>;
  return list.length ? { ...rest, [ATTACHMENTS_KEY]: list } : rest;
}

// Pictures as the window sends them; anything else is refused.
export function newAttachments(value: unknown): Attachment[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error('Expected a list of images');
  if (value.length > MAX_ATTACHMENTS) throw new Error(`A message can have ${MAX_ATTACHMENTS} images at most`);
  return value.map((dataUrl) => {
    if (typeof dataUrl !== 'string' || dataUrl.length > MAX_ATTACHMENT_CHARS || !IMAGE_DATA_URL.test(dataUrl)) throw new Error('This is not a supported image, or it is too large');
    return { dataUrl };
  });
}

export const captionText = (caption: string | undefined): string => (caption ? `[Attached image: ${caption}]` : '[Attached image]');
