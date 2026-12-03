import { useEffect, useState } from 'react';
import type { Character } from '../shared/types';
import Dialog from './Dialog';
import { api, errorText } from './util';

interface Props {
  characterId: number | null;
  onClose: () => void;
  onSaved: (id: number) => void;
  onDeleted: () => void;
}

export default function CharacterDialog({ characterId, onClose, onSaved, onDeleted }: Props) {
  const [character, setCharacter] = useState<Character | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [reminder, setReminder] = useState('');
  const [writing, setWriting] = useState('');
  const [avatar, setAvatar] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [temperature, setTemperature] = useState(0.8);
  const [maxTokens, setMaxTokens] = useState(500);
  const [error, setError] = useState('');

  useEffect(() => {
    if (characterId === null) return;
    void api.characters.get(characterId).then((loaded) => {
      if (!loaded) return;
      setCharacter(loaded);
      setName(loaded.name);
      setRole(loaded.roleInstruction);
      setReminder(loaded.reminderMessage);
      setWriting(loaded.generalWritingInstructions);
      setAvatar(loaded.avatar?.url ?? '');
      setFirstMessage(loaded.initialMessages.find((message) => message.author === 'ai')?.content ?? '');
      setTemperature(loaded.temperature);
      setMaxTokens(loaded.maxTokensPerMessage);
    });
  }, [characterId]);

  const save = async () => {
    if (!name.trim()) return setError('Give the character a name.');
    try {
      if (character) {
        const rest = character.initialMessages.filter((message) => message.author !== 'ai');
        const initialMessages = firstMessage.trim() ? [{ author: 'ai', content: firstMessage }, ...rest] : rest;
        await api.characters.save({
          ...character,
          name: name.trim(),
          roleInstruction: role,
          reminderMessage: reminder,
          generalWritingInstructions: writing,
          avatar: { ...character.avatar, url: avatar },
          initialMessages,
          temperature,
          maxTokensPerMessage: maxTokens,
        });
        onSaved(character.id);
      } else {
        const created = await api.characters.create({
          name: name.trim(),
          roleInstruction: role,
          reminderMessage: reminder,
          generalWritingInstructions: writing,
          avatar: { url: avatar },
          initialMessages: firstMessage.trim() ? [{ author: 'ai', content: firstMessage }] : [],
          temperature,
          maxTokensPerMessage: maxTokens,
        });
        onSaved(created.id);
      }
    } catch (failure) {
      setError(errorText(failure));
    }
  };

  return (
    <Dialog title={character ? 'Edit character' : 'New character'} onClose={onClose} wide>
      <div className="form">
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Avatar URL
          <input value={avatar} onChange={(event) => setAvatar(event.target.value)} placeholder="https://..." />
        </label>
        <label>
          Role instruction
          <textarea rows={6} value={role} onChange={(event) => setRole(event.target.value)} placeholder="Who the character is and how the story should go. {{char}} and {{user}} work here." />
        </label>
        <label>
          Reminder message
          <textarea rows={2} value={reminder} onChange={(event) => setReminder(event.target.value)} placeholder="A short note repeated close to the end of every prompt." />
        </label>
        <label>
          Writing instructions
          <textarea rows={3} value={writing} onChange={(event) => setWriting(event.target.value)} />
        </label>
        <label>
          First message
          <textarea rows={4} value={firstMessage} onChange={(event) => setFirstMessage(event.target.value)} />
        </label>
        <div className="row">
          <label>
            Temperature
            <input type="number" step="0.05" min="0" max="2" value={temperature} onChange={(event) => setTemperature(Number(event.target.value))} />
          </label>
          <label>
            Max tokens per message
            <input type="number" step="50" min="16" value={maxTokens} onChange={(event) => setMaxTokens(Number(event.target.value))} />
          </label>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="row">
          <button type="button" className="btn-primary" onClick={() => void save()}>
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          {character && (
            <button
              type="button"
              className="btn-danger-solid push-right"
              onClick={() => {
                if (!window.confirm(`Delete ${character.name} and all of its chats?`)) return;
                void api.characters.delete(character.id).then(onDeleted);
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
