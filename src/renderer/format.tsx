import type { ReactNode } from 'react';

const INLINE = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;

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
