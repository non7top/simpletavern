import { useState } from 'react';
import { cleanSampler, type Sampler } from '../../shared/sampler';
import SamplerEditor from '../SamplerEditor';

interface Props {
  sampler: Sampler;
  onSampler: (next: Sampler) => void;
  presets: Record<string, Sampler>;
  onPresets: (next: Record<string, Sampler>) => void;
}

export default function SamplingPage({ sampler, onSampler, presets, onPresets }: Props) {
  const [revision, setRevision] = useState(0);
  const [presetName, setPresetName] = useState('');
  const name = presetName.trim();
  return (
    <>
      <span className="hint">Sent with every reply. An empty box is not sent, so the server keeps its own value. A character can override single fields in its editor. Temperature and max tokens are set per character.</span>
      <SamplerEditor key={revision} value={sampler} onChange={onSampler} />
      <div className="row row-end">
        <label>
          Preset
          <select
            value=""
            onChange={(event) => {
              const chosen = presets[event.target.value];
              if (!chosen) return;
              onSampler(cleanSampler(chosen));
              setRevision((current) => current + 1);
              setPresetName(event.target.value);
            }}
          >
            <option value="">Load a preset...</option>
            {Object.keys(presets).map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label>
          Preset name
          <input value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder="for example Creative" />
        </label>
        <button type="button" disabled={!name} onClick={() => onPresets({ ...presets, [name]: sampler })}>
          Save as preset
        </button>
        <button type="button" disabled={!presets[name]} onClick={() => onPresets(Object.fromEntries(Object.entries(presets).filter(([key]) => key !== name)))}>
          Delete preset
        </button>
      </div>
    </>
  );
}
