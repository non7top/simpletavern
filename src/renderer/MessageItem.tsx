import { useLayoutEffect, useRef, useState } from 'react';
import { describeGeneration, formatRate, readGeneration, readReasoning } from '../shared/generation';
import type { ListedMessage, Message } from '../shared/types';
import Avatar from './Avatar';
import { formatText, macros } from './format';
import { imageSource, savedImages, splitImages } from './images';

export interface Speaker {
  name: string;
  avatarUrl: string;
  avatarScale?: number;
  avatarShape?: string;
  wrapperStyle?: string;
  kind: 'user' | 'ai' | 'narrator';
}

interface Props {
  message: ListedMessage;
  text: string;
  liveReasoning: string;
  speaker: Speaker;
  characterName: string;
  userName: string;
  isLast: boolean;
  busy: boolean;
  streaming: boolean;
  liveRate: number | null;
  onEdit: (id: number, text: string) => void;
  onDelete: (id: number) => void;
  onRetry: (mode: 'retry' | 'reply') => void;
  onSwipe: (id: number, direction: -1 | 1) => void;
  onShowContext: (message: Message) => void;
  onGenerateImage: (messageId: number, prompt: string) => Promise<void>;
}

function richText(text: string, customData: unknown, draw: (prompt: string) => void, drawing: Set<string>) {
  const images = savedImages(customData);
  return splitImages(text).map((piece, index) => {
    const key = index;
    if (piece.kind === 'text') return <div key={key}>{formatText(piece.text)}</div>;
    const source = imageSource(images, piece.prompt);
    return source ? (
      <figure key={key} className="message-image">
        <img src={source} alt={piece.prompt} title={piece.prompt} />
        <button type="button" className="btn-plain" disabled={drawing.has(piece.prompt)} onClick={() => draw(piece.prompt)}>
          {drawing.has(piece.prompt) ? 'Drawing...' : 'Draw again'}
        </button>
      </figure>
    ) : (
      <div key={key} className="image-missing hint" title={piece.prompt}>
        Image not generated: {piece.prompt.replace(/\s*\(img\d+:\d+\)$/, '').slice(0, 140)}{' '}
        <button type="button" className="btn-plain" disabled={drawing.has(piece.prompt)} onClick={() => draw(piece.prompt)}>
          {drawing.has(piece.prompt) ? 'Drawing...' : 'Draw'}
        </button>
      </div>
    );
  });
}

export default function MessageItem(props: Props) {
  const { message, speaker, isLast, busy, streaming } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<Set<string>>(new Set());
  const draw = (prompt: string) => {
    setDrawing((current) => new Set(current).add(prompt));
    void props.onGenerateImage(message.id, prompt).finally(() =>
      setDrawing((current) => {
        const next = new Set(current);
        next.delete(prompt);
        return next;
      }),
    );
  };
  const shown = macros(props.text, props.characterName, props.userName);
  const variants = Math.max(message.variants.length, 1);
  const position = message.variants.indexOf(null) + 1 || variants;
  const generation = readGeneration(message.customData);
  const thought = streaming ? props.liveReasoning : readReasoning(message.customData, variants, position - 1);
  const bubble = useRef<HTMLDivElement>(null);
  const wrapperStyle = [speaker.wrapperStyle, message.wrapperStyle].filter(Boolean).join(';');

  useLayoutEffect(() => {
    if (bubble.current) bubble.current.style.cssText = wrapperStyle;
  }, [wrapperStyle]);

  return (
    <div className={`message message-${speaker.kind}`}>
      {speaker.kind !== 'narrator' && <Avatar name={speaker.name} url={speaker.avatarUrl} size={64} scale={speaker.avatarScale} shape={speaker.avatarShape} zoom />}
      <div className="message-main" ref={bubble}>
        <div className="message-meta">
          <span className="speaker">{speaker.name}</span>
          {message.instruction && <span className="hint" title={message.instruction}>instruction</span>}
          {streaming && props.liveRate !== null && <span className="hint rate">{formatRate(props.liveRate)}</span>}
          {!streaming && generation && (
            <span className="hint rate" title={describeGeneration(generation).join('\n')}>
              {formatRate(generation.tokensPerSecond) || `${generation.completionTokens} tokens`}
            </span>
          )}
          {message.unsaved && (
            <span className="unsaved" title="This text is only in memory: the library could not be written. See the banner above.">
              not saved
            </span>
          )}
        </div>
        {editing === null && thought && (
          <details className="thinking" open={streaming && !shown}>
            <summary>{streaming && !shown ? 'Thinking...' : `Thinking (${thought.length} characters)`}</summary>
            <div className="thinking-text">{thought}</div>
          </details>
        )}
        {editing === null ? (
          <div className="message-text">
            {shown ? richText(shown, message.customData, draw, drawing) : thought ? null : <span className="hint">{streaming ? 'Thinking...' : '(empty)'}</span>}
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
            <button type="button" className="btn-plain" title="What the character used to write this message" onClick={() => props.onShowContext(message)}>
              {'\u{1F9E0}'}
            </button>
            {isLast && speaker.kind === 'user' && (
              <button type="button" className="btn-plain" disabled={busy} onClick={() => props.onRetry('reply')}>
                Reply
              </button>
            )}
            {isLast && (speaker.kind !== 'user' || message.instruction || generation) && (
              <button type="button" className="btn-plain" disabled={busy} title={speaker.kind === 'user' ? 'Write this message again' : undefined} onClick={() => props.onRetry('retry')}>
                Retry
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
