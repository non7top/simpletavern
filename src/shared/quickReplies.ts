import type { Shortcut } from './types';

export interface QuickReplySet {
  id: string;
  name: string;
  enabled: boolean;
  // Empty means every chat.
  characterIds: number[];
  buttons: Shortcut[];
}

const MAX_SETS = 30;
const MAX_BUTTONS = 40;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});

function cleanButton(value: unknown): Shortcut[] {
  const source = record(value);
  const name = String(source.name ?? '').trim().slice(0, 200);
  const message = String(source.message ?? '').slice(0, 4000);
  if (!name || !message.trim()) return [];
  return [{ name, message, insertionType: 'replace', autoSend: source.autoSend === true, clearAfterSend: source.clearAfterSend === true, type: 'message' }];
}

export function cleanQuickReplies(value: unknown): QuickReplySet[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_SETS).map((item, index) => {
    const source = record(item);
    return {
      id: typeof source.id === 'string' && source.id ? source.id : `set-${index}`,
      name: String(source.name ?? '').slice(0, 100),
      enabled: source.enabled !== false,
      characterIds: Array.isArray(source.characterIds) ? source.characterIds.filter((id): id is number => Number.isInteger(id) && id > 0) : [],
      buttons: Array.isArray(source.buttons) ? source.buttons.slice(0, MAX_BUTTONS).flatMap(cleanButton) : [],
    };
  });
}

// The buttons of the enabled sets for a chat with any of these characters, in the order of the sets.
export function quickRepliesFor(sets: QuickReplySet[], characterIds: number[]): Shortcut[] {
  return sets.filter((set) => set.enabled && (set.characterIds.length === 0 || set.characterIds.some((id) => characterIds.includes(id)))).flatMap((set) => set.buttons);
}
