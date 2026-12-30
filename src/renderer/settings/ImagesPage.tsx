import { useEffect, useState } from 'react';
import { type ImagePromptStyle, MAX_IMAGE_INSTRUCTION, NATURAL_INSTRUCTION, type ResolvedImageStyle, TAGS_INSTRUCTION } from '../../shared/imageStyles';
import type { ConnectionTest, Settings } from '../../shared/types';
import { api } from '../util';

interface Props {
  draft: Settings;
  set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  setDraft: (update: (current: Settings) => Settings) => void;
  // Saves the whole dialog first, so the test uses what is typed.
  persist: () => Promise<boolean>;
}

export default function ImagesPage({ draft, set, setDraft, persist }: Props) {
  const [imageModels, setImageModels] = useState<string[]>([]);
  const [imageTest, setImageTest] = useState<ConnectionTest | null>(null);
  const [recommended, setRecommended] = useState<{ model: string; architecture: string; style: ResolvedImageStyle } | null>(null);

  // The recommendation follows the address and model as they are typed, once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => {
      api.images
        .recommend(draft.imageUrl, draft.imageModel)
        .then(setRecommended)
        .catch(() => setRecommended(null));
    }, 500);
    return () => clearTimeout(timer);
  }, [draft.imageUrl, draft.imageModel]);

  const shownStyle: ResolvedImageStyle = draft.imagePromptStyle === 'auto' ? (recommended?.style ?? 'natural') : draft.imagePromptStyle === 'tags' ? 'tags' : 'natural';
  const shownInstruction = draft.imagePromptStyle === 'custom' ? draft.imagePromptCustom : shownStyle === 'tags' ? TAGS_INSTRUCTION : NATURAL_INSTRUCTION;
  const chooseStyle = (style: ImagePromptStyle) =>
    setDraft((current) => ({ ...current, imagePromptStyle: style, imagePromptCustom: style === 'custom' && !current.imagePromptCustom.trim() ? shownInstruction : current.imagePromptCustom }));

  return (
    <>
      <label>
        Images you attach to a message
        <select value={draft.imageAttachMode} onChange={(event) => set('imageAttachMode', event.target.value as Settings['imageAttachMode'])}>
          <option value="send">Send them to the chat model (needs a model that reads images)</option>
          <option value="caption">Have the background model caption them and send the text</option>
        </select>
      </label>
      <p className="hint">The size limit for attached images is on the Limits page.</p>
      <label>
        SwarmUI address
        <input value={draft.imageUrl} onChange={(event) => set('imageUrl', event.target.value)} placeholder="http://localhost:7801" />
      </label>
      <datalist id="image-model-list">
        {imageModels.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <label>
        Image model (empty uses the one SwarmUI has loaded)
        <input list="image-model-list" value={draft.imageModel} onChange={(event) => set('imageModel', event.target.value)} />
      </label>
      <label>
        Image prompt (how the narrator writes the prompt for /image)
        <select value={draft.imagePromptStyle} onChange={(event) => chooseStyle(event.target.value as ImagePromptStyle)}>
          <option value="auto">Automatic: follow the image model</option>
          <option value="natural">Natural language (Flux, Qwen-Image, SD 3.5)</option>
          <option value="tags">Tags (SDXL and SD 1.5 anime models)</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      <p className="hint">
        {recommended
          ? `Recommended for ${recommended.model} (${recommended.architecture || 'type unknown'}): ${recommended.style === 'tags' ? 'tags' : 'natural language'}.`
          : 'The recommendation needs SwarmUI to answer at the address above.'}
      </p>
      <label>
        Instruction given to the narrator
        <textarea rows={6} readOnly={draft.imagePromptStyle !== 'custom'} maxLength={MAX_IMAGE_INSTRUCTION} value={shownInstruction} onChange={(event) => set('imagePromptCustom', event.target.value)} />
      </label>
      <div className="row">
        <button
          type="button"
          onClick={async () => {
            if (!(await persist())) return;
            setImageTest(await api.images.test());
            void api.images
              .models()
              .then(setImageModels)
              .catch(() => setImageModels([]));
          }}
        >
          Save and test SwarmUI
        </button>
        {imageTest && <span className={imageTest.ok ? 'ok' : 'error'}>{imageTest.message}</span>}
      </div>
    </>
  );
}
