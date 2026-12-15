import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';

interface Entry {
  id: number;
  messageId: number;
  text: string;
}

function Panel({ threadId, refreshKey }: SlotProps['thread.panel']) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      setEntries((await api.addons.call('memories', 'list', { threadId })) as Entry[]);
    } catch (failure) {
      setError(errorText(failure));
    }
  }, [threadId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey reloads after chat changes
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const writeNow = () => {
    setError('');
    setNote('');
    api.addons
      .call('memories', 'writeNow', { threadId })
      .then((result) => {
        const { started, reason } = result as { started: boolean; reason: string };
        setNote(started ? 'Writing notes in the background. They appear here when they are done.' : reason);
      })
      .catch((failure) => setError(errorText(failure)));
  };

  return (
    <div className="panel-block">
      <h3>Memories</h3>
      <button type="button" onClick={writeNow}>
        Write notes now
      </button>
      {note && <p className="hint">{note}</p>}
      {error && <div className="error">{error}</div>}
      {entries.length === 0 && <p className="hint">No notes yet. They are written in the background as the chat grows, once an embedding model is named in Settings.</p>}
      {entries.map((entry) => (
        <div key={entry.id} className="row">
          <span>{entry.text}</span>
          <button type="button" className="btn-plain btn-danger" onClick={() => void api.addons.call('memories', 'remove', { id: entry.id }).then(load)}>
            Remove
          </button>
        </div>
      ))}
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('thread.panel', Panel);
}
