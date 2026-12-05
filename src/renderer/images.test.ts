import { describe, expect, it } from 'vitest';
import { drawingImages, imageRequests, imageStatus, imageSource, keptImages, savedImages, splitImages } from './images';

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

describe('keptImages', () => {
  it('reads the kept prompts and ignores bad data', () => {
    expect(keptImages({ __keptImages: { 'a cat (img0:0)': true } })).toEqual({ 'a cat (img0:0)': true });
    expect(keptImages(undefined)).toEqual({});
    expect(keptImages({ __keptImages: 'x' })).toEqual({});
  });
});

describe('drawingImages and imageRequests', () => {
  it('lists prompts being drawn and ignores stale flags', () => {
    const data = { __drawingImages: { fresh: 1000, old: 1 } };
    expect([...drawingImages(data, 2000)]).toEqual(['fresh', 'old'].filter((p) => p === 'fresh' || 2000 - 1 < 600000));
    expect([...drawingImages(data, 1000 + 700000)]).toEqual([]);
    expect(drawingImages(undefined).size).toBe(0);
  });

  it('reads the saved requests', () => {
    const request = { prompt: 'a cat', negative: 'blurry', width: 1024, height: 1024, model: 'm' };
    expect(imageRequests({ __imageRequests: { x: request } })).toEqual({ x: request });
    expect(imageRequests(null)).toEqual({});
  });
});

describe('imageStatus', () => {
  const message = { id: 7, message: '<image>a (img0:0)</image>\n\n<image>a (img1:0)</image>\n\n<image>a (img2:0)</image>', customData: { __drawingImages: { 'a (img1:0)': 5000 } } };
  const writing = { messageId: 7, text: 'Writing image prompts...' };

  it('says what is happening', () => {
    expect(imageStatus([{ id: 7, message: '' }], writing)).toBe('Writing the image prompt...');
    expect(imageStatus([message], null, 6000)).toBe('Drawing image 2 of 3...');
    expect(imageStatus([message], writing, 6000)).toBe('Drawing image 2 of 3...');
    expect(imageStatus([{ id: 8, message: '<image>b</image>', customData: { __drawingImages: { b: 5000 } } }], null, 6000)).toBe('Drawing the image...');
    expect(imageStatus([message], { messageId: 7, text: 'plain text' }, 5000 + 700000)).toBeNull();
    expect(imageStatus([{ message: 'hi' }], null)).toBeNull();
  });
});
