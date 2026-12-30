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
  { name: 'help', usage: '/help', help: 'List the commands.', bare: true },
];

export interface ParsedCommand {
  name: string;
  args: string;
}

const escapeName = (name: string) => name.replace(/[^\w]/g, '\\$&');

// Null when the text is an ordinary message. A "|" ends a command only when a known command follows it.
export function parseCommands(text: string, commands: CommandInfo[] = CORE_COMMANDS): ParsedCommand[] | null {
  const trimmed = text.trimStart();
  const spaced = /^\/\w+[ \t]/.test(trimmed);
  const lone = /^\/(\w+)\s*$/.exec(trimmed)?.[1].toLowerCase();
  if (!spaced && !commands.some((command) => command.bare && command.name === lone) && !/^\/\w+\s*\|\s*\//.test(trimmed)) return null;
  const pipe = new RegExp(`\\|\\s*(?=/(?:${commands.map((command) => escapeName(command.name)).join('|')})(?!\\w))`, 'i');
  return trimmed.split(pipe).map((part) => {
    const match = /^\/(\w+)\s*([\s\S]*)$/.exec(part.trim());
    return { name: match?.[1].toLowerCase() ?? '', args: match?.[2].trim() ?? '' };
  });
}

export const isCommand = (text: string): boolean => parseCommands(text) !== null;

export const commandHelp = (commands: CommandInfo[]): string =>
  [...commands.map((command) => `${command.usage}\n    ${command.help}`), 'Join commands with | to pass the result on: it replaces {{pipe}}, or is used when a command has no text of its own.'].join('\n');
