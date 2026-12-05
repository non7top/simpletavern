import type { Shortcut } from './types';

const NEWLINE = '\\n';
const yes = (value: boolean | undefined): string => (value === true ? 'yes' : 'no');
const flag = (value: string | undefined): boolean => /^(yes|true)$/i.test((value ?? '').trim());

// The text of the shortcut editor: one block per shortcut, @key=value lines, blank lines between blocks, as on Perchance.
export function formatShortcuts(shortcuts: Shortcut[]): string {
  return shortcuts
    .map((shortcut) =>
      [
        `@name=${shortcut.name}`,
        `@message=${shortcut.message.replace(/\r?\n/g, NEWLINE)}`,
        `@insertionType=${shortcut.insertionType}`,
        `@autoSend=${yes(shortcut.autoSend)}`,
        `@clearAfterSend=${yes(shortcut.clearAfterSend as boolean | undefined)}`,
        ...(shortcut.autoReply === true ? ['@autoReply=yes'] : []),
      ].join('\n'),
    )
    .join('\n\n');
}

export function parseShortcuts(text: string): Shortcut[] {
  const blocks = text.split(/\r?\n\s*\r?\n/).filter((block) => block.trim());
  return blocks.map((block, index) => {
    const fields: Record<string, string> = {};
    for (const line of block.split(/\r?\n/)) {
      const match = /^@(\w+)=(.*)$/.exec(line.trim());
      if (match) fields[match[1]] = match[2];
    }
    const name = (fields.name ?? '').trim();
    const message = (fields.message ?? '').split(NEWLINE).join('\n');
    if (!name || !message.trim()) throw new Error(`Shortcut ${index + 1} needs both @name= and @message=`);
    const shortcut: Shortcut = { name, message, insertionType: (fields.insertionType ?? 'replace').trim() || 'replace', autoSend: flag(fields.autoSend), clearAfterSend: flag(fields.clearAfterSend), type: 'message' };
    if (flag(fields.autoReply)) shortcut.autoReply = true;
    return shortcut;
  });
}
