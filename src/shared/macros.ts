export interface MacroContext {
  char: string;
  user: string;
  now?: Date;
  random?: () => number;
  // The text of the newest message, and of the newest message the user wrote.
  lastMessage?: string;
  input?: string;
  // The result of the command before this one.
  pipe?: string;
  // Chat variables. setvar, incvar and decvar change this object.
  variables?: Record<string, string>;
}

const MAX_DICE = 100;
const MAX_SIDES = 1_000_000;
const MAX_DEPTH = 5;
const MACRO = /^\{\{\s*([a-z]+)\s*(?:(::|:)([\s\S]*))?\}\}$/i;

const two = (value: number) => String(value).padStart(2, '0');

export function rollDice(spec: string, random: () => number): string | null {
  const match = /^\s*(?:(\d*)d(\d+)\s*([+-]\s*\d+)?|(\d+))\s*$/i.exec(spec);
  if (!match) return null;
  const count = match[4] !== undefined ? 1 : match[1] ? Number(match[1]) : 1;
  const sides = Number(match[4] ?? match[2]);
  const bonus = match[3] ? Number(match[3].replace(/\s+/g, '')) : 0;
  if (count < 1 || count > MAX_DICE || sides < 1 || sides > MAX_SIDES) return null;
  let total = bonus;
  for (let die = 0; die < count; die++) total += 1 + Math.floor(random() * sides);
  return String(total);
}

function one(match: string, name: string, separator: string | undefined, argument: string | undefined, context: MacroContext): string {
  const key = name.toLowerCase();
  const bare = separator === undefined;
  const random = context.random ?? Math.random;
  const variables = context.variables ?? {};
  if (bare) {
    if (key === 'char') return context.char;
    if (key === 'user') return context.user;
    if (key === 'time') {
      const now = context.now ?? new Date();
      return `${two(now.getHours())}:${two(now.getMinutes())}`;
    }
    if (key === 'date') {
      const now = context.now ?? new Date();
      return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
    }
    if (key === 'lastmessage') return context.lastMessage ?? '';
    if (key === 'input') return context.input ?? '';
    if (key === 'pipe') return context.pipe ?? match;
    return match;
  }
  const arg = argument ?? '';
  if (key === 'random') {
    const options = (separator === '::' ? arg.split('::') : arg.split(',')).map((option) => option.trim());
    return options.length > 0 && options.some(Boolean) ? options[Math.floor(random() * options.length)] : match;
  }
  if (key === 'roll' && separator === ':') return rollDice(arg, random) ?? match;
  if (separator !== '::') return match;
  if (key === 'getvar') return variables[arg.trim()] ?? '';
  if (key === 'setvar') {
    const at = arg.indexOf('::');
    const variable = (at < 0 ? arg : arg.slice(0, at)).trim();
    if (!variable || at < 0) return match;
    variables[variable] = arg.slice(at + 2);
    return '';
  }
  if (key === 'incvar' || key === 'decvar') {
    const variable = arg.trim();
    if (!variable) return match;
    const current = Number(variables[variable]);
    const next = (Number.isFinite(current) ? current : 0) + (key === 'incvar' ? 1 : -1);
    variables[variable] = String(next);
    return String(next);
  }
  return match;
}

// Unknown macros stay as written. Macros inside the arguments of another macro are expanded first, up to a few levels.
export function expandMacros(text: string, context: MacroContext): string {
  return scan(text, context, 0);
}

// The end of the macro that opens at `open`, counting nested braces, or -1 when it is never closed.
function closeOf(text: string, open: number): number {
  let level = 0;
  for (let at = open; at < text.length - 1; ) {
    if (text.startsWith('{{', at)) {
      level++;
      at += 2;
    } else if (text.startsWith('}}', at)) {
      level--;
      at += 2;
      if (level === 0) return at;
    } else at++;
  }
  return -1;
}

// Left to right, inner macros first. What a macro returns is never scanned again, so text from a message or a variable is not expanded.
function scan(text: string, context: MacroContext, depth: number): string {
  let out = '';
  let at = 0;
  while (at < text.length) {
    const open = text.indexOf('{{', at);
    if (open < 0) return out + text.slice(at);
    out += text.slice(at, open);
    const close = closeOf(text, open);
    if (close < 0) {
      out += '{{';
      at = open + 2;
      continue;
    }
    const inner = text.slice(open + 2, close - 2);
    const whole = `{{${depth < MAX_DEPTH ? scan(inner, context, depth + 1) : inner}}}`;
    const parts = MACRO.exec(whole);
    out += parts ? one(whole, parts[1], parts[2], parts[3], context) : whole;
    at = close;
  }
  return out;
}

// The chat variables as one name=value line each, and back.
export function formatVariables(variables: Record<string, string>): string {
  return Object.entries(variables)
    .map(([name, value]) => `${name}=${value.replace(/\n/g, ' ')}`)
    .join('\n');
}

export function parseVariables(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    const name = (at < 0 ? '' : line.slice(0, at)).trim();
    if (name && !name.includes('{') && !name.includes('}')) result[name] = line.slice(at + 1).trim();
  }
  return result;
}

export function readVariables(thread: Record<string, unknown>): Record<string, string> {
  const value = thread.variables;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([name, item]) => (typeof item === 'string' ? [[name, item]] : [])));
}
