import { useEffect, useState } from 'react';
import type { ConnectionTest, ModelInfo, Settings } from '../shared/types';
import { api, errorText } from './util';

interface Props {
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onDone: () => void;
}

export default function FirstRunPanel({ settings, onSettings, onDone }: Props) {
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [model, setModel] = useState(settings.model);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [busy, setBusy] = useState(false);

  // The Settings dialog can change both while the panel is up.
  useEffect(() => setBaseUrl(settings.baseUrl), [settings.baseUrl]);
  useEffect(() => setModel(settings.model), [settings.model]);

  const run = async (then: () => Promise<void>) => {
    setBusy(true);
    try {
      onSettings(await api.settings.save({ baseUrl: baseUrl.trim(), model: model.trim() }));
      await then();
    } catch (error) {
      setTest({ ok: false, message: errorText(error), contextLength: null });
    }
    setBusy(false);
  };

  return (
    <form
      className="first-run"
      aria-label="First run"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          setTest(null);
          setTest(await api.settings.testConnection());
          setModels(await api.settings.listModels().catch(() => []));
        });
      }}
    >
      <strong>Connect your model server</strong>
      <div className="row row-end">
        <label>
          Server address
          <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://localhost:1234/v1" />
        </label>
        <label>
          Model (empty uses the loaded one)
          <input list="first-run-models" value={model} onChange={(event) => setModel(event.target.value)} />
        </label>
        <datalist id="first-run-models">
          {models
            .filter((entry) => entry.type !== 'embedding')
            .map((entry) => (
              <option key={entry.key} value={entry.key} />
            ))}
        </datalist>
      </div>
      <div className="row">
        <button type="submit" disabled={busy}>
          Test connection
        </button>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => void run(async () => onDone())}>
          Save
        </button>
        <button type="button" className="btn-plain" onClick={onDone}>
          Skip
        </button>
        {test && <span className={test.ok ? 'ok' : 'error'}>{test.message}</span>}
      </div>
    </form>
  );
}
