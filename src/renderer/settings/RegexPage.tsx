import { useEffect, useState } from 'react';
import { exportScripts, newScript, parseScripts, type RegexScript, SCRIPT_PLACES, SCRIPT_ROLES, type ScriptPlace, type ScriptRole } from '../../shared/regexScripts';
import { api, errorText } from '../util';

interface Props {
  scripts: RegexScript[];
  onScripts: (next: RegexScript[]) => void;
}

const PLACE_LABELS: Record<ScriptPlace, string> = {
  input: 'What you send (stored)',
  output: 'What the model writes (stored)',
  display: 'What is shown (not stored)',
  prompt: 'What is sent to the model (not stored)',
};
const ROLE_LABELS: Record<ScriptRole, string> = { user: 'Your messages', ai: "Characters' messages", narrator: "Narrator's messages" };

function syntaxError(script: RegexScript): string {
  if (!script.pattern) return '';
  try {
    new RegExp(script.pattern, script.flags);
    return '';
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function ScriptCard({ script, index, count, names, onChange, onMove, onRemove }: { script: RegexScript; index: number; count: number; names: Map<number, string>; onChange: (next: RegexScript) => void; onMove: (step: -1 | 1) => void; onRemove: () => void }) {
  const [sample, setSample] = useState('');
  const [result, setResult] = useState('');
  const [pick, setPick] = useState('');
  const bad = syntaxError(script);
  const change = (patch: Partial<RegexScript>) => onChange({ ...script, ...patch });
  const toggle = <T extends string>(list: T[], value: T, on: boolean): T[] => (on ? [...list, value] : list.filter((entry) => entry !== value));

  const test = async () => {
    try {
      const run = await api.regex.test(script, sample);
      setResult(run.ok ? run.text : `Not run: ${run.error}`);
    } catch (error) {
      setResult(`Not run: ${errorText(error)}`);
    }
  };

  return (
    <details className="prompt-part">
      <summary>
        <label className="check inline">
          <input type="checkbox" checked={script.enabled} onClick={(event) => event.stopPropagation()} onChange={(event) => change({ enabled: event.target.checked })} />
          <span>{script.name}</span>
        </label>
        <span className="hint"> {script.places.length === 0 ? 'applies nowhere' : script.places.join(', ')}</span>
        {bad && <span className="error"> invalid pattern</span>}
      </summary>
      <div className="form">
        <label>
          Name
          <input value={script.name} onChange={(event) => change({ name: event.target.value })} />
        </label>
        <div className="row">
          <label>
            Pattern
            <input value={script.pattern} onChange={(event) => change({ pattern: event.target.value })} spellCheck={false} placeholder="for example \*(.+?)\*" />
          </label>
          <label>
            Flags
            <input value={script.flags} onChange={(event) => change({ flags: event.target.value })} spellCheck={false} placeholder="g" title="g all matches, i ignore case, m lines, s dot matches newline, u unicode, y sticky" />
          </label>
        </div>
        {bad && <span className="error">{bad}</span>}
        <label>
          Replacement
          <textarea rows={2} value={script.replacement} onChange={(event) => change({ replacement: event.target.value })} spellCheck={false} placeholder="$1 is the first group, $& the whole match. {{char}} and {{user}} work." />
        </label>
        <span className="hint">Applies to</span>
        {SCRIPT_PLACES.map((place) => (
          <label className="check" key={place}>
            <input type="checkbox" checked={script.places.includes(place)} onChange={(event) => change({ places: SCRIPT_PLACES.filter((entry) => toggle(script.places, place, event.target.checked).includes(entry)) })} />
            <span>{PLACE_LABELS[place]}</span>
          </label>
        ))}
        <span className="hint">Messages from</span>
        {SCRIPT_ROLES.map((role) => (
          <label className="check" key={role}>
            <input type="checkbox" checked={script.roles.includes(role)} onChange={(event) => change({ roles: SCRIPT_ROLES.filter((entry) => toggle(script.roles, role, event.target.checked).includes(entry)) })} />
            <span>{ROLE_LABELS[role]}</span>
          </label>
        ))}
        <div className="row">
          <label>
            Newest messages to skip
            <input type="number" min={0} value={script.minDepth} onChange={(event) => change({ minDepth: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} />
          </label>
          <label>
            Last message to include, counted back (empty: all)
            <input type="number" min={0} value={script.maxDepth < 0 ? '' : script.maxDepth} onChange={(event) => change({ maxDepth: event.target.value === '' ? -1 : Math.max(0, Math.floor(Number(event.target.value) || 0)) })} />
          </label>
        </div>
        <span className="hint">The newest message is 0. Only the shown and prompt places look at this.</span>
        <div className="row">
          <span>{script.characterIds.length === 0 ? 'In every chat.' : `Only in chats with: ${script.characterIds.map((id) => names.get(id) ?? `#${id}`).join(', ')}.`}</span>
          {script.characterIds.length > 0 && (
            <button type="button" className="btn-plain" onClick={() => change({ characterIds: [] })}>
              All chats
            </button>
          )}
        </div>
        <div className="row">
          <select value={pick} onChange={(event) => setPick(event.target.value)}>
            <option value="">Limit to a character's chats...</option>
            {[...names].filter(([id]) => !script.characterIds.includes(id)).map(([id, name]) => (
              <option key={id} value={id}>
                {name} #{id}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!pick}
            onClick={() => {
              change({ characterIds: [...script.characterIds, Number(pick)] });
              setPick('');
            }}
          >
            Add
          </button>
        </div>
        <label>
          Try it on some text
          <textarea rows={2} value={sample} onChange={(event) => setSample(event.target.value)} placeholder="Paste a sample here." />
        </label>
        <div className="row">
          <button type="button" disabled={!script.pattern || bad !== ''} onClick={() => void test()}>
            Test
          </button>
          <button type="button" className="btn-plain" disabled={index === 0} onClick={() => onMove(-1)}>
            Up
          </button>
          <button type="button" className="btn-plain" disabled={index === count - 1} onClick={() => onMove(1)}>
            Down
          </button>
          <button type="button" className="btn-plain push-right" onClick={onRemove}>
            Remove
          </button>
        </div>
        {result !== '' && <pre className="summary">{result}</pre>}
      </div>
    </details>
  );
}

export default function RegexPage({ scripts, onScripts }: Props) {
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    void api.characters.list().then((list) => setNames(new Map(list.filter((entry) => !entry.hidden).map((entry) => [entry.id, entry.name]))));
  }, []);

  const update = (id: string, next: RegexScript) => onScripts(scripts.map((script) => (script.id === id ? next : script)));
  const move = (index: number, step: -1 | 1) => {
    const next = [...scripts];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    onScripts(next);
  };

  return (
    <>
      <span className="hint">
        Find and replace with regular expressions. Scripts run in the order below. A script can rewrite what you send or what the model writes before it is stored, or only change what is shown or what is sent to the model while the stored text stays as it is. A pattern that takes too long
        is stopped and skipped. A reply that a script would empty is kept as written.
      </span>
      {scripts.length === 0 && <span className="hint">No scripts yet.</span>}
      {scripts.map((script, index) => (
        <ScriptCard
          key={script.id}
          script={script}
          index={index}
          count={scripts.length}
          names={names}
          onChange={(next) => update(script.id, next)}
          onMove={(step) => move(index, step)}
          onRemove={() => onScripts(scripts.filter((entry) => entry.id !== script.id))}
        />
      ))}
      <div className="row">
        <button type="button" onClick={() => onScripts([...scripts, newScript(`script-${Date.now().toString(36)}`)])}>
          Add a script
        </button>
      </div>
      <label>
        Export and import (JSON)
        <textarea rows={4} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} placeholder="Export fills this box. To import, paste scripts here: this app's export, or SillyTavern regex script files." />
      </label>
      <div className="row">
        <button
          type="button"
          onClick={() => {
            setText(exportScripts(scripts));
            setMessage('');
          }}
        >
          Export all
        </button>
        <button
          type="button"
          disabled={text.trim() === ''}
          onClick={() => {
            try {
              const added = parseScripts(text, `imp${Date.now().toString(36)}`);
              onScripts([...scripts, ...added]);
              setMessage(`Added ${added.length} script${added.length === 1 ? '' : 's'}. Save to keep them.`);
            } catch (error) {
              setMessage(errorText(error));
            }
          }}
        >
          Import
        </button>
        {message && <span className="hint">{message}</span>}
      </div>
    </>
  );
}
