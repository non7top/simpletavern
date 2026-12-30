import { type Appearance, cleanAppearance, COLOR_KEYS, DEFAULT_CHAT_WIDTH, DEFAULT_FONT_SIZE, effectiveCss } from '../shared/appearance';

const ROOT_FONT_SIZE = 16;

export function applyAppearance(value: Appearance): void {
  const appearance = cleanAppearance(value);
  const root = document.documentElement;
  for (const { key } of COLOR_KEYS) {
    const color = appearance.colors[key];
    if (color) root.style.setProperty(`--${key}`, color);
    else root.style.removeProperty(`--${key}`);
  }
  root.style.colorScheme = appearance.dark ? 'dark' : 'light';
  root.dataset.layout = appearance.layout;
  // Sizes in index.css are in rem, so the root size scales all text together.
  root.style.fontSize = appearance.fontSize === DEFAULT_FONT_SIZE ? '' : `${(ROOT_FONT_SIZE * appearance.fontSize) / DEFAULT_FONT_SIZE}px`;
  if (appearance.fontFamily.trim()) root.style.setProperty('--font-family', appearance.fontFamily);
  else root.style.removeProperty('--font-family');
  if (appearance.chatWidth !== DEFAULT_CHAT_WIDTH) root.style.setProperty('--chat-width', `${appearance.chatWidth}px`);
  else root.style.removeProperty('--chat-width');

  let style = document.getElementById('custom-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'custom-css';
    document.head.append(style);
  }
  style.textContent = effectiveCss(appearance);
}
