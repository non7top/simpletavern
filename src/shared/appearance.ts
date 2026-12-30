export const COLOR_KEYS = [
  { key: 'bg', label: 'Window' },
  { key: 'panel', label: 'Panels' },
  { key: 'panel-2', label: 'Settings menu' },
  { key: 'surface', label: 'Buttons and fields' },
  { key: 'card', label: 'List cards' },
  { key: 'border', label: 'Borders' },
  { key: 'text', label: 'Text' },
  { key: 'muted', label: 'Dim text' },
  { key: 'accent', label: 'Accent' },
  { key: 'accent-2', label: 'Second accent' },
  { key: 'accent-soft', label: 'Selection' },
  { key: 'user', label: 'Your messages' },
  { key: 'ai', label: "Characters' messages" },
  { key: 'narrator', label: "Narrator's messages" },
  { key: 'danger', label: 'Errors' },
  { key: 'danger-soft', label: 'Error banner' },
  { key: 'ok', label: 'Success' },
] as const;

export type ColorKey = (typeof COLOR_KEYS)[number]['key'];
export type ThemeColors = Partial<Record<ColorKey, string>>;

export interface Theme {
  name: string;
  dark: boolean;
  colors: ThemeColors;
}

export const LAYOUTS = ['bubbles', 'flat', 'document'] as const;
export type MessageLayout = (typeof LAYOUTS)[number];
export const AVATAR_SHAPES = ['', 'circle', 'square', 'portrait'] as const;
export type AvatarShape = (typeof AVATAR_SHAPES)[number];

export interface Appearance {
  theme: string;
  dark: boolean;
  colors: ThemeColors;
  layout: MessageLayout;
  fontFamily: string;
  fontSize: number;
  chatWidth: number;
  // An empty shape keeps what each character sets; the scale multiplies it.
  avatarShape: AvatarShape;
  avatarScale: number;
  customCss: string;
  customCssEnabled: boolean;
  allowRemoteCss: boolean;
}

export const DEFAULT_FONT_SIZE = 14;
export const DEFAULT_CHAT_WIDTH = 1100;
export const FONT_SIZE_RANGE = { min: 10, max: 28 };
export const CHAT_WIDTH_RANGE = { min: 480, max: 3000 };
export const AVATAR_SCALE_RANGE = { min: 0.5, max: 3 };
export const MAX_CUSTOM_CSS = 50_000;

const theme = (name: string, dark: boolean, values: string[]): Theme => ({
  name,
  dark,
  colors: Object.fromEntries(COLOR_KEYS.map(({ key }, index) => [key, values[index]])),
});

// Values are in COLOR_KEYS order. Light repeats the defaults in index.css.
export const BUILTIN_THEMES: Theme[] = [
  theme('Light', false, ['#f4f6fb', '#ffffff', '#eef2fa', '#ffffff', '#f6f8fd', '#d9e0ee', '#1d2433', '#6b7690', '#4a7dff', '#7b5cff', '#e6eeff', '#e9f1ff', '#ffffff', '#fff6e0', '#d6454f', '#fdeaec', '#1f8f5a']),
  theme('Dark', true, ['#14161c', '#1c1f27', '#232733', '#262a36', '#222632', '#353b4c', '#e4e7ef', '#939bb0', '#5b8cff', '#9a7dff', '#27324d', '#202a40', '#1f222c', '#2d2a1f', '#ff6b74', '#3a2227', '#4cc38a']),
  theme('Midnight', true, ['#000000', '#0b0d12', '#12151d', '#151922', '#10131b', '#262c3a', '#d6dae4', '#7f879b', '#3f7bf0', '#8566f0', '#172440', '#0e1a30', '#0e1016', '#1c190f', '#f0606a', '#2a1418', '#3fb57c']),
  theme('Sepia', false, ['#efe6d5', '#f8f1e3', '#ebe0ca', '#fbf6ea', '#f4ebd8', '#d6c6a5', '#3f3222', '#7d6c52', '#a0602c', '#8a4b6b', '#ecdcbd', '#efe1c4', '#faf4e7', '#f3e3b8', '#b3362f', '#f6ddd5', '#4d7a35']),
];

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'Light',
  dark: false,
  colors: {},
  layout: 'bubbles',
  fontFamily: '',
  fontSize: DEFAULT_FONT_SIZE,
  chatWidth: DEFAULT_CHAT_WIDTH,
  avatarShape: '',
  avatarScale: 1,
  customCss: '',
  customCssEnabled: true,
  allowRemoteCss: false,
};

