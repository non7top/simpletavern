import { estimateTokens } from '../../shared/tokens';

export type DocumentScope = 'global' | 'character' | 'chat';

export const MAX_DOCUMENT_CHARS = 2_000_000;
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_PDF_PAGES = 1000;

export interface NewDocument {
  scope: DocumentScope;
  // The chat or character id; 0 for a global document.
  ownerId: number;
  name: string;
  text: string;
}

export function cleanDocument(value: unknown): NewDocument {
  const input = (value ?? {}) as Record<string, unknown>;
  const scope = input.scope;
  if (scope !== 'global' && scope !== 'character' && scope !== 'chat') throw new Error('Choose what the document is attached to.');
  const name = typeof input.name === 'string' ? input.name.trim().slice(0, 200) : '';
  if (!name) throw new Error('The document has no file name.');
  const text = typeof input.text === 'string' ? input.text : '';
  if (!text.trim()) throw new Error(`${name} is empty.`);
  if (text.includes('\u0000')) throw new Error(`${name} is not a text file.`);
  if (text.length > MAX_DOCUMENT_CHARS) throw new Error(`${name} is longer than ${MAX_DOCUMENT_CHARS} characters.`);
  return { scope, ownerId: scope === 'global' ? 0 : Number(input.ownerId), name, text };
}

export const isPdf = (name: string): boolean => /\.pdf$/i.test(name.trim());

export interface Passage {
  title: string;
  text: string;
}

const entry = (passage: Passage) => `[${passage.title}]\n${passage.text}`;

// Passages in the order given, skipping any that would pass the budget.
export function fitPassages(passages: Passage[], tokens: number): Passage[] {
  const picked: Passage[] = [];
  let used = 0;
  for (const passage of passages) {
    const cost = estimateTokens(entry(passage));
    if (used + cost > tokens) continue;
    used += cost;
    picked.push(passage);
  }
  return picked;
}

export const formatPassages = (passages: Passage[]): string => `From the attached documents:\n\n${passages.map(entry).join('\n\n')}`;
