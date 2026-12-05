import { type BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, nativeImage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type {
  Character,
  ConnectionTest,
  DumpPreview,
  ImportMode,
  ImportResult,
  LibraryStatus,
  ListedMessage,
  NewCharacter,
  Settings,
} from '../shared/types';
import type { AddonHost } from './addons/host';
import type { ChatService } from './core/chat';
import type { ContextInfo } from './core/context';
import { backupDb, backupDirFor, pruneBackups } from './core/db';
import type { WriteFailures } from './core/failures';
import { databaseFile } from './core/openLibrary';
import { stamp, writeFileVerified } from './core/storage';
import { exportDumpBuffer, importDump, type ParsedDump, parseDumpBuffer, previewDump } from './core/dump';
import { buildImageRequest } from '../shared/imagePrompt';
import { userNameFor } from '../shared/names';
import { listModels } from './core/llm';
import { generateSwarmImage, listSwarmModels } from './core/swarm';
import type { SettingsService } from './core/settings';
import type { Store } from './core/store';

export interface IpcDeps {
  window: () => BrowserWindow | null;
  store: Store;
  settings: SettingsService;
  context: ContextInfo;
  host: AddonHost;
  chat: ChatService;
  failures: WriteFailures;
  status: () => LibraryStatus;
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
  const { store, settings, context, host, chat, failures } = deps;
  let pending: { dump: ParsedDump; fileName: string } | null = null;

  const emit = (channel: string, payload: unknown) => {
    const win = deps.window();
    if (win && !win.isDestroyed()) win.webContents.send(`ev:${channel}`, payload);
  };

  const writable = () => {
    const status = deps.status();
    if (status.readOnly) throw new Error(`The library is read-only (${status.reason ?? 'opened read-only'}). Changes cannot be saved.`);
  };
  // A write that fails for storage reasons is remembered under `key`, so the window can show it and offer a retry.
  const write = <T>(key: string, label: string, fn: () => T, retained?: { messageId: number; text: string }): T => {
    writable();
    return failures.guard(key, label, fn, retained);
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
    const saved = write('settings', 'Settings', () => settings.save(patch as Partial<Settings>));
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

  handle('images:models', () => listSwarmModels(settings.get().imageUrl));
  handle('images:test', async (): Promise<ConnectionTest> => {
    try {
      const names = await listSwarmModels(settings.get().imageUrl);
      return { ok: true, message: `Connected: ${names.length} image models`, contextLength: null };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error), contextLength: null };
    }
  });
  handle('images:generate', async (id, prompt) => {
    writable();
    const messageId = num(id);
    const tagPrompt = str(prompt).trim();
    const message = store.getMessage(messageId);
    if (!message) throw new Error('Message not found');
    const thread = store.getThread(message.threadId);
    const chatCharacter = thread ? store.getCharacter(thread.characterId) : undefined;
    // As on Perchance, user and narrator messages use the chat's character for the image style.
    const speaker = message.characterId >= 0 ? (store.getCharacter(message.characterId) ?? chatCharacter) : chatCharacter;
    if (!thread || !chatCharacter || !speaker) throw new Error('The chat or character is missing');
    const config = settings.get();
    const request = buildImageRequest(tagPrompt, {
      characterName: chatCharacter.name,
      userName: userNameFor(thread, chatCharacter, config.userName),
      prefix: speaker.imagePromptPrefix ?? '',
      suffix: speaker.imagePromptSuffix ?? '',
      triggers: speaker.imagePromptTriggers ?? '',
    });
    const image = await generateSwarmImage({ url: config.imageUrl, model: config.imageModel }, request);
    const jpeg = nativeImage.createFromBuffer(image.bytes).toJPEG(90);
    const dataUrl = `data:${jpeg.length ? 'image/jpeg' : image.mime};base64,${(jpeg.length ? jpeg : image.bytes).toString('base64')}`;
    write(`message-image:${messageId}`, 'Saving a generated image', () => {
      const current = store.getMessage(messageId);
      if (!current) return;
      const data = (current.customData && typeof current.customData === 'object' ? current.customData : {}) as Record<string, unknown>;
      const saved = (data.__savedImages && typeof data.__savedImages === 'object' ? data.__savedImages : {}) as Record<string, unknown>;
      current.customData = { ...data, __savedImages: { ...saved, [tagPrompt]: { dataUrl } } };
      store.saveMessage(current);
    });
    emit('thread-changed', message.threadId);
  });

  handle('library:path', () => deps.libraryPath);
  handle('library:status', () => deps.status());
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
    writable();
    if (mode === 'replace' && store.hasData()) {
      const directory = backupDirFor(databaseFile(deps.libraryPath));
      try {
        backupDb(store.db, directory, `before-import-${stamp()}`);
        pruneBackups(directory, 'before-import-', 3);
      } catch (error) {
        throw new Error(`The library could not be backed up first, so nothing was replaced: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const picked = pending.dump;
    const result = write('import', 'Import', () => importDump(store, picked, mode as ImportMode));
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
    writeFileVerified(chosen.filePath, exportDumpBuffer(store, chosen.filePath.endsWith('.gz')));
    return chosen.filePath;
  });

  handle('characters:list', () => store.listCharacters());
  handle('characters:get', (id) => store.getCharacter(num(id)) ?? null);
  handle('characters:create', (input) => {
    const created = write('character:new', 'New character', () => store.createCharacter(input as NewCharacter));
    emit('library-changed', null);
    return created;
  });
  handle('characters:save', (incoming) => {
    const next = incoming as Character;
    const existing = store.getCharacter(num(next.id));
    if (!existing) throw new Error('Character not found');
    write(`character:${existing.id}`, `Character "${existing.name}"`, () => store.saveCharacter({ ...existing, ...next, id: existing.id }));
    emit('library-changed', null);
  });
  handle('characters:delete', (id) => {
    const characterId = num(id);
    write(`character:${characterId}`, 'Deleting a character', () => store.deleteCharacter(characterId));
    emit('library-changed', null);
  });

  handle('threads:list', (characterId) => store.listThreads(num(characterId)));
  handle('threads:listAll', () => store.listAllThreads());
  handle('threads:get', (id) => store.getThread(num(id)) ?? null);
  handle('threads:create', (characterId, name) => {
    const thread = write('thread:new', 'New chat', () => store.createThread(num(characterId), typeof name === 'string' ? name : undefined));
    emit('library-changed', null);
    return thread;
  });
  handle('threads:rename', (id, name) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    thread.name = str(name).trim() || thread.name;
    write(`thread:${thread.id}`, `Renaming a chat`, () => store.saveThread(thread));
    emit('library-changed', null);
  });
  handle('threads:delete', (id) => {
    const threadId = num(id);
    chat.stop(threadId);
    write(`thread:${threadId}`, 'Deleting a chat', () => store.deleteThread(threadId));
    emit('library-changed', null);
  });

  handle('messages:list', (threadId) =>
    store.listMessages(num(threadId)).map((message): ListedMessage => {
      const text = failures.pendingText(message.id);
      return text === null ? message : { ...message, message: text, unsaved: true };
    }),
  );
  handle('messages:edit', (id, text) => {
    const message = store.getMessage(num(id));
    if (!message) throw new Error('Message not found');
    const edited = str(text);
    write(
      `message:${message.id}`,
      'Edit of a message',
      () => {
        const current = store.getMessage(message.id);
        if (!current) return;
        current.message = edited;
        store.saveMessage(current);
      },
      { messageId: message.id, text: edited },
    );
    emit('thread-changed', message.threadId);
  });
  handle('messages:delete', (id) => {
    const message = store.getMessage(num(id));
    if (!message) return;
    write(`message-delete:${message.id}`, 'Deleting a message', () => store.deleteMessage(message.id));
    failures.clear(`message:${message.id}`);
    emit('thread-changed', message.threadId);
    emit('library-changed', null);
  });
  handle('messages:swipe', (id, direction) => {
    const messageId = num(id);
    write(`message-swipe:${messageId}`, 'Switching a reply version', () => chat.swipe(messageId, num(direction) < 0 ? -1 : 1));
  });

  handle('chat:send', (threadId, text) => {
    writable();
    return chat.send(num(threadId), str(text));
  });
  handle('chat:regenerate', (threadId, mode) => {
    writable();
    return chat.regenerate(num(threadId), mode === 'retry' ? 'retry' : 'reply');
  });
  handle('chat:stop', (threadId) => chat.stop(num(threadId)));
  handle('chat:is-generating', (threadId) => chat.isGenerating(num(threadId)));

  handle('addons:list', () => host.list());
  handle('addons:set-enabled', (id, enabled) => {
    host.setEnabled(str(id), enabled === true);
  });
  handle('addons:call', (id, verb, args) => host.call(str(id), str(verb), args));
  handle('addons:errors', () => host.errors());
  handle('jobs:list', () => host.jobs.list());

  handle('failures:list', () => failures.list());
  handle('failures:retry', (id) => {
    failures.retry(num(id));
    emit('library-changed', null);
  });
  handle('failures:dismiss', (id) => failures.dismiss(num(id)));

  return emit;
}
