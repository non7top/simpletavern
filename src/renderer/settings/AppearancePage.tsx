import { useEffect, useState } from 'react';
import {
  type Appearance,
  AVATAR_SCALE_RANGE,
  AVATAR_SHAPES,
  type AvatarShape,
  BUILTIN_THEMES,
  CHAT_WIDTH_RANGE,
  COLOR_KEYS,
  FONT_SIZE_RANGE,
  LAYOUTS,
  type MessageLayout,
  referencesRemote,
  type Theme,
} from '../../shared/appearance';
import { api, errorText } from '../util';

interface Props {
  appearance: Appearance;
  onChange: (next: Appearance) => void;
}

const LAYOUT_LABELS: Record<MessageLayout, string> = { bubbles: 'Bubbles', flat: 'Flat', document: 'Document (no avatars)' };
const SHAPE_LABELS: Record<AvatarShape, string> = { '': 'As each character sets it', circle: 'Circle', square: 'Square', portrait: 'Portrait' };
const FONTS = ['Segoe UI, sans-serif', 'Georgia, serif', 'Verdana, sans-serif', 'Consolas, monospace'];
const CUSTOM = 'custom';

const numberValue = (value: number) => (Number.isNaN(value) ? '' : value);
const hex = (color: string) => (/^#[0-9a-f]{3}$/i.test(color) ? color.replace(/[0-9a-f]/gi, '$&$&') : color.slice(0, 7));

export default function AppearancePage({ appearance, onChange }: Props) {
  const [files, setFiles] = useState<Theme[]>([]);
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const set = (patch: Partial<Appearance>) => onChange({ ...appearance, ...patch });

  const load = () => void api.themes.list().then(setFiles).catch((error) => setMessage(errorText(error)));
  useEffect(load, []);

  const themes = [...BUILTIN_THEMES.map((theme) => ({ id: `builtin:${theme.name}`, theme })), ...files.map((theme) => ({ id: `file:${theme.name}`, theme }))];
  const selected = themes.find((entry) => entry.theme.name === appearance.theme && COLOR_KEYS.every(({ key }) => (appearance.colors[key] ?? BUILTIN_THEMES[0].colors[key]) === (entry.theme.colors[key] ?? BUILTIN_THEMES[0].colors[key])))?.id ?? CUSTOM;
  const colorOf = (key: (typeof COLOR_KEYS)[number]['key']) => hex(appearance.colors[key] ?? BUILTIN_THEMES[0].colors[key] ?? '#000000');
  const remote = referencesRemote(appearance.customCss);

  return (
    <>
      <label>
        Theme
        <select
          value={selected}
          onChange={(event) => {
            const theme = themes.find((entry) => entry.id === event.target.value)?.theme;
            if (theme) set({ theme: theme.name, dark: theme.dark, colors: theme.colors });
          }}
        >
          {selected === CUSTOM && <option value={CUSTOM}>Custom colors</option>}
          {themes.map(({ id, theme }) => (
            <option key={id} value={id}>
              {theme.name}
              {id.startsWith('file:') ? ' (file)' : ''}
            </option>
          ))}
        </select>
      </label>
      <details>
        <summary>Colors</summary>
        <div className="theme-colors">
          {COLOR_KEYS.map(({ key, label }) => (
            <label key={key}>
              <input type="color" value={colorOf(key)} onChange={(event) => set({ colors: { ...appearance.colors, [key]: event.target.value } })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={appearance.dark} onChange={(event) => set({ dark: event.target.checked })} />
          <span>Dark theme (dark scrollbars and drop-down lists)</span>
        </label>
      </details>
      <div className="row row-end">
        <label>
          Save these colors as a theme file
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Theme name (the same name replaces the file)" />
        </label>
        <button
          type="button"
          disabled={!name.trim()}
          onClick={() =>
            void api.themes
              .save({ name, dark: appearance.dark, colors: Object.fromEntries(COLOR_KEYS.map(({ key }) => [key, colorOf(key)])) })
              .then((theme) => {
                set({ theme: theme.name, dark: theme.dark, colors: theme.colors });
                setName('');
                setMessage(`Saved ${theme.name}.`);
                load();
              })
              .catch((error) => setMessage(errorText(error)))
          }
        >
          Save theme
        </button>
        <button type="button" onClick={() => void api.themes.openFolder().catch((error) => setMessage(errorText(error)))}>
          Open folder
        </button>
        <button type="button" onClick={load}>
          Reload
        </button>
      </div>
      {message && <span className="hint">{message}</span>}

      <h3>Messages</h3>
      <div className="row row-end">
        <label>
          Layout
          <select value={appearance.layout} onChange={(event) => set({ layout: event.target.value as MessageLayout })}>
            {LAYOUTS.map((layout) => (
              <option key={layout} value={layout}>
                {LAYOUT_LABELS[layout]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Chat width (pixels)
          <input type="number" {...CHAT_WIDTH_RANGE} step={20} value={numberValue(appearance.chatWidth)} onChange={(event) => set({ chatWidth: event.target.valueAsNumber })} />
        </label>
      </div>
      <div className="row row-end">
        <label>
          Font (empty: system font)
          <input list="font-list" value={appearance.fontFamily} onChange={(event) => set({ fontFamily: event.target.value })} />
          <datalist id="font-list">
            {FONTS.map((font) => (
              <option key={font} value={font} />
            ))}
          </datalist>
        </label>
        <label>
          Font size
          <input type="number" {...FONT_SIZE_RANGE} value={numberValue(appearance.fontSize)} onChange={(event) => set({ fontSize: event.target.valueAsNumber })} />
        </label>
      </div>
      <div className="row row-end">
        <label>
          Avatar shape in chats
          <select value={appearance.avatarShape} onChange={(event) => set({ avatarShape: event.target.value as AvatarShape })}>
            {AVATAR_SHAPES.map((shape) => (
              <option key={shape} value={shape}>
                {SHAPE_LABELS[shape]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Avatar size (times the character's)
          <input type="number" {...AVATAR_SCALE_RANGE} step={0.25} value={numberValue(appearance.avatarScale)} onChange={(event) => set({ avatarScale: event.target.valueAsNumber })} />
        </label>
      </div>

      <h3>Custom CSS</h3>
      <textarea className="custom-css" rows={8} aria-label="Custom CSS" spellCheck={false} value={appearance.customCss} onChange={(event) => set({ customCss: event.target.value })} placeholder=".speaker { color: crimson; }" />
      <label className="check">
        <input type="checkbox" checked={appearance.customCssEnabled} onChange={(event) => set({ customCssEnabled: event.target.checked })} />
        <span>Use the custom CSS. View, Turn off custom CSS in the menu switches it off if it hides something you need.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={appearance.allowRemoteCss} onChange={(event) => set({ allowRemoteCss: event.target.checked })} />
        <span>Allow web addresses in the custom CSS. Loading them tells that server when you use the app.</span>
      </label>
      {remote && !appearance.allowRemoteCss && <span className="error">This CSS has a web address or @import (comments count too), so none of it is applied until you allow web addresses or remove it.</span>}
      <span className="hint">Theme and layout changes show at once. Custom CSS applies on Save.</span>
    </>
  );
}
