import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAX_ATTACHMENTS } from '../shared/attachments';
import type { Shortcut } from '../shared/types';
import { attachmentDataUrl } from './attachImage';
import Icon from './Icon';
import ShortcutDialog from './ShortcutDialog';
import { Slot } from './slots';
import { macros } from './format';
import { isCommand } from '../shared/commands';
import { comboOf, hotkeyMap } from '../shared/hotkeys';
import { type ComposerAction, actionForKey } from './keys';
import { clampToViewport, placeholderRange } from './template';

interface Props {
  threadId: number;
  shortcuts: Shortcut[];
  // Buttons from the sets in Settings, shown after the chat's own.
  quickReplies: Shortcut[];
  hotkeys: Record<string, string>;
  onContinue: () => void;
  onRetry: () => void;
  characterName: string;
  userName: string;
  placeholder?: string;
  busy: boolean;
  // Resolves to false when nothing could be written.
  onSend: (text: string, images?: string[]) => Promise<boolean> | void;
  // Longest side an attached image is scaled down to; absent in a chat that cannot take images.
  imageMaxSide?: number;
  onNotice: (message: string) => void;
  onStop: () => void;
  // Set when the chat has a turn order and auto turns; the button lets the characters write on without a message from you.
  onAuto?: () => void;
  onSaveShortcuts: (shortcuts: Shortcut[]) => Promise<void>;
}

const LABELS: Record<ComposerAction, string> = { send: 'Send', impersonate: 'Impersonate' };
const TITLES: Record<ComposerAction, string> = {
  send: 'Send your message and let the character reply',
  impersonate: 'Let the model write your next message; any text you typed is the instruction',
};

function loadDefault(): ComposerAction {
  return localStorage.getItem('composerDefault') === 'impersonate' ? 'impersonate' : 'send';
}

