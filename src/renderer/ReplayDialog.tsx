import { useEffect, useState } from 'react';
import { type ReplayProgress, type ReplayResult, turnNote } from '../shared/replayReport';
import type { ModelInfo, Settings, Thread } from '../shared/types';
import Dialog from './Dialog';
import { api, errorText } from './util';

interface Props {
  thread: Thread;
  settings: Settings;
  onClose: () => void;
  onNotice: (text: string) => void;
}

// Writes this chat again, step by step, with each chosen model, and lines the models up. The chat itself is not touched.
export default function ReplayDialog({ thread, settings, onClose, onNotice }: Props) {
  const [models, setModels] = useState<ModelInfo[] | null>(null);
  const [chosen, setChosen] = useState<string[]>(settings.model ? [settings.model] : []);
  const [runs, setRuns] = useState(1);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<ReplayProgress | null>(null);
  const [result, setResult] = useState<ReplayResult | null>(null);

  useEffect(() => {
    api.settings
      .listModels()
      .then((list) => setModels(list.filter((model) => model.type === 'llm')))
      .catch((error) => {
        setModels([]);
        onNotice(errorText(error));
      });
  }, [onNotice]);

  useEffect(() => api.on.replayTurn(setProgress), []);

  const toggle = (key: string) => setChosen((current) => (current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key]));

  const start = async () => {
    setRunning(true);
    setResult(null);
    setProgress(null);
    try {
      setResult(await api.replay.run({ threadId: thread.id, models: chosen, runs }));
    } catch (error) {
      onNotice(errorText(error));
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  return (
    <Dialog title={`Replay "${thread.name}" with other models`} onClose={onClose} wide>
      <div className="replay">
        <p className="hint">Each model writes every step of this chat again, from the same prompts the app builds. The server loads the models one after another, so this can take a while.</p>
        {models === null && <p className="hint">Asking the server for its models...</p>}
        {models?.length === 0 && <p className="hint">The server listed no models. Check the connection in Settings.</p>}
        <div className="replay-models">
          {models?.map((model) => (
            <label key={model.key}>
              <input type="checkbox" checked={chosen.includes(model.key)} disabled={running} onChange={() => toggle(model.key)} /> {model.displayName}
              {model.loaded ? ' (loaded)' : ''}
            </label>
          ))}
        </div>
        <div className="replay-controls">
          <label>
            Runs per model <input type="number" min={1} max={10} value={runs} disabled={running} onChange={(event) => setRuns(Math.min(Math.max(Number(event.target.value) || 1, 1), 10))} />
          </label>
          {running ? (
            <button type="button" onClick={() => void api.replay.stop()}>
              Stop
            </button>
          ) : (
            <button type="button" className="btn-primary" disabled={chosen.length === 0} onClick={() => void start()}>
              Start replay
            </button>
          )}
          {result && !running && (
            <button type="button" onClick={() => void api.replay.saveReport(result).then((file) => file && onNotice(`Report saved to ${file}`)).catch((error) => onNotice(errorText(error)))}>
              Save report
            </button>
          )}
        </div>
        {running && (
          <p className="status-line" role="status">
            <span className="spinner" />
            {progress ? `${progress.model}, run ${progress.run}: step ${progress.index + 1} of ${progress.total} written` : 'Starting...'}
          </p>
        )}
        {result?.runs.length === 0 && <p className="hint">Nothing was written.</p>}
        {result?.runs.map(({ model, run, turns }) => (
          <div key={`${model}-${run}`} className="replay-run">
            <h3>
              {model}, run {run}
            </h3>
            <table className="replay-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Speaker</th>
                  <th>Seconds</th>
                  <th>Characters</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {turns.map((turn, index) => (
                  <tr key={index}>
                    <td>
                      <code>{turn.step.trim()}</code>
                    </td>
                    <td>{turn.speaker}</td>
                    <td>{(turn.ms / 1000).toFixed(1)}</td>
                    <td>{turn.analysis?.length ?? 0}</td>
                    <td>{turnNote(turn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <details>
              <summary>Show the {turns.length} messages written</summary>
              {turns.map((turn, index) => (
                <p key={index} className="pre">
                  <b>
                    {turn.step.trim()} ({turn.speaker || 'no message'}):
                  </b>{' '}
                  {turn.text || turn.error || '(empty)'}
                </p>
              ))}
            </details>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
