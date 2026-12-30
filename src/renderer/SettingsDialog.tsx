import { useContext, useEffect, useState } from 'react';
import { CORE_LIMIT_DEFAULTS, CORE_LIMIT_FIELDS } from '../shared/limits';
import { EMPTY_LAYOUT } from '../shared/promptLayout';
import { cleanSampler, type Sampler } from '../shared/sampler';
import type { ConnectionTest, ModelInfo, Settings } from '../shared/types';
import { applyAppearance } from './appearance';
import Dialog from './Dialog';
import { type LimitValues, limitValues, readLimits } from './LimitsSection';
import AddonPage, { hasAddonPage } from './settings/AddonPage';
import { ADDON_LIMITS, limitsOf } from './settings/addonLimits';
import AddonsPage from './settings/AddonsPage';
import AppearancePage from './settings/AppearancePage';
import CommandsPage from './settings/CommandsPage';
import ConnectionPage from './settings/ConnectionPage';
import GeneralPage from './settings/GeneralPage';
import ImagesPage from './settings/ImagesPage';
import LimitsPage from './settings/LimitsPage';
import PersonasPage from './settings/PersonasPage';
import PromptPage from './settings/PromptPage';
import RegexPage from './settings/RegexPage';
import SamplingPage from './settings/SamplingPage';
import { AddonsContext } from './slots';
import { api, errorText } from './util';

interface Props {
  settings: Settings;
  onClose: () => void;
  onSaved: (settings: Settings) => void;
  onAddonsChanged: () => void;
}

const CORE_PAGES = [
  { id: 'general', label: 'General' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'connection', label: 'Model server' },
  { id: 'sampling', label: 'Sampling' },
  { id: 'prompt', label: 'Prompt' },
  { id: 'personas', label: 'Personas' },
  { id: 'regex', label: 'Regex' },
  { id: 'commands', label: 'Commands' },
  { id: 'images', label: 'Images' },
  { id: 'limits', label: 'Limits' },
  { id: 'addons', label: 'Addons' },
];

