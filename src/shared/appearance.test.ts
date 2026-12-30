import { describe, expect, it } from 'vitest';
import { BUILTIN_THEMES, cleanAppearance, cleanTheme, COLOR_KEYS, DEFAULT_APPEARANCE, effectiveCss, referencesRemote } from './appearance';

describe('cleanTheme', () => {
  it('keeps the colors it knows and drops anything that is not a plain color', () => {
    expect(cleanTheme({ name: ' Mine ', dark: true, colors: { bg: '#000', text: 'rgb(1, 2, 3)', panel: 'url(https://example.com/a.png)', accent: 'red;x:y', other: '#fff' } })).toEqual({
      name: 'Mine',
      dark: true,
      colors: { bg: '#000', text: 'rgb(1, 2, 3)' },
    });
  });

  it('refuses a value without a name or a color', () => {
    expect(cleanTheme({ colors: { bg: '#000' } })).toBeNull();
    expect(cleanTheme({ name: 'Empty', colors: {} })).toBeNull();
    expect(cleanTheme('dark')).toBeNull();
  });

  it('accepts every built-in theme whole', () => {
    for (const theme of BUILTIN_THEMES) {
      expect(Object.keys(theme.colors)).toHaveLength(COLOR_KEYS.length);
      expect(cleanTheme(theme)).toEqual(theme);
    }
  });
});

describe('cleanAppearance', () => {
  it('falls back to the defaults and clamps numbers', () => {
    expect(cleanAppearance(undefined)).toEqual(DEFAULT_APPEARANCE);
    const cleaned = cleanAppearance({ layout: 'grid', fontSize: 400, chatWidth: 1, avatarScale: Number.NaN, avatarShape: 'star', fontFamily: 'Georgia; } body {' });
    expect(cleaned).toMatchObject({ layout: 'bubbles', fontSize: 28, chatWidth: 480, avatarScale: 1, avatarShape: '', fontFamily: 'Georgia  body ' });
  });
});

describe('referencesRemote', () => {
  it.each([
    'a { background: url(https://example.com/a.png) }',
    'a { background: url("//example.com/a.png") }',
    'a { background: url(https:example.com) }',
    '@import "theme.css";',
    '@\\69mport "theme.css";',
    'a { background: u\\72l(\\68ttps://example.com/a) }',
    'a { background: url("ht\\\ntps://example.com/a") }',
    'a { background: url("ht\\A tps:example.com") }',
    'a { background: url("\\\\\\\\example.com/a") }',
    'a { --x: image-set("HTTP://example.com/a" 1x) }',
  ])('finds %j', (css) => expect(referencesRemote(css)).toBe(true));

  it('lets local CSS through', () => {
    expect(referencesRemote('.message { color: red; content: "a\\"b"; }\n/* note */ a { background: url(data:image/png;base64,ab//cd==) }')).toBe(false);
  });
});

describe('effectiveCss', () => {
  const remote = 'body { background: url(https://example.com/a.png) }';

  it('applies remote addresses only when they are allowed', () => {
    expect(effectiveCss({ ...DEFAULT_APPEARANCE, customCss: remote })).toBe('');
    expect(effectiveCss({ ...DEFAULT_APPEARANCE, customCss: remote, allowRemoteCss: true })).toBe(remote);
  });

  it('applies nothing when custom CSS is off', () => {
    expect(effectiveCss({ ...DEFAULT_APPEARANCE, customCss: 'a {}', customCssEnabled: false })).toBe('');
  });
});
