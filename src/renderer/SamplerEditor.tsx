import { useState } from 'react';
import { cleanSampler, formatBias, parseBanned, parseBias, SAMPLER_FIELDS, type Sampler } from '../shared/sampler';

interface Props {
  value: Sampler;
  onChange: (next: Sampler) => void;
}

// An empty box means the field is not sent. Mount it again (change its key) to load a different value from outside.
export default function SamplerEditor({ value, onChange }: Props) {
  const [texts, setTexts] = useState<Record<string, string>>(() => Object.fromEntries(SAMPLER_FIELDS.map((field) => [field.key, value[field.key] === undefined ? '' : String(value[field.key])])));

  const [biasText, setBiasText] = useState(() => formatBias(value.logitBias));

  const [bannedText, setBannedText] = useState(() => (value.bannedStrings ?? []).join('\n'));
  const [negativeText, setNegativeText] = useState(() => value.negativePrompt ?? '');

  const emit = (fields: Record<string, string>, bias: string, banned: string, negativePrompt: string) => {
    const numbers: Record<string, unknown> = {};
    for (const field of SAMPLER_FIELDS) if (fields[field.key].trim() !== '') numbers[field.key] = Number(fields[field.key]);
    onChange(cleanSampler({ ...numbers, logitBias: parseBias(bias), bannedStrings: parseBanned(banned), negativePrompt }));
  };
  const edit = (key: string, text: string) => {
    const next = { ...texts, [key]: text };
    setTexts(next);
    emit(next, biasText, bannedText, negativeText);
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
      Logit bias (one token id or word=bias per line, bias from -100 to 100)
      <textarea
        rows={3}
        value={biasText}
        placeholder={'15043=-100\n suddenly=-5'}
        onChange={(event) => {
          setBiasText(event.target.value);
          emit(texts, event.target.value, bannedText, negativeText);
        }}
      />
      <span className="hint">Sent as logit_bias, which llama.cpp, LM Studio, KoboldCpp, TabbyAPI and text-generation-webui list. A negative number discourages, a positive one favours. Words work on llama.cpp, which applies the value to each token of the word; other servers need token ids from the model's tokenizer and may refuse a request with a word in it. Lines that do not fit are not sent.</span>
    </label>
    <label>
      Banned strings (one per line)
      <textarea
        rows={3}
        value={bannedText}
        onChange={(event) => {
          setBannedText(event.target.value);
          emit(texts, biasText, event.target.value, negativeText);
        }}
      />
      <span className="hint">Words or phrases the model should not write, spaces included. Sent as banned_strings, which KoboldCpp and TabbyAPI read. llama.cpp, LM Studio and text-generation-webui do not list it.</span>
    </label>
    <label>
      Negative prompt
      <textarea
        rows={3}
        value={negativeText}
        onChange={(event) => {
          setNegativeText(event.target.value);
          emit(texts, biasText, bannedText, event.target.value);
        }}
      />
      <span className="hint">What CFG steers away from, sent as written (macros are not filled in) as negative_prompt. Set a CFG scale other than 1 with it. Read by the same servers as CFG scale.</span>
    </label>
    </>
  );
}
