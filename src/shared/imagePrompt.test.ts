import { describe, expect, it } from 'vitest';
import { buildImageRequest, type ImageStyle, imagePromptsIn, imageTagsFrom, parseImageCommand, removeImageTag, stripImageKey } from './imagePrompt';

const style: ImageStyle = { characterName: 'Chloe', userName: 'Sam', prefix: '', suffix: '', triggers: '' };
const first = () => 0;

describe('image request', () => {
  it('puts the prefix and suffix around the prompt and fills the macros', () => {
    const out = buildImageRequest('a cat on a roof', { ...style, prefix: 'anime art of {{char}},', suffix: ', for {{user}}' }, first);
    expect(out.prompt).toBe('anime art of Chloe, a cat on a roof , for Sam');
  });

  it('picks one option of {a|b} in the prefix', () => {
    expect(buildImageRequest('x', { ...style, prefix: '{soft|pastel} colors' }, first).prompt).toBe('soft colors x');
    expect(buildImageRequest('x', { ...style, prefix: '{soft|pastel} colors' }, () => 0.99).prompt).toBe('pastel colors x');
  });

  it('adds trigger text for whole-word matches, regex lines, and @prepend at the start', () => {
    const triggers = ['Chloe: green hair', '/dr[ae]gon/i: scales', 'Roof: @prepend on a tiled roof,'].join('\n');
    const out = buildImageRequest('Chloe sees a Dragon on the Roof', { ...style, triggers }, first);
    expect(out.prompt.startsWith('on a tiled roof,')).toBe(true);
    expect(out.prompt).toContain('green hair');
    expect(out.prompt).toContain('scales');
    expect(buildImageRequest('Chloeish', { ...style, triggers: 'Chloe: green hair' }, first).prompt).not.toContain('green hair');
  });

  it('skips a trigger line with a broken regex', () => {
    expect(buildImageRequest('a b', { ...style, triggers: '/(/: nope\na: yes' }, first).prompt).toContain('yes');
  });

  it('moves a nested negativePrompt and a resolution out of the prompt', () => {
    const suffix = ', fine (negativePrompt:::(worst quality:1.3), ugly) (resolution:::512x768)';
    const out = buildImageRequest('a tree', { ...style, suffix }, first);
    expect(out.prompt).toBe('a tree , fine');
    expect(out.negative).toBe('(worst quality:1.3), ugly');
    expect([out.width, out.height]).toEqual([512, 768]);
  });

  it('uses a default negative prompt and picks the size from portrait and landscape words', () => {
    expect(buildImageRequest('a tree', style, first).negative).toBe('low quality, worst quality, blurry');
    expect(buildImageRequest('a tree', style, first)).toMatchObject({ width: 1024, height: 1024 });
    expect(buildImageRequest('a selfie of Chloe', style, first)).toMatchObject({ width: 832, height: 1216 });
    expect(buildImageRequest('wide angle city', style, first)).toMatchObject({ width: 1216, height: 832 });
  });
});

describe('image command', () => {
  it('reads the number and the description', () => {
    expect(parseImageCommand('--num=3')).toEqual({ count: 3, description: '' });
    expect(parseImageCommand('--num=2 a rainy street')).toEqual({ count: 2, description: 'a rainy street' });
    expect(parseImageCommand('a rainy street --num=4')).toEqual({ count: 4, description: 'a rainy street' });
    expect(parseImageCommand('a rainy street')).toEqual({ count: 1, description: 'a rainy street' });
    expect(parseImageCommand('--num=99').count).toBe(6);
    expect(parseImageCommand('--num=0').count).toBe(1);
  });

  it('turns the narrator paragraph into one tag per picture with distinct keys', () => {
    expect(imageTagsFrom('"Kaelen stands in a bunker, lit by amber light."', 2)).toBe('<image>Kaelen stands in a bunker, lit by amber light. (img0:0)</image>\n\n<image>Kaelen stands in a bunker, lit by amber light. (img1:0)</image>');
    expect(imageTagsFrom('<image>A tree.</image>\n\nA second paragraph.', 1)).toBe('<image>A tree. (img0:0)</image>');
    expect(imageTagsFrom('   ', 1)).toBe('');
  });

  it('finds the prompts in a message and drops the key before drawing', () => {
    expect(imagePromptsIn('Hi\n<image>a cat (img0:0)</image>\n<image>a dog (img1:0)</image>')).toEqual(['a cat (img0:0)', 'a dog (img1:0)']);
    expect(stripImageKey('a cat (img0:0)')).toBe('a cat');
    expect(buildImageRequest('a cat (img0:0)', style, first).prompt).toBe('a cat');
  });

  it('removes the tags of one prompt and keeps the rest', () => {
    const text = 'Hi\n\n<image>a cat (img0:0)</image>\n\n<image>a dog (img1:0)</image>';
    expect(removeImageTag(text, 'a cat (img0:0)')).toBe('Hi\n\n<image>a dog (img1:0)</image>');
    expect(removeImageTag('<image>a cat (img0:0)</image>', 'a cat (img0:0)')).toBe('');
  });
});
