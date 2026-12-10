import { describe, expect, it } from 'vitest';
import { parseInlineHtml } from './inlineHtml';

describe('parseInlineHtml', () => {
  it('reads the tags of the Perchance first message', () => {
    const text = 'Say hi, or <b style="color:#00af00;">tap the Narrator button</b>. <i style="font-size:85%;">small</i>';
    expect(parseInlineHtml(text)).toEqual([
      'Say hi, or ',
      { tag: 'b', style: { color: '#00af00' }, children: ['tap the Narrator button'] },
      '. ',
      { tag: 'i', style: { fontSize: '85%' }, children: ['small'] },
    ]);
  });

  it('maps em and strong, nests tags and turns br into a line break', () => {
    expect(parseInlineHtml('<em>a<strong>b</strong></em>x<br/>y<br>')).toEqual([
      { tag: 'i', children: ['a', { tag: 'b', children: ['b'] }] },
      'x',
      { tag: 'br' },
      'y',
      { tag: 'br' },
    ]);
  });

  it('keeps unknown tags, stray closing tags and unsafe style values as text or drops them', () => {
    const text = '<script>x</script> <img src=x onerror=y> </b>';
    const nodes = parseInlineHtml(text);
    expect(nodes.every((node) => typeof node === 'string')).toBe(true);
    expect(nodes.join('')).toBe(text);
    const [node] = parseInlineHtml('<span style="color:red;background:url(http://x);font-size:9000%;color:expression(1)">t</span>');
    expect(node).toEqual({ tag: 'span', style: { color: 'red' }, children: ['t'] });
  });

  it('closes tags that were left open and leaves plain text alone', () => {
    expect(parseInlineHtml('<i>never closed')).toEqual([{ tag: 'i', children: ['never closed'] }]);
    expect(parseInlineHtml('1 < 2 and 3 > 2')).toEqual(['1 < 2 and 3 > 2']);
  });
});
