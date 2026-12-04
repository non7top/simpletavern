import type { InitialMessage } from './types';

const TAGS: Record<string, string> = { ai: 'AI', user: 'USER', system: 'SYSTEM' };
const TAG_LINE = /^\[(AI|USER|SYSTEM)\]:[ \t]?/i;

// The "[AI]: ... [USER]: ..." text format of the Perchance character form. Text before the first tag is the AI's.
export function parseInitialMessages(text: string): InitialMessage[] {
  const messages: InitialMessage[] = [];
  let current: { author: string; lines: string[] } | null = null;
  const flush = () => {
    if (!current) return;
    const content = current.lines.join('\n').trim();
    if (content) messages.push({ author: current.author, content });
  };
  for (const line of text.split(/\r?\n/)) {
    const tag = TAG_LINE.exec(line);
    if (tag) {
      flush();
      current = { author: tag[1].toLowerCase(), lines: [line.slice(tag[0].length)] };
    } else {
      current ??= { author: 'ai', lines: [] };
      current.lines.push(line);
    }
  }
  flush();
  return messages;
}

export function formatInitialMessages(messages: InitialMessage[]): string {
  return messages.map((message) => `[${TAGS[message.author] ?? 'AI'}]: ${message.content}`).join('\n\n');
}
