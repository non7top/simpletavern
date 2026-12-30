import { useLayoutEffect, useRef, useState } from 'react';
import { attachmentsOf } from '../shared/attachments';
import { describeGeneration, formatRate, readGeneration, readReasoning, readToolCalls } from '../shared/generation';
import type { ToolRecord } from '../shared/toolCalls';
import type { ListedMessage, Message } from '../shared/types';
import Avatar from './Avatar';
import { Slot } from './slots';
import { formatText, macros } from './format';
import { IMAGE_STATUS } from '../shared/imagePrompt';
import { drawingImages, imageRequests, imageSource, keptImages, savedImages, splitImages } from './images';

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
  liveTools?: ToolRecord[];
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
  onContinue: () => void;
  onSwipe: (id: number, direction: -1 | 1) => void;
  checkpoint: string | undefined;
  onBranch: (id: number) => void;
  // An empty name removes the checkpoint.
  onCheckpoint: (id: number, name: string) => void;
  onShowContext: (message: Message) => void;
  onGenerateImage: (messageId: number, prompt: string) => Promise<void>;
  onKeepImage: (messageId: number, prompt: string, kept: boolean) => void;
  onRemoveImage: (messageId: number, prompt: string) => void;
  onSaveImage: (messageId: number, prompt: string) => void;
  onAttachment: (messageId: number, index: number, action: 'hide' | 'show' | 'remove') => void;
}

interface ImageActions {
  draw: (prompt: string) => void;
  keep: (prompt: string, kept: boolean) => void;
  remove: (prompt: string) => void;
  save: (prompt: string) => void;
  drawing: Set<string>;
}

// A picture avatar of the default size and shape grows into a column beside the message; a chosen size or a circle keeps its fixed look.
const fillsColumn = (speaker: Speaker): boolean => Boolean(speaker.avatarUrl) && (speaker.avatarScale === undefined || speaker.avatarScale === 1) && speaker.avatarShape !== 'circle';

const removeButton = (actions: ImageActions, prompt: string) => (
  <button type="button" className="btn-plain" onClick={() => window.confirm('Remove this image from the message?') && actions.remove(prompt)}>
    Remove
  </button>
);

function richText(text: string, customData: unknown, actions: ImageActions) {
  const images = savedImages(customData);
  const kept = keptImages(customData);
  const sent = imageRequests(customData);
  return splitImages(text).map((piece, index) => {
    const key = index;
    if (piece.kind === 'text') return <div key={key}>{formatText(piece.text)}</div>;
    const source = imageSource(images, piece.prompt);
    const busy = actions.drawing.has(piece.prompt);
    const request = sent[piece.prompt];
    const locked = kept[piece.prompt] === true;
    return source ? (
      <figure key={key} className="message-image">
        <img src={source} alt={piece.prompt} title={piece.prompt} />
        <div className="image-actions">
          <button type="button" className="btn-plain" disabled={busy || locked} title={locked ? 'Kept images are not drawn again. Unlock it first.' : undefined} onClick={() => actions.draw(piece.prompt)}>
            {busy ? 'Drawing...' : 'Draw again'}
          </button>
          <button type="button" className="btn-plain" title={locked ? 'Click to unlock, so it can be drawn again' : 'Lock this image so it is not drawn again'} onClick={() => actions.keep(piece.prompt, !locked)}>
            {locked ? 'Kept' : 'Keep'}
          </button>
          <button type="button" className="btn-plain" onClick={() => actions.save(piece.prompt)}>
            Save
          </button>
          {removeButton(actions, piece.prompt)}
        </div>
        {request && (
          <details className="image-prompt">
            <summary>Prompt sent to the image model</summary>
            <div className="pre">
              {request.prompt}
              {'\n\n'}Negative: {request.negative}
              {'\n'}{request.width}x{request.height}, {request.model}
            </div>
          </details>
        )}
      </figure>
    ) : (
      <div key={key} className="image-missing hint" title={piece.prompt}>
        {busy ? 'Drawing this image...' : 'Image not generated:'} {piece.prompt.replace(/\s*\(img\d+:\d+\)$/, '').slice(0, 140)}{' '}
        <button type="button" className="btn-plain" disabled={busy} onClick={() => actions.draw(piece.prompt)}>
          {busy ? 'Drawing...' : 'Draw'}
        </button>
        {removeButton(actions, piece.prompt)}
      </div>
    );
  });
}

