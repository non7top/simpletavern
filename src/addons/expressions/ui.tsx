import { useCallback, useEffect, useState } from 'react';
import type { SlotProps, UiRegistry } from '../../shared/addonUi';
import { avatarDataUrl } from '../../renderer/avatarPaste';
import { api, errorText } from '../../renderer/util';
import type { ExpressionSettings, Shown } from './index';
import { cleanName, DEFAULT_EMOTIONS } from './logic';

const call = (verb: string, args?: unknown) => api.addons.call('expressions', verb, args);
type Events = UiRegistry['events'];

function Side({ threadId, refreshKey, events }: SlotProps['chat.side'] & { events: Events }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const load = useCallback(() => void call('current', { threadId }).then((value) => setShown(value as Shown | null), () => setShown(null)), [threadId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the newest reply changes with the chat
  useEffect(() => {
    load();
    return events.on('expressions:changed', load);
  }, [load, events, refreshKey]);

  if (!shown) return null;
  const label = `${shown.name}: ${shown.emotion}`;
  return (
    <aside className="expression-side">
      <img src={shown.image} alt={label} title={label} />
    </aside>
  );
}

function Pictures({ characterId }: { characterId: number }) {
  const [images, setImages] = useState<{ emotion: string; image: string }[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const load = useCallback(async () => setImages((await call('list', { characterId })) as { emotion: string; image: string }[]), [characterId]);

  useEffect(() => {
    void load().catch((problem) => setError(errorText(problem)));
  }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setError('');
    try {
      await work();
      await load();
    } catch (problem) {
      setError(errorText(problem));
    }
  };
  const emotions = [...new Set([...DEFAULT_EMOTIONS, ...images.map((item) => item.emotion), ...added])];

  return (
    <details className="expression-pictures">
      <summary>Expression pictures ({images.length})</summary>
      <span className="hint">Shown beside the chat, chosen from the newest reply. Saved at once. The neutral one is used when no other fits.</span>
      <div className="expression-grid">
        {emotions.map((emotion) => {
          const image = images.find((item) => item.emotion === emotion)?.image;
          return (
            <figure key={emotion}>
              <figcaption>{emotion}</figcaption>
              {image && <img src={image} alt={emotion} />}
              <input
                type="file"
                accept="image/*"
                aria-label={`Picture for ${emotion}`}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  if (file) void run(async () => call('set', { characterId, emotion, image: await avatarDataUrl(file) }));
                }}
              />
              {image && (
                <button type="button" className="btn-plain btn-danger" onClick={() => void run(() => call('remove', { characterId, emotion }))}>
                  Remove
                </button>
              )}
            </figure>
          );
        })}
      </div>
      <div className="row">
        <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Another emotion" aria-label="New emotion name" />
        <button
          type="button"
          disabled={!cleanName(name)}
          onClick={() => {
            setAdded((old) => [...old, cleanName(name)]);
            setName('');
          }}
        >
          Add
        </button>
      </div>
      {error && <div className="error">{error}</div>}
    </details>
  );
}

function CharacterField({ characterId }: SlotProps['character.fields']) {
  return characterId === null ? <span className="hint">Expression pictures can be added once the character is saved.</span> : <Pictures key={characterId} characterId={characterId} />;
}

function Section() {
  const [config, setConfig] = useState<ExpressionSettings | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void call('settings').then((value) => setConfig(value as ExpressionSettings), (problem) => setError(errorText(problem)));
  }, []);
  if (!config) return error ? <div className="error">{error}</div> : null;
  const save = (patch: Partial<ExpressionSettings>) => {
    setConfig({ ...config, ...patch });
    void call('configure', patch).catch((problem) => setError(errorText(problem)));
  };
  return (
    <div className="form">
      <label className="check">
        <input type="checkbox" checked={config.show} onChange={(event) => save({ show: event.target.checked })} />
        <span>Show the expression beside the chat</span>
      </label>
      <label>
        Expression chosen by
        <select value={config.method} onChange={(event) => save({ method: event.target.value as ExpressionSettings['method'] })}>
          <option value="model">A short question to the background model</option>
          <option value="keywords">Words in the reply (no model call)</option>
        </select>
      </label>
      <span className="hint">Pictures are added in the character dialog. These settings save at once.</span>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

export function registerUi(ui: UiRegistry): void {
  ui.slot('settings.section', Section);
  ui.slot('character.fields', CharacterField);
  ui.slot('chat.side', (props) => <Side key={props.threadId} {...props} events={ui.events} />);
}
