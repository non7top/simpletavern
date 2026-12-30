import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import Dialog from '../../renderer/Dialog';
import { api, errorText } from '../../renderer/util';
import type { SearchRecord } from './index';
import type { Provider, SearchConfig } from './logic';

const call = (verb: string, args?: unknown) => api.addons.call('websearch', verb, args);

type Events = UiRegistry['events'];

function useSearches(threadId: number, events: Events): [SearchRecord[], string] {
  const [searches, setSearches] = useState<SearchRecord[]>([]);
  const [failure, setFailure] = useState('');

  const load = useCallback(() => void call('list', { threadId }).then((list) => setSearches(list as SearchRecord[]), (error) => setFailure(errorText(error))), [threadId]);

  useEffect(() => {
    setFailure('');
    load();
    const offChanged = events.on('websearch:changed', load);
    const offFailed = events.on('websearch:failed', (payload) => {
      const event = payload as { threadId: number; message: string };
      if (event.threadId === threadId) setFailure(event.message);
    });
    return () => {
      offChanged();
      offFailed();
    };
  }, [threadId, load, events]);

  return [searches, failure];
}

function Results({ search }: { search: SearchRecord }) {
  return (
    <div className="summary">
      <p>
        <strong>{search.query}</strong> <span className="hint">{search.error ? 'failed' : search.waiting ? 'goes with the next reply' : 'sent'}</span>
      </p>
      {search.error && <p className="error">{search.error}</p>}
      {search.results.map((result) => (
        <p key={result.url}>
          <a href={result.url} target="_blank" rel="noreferrer">
            {result.title}
          </a>
          : {result.snippet}
        </p>
      ))}
      {search.waiting && (
        <button type="button" className="btn-plain" onClick={() => void call('remove', { id: search.id })}>
          Do not send
        </button>
      )}
    </div>
  );
}

function SearchButton({ threadId, events }: SlotProps['composer.actions'] & { events: Events }) {
  const [searches, failure] = useSearches(threadId, events);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const waiting = searches.find((search) => search.waiting);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      await call('search', { threadId, query });
      setQuery('');
    } catch (problem) {
      setError(errorText(problem));
    }
    setBusy(false);
  };

  return (
    <>
      <button type="button" className={failure ? 'btn-plain btn-danger' : 'btn-plain'} title={failure || 'Search the web for the next reply'} onClick={() => setOpen(true)}>
        {failure ? 'Search failed' : waiting ? `Web (${waiting.results.length})` : 'Web'}
      </button>
      {open && (
        <Dialog title="Web search" onClose={() => setOpen(false)} wide>
          <div className="form">
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault();
                void run();
              }}
            >
              <input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} placeholder="What to search for" aria-label="Query" />
              <button type="submit" disabled={busy || !query.trim()}>
                {busy ? 'Searching...' : 'Search'}
              </button>
            </form>
            {(error || failure) && <span className="error">{error || failure}</span>}
            {waiting ? <Results search={waiting} /> : <span className="hint">The top results go with the next reply.</span>}
          </div>
        </Dialog>
      )}
    </>
  );
}

function Panel({ threadId, events }: SlotProps['thread.panel'] & { events: Events }) {
  const [searches] = useSearches(threadId, events);
  return (
    <div className="panel-block">
      <h3>Web search</h3>
      {searches.length === 0 && <p className="hint">No searches in this chat.</p>}
      {searches.map((search) => (
        <Results key={search.id} search={search} />
      ))}
    </div>
  );
}

function Section() {
  const [config, setConfig] = useState<SearchConfig | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void call('config').then((value) => setConfig(value as SearchConfig), (problem) => setError(errorText(problem)));
  }, []);

  if (!config) return error ? <div className="error">{error}</div> : null;
  const save = (patch: Partial<SearchConfig>) => {
    const next = { ...config, ...patch };
    setConfig(next);
    void call('configure', next).catch((problem) => setError(errorText(problem)));
  };

  return (
    <div className="form">
      <label>
        Search service
        <select value={config.provider} onChange={(event) => save({ provider: event.target.value as Provider })}>
          <option value="none">None (nothing is sent)</option>
          <option value="searxng">My own SearXNG server</option>
          <option value="brave">Brave Search, with my key</option>
        </select>
      </label>
      {config.provider === 'searxng' && (
        <label>
          Server address (its json format must be enabled)
          <input value={config.url} onChange={(event) => save({ url: event.target.value })} placeholder="http://localhost:8080" />
        </label>
      )}
      {config.provider === 'brave' && (
        <label>
          Brave Search API key
          <input type="password" value={config.apiKey} onChange={(event) => save({ apiKey: event.target.value })} />
        </label>
      )}
      <label>
        Trigger phrases, one per line (optional)
        <textarea rows={3} value={config.triggers} onChange={(event) => save({ triggers: event.target.value })} placeholder={'search for\nlook up'} />
      </label>
      <span className="hint">
        A message of yours with one of these phrases sends the words after it to the service before the reply. /search and the Web button send what you type. These settings save at once.
      </span>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
  ui.slot('composer.actions', (props) => <SearchButton {...props} events={ui.events} />);
  ui.slot('thread.panel', (props) => <Panel {...props} events={ui.events} />);
}
