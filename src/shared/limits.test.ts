import { describe, expect, it } from 'vitest';
import { CORE_LIMIT_FIELDS, limitOr } from './limits';

describe('limitOr', () => {
  const field = CORE_LIMIT_FIELDS[0];

  it('keeps a saved number in range', () => {
    expect(limitOr(4096, 2048, field)).toBe(4096);
  });

  it('falls back when the value is missing, not a number or out of range', () => {
    expect(limitOr(undefined, 2048, field)).toBe(2048);
    expect(limitOr('4096', 2048, field)).toBe(2048);
    expect(limitOr(Number.NaN, 2048, field)).toBe(2048);
    expect(limitOr(10, 2048, field)).toBe(2048);
    expect(limitOr(10_000_000, 2048, field)).toBe(2048);
  });

  it('accepts any finite number when there is no range', () => {
    expect(limitOr(7, 4000)).toBe(7);
  });
});