// Only plain color syntax: a theme file must not be able to put url() into a background.
const COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(rgb|hsl)a?\([\d\s.,%/-]+\)|[a-z]+)$/i;

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {});
const clamp = (value: unknown, range: { min: number; max: number }, fallback: number) => {
  const number = typeof value === 'number' ? value : Number.NaN;
  return Number.isFinite(number) ? Math.min(Math.max(number, range.min), range.max) : fallback;
};

export function cleanColors(value: unknown): ThemeColors {
  const source = record(value);
  return Object.fromEntries(
    COLOR_KEYS.flatMap(({ key }) => {
      const color = typeof source[key] === 'string' ? (source[key] as string).trim() : '';
      return COLOR.test(color) ? [[key, color]] : [];
    }),
  );
}

// Returns null when the value is not a theme: no name or no usable color.
export function cleanTheme(value: unknown): Theme | null {
  const source = record(value);
  const name = typeof source.name === 'string' ? source.name.trim().slice(0, 60) : '';
  const colors = cleanColors(source.colors);
  return name && Object.keys(colors).length > 0 ? { name, dark: source.dark === true, colors } : null;
}

export function cleanAppearance(value: unknown): Appearance {
  const source = record(value);
  const base = DEFAULT_APPEARANCE;
  return {
    theme: typeof source.theme === 'string' ? source.theme : base.theme,
    dark: source.dark === true,
    colors: cleanColors(source.colors),
    layout: LAYOUTS.find((layout) => layout === source.layout) ?? base.layout,
    fontFamily: typeof source.fontFamily === 'string' ? source.fontFamily.replace(/[^\p{L}\p{N} ,'"_-]/gu, '').slice(0, 200) : base.fontFamily,
    fontSize: clamp(source.fontSize, FONT_SIZE_RANGE, base.fontSize),
    chatWidth: clamp(source.chatWidth, CHAT_WIDTH_RANGE, base.chatWidth),
    avatarShape: AVATAR_SHAPES.find((shape) => shape === source.avatarShape) ?? base.avatarShape,
    avatarScale: clamp(source.avatarScale, AVATAR_SCALE_RANGE, base.avatarScale),
    customCss: typeof source.customCss === 'string' ? source.customCss.slice(0, MAX_CUSTOM_CSS) : base.customCss,
    customCssEnabled: source.customCssEnabled !== false,
    allowRemoteCss: source.allowRemoteCss === true,
  };
}

// Reads the CSS the way the browser and its URL parser would: escapes decoded, tabs and newlines dropped, backslashes as slashes.
// Comments and strings are not skipped, so a false alarm is possible but a hidden address is not.
export function referencesRemote(css: string): boolean {
  const decoded = css
    .replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\r\n\f])|([\s\S]))/gi, (_match, hex: string | undefined, newline: string | undefined, other: string | undefined) => {
      if (hex) return String.fromCodePoint(Math.min(Number.parseInt(hex, 16), 0x10ffff));
      return newline ? '' : (other ?? '');
    })
    .replace(/[\t\r\n\f]/g, '')
    .replace(/data:[\w.+/-]+;base64,[a-z0-9+/=]+/gi, 'data:')
    .replace(/\\/g, '/');
  return /(https?|ftp|wss?):|\/\/|@import/i.test(decoded);
}

// The custom CSS to put on the page: all of it or none of it.
export function effectiveCss(appearance: Appearance): string {
  if (!appearance.customCssEnabled) return '';
  return appearance.allowRemoteCss || !referencesRemote(appearance.customCss) ? appearance.customCss : '';
}
