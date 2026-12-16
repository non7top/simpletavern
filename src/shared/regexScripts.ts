// 'input' rewrites what you send before it is stored, 'output' what the model wrote before it is stored,
// 'display' only what is shown, 'prompt' only what is sent to the model. Stored text is never changed by the last two.
export type ScriptPlace = 'input' | 'output' | 'display' | 'prompt';
export type ScriptRole = 'user' | 'ai' | 'narrator';

export const SCRIPT_PLACES: ScriptPlace[] = ['input', 'output', 'display', 'prompt'];
export const SCRIPT_ROLES: ScriptRole[] = ['user', 'ai', 'narrator'];

export interface RegexScript {
  id: string;
  name: string;
  pattern: string;
  flags: string;
  // Groups as $1, the whole match as $&, and macros such as {{char}} and {{user}}.
  replacement: string;
  enabled: boolean;
  places: ScriptPlace[];
  roles: ScriptRole[];
  // Messages counted back from the newest one, which is 0. Only display and prompt look at them; maxDepth -1 is no limit.
  minDepth: number;
  maxDepth: number;
  // Only in chats with these characters; empty is every chat.
  characterIds: number[];
}

export const MAX_SCRIPTS = 100;
export const MAX_PATTERN = 1000;
export const MAX_REPLACEMENT = 10000;
export const ALLOWED_FLAGS = 'gimsuy';

const flagsOf = (value: unknown): string => {
  const given = typeof value === 'string' ? value : 'g';
  return [...new Set(given)].filter((flag) => ALLOWED_FLAGS.includes(flag)).join('');
};

const depth = (value: unknown, fallback: number, min: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.max(Math.floor(value), min) : fallback);

export function newScript(id: string): RegexScript {
  return { id, name: 'New script', pattern: '', flags: 'g', replacement: '', enabled: true, places: ['display'], roles: [...SCRIPT_ROLES], minDepth: 0, maxDepth: -1, characterIds: [] };
}

export function cleanScript(value: unknown, fallbackId: string): RegexScript | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  const places = Array.isArray(input.places) ? SCRIPT_PLACES.filter((place) => (input.places as unknown[]).includes(place)) : ['display' as const];
  const roles = Array.isArray(input.roles) ? SCRIPT_ROLES.filter((role) => (input.roles as unknown[]).includes(role)) : [...SCRIPT_ROLES];
  const minDepth = depth(input.minDepth, 0, 0);
  const maxDepth = depth(input.maxDepth, -1, -1);
  return {
    id: typeof input.id === 'string' && input.id ? input.id.slice(0, 80) : fallbackId,
    name: typeof input.name === 'string' && input.name.trim() ? input.name.trim().slice(0, 200) : 'Script',
    pattern: typeof input.pattern === 'string' ? input.pattern.slice(0, MAX_PATTERN) : '',
    flags: flagsOf(input.flags),
    replacement: typeof input.replacement === 'string' ? input.replacement.slice(0, MAX_REPLACEMENT) : '',
    enabled: input.enabled !== false,
    places,
    roles,
    minDepth,
    maxDepth: maxDepth >= 0 && maxDepth < minDepth ? minDepth : maxDepth,
    characterIds: Array.isArray(input.characterIds) ? [...new Set(input.characterIds.filter((id): id is number => Number.isInteger(id) && id > 0))] : [],
  };
}

export function cleanScripts(value: unknown): RegexScript[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const scripts: RegexScript[] = [];
  for (const [index, item] of value.slice(0, MAX_SCRIPTS).entries()) {
    const script = cleanScript(item, `script-${index + 1}`);
    if (!script) continue;
    let id = script.id;
    for (let n = 2; seen.has(id); n += 1) id = `${script.id}-${n}`;
    seen.add(id);
    scripts.push({ ...script, id });
  }
  return scripts;
}

export interface ScriptTarget {
  place: ScriptPlace;
  role: ScriptRole;
  // Messages after this one in the chat; 0 for the newest and for text that is being written.
  depth: number;
  // The character of the chat.
  chatCharacterId: number;
}

export function scriptApplies(script: RegexScript, target: ScriptTarget): boolean {
  if (!script.enabled || !script.pattern || !script.places.includes(target.place) || !script.roles.includes(target.role)) return false;
  if (script.characterIds.length > 0 && !script.characterIds.includes(target.chatCharacterId)) return false;
  if (target.place === 'display' || target.place === 'prompt') {
    if (target.depth < script.minDepth) return false;
    if (script.maxDepth >= 0 && target.depth > script.maxDepth) return false;
  }
  return true;
}

export const exportScripts = (scripts: RegexScript[]): string => `${JSON.stringify({ simpletavernRegexScripts: 1, scripts }, null, 2)}\n`;

// SillyTavern writes a script as /pattern/flags with {{match}} for the whole match; placement 1 is the user's input, 2 the model's output.
function fromSillyTavern(item: Record<string, unknown>, id: string): RegexScript | null {
  const find = typeof item.findRegex === 'string' ? item.findRegex : '';
  const slashed = /^\/([\s\S]*)\/([a-z]*)$/.exec(find);
  const placement = Array.isArray(item.placement) ? (item.placement as unknown[]) : [];
  const places: ScriptPlace[] = [];
  if (item.markdownOnly === true) places.push('display');
  if (item.promptOnly === true) places.push('prompt');
  if (places.length === 0) {
    if (placement.includes(1)) places.push('input');
    if (placement.includes(2)) places.push('output');
  }
  const roles: ScriptRole[] = placement.includes(1) && !placement.includes(2) ? ['user'] : placement.includes(2) && !placement.includes(1) ? ['ai', 'narrator'] : [...SCRIPT_ROLES];
  return cleanScript(
    {
      id,
      name: item.scriptName,
      pattern: slashed ? slashed[1] : find,
      flags: slashed ? slashed[2] : 'g',
      replacement: typeof item.replaceString === 'string' ? item.replaceString.replace(/\{\{match\}\}/gi, '$$&') : '',
      enabled: item.disabled !== true,
      places: places.length > 0 ? places : ['display'],
      roles,
      minDepth: typeof item.minDepth === 'number' ? item.minDepth : 0,
      maxDepth: typeof item.maxDepth === 'number' ? item.maxDepth : -1,
    },
    id,
  );
}

// Reads our own export, a list of scripts, or SillyTavern's files. Throws a message about what is wrong.
export function parseScripts(text: string, idPrefix: string): RegexScript[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This is not JSON.');
  }
  const list =
    Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).scripts) ? ((data as Record<string, unknown>).scripts as unknown[]) : data && typeof data === 'object' ? [data] : [];
  const scripts = list.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Record<string, unknown>;
    const id = `${idPrefix}-${index + 1}`;
    const script = 'findRegex' in record ? fromSillyTavern(record, id) : cleanScript({ ...record, id }, id);
    return script ? [script] : [];
  });
  if (scripts.length === 0) throw new Error('No scripts found in this text.');
  return scripts;
}
