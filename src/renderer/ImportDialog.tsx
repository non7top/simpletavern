import { useContext, useEffect, useState } from 'react';
import type { DumpPreview, ImportMode, ImportResult } from '../shared/types';
import Dialog from './Dialog';
import { AddonsContext } from './slots';
import { api, errorText } from './util';

interface Props {
  preview: DumpPreview;
  onClose: () => void;
  onDone: (result: ImportResult) => void;
}

export default function ImportDialog({ preview, onClose, onDone }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [indexing, setIndexing] = useState(false);
  const embeddingsOn = useContext(AddonsContext).some((addon) => addon.id === 'embeddings' && addon.enabled && addon.available);

  useEffect(() => {
    if (!embeddingsOn) return;
    void api.addons.call('embeddings', 'willIndex').then((on) => setIndexing(on === true), () => setIndexing(false));
  }, [embeddingsOn]);

  const apply = async (mode: ImportMode) => {
    if (mode === 'replace' && preview.libraryHasData && !window.confirm('Replace everything in the library with this file?')) return;
    setBusy(true);
    setError('');
    try {
      onDone(await api.dump.apply(mode));
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  const others = Object.entries(preview.otherRows).filter(([, count]) => count > 0);

  return (
    <Dialog title="Import" onClose={onClose}>
      <p>
        <strong>{preview.fileName}</strong>
      </p>
      <p>
        {preview.characters} characters, {preview.threads} chats, {preview.messages} messages.
      </p>
      {others.length > 0 && (
        <p className="hint">Also contains: {others.map(([name, count]) => `${name} (${count})`).join(', ')}. These are kept and exported unchanged.</p>
      )}
      {indexing && <p className="hint">These characters and chats will be indexed in the background by the embedding model, which sends their text to its server.</p>}
      {error && <div className="error">{error}</div>}
      <div className="row">
        {preview.libraryHasData && (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void apply('merge')}>
            Add to library
          </button>
        )}
        <button type="button" className={preview.libraryHasData ? '' : 'btn-primary'} disabled={busy} onClick={() => void apply('replace')}>
          {preview.libraryHasData ? 'Replace library' : 'Import'}
        </button>
        <button type="button" disabled={busy} onClick={onClose}>
          Cancel
        </button>
      </div>
      {preview.libraryHasData && <p className="hint">Add keeps what you have and renumbers the imported items. Replace is exact, so an export gives the file back unchanged.</p>}
    </Dialog>
  );
}
