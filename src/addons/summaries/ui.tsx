import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';

interface Entry {
  messageId: number;
  level: number;
  text: string;
}

function Panel({ threadId, refreshKey }: SlotProps['thread.panel']) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  const summarizeNow = () => {
    setError('');
    setNote('');
    api.addons
      .call('summaries', 'summarizeNow', { threadId })
      .then((result) => {
        const { started, reason } = result as { started: boolean; reason: string };
        setNote(started ? 'Summarizing in the background. It appears here when it is done.' : reason);
      })
      .catch((failure) => setError(errorText(failure)));
  };

  const load = useCallback(async () => {
    try {
      setEntries((await api.addons.call('summaries', 'list', { threadId })) as Entry[]);
    } catch (failure) {
      setError(errorText(failure));
    }
  }, [threadId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey reloads after chat changes
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  return (
    <div className="panel-block">
      <h3>Summaries</h3>
      <button type="button" onClick={summarizeNow}>
        Summarize now
      </button>
      {note && <p className="hint">{note}</p>}
      {error && <div className="error">{error}</div>}
      {entries.length === 0 && <p className="hint">No summaries yet. They appear when the chat grows past the context size.</p>}
      {entries.map((entry) => (
        <div key={`${entry.messageId}-${entry.level}`} className="summary">
          <div className="hint">
            Level {entry.level}, up to message {entry.messageId}
          </div>
          <p>{entry.text}</p>
          <button type="button" className="btn-plain btn-danger" onClick={() => void api.addons.call('summaries', 'remove', { messageId: entry.messageId, level: entry.level }).then(load)}>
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
