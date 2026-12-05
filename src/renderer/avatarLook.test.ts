import { describe, expect, it } from 'vitest';
import { avatarLook } from './avatarLook';

describe('avatarLook', () => {
  it('scales the base size and picks the corner radius from the shape', () => {
    expect(avatarLook(64, 1, 'square')).toEqual({ width: 64, height: 64, borderRadius: '8px' });
    expect(avatarLook(64, 2, 'circle')).toEqual({ width: 128, height: 128, borderRadius: '50%' });
    expect(avatarLook(64, 1, 'portrait')).toEqual({ width: 64, height: 96, borderRadius: '8px' });
  });

  it('falls back to a circle at base size for missing or bad values and clamps extremes', () => {
    expect(avatarLook(64, undefined, undefined)).toEqual({ width: 64, height: 64, borderRadius: '50%' });
    expect(avatarLook(64, 'big', 'default')).toEqual({ width: 64, height: 64, borderRadius: '50%' });
    expect(avatarLook(64, -3, 'square').width).toBe(64);
    expect(avatarLook(64, 1000, 'square').width).toBe(512);
    expect(avatarLook(64, 0.01, 'square').width).toBe(16);
  });
});
