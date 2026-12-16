import { useState } from 'react';
import { type CustomPart, EMPTY_LAYOUT, KNOWN_PARTS, type PartPlace, type PromptLayout, shownOrder } from '../../shared/promptLayout';

interface Props {
  layout: PromptLayout;
  onLayout: (next: PromptLayout) => void;
  presets: Record<string, PromptLayout>;
  onPresets: (next: Record<string, PromptLayout>) => void;
}

const PLACES: { value: PartPlace; label: string }[] = [
  { value: 'system', label: 'In the system message' },
  { value: 'beforeLast', label: 'Just before your newest message' },
  { value: 'atDepth', label: 'A number of messages from the end' },
];

export default function PromptPage({ layout, onLayout, presets, onPresets }: Props) {
  const [presetName, setPresetName] = useState('');
  const name = presetName.trim();
  const order = shownOrder(layout);
  const known = new Map(KNOWN_PARTS.map((part) => [part.id, part]));
  const custom = new Map(layout.custom.map((part) => [`custom:${part.id}`, part]));
  const change = (patch: Partial<PromptLayout>) => onLayout({ ...layout, ...patch });

  const move = (id: string, step: -1 | 1) => {
    const at = order.indexOf(id);
    const to = at + step;
    if (at < 0 || to < 0 || to >= order.length) return;
    const next = [...order];
    [next[at], next[to]] = [next[to], next[at]];
    change({ order: next });
  };
  const toggle = (id: string, on: boolean) => change({ off: on ? layout.off.filter((entry) => entry !== id) : [...layout.off, id] });
  const setText = (id: string, text: string) => change({ text: { ...layout.text, [id]: text } });
  const setCustom = (id: string, patch: Partial<CustomPart>) => change({ custom: layout.custom.map((part) => (part.id === id ? { ...part, ...patch } : part)) });
  const addCustom = () => change({ custom: [...layout.custom, { id: `part${Date.now().toString(36)}`, label: 'My part', text: '', place: 'system', depth: 4 }] });
  const removeCustom = (id: string) => change({ custom: layout.custom.filter((part) => part.id !== id), order: layout.order.filter((entry) => entry !== `custom:${id}`), off: layout.off.filter((entry) => entry !== `custom:${id}`) });

  return (
    <>
      <span className="hint">
        The parts of the prompt, in the order they are sent. Parts in the system message are joined in this order; the ones near the end of the chat follow it too. Turn a part off to leave it out, or move it. With nothing changed here the prompt is the same as
        before. A chat can use one of the saved presets instead, in its options.
      </span>
      {order.map((id, index) => {
        const part = known.get(id);
        const mine = custom.get(id);
        const off = layout.off.includes(id);
        return (
          <div className="prompt-part" key={id}>
            <div className="row">
              <label className="check">
                <input type="checkbox" checked={!off} onChange={(event) => toggle(id, event.target.checked)} />
                <span>{part?.label ?? mine?.label ?? id}</span>
              </label>
              <span className="hint">{part ? (part.place === 'system' ? 'system message' : 'near the end of the chat') : 'your part'}</span>
              <button type="button" className="btn-plain push-right" disabled={index === 0} onClick={() => move(id, -1)} aria-label="Move up">
                Up
              </button>
              <button type="button" className="btn-plain" disabled={index === order.length - 1} onClick={() => move(id, 1)} aria-label="Move down">
                Down
              </button>
            </div>
            {part?.editable && (
              <label>
                Your wording (empty keeps the built-in text)
                <textarea rows={3} value={layout.text[id] ?? ''} onChange={(event) => setText(id, event.target.value)} placeholder="Use {{char}} and {{user}} for the names." />
              </label>
            )}
            {mine && (
              <>
                <div className="row">
                  <label>
                    Name
                    <input value={mine.label} onChange={(event) => setCustom(mine.id, { label: event.target.value })} />
                  </label>
                  <label>
                    Where
                    <select value={mine.place} onChange={(event) => setCustom(mine.id, { place: event.target.value as PartPlace })}>
                      {PLACES.map((place) => (
                        <option key={place.value} value={place.value}>
                          {place.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Messages from the end
                    <input type="number" min={0} max={200} disabled={mine.place !== 'atDepth'} value={mine.depth} onChange={(event) => setCustom(mine.id, { depth: Number(event.target.value) })} />
                  </label>
                  <button type="button" className="btn-plain" onClick={() => removeCustom(mine.id)}>
                    Remove
                  </button>
                </div>
                <label>
                  Text
                  <textarea rows={3} value={mine.text} onChange={(event) => setCustom(mine.id, { text: event.target.value })} placeholder="Sent with every request. Macros such as {{char}} and {{getvar::name}} work here." />
                </label>
              </>
            )}
          </div>
        );
      })}
      <div className="row">
        <button type="button" onClick={addCustom}>
          Add a part
        </button>
        <button type="button" onClick={() => onLayout(EMPTY_LAYOUT)}>
          Back to the default prompt
        </button>
      </div>
      <div className="row row-end">
        <label>
          Preset
          <select
            value=""
            onChange={(event) => {
              const chosen = presets[event.target.value];
              if (!chosen) return;
              onLayout(chosen);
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
          <input value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder="for example Roleplay" />
        </label>
        <button type="button" disabled={!name} onClick={() => onPresets({ ...presets, [name]: layout })}>
          Save as preset
        </button>
        <button type="button" disabled={!presets[name]} onClick={() => onPresets(Object.fromEntries(Object.entries(presets).filter(([key]) => key !== name)))}>
          Delete preset
        </button>
      </div>
    </>
  );
}
