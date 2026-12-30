import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { SimpletavernApi } from './shared/types';

const call =
  (channel: string) =>
  (...args: unknown[]) =>
    ipcRenderer.invoke(channel, ...args);

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(`ev:${channel}`, handler);
  return () => ipcRenderer.removeListener(`ev:${channel}`, handler);
}

const api: SimpletavernApi = {
  settings: {
    get: call('settings:get'),
    save: call('settings:save'),
    listModels: call('settings:models'),
    testConnection: call('settings:test'),
  },
  welcome: { get: call('welcome:get'), dismiss: call('welcome:dismiss'), quickChat: call('welcome:quick-chat') },
  library: { path: call('library:path'), status: call('library:status'), choose: call('library:choose') },
  dump: { pick: call('dump:pick'), apply: call('dump:apply'), export: call('dump:export') },
  images: { generate: call('images:generate'), recommend: call('images:recommend'), keep: call('images:keep'), remove: call('images:remove'), save: call('images:save'), models: call('images:models'), test: call('images:test') },
  themes: { list: call('themes:list'), save: call('themes:save'), openFolder: call('themes:open-folder') },
  replay: { run: call('replay:run'), stop: call('replay:stop'), saveReport: call('replay:save-report') },
  characters: {
    list: call('characters:list'),
    get: call('characters:get'),
    create: call('characters:create'),
    importLink: call('characters:import-link'),
    importCard: call('characters:import-card'),
    exportCard: call('characters:export-card'),
    update: call('characters:update'),
    deleteMany: call('characters:delete-many'),
    duplicate: call('characters:duplicate'),
    exportMany: call('characters:export-many'),
    save: call('characters:save'),
    delete: call('characters:delete'),
    generateDescription: call('characters:generate-description'),
    generateImage: call('characters:generate-image'),
  },
  threads: {
    list: call('threads:list'),
    listAll: call('threads:listAll'),
    get: call('threads:get'),
    create: call('threads:create'),
    rename: call('threads:rename'),
    branch: call('threads:branch'),
    setCheckpoint: call('threads:set-checkpoint'),
    setShortcuts: call('threads:set-shortcuts'),
    setPersona: call('threads:set-persona'),
    setVariables: call('threads:set-variables'),
    setAuthorsNote: call('threads:set-authors-note'),
    setPersonaId: call('threads:set-persona-id'),
    setPromptPreset: call('threads:set-prompt-preset'),
    setGroup: call('threads:set-group'),
    setTools: call('threads:set-tools'),
    exportReplay: call('threads:export-replay'),
    search: call('threads:search'),
    exportChat: call('threads:export-chat'),
    importChat: call('threads:import-chat'),
    delete: call('threads:delete'),
  },
  regex: {
    test: call('regex:test'),
  },
  messages: {
    list: call('messages:list'),
    edit: call('messages:edit'),
    delete: call('messages:delete'),
    swipe: call('messages:swipe'),
    attachment: call('messages:attachment'),
  },
  chat: {
    send: call('chat:send'),
    regenerate: call('chat:regenerate'),
    stop: call('chat:stop'),
    continueMessage: call('chat:continue'),
    autoRun: call('chat:auto-run'),
    isGenerating: call('chat:is-generating'),
    contextUsage: call('chat:context-usage'),
  },
  addons: {
    list: call('addons:list'),
    setEnabled: call('addons:set-enabled'),
    call: call('addons:call'),
    errors: call('addons:errors'),
  },
  jobs: { list: call('jobs:list') },
  failures: { list: call('failures:list'), retry: call('failures:retry'), dismiss: call('failures:dismiss') },
  on: {
    stream: (callback) => subscribe('stream', callback),
    threadChanged: (callback) => subscribe('thread-changed', callback),
    libraryChanged: (callback) => subscribe('library-changed', callback),
    replayTurn: (callback) => subscribe('replay-turn', callback),
    menu: (callback) => subscribe('menu', callback),
    jobs: (callback) => subscribe('jobs', callback),
    addonProgress: (callback) => subscribe('addon-progress', callback),
    addonEvent: (callback) => subscribe('addon-event', callback),
    failures: (callback) => subscribe('failures', callback),
  },
};

contextBridge.exposeInMainWorld('simpletavern', api);
