export type PartPlace = 'system' | 'beforeLast' | 'atDepth';
export type PartRole = 'system' | 'user' | 'assistant';

export interface CustomPart {
  // Becomes `custom:<id>`.
  id: string;
  label: string;
  text: string;
  place: PartPlace;
  depth: number;
  // Only for a part outside the system message; missing means system.
  role?: 'user' | 'assistant';
}

// What the user changes about the prompt. An empty layout leaves the prompt as the app builds it.
export interface PromptLayout {
  // Part ids, first to last. A part that is not listed comes after the listed ones, by its own priority.
  order: string[];
  // Part ids that are left out. A trailing * matches every id with that start.
  off: string[];
  // The user's wording by part id; {{original}} in it stands for the built-in text.
  text: Record<string, string>;
  custom: CustomPart[];
}

export const EMPTY_LAYOUT: PromptLayout = { order: [], off: [], text: {}, custom: [] };

export interface KnownPart {
  id: string;
  label: string;
  // Where the part sits when it is sent, and its priority there, which gives the default order.
  place: 'system' | 'chat';
  priority: number;
  editable?: boolean;
  // Has no built-in text: it is sent only when the layout gives it one.
  own?: boolean;
}

// The chat messages: they can be turned off, but their place is fixed between the system message and the notes.
export const HISTORY_ID = 'chat:history';

export const KNOWN_PARTS: KnownPart[] = [
  { id: 'core:main', label: 'Main instruction', place: 'system', priority: -1, editable: true, own: true },
  { id: 'core:impersonate', label: 'Instruction for writing as the user, the narrator or a crowd', place: 'system', priority: 0, editable: true },
  { id: 'core:role', label: 'Character description', place: 'system', priority: 0, editable: true },
  { id: 'core:awareness', label: 'Awareness of the other characters', place: 'system', priority: 6, editable: true },
  { id: 'core:writing', label: 'Writing instructions', place: 'system', priority: 10, editable: true },
  { id: 'core:user', label: 'Your persona', place: 'system', priority: 20, editable: true },
  { id: 'core:scenario', label: 'Scenario', place: 'system', priority: 22, editable: true, own: true },
  { id: 'core:no-user', label: 'Note that nobody else takes part', place: 'system', priority: 25, editable: true },
  { id: 'core:paragraphs', label: 'Paragraph limit', place: 'system', priority: 30, editable: true },
  { id: 'core:authors-note', label: "Author's note", place: 'system', priority: 40, editable: true },
  { id: 'lorebook:entries', label: 'Lorebook entries', place: 'system', priority: 40 },
  { id: 'databank:passages', label: 'Parts of attached documents', place: 'system', priority: 43 },
  { id: 'memories:notes', label: 'Memory notes', place: 'system', priority: 45 },
  { id: 'recall:messages', label: 'Recalled messages', place: 'system', priority: 46 },
  { id: 'summaries:story', label: 'Story summary', place: 'system', priority: 50 },
  { id: 'websearch:results', label: 'Web search results', place: 'chat', priority: 60 },
  { id: 'core:reminder', label: 'Character reminder', place: 'chat', priority: 0, editable: true },
  { id: 'objective:task', label: 'Current objective', place: 'chat', priority: 30 },
  { id: 'core:user-reminder', label: 'Reminder about you', place: 'chat', priority: 5, editable: true },
  { id: 'core:post-history', label: 'Instruction after the chat history', place: 'chat', priority: 10, editable: true, own: true },
  { id: 'lorebook:depth-*', label: 'Lorebook entries placed at a depth', place: 'chat', priority: 40 },
];

export const CUSTOM_TEXT_MAX = 20000;
export const CUSTOM_PARTS_MAX = 30;

const stringList = (value: unknown, max: number): string[] => (Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim() !== ''))].slice(0, max) : []);