export default function Composer({ threadId, shortcuts, quickReplies, hotkeys, onContinue, onRetry, characterName, userName, placeholder, busy, onSend, onStop, onAuto, onSaveShortcuts, imageMaxSide, onNotice }: Props) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const [defaultAction, setDefaultAction] = useState<ComposerAction>(loadDefault);
  const [menu, setMenu] = useState<{ x: number; y: number; action?: ComposerAction; shortcut?: number } | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const selectAfterFill = useRef<{ start: number; end: number } | null>(null);

  // The menu opens at the pointer, which can be at the window edge: measure it and move it back inside.
  useLayoutEffect(() => {
    const box = menuBox.current;
    if (!menu || !box) return;
    const { width, height } = box.getBoundingClientRect();
    box.style.left = `${clampToViewport(menu.x, width, window.innerWidth)}px`;
    box.style.top = `${clampToViewport(menu.y, height, window.innerHeight)}px`;
  }, [menu]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once the new text is in the box
  useLayoutEffect(() => {
    const range = selectAfterFill.current;
    selectAfterFill.current = null;
    if (range) input.current?.setSelectionRange(range.start, range.end);
  }, [text]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset the draft when the thread changes
  useEffect(() => {
    setText('');
    setImages([]);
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

  const attach = async (files: File[]) => {
    if (imageMaxSide === undefined || !files.length) return;
    if (images.length + files.length > MAX_ATTACHMENTS) onNotice(`A message can have ${MAX_ATTACHMENTS} images at most.`);
    for (const file of files.slice(0, MAX_ATTACHMENTS - images.length)) {
      try {
        const dataUrl = await attachmentDataUrl(file, imageMaxSide);
        setImages((current) => [...current, dataUrl].slice(0, MAX_ATTACHMENTS));
      } catch {
        onNotice(`Could not read ${file.name || 'the image'}.`);
      }
    }
  };

  const send = (value: string) => {
    if (busy) return;
    // Commands write their own messages, so the images wait for a plain one.
    const attached = images.length && !isCommand(value) ? images : undefined;
    const result = onSend(value, attached);
    setText('');
    if (attached) setImages([]);
    // A failed command leaves nothing in the chat (a plain message stays there), so its text goes back into the box.
    if (result && isCommand(value)) void result.then((ok) => ok || setText((current) => current || value));
  };

  const holdsTemplate = (shortcut: Shortcut) => text.trim() === shortcut.message.trim();

  // The box replaces its content with the template; the badge sends only while the box still holds it unchanged.
  const activate = (shortcut: Shortcut) => {
    if (busy) return;
    if (shortcut.autoSend || holdsTemplate(shortcut)) return send(shortcut.message);
    setText(shortcut.message);
    selectAfterFill.current = placeholderRange(shortcut.message);
    input.current?.focus();
  };

  const buttons = [...shortcuts, ...quickReplies];
  const keys = hotkeyMap(hotkeys);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const combo = comboOf(event);
      const action = combo && Object.keys(keys).find((id) => keys[id] === combo);
      if (!action || event.repeat) return;
      const button = /^button(\d+)$/.exec(action);
      const shortcut = button ? buttons[Number(button[1]) - 1] : undefined;
      if (button && !shortcut) return;
      event.preventDefault();
      if (shortcut) activate(shortcut);
      else if (action === 'stop') busy && onStop();
      else if (!busy) action === 'continue' ? onContinue() : onRetry();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const run = (action: ComposerAction) => {
    if (action === 'send') return send(text);
    send(isCommand(text) ? text : `/user ${text}`);
  };

  const toggleAutoReply = (index: number) => {
    setMenu(null);
    void onSaveShortcuts(shortcuts.map((shortcut, at) => (at === index ? { ...shortcut, autoReply: shortcut.autoReply === true ? undefined : true } : shortcut)));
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
        <button type="button" className="icon-btn" title="Edit shortcuts" onClick={() => setEditing(true)}>
          <Icon name="pencil" />
        </button>
        {buttons.map((shortcut, index) => (
          <button
            key={`${index}:${shortcut.name}`}
            type="button"
            disabled={busy}
            className={holdsTemplate(shortcut) ? 'armed' : ''}
            title={`${shortcut.message}\nClick to fill the box, click again to send${keys[`button${index + 1}`] ? ` (${keys[`button${index + 1}`]})` : ''}.`}
            onClick={() => activate(shortcut)}
            onContextMenu={(event) => {
              event.preventDefault();
              // Auto-reply belongs to the chat's own shortcuts.
              if (index < shortcuts.length) setMenu({ x: event.clientX, y: event.clientY, shortcut: index });
            }}
          >
            {macros(shortcut.name, characterName, userName)}
            {shortcut.autoReply === true && (
              <span className="auto-mark" title="Auto-reply: sent after every plain message and its reply, and after every /user message">
                (A)
              </span>
            )}
            {keys[`button${index + 1}`] && <kbd>{keys[`button${index + 1}`]}</kbd>}
          </button>
        ))}
      </div>
      {images.length > 0 && (
        <div className="attach-pending">
          {images.map((dataUrl, index) => (
            <figure key={`${index}:${dataUrl.slice(-24)}`}>
              <img src={dataUrl} alt={`Attached image ${index + 1}`} />
              <button type="button" className="btn-plain" onClick={() => setImages((current) => current.filter((_, at) => at !== index))}>
                Remove
              </button>
            </figure>
          ))}
        </div>
      )}
      <div className="composer-row">
        <textarea
          ref={input}
          value={text}
          rows={2}
          placeholder={placeholder?.trim() || "Write a message. Enter and Ctrl+Enter use the two buttons, Shift+Enter adds a line. /ai, /user and /nar write one message; /help lists the other commands."}
          onChange={(event) => setText(event.target.value)}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
            if (!pasted.length || imageMaxSide === undefined) return;
            event.preventDefault();
            void attach(pasted);
          }}
          onKeyDown={(event) => {
            const action = actionForKey({ ...event, isComposing: event.nativeEvent.isComposing }, defaultAction);
            if (!action) return;
            event.preventDefault();
            run(action);
          }}
        />
        <div className="composer-actions">
          {imageMaxSide !== undefined && (
            <>
              <input
                ref={picker}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                hidden
                onChange={(event) => {
                  void attach(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <button type="button" title="Attach images to your next message; you can also paste them into the box" onClick={() => picker.current?.click()}>
                Attach
              </button>
            </>
          )}
          <Slot name="composer.actions" props={{ threadId, insertText: (added) => setText((current) => (current && !/\s$/.test(current) ? `${current} ${added}` : current + added)) }} />
          {busy ? (
            <button type="button" className="btn-danger-solid" onClick={onStop}>
              Stop
            </button>
          ) : (
            <>
              {(['send', 'impersonate'] as const).map(actionButton)}
              {onAuto && (
                <button type="button" title="Let the characters write the next messages without a message from you. Stop ends it." onClick={onAuto}>
                  Auto
                </button>
              )}
            </>
          )}
        </div>
      </div>
      {editing && <ShortcutDialog shortcuts={shortcuts} onSave={onSaveShortcuts} onClose={() => setEditing(false)} />}
      {menu && (
        <div className="context-menu" ref={menuBox} style={{ left: menu.x, top: menu.y }}>
          {menu.action !== undefined && (
            <button type="button" className="btn-plain" disabled={menu.action === defaultAction} onClick={() => makeDefault(menu.action as ComposerAction)}>
              {menu.action === defaultAction ? 'Default' : 'Make default'}
            </button>
          )}
          {menu.shortcut !== undefined && (
            <button type="button" className="btn-plain" onClick={() => toggleAutoReply(menu.shortcut as number)}>
              {shortcuts[menu.shortcut]?.autoReply === true ? 'Auto-reply (on, click to turn off)' : 'Auto-reply'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
