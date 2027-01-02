import { useState } from 'react';
import { crossHistory, type CustomPart, EMPTY_LAYOUT, HISTORY_ID, KNOWN_PARTS, type PartPlace, type PartRole, partLabel, partPlace, type PromptLayout, shownOrder } from '../../shared/promptLayout';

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

  const system = order.filter((id) => partPlace(id, layout) === 'system');
  const later = order.filter((id) => partPlace(id, layout) === 'chat');

  const move = (id: string, step: -1 | 1) => {
    const at = order.indexOf(id);
    const to = at + step;
    if (at < 0) return;
    // Past the end of its side is the chat history: the part goes over it.
    if (to < 0 || to >= order.length || partPlace(order[to], layout) !== partPlace(id, layout)) return onLayout(crossHistory(layout, id));
    const next = [...order];
    [next[at], next[to]] = [next[to], next[at]];
    change({ order: next });
  };
  const toggle = (id: string, on: boolean) => change({ off: on ? layout.off.filter((entry) => entry !== id) : [...layout.off, id] });
  const setText = (id: string, text: string) => change({ text: { ...layout.text, [id]: text } });
  const setCustom = (id: string, patch: Partial<CustomPart>) => change({ custom: layout.custom.map((part) => (part.id === id ? { ...part, ...patch } : part)) });
  const setRole = (id: string, role: PartRole) => change({ custom: layout.custom.map((part) => (part.id !== id ? part : { ...part, role: role === 'system' ? undefined : role })) });
  const addCustom = () => change({ custom: [...layout.custom, { id: `part${Date.now().toString(36)}`, label: 'My part', text: '', place: 'system', depth: 4 }] });
  const removeCustom = (id: string) => change({ custom: layout.custom.filter((part) => part.id !== id), order: layout.order.filter((entry) => entry !== `custom:${id}`), off: layout.off.filter((entry) => entry !== `custom:${id}`) });

  const row = (id: string, index: number, group: string[], side: 'system' | 'chat') => {
    const part = known.get(id);
    const mine = custom.get(id);
    const off = layout.off.includes(id);
    const label = partLabel(id, layout);
    return (
      <div className="prompt-part" key={id} data-part={id}>
        <div className="row">
          <label className="check">
            <input type="checkbox" checked={!off} onChange={(event) => toggle(id, event.target.checked)} />
            <span>{label}</span>
          </label>
          {mine && <span className="hint">your part</span>}
          <button type="button" className="btn-plain push-right" disabled={side === 'system' && index === 0} onClick={() => move(id, -1)} aria-label={`Move up: ${label}`}>
            Up
          </button>
          <button type="button" className="btn-plain" disabled={side === 'chat' && index === group.length - 1} onClick={() => move(id, 1)} aria-label={`Move down: ${label}`}>
            Down
          </button>
        </div>
        {part?.editable && (
          <details>
            <summary>{layout.text[id]?.trim() ? 'Your wording (set)' : part.own ? 'Write its text' : 'Change the wording'}</summary>
            <label>
              {part.own ? 'Text (empty sends nothing)' : 'Your wording (empty keeps the built-in text)'}
              <textarea
                rows={3}
                value={layout.text[id] ?? ''}
                onChange={(event) => setText(id, event.target.value)}
                placeholder={part.own ? 'Macros such as {{char}} and {{user}} work here.' : '{{original}} stands for the built-in text; {{char}} and {{user}} work too.'}
              />
            </label>
          </details>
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
                Sent as
                <select disabled={mine.place === 'system'} value={mine.place === 'system' ? 'system' : (mine.role ?? 'system')} onChange={(event) => setRole(mine.id, event.target.value as PartRole)}>
                  <option value="system">System</option>
                  <option value="user">User</option>
                  <option value="assistant">Assistant</option>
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
  };

  return (
    <>
      <span className="hint">
        The parts of the prompt, in the order they are sent: the system message, the chat, then the notes near the end of the chat. Turn a part off to leave it out, or move it, also across the chat history. With nothing changed here the prompt is the same as before. A chat can use one of the
        saved presets instead, in its options. When you, the narrator or one of several characters is being written, the chat and the notes go in one message, so depth and role do not apply.
      </span>
      <strong>System message</strong>
      {system.map((id, index) => row(id, index, system, 'system'))}
      <div className="prompt-part" data-part={HISTORY_ID}>
        <div className="row">
          <label className="check">
            <input type="checkbox" checked={!layout.off.includes(HISTORY_ID)} onChange={(event) => toggle(HISTORY_ID, event.target.checked)} />
            <span>Chat history</span>
          </label>
          <button type="button" className="btn-plain push-right" disabled={system.length === 0} onClick={() => onLayout(crossHistory(layout, system[system.length - 1]))} aria-label="Move up: Chat history">
            Up
          </button>
          <button type="button" className="btn-plain" disabled={later.length === 0} onClick={() => onLayout(crossHistory(layout, later[0]))} aria-label="Move down: Chat history">
            Down
          </button>
        </div>
      </div>
      <strong>Among and after the chat messages</strong>
      {later.map((id, index) => row(id, index, later, 'chat'))}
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
