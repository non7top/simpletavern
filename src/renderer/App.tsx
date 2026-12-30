import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AddonInfo,
  Character,
  CharacterSummary,
  DumpPreview,
  ImportResult,
  JobInfo,
  LibraryStatus,
  NewChatOptions,
  Settings,
  Thread,
  ThreadSummary,
  WelcomeState,
  WriteFailure,
} from '../shared/types';
import { applyAppearance } from './appearance';
import Banners from './Banners';
import CharacterDialog from './CharacterDialog';
import ChatView from './ChatView';
import FirstRunPanel from './FirstRunPanel';
import ImportDialog from './ImportDialog';
import LinkImportDialog from './LinkImportDialog';
import SettingsDialog from './SettingsDialog';
import Sidebar, { type Tab } from './Sidebar';
import { bus } from './bus';
import { AddonsContext, Slot } from './slots';
import { api, errorText } from './util';

const loadId = (key: string): number | null => {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : null;
};
const saveId = (key: string, value: number | null) => (value === null ? localStorage.removeItem(key) : localStorage.setItem(key, String(value)));

export default function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [addons, setAddons] = useState<AddonInfo[]>([]);
  const [characters, setCharacters] = useState<CharacterSummary[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [characterId, setCharacterId] = useState<number | null>(() => loadId('characterId'));
  const [threadId, setThreadId] = useState<number | null>(() => loadId('threadId'));
  const [character, setCharacter] = useState<Character | null>(null);
  const [allCharacters, setAllCharacters] = useState<Map<number, Character>>(new Map());
  const [thread, setThread] = useState<Thread | null>(null);
  const [jobs, setJobs] = useState<JobInfo[]>([]);
  const [library, setLibrary] = useState<LibraryStatus | null>(null);
  const [failures, setFailures] = useState<WriteFailure[]>([]);
  const [dialog, setDialog] = useState<'settings' | 'character' | 'link' | null>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [preview, setPreview] = useState<DumpPreview | null>(null);
  const [notice, setNotice] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [loreLookup, setLoreLookup] = useState(false);
  const [indexOpen, setIndexOpen] = useState(false);
  const [welcome, setWelcome] = useState<WelcomeState | null>(null);
  const [jumpTo, setJumpTo] = useState<number | null>(null);
  const jumped = useCallback(() => setJumpTo(null), []);

  const [tab, setTab] = useState<Tab>(() => {
    const saved = localStorage.getItem('sidebarTab');
    return saved === 'chats' || saved === 'lore' ? saved : 'characters';
  });
  // The character open in the main panel; 'new' is an empty form.
  const [editor, setEditor] = useState<number | 'new' | null>(null);

  const say = useCallback((text: string) => setNotice(text), []);

  const openTab = (next: Tab) => {
    setTab(next);
    localStorage.setItem('sidebarTab', next);
    if (next !== 'characters') setEditor(null);
  };

  const goToChats = (id: number) => {
    setEditor(null);
    selectCharacter(id);
    openTab('chats');
  };

  const loadCharacters = useCallback(async () => {
    const list = await api.characters.list();
    setCharacters(list);
    const loaded = await Promise.all(list.map((entry) => api.characters.get(entry.id)));
    setAllCharacters(new Map(loaded.flatMap((entry) => (entry ? [[entry.id, entry] as const] : []))));
  }, []);

  const loadThreads = useCallback(async () => setThreads(await api.threads.listAll()), []);

  const loadAddons = useCallback(async () => setAddons(await api.addons.list()), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: subscribe once
  useEffect(() => {
    void api.settings.get().then(setSettings);
    void loadAddons();
    void loadCharacters();
    void loadThreads();
    void api.jobs.list().then(setJobs);
    void api.library.status().then(setLibrary);
    void api.failures.list().then(setFailures);
    const offJobs = api.on.jobs(setJobs);
    const offFailures = api.on.failures((list) => {
      setFailures(list);
      void api.library.status().then(setLibrary);
    });
    const offLibrary = api.on.libraryChanged(() => {
      void api.library.status().then(setLibrary);
      void loadCharacters();
      void loadThreads();
      setRefreshKey((value) => value + 1);
    });
    const offMenu = api.on.menu((command) => {
      if (command === 'import') void startImport();
      else if (command === 'export') void startExport();
      else if (command === 'settings') setDialog('settings');
      else if (command === 'reload-settings') void api.settings.get().then(setSettings);
      else if (command === 'index') setIndexOpen(true);
      else setLoreLookup(true);
    });
    return () => {
      offJobs();
      offFailures();
      offLibrary();
      offMenu();
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed list can mean the assistant is gone
  useEffect(() => void api.welcome.get().then(setWelcome), [characters]);

  // While the panel is pending and nothing is open, the assistant's chat is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: closing that chat must not reopen it
  useEffect(() => {
    if (!welcome?.panel || !welcome.assistant || characterId !== null || threadId !== null) return;
    setCharacterId(welcome.assistant.characterId);
    setThreadId(welcome.assistant.threadId);
  }, [welcome?.panel, welcome?.assistant?.threadId]);

  useEffect(() => {
    document.documentElement.classList.toggle('hide-images', settings?.hideImages === true);
  }, [settings?.hideImages]);

  useEffect(() => {
    if (settings) applyAppearance(settings.appearance);
  }, [settings]);

  useEffect(() => {
    saveId('characterId', characterId);
    setCharacter(characterId === null ? null : (allCharacters.get(characterId) ?? null));
  }, [characterId, allCharacters]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refreshKey reloads the thread after an import
  useEffect(() => {
    saveId('threadId', threadId);
    if (threadId === null) return setThread(null);
    void api.threads.get(threadId).then(setThread);
  }, [threadId, refreshKey]);

  useEffect(() => api.on.addonEvent((event) => bus.emit(event.name, event.payload)), []);

  useEffect(() => bus.emit('ui:thread-opened', { threadId }), [threadId]);

  useEffect(
    () =>
      api.on.threadChanged((id) => {
        void loadThreads();
        if (id === threadId) void api.threads.get(id).then(setThread);
      }),
    [loadThreads, threadId],
  );

  const startImport = async () => {
    try {
      const picked = await api.dump.pick();
      if (picked) setPreview(picked);
    } catch (error) {
      say(errorText(error));
    }
  };

  const startExport = async () => {
    try {
      const path = await api.dump.export();
      if (path) say(`Exported to ${path}`);
    } catch (error) {
      say(errorText(error));
    }
  };

  const finishImport = (result: ImportResult) => {
    setPreview(null);
    say(
      `Imported ${result.characters} characters, ${result.threads} chats, ${result.messages} messages.${result.warnings.length ? ` ${result.warnings.length} warnings.` : ''}`,
    );
    void loadCharacters();
    setCharacterId(null);
    setThreadId(null);
  };

  const selectCharacter = (id: number) => {
    setCharacterId(id);
    setThreadId(null);
    void api.threads.list(id).then((list) => {
      if (list[0]) setThreadId(list[0].id);
    });
  };

  const newThread = async (id: number, options?: NewChatOptions) => {
    const created = await api.threads.create(id, undefined, options);
    await loadThreads();
    await loadCharacters();
    setCharacterId(created.characterId);
    setThreadId(created.id);
  };

  const startQuickChat = async () => {
    const created = await api.welcome.quickChat();
    await loadThreads();
    await loadCharacters();
    setCharacterId(created.characterId);
    setThreadId(created.id);
  };

  const dismissWelcome = () =>
    void api.welcome
      .dismiss()
      .then(() => api.welcome.get())
      .then(setWelcome)
      .catch((error) => say(errorText(error)));

  const charactersById = useMemo(() => allCharacters, [allCharacters]);

  useEffect(() => {
    if (!loreLookup || addons.length === 0 || addons.some((addon) => addon.id === 'lookup' && addon.enabled && addon.available)) return;
    setLoreLookup(false);
    say('Turn on the Lore lookup addon in Settings first.');
  }, [loreLookup, addons, say]);

  useEffect(() => {
    if (!indexOpen || addons.length === 0 || addons.some((addon) => addon.id === 'embeddings' && addon.enabled && addon.available)) return;
    setIndexOpen(false);
    say('Turn on the Embeddings addon in Settings first.');
  }, [indexOpen, addons, say]);

  if (!settings) return <div className="splash">Loading...</div>;

  return (
    <AddonsContext.Provider value={addons}>
      <div className="app">
        <Sidebar
          characters={characters}
          threads={threads}
          characterId={characterId}
          threadId={threadId}
          jobs={jobs}
          tab={tab}
          onTab={openTab}
          editingId={typeof editor === 'number' ? editor : null}
          onOpenCharacter={(id) => {
            setEditor(id);
            openTab('characters');
          }}
          onSelectThread={(id, owner, messageId) => {
            setCharacterId(owner);
            setThreadId(id);
            setJumpTo(messageId ?? null);
          }}
          onImportChat={(id) =>
            void api.threads
              .importChat(id)
              .then(async (imported) => {
                if (!imported) return;
                await loadThreads();
                await loadCharacters();
                setCharacterId(imported.characterId);
                setThreadId(imported.id);
                say(`Imported ${imported.name}.`);
              })
              .catch((error) => say(errorText(error)))
          }
          onCharactersDeleted={(ids) => {
            if (characterId !== null && ids.includes(characterId)) {
              setCharacterId(null);
              setThreadId(null);
            }
            if (typeof editor === 'number' && ids.includes(editor)) setEditor(null);
          }}
          onNewCharacter={() => {
            setEditor('new');
            openTab('characters');
          }}
          onImportLink={() => setDialog('link')}
          onImportCard={() =>
            void api.characters
              .importCard()
              .then(async (imported) => {
                if (!imported) return;
                say(`Imported ${imported.name}.`);
                await loadCharacters();
                selectCharacter(imported.id);
              })
              .catch((error) => say(errorText(error)))
          }
          onEditCharacter={(id) => {
            setEditing(id);
            setDialog('character');
          }}
          onNewThread={(id, options) => void newThread(id, options).catch((error) => say(errorText(error)))}
          onRenameThread={(id, name) => void api.threads.rename(id, name).then(() => loadThreads())}
          onDeleteThread={(id) =>
            void api.threads.delete(id).then(async () => {
              if (id === threadId) setThreadId(null);
              await loadThreads();
              await loadCharacters();
            })
          }
        />
        <main className="main">
          <Banners status={library} failures={failures} onNotice={say} />
          {welcome?.panel && <FirstRunPanel settings={settings} onSettings={setSettings} onDone={dismissWelcome} />}
          {editor !== null ? (
            <CharacterDialog
              key={editor}
              inline
              characterId={editor === 'new' ? null : editor}
              onClose={() => setEditor(null)}
              onSaved={(id) => {
                say('Saved.');
                void loadCharacters().then(() => setEditor(id));
              }}
              onDeleted={() => {
                setEditor(null);
                void loadCharacters();
                void loadThreads();
                setCharacterId(null);
                setThreadId(null);
              }}
              onGoToChats={editor === 'new' ? undefined : () => goToChats(editor)}
            />
          ) : thread ? (
            <ChatView key={thread.id} thread={thread} character={character} characters={charactersById} settings={settings} onSettings={setSettings} refreshKey={refreshKey} onNotice={say} jumpTo={jumpTo} onJumped={jumped} onBranched={(created) => void loadThreads().then(() => { setCharacterId(created.characterId); setThreadId(created.id); })} />
          ) : (
            <div className="welcome">
              <h1>simpletavern</h1>
              <p className="hint">
                {characters.every((entry) => entry.hidden)
                  ? 'Import a Perchance export, create a character or start a narrator-only chat on the Chats tab.'
                  : characterId === null
                    ? 'Pick a character on the left.'
                    : 'Pick a chat, or start a new one.'}
              </p>
              {welcome?.assistant && (
                <p>
                  <button type="button" className="btn-primary" onClick={() => void startQuickChat().catch((error) => say(errorText(error)))}>
                    Quick chat with the assistant
                  </button>
                </p>
              )}
              {!settings.model && !welcome?.panel && <p className="hint">Open Settings to set the model server address and a model.</p>}
            </div>
          )}
        </main>
        {notice && (
          <div className="toast" role="status">
            {notice}
            <button type="button" className="btn-plain" onClick={() => setNotice('')}>
              Close
            </button>
          </div>
        )}
        {loreLookup && <Slot name="tools.dialog" addonId="lookup" props={{ threadId, onClose: () => setLoreLookup(false) }} />}
        {indexOpen && <Slot name="tools.dialog" addonId="embeddings" props={{ threadId, onClose: () => setIndexOpen(false) }} />}
        {preview && <ImportDialog preview={preview} onClose={() => setPreview(null)} onDone={finishImport} />}
        {dialog === 'settings' && (
          <SettingsDialog
            settings={settings}
            onClose={() => setDialog(null)}
            onSaved={setSettings}
            onAddonsChanged={() => void loadAddons()}
          />
        )}
        {dialog === 'link' && (
          <LinkImportDialog
            onClose={() => setDialog(null)}
            onDone={(imported) => {
              setDialog(null);
              say(`Imported ${imported.name}.`);
              void loadCharacters().then(() => selectCharacter(imported.id));
            }}
          />
        )}
        {dialog === 'character' && (
          <CharacterDialog
            characterId={editing}
            onClose={() => setDialog(null)}
            onSaved={(id) => {
              setDialog(null);
              void loadCharacters().then(() => setCharacterId(id));
            }}
            onDeleted={() => {
              setDialog(null);
              setCharacterId(null);
              setThreadId(null);
              void loadCharacters();
            }}
          />
        )}
      </div>
    </AddonsContext.Provider>
  );
}
