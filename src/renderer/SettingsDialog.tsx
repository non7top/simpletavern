import { useContext, useEffect, useState } from 'react';
import { type ImagePromptStyle, MAX_IMAGE_INSTRUCTION, NATURAL_INSTRUCTION, type ResolvedImageStyle, TAGS_INSTRUCTION } from '../shared/imageStyles';
import {
  CORE_LIMIT_DEFAULTS,
  CORE_LIMIT_FIELDS,
  LOREBOOK_LIMIT_DEFAULTS,
  LOREBOOK_LIMIT_FIELDS,
  LOOKUP_LIMIT_DEFAULTS,
  LOOKUP_LIMIT_FIELDS,
  MEMORIES_LIMIT_DEFAULTS,
  MEMORIES_LIMIT_FIELDS,
  RECALL_LIMIT_DEFAULTS,
  RECALL_LIMIT_FIELDS,
  SUMMARY_LIMIT_DEFAULTS,
  SUMMARY_LIMIT_FIELDS,
} from '../shared/limits';
import { profileOf } from '../shared/profiles';
import { cleanSampler, type Sampler } from '../shared/sampler';
import type { AddonError, ConnectionTest, ModelInfo, Settings } from '../shared/types';
import Dialog from './Dialog';
import { formatSize } from './format';
import InstructEditor from './InstructEditor';
import LimitsSection, { limitValues, readLimits } from './LimitsSection';
import SamplerEditor from './SamplerEditor';
import { AddonsContext, hasSlot, Slot } from './slots';
import { api, errorText } from './util';

interface Props {
  settings: Settings;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
  onAddonsChanged: () => void;
}

