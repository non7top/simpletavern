import type { ReactNode } from 'react';

const INLINE = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;

// Decimal units, as LM Studio shows model sizes.
export function formatSize(bytes: number | null): string {
  if (bytes === null) return '';
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 1 : 2)} GB`;
  return `${Math.max(Math.round(bytes / 1e6), 1)} MB`;
}

export function macros(text: string, characterName: string, userName: string): string {
  return text.replace(/\{\{char\}\}/gi, characterName).replace(/\{\{user\}\}/gi, userName);
}

// Paragraphs, **bold** and *italic*; no HTML is ever injected.
export function formatText(text: string): ReactNode {
  return text.split(/\n{2,}/).map((paragraph, index) => (
    <p key={index}>
      {paragraph.split(INLINE).map((part, partIndex) => {
        const key = partIndex;
        if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={key}>{part.slice(2, -2)}</strong>;
        if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={key}>{part.slice(1, -1)}</em>;
        return part;
      })}
    </p>
  ));
}
