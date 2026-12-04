import { describe, expect, it } from 'vitest';
import { normalizeUrl } from './url';

describe('normalizeUrl', () => {
  it('adds https to a bare host and keeps a given scheme', () => {
    expect(normalizeUrl('example.com')).toBe('https://example.com/');
    expect(normalizeUrl('http://example.com/a?b=1')).toBe('http://example.com/a?b=1');
  });

  it('treats host:port as a host, not a scheme', () => {
    expect(normalizeUrl('localhost:3000')).toBe('https://localhost:3000/');
  });

  it('rejects other schemes, spaces and empty input', () => {
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,hi', 'a b', '  ', '']) {
      expect(normalizeUrl(bad)).toBeNull();
    }
  });
});
