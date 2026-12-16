import { useState } from 'react';
import { cleanSampler, formatBias, parseBias, SAMPLER_FIELDS, type Sampler } from '../shared/sampler';

interface Props {
  value: Sampler;
  onChange: (next: Sampler) => void;
}

// An empty box means the field is not sent. Mount it again (change its key) to load a different value from outside.
export default function SamplerEditor({ value, onChange }: Props) {
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(SAMPLER_FIELDS.map((field) => [field.key, value[field.key] === undefined ? '' : String(value[field.key])])));

  const [biasText, setBiasText] = useState(() => formatBias(value.logitBias));

  const emit = (fields: Record<string, string>, bias: string) => {
    const numbers: Record<string, unknown> = {};
    for (const field of SAMPLER_FIELDS) if (fields[field.key].trim() !== '') numbers[field.key] = Number(fields[field.key]);
    onChange(cleanSampler({ ...numbers, logitBias: parseBias(bias) }));
  };
  const edit = (key: string, text: string) => {
    const next = { ...texts, [key]: text };
    setTexts(next);
    emit(next, biasText);
  };

  return (
    <>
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
    <label>
      Token bias (one token id=bias per line, bias from -100 to 100)
      <textarea
        rows={3}
        value={biasText}
        placeholder="15043=-100"
        onChange={(event) => {
          setBiasText(event.target.value);
          emit(texts, event.target.value);
        }}
      />
      <span className="hint">Sent as logit_bias, which llama.cpp servers and LM Studio list. -100 bans a token, a positive number favours it. Only token ids work: get them from your model's tokenizer, for example the /tokenize call of a llama.cpp server. Lines that do not fit are not sent.</span>
    </label>
    </>
  );
}
