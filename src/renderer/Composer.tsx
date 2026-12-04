import { useEffect, useRef, useState } from 'react';
import type { Shortcut } from '../shared/types';
import { macros } from './format';
import { type ComposerAction, actionForKey } from './keys';

interface Props {
  threadId: number;
  shortcuts: Shortcut[];
  characterName: string;
  userName: string;
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

const LABELS: Record<ComposerAction, string> = { send: 'Send', impersonate: 'Impersonate' };
const TITLES: Record<ComposerAction, string> = {
  send: 'Send your message and let the character reply',
  impersonate: 'Let the model write your next message; any text you typed is the instruction',
};

// F11 toggles full screen and F12 the dev console.
const MAX_FUNCTION_KEYS = 10;

// "/ai @Chloe#1 <optional instruction>" -> "/ai @Chloe#1"
const templatePrefix = (message: string) => message.replace(/<[^>]*>/g, '').trim();

function loadDefault(): ComposerAction {
  return localStorage.getItem('composerDefault') === 'impersonate' ? 'impersonate' : 'send';
}

export default function Composer({ threadId, shortcuts, characterName, userName, busy, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const [defaultAction, setDefaultAction] = useState<ComposerAction>(loadDefault);
  const [menu, setMenu] = useState<{ x: number; y: number; action: ComposerAction } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft when the thread changes
  useEffect(() => {
    setText('');
    setArmed(null);
    input.current?.focus();
  }, [threadId]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && close();
    window.addEventListener('click', close);
    window.addEventListener('blur', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('blur', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const send = (value: string) => {
    if (busy) return;
    onSend(value);
    setText('');
    setArmed(null);
  };

  // First use puts the template in the box; using the same badge again sends what is there.
  const activate = (shortcut: Shortcut) => {
    if (busy) return;
    if (shortcut.autoSend) return send(shortcut.message);
    if (armed === shortcut.name && text.startsWith(templatePrefix(shortcut.message))) return send(text);
    setText(shortcut.message);
    setArmed(shortcut.name);
    input.current?.focus();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const match = /^F(\d+)$/.exec(event.key);
      if (!match || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return;
      const shortcut = shortcuts[Number(match[1]) - 1];
      if (Number(match[1]) > MAX_FUNCTION_KEYS || !shortcut) return;
      event.preventDefault();
      activate(shortcut);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const run = (action: ComposerAction) => {
    if (action === 'send') return send(text);
    send(`/user ${text}`.trim());
  };

  const makeDefault = (action: ComposerAction) => {
    setDefaultAction(action);
    localStorage.setItem('composerDefault', action);
    setMenu(null);
    input.current?.focus();
  };

  const actionButton = (action: ComposerAction) => (
    <button
      key={action}
      type="button"
      className={action === defaultAction ? 'btn-primary' : ''}
      title={`${TITLES[action]}${action === defaultAction ? ' (default: Enter)' : ' (Ctrl+Enter)'}`}
      onClick={() => run(action)}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY, action });
      }}
    >
      {LABELS[action]}
    </button>
  );

  return (
    <div className="composer">
      <div className="shortcuts">
        {shortcuts.map((shortcut, index) => (
          <button
            key={shortcut.name}
            type="button"
            disabled={busy}
            className={armed === shortcut.name ? 'armed' : ''}
            title={`${shortcut.message}\nClick to fill the box, click again to send${index < MAX_FUNCTION_KEYS ? ` (F${index + 1})` : ''}.`}
            onClick={() => activate(shortcut)}
          >
            {macros(shortcut.name, characterName, userName)}
            {index < MAX_FUNCTION_KEYS && <kbd>F{index + 1}</kbd>}
          </button>
        ))}
      </div>
      <div className="composer-row">
        <textarea
          ref={input}
          value={text}
          rows={2}
          placeholder="Write a message. Enter and Ctrl+Enter use the two buttons, Shift+Enter adds a line. /ai, /user and /nar write one message with an optional instruction."
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            const action = actionForKey({ ...event, isComposing: event.nativeEvent.isComposing }, defaultAction);
            if (!action) return;
            event.preventDefault();
            run(action);
          }}
        />
        <div className="composer-actions">
          {busy ? (
            <button type="button" className="btn-danger-solid" onClick={onStop}>
              Stop
            </button>
          ) : (
            (['send', 'impersonate'] as const).map(actionButton)
          )}
        </div>
      </div>
      {menu && (
        <div className="context-menu" style={{ left: menu.x, top: menu.y }}>
          <button type="button" className="btn-plain" disabled={menu.action === defaultAction} onClick={() => makeDefault(menu.action)}>
            {menu.action === defaultAction ? 'Default' : 'Make default'}
          </button>
        </div>
      )}
    </div>
  );
}
