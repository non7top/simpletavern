import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import type { ModelInfo } from '../../shared/types';
import Dialog from '../../renderer/Dialog';
import { api, errorText } from '../../renderer/util';
import type { IndexStatus } from './index';

type Progress = { state: 'running' | 'paused' | 'idle' | 'error'; done?: number; total?: number; source?: string; message?: string };

const call = (verb: string, args?: unknown) => api.addons.call('embeddings', verb, args);

function Section({ events }: { events: UiRegistry['events'] }) {
  const [indexOpen, setIndexOpen] = useState(false);
  const [summary, setSummary] = useState('');
  const [model, setModel] = useState('');
  const [backend, setBackend] = useState('server');
  const [auto, setAuto] = useState(true);
  const [saved, setSaved] = useState('');
  const [savedBackend, setSavedBackend] = useState('server');
  const [savedAuto, setSavedAuto] = useState(true);
  const [picked, setPicked] = useState('');
  const [backends, setBackends] = useState<IndexStatus['backends']>([]);
  const [vectors, setVectors] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const embedders = models.filter((entry) => entry.type === 'embedding');
  const suggestions = backend === 'server' ? (embedders.length > 0 ? embedders : models) : [];

  const loadCount = useCallback(() => void call('stats').then((stats) => setVectors((stats as { vectors: number }).vectors)), []);

  const loadStatus = useCallback(
    () =>
      void call('status').then((result) => {
        const status = result as IndexStatus;
        setBackends(status.backends);
        setPicked(status.picked ? status.model : '');
        const total = status.sources.reduce((sum, source) => sum + source.counts.chunks, 0);
        const done = status.sources.reduce((sum, source) => sum + source.counts.ok, 0);
        setSummary(status.model ? `${done} of ${total} chunks are indexed (${status.vectors} vectors stored).` : 'Nothing is indexed until a model is named.');
      }),
    [],
  );

  useEffect(() => {
    void api.settings.get().then((settings) => {
      const current = settings.addonSettings.embeddings ?? {};
      setModel(String(current.model ?? ''));
      setSaved(String(current.model ?? ''));
      setBackend(String(current.backend ?? 'server'));
      setAuto(current.auto !== false);
      setSavedBackend(String(current.backend ?? 'server'));
      setSavedAuto(current.auto !== false);
    });
    loadStatus();
    loadCount();
    void api.settings
      .listModels()
      .then(setModels)
      .catch(() => setModels([]));
  }, [loadCount, loadStatus]);

  const save = async () => {
    setError('');
    try {
      await call('configure', { model: model.trim(), backend, auto });
      setSaved(model.trim());
      setSavedBackend(backend);
      setSavedAuto(auto);
      setNote('Saved.');
      loadStatus();
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const test = async () => {
    setError('');
    setNote('Testing...');
    try {
      const result = (await call('test')) as { dimensions: number };
      setNote(`Works: the model returned vectors of ${result.dimensions} numbers.`);
      loadCount();
    } catch (failure) {
      setNote('');
      setError(errorText(failure));
    }
  };

  return (
    <div className="form">
      {backends.length > 1 && (
        <label>
          Where vectors come from
          <select value={backend} onChange={(event) => setBackend(event.target.value)}>
            {backends.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        Embedding model name
        <input list="embedding-models" value={model} onChange={(event) => setModel(event.target.value)} placeholder="for example nomic-embed-text" />
        <datalist id="embedding-models">
          {suggestions.map((entry) => (
            <option key={entry.key} value={entry.key} label={[entry.loaded ? 'loaded' : '', entry.details].filter(Boolean).join(', ')} />
          ))}
        </datalist>
        <span className="hint">
          {picked && model.trim() === ''
            ? `Empty: using ${picked}, the server's loaded embedding model or else its first one.`
            : 'Empty uses the server\'s loaded embedding model, or else its first one. Without any, nothing searches by meaning and nothing is indexed.'}{' '}
          Changing the model makes the old vectors stale, see Tools, Search index.
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={auto} onChange={(event) => setAuto(event.target.checked)} /> Index imported and new text in the background
      </label>
      <span className="hint">While this is on and a model is set or picked, your characters, chats, summaries, lore and attached documents are sent to that model's server to be indexed.</span>
      <div className="row">
        <button type="button" disabled={model.trim() === saved && backend === savedBackend && auto === savedAuto} onClick={() => void save()}>
          Save
        </button>
        <button type="button" disabled={(model.trim() === '' && !picked) || model.trim() !== saved} onClick={() => void test()}>
          Test
        </button>
        <button
          type="button"
          disabled={!vectors}
          onClick={() =>
            void call('clear').then(() => {
              loadCount();
              setNote('Cached query vectors removed.');
            })
          }
        >
          Clear cached query vectors
        </button>
      </div>
      <span className="hint">{vectors === null ? '' : `${vectors} cached query vectors.`}</span>
      <h4>Search index</h4>
      <span className="hint">{summary}</span>
      <div className="row">
        <button type="button" onClick={() => setIndexOpen(true)}>
          Open the search index
        </button>
      </div>
      {indexOpen && <IndexDialog threadId={null} onClose={() => setIndexOpen(false)} events={events} />}
      {note && <span className="hint">{note}</span>}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

const when = (time: number) => (time ? new Date(time).toLocaleString() : 'never');

function IndexDialog({ onClose, events }: SlotProps['tools.dialog'] & { events: UiRegistry['events'] }) {
  const [status, setStatus] = useState<IndexStatus | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    call('status')
      .then((result) => setStatus(result as IndexStatus))
      .catch((failure) => setError(errorText(failure)));
  }, []);

  useEffect(() => {
    load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = events.on('embeddings:progress', (payload) => {
      setProgress(payload as Progress);
      clearTimeout(timer);
      timer = setTimeout(load, 400);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [events, load]);

  const act = (verb: string, args?: unknown) => {
    setError('');
    void Promise.resolve(call(verb, args))
      .then(load)
      .catch((failure) => setError(errorText(failure)));
  };

  const running = progress?.state === 'running';
  const problems = (status?.problems ?? []).filter((problem) => !filter || problem.source === filter);
  return (
    <Dialog title="Search index" onClose={onClose} wide>
      <div className="form">
        {!status && <span className="hint">Loading...</span>}
        {status && (
          <>
            <span className="hint">
              {status.model ? `Model: ${status.model}.` : 'No embedding model is set, so nothing is indexed. Name one in Settings, under Embeddings.'} Last full pass: {when(status.lastSync)}.{' '}
              {status.vectors} vectors in the index.
            </span>
            {status.paused && <span className="hint">Paused. Press Resume to continue.</span>}
            {running && (
              <span className="hint">
                Indexing: {progress?.done ?? 0} of {progress?.total ?? 0}
                {progress?.source ? ` (${progress.source})` : ''}
              </span>
            )}
            {progress?.state === 'error' && <div className="error">The last pass stopped: {progress.message}</div>}
            <div className="row">
              <button type="button" disabled={!status.model || running} onClick={() => act('syncNow')}>
                Index now
              </button>
              <button type="button" onClick={() => act(status.paused ? 'resume' : 'pause')}>
                {status.paused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" title="Removes vectors made by another model, and vectors of text that is gone" onClick={() => act('removeStale')}>
                Remove stale and orphaned
              </button>
              <button type="button" className="btn-danger" onClick={() => window.confirm('Remove every vector? They are made again by the next pass.') && act('clearIndex')}>
                Clear all
              </button>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Items</th>
                  <th>Chunks</th>
                  <th>Up to date</th>
                  <th>Stale</th>
                  <th>Missing</th>
                  <th>Orphaned</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {status.sources.map((source) => (
                  <tr key={source.id}>
                    <td>{source.label}</td>
                    <td>{source.counts.items}</td>
                    <td>{source.counts.chunks}</td>
                    <td>{source.counts.ok}</td>
                    <td>{source.counts.stale}</td>
                    <td>{source.counts.missing}</td>
                    <td>{source.counts.orphaned}</td>
                    <td>
                      <button type="button" className="btn-plain" onClick={() => act('clearIndex', { source: source.id })}>
                        Re-index
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <label>
              Items that are not up to date
              <select value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="">All sources</option>
                {status.sources.map((source) => (
                  <option key={source.id} value={source.id}>
                    {source.label}
                  </option>
                ))}
              </select>
            </label>
            {problems.length === 0 && <span className="hint">Everything is up to date.</span>}
            {problems.map((problem) => (
              <div key={`${problem.source}:${problem.itemId}`} className="row">
                <span>
                  {problem.title} <span className="hint">({problem.source}, {problem.state})</span>
                </span>
              </div>
            ))}
            {status.hiddenProblems > 0 && <span className="hint">And {status.hiddenProblems} more.</span>}
          </>
        )}
        {error && <div className="error">{error}</div>}
      </div>
    </Dialog>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', () => <Section events={ui.events} />);
  ui.slot('tools.dialog', (props) => <IndexDialog {...props} events={ui.events} />);
}
