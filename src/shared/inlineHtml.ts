export interface InlineStyle {
  color?: string;
  fontSize?: string;
  fontStyle?: string;
  fontWeight?: string;
}

type ElementTag = 'i' | 'b' | 'u' | 'span';

export type InlineNode = string | { tag: 'br' } | { tag: ElementTag; style?: InlineStyle; children: InlineNode[] };

interface OpenNode {
  tag: ElementTag;
  style?: InlineStyle;
  children: InlineNode[];
}

const TAG = /<(\/?)(i|em|b|strong|u|span|br)((?:\s[^<>]*)?)\/?>/gi;
const ELEMENT: Record<string, ElementTag> = { i: 'i', em: 'i', b: 'b', strong: 'b', u: 'u', span: 'span' };
const COLOR = /^(?:#[0-9a-f]{3,8}|[a-z]{3,20}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\))$/i;
const FONT_SIZE = /^(\d{1,3}(?:\.\d+)?)(%|em)$/;

function parseStyle(attributes: string): InlineStyle | undefined {
  const match = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attributes);
  if (!match) return undefined;
  const style: InlineStyle = {};
  for (const declaration of (match[1] ?? match[2] ?? '').split(';')) {
    const [property, ...rest] = declaration.split(':');
    const value = rest.join(':').trim();
    const name = property?.trim().toLowerCase();
    if (name === 'color' && COLOR.test(value)) style.color = value;
    else if (name === 'font-style' && (value === 'italic' || value === 'normal')) style.fontStyle = value;
    else if (name === 'font-weight' && (value === 'bold' || value === 'normal' || /^[1-9]00$/.test(value))) style.fontWeight = value;
    else if (name === 'font-size') {
      const size = FONT_SIZE.exec(value);
      if (size && (size[2] === '%' ? Number(size[1]) >= 50 && Number(size[1]) <= 300 : Number(size[1]) >= 0.5 && Number(size[1]) <= 3)) style.fontSize = value;
    }
  }
  return Object.keys(style).length > 0 ? style : undefined;
}

// Reads the few inline tags Perchance cards use (i, b, u, br, span with a color or size); every other tag stays as text.
export function parseInlineHtml(text: string): InlineNode[] {
  const root: InlineNode[] = [];
  const stack: OpenNode[] = [];
  const target = () => (stack.length > 0 ? stack[stack.length - 1].children : root);
  let last = 0;

  for (const match of text.matchAll(TAG)) {
    const index = match.index ?? 0;
    if (index > last) target().push(text.slice(last, index));
    last = index + match[0].length;
    const name = match[2].toLowerCase();
    if (name === 'br') {
      target().push({ tag: 'br' });
      continue;
    }
    const tag = ELEMENT[name];
    if (match[1]) {
      const at = stack.map((open) => open.tag).lastIndexOf(tag);
      if (at === -1) target().push(match[0]);
      else stack.length = at;
      continue;
    }
    const node: OpenNode = { tag, children: [] };
    const style = parseStyle(match[3]);
    if (style) node.style = style;
    target().push(node);
    stack.push(node);
  }
  if (last < text.length) target().push(text.slice(last));
  return root;
}
