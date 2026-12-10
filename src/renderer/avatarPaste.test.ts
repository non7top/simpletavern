import { describe, expect, it } from 'vitest';
import { firstImage } from './avatarPaste';

describe('firstImage', () => {
  it('picks the first image and skips other files', () => {
    const files = [{ type: 'text/plain', name: 'a' }, { type: 'image/png', name: 'b' }, { type: 'image/jpeg', name: 'c' }];
    expect(firstImage(files)?.name).toBe('b');
  });

  it('returns null when there is no image or no clipboard files', () => {
    expect(firstImage([{ type: 'text/plain' }])).toBeNull();
    expect(firstImage([])).toBeNull();
    expect(firstImage(null)).toBeNull();
    expect(firstImage(undefined)).toBeNull();
  });
});
