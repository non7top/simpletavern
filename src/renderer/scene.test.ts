import { describe, expect, it } from 'vitest';
import { backgroundImageStyle, backgroundVideoUrl, sceneUrl } from './scene';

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

describe('background video', () => {
  it('plays video urls and data videos, not images or other schemes', () => {
    expect(backgroundVideoUrl({ url: 'https://x/a.webm?v=1' })).toBe('https://x/a.webm?v=1');
    expect(backgroundVideoUrl('data:video/mp4;base64,AA')).toBe('data:video/mp4;base64,AA');
    expect(backgroundVideoUrl('https://x/a.jpg')).toBeUndefined();
    expect(backgroundVideoUrl('file:///x/a.mp4')).toBeUndefined();
  });
});