export function cleanLayout(value: unknown): PromptLayout {
  const input = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const texts = input.text && typeof input.text === 'object' && !Array.isArray(input.text) ? Object.entries(input.text as Record<string, unknown>) : [];
  const custom = (Array.isArray(input.custom) ? input.custom : []).slice(0, CUSTOM_PARTS_MAX).flatMap((entry): CustomPart[] => {
    const part = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
    const id = typeof part.id === 'string' ? part.id.replace(/[^a-z0-9_-]/gi, '').slice(0, 40) : '';
    if (!id) return [];
    const depth = typeof part.depth === 'number' && Number.isFinite(part.depth) ? Math.min(Math.max(Math.floor(part.depth), 0), 200) : 4;
    return [
      {
        id,
        label: typeof part.label === 'string' && part.label.trim() ? part.label.slice(0, 80) : id,
        text: typeof part.text === 'string' ? part.text.slice(0, CUSTOM_TEXT_MAX) : '',
        place: part.place === 'beforeLast' || part.place === 'atDepth' ? part.place : 'system',
        depth,
        ...(part.role === 'user' || part.role === 'assistant' ? { role: part.role } : {}),
      },
    ];
  });
  const seen = new Set<string>();
  return {
    order: stringList(input.order, 200),
    off: stringList(input.off, 200),
    text: Object.fromEntries(texts.filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '').map(([id, text]) => [id, text.slice(0, CUSTOM_TEXT_MAX)])),
    custom: custom.filter((part) => (seen.has(part.id) ? false : (seen.add(part.id), true))),
  };
}

export function cleanLayouts(value: unknown): Record<string, PromptLayout> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([name]) => name.trim() !== '').map(([name, layout]) => [name, cleanLayout(layout)]));
}

const matches = (pattern: string, id: string): boolean => (pattern.endsWith('*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id);

export interface LayoutSection {
  id: string;
  text: string;
  position: PartPlace;
  depth?: number;
  priority: number;
  role?: PartRole;
}

// Runs on the sections that have text: it adds the user's own parts, drops the ones turned off and swaps in the user's wording.
export function applyLayout<T extends LayoutSection>(sections: T[], layout: PromptLayout): T[] {
  const own = KNOWN_PARTS.filter((part) => part.own && layout.text[part.id]?.trim()).map((part) => ({ id: part.id, text: '', position: part.place === 'system' ? 'system' : 'atDepth', depth: 0, priority: part.priority }) as T);
  const custom = layout.custom.filter((part) => part.text.trim()).map((part) => ({ id: `custom:${part.id}`, text: part.text, position: part.place, depth: part.depth, role: part.role, priority: 60 }) as T);
  return [...sections, ...own, ...custom]
    .filter((section) => !layout.off.some((pattern) => matches(pattern, section.id)))
    .map((section) => {
      const replacement = layout.text[section.id];
      return replacement?.trim() ? { ...section, text: replacement.replace(/\{\{original\}\}/gi, () => section.text) } : section;
    })
    .filter((section) => section.text.trim());
}

// The order of sections: parts the layout lists first, in its order, then the rest by priority.
export function sectionOrder<T extends LayoutSection>(layout: PromptLayout): (a: T, b: T) => number {
  const rank = (section: T): number => {
    const at = layout.order.findIndex((pattern) => matches(pattern, section.id));
    if (at >= 0) return at;
    // A saved order from before the main instruction existed must not push it to the end.
    return section.id === 'core:main' ? -1 : Number.POSITIVE_INFINITY;
  };
  return (a, b) => {
    const left = rank(a);
    const right = rank(b);
    if (left !== right) return left === Number.POSITIVE_INFINITY ? 1 : right === Number.POSITIVE_INFINITY ? -1 : left - right;
    return a.priority - b.priority;
  };
}

// The part ids in the order a prompt has them by default, then the custom parts of the layout.
export function defaultOrder(layout: PromptLayout): string[] {
  const known = [...KNOWN_PARTS].sort((a, b) => (a.place === b.place ? a.priority - b.priority : a.place === 'system' ? -1 : 1)).map((part) => part.id);
  return [...known, ...layout.custom.map((part) => `custom:${part.id}`)];
}

// Which side of the chat history a part of the manager is on.
export function partPlace(id: string, layout: PromptLayout): 'system' | 'chat' {
  const custom = layout.custom.find((part) => `custom:${part.id}` === id);
  if (custom) return custom.place === 'system' ? 'system' : 'chat';
  return KNOWN_PARTS.find((part) => part.id === id)?.place ?? 'chat';
}

export function partLabel(id: string, layout: PromptLayout): string {
  return layout.custom.find((part) => `custom:${part.id}` === id)?.label ?? KNOWN_PARTS.find((part) => matches(part.id, id))?.label ?? id;
}

// The ids to show in the manager: system message parts then the ones near the end, each in the layout's order, then default order.
export function shownOrder(layout: PromptLayout): string[] {
  const all = defaultOrder(layout);
  const listed = layout.order.filter((id) => all.includes(id));
  if (!listed.includes('core:main')) listed.unshift('core:main');
  const ordered = [...listed, ...all.filter((id) => !listed.includes(id))];
  return [...ordered.filter((id) => partPlace(id, layout) === 'system'), ...ordered.filter((id) => partPlace(id, layout) === 'chat')];
}
