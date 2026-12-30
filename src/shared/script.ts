import { type CommandInfo, MAX_ITERATIONS, type ParsedCommand, skipMacro, splitLine, toCommand } from './commands';

// Longest text a command may take or return: a loop can double a variable every round.
export const MAX_TEXT = 200_000;
const MAX_NESTING = 10;
const OPERATORS = ['==', '!=', '<', '<=', '>', '>=', 'contains'] as const;

export interface Condition {
  not: boolean;
  left: string;
  op?: (typeof OPERATORS)[number];
  right?: string;
}

export type Step =
  | { kind: 'command'; command: ParsedCommand }
  | { kind: 'if'; condition: Condition; then: Step[]; otherwise: Step[] }
  | { kind: 'while'; condition: Condition; body: Step[] }
  | { kind: 'times'; count: string; body: Step[] };

interface Word {
  text: string;
  quoted: boolean;
}

export interface ScriptHost {
  run: (command: ParsedCommand, pipe: string) => Promise<string>;
  // Expands the macros of one value of a condition or count.
  expand: (text: string, pipe: string) => string;
  // Asked before every command and loop round.
  stopped: () => Promise<boolean>;
}

export function checkLength(text: string): string {
  if (text.length > MAX_TEXT) throw new Error(`A text in a command line grew over ${MAX_TEXT} characters`);
  return text;
}

// The values before the first block, and the text from that block on.
function readHead(args: string): { words: Word[]; rest: string } {
  const words: Word[] = [];
  let at = 0;
  while (at < args.length && !args.startsWith('{:', at)) {
    if (/\s/.test(args[at])) at++;
    else if (args[at] === '"') {
      const end = args.indexOf('"', at + 1);
      if (end < 0) throw new Error('A quote is not closed');
      words.push({ text: args.slice(at + 1, end), quoted: true });
      at = end + 1;
    } else {
      const start = at;
      while (at < args.length && !/\s/.test(args[at]) && !args.startsWith('{:', at)) at = args.startsWith('{{', at) ? skipMacro(args, at) : at + 1;
      words.push({ text: args.slice(start, at), quoted: false });
    }
  }
  return { words, rest: args.slice(at) };
}

function readBlock(text: string, name: string): { body: string; rest: string } {
  if (!text.startsWith('{:')) throw new Error(`/${name} needs a {: block :}`);
  let depth = 0;
  for (let at = 0; at < text.length; ) {
    if (text.startsWith('{{', at)) at = skipMacro(text, at);
    else if (text.startsWith('{:', at)) {
      depth++;
      at += 2;
    } else if (text.startsWith(':}', at)) {
      depth--;
      at += 2;
      if (depth === 0) return { body: text.slice(2, at - 2).trim(), rest: text.slice(at).trim() };
    } else at++;
  }
  throw new Error(`A {: block of /${name} is not closed`);
}

function readCondition(words: Word[], name: string): Condition {
  const not = words[0]?.quoted === false && words[0].text === 'not';
  const [left, op, right, ...more] = not ? words.slice(1) : words;
  if (left && !op) return { not, left: left.text };
  const known = OPERATORS.find((operator) => !op?.quoted && operator === op?.text);
  if (!left || !known || !right || more.length) throw new Error(`/${name} needs a value, or two around ${OPERATORS.join(' ')}; put quotes around a value with spaces`);
  return { not, left: left.text, op: known, right: right.text };
}

export function holds(condition: Condition, value: (text: string) => string): boolean {
  const left = value(condition.left).trim();
  let result: boolean;
  if (condition.op === undefined) result = !['', '0', 'false'].includes(left.toLowerCase());
  else {
    const right = value(condition.right ?? '').trim();
    const numbers = left !== '' && right !== '' && Number.isFinite(Number(left)) && Number.isFinite(Number(right));
    const order = () => {
      if (!numbers) throw new Error(`${condition.op} needs two numbers, not "${left.slice(0, 40)}" and "${right.slice(0, 40)}"`);
      return Number(left) - Number(right);
    };
    if (condition.op === 'contains') result = left.includes(right);
    else if (condition.op === '==') result = numbers ? Number(left) === Number(right) : left === right;
    else if (condition.op === '!=') result = numbers ? Number(left) !== Number(right) : left !== right;
    else if (condition.op === '<') result = order() < 0;
    else if (condition.op === '<=') result = order() <= 0;
    else if (condition.op === '>') result = order() > 0;
    else result = order() >= 0;
  }
  return result !== condition.not;
}

function compileStep(command: ParsedCommand, known: CommandInfo[], depth: number): Step {
  const { name, args } = command;
  if (!known.some((entry) => entry.name === name)) throw new Error(`Unknown command /${name}`);
  if (name !== 'if' && name !== 'while' && name !== 'times') return { kind: 'command', command };
  if (depth >= MAX_NESTING) throw new Error(`Blocks go ${MAX_NESTING} deep at most`);
  const { words, rest } = readHead(args);
  const first = readBlock(rest, name);
  let after = first.rest;
  const block = (body: string): Step[] => {
    if (!body) return [];
    return splitLine(body, known).map((part) => {
      if (!/^\s*\/\w+/.test(part)) throw new Error('A block holds commands only');
      return compileStep(toCommand(part), known, depth + 1);
    });
  };
  const then = block(first.body);
  let otherwise: Step[] = [];
  const elsePart = name === 'if' ? /^else\s*(?=\{:)/i.exec(after) : null;
  if (elsePart) {
    const second = readBlock(after.slice(elsePart[0].length), name);
    otherwise = block(second.body);
    after = second.rest;
  }
  if (after) throw new Error(`Unexpected text after the block of /${name}; join commands with |`);
  if (name === 'times') {
    if (words.length !== 1) throw new Error('/times needs one number before the block');
    return { kind: 'times', count: words[0].text, body: then };
  }
  const condition = readCondition(words, name);
  return name === 'if' ? { kind: 'if', condition, then, otherwise } : { kind: 'while', condition, body: then };
}

// Parses every block and checks every name before anything runs.
export const compileScript = (commands: ParsedCommand[], known: CommandInfo[]): Step[] => commands.map((command) => compileStep(command, known, 0));

// Returns the result of the last command that ran.
export async function runScript(steps: Step[], host: ScriptHost): Promise<string> {
  let pipe = '';
  // Shared by all loops of the line, so nesting does not multiply it.
  let rounds = 0;
  let stopped = false;
  const value = (text: string) => host.expand(text, pipe);
  const halted = async () => {
    stopped ||= await host.stopped();
    return stopped;
  };
  const round = () => {
    if (++rounds > MAX_ITERATIONS) throw new Error(`The command line was ended after ${MAX_ITERATIONS} loop rounds`);
  };
  const walk = async (list: Step[]): Promise<void> => {
    for (const step of list) {
      if (await halted()) return;
      if (step.kind === 'command') pipe = checkLength(await host.run(step.command, pipe));
      else if (step.kind === 'if') await walk(holds(step.condition, value) ? step.then : step.otherwise);
      else if (step.kind === 'while') {
        while (!(await halted()) && holds(step.condition, value)) {
          round();
          await walk(step.body);
        }
      } else {
        const count = value(step.count).trim();
        if (!/^\d+$/.test(count) || Number(count) > MAX_ITERATIONS) throw new Error(`/times needs a whole number up to ${MAX_ITERATIONS}, not "${count.slice(0, 40)}"`);
        for (let at = 0; at < Number(count) && !(await halted()); at++) {
          round();
          await walk(step.body);
        }
      }
    }
  };
  await walk(steps);
  return pipe;
}
