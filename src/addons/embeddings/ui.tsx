import { useCallback, useEffect, useState } from 'react';
import type { UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';

function Section() {
  const [model, setModel] = useState('');
  const [saved, setSaved] = useState('');
  const [vectors, setVectors] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const loadCount = useCallback(() => void api.addons.call('embeddings', 'stats').then((stats) => setVectors((stats as { vectors: number }).vectors)), []);

  useEffect(() => {
    void api.settings.get().then((settings) => {
      const current = String(settings.addonSettings.embeddings?.model ?? '');
      setModel(current);
      setSaved(current);
    });
    loadCount();
  }, [loadCount]);

  const save = async () => {
    setError('');
    try {
      await api.settings.save({ addonSettings: { embeddings: { model: model.trim() } } });
      setSaved(model.trim());
      setNote('Saved.');
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const test = async () => {
    setError('');
    setNote('Testing...');
    try {
      const result = (await api.addons.call('embeddings', 'test')) as { dimensions: number };
      setNote(`Works: the model returned vectors of ${result.dimensions} numbers.`);
      loadCount();
    } catch (failure) {
      setNote('');
      setError(errorText(failure));
    }
  };

  return (
    <div className="form">
      <label>
        Embedding model name on the server
        <input value={model} onChange={(event) => setModel(event.target.value)} placeholder="for example nomic-embed-text" />
        <span className="hint">Empty turns off everything that searches by meaning. Changing the model starts a new set of vectors, the old ones stay stored but unused.</span>
      </label>
      <div className="row">
        <button type="button" disabled={model.trim() === saved} onClick={() => void save()}>
          Save model
        </button>
        <button type="button" disabled={model.trim() === '' || model.trim() !== saved} onClick={() => void test()}>
          Test
        </button>
        <button
          type="button"
          disabled={!vectors}
          onClick={() => void api.addons.call('embeddings', 'clear').then(() => {
            loadCount();
            setNote('Stored vectors removed.');
          })}
        >
          Clear stored vectors
        </button>
      </div>
      <span className="hint">{vectors === null ? '' : `${vectors} vectors stored.`}</span>
      {note && <span className="hint">{note}</span>}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
}
