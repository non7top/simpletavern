import { describe, expect, it } from 'vitest';
import { backgroundImageStyle, sceneUrl } from './scene';

describe('scene', () => {
  it('reads a string or a url object', () => {
    expect(sceneUrl(' https://x/a.jpg ')).toBe('https://x/a.jpg');
    expect(sceneUrl({ url: 'https://x/b.jpg' })).toBe('https://x/b.jpg');
    expect(sceneUrl(undefined)).toBe('');
    expect(sceneUrl({ url: 5 })).toBe('');
  });

  it('styles only http(s) and data images', () => {
    expect(backgroundImageStyle({ url: 'https://x/a.jpg' })?.backgroundImage).toBe('url("https://x/a.jpg")');
    expect(backgroundImageStyle('https://x/a.webm')).toBeUndefined();
    expect(backgroundImageStyle('javascript:alert(1)')).toBeUndefined();
    expect(backgroundImageStyle('')).toBeUndefined();
  });
});
