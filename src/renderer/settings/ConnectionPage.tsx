import { useState } from 'react';
import { BACKENDS, cleanBackend } from '../../shared/backends';
import { profileOf } from '../../shared/profiles';
import type { ConnectionTest, ModelInfo, Settings } from '../../shared/types';
import { formatSize } from '../format';
import InstructEditor from '../InstructEditor';

interface Props {
  draft: Settings;
  setDraft: (update: (current: Settings) => Settings) => void;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  models: ModelInfo[];
  test: ConnectionTest | null;
  onClearModels: () => void;
  onSaveAndTest: () => void;
}

export default function ConnectionPage({ draft, setDraft, set, models, test, onClearModels, onSaveAndTest }: Props) {
  const [profileName, setProfileName] = useState('');
  const name = profileName.trim();
  const backend = cleanBackend(draft.backend);
  const info = BACKENDS[backend];
  return (
    <>
      <div className="row row-end">
        <label>
          Profile
          <select
            value=""
            onChange={(event) => {
              const profile = draft.profiles[event.target.value];
              if (!profile) return;
              setDraft((current) => ({ ...current, ...profile }));
              setProfileName(event.target.value);
              onClearModels();
            }}
          >
            <option value="">Load a profile...</option>
            {Object.keys(draft.profiles).map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label>
          Profile name
          <input value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="for example Local or Cloud" />
        </label>
        <button type="button" disabled={!name} onClick={() => setDraft((current) => ({ ...current, profiles: { ...current.profiles, [name]: profileOf(current) } }))}>
          Save as profile
        </button>
        <button type="button" disabled={!draft.profiles[name]} onClick={() => setDraft((current) => ({ ...current, profiles: Object.fromEntries(Object.entries(current.profiles).filter(([key]) => key !== name)) }))}>
          Delete profile
        </button>
      </div>
      <span className="hint">A profile keeps the connection type, address, key, models, context size and request type below, so one click in the chat header switches them. Save the settings to keep a new profile.</span>
      <label>
        Connection type
        <select
          value={backend}
          onChange={(event) => {
            set('backend', cleanBackend(event.target.value));
            onClearModels();
          }}
        >
          {Object.entries(BACKENDS).map(([key, entry]) => (
            <option key={key} value={key}>
              {entry.label}
            </option>
          ))}
        </select>
        {info.hint && <span className="hint">{info.hint}</span>}
      </label>
      <label>
        Base URL (usually {info.url})
        <input value={draft.baseUrl} onChange={(event) => set('baseUrl', event.target.value)} placeholder={info.url} />
      </label>
      <label>
        API key (optional)
        <input type="password" value={draft.apiKey} onChange={(event) => set('apiKey', event.target.value)} />
      </label>
      <datalist id="model-list">
        {models
          .filter((model) => model.type !== 'embedding')
          .map((model) => (
            <option key={model.key} value={model.key} label={[model.loaded ? 'loaded' : '', model.details, formatSize(model.sizeBytes)].filter(Boolean).join(', ')} />
          ))}
      </datalist>
      <label>
        Model (empty uses the loaded one)
        <input list="model-list" value={draft.model} onChange={(event) => set('model', event.target.value)} />
      </label>
      <label>
        Background model for summaries (empty uses the chat model)
        <input list="model-list" value={draft.backgroundModel} onChange={(event) => set('backgroundModel', event.target.value)} />
      </label>
      <label>
        Context size in tokens (0 asks the server)
        <input type="number" min="0" step="1024" value={draft.contextTokens} onChange={(event) => set('contextTokens', Number(event.target.value))} />
      </label>
      {backend === 'openai' && (
        <label>
          Request type
          <select value={draft.mode} onChange={(event) => set('mode', event.target.value === 'text' ? 'text' : 'chat')}>
            <option value="chat">Chat (the server applies the model's chat template)</option>
            <option value="text">Text completion (this app writes the prompt with the template below)</option>
          </select>
        </label>
      )}
      {(info.template || (backend === 'openai' && draft.mode === 'text')) && <InstructEditor value={draft.instruct} onChange={(next) => set('instruct', next)} />}
      <label>
        Model thinking
        <select value={draft.thinking} onChange={(event) => set('thinking', event.target.value as Settings['thinking'])}>
          <option value="default">Model default (reasoning models may think first)</option>
          <option value="off">Off (asks the server for no thinking, also for summaries)</option>
        </select>
        <span className="hint">Off asks for no thinking, or as little as the service allows. A server that ignores it keeps the model thinking.</span>
      </label>
      <div className="row">
        <button type="button" onClick={onSaveAndTest}>
          Save and test connection
        </button>
        {test && <span className={test.ok ? 'ok' : 'error'}>{test.message}</span>}
      </div>
    </>
  );
}