export default function MessageItem(props: Props) {
  const { message, speaker, isLast, busy, streaming } = props;
  const [editing, setEditing] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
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
  const attachments = attachmentsOf(message.customData);
  const thought = streaming ? props.liveReasoning : readReasoning(message.customData, variants, position - 1);
  const toolCalls = streaming && props.liveTools ? props.liveTools : readToolCalls(message.customData, variants, position - 1);
  const bubble = useRef<HTMLDivElement>(null);
  const wrapperStyle = [speaker.wrapperStyle, message.wrapperStyle].filter(Boolean).join(';');

  useLayoutEffect(() => {
    if (bubble.current) bubble.current.style.cssText = wrapperStyle;
  }, [wrapperStyle]);

  return (
    <div className={`message message-${speaker.kind}`} data-message-id={message.id}>
      {speaker.kind !== 'narrator' && <Avatar name={speaker.name} url={speaker.avatarUrl} size={64} scale={speaker.avatarScale} shape={speaker.avatarShape} zoom fill={fillsColumn(speaker)} />}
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
          {props.checkpoint && (
            <span className="checkpoint-badge" title="A checkpoint: start a new chat from here with Branch, or from the Checkpoints list in the chat header">
              Checkpoint: {props.checkpoint}
            </span>
          )}
          {message.unsaved && (
            <span className="unsaved" title="This text is only in memory: the library could not be written. See the banner above.">
              not saved
            </span>
          )}
        </div>
        {editing === null && thought && (
          <details className="thinking" open={streaming && (!shown || shown === IMAGE_STATUS)}>
            <summary>{streaming && (!shown || shown === IMAGE_STATUS) ? 'Thinking...' : `Thinking (${thought.length} characters)`}</summary>
            <div className="thinking-text">{thought}</div>
          </details>
        )}
        {editing === null && toolCalls.length > 0 && (
          <details className="thinking tool-calls">
            <summary>Tools used ({toolCalls.length})</summary>
            {toolCalls.map((call, index) => (
              <div className="thinking-text" key={index}>
                <strong>{call.name}</strong> {call.arguments}
                {`\n${call.status === 'ok' ? '' : `${call.status}: `}${call.result}`}
              </div>
            ))}
          </details>
        )}
        {attachments.length > 0 && (
          <div className="attachments">
            {attachments.map((attachment, index) => (
              <figure key={`${index}:${attachment.dataUrl.slice(-24)}`} className={attachment.hidden ? 'left-out' : ''}>
                <img src={attachment.dataUrl} alt={attachment.caption ?? `Attached image ${index + 1}`} />
                <div className="image-actions">
                  <button type="button" className="btn-plain" disabled={busy} title={attachment.hidden ? 'Let the model see this image again' : 'Keep the image in the chat but do not send it to the model any more'} onClick={() => props.onAttachment(message.id, index, attachment.hidden ? 'show' : 'hide')}>
                    {attachment.hidden ? 'Left out of prompts' : 'Leave out'}
                  </button>
                  <button type="button" className="btn-plain" disabled={busy} onClick={() => window.confirm('Remove this image from the message?') && props.onAttachment(message.id, index, 'remove')}>
                    Remove
                  </button>
                </div>
                {attachment.caption && (
                  <details className="image-prompt">
                    <summary>Caption</summary>
                    <div className="pre">{attachment.caption}</div>
                  </details>
                )}
              </figure>
            ))}
          </div>
        )}
        {editing === null ? (
          <div className="message-text">
            {shown ? richText(shown, message.customData, { draw, drawing: new Set([...drawing, ...drawingImages(message.customData)]), keep: (prompt, kept) => props.onKeepImage(message.id, prompt, kept), remove: (prompt) => props.onRemoveImage(message.id, prompt), save: (prompt) => props.onSaveImage(message.id, prompt) }) : thought || attachments.length > 0 || toolCalls.length > 0 ? null : <span className="hint">{streaming ? 'Thinking...' : '(empty)'}</span>}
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
            <Slot name="message.actions" props={{ message, text: props.text }} />
            <button type="button" className="btn-plain" disabled={busy} title="Start a new chat with the messages up to and including this one" onClick={() => props.onBranch(message.id)}>
              Branch
            </button>
            {naming === null ? (
              <button
                type="button"
                className="btn-plain"
                disabled={busy}
                title={props.checkpoint ? 'Rename or remove the checkpoint on this message' : 'Name this point of the chat, so you can start a new chat from it later'}
                onClick={() => setNaming(props.checkpoint ?? '')}
              >
                {props.checkpoint ? 'Checkpoint...' : 'Checkpoint'}
              </button>
            ) : (
              <span className="row">
                <input
                  autoFocus
                  value={naming}
                  placeholder="Checkpoint name (empty removes it)"
                  onChange={(event) => setNaming(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      props.onCheckpoint(message.id, naming);
                      setNaming(null);
                    } else if (event.key === 'Escape') setNaming(null);
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    props.onCheckpoint(message.id, naming);
                    setNaming(null);
                  }}
                >
                  Save
                </button>
              </span>
            )}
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
            {isLast && (speaker.kind !== 'user' || message.instruction || generation) && (
              <button type="button" className="btn-plain" disabled={busy} title="Write more of this message, from where it ends" onClick={props.onContinue}>
                Continue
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
