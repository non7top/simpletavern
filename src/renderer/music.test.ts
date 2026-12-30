import { describe, expect, it } from 'vitest';
import { musicEntries, musicTracks, musicValue, readMusicPrefs, trackSource } from './music';

describe('music', () => {
  it('reads a string, a url object and a playlist', () => {
    expect(musicEntries(' https://x/a.mp3 ')).toEqual(['https://x/a.mp3']);
    expect(musicEntries({ url: 'https://x/a.mp3', playlist: ['https://x/b.mp3', 5, ''] })).toEqual(['https://x/a.mp3', 'https://x/b.mp3']);
    expect(musicEntries(undefined)).toEqual([]);
  });

  it('stores the first line as url and keeps unknown fields', () => {
    expect(musicValue({ url: 'old', volume: 2, playlist: ['x'] }, 'https://x/a.mp3\n\n https://x/b.mp3 ')).toEqual({ url: 'https://x/a.mp3', volume: 2, playlist: ['https://x/b.mp3'] });
    expect(musicValue({ url: 'old', playlist: ['x'] }, '')).toEqual({ url: '' });
  });

  it('takes web, data and local file addresses', () => {
    expect(trackSource('https://x/a.mp3')).toBe('https://x/a.mp3');
    expect(trackSource('data:audio/mpeg;base64,AA==')).toBe('data:audio/mpeg;base64,AA==');
    expect(trackSource('"C:\\My Music\\a #1.mp3"')).toBe('file:///C:/My%20Music/a%20%231.mp3');
    expect(trackSource('/home/me/a?.ogg')).toBe('file:///home/me/a%3F.ogg');
    expect(trackSource('file:///tmp/a.ogg')).toBe('file:///tmp/a.ogg');
  });

  it('refuses other schemes and files on other machines', () => {
    for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'song.mp3', '//host/a.mp3', '\\\\host\\share\\a.mp3', 'file://host/a.mp3', 'file:////host/a.mp3', 'file:///%5C%5Chost/a.mp3']) {
      expect(trackSource(bad), bad).toBe('');
    }
    expect(musicTracks({ url: 'ftp://x/a.mp3', playlist: ['https://x/b.mp3'] })).toEqual(['https://x/b.mp3']);
  });

  it('is off until turned on', () => {
    for (const saved of [null, 'junk', 'null', '{"on":"yes"}']) expect(readMusicPrefs(saved).on).toBe(false);
    expect(readMusicPrefs('{"on":true,"volume":7}')).toEqual({ on: true, volume: 1, muted: false, stopOnBlur: false });
  });
});
