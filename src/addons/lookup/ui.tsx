import { useEffect, useRef, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import Dialog from '../../renderer/Dialog';
import { api, errorText } from '../../renderer/util';
import type { AddonProgress } from '../../shared/types';
import { estimateTokens } from '../../shared/tokens';
import { DEFAULT_INSTRUCTION } from './defaults';

interface Candidate {
  source: string;
  ref: string;
  title: string;
  detail: string;
  summary: string;
  triggers: string[];
  cover: string;
}

interface Outcome {
  results: Candidate[];
  errors: string[];
}

interface Draft {
  include: boolean;
  name: string;
  alwaysActive: boolean;
  keywords: string;
  content: string;
}

interface Budget {
  contextTokens: number;
  outputTokens: number;
  readChars: number;
}

interface Distilled extends Budget {
  entries: { name: string; alwaysActive: boolean; keywords: string[]; content: string }[];
  sentChars: number;
  totalChars: number;
}

const splitKeywords = (value: string) => value.split(',').map((keyword) => keyword.trim()).filter(Boolean);

function LookupDialog({ threadId, onClose }: SlotProps['tools.dialog']) {
  const [query, setQuery] = useState('');
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [source, setSource] = useState('');
  const [budget, setBudget] = useState<Budget | null>(null);
  const [fullChars, setFullChars] = useState(0);
  const [live, setLive] = useState<{ reasoning: string; text: string } | null>(null);
  const progressKey = useRef('');

  useEffect(
    () =>
      api.on.addonProgress((event: AddonProgress) => {
        if (event.addonId === 'lookup' && event.key === progressKey.current) setLive({ reasoning: event.reasoning, text: event.text });
      }),
    [],
  );
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [cover, setCover] = useState('');
  const [useCover, setUseCover] = useState(true);
  const [note, setNote] = useState('');
  const [instruction, setInstruction] = useState(DEFAULT_INSTRUCTION);
  const [busy, setBusy] = useState(false);
  const [loadingSource, setLoadingSource] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState('');

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  };

  const distill = async (candidate: Candidate, sourceText: string) => {
    setWriting(true);
    setLive(null);
    progressKey.current = `distill-${Date.now()}`;
    try {
      const result = (await api.addons.call('lookup', 'distill', { title: candidate.title, text: sourceText, instruction, progressKey: progressKey.current })) as Distilled;
      setDrafts(result.entries.map((entry) => ({ include: true, name: entry.name, alwaysActive: entry.alwaysActive, keywords: entry.keywords.join(', '), content: entry.content })));
      setBudget({ contextTokens: result.contextTokens, outputTokens: result.outputTokens, readChars: result.readChars });
      setNote('');
    } finally {
      setWriting(false);
      progressKey.current = '';
    }
  };

  const pick = (candidate: Candidate) => {
    setPicked(candidate);
    setSource('');
    setBudget(null);
    setFullChars(0);
    setDrafts([]);
    setCover('');
    setUseCover(true);
    setNote('');
    setAdded('');
    if (candidate.cover) {
      void api.addons
        .call('lookup', 'cover', { url: candidate.cover })
        .then((result) => setCover((result as { dataUrl: string }).dataUrl))
        .catch(() => setNote('The cover could not be downloaded.'));
    }
    void run(async () => {
      setLoadingSource(true);
      let fetched: string;
      try {
        const result = (await api.addons.call('lookup', 'source', { source: candidate.source, ref: candidate.ref })) as Budget & { text: string; totalChars: number };
        fetched = result.text;
        setBudget({ contextTokens: result.contextTokens, outputTokens: result.outputTokens, readChars: result.readChars });
        setFullChars(result.totalChars);
      } finally {
        setLoadingSource(false);
      }
      setSource(fetched);
    });
  };

  const change = (index: number, patch: Partial<Draft>) => setDrafts((current) => current.map((draft, position) => (position === index ? { ...draft, ...patch } : draft)));
  const chosen = drafts.filter((draft) => draft.include && draft.content.trim());
  const working = busy || loadingSource || writing;

  return (
    <Dialog title="Lore lookup" onClose={onClose} wide className={picked ? 'dialog-split' : ''}>
      {threadId === null && <p className="hint">Open a chat first: the entries are added to that chat's lorebook.</p>}
      {!picked && (
        <form
          className="row"
          onSubmit={(event) => {
            event.preventDefault();
            setAdded('');
            void run(async () => setOutcome((await api.addons.call('lookup', 'search', { query })) as Outcome));
          }}
        >
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Title or keywords" />
          <button type="submit" disabled={busy || query.trim().length < 2}>
            {busy ? 'Searching...' : 'Search'}
          </button>
        </form>
      )}
      {error && <div className="error">{error}</div>}
      {added && !picked && <p className="hint">{added}</p>}
      {!picked &&
        outcome?.errors.map((message) => (
          <p key={message} className="hint">
            {message}
          </p>
        ))}
      {!picked && outcome && outcome.results.length === 0 && <p className="hint">Nothing found.</p>}
      {!picked &&
        outcome?.results.map((candidate) => (
          <div key={`${candidate.source}:${candidate.ref}`} className="summary">
            <div className="hint">
              {candidate.source}
              {candidate.detail ? `, ${candidate.detail}` : ''}
            </div>
            <strong>{candidate.title}</strong>
            <p>{candidate.summary}</p>
            <button type="button" onClick={() => pick(candidate)}>
              Use this
            </button>
          </div>
        ))}
      {picked && (
        <>
          <div className="row">
            {cover && <img className="lookup-cover" src={cover} alt="" />}
            <div>
              <strong>{picked.title}</strong> <span className="hint">({picked.source})</span>
              {cover && (
                <label className="row">
                  <input type="checkbox" checked={useCover} onChange={(event) => setUseCover(event.target.checked)} />
                  Save the cover with the first entry
                </label>
              )}
              {!cover && !picked.cover && <div className="hint">No cover for this result.</div>}
            </div>
          </div>
          <div className="lookup-split">
            <label>
              Source text: trim or fix it, then write the entries from it
              <textarea value={source} onChange={(event) => setSource(event.target.value)} placeholder={loadingSource ? 'Loading...' : ''} />
            </label>
            <div>
              <div>Lorebook entries: edit, untick what you do not want</div>
              <div className="lookup-entries">
                {writing && (
                  <div>
                    <p className="hint">
                      {live === null
                        ? 'Waiting for the model...'
                        : `Thinking about ${estimateTokens(live.reasoning)} tokens, written ${estimateTokens(live.text)} of at most ${budget?.outputTokens ?? '?'} (thinking counts too).`}
                    </p>
                    {live?.reasoning && (
                      <details open>
                        <summary>Thinking</summary>
                        <pre className="lookup-thinking">{live.reasoning.slice(-2000)}</pre>
                      </details>
                    )}
                  </div>
                )}
                {!writing && drafts.length === 0 && <p className="hint">Nothing written yet. Check the source text and the instruction below, then press "Write entries from the source".</p>}
                {drafts.map((draft, index) => (
                  <div key={index} className="summary">
                    <div className="row">
                      <input type="checkbox" checked={draft.include} onChange={(event) => change(index, { include: event.target.checked })} />
                      <input className="lookup-name" value={draft.name} onChange={(event) => change(index, { name: event.target.value })} />
                    </div>
                    <textarea value={draft.content} rows={4} onChange={(event) => change(index, { content: event.target.value })} />
                    <label className="row">
                      <input type="checkbox" checked={draft.alwaysActive} onChange={(event) => change(index, { alwaysActive: event.target.checked })} />
                      Always active
                    </label>
                    {!draft.alwaysActive && (
                      <label>
                        Trigger words (comma separated)
                        <input value={draft.keywords} onChange={(event) => change(index, { keywords: event.target.value })} />
                      </label>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
          {note && <p className="hint">{note}</p>}
          {budget && (
            <p className="hint">
              Source: about {estimateTokens(source)} tokens ({source.length} characters
              {fullChars > source.length ? `, cut from ${fullChars} by the shown-text limit` : ''}). The model reads the first {estimateTokens(source.slice(0, budget.readChars))} tokens
              {source.length > budget.readChars ? ' and ignores the rest' : ''}, in a context of {budget.contextTokens}, and may write up to {budget.outputTokens} tokens of entries, thinking included.
            </p>
          )}
          <label>
            Instruction for the model: say what to focus on, then write the entries
            <textarea className="lookup-instruction" value={instruction} rows={3} onChange={(event) => setInstruction(event.target.value)} />
          </label>
          <div className="row">
            <button type="button" disabled={working || !source.trim()} onClick={() => void run(() => distill(picked, source))}>
              {writing ? 'Writing...' : drafts.length ? 'Write again from the source' : 'Write entries from the source'}
            </button>
            <button
              type="button"
              disabled={working || threadId === null || chosen.length === 0}
              onClick={() =>
                void run(async () => {
                  await api.addons.call('lookup', 'add', {
                    threadId,
                    cover: useCover ? cover : '',
                    entries: chosen.map((draft) => ({ name: draft.name, alwaysActive: draft.alwaysActive, keywords: splitKeywords(draft.keywords), content: draft.content })),
                  });
                  setAdded(`Added ${chosen.length} ${chosen.length === 1 ? 'entry' : 'entries'} for "${picked.title}" to this chat's lorebook.`);
                  setPicked(null);
                })
              }
            >
              Add {chosen.length} to lorebook
            </button>
            <button type="button" className="btn-plain" disabled={instruction === DEFAULT_INSTRUCTION} onClick={() => setInstruction(DEFAULT_INSTRUCTION)}>
              Reset instruction
            </button>
            <button type="button" className="btn-plain" onClick={() => setPicked(null)}>
              Back to results
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('tools.dialog', LookupDialog);
}
