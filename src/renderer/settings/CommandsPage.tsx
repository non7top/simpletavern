import { useEffect, useState } from 'react';
import { bindHotkey, comboOf, HOTKEY_ACTIONS, hotkeyMap } from '../../shared/hotkeys';
import type { QuickReplySet } from '../../shared/quickReplies';
import { formatShortcuts, parseShortcuts } from '../../shared/shortcuts';
import { api, errorText } from '../util';

interface Props {
  sets: QuickReplySet[];
  hotkeys: Record<string, string>;
  onSets: (next: QuickReplySet[]) => void;
  onHotkeys: (next: Record<string, string>) => void;
}

function SetCard({ set, names, onChange, onRemove }: { set: QuickReplySet; names: Map<number, string>; onChange: (next: QuickReplySet) => void; onRemove: () => void }) {
  const [text, setText] = useState(() => formatShortcuts(set.buttons));
  const [startOpen] = useState(set.buttons.length === 0);
  const [error, setError] = useState('');

  // The buttons are kept as they were while the text does not parse.
  const edit = (next: string) => {
    setText(next);
    try {
      onChange({ ...set, buttons: parseShortcuts(next) });
      setError('');
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  return (
    <details className="prompt-part" open={startOpen}>
      <summary>
        <span>{set.name || 'Unnamed set'}</span>
        <span className="hint">
          {' '}
          {set.buttons.length} button{set.buttons.length === 1 ? '' : 's'}
          {set.enabled ? '' : ', off'}
        </span>
      </summary>
      <div className="form">
        <label>
          Name
          <input value={set.name} onChange={(event) => onChange({ ...set, name: event.target.value })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={set.enabled} onChange={(event) => onChange({ ...set, enabled: event.target.checked })} />
          <span>Show its buttons</span>
        </label>
        <label>
          In chats with
          <select value={set.characterIds[0] ?? ''} onChange={(event) => onChange({ ...set, characterIds: event.target.value ? [Number(event.target.value)] : [] })}>
            <option value="">Every character</option>
            {[...names].map(([id, name]) => (
              <option key={id} value={id}>
                {name} #{id}
              </option>
            ))}
          </select>
        </label>
        <label>
          Buttons, written as in the shortcut editor
          <textarea className="shortcut-text" rows={8} value={text} spellCheck={false} onChange={(event) => edit(event.target.value)} placeholder={'@name=Recap\n@message=/gen Summarize the chat in two sentences. | /echo\n@autoSend=yes'} />
        </label>
        {error && <span className="error">{error}</span>}
        <div className="row">
          <button type="button" className="btn-plain push-right" onClick={onRemove}>
            Remove set
          </button>
        </div>
      </div>
    </details>
  );
}

export default function CommandsPage({ sets, hotkeys, onSets, onHotkeys }: Props) {
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const keys = hotkeyMap(hotkeys);

  useEffect(() => {
    void api.characters.list().then((list) => setNames(new Map(list.filter((entry) => !entry.hidden).map((entry) => [entry.id, entry.name]))));
  }, []);

  return (
    <>
      <span className="hint">Type /help in a chat for the list of commands. Quick reply sets add buttons under the chat, after its own shortcuts.</span>
      <h3>Quick reply sets</h3>
      {sets.length === 0 && <span className="hint">No sets yet.</span>}
      {sets.map((set) => (
        <SetCard key={set.id} set={set} names={names} onChange={(next) => onSets(sets.map((entry) => (entry.id === set.id ? next : entry)))} onRemove={() => onSets(sets.filter((entry) => entry.id !== set.id))} />
      ))}
      <div className="row">
        <button type="button" onClick={() => onSets([...sets, { id: `set-${Date.now().toString(36)}`, name: '', enabled: true, characterIds: [], buttons: [] }])}>
          Add a set
        </button>
      </div>

      <h3>Hotkeys</h3>
      <span className="hint">Click a box and press F1 to F10, or a key with Ctrl or Alt. Backspace clears it. Keys the menu or text editing use are not taken.</span>
      <div className="hotkeys">
        {HOTKEY_ACTIONS.map((action) => (
          <label key={action.id}>
            <span>{action.label}</span>
            <input
              readOnly
              value={keys[action.id]}
              placeholder="none"
              onKeyDown={(event) => {
                const combo = event.key === 'Backspace' || event.key === 'Delete' ? '' : comboOf(event);
                if (!combo && event.key !== 'Backspace' && event.key !== 'Delete') return;
                event.preventDefault();
                event.stopPropagation();
                onHotkeys(bindHotkey(hotkeys, action.id, combo));
              }}
            />
          </label>
        ))}
      </div>
      <div className="row">
        <button type="button" onClick={() => onHotkeys({})}>
          Restore the default keys
        </button>
      </div>
    </>
  );
}
