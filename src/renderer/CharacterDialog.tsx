import { useEffect, useId, useState } from 'react';
import { DEFAULT_DESCRIPTION_INSTRUCTION } from '../shared/characterDescriptionPrompt';
import type { Character } from '../shared/types';
import Avatar from './Avatar';
import { type CharacterForm, WRITING_PRESETS, applyForm, toForm } from './characterForm';
import Dialog from './Dialog';
import { api, errorText } from './util';

interface Props {
  characterId: number | null;
  onClose: () => void;
  onSaved: (id: number) => void;
  onDeleted: () => void;
}

const NOT_USED = <span className="hint"> (saved with the character, not used by this app yet)</span>;
const PARAGRAPHS = ['', '1', '2', '3', '4', '5'];

export default function CharacterDialog({ characterId, onClose, onSaved, onDeleted }: Props) {
  const promptFieldId = useId();
  const [character, setCharacter] = useState<Character | null>(null);
  const [form, setForm] = useState<CharacterForm>(() => toForm(null));
  const [descriptionPrompt, setDescriptionPrompt] = useState('');
  const [descriptionInstruction, setDescriptionInstruction] = useState(DEFAULT_DESCRIPTION_INSTRUCTION);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (characterId === null) return;
    void api.characters.get(characterId).then((loaded) => {
      if (!loaded) return;
      setCharacter(loaded);
      setForm(toForm(loaded));
    });
  }, [characterId]);

  const set = <K extends keyof CharacterForm>(key: K, value: CharacterForm[K]) => setForm((old) => ({ ...old, [key]: value }));
  const bind = (key: keyof CharacterForm) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => set(key, event.target.value),
  });
  const preset = WRITING_PRESETS.includes(form.writing) ? form.writing : '@custom';

  const customInstruction = descriptionInstruction.trim() !== '' && descriptionInstruction.trim() !== DEFAULT_DESCRIPTION_INSTRUCTION;

  const generateDescription = async () => {
    if (generating) return;
    setGenerating(true);
    setGenError('');
    try {
      const generated = await api.characters.generateDescription({
        prompt: descriptionPrompt,
        instruction: descriptionInstruction,
        name: form.name,
        currentRole: form.role,
      });
      set('role', generated);
    } catch (failure) {
      setGenError(errorText(failure));
    } finally {
      setGenerating(false);
    }
  };

  const save = async () => {
    try {
      const fields = applyForm(character ?? {}, form);
      if (character) {
        await api.characters.save({ ...character, ...fields } as Character);
        onSaved(character.id);
      } else {
        onSaved((await api.characters.create(fields)).id);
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
          <input {...bind('name')} />
        </label>
        <div className="row row-end">
          <label>
            Generate description with AI (optional idea or edits)
            <input
              value={descriptionPrompt}
              onChange={(event) => setDescriptionPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void generateDescription();
                }
              }}
              disabled={generating}
              placeholder="Concept, traits, or changes to apply to the description below..."
            />
          </label>
          <button
            type="button"
            disabled={generating || (!descriptionPrompt.trim() && !form.name.trim() && !form.role.trim() && !customInstruction)}
            onClick={() => void generateDescription()}
          >
            {generating ? 'Generating...' : 'Generate'}
          </button>
        </div>
        <div className="field">
          <div className="row">
            <label htmlFor={promptFieldId}>Generation prompt (prefilled; edit to customize instructions or template)</label>
            <button
              type="button"
              className="btn-plain push-right"
              disabled={generating || descriptionInstruction === DEFAULT_DESCRIPTION_INSTRUCTION}
              onClick={() => setDescriptionInstruction(DEFAULT_DESCRIPTION_INSTRUCTION)}
            >
              Reset prompt
            </button>
          </div>
          <textarea
            id={promptFieldId}
            rows={5}
            value={descriptionInstruction}
            onChange={(event) => setDescriptionInstruction(event.target.value)}
            disabled={generating}
          />
        </div>
        {genError && <div className="error">{genError}</div>}
        <label>
          Character description
          <textarea
            rows={6}
            {...bind('role')}
            disabled={generating}
            placeholder="Who the character is and how the story should go. {{char}} and {{user}} work here."
          />
        </label>

        <div className="row avatar-field">
          <Avatar name={form.name || '?'} url={form.avatarUrl} size={96} scale={Number(form.avatarSize)} shape={form.avatarShape} zoom />
          <label>
            Avatar URL
            <input {...bind('avatarUrl')} placeholder="https://..." />
          </label>
        </div>
        <div className="row">
          <label>
            Avatar size (1 is the default, 2 is twice as big)
            <input type="number" step="0.25" min="0.25" max="8" {...bind('avatarSize')} />
          </label>
          <label>
            Avatar shape
            <select {...bind('avatarShape')}>
              <option value="square">square</option>
              <option value="circle">circle</option>
              <option value="portrait">portrait</option>
            </select>
          </label>
        </div>

        <label>
          Reply length limit
          <select {...bind('maxParagraphs')}>
            {PARAGRAPHS.map((value) => (
              <option key={value} value={value}>
                {value === '' ? 'No reply length limit' : `${value} paragraph${value === '1' ? '' : 's'}, max`}
              </option>
            ))}
          </select>
        </label>

        <h3>The user in this chat</h3>
        <label>
          User name (overrides the name in Settings)
          <input {...bind('userName')} />
        </label>
        <label>
          User description or role
          <textarea rows={3} {...bind('userRole')} placeholder="What role the user plays when talking to this character." />
        </label>
        <label>
          User reminder note (used when the AI writes the user's message)
          <textarea rows={2} {...bind('userReminder')} />
        </label>
        <div className="row avatar-field">
          <Avatar name={form.userName || 'U'} url={form.userAvatarUrl} size={64} scale={Number(form.userAvatarSize) || 1} shape={form.userAvatarShape} zoom />
          <label>
            User avatar URL
            <input {...bind('userAvatarUrl')} placeholder="https://..." />
          </label>
        </div>
        <div className="row">
          <label>
            User avatar size
            <input type="number" step="0.25" min="0.25" max="8" {...bind('userAvatarSize')} />
          </label>
          <label>
            User avatar shape
            <select {...bind('userAvatarShape')}>
              <option value="default">default</option>
              <option value="square">square</option>
              <option value="circle">circle</option>
              <option value="portrait">portrait</option>
            </select>
          </label>
        </div>

        <h3>Writing</h3>
        <label>
          Reminder message
          <textarea rows={2} {...bind('reminder')} placeholder="A short note repeated close to the end of every prompt." />
        </label>
        <label>
          Writing instructions
          <select
            value={preset}
            onChange={(event) => set('writing', event.target.value === '@custom' ? (form.writing.startsWith('@') ? '' : form.writing) : event.target.value)}
          >
            <option value="@roleplay1">Roleplay Style 1</option>
            <option value="@roleplay2">Roleplay Style 2</option>
            <option value="@custom">Custom</option>
          </select>
          {preset !== '@custom' && <span className="hint">The built-in style text from the Perchance page is sent to the model. An empty custom box also uses Style 1.</span>}
        </label>
        {preset === '@custom' && (
          <label>
            Custom writing instructions
            <textarea rows={3} {...bind('writing')} />
          </label>
        )}
        <label>
          Initial chat messages (format: [AI]: ... [USER]: ... [SYSTEM]: ...)
          <textarea rows={6} {...bind('initial')} />
        </label>
        <div className="row">
          <label>
            Temperature
            <input type="number" step="0.05" min="0" max="2" {...bind('temperature')} />
          </label>
          <label>
            Max tokens per message (-1 for no limit)
            <input type="number" step="50" {...bind('maxTokens')} />
          </label>
        </div>

        <h3>Chat window</h3>
        <label>
          Message style (CSS declarations for the character's message bubbles, for example background:#223;color:#eee)
          <input {...bind('messageStyle')} />
        </label>
        <label>
          Chat background image URL (images only; a video URL is saved but not shown)
          <input {...bind('background')} placeholder="https://..." />
        </label>
        <label>
          Chat background music URL{NOT_USED}
          <input {...bind('music')} placeholder="https://..." />
        </label>
        <label>
          Message input placeholder
          <input {...bind('placeholder')} />
        </label>
        <label>
          Shortcut buttons (JSON list; empty uses the defaults; applies to new chats)
          <textarea rows={4} {...bind('shortcuts')} placeholder='[{"name":"Narrator","message":"/nar <optional writing instruction>","insertionType":"replace","autoSend":false,"type":"message"}]' />
        </label>
        <label>
          System name (the narrator's name)
          <input {...bind('systemName')} />
        </label>
        <label>
          System avatar URL{NOT_USED}
          <input {...bind('systemAvatarUrl')} placeholder="https://..." />
        </label>

        <h3>Lorebook and memory</h3>
        <label>
          Lorebook URLs, one per line
          <textarea rows={3} {...bind('lore')} />
        </label>
        <label>
          When the chat is longer than the model's context (summarize turns the Summaries addon on for this character)
          <select {...bind('fit')}>
            <option value="dropOld">ignore oldest messages (not recommended)</option>
            <option value="summarizeOld">summarize oldest messages</option>
          </select>
        </label>
        <label>
          Extended character memory{NOT_USED}
          <select {...bind('memory')}>
            <option value="none">Long-term memory disabled</option>
            <option value="v1">Long-term memory enabled</option>
          </select>
        </label>

        <h3>Images, code and sharing</h3>
        <label>
          Image generation prompt starter{NOT_USED}
          <textarea rows={2} {...bind('imagePrefix')} />
        </label>
        <label>
          Image generation prompt ending{NOT_USED}
          <textarea rows={2} {...bind('imageSuffix')} />
        </label>
        <label>
          Image prompt keyword triggers{NOT_USED}
          <textarea rows={3} {...bind('imageTriggers')} />
        </label>
        <label>
          Custom JavaScript code (never run by this app)
          <textarea rows={4} {...bind('customCode')} />
        </label>
        <label>
          Social media share link preview title{NOT_USED}
          <input {...bind('metaTitle')} />
        </label>
        <label>
          Social media share link preview description{NOT_USED}
          <input {...bind('metaDescription')} />
        </label>
        <label>
          Social media share link preview image URL{NOT_USED}
          <input {...bind('metaImage')} />
        </label>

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
