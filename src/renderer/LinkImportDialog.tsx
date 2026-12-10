import { useState } from 'react';
import type { Character } from '../shared/types';
import Dialog from './Dialog';
import { api, errorText } from './util';

interface Props {
  onClose: () => void;
  onDone: (character: Character) => void;
}

export default function LinkImportDialog({ onClose, onDone }: Props) {
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async () => {
    if (busy || !link.trim()) return;
    setBusy(true);
    setError('');
    try {
      onDone(await api.characters.importLink(link.trim()));
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  return (
    <Dialog title="Import character from link" onClose={onClose}>
      <label>
        Perchance character link
        <input
          autoFocus
          value={link}
          onChange={(event) => setLink(event.target.value)}
          onKeyDown={(event) => event.key === 'Enter' && void run()}
          disabled={busy}
          placeholder="https://perchance.org/ai-character-chat?data=Name~...gz"
        />
      </label>
      {error && <div className="error">{error}</div>}
      <div className="row">
        <button type="button" className="btn-primary" disabled={busy || !link.trim()} onClick={() => void run()}>
          {busy ? 'Importing...' : 'Import'}
        </button>
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
