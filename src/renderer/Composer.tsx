import { useEffect, useRef, useState } from 'react';
import type { Shortcut } from '../shared/types';
import { macros } from './format';

interface Props {
  threadId: number;
  shortcuts: Shortcut[];
  characterName: string;
  userName: string;
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
}

export default function Composer({ threadId, shortcuts, characterName, userName, busy, onSend, onStop }: Props) {
  const [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft when the thread changes
  useEffect(() => {
    setText('');
    input.current?.focus();
  }, [threadId]);

  const send = (value: string) => {
    if (busy) return;
    onSend(value);
    setText('');
  };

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
          placeholder="Write a message. /ai, /user and /nar write one message with an optional instruction."
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              send(text);
            }
          }}
        />
        {busy ? (
          <button type="button" className="btn-danger-solid" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={() => send(text)}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