export default function SettingsDialog({ settings, onClose, onSaved, onAddonsChanged }: Props) {
  const addons = useContext(AddonsContext);
  const [draft, setDraft] = useState(settings);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [imageModels, setImageModels] = useState<string[]>([]);
  const [imageTest, setImageTest] = useState<ConnectionTest | null>(null);
  const [recommended, setRecommended] = useState<{ model: string; architecture: string; style: ResolvedImageStyle } | null>(null);
  const [library, setLibrary] = useState('');
  const [addonErrors, setAddonErrors] = useState<AddonError[]>([]);
  const [error, setError] = useState('');
  const [coreLimits, setCoreLimits] = useState(() => limitValues(CORE_LIMIT_FIELDS, CORE_LIMIT_DEFAULTS, settings as unknown as Record<string, unknown>));
  const [summaryLimits, setSummaryLimits] = useState(() => limitValues(SUMMARY_LIMIT_FIELDS, SUMMARY_LIMIT_DEFAULTS, settings.addonSettings.summaries));
  const [loreLimits, setLoreLimits] = useState(() => limitValues(LOREBOOK_LIMIT_FIELDS, LOREBOOK_LIMIT_DEFAULTS, settings.addonSettings.lorebook));
  const [recallLimits, setRecallLimits] = useState(() => limitValues(RECALL_LIMIT_FIELDS, RECALL_LIMIT_DEFAULTS, settings.addonSettings.recall));
  const [memoryLimits, setMemoryLimits] = useState(() => limitValues(MEMORIES_LIMIT_FIELDS, MEMORIES_LIMIT_DEFAULTS, settings.addonSettings.memories));
  const [lookupLimits, setLookupLimits] = useState(() => limitValues(LOOKUP_LIMIT_FIELDS, LOOKUP_LIMIT_DEFAULTS, settings.addonSettings.lookup));
  const [sampler, setSampler] = useState<Sampler>(() => cleanSampler(settings.sampler));
  const [presets, setPresets] = useState<Record<string, Sampler>>(() => settings.samplerPresets ?? {});
  const [samplerRevision, setSamplerRevision] = useState(0);
  const [presetName, setPresetName] = useState('');
  const [profileName, setProfileName] = useState('');
  const loadProfile = (name: string) => {
    const profile = draft.profiles[name];
    if (!profile) return;
    setDraft((current) => ({ ...current, ...profile }));
    setProfileName(name);
    setModels([]);
    setTest(null);
  };
  const saveProfile = () => {
    const name = profileName.trim();
    if (name) setDraft((current) => ({ ...current, profiles: { ...current.profiles, [name]: profileOf(current) } }));
  };
  const deleteProfile = () => {
    const name = profileName.trim();
    setDraft((current) => ({ ...current, profiles: Object.fromEntries(Object.entries(current.profiles).filter(([key]) => key !== name)) }));
  };
  const hasAddon = (id: string) => addons.some((addon) => addon.id === id);
  const loadPreset = (name: string) => {
    if (!presets[name]) return;
    setSampler(cleanSampler(presets[name]));
    setSamplerRevision((revision) => revision + 1);
    setPresetName(name);
  };
  const savePreset = () => {
    const name = presetName.trim();
    if (name) setPresets((current) => ({ ...current, [name]: sampler }));
  };
  const deletePreset = () => {
    const name = presetName.trim();
    setPresets((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== name)));
  };

  const loadModels = () => void api.settings.listModels().then(setModels).catch(() => setModels([]));

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once on open
  useEffect(() => {
    loadModels();
    void api.library.path().then(setLibrary);
    void api.addons.errors().then(setAddonErrors);
  }, []);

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

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft((current) => ({ ...current, [key]: value }));

  const persist = async () => {
    try {
      const core = readLimits(CORE_LIMIT_FIELDS, coreLimits);
      const addonSettings: Settings['addonSettings'] = {};
      if (hasAddon('summaries')) addonSettings.summaries = { ...settings.addonSettings.summaries, ...readLimits(SUMMARY_LIMIT_FIELDS, summaryLimits) };
      if (hasAddon('lorebook')) addonSettings.lorebook = { ...settings.addonSettings.lorebook, ...readLimits(LOREBOOK_LIMIT_FIELDS, loreLimits) };
      if (hasAddon('recall')) addonSettings.recall = { ...settings.addonSettings.recall, ...readLimits(RECALL_LIMIT_FIELDS, recallLimits) };
      if (hasAddon('memories')) addonSettings.memories = { ...settings.addonSettings.memories, ...readLimits(MEMORIES_LIMIT_FIELDS, memoryLimits) };
      if (hasAddon('lookup')) addonSettings.lookup = { ...settings.addonSettings.lookup, ...readLimits(LOOKUP_LIMIT_FIELDS, lookupLimits) };
      const saved = await api.settings.save({
        ...core,
        addonSettings,
        baseUrl: draft.baseUrl,
        apiKey: draft.apiKey,
        model: draft.model,
        backgroundModel: draft.backgroundModel,
        contextTokens: draft.contextTokens,
        mode: draft.mode,
        instruct: draft.instruct,
        profiles: draft.profiles,
        userName: draft.userName,
        ignoreCharacterLimits: draft.ignoreCharacterLimits,
        thinking: draft.thinking,
        sampler,
        samplerPresets: presets,
        imageUrl: draft.imageUrl,
        imageModel: draft.imageModel,
        imagePromptStyle: draft.imagePromptStyle,
        imagePromptCustom: draft.imagePromptCustom,
      });
      onSaved(saved);
      return true;
    } catch (failure) {
      setError(errorText(failure));
      return false;
    }
  };

  return (
    <Dialog title="Settings" onClose={onClose} wide>
      <div className="form">
        <h3>Model server</h3>
        <div className="row row-end">
          <label>
            Profile
            <select value="" onChange={(event) => loadProfile(event.target.value)}>
              <option value="">Load a profile...</option>
              {Object.keys(draft.profiles).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Profile name
            <input value={profileName} onChange={(event) => setProfileName(event.target.value)} placeholder="for example Local or Cloud" />
          </label>
          <button type="button" disabled={!profileName.trim()} onClick={saveProfile}>
            Save as profile
          </button>
          <button type="button" disabled={!draft.profiles[profileName.trim()]} onClick={deleteProfile}>
            Delete profile
          </button>
        </div>
        <span className="hint">A profile keeps the address, key, models, context size and request type below, so one click in the chat header switches them. Save the settings to keep a new profile.</span>
        <label>
          Base URL (OpenAI compatible)
          <input value={draft.baseUrl} onChange={(event) => set('baseUrl', event.target.value)} placeholder="http://localhost:1234/v1" />
        </label>
        <label>
          API key (optional)
          <input type="password" value={draft.apiKey} onChange={(event) => set('apiKey', event.target.value)} />
        </label>
        <datalist id="model-list">
          {models
            .filter((model) => model.type !== 'embedding')
            .map((model) => (
              <option key={model.key} value={model.key} label={[model.loaded ? 'loaded' : '', model.details, formatSize(model.sizeBytes)].filter(Boolean).join(', ')} />
            ))}
        </datalist>
        <label>
          Model (empty uses the loaded one)
          <input list="model-list" value={draft.model} onChange={(event) => set('model', event.target.value)} />
        </label>
        <label>
          Background model for summaries (empty uses the chat model)
          <input list="model-list" value={draft.backgroundModel} onChange={(event) => set('backgroundModel', event.target.value)} />
        </label>
        <label>
          Context size in tokens (0 asks the server)
          <input type="number" min="0" step="1024" value={draft.contextTokens} onChange={(event) => set('contextTokens', Number(event.target.value))} />
        </label>
        <label>
          Request type
          <select value={draft.mode} onChange={(event) => set('mode', event.target.value === 'text' ? 'text' : 'chat')}>
            <option value="chat">Chat (the server applies the model's chat template)</option>
            <option value="text">Text completion (this app writes the prompt with the template below)</option>
          </select>
        </label>
        {draft.mode === 'text' && <InstructEditor value={draft.instruct} onChange={(next) => set('instruct', next)} />}
        <label>
          Model thinking
          <select value={draft.thinking} onChange={(event) => set('thinking', event.target.value as Settings['thinking'])}>
            <option value="default">Model default (reasoning models may think first)</option>
            <option value="off">Off (asks the server for no thinking, also for summaries)</option>
          </select>
          <span className="hint">Off sends reasoning_effort none. A server that ignores it keeps the model thinking.</span>
        </label>
        <h3>Sampling</h3>
        <span className="hint">Sent with every reply. An empty box is not sent, so the server keeps its own value. A character can override single fields in its editor. Temperature and max tokens are set per character.</span>
        <SamplerEditor key={samplerRevision} value={sampler} onChange={setSampler} />
        <div className="row row-end">
          <label>
            Preset
            <select value="" onChange={(event) => loadPreset(event.target.value)}>
              <option value="">Load a preset...</option>
              {Object.keys(presets).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Preset name
            <input value={presetName} onChange={(event) => setPresetName(event.target.value)} placeholder="for example Creative" />
          </label>
          <button type="button" disabled={!presetName.trim()} onClick={savePreset}>
            Save as preset
          </button>
          <button type="button" disabled={!presets[presetName.trim()]} onClick={deletePreset}>
            Delete preset
          </button>
        </div>
        <label>
          Your name
          <input value={draft.userName} onChange={(event) => set('userName', event.target.value)} />
        </label>
        <div className="row">
          <button
            type="button"
            onClick={async () => {
              if (await persist()) {
                setTest(await api.settings.testConnection());
                loadModels();
              }
            }}
          >
            Save and test connection
          </button>
          {test && <span className={test.ok ? 'ok' : 'error'}>{test.message}</span>}
        </div>

        <h3>Images (SwarmUI)</h3>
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
          <textarea
            rows={6}
            readOnly={draft.imagePromptStyle !== 'custom'}
            maxLength={MAX_IMAGE_INSTRUCTION}
            value={shownInstruction}
            onChange={(event) => set('imagePromptCustom', event.target.value)}
          />
        </label>
        <div className="row">
          <button
            type="button"
            onClick={async () => {
              if (!(await persist())) return;
              setImageTest(await api.images.test());
              void api.images.models().then(setImageModels).catch(() => setImageModels([]));
            }}
          >
            Save and test SwarmUI
          </button>
          {imageTest && <span className={imageTest.ok ? 'ok' : 'error'}>{imageTest.message}</span>}
        </div>

        <h3>Limits</h3>
        <p className="hint">
          Each character has its own "Max tokens per message" and paragraph limit in its editor, and the description and avatar generators have a max tokens field there. These are the other limits. Thinking tokens count against every token limit.
        </p>
        <label className="check">
          <input type="checkbox" checked={draft.ignoreCharacterLimits} onChange={(event) => set('ignoreCharacterLimits', event.target.checked)} />
          <span>
            Ignore each character's token and paragraph limits
            <span className="hint block">On: sends no max_tokens and no paragraph rule, so replies end when the model decides. Off: each card's own limits apply. The limits in the cards stay saved either way.</span>
          </span>
        </label>
        <LimitsSection title="Replies and pictures" fields={CORE_LIMIT_FIELDS} values={coreLimits} onChange={(key, value) => setCoreLimits((current) => ({ ...current, [key]: value }))} />
        {hasAddon('summaries') && <LimitsSection title="Summaries" fields={SUMMARY_LIMIT_FIELDS} values={summaryLimits} onChange={(key, value) => setSummaryLimits((current) => ({ ...current, [key]: value }))} />}
        {hasAddon('lorebook') && <LimitsSection title="Lorebook" fields={LOREBOOK_LIMIT_FIELDS} values={loreLimits} onChange={(key, value) => setLoreLimits((current) => ({ ...current, [key]: value }))} />}
        {hasAddon('recall') && <LimitsSection title="Recall" fields={RECALL_LIMIT_FIELDS} values={recallLimits} onChange={(key, value) => setRecallLimits((current) => ({ ...current, [key]: value }))} />}
        {hasAddon('memories') && <LimitsSection title="Memories" fields={MEMORIES_LIMIT_FIELDS} values={memoryLimits} onChange={(key, value) => setMemoryLimits((current) => ({ ...current, [key]: value }))} />}
        {hasAddon('lookup') && <LimitsSection title="Lore lookup" fields={LOOKUP_LIMIT_FIELDS} values={lookupLimits} onChange={(key, value) => setLookupLimits((current) => ({ ...current, [key]: value }))} />}

        <h3>Library</h3>
        <div className="row">
          <code className="path">{library}</code>
          <button type="button" onClick={() => void api.library.choose()}>
            Change
          </button>
        </div>

        <h3>Addons</h3>
        {addons.map((addon) => (
          <div key={addon.id} className="addon">
            <label className="check">
              <input
                type="checkbox"
                checked={addon.enabled}
                disabled={!addon.canDisable}
                onChange={(event) => void api.addons.setEnabled(addon.id, event.target.checked).then(onAddonsChanged)}
              />
              <span>
                <strong>{addon.name}</strong> <span className="hint">v{addon.version}</span>
                <span className="hint block">{addon.description}</span>
                {!addon.available && <span className="error block">Needs: {addon.requires.join(', ')}</span>}
              </span>
            </label>
            {addon.enabled && addon.available && hasSlot('settings.section', addon.id) && (
              <div className="addon-section">
                <Slot name="settings.section" addonId={addon.id} props={{}} />
              </div>
            )}
          </div>
        ))}
        {addonErrors.length > 0 && (
          <div className="error">
            {addonErrors.slice(-5).map((entry) => (
              <div key={`${entry.at}-${entry.addonId}`}>
                {entry.addonId} ({entry.hook}): {entry.message}
              </div>
            ))}
          </div>
        )}

        {error && <div className="error">{error}</div>}
        <div className="row">
          <button
            type="button"
            className="btn-primary"
            onClick={async () => {
              if (await persist()) onClose();
            }}
          >
            Save
          </button>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </Dialog>
  );
}
