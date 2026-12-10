import { describe, expect, it } from 'vitest';
import { cropForThumbnail, sharpenPixels } from './avatarThumbnail';

describe('sharpenPixels', () => {
  const grey = (value: number, alpha = 255) => [value, value, value, alpha];

  it('leaves a flat area unchanged', () => {
    const flat = new Uint8ClampedArray(Array.from({ length: 9 }, () => grey(100)).flat());
    expect(Array.from(sharpenPixels(flat, 3, 3, 1))).toEqual(Array.from(flat));
  });

  it('makes the dark side of an edge darker and the light side lighter, and keeps alpha', () => {
    const edge = new Uint8ClampedArray([...grey(50, 200), ...grey(200, 90)]);
    const out = sharpenPixels(edge, 2, 1, 1);
    expect(out[0]).toBeLessThan(50);
    expect(out[4]).toBeGreaterThan(200);
    expect(out[3]).toBe(200);
    expect(out[7]).toBe(90);
  });
});

describe('cropForThumbnail', () => {
  it('cuts a tall picture down to the head and shoulders for a square box', () => {
    expect(cropForThumbnail(512, 768, 1, false)).toEqual({ x: 102.4, y: 0, width: 307.2, height: 307.2 });
  });

  it('keeps the whole width of a tall picture for a portrait box', () => {
    const crop = cropForThumbnail(512, 768, 2 / 3, true);
    expect(crop.x).toBe(0);
    expect(crop.width).toBe(512);
    expect(crop.height).toBeCloseTo(768, 5);
  });

  it('fills a square box from the top for a square or wide picture', () => {
    expect(cropForThumbnail(500, 500, 1, false)).toEqual({ x: 0, y: 0, width: 500, height: 500 });
    expect(cropForThumbnail(800, 400, 1, false)).toEqual({ x: 200, y: 0, width: 400, height: 400 });
  });
});
