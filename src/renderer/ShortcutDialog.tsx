import { useState } from 'react';
import { formatShortcuts, parseShortcuts } from '../shared/shortcuts';
import type { Shortcut } from '../shared/types';
import Dialog from './Dialog';
import { errorText } from './util';

interface Props {
  shortcuts: Shortcut[];
  onSave: (shortcuts: Shortcut[]) => Promise<void>;
  onClose: () => void;
}

export default function ShortcutDialog({ shortcuts, onSave, onClose }: Props) {
  const [text, setText] = useState(() => formatShortcuts(shortcuts));
  const [error, setError] = useState('');

  const save = async () => {
    try {
      await onSave(parseShortcuts(text));
      onClose();
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  return (
    <Dialog title="Edit shortcuts" onClose={onClose} wide>
      <div className="form">
        <p className="hint">
          One block per shortcut, with a blank line between blocks. Use {'\\n'} inside @message= for line breaks. @autoReply=yes sends the shortcut after every plain message and the character's reply, and after every /user message; right-click a shortcut to
          switch that on or off.
        </p>
        <textarea className="shortcut-text" rows={18} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} />
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button type="button" className="btn-primary" onClick={() => void save()}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}
