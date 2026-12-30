export const MAX_ITERATIONS = 100;

export interface CommandInfo {
  name: string;
  usage: string;
  help: string;
  // Runs with nothing after the name. The others need a space there, so a bare "/nar" stays an ordinary message, as in Perchance.
  bare?: boolean;
}

export const CORE_COMMANDS: CommandInfo[] = [
  { name: 'ai', usage: '/ai [@Name#id] [instruction]', help: 'A character writes a message.' },
  { name: 'user', usage: '/user [instruction]', help: 'The model writes your message.' },
  { name: 'nar', usage: '/nar [instruction]', help: 'The narrator writes a message.' },
  { name: 'sys', usage: '/sys [instruction]', help: 'The same as /nar.' },
  { name: 'image', usage: '/image [--num=N] [description]', help: 'Draw pictures of the scene.' },
  { name: 'sendas', usage: '/sendas @Name#id text, or /sendas name="Name" text', help: 'Add the text as it is, as a message from that name.' },
  { name: 'continue', usage: '/continue', help: 'Write more of the newest message.', bare: true },
  { name: 'trigger', usage: '/trigger [@Name#id]', help: 'Let the next character reply without a message from you.', bare: true },
  { name: 'gen', usage: '/gen instruction', help: 'Generate text without adding it to the chat.' },
  { name: 'echo', usage: '/echo text', help: 'Show the text without adding it to the chat.' },
  { name: 'setvar', usage: '/setvar name value', help: 'Set a chat variable.' },
  { name: 'getvar', usage: '/getvar name', help: 'Read a chat variable.' },
  { name: 'if', usage: '/if a == b {: commands :} else {: commands :}', help: 'Run one of two blocks. The else part may be left out.' },
  { name: 'while', usage: '/while a < b {: commands :}', help: 'Repeat the block while the condition holds.' },
  { name: 'times', usage: '/times N {: commands :}', help: 'Repeat the block N times.' },
  { name: 'help', usage: '/help', help: 'List the commands.', bare: true },
];

export interface ParsedCommand {
  name: string;
  args: string;
}

const escapeName = (name: string) => name.replace(/[^\w]/g, '\\$&');

// The index after the macro that opens at `at`; a macro that is never closed counts as two characters.
export function skipMacro(text: string, at: number): number {
  let level = 0;
  for (let next = at; next < text.length - 1; ) {
    if (text.startsWith('{{', next)) level++;
    else if (text.startsWith('}}', next)) level--;
    else {
      next++;
      continue;
    }
    next += 2;
    if (level === 0) return next;
  }
  return at + 2;
}

export const toCommand = (part: string): ParsedCommand => {
  const match = /^\/(\w+)\s*([\s\S]*)$/.exec(part.trim());
  return { name: match?.[1].toLowerCase() ?? '', args: match?.[2].trim() ?? '' };
};

// Blocks are read only after /if, /while and /times, so a "{:" in any other command is plain text.
const TAKES_BLOCKS = /\s*\/(?:if|while|times)(?!\w)/iy;

export function splitLine(text: string, commands: CommandInfo[]): string[] {
  const pipe = new RegExp(`\\|\\s*(?=/(?:${commands.map((command) => escapeName(command.name)).join('|')})(?!\\w))`, 'iy');
  const takesBlocks = (from: number) => {
    TAKES_BLOCKS.lastIndex = from;
    return TAKES_BLOCKS.test(text);
  };
  const parts: string[] = [];
  let start = 0;
  let blocks = takesBlocks(0);
  let depth = 0;
  for (let at = 0; at < text.length; ) {
    pipe.lastIndex = at;
    if (blocks && text.startsWith('{{', at)) at = skipMacro(text, at);
    else if (blocks && text.startsWith('{:', at)) {
      depth++;
      at += 2;
    } else if (depth > 0 && text.startsWith(':}', at)) {
      depth--;
      at += 2;
    } else if (depth === 0 && pipe.test(text)) {
      parts.push(text.slice(start, at));
      start = at = pipe.lastIndex;
      blocks = takesBlocks(start);
    } else at++;
  }
  parts.push(text.slice(start));
  return parts;
}

// Null when the text is an ordinary message. A "|" ends a command only when a known command follows it.
export function parseCommands(text: string, commands: CommandInfo[] = CORE_COMMANDS): ParsedCommand[] | null {
  const trimmed = text.trimStart();
  const spaced = /^\/\w+[ \t]/.test(trimmed);
  const lone = /^\/(\w+)\s*$/.exec(trimmed)?.[1].toLowerCase();
  if (!spaced && !commands.some((command) => command.bare && command.name === lone) && !/^\/\w+\s*\|\s*\//.test(trimmed)) return null;
  return splitLine(trimmed, commands).map(toCommand);
}

export const isCommand = (text: string): boolean => parseCommands(text) !== null;

export const commandHelp = (commands: CommandInfo[]): string =>
  [...commands.map((command) => `${command.usage}\n    ${command.help}`), 'Join commands with | to pass the result on: it replaces {{pipe}}, or is used when a command has no text of its own.', 'A condition is one value, or two around == != < <= > >= or contains, and may start with "not". Put quotes around a value with spaces.', `A {: block :} holds commands joined with |. A line runs at most ${MAX_ITERATIONS} loop rounds, and Stop ends it.`].join('\n');
