import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { api, errorText } from '../../renderer/util';
import type { Objective, TaskChange } from './index';

const call = (verb: string, args?: unknown) => api.addons.call('objective', verb, args);

function Panel({ threadId, refreshKey, events }: SlotProps['thread.panel'] & { events: UiRegistry['events'] }) {
  const [state, setState] = useState<Objective | null>(null);
  const [goal, setGoal] = useState('');
  const [added, setAdded] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => void call('get', { threadId }).then((value) => setState(value as Objective), (problem) => setError(errorText(problem))), [threadId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a task reopens when its reply goes, so reload with the chat
  useEffect(() => {
    load();
    return events.on('objective:changed', load);
  }, [load, events, refreshKey]);

  useEffect(() => {
    setGoal(state?.goal ?? '');
  }, [state?.goal]);

  if (!state) return error ? <div className="panel-block error">{error}</div> : null;
  const run = async (work: () => Promise<unknown>) => {
    setError('');
    try {
      await work();
    } catch (problem) {
      setError(errorText(problem));
    }
  };
  const saveGoal = () => (goal.trim() === state.goal ? Promise.resolve() : call('save', { threadId, goal }));
  const change = (next: TaskChange) => void run(() => call('task', { threadId, change: next }));
  const plan = () => {
    if (state.tasks.length && !window.confirm('Replace the tasks with new ones?')) return;
    setBusy(true);
    void run(async () => {
      await saveGoal();
      await call('plan', { threadId });
    }).finally(() => setBusy(false));
  };
  const next = state.tasks.find((task) => !task.done);

  return (
    <div className="panel-block">
      <h3>Objective</h3>
      <label className="check">
        <input type="checkbox" checked={state.enabled} onChange={(event) => void run(() => call('save', { threadId, enabled: event.target.checked }))} />
        <span>On in this chat</span>
      </label>
      <textarea rows={3} value={goal} aria-label="Goal" placeholder="What should this chat work towards?" onChange={(event) => setGoal(event.target.value)} onBlur={() => void run(saveGoal)} />
      <button type="button" disabled={busy || !goal.trim()} onClick={plan}>
        {busy ? 'Splitting...' : 'Split into tasks'}
      </button>
      {error && <p className="error">{error}</p>}
      {state.tasks.map((task, index) => (
        <div key={`${task.id}:${task.text}`} className="objective-task">
          <input type="checkbox" checked={task.done} aria-label="Done" onChange={(event) => change({ action: 'tick', id: task.id, done: event.target.checked })} />
          <textarea
            rows={2}
            className={task === next && state.enabled ? 'current' : ''}
            defaultValue={task.text}
            aria-label={`Task ${index + 1}`}
            onBlur={(event) => event.target.value.trim() !== task.text && change({ action: 'edit', id: task.id, text: event.target.value })}
          />
          <span className="objective-tools">
            <button type="button" className="btn-plain" title="Move up" disabled={index === 0} onClick={() => change({ action: 'move', id: task.id, by: -1 })}>
              Up
            </button>
            <button type="button" className="btn-plain" title="Move down" disabled={index === state.tasks.length - 1} onClick={() => change({ action: 'move', id: task.id, by: 1 })}>
              Down
            </button>
            <button type="button" className="btn-plain btn-danger" onClick={() => change({ action: 'remove', id: task.id })}>
              Remove
            </button>
          </span>
        </div>
      ))}
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          change({ action: 'add', text: added });
          setAdded('');
        }}
      >
        <input value={added} onChange={(event) => setAdded(event.target.value)} placeholder="Another task" aria-label="New task" />
        <button type="submit" disabled={!added.trim()}>
          Add
        </button>
      </form>
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('thread.panel', (props) => <Panel key={props.threadId} {...props} events={ui.events} />);
}
