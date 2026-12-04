import { describe, expect, it } from 'vitest';
import { imageSource, savedImages, splitImages } from './images';

describe('splitImages', () => {
  it('returns plain text unchanged', () => {
    expect(splitImages('Hello there')).toEqual([{ kind: 'text', text: 'Hello there' }]);
  });

  it('splits text and image tags in order', () => {
    expect(splitImages('Before\n\n<image>a cat (img0:0)</image>\n\n<image>a dog (img1:0)</image>After')).toEqual([
      { kind: 'text', text: 'Before\n\n' },
      { kind: 'image', prompt: 'a cat (img0:0)' },
      { kind: 'image', prompt: 'a dog (img1:0)' },
      { kind: 'text', text: 'After' },
    ]);
  });

  it('keeps a message made only of an image tag', () => {
    expect(splitImages('<image>x</image>')).toEqual([{ kind: 'image', prompt: 'x' }]);
  });
});

describe('saved images', () => {
  it('finds the data URL by the exact tag text', () => {
    const images = savedImages({ __savedImages: { 'a cat (img0:0)': { dataUrl: 'data:image/jpeg;base64,AAAA' } } });
    expect(imageSource(images, 'a cat (img0:0)')).toBe('data:image/jpeg;base64,AAAA');
    expect(imageSource(images, 'other')).toBeNull();
  });

  it('ignores missing or malformed custom data and non-image URLs', () => {
    expect(savedImages(undefined)).toEqual({});
    expect(savedImages({})).toEqual({});
    expect(imageSource({ x: { dataUrl: 'javascript:alert(1)' } }, 'x')).toBeNull();
  });
});
