import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';
import type { TranslationState } from './index';
import { LANGUAGES } from './languages';
import type { TranslateConfig } from './logic';

const call = (verb: string, args?: unknown) => api.addons.call('translate', verb, args);

type Events = UiRegistry['events'];

function MessageButton({ message, events }: SlotProps['message.actions'] & { events: Events }) {
  const [state, setState] = useState<TranslationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => void call('state', { id: message.id }).then((value) => setState(value as TranslationState), (problem) => setError(errorText(problem))), [message.id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the state follows the text of the message
  useEffect(() => {
    load();
    return events.on('translate:changed', load);
  }, [load, events, message.message, message.shown]);

  if (!state?.language) return null;
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      if (state.translated) await call('original', { id: message.id, on: !state.original });
      else await call('translate', { id: message.id });
    } catch (problem) {
      setError(errorText(problem));
    }
    setBusy(false);
    load();
  };

  return (
    <button type="button" className={error ? 'btn-plain btn-danger' : 'btn-plain'} disabled={busy} title={error || undefined} onClick={() => void run()}>
      {busy ? 'Translating...' : error ? 'Translation failed' : !state.translated ? 'Translate' : state.original ? 'Show translation' : 'Show original'}
    </button>
  );
}

// Shown only after a translation failed; click to dismiss.
function Failure({ threadId, events }: SlotProps['composer.actions'] & { events: Events }) {
  const [failure, setFailure] = useState('');

  useEffect(() => {
    setFailure('');
    return events.on('translate:failed', (payload) => {
      const event = payload as { threadId: number; message: string };
      if (event.threadId === threadId) setFailure(event.message);
    });
  }, [threadId, events]);

  if (!failure) return null;
  return (
    <button type="button" className="btn-plain btn-danger" title={`${failure} (click to dismiss)`} onClick={() => setFailure('')}>
      Translation failed
    </button>
  );
}

function Section() {
  const [config, setConfig] = useState<TranslateConfig | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void call('config').then((value) => setConfig(value as TranslateConfig), (problem) => setError(errorText(problem)));
  }, []);

  if (!config) return error ? <div className="error">{error}</div> : null;
  const save = (patch: Partial<TranslateConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    void call('configure', next).catch((problem) => setError(errorText(problem)));
  };
  const languages = LANGUAGES.map((language) => (
    <option key={language.code} value={language.code}>
      {language.name}
    </option>
  ));

  return (
    <div className="form">
      <label>
        Show replies in
        <select value={config.language} onChange={(event) => save({ language: event.target.value })}>
          <option value="">No translation</option>
          {languages}
        </select>
      </label>
      <label>
        Translated by
        <select value={config.translator} onChange={(event) => save({ translator: event.target.value as TranslateConfig['translator'] })}>
          <option value="model">The background model</option>
          <option value="server">A translation server (LibreTranslate API)</option>
        </select>
      </label>
      {config.translator === 'server' && (
        <>
          <label>
            Server address
            <input value={config.url} onChange={(event) => save({ url: event.target.value })} placeholder="http://localhost:5000" />
          </label>
          <label>
            API key (if the server asks for one)
            <input type="password" value={config.apiKey} onChange={(event) => save({ apiKey: event.target.value })} />
          </label>
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={config.input} onChange={(event) => save({ input: event.target.checked })} />
        <span>
          Translate my messages before the model reads them
          <span className="hint block">The chat keeps the translated text and shows you what you typed.</span>
        </span>
      </label>
      {config.input && (
        <label>
          Language the model reads
          <select value={config.modelLanguage} onChange={(event) => save({ modelLanguage: event.target.value })}>
            {languages}
          </select>
        </label>
      )}
      <span className="hint">New replies are translated after they are written; older ones have a Translate button. These settings save at once.</span>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
  ui.slot('composer.actions', (props) => <Failure {...props} events={ui.events} />);
  ui.slot('message.actions', (props) => <MessageButton {...props} events={ui.events} />);
}
