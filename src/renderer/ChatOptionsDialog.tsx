import { useEffect, useState } from 'react';
import { addCharacterShortcut, mentionedCharacterId, removeCharacterShortcut } from '../shared/chatCharacters';
import { type AuthorsNote, NOTE_DEPTH_MAX, NOTE_EVERY_MAX, readAuthorsNote } from '../shared/authorsNote';
import { readChatPersona } from '../shared/chatPersona';
import { cleanGroup, type GroupConfig, MAX_TURNS, memberIds, readGroup, talkOf } from '../shared/group';
import { characterPersonaId, type LibraryPersona, NO_PERSONA } from '../shared/personas';
import { formatVariables, parseVariables, readVariables } from '../shared/macros';
import type { Character, ChatPersona, Thread } from '../shared/types';
import Dialog from './Dialog';
import { api, errorText } from './util';

interface Props {
  thread: Thread;
  character: Character | null;
  characters: Map<number, Character>;
  onClose: () => void;
  onNotice: (text: string) => void;
}

export default function ChatOptionsDialog({ thread, character, characters, onClose, onNotice }: Props) {
  const [fields, setFields] = useState<ChatPersona>(() => readChatPersona(thread));
  const [variables, setVariables] = useState(() => formatVariables(readVariables(thread)));
  const [note, setNote] = useState<AuthorsNote>(() => readAuthorsNote(thread));
  const [presetNames, setPresetNames] = useState<string[]>([]);
  const [preset, setPreset] = useState(() => (typeof thread.promptPreset === 'string' ? thread.promptPreset : ''));

  const [personas, setPersonas] = useState<LibraryPersona[]>([]);
  const [personaId, setPersonaId] = useState(() => (typeof thread.personaId === 'string' ? thread.personaId : ''));

  useEffect(() => {
    void api.settings.get().then((settings) => {
      setPresetNames(Object.keys(settings.promptPresets ?? {}));
      setPersonas(settings.personas ?? []);
    });
  }, []);
  const [group, setGroup] = useState<GroupConfig>(() => readGroup(thread));
  const [pick, setPick] = useState('');
  const [tools, setTools] = useState(() => thread.tools === true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: Exclude<keyof ChatPersona, 'withoutUser' | 'withoutCharacter'>, value: string) => setFields((old) => ({ ...old, [key]: value }));

  const joined = (thread.shortcutButtons ?? []).flatMap((shortcut) => {
    const id = mentionedCharacterId(shortcut);
    return id === null ? [] : [id];
  });
  const listed = [...characters.values()].filter((entry) => entry.hidden !== true);
  const addable = listed.filter((entry) => entry.id !== thread.characterId && !joined.includes(entry.id));

  const changeShortcuts = async (next: Thread['shortcutButtons']) => {
    setError('');
    try {
      await api.threads.setShortcuts(thread.id, next);
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      await api.threads.setPersonaId(thread.id, personaId);
      await api.threads.setPersona(thread.id, fields);
      await api.threads.setVariables(thread.id, parseVariables(variables));
      await api.threads.setAuthorsNote(thread.id, note);
      await api.threads.setPromptPreset(thread.id, preset);
      await api.threads.setGroup(thread.id, group);
      await api.threads.setTools(thread.id, tools);
      onNotice('Chat options saved.');
      onClose();
    } catch (failure) {
      setError(errorText(failure));
      setBusy(false);
    }
  };

  return (
    <Dialog title="Chat options" onClose={onClose} wide>
      <div className="form">
        <p className="hint">These apply to this chat only. Leave a field empty to use the character's own text.</p>
        <label className="check">
          <input type="checkbox" checked={fields.withoutUser} onChange={(event) => setFields((old) => ({ ...old, withoutUser: event.target.checked }))} />
          <span>
            No user in this chat
            <span className="hint block">For scenes between characters. The prompt never names or mentions you, and the characters are told nobody else takes part. Use the character buttons or /ai @Name instructions to steer the scene.</span>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={fields.withoutCharacter} onChange={(event) => setFields((old) => ({ ...old, withoutCharacter: event.target.checked }))} />
          <span>
            No character in this chat
            <span className="hint block">The narrator answers your messages and the characters stay quiet. The character buttons and /ai instructions still make a character write.</span>
          </span>
        </label>
        <label className="check">
          <input type="checkbox" checked={tools} onChange={(event) => setTools(event.target.checked)} />
          <span>
            Let the model use tools
            <span className="hint block">Such as rolling dice, chat variables and lore search, in replies of characters and the narrator. Needs the chat mode and a model and server that support tool calls. You are asked before a tool changes anything.</span>
          </span>
        </label>
        <label>
          Persona from the library
          <select value={personaId} onChange={(event) => setPersonaId(event.target.value)}>
            <option value="">Automatic: the character's, else the default</option>
            <option value={NO_PERSONA}>None</option>
            <optgroup label="Personas">
              {personas.map((persona) => (
                <option key={persona.id} value={persona.id}>
                  {persona.name}
                </option>
              ))}
            </optgroup>
            <optgroup label="Characters (as they are now)">
              {listed.map((other) => (
                <option key={other.id} value={characterPersonaId(other.id)}>
                  {other.name}
                </option>
              ))}
            </optgroup>
          </select>
          <span className="hint">Manage personas in Settings. The name, description and reminder below win over the persona's.</span>
        </label>
        <label>
          Your name
          <input disabled={fields.withoutUser} value={fields.userName} onChange={(event) => set('userName', event.target.value)} placeholder={character?.userCharacter?.name ?? ''} />
        </label>
        <label>
          Your description and story
          <textarea
            rows={5}
            value={fields.userDescription}
            onChange={(event) => set('userDescription', event.target.value)}
            placeholder={character?.userCharacter?.roleInstruction ?? 'Who you are in this chat, your background and details.'}
          />
        </label>
        <label>
          Reminder about you (sent close to the end of the prompt)
          <textarea rows={3} value={fields.userReminder} onChange={(event) => set('userReminder', event.target.value)} placeholder={character?.userCharacter?.reminderMessage ?? ''} />
        </label>
        <label>
          Reminder for {character?.name ?? 'the character'} in this chat
          <textarea rows={3} value={fields.characterReminder} onChange={(event) => set('characterReminder', event.target.value)} placeholder={character?.reminderMessage ?? ''} />
        </label>

        <label>
          Author's note
          <textarea rows={3} value={note.text} onChange={(event) => setNote((old) => ({ ...old, text: event.target.value }))} placeholder="A note to the model for this chat, such as the tone or what should happen next." />
          <span className="hint">Sent with the chat at the place below. Macros such as {'{{char}}'} and {'{{getvar::name}}'} are expanded in it.</span>
        </label>
        <div className="row">
          <label>
            Where
            <select value={note.place} onChange={(event) => setNote((old) => ({ ...old, place: event.target.value === 'system' ? 'system' : 'depth' }))}>
              <option value="depth">Among the messages</option>
              <option value="system">In the system message</option>
            </select>
          </label>
          <label>
            Messages from the end
            <input type="number" min={0} max={NOTE_DEPTH_MAX} disabled={note.place === 'system'} value={note.depth} onChange={(event) => setNote((old) => ({ ...old, depth: Number(event.target.value) }))} />
          </label>
          <label>
            With every Nth message of yours
            <input type="number" min={1} max={NOTE_EVERY_MAX} value={note.every} onChange={(event) => setNote((old) => ({ ...old, every: Number(event.target.value) }))} />
          </label>
        </div>

        <label>
          Prompt preset for this chat
          <select value={preset} onChange={(event) => setPreset(event.target.value)}>
            <option value="">The prompt set in Settings</option>
            {presetNames.map((entry) => (
              <option key={entry} value={entry}>
                {entry}
              </option>
            ))}
          </select>
          <span className="hint">Presets are made in Settings, under Prompt.</span>
        </label>

        <label>
          Chat variables (one name=value per line)
          <textarea rows={3} value={variables} onChange={(event) => setVariables(event.target.value)} placeholder={'mood=calm'} />
          <span className="hint">
            Read them in any prompt text with {'{{getvar::name}}'}. Other macros: {'{{time}}'}, {'{{date}}'}, {'{{random:a,b,c}}'}, {'{{roll:2d6+1}}'}, {'{{lastMessage}}'}, {'{{input}}'} (your newest message),
            {' {{setvar::name::value}}'}, {'{{incvar::name}}'}, {'{{decvar::name}}'}. A variable set inside a prompt lasts only for that prompt. Macros in chat messages are not expanded, except {'{{char}}'} and {'{{user}}'}.
          </span>
        </label>

        <h3>More characters in this chat</h3>
        <span className="hint">Each one gets a button under the message box. Press it, add an instruction if you want, and send to have that character write the next message.</span>
        {joined.length === 0 && <span className="hint">None yet.</span>}
        {joined.map((id) => (
          <div className="row" key={id}>
            <span>{characters.get(id)?.name ?? `Character #${id}`}</span>
            <button type="button" className="btn-plain push-right" onClick={() => void changeShortcuts(removeCharacterShortcut(thread.shortcutButtons ?? [], id))}>
              Remove
            </button>
          </div>
        ))}
        {joined.length > 0 && (
          <>
            <h3>Who speaks next</h3>
            <label>
              Turn order
              <select value={group.order} onChange={(event) => setGroup((old) => ({ ...old, order: cleanGroup({ order: event.target.value }).order }))}>
                <option value="manual">Manual: only the chat's character answers, the others when you press their button</option>
                <option value="natural">Natural: whoever is named in the last message, else by chance to speak</option>
                <option value="list">List: one after the other, in the order below</option>
              </select>
            </label>
            <span className="hint">The order picks the character who answers your message, and who writes the extra turns below. Muting only affects this choice: a muted character still writes when you press its button.</span>
            {memberIds(thread).map((id) => (
              <div className="row" key={id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={!group.muted.includes(id)}
                    onChange={(event) => setGroup((old) => ({ ...old, muted: event.target.checked ? old.muted.filter((other) => other !== id) : [...old.muted, id] }))}
                  />
                  <span>{characters.get(id)?.name ?? `Character #${id}`}</span>
                </label>
                <label className="push-right">
                  Chance to speak (%)
                  <input
                    type="number"
                    min={0}
                    max={100}
                    disabled={group.order !== 'natural'}
                    value={talkOf(group, id)}
                    onChange={(event) => setGroup((old) => ({ ...old, talk: { ...old.talk, [String(id)]: Number(event.target.value) } }))}
                  />
                </label>
              </div>
            ))}
            <label>
              Auto turns
              <input type="number" min={0} max={MAX_TURNS} value={group.turns} onChange={(event) => setGroup((old) => ({ ...old, turns: Number(event.target.value) }))} />
              <span className="hint">After your message and the first reply, this many more messages are written by the characters. The Auto button next to Send starts the same run without a message from you. 0 turns it off. Stop ends it. With the manual order there are no automatic turns.</span>
            </label>
          </>
        )}
        <div className="row">
          <select value={pick} onChange={(event) => setPick(event.target.value)} disabled={addable.length === 0}>
            <option value="">{addable.length === 0 ? 'No other characters' : 'Choose a character...'}</option>
            {addable.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name} #{entry.id}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!pick}
            onClick={() => {
              const chosen = characters.get(Number(pick));
              if (!chosen) return;
              setPick('');
              void changeShortcuts(addCharacterShortcut(thread.shortcutButtons ?? [], chosen));
            }}
          >
            Add
          </button>
        </div>

        {error && <div className="error">{error}</div>}
        <div className="row">
          <button type="button" className="btn-primary" disabled={busy} onClick={() => void save()}>
            Save
          </button>
          <button type="button" disabled={busy} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}
