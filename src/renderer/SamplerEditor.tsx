import { useState } from 'react';
import { cleanSampler, SAMPLER_FIELDS, type Sampler } from '../shared/sampler';

interface Props {
  value: Sampler;
  onChange: (next: Sampler) => void;
}

// An empty box means the field is not sent. Mount it again (change its key) to load a different value from outside.
export default function SamplerEditor({ value, onChange }: Props) {
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(SAMPLER_FIELDS.map((field) => [field.key, value[field.key] === undefined ? '' : String(value[field.key])])));

  const edit = (key: string, text: string) => {
    const next = { ...texts, [key]: text };
    setTexts(next);
    const numbers: Record<string, number> = {};
    for (const field of SAMPLER_FIELDS) if (next[field.key].trim() !== '') numbers[field.key] = Number(next[field.key]);
    onChange(cleanSampler(numbers));
  };

  return (
    <div className="sampler-grid">
      {SAMPLER_FIELDS.map((field) => {
        const text = texts[field.key];
        const bad = text.trim() !== '' && cleanSampler({ [field.key]: Number(text) })[field.key] === undefined;
        return (
          <label key={field.key} title={field.hint}>
            {field.label}
            <input type="number" min={field.min} max={field.max} step={field.step} value={text} placeholder="server default" onChange={(event) => edit(field.key, event.target.value)} />
            {bad && <span className="error">Use a value from {field.min} to {field.max}{field.integer ? ' (whole number)' : ''}. It is not sent.</span>}
          </label>
        );
      })}
    </div>
  );
}
