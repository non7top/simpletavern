import { Fragment, type ReactNode, createElement } from 'react';
import { type InlineNode, parseInlineHtml } from '../shared/inlineHtml';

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

const markdown = (text: string): ReactNode[] =>
  text.split(INLINE).map((part, index) => {
    const key = index;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={key}>{part.slice(2, -2)}</strong>;
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return <em key={key}>{part.slice(1, -1)}</em>;
    return part;
  });

function renderInline(nodes: InlineNode[], prefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}${index}`;
    if (typeof node === 'string') return <Fragment key={key}>{markdown(node)}</Fragment>;
    if (node.tag === 'br') return <br key={key} />;
    return createElement(node.tag, { key, style: node.style }, renderInline(node.children, `${key}.`));
  });
}

// Paragraphs, **bold**, *italic* and a few inline tags; the tags are rebuilt as elements, so no HTML is ever injected.
export function formatText(text: string): ReactNode {
  return text.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{renderInline(parseInlineHtml(paragraph), '')}</p>);
}
