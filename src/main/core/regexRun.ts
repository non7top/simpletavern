import vm from 'node:vm';
import { expandMacros, type MacroContext } from '../../shared/macros';
import { type RegexScript, type ScriptPlace, type ScriptRole, type ScriptTarget, scriptApplies } from '../../shared/regexScripts';
import type { Message } from '../../shared/types';

// The regex runs inside a vm so that a pattern that backtracks forever is cut off instead of freezing the app.
export const SCRIPT_TIMEOUT_MS = 100;

const sandbox = { text: '', source: '', flags: '', replacement: '' };
const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
const program = new vm.Script('text.replace(new RegExp(source, flags), replacement)');

// A `$` in a name or variable must not read as a replacement pattern such as $1.
const literal = (text: string) => text.replace(/\$/g, '$$$$');

function replacementFor(script: RegexScript, macros: MacroContext): string {
  const safe: MacroContext = {
    ...macros,
    char: literal(macros.char),
    user: literal(macros.user),
    lastMessage: literal(macros.lastMessage ?? ''),
    input: literal(macros.input ?? ''),
    variables: Object.fromEntries(Object.entries(macros.variables ?? {}).map(([name, value]) => [name, literal(value)])),
  };
  return expandMacros(script.replacement, safe);
}

export type RunResult = { ok: true; text: string } | { ok: false; error: string };

export function runScript(script: RegexScript, text: string, macros: MacroContext, timeout = SCRIPT_TIMEOUT_MS): RunResult {
  sandbox.text = text;
  sandbox.source = script.pattern;
  sandbox.flags = script.flags;
  sandbox.replacement = replacementFor(script, macros);
  try {
    return { ok: true, text: String(program.runInContext(context, { timeout })) };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { ok: false, error: code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? `took longer than ${timeout} ms and was stopped` : error instanceof Error ? error.message : String(error) };
  } finally {
    sandbox.text = '';
  }
}

export interface Applied {
  text: string;
  // Scripts that were skipped for this text, with the reason.
  stopped: { name: string; error: string }[];
}

export function applyScripts(scripts: RegexScript[], text: string, target: ScriptTarget, macros: MacroContext): Applied {
  const stopped: Applied['stopped'] = [];
  let result = text;
  for (const script of scripts) {
    if (!scriptApplies(script, target)) continue;
    const run = runScript(script, result, macros);
    if (run.ok) result = run.text;
    else stopped.push({ name: script.name, error: run.error });
  }
  return { text: result, stopped };
}

export const roleOf = (message: Pick<Message, 'characterId'>): ScriptRole => (message.characterId === -1 ? 'user' : message.characterId === -2 ? 'narrator' : 'ai');

export function hasScriptsFor(scripts: RegexScript[] | undefined, place: ScriptPlace): boolean {
  return (scripts ?? []).some((script) => script.enabled && script.pattern !== '' && script.places.includes(place));
}

// The messages for the window: each carries `shown` when the display scripts change its text.
export function withDisplayText<T extends { id: number; characterId: number; message: string }>(scripts: RegexScript[] | undefined, listed: T[], chatCharacterId: number, macros: MacroContext): (T & { shown?: string })[] {
  const changed = rewriteMessages(scripts, 'display', listed, chatCharacterId, macros);
  return changed.size === 0 ? listed : listed.map((message) => (changed.has(message.id) ? { ...message, shown: changed.get(message.id) } : message));
}

// The text of each message after the scripts for `place`, counted back from the newest; a message nothing changes is left out.
export function rewriteMessages(scripts: RegexScript[] | undefined, place: 'display' | 'prompt', messages: { id: number; characterId: number; message: string }[], chatCharacterId: number, macros: MacroContext): Map<number, string> {
  const changed = new Map<number, string>();
  if (!hasScriptsFor(scripts, place)) return changed;
  messages.forEach((message, index) => {
    const { text } = applyScripts(scripts ?? [], message.message ?? '', { place, role: roleOf(message), depth: messages.length - 1 - index, chatCharacterId }, macros);
    if (text !== message.message) changed.set(message.id, text);
  });
  return changed;
}
