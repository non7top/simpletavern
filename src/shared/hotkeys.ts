// F11 toggles full screen and F12 the dev console.
export const BUTTON_KEYS = 10;

export const HOTKEY_ACTIONS: { id: string; label: string; key: string }[] = [
  ...Array.from({ length: BUTTON_KEYS }, (_, index) => ({ id: `button${index + 1}`, label: `Button ${index + 1} under the chat`, key: `F${index + 1}` })),
  { id: 'continue', label: 'Continue the newest message', key: '' },
  { id: 'retry', label: 'Retry the newest message', key: '' },
  { id: 'stop', label: 'Stop writing', key: '' },
];

// Taken by the menu, text editing or the send buttons.
const RESERVED = new Set(['Ctrl+A', 'Ctrl+C', 'Ctrl+V', 'Ctrl+X', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+Shift+Z', 'Ctrl+O', 'Ctrl+E', 'Ctrl+,', 'Ctrl+R', 'Ctrl+W', 'Ctrl+Q', 'Ctrl+M', 'Ctrl+0', 'Ctrl+=', 'Ctrl++', 'Ctrl+-', 'Ctrl+Enter', 'Ctrl+Shift+H', 'Ctrl+Shift+I']);

export interface KeyPress {
  key: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

// The name of a key press that may be bound, or '' when it may not: a plain key would be taken from typing.
export function comboOf(event: KeyPress): string {
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph', 'Dead'].includes(event.key)) return '';
  const functionKey = /^F([1-9]|10)$/.test(event.key);
  if (!functionKey && !event.ctrlKey && !event.altKey && !event.metaKey) return '';
  const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  const combo = [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
  return RESERVED.has(combo) ? '' : combo;
}

// Stored values are only the changes to the defaults; '' means no key.
export function hotkeyMap(changes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(HOTKEY_ACTIONS.map((action) => [action.id, changes[action.id] ?? action.key]));
}

export function cleanHotkeys(value: unknown): Record<string, string> {
  const source = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(HOTKEY_ACTIONS.flatMap(({ id }) => (typeof source[id] === 'string' ? [[id, (source[id] as string).slice(0, 40)]] : [])));
}

// A key does one thing, so binding it takes it away from the action that had it.
export function bindHotkey(changes: Record<string, string>, action: string, combo: string): Record<string, string> {
  const taken = Object.entries(hotkeyMap(changes)).filter(([id, key]) => combo !== '' && key === combo && id !== action);
  return { ...changes, ...Object.fromEntries(taken.map(([id]) => [id, ''])), [action]: combo };
}