export default function SettingsDialog({ settings, onClose, onSaved, onAddonsChanged }: Props) {
  const addons = useContext(AddonsContext);
  const [draft, setDraft] = useState(settings);
  const [page, setPage] = useState('connection');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const [library, setLibrary] = useState('');
  const [error, setError] = useState('');
  const [coreLimits, setCoreLimits] = useState(() => limitValues(CORE_LIMIT_FIELDS, CORE_LIMIT_DEFAULTS, settings as unknown as Record<string, unknown>));
  const [addonLimits, setAddonLimits] = useState<Record<string, LimitValues>>(() =>
    Object.fromEntries(ADDON_LIMITS.map((entry) => [entry.addonId, limitValues(entry.fields, entry.defaults, settings.addonSettings[entry.addonId])])),
  );
  const [sampler, setSampler] = useState<Sampler>(() => cleanSampler(settings.sampler));
  const [presets, setPresets] = useState<Record<string, Sampler>>(() => settings.samplerPresets ?? {});

  const loadModels = () => void api.settings.listModels().then(setModels).catch(() => setModels([]));

  // biome-ignore lint/correctness/useExhaustiveDependencies: load once on open
  useEffect(() => {
    loadModels();
    void api.library.path().then(setLibrary);
  }, []);

  // The draft look shows at once; custom CSS waits for Save so a half-typed rule cannot hide the dialog.
  useEffect(() => applyAppearance({ ...draft.appearance, customCss: settings.appearance.customCss, allowRemoteCss: settings.appearance.allowRemoteCss }), [draft.appearance, settings.appearance]);
  useEffect(() => () => applyAppearance(settings.appearance), [settings.appearance]);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => setDraft((current) => ({ ...current, [key]: value }));
  const hasAddon = (id: string) => addons.some((addon) => addon.id === id);

  const persist = async () => {
    try {
      const addonSettings: Settings['addonSettings'] = {};
      // An addon's own controls save at once, so merge the limits into what is stored now, not what the dialog opened with.
      const stored = (await api.settings.get()).addonSettings;
      for (const entry of ADDON_LIMITS) {
        if (hasAddon(entry.addonId)) addonSettings[entry.addonId] = { ...stored[entry.addonId], ...readLimits(entry.fields, addonLimits[entry.addonId]) };
      }
      const saved = await api.settings.save({
        ...readLimits(CORE_LIMIT_FIELDS, coreLimits),
        addonSettings,
        appearance: draft.appearance,
        quickReplies: draft.quickReplies,
        hotkeys: draft.hotkeys,
        backend: draft.backend,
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
        promptLayout: draft.promptLayout,
        promptPresets: draft.promptPresets,
        personas: draft.personas,
        defaultPersonaId: draft.defaultPersonaId,
        personaByCharacter: draft.personaByCharacter,
        regexScripts: draft.regexScripts,
        imageUrl: draft.imageUrl,
        imageModel: draft.imageModel,
        imagePromptStyle: draft.imagePromptStyle,
        imagePromptCustom: draft.imagePromptCustom,
      });
      onSaved(saved);
      setError('');
      return true;
    } catch (failure) {
      setError(errorText(failure));
      return false;
    }
  };

  const addonPages = addons.filter((addon) => hasAddonPage(addon, limitsOf(addon.id))).map((addon) => ({ id: `addon:${addon.id}`, label: addon.name }));
  const pages = [...CORE_PAGES, ...addonPages];
  const current = pages.some((entry) => entry.id === page) ? page : 'addons';
  const addon = current.startsWith('addon:') ? addons.find((candidate) => `addon:${candidate.id}` === current) : undefined;
  const setLimit = (addonId: string) => (key: string, value: string) => setAddonLimits((all) => ({ ...all, [addonId]: { ...all[addonId], [key]: value } }));

  return (
    <Dialog title="Settings" onClose={onClose} wide className="settings-dialog">
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings pages">
          {pages.map((entry) => (
            <button key={entry.id} type="button" className={entry.id === current ? 'active' : ''} onClick={() => setPage(entry.id)}>
              {entry.label}
            </button>
          ))}
        </nav>
        <div className="settings-page">
          <div className="form">
            <h3 className="page-title">{pages.find((entry) => entry.id === current)?.label}</h3>
            {current === 'general' && <GeneralPage draft={draft} set={set} library={library} />}
            {current === 'appearance' && <AppearancePage appearance={draft.appearance} onChange={(next) => set('appearance', next)} />}
            {current === 'connection' && (
              <ConnectionPage
                draft={draft}
                setDraft={setDraft}
                set={set}
                models={models}
                test={test}
                onClearModels={() => {
                  setModels([]);
                  setTest(null);
                }}
                onSaveAndTest={async () => {
                  if (await persist()) {
                    setTest(await api.settings.testConnection());
                    loadModels();
                  }
                }}
              />
            )}
            {current === 'sampling' && <SamplingPage sampler={sampler} onSampler={setSampler} presets={presets} onPresets={setPresets} />}
            {current === 'prompt' && <PromptPage layout={draft.promptLayout ?? EMPTY_LAYOUT} presets={draft.promptPresets ?? {}} onLayout={(next) => set('promptLayout', next)} onPresets={(next) => set('promptPresets', next)} />}
            {current === 'personas' && <PersonasPage personas={draft.personas ?? []} defaultId={draft.defaultPersonaId ?? ''} locks={draft.personaByCharacter ?? {}} onChange={(next) => setDraft((old) => ({ ...old, ...next }))} />}
            {current === 'regex' && <RegexPage scripts={draft.regexScripts ?? []} onScripts={(next) => set('regexScripts', next)} />}
            {current === 'commands' && <CommandsPage sets={draft.quickReplies ?? []} hotkeys={draft.hotkeys ?? {}} onSets={(next) => set('quickReplies', next)} onHotkeys={(next) => set('hotkeys', next)} />}
            {current === 'images' && <ImagesPage draft={draft} set={set} setDraft={setDraft} persist={persist} />}
            {current === 'limits' && <LimitsPage draft={draft} set={set} values={coreLimits} onChange={(key, value) => setCoreLimits((all) => ({ ...all, [key]: value }))} />}
            {current === 'addons' && <AddonsPage onChanged={onAddonsChanged} onOpen={(id) => setPage(`addon:${id}`)} />}
            {addon && <AddonPage addon={addon} limits={limitsOf(addon.id)} values={addonLimits[addon.id] ?? {}} onChange={setLimit(addon.id)} />}
          </div>
          <div className="settings-footer">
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
        </div>
      </div>
    </Dialog>
  );
}
