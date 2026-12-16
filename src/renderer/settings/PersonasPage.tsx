import { type ClipboardEvent, useEffect, useState } from 'react';
import { characterPersonaId, exportPersonas, type LibraryPersona, newPersona, parsePersonas } from '../../shared/personas';
import Avatar from '../Avatar';
import { avatarDataUrl, firstImage } from '../avatarPaste';
import { api, errorText } from '../util';

interface Props {
  personas: LibraryPersona[];
  defaultId: string;
  locks: Record<string, string>;
  onChange: (next: { personas: LibraryPersona[]; defaultPersonaId: string; personaByCharacter: Record<string, string> }) => void;
}

export default function PersonasPage({ personas, defaultId, locks, onChange }: Props) {
  const [names, setNames] = useState<Map<number, string>>(new Map());
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [pick, setPick] = useState<Record<string, string>>({});

  useEffect(() => {
    void api.characters.list().then((list) => setNames(new Map(list.filter((entry) => !entry.hidden).map((entry) => [entry.id, entry.name]))));
  }, []);

  const emit = (patch: Partial<Parameters<Props['onChange']>[0]>) => onChange({ personas, defaultPersonaId: defaultId, personaByCharacter: locks, ...patch });
  const update = (id: string, patch: Partial<LibraryPersona>) => emit({ personas: personas.map((persona) => (persona.id === id ? { ...persona, ...patch } : persona)) });
  const lockedTo = (id: string) => Object.entries(locks).filter(([, persona]) => persona === id).map(([character]) => Number(character));

  const paste = (id: string, event: ClipboardEvent<HTMLDivElement>) => {
    const image = firstImage(event.clipboardData.files);
    if (!image) return;
    event.preventDefault();
    avatarDataUrl(image).then(
      (url) => update(id, { avatarUrl: url }),
      (error) => setMessage(errorText(error)),
    );
  };

  return (
    <>
      <span className="hint">
        Who you are in a chat. A chat uses the persona picked in its options, else the one locked to its character, else the default. The name, description and reminder you set in a chat's own options win over the persona's, and the persona wins over the character's own
        user text. The avatar shows beside your messages.
      </span>
      <label>
        Default persona
        <select value={defaultId} onChange={(event) => emit({ defaultPersonaId: event.target.value })}>
          <option value="">None</option>
          <optgroup label="Personas">
            {personas.map((persona) => (
              <option key={persona.id} value={persona.id}>
                {persona.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Characters (as they are now)">
            {[...names].map(([id, name]) => (
              <option key={id} value={characterPersonaId(id)}>
                {name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {personas.length === 0 && <span className="hint">No personas yet.</span>}
      {personas.map((persona) => (
        <details className="prompt-part" key={persona.id}>
          <summary>
            <Avatar name={persona.name} url={persona.avatarUrl} size={28} scale={persona.avatarSize} shape={persona.avatarShape} />
            <span>{persona.name}</span>
            {defaultId === persona.id && <span className="hint">default</span>}
          </summary>
          <div className="form" onPaste={(event) => paste(persona.id, event)}>
            <label>
              Name
              <input value={persona.name} onChange={(event) => update(persona.id, { name: event.target.value })} />
            </label>
            <label>
              Description and story
              <textarea rows={4} value={persona.description} onChange={(event) => update(persona.id, { description: event.target.value })} placeholder="Who you are, your background and details." />
            </label>
            <label>
              Reminder (sent close to the end of the prompt)
              <textarea rows={2} value={persona.reminder} onChange={(event) => update(persona.id, { reminder: event.target.value })} />
            </label>
            <label>
              Avatar URL (or paste an image with Ctrl+V)
              <input value={persona.avatarUrl} onChange={(event) => update(persona.id, { avatarUrl: event.target.value })} placeholder="https://... or data:image/..." />
            </label>
            <div className="row">
              <label>
                Avatar size
                <input type="number" step="0.25" min="0.25" max="8" value={persona.avatarSize} onChange={(event) => update(persona.id, { avatarSize: Number(event.target.value) || 1 })} />
              </label>
              <label>
                Avatar shape
                <select value={persona.avatarShape} onChange={(event) => update(persona.id, { avatarShape: event.target.value })}>
                  <option value="">Default</option>
                  <option value="circle">Circle</option>
                  <option value="square">Square</option>
                </select>
              </label>
            </div>
            <div className="row">
              <span>{lockedTo(persona.id).length === 0 ? 'Not locked to a character.' : `Locked to: ${lockedTo(persona.id).map((id) => names.get(id) ?? `#${id}`).join(', ')}.`}</span>
            </div>
            <div className="row">
              <select value={pick[persona.id] ?? ''} onChange={(event) => setPick((old) => ({ ...old, [persona.id]: event.target.value }))}>
                <option value="">Lock to a character...</option>
                {[...names].filter(([id]) => locks[String(id)] !== persona.id).map(([id, name]) => (
                  <option key={id} value={id}>
                    {name} #{id}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!pick[persona.id]}
                onClick={() => {
                  emit({ personaByCharacter: { ...locks, [pick[persona.id]]: persona.id } });
                  setPick((old) => ({ ...old, [persona.id]: '' }));
                }}
              >
                Lock
              </button>
              {lockedTo(persona.id).length > 0 && (
                <button type="button" className="btn-plain" onClick={() => emit({ personaByCharacter: Object.fromEntries(Object.entries(locks).filter(([, id]) => id !== persona.id)) })}>
                  Unlock all
                </button>
              )}
              <button
                type="button"
                className="btn-plain push-right"
                onClick={() =>
                  emit({
                    personas: personas.filter((entry) => entry.id !== persona.id),
                    defaultPersonaId: defaultId === persona.id ? '' : defaultId,
                    personaByCharacter: Object.fromEntries(Object.entries(locks).filter(([, id]) => id !== persona.id)),
                  })
                }
              >
                Remove
              </button>
            </div>
            <div className="row">
              <button
                type="button"
                className="btn-plain"
                onClick={() => {
                  setText(exportPersonas([persona]));
                  setMessage('');
                }}
              >
                Export this persona
              </button>
            </div>
          </div>
        </details>
      ))}
      <div className="row">
        <button type="button" onClick={() => emit({ personas: [...personas, newPersona(`persona-${Date.now().toString(36)}`)] })}>
          Add a persona
        </button>
      </div>
      <label>
        Export and import (JSON)
        <textarea rows={4} value={text} onChange={(event) => setText(event.target.value)} spellCheck={false} placeholder="Export fills this box. To import, paste personas here." />
      </label>
      <div className="row">
        <button
          type="button"
          onClick={() => {
            setText(exportPersonas(personas));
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
              const added = parsePersonas(text, `imp${Date.now().toString(36)}`);
              emit({ personas: [...personas, ...added] });
              setMessage(`Added ${added.length} persona${added.length === 1 ? '' : 's'}. Save to keep them.`);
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
