import { useState } from 'react';
import { addCharacterShortcut, mentionedCharacterId, removeCharacterShortcut } from '../shared/chatCharacters';
import { readChatPersona } from '../shared/chatPersona';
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
  const [pick, setPick] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: Exclude<keyof ChatPersona, 'withoutUser'>, value: string) => setFields((old) => ({ ...old, [key]: value }));

  const joined = (thread.shortcutButtons ?? []).flatMap((shortcut) => {
    const id = mentionedCharacterId(shortcut);
    return id === null ? [] : [id];
  });
  const addable = [...characters.values()].filter((entry) => entry.id !== thread.characterId && !joined.includes(entry.id));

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
      await api.threads.setPersona(thread.id, fields);
      await api.threads.setVariables(thread.id, parseVariables(variables));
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
