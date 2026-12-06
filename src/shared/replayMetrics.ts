export interface Analysis {
  length: number;
  person: 'first' | 'third' | 'mixed' | 'none';
  restates: boolean;
  labelLeak: boolean;
  writesOther: boolean;
}

interface Context {
  instruction: string;
  own: string;
  other: string;
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Speech in quotes is left out, because a character says "I" in every person of narration. The person is read from how each
// stretch of narration opens, because "her" in a line about the other character says nothing about the writer's person.
export function analyze(text: string, { instruction, own, other }: Context): Analysis {
  const stretches = text.split(/"[^"]*"/).map((part) => part.replace(/^[\s*_]+/, '')).filter((part) => part !== '');
  const first = stretches.some((part) => /^(I|I'm|I'll|I've|I'd|My)\b/.test(part));
  const third = stretches.some((part) => new RegExp(`^(He|She|They|His|Her|Their|${escapeRegex(own)})\\b`).test(part));
  const label = (name: string) => new RegExp(`(^|\\n)\\s*(\\[\\[${escapeRegex(name)}[^\\]]*\\]\\]|${escapeRegex(name)})\\s*:`, 'i');
  return {
    length: text.trim().length,
    person: first && third ? 'mixed' : first ? 'first' : third ? 'third' : 'none',
    restates: instruction.trim() !== '' && text.trim().length < instruction.trim().length * 2.5,
    labelLeak: /^\s*\[\[[^\]\n]{1,40}\]\]\s*:/.test(text) || label(own).test(text.split('\n')[0] ?? ''),
    writesOther: label(other).test(text),
  };
}
