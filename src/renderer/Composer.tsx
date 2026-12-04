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

function loadDefault(): ComposerAction {
  return localStorage.getItem('composerDefault') === 'impersonate' ? 'impersonate' : 'send';
}

export default function Composer({ threadId, shortcuts, characterName, userName, busy, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const [defaultAction, setDefaultAction] = useState<ComposerAction>(loadDefault);
  const [menu, setMenu] = useState<{ x: number; y: number; action: ComposerAction } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft when the thread changes
  useEffect(() => {
    setText('');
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
  };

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
        {shortcuts.map((shortcut) => (
          <button
            key={shortcut.name}
            type="button"
            disabled={busy}
            title={shortcut.message}
            onClick={() => {
              if (shortcut.autoSend) send(shortcut.message);
              else {
                setText(shortcut.message);
                input.current?.focus();
              }
            }}
          >
            {macros(shortcut.name, characterName, userName)}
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
