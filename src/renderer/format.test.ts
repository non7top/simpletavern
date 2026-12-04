import { describe, expect, it } from 'vitest';
import { formatSize } from './format';

describe('formatSize', () => {
  it('uses decimal gigabytes with two decimals below 10 GB and one above', () => {
    expect(formatSize(2377929632)).toBe('2.38 GB');
    expect(formatSize(14333911424)).toBe('14.3 GB');
  });

  it('uses megabytes for small files and nothing for an unknown size', () => {
    expect(formatSize(350_000_000)).toBe('350 MB');
    expect(formatSize(10)).toBe('1 MB');
    expect(formatSize(null)).toBe('');
  });
});
