import { useState } from 'react';
import type { Message } from '../shared/types';
import Avatar from './Avatar';
import { formatText, macros } from './format';

export interface Speaker {
  name: string;
  avatarUrl: string;
  kind: 'user' | 'ai' | 'narrator';
}

interface Props {
  message: Message;
  text: string;
  speaker: Speaker;
  characterName: string;
  userName: string;
  isLast: boolean;
  busy: boolean;
  streaming: boolean;
  onEdit: (id: number, text: string) => void;
  onDelete: (id: number) => void;
  onRetry: () => void;
  onSwipe: (id: number, direction: -1 | 1) => void;
}

export default function MessageItem(props: Props) {
  const { message, speaker, isLast, busy, streaming } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const shown = macros(props.text, props.characterName, props.userName);
  const variants = Math.max(message.variants.length, 1);
  const position = message.variants.indexOf(null) + 1 || variants;

  return (
    <div className={`message message-${speaker.kind}`}>
      {speaker.kind !== 'narrator' && <Avatar name={speaker.name} url={speaker.avatarUrl} />}
      <div className="message-main">
        <div className="message-meta">
          <span className="speaker">{speaker.name}</span>
          {message.instruction && <span className="hint" title={message.instruction}>instruction</span>}
        </div>
        {editing === null ? (
          <div className="message-text">
            {shown ? formatText(shown) : <span className="hint">{streaming ? 'Thinking...' : '(empty)'}</span>}
          </div>
        ) : (
          <div className="message-edit">
            <textarea value={editing} onChange={(event) => setEditing(event.target.value)} rows={Math.min(Math.max(editing.split('\n').length + 1, 3), 16)} />
            <div className="row">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  props.onEdit(message.id, editing);
                  setEditing(null);
                }}
              >
                Save
              </button>
              <button type="button" onClick={() => setEditing(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {editing === null && !streaming && (
          <div className="message-actions">
            {variants > 1 && (
              <span className="swipes">
                <button type="button" className="btn-plain" disabled={busy || position <= 1} onClick={() => props.onSwipe(message.id, -1)}>
                  &lt;
                </button>
                <span className="hint">
                  {position}/{variants}
                </span>
                <button type="button" className="btn-plain" disabled={busy || position >= variants} onClick={() => props.onSwipe(message.id, 1)}>
                  &gt;
                </button>
              </span>
            )}
            <button type="button" className="btn-plain" disabled={busy} onClick={() => setEditing(message.message)}>
              Edit
            </button>
            {isLast && (
              <button type="button" className="btn-plain" disabled={busy} onClick={props.onRetry}>
                {speaker.kind === 'user' ? 'Reply' : 'Retry'}
              </button>
            )}
            <button
              type="button"
              className="btn-plain btn-danger"
              disabled={busy}
              onClick={() => window.confirm('Delete this message?') && props.onDelete(message.id)}
            >
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
