import { describe, expect, it } from 'vitest';
import { buildImageRequest, type ImageStyle } from './imagePrompt';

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
