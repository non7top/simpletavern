import { type BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Character,
  ConnectionTest,
  DumpPreview,
  ImportMode,
  ImportResult,
  NewCharacter,
  Settings,
} from '../shared/types';
import type { AddonHost } from './addons/host';
import type { ChatService } from './core/chat';
import type { ContextInfo } from './core/context';
import { exportDumpBuffer, importDump, type ParsedDump, parseDumpBuffer, previewDump } from './core/dump';
import { listModels } from './core/llm';
import type { SettingsService } from './core/settings';
import type { Store } from './core/store';

export interface IpcDeps {
  window: () => BrowserWindow | null;
  store: Store;
  settings: SettingsService;
  context: ContextInfo;
  host: AddonHost;
  chat: ChatService;
  libraryPath: string;
  chooseLibrary: () => Promise<void>;
}

const num = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Expected a number');
  return value;
};
const str = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Expected text');
  return value;
};

export function registerIpc(deps: IpcDeps): (channel: string, payload: unknown) => void {
  const { store, settings, context, host, chat } = deps;
  let pending: { dump: ParsedDump; fileName: string } | null = null;

  const emit = (channel: string, payload: unknown) => {
    const win = deps.window();
    if (win && !win.isDestroyed()) win.webContents.send(`ev:${channel}`, payload);
  };

  // Only the app window may call in; other web contents (the Perchance page) never get a handler.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      if (event.sender !== deps.window()?.webContents) throw new Error('Not allowed');
      return fn(...args);
    });
  };

  handle('settings:get', () => settings.get());
  handle('settings:save', (patch) => {
    const saved = settings.save(patch as Partial<Settings>);
    context.forget();
    return saved;
  });
  handle('settings:models', async () => {
    context.forget();
    return context.models();
  });
  handle('settings:test', async (): Promise<ConnectionTest> => {
    context.forget();
    try {
      const models = await listModels(context.config());
      const chosen = models.find((model) => model.key === settings.get().model);
      const contextLength = chosen?.contextLength ?? null;
      const loaded = models.filter((model) => model.loaded).length;
      return { ok: true, message: `Connected: ${models.length} models, ${loaded} loaded`, contextLength };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), contextLength: null };
    }
  });

  handle('library:path', () => deps.libraryPath);
  handle('library:choose', () => deps.chooseLibrary());

  handle('dump:pick', async (): Promise<DumpPreview | null> => {
    const win = deps.window();
    const options = {
      title: 'Import a Perchance export',
      properties: ['openFile' as const],
      filters: [{ name: 'Perchance export', extensions: ['gz', 'json'] }],
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (picked.canceled || !picked.filePaths[0]) return null;
    const file = picked.filePaths[0];
    const dump = parseDumpBuffer(fs.readFileSync(file));
    pending = { dump, fileName: path.basename(file) };
    return previewDump(dump, pending.fileName, store.hasData());
  });
  handle('dump:apply', (mode): ImportResult => {
    if (!pending) throw new Error('No export was picked');
    if (mode !== 'merge' && mode !== 'replace') throw new Error('Unknown import mode');
    const result = importDump(store, pending.dump, mode as ImportMode);
    pending = null;
    emit('library-changed', null);
    return result;
  });
  handle('dump:export', async (): Promise<string | null> => {
    const win = deps.window();
    const options = {
      title: 'Export a Perchance export',
      defaultPath: `perchance-characters-export-${new Date().toISOString().slice(0, 10)}.json.gz`,
      filters: [{ name: 'Perchance export', extensions: ['gz', 'json'] }],
    };
    const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return null;
    fs.writeFileSync(chosen.filePath, exportDumpBuffer(store, chosen.filePath.endsWith('.gz')));
    return chosen.filePath;
  });

  handle('characters:list', () => store.listCharacters());
  handle('characters:get', (id) => store.getCharacter(num(id)) ?? null);
  handle('characters:create', (input) => {
    const created = store.createCharacter(input as NewCharacter);
    emit('library-changed', null);
    return created;
  });
  handle('characters:save', (incoming) => {
    const next = incoming as Character;
    const existing = store.getCharacter(num(next.id));
    if (!existing) throw new Error('Character not found');
    store.saveCharacter({ ...existing, ...next, id: existing.id });
    emit('library-changed', null);
  });
  handle('characters:delete', (id) => {
    store.deleteCharacter(num(id));
    emit('library-changed', null);
  });

  handle('threads:list', (characterId) => store.listThreads(num(characterId)));
  handle('threads:listAll', () => store.listAllThreads());
  handle('threads:get', (id) => store.getThread(num(id)) ?? null);
  handle('threads:create', (characterId, name) => {
    const thread = store.createThread(num(characterId), typeof name === 'string' ? name : undefined);
    emit('library-changed', null);
    return thread;
  });
  handle('threads:rename', (id, name) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    thread.name = str(name).trim() || thread.name;
    store.saveThread(thread);
    emit('library-changed', null);
  });
  handle('threads:delete', (id) => {
    chat.stop(num(id));
    store.deleteThread(num(id));
    emit('library-changed', null);
  });

  handle('messages:list', (threadId) => store.listMessages(num(threadId)));
  handle('messages:edit', (id, text) => {
    const message = store.getMessage(num(id));
    if (!message) throw new Error('Message not found');
    message.message = str(text);
    store.saveMessage(message);
    emit('thread-changed', message.threadId);
  });
  handle('messages:delete', (id) => {
    const message = store.getMessage(num(id));
    if (!message) return;
    store.deleteMessage(message.id);
    emit('thread-changed', message.threadId);
    emit('library-changed', null);
  });
  handle('messages:swipe', (id, direction) => chat.swipe(num(id), num(direction) < 0 ? -1 : 1));

  handle('chat:send', (threadId, text) => chat.send(num(threadId), str(text)));
  handle('chat:regenerate', (threadId) => chat.regenerate(num(threadId)));
  handle('chat:stop', (threadId) => chat.stop(num(threadId)));
  handle('chat:is-generating', (threadId) => chat.isGenerating(num(threadId)));

  handle('addons:list', () => host.list());
  handle('addons:set-enabled', (id, enabled) => {
    host.setEnabled(str(id), enabled === true);
  });
  handle('addons:call', (id, verb, args) => host.call(str(id), str(verb), args));
  handle('addons:errors', () => host.errors());
  handle('jobs:list', () => host.jobs.list());

  return emit;
}
