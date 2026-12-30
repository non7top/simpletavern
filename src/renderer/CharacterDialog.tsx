import { type ClipboardEvent, type ReactNode, useEffect, useId, useState } from 'react';
import {
  DEFAULT_AVATAR_INSTRUCTION,
  DEFAULT_DESCRIPTION_INSTRUCTION,
  MAX_DESCRIPTION_MAX_TOKENS,
  MIN_DESCRIPTION_MAX_TOKENS,
} from '../shared/characterDescriptionPrompt';
import { cleanSampler, type Sampler } from '../shared/sampler';
import type { Character } from '../shared/types';
import Avatar from './Avatar';
import { avatarDataUrl, firstImage } from './avatarPaste';
import { type CharacterForm, WRITING_PRESETS, applyForm, toForm } from './characterForm';
import Dialog from './Dialog';
import SamplerEditor from './SamplerEditor';
import { Slot } from './slots';
import { api, errorText } from './util';

interface Props {
  characterId: number | null;
  // Shown in the main panel instead of a dialog.
  inline?: boolean;
  onGoToChats?: () => void;
  onClose: () => void;
  onSaved: (id: number) => void;
  onDeleted: () => void;
}

const NOT_USED = <span className="hint"> (saved with the character, not used by this app yet)</span>;
const PARAGRAPHS = ['', '1', '2', '3', '4', '5'];

type AvatarField = 'avatarUrl' | 'userAvatarUrl' | 'systemAvatarUrl';

interface AiPromptFieldProps {
  label: string;
  placeholder: string;
  prompt: string;
  onPromptChange: (value: string) => void;
  instructionLabel: string;
  instruction: string;
  defaultInstruction: string;
  onInstructionChange: (value: string) => void;
  rows: number;
  busy: boolean;
  canGenerate: boolean;
  onGenerate: () => void;
  error: string;
  note?: string;
  children?: ReactNode;
}

function AiPromptField(props: AiPromptFieldProps) {
  const instructionId = useId();
  return (
    <>
      <div className="row row-end">
        <label>
          {props.label}
          <input
            value={props.prompt}
            onChange={(event) => props.onPromptChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                props.onGenerate();
              }
            }}
            disabled={props.busy}
            placeholder={props.placeholder}
          />
        </label>
        <button type="button" disabled={props.busy || !props.canGenerate} onClick={props.onGenerate}>
          {props.busy ? 'Generating...' : 'Generate'}
        </button>
      </div>
      <div className="field">
        <div className="row">
          <label htmlFor={instructionId}>{props.instructionLabel}</label>
          <button
            type="button"
            className="btn-plain push-right"
            disabled={props.busy || props.instruction === props.defaultInstruction}
            onClick={() => props.onInstructionChange(props.defaultInstruction)}
          >
            Reset prompt
          </button>
        </div>
        <textarea id={instructionId} rows={props.rows} value={props.instruction} onChange={(event) => props.onInstructionChange(event.target.value)} disabled={props.busy} />
      </div>
      {props.children}
      {props.note && <span className="hint">{props.note}</span>}
      {props.error && <div className="error">{props.error}</div>}
    </>
  );
}

export default function CharacterDialog({ characterId, inline = false, onGoToChats, onClose, onSaved, onDeleted }: Props) {
  const [character, setCharacter] = useState<Character | null>(null);
  const [form, setForm] = useState<CharacterForm>(() => toForm(null));
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState('');
  const [generatingImage, setGeneratingImage] = useState(false);
  const [imageError, setImageError] = useState('');
  const [imageNote, setImageNote] = useState('');
  const [error, setError] = useState('');
  const [sampler, setSampler] = useState<Sampler>({});

  useEffect(() => {
    if (characterId === null) return;
    void api.characters.get(characterId).then((loaded) => {
      if (!loaded) return;
      setCharacter(loaded);
      setForm(toForm(loaded));
      setSampler(cleanSampler(loaded.sampler));
    });
  }, [characterId]);

  const set = <K extends keyof CharacterForm>(key: K, value: CharacterForm[K]) => setForm((old) => ({ ...old, [key]: value }));
  const bind = (key: keyof CharacterForm) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => set(key, event.target.value),
  });
  const card = character?.importedCard as { creator?: string; creatorNotes?: string; characterVersion?: string } | undefined;
  const preset = WRITING_PRESETS.includes(form.writing) ? form.writing : '@custom';

  const customInstruction = form.descriptionInstruction.trim() !== '' && form.descriptionInstruction.trim() !== DEFAULT_DESCRIPTION_INSTRUCTION;
  const customAvatarInstruction = form.avatarInstruction.trim() !== '' && form.avatarInstruction.trim() !== DEFAULT_AVATAR_INSTRUCTION;

  const generateDescription = async () => {
    if (generating) return;
    setGenerating(true);
    setGenError('');
    try {
      const generated = await api.characters.generateDescription({
        prompt: form.descriptionPrompt,
        instruction: form.descriptionInstruction,
        maxTokens: Number(form.descriptionMaxTokens),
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

  const generateAvatar = async () => {
    if (generatingImage) return;
    setGeneratingImage(true);
    setImageError('');
    try {
      const generated = await api.characters.generateImage({
        prompt: form.avatarPrompt,
        instruction: form.avatarInstruction,
        name: form.name,
        currentRole: form.role,
        shape: form.avatarShape,
        prefix: form.imagePrefix,
        suffix: form.imageSuffix,
        triggers: form.imageTriggers,
      });
      set('avatarUrl', generated.dataUrl);
      setImageNote(`Prompt used: ${generated.prompt}`);
    } catch (failure) {
      setImageError(errorText(failure));
    } finally {
      setGeneratingImage(false);
    }
  };

  // A pasted image goes to the avatar field it was pasted into, or the character's own avatar anywhere else in the dialog.
  const pasteAvatar = (event: ClipboardEvent<HTMLDivElement>) => {
    const image = firstImage(event.clipboardData.files);
    if (!image) return;
    event.preventDefault();
    const field = (event.target as HTMLElement).closest<HTMLElement>('[data-avatar-field]')?.dataset.avatarField;
    const key: AvatarField = field === 'userAvatarUrl' || field === 'systemAvatarUrl' ? field : 'avatarUrl';
    setError('');
    avatarDataUrl(image).then(
      (url) => set(key, url),
      (failure) => setError(errorText(failure)),
    );
  };

  const save = async () => {
    try {
      const fields = applyForm(character ?? {}, form);
      if (Object.keys(sampler).length > 0 || character?.sampler !== undefined) fields.sampler = sampler;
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

  const body = (
      <div className="form" onPaste={pasteAvatar}>
        <label>
          Name
          <input {...bind('name')} />
        </label>
        <label>
          Tags (separated by commas)
          <input {...bind('tags')} placeholder="fantasy, elf, romance" />
        </label>
        {card && (card.creator || card.characterVersion || card.creatorNotes) && (
          <details className="card-info-box">
            <summary>
              Card info{card.creator ? ` - by ${card.creator}` : ''}
              {card.characterVersion ? ` (version ${card.characterVersion})` : ''}
            </summary>
            {card.creatorNotes && <div className="hint pre">{card.creatorNotes}</div>}
          </details>
        )}
        <AiPromptField
          label="Generate description with AI (optional idea or edits)"
          placeholder="Concept, traits, or changes to apply to the description below..."
          prompt={form.descriptionPrompt}
          onPromptChange={(value) => set('descriptionPrompt', value)}
          instructionLabel="Generation prompt (prefilled; edit to customize instructions or template)"
          instruction={form.descriptionInstruction}
          defaultInstruction={DEFAULT_DESCRIPTION_INSTRUCTION}
          onInstructionChange={(value) => set('descriptionInstruction', value)}
          rows={5}
          busy={generating}
          canGenerate={Boolean(form.descriptionPrompt.trim() || form.name.trim() || form.role.trim() || customInstruction)}
          onGenerate={() => void generateDescription()}
          error={genError}
          note="The idea and prompt above are saved with the character."
        >
          <label>
            Max tokens for the generated description (thinking counts too)
            <input type="number" step="500" min={MIN_DESCRIPTION_MAX_TOKENS} max={MAX_DESCRIPTION_MAX_TOKENS} {...bind('descriptionMaxTokens')} disabled={generating} />
          </label>
        </AiPromptField>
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
            Avatar URL (or paste an image with Ctrl+V)
            <input {...bind('avatarUrl')} data-avatar-field="avatarUrl" disabled={generatingImage} placeholder="https://... or data:image/..." />
          </label>
        </div>
        <AiPromptField
          label="Generate avatar with AI (optional visual details or direct image prompt)"
          placeholder="Pose, outfit, lighting, or a direct SwarmUI prompt..."
          prompt={form.avatarPrompt}
          onPromptChange={(value) => set('avatarPrompt', value)}
          instructionLabel="Avatar prompt instruction (prefilled; edit to customize how the image prompt is written)"
          instruction={form.avatarInstruction}
          defaultInstruction={DEFAULT_AVATAR_INSTRUCTION}
          onInstructionChange={(value) => set('avatarInstruction', value)}
          rows={3}
          busy={generatingImage}
          canGenerate={Boolean(form.avatarPrompt.trim() || form.name.trim() || form.role.trim() || customAvatarInstruction)}
          onGenerate={() => void generateAvatar()}
          error={imageError}
          note={imageNote}
        />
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
            User avatar URL (or paste an image with Ctrl+V)
            <input {...bind('userAvatarUrl')} data-avatar-field="userAvatarUrl" placeholder="https://... or data:image/..." />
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
        <details>
          <summary>Sampling overrides for this character</summary>
          <span className="hint">A filled box replaces the same field of the global sampler in Settings. An empty box uses the Settings value.</span>
          <SamplerEditor key={characterId ?? 'new'} value={sampler} onChange={setSampler} />
        </details>

        <Slot name="character.fields" props={{ characterId }} />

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
          Chat background music, one web address or full file path per line (played when music is turned on in the chat)
          <textarea rows={2} {...bind('music')} placeholder="https://..." />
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
          <input {...bind('systemAvatarUrl')} data-avatar-field="systemAvatarUrl" placeholder="https://... or data:image/..." />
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
              title="Save this character as a PNG or JSON card that SillyTavern, Chub and similar tools open"
              onClick={() => void api.characters.exportCard(character.id).catch((failure) => setError(errorText(failure)))}
            >
              Export card
            </button>
          )}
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
  );

  if (inline) {
    return (
      <div className="character-editor">
        {onGoToChats && (
          <button type="button" className="btn-primary wide" onClick={onGoToChats}>
            Go to chats
          </button>
        )}
        <div className="character-editor-body">{body}</div>
      </div>
    );
  }
  return (
    <Dialog title={character ? 'Edit character' : 'New character'} onClose={onClose} wide>
      {body}
    </Dialog>
  );
}
