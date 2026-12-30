import { type BrowserWindow, dialog, ipcMain, type IpcMainInvokeEvent, nativeImage, shell } from 'electron';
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
  Message,
  NewCharacter,
  Settings,
  Shortcut,
} from '../shared/types';
import type { AddonHost } from './addons/host';
import type { ChatService } from './core/chat';
import { listThemes, saveTheme, themesDir } from './core/themes';
import { exportChat, importChat, MAX_CHAT_FILE_BYTES, parseSillyTavernChat, searchMessages } from './core/chatFiles';
import { generateCharacterDescription } from './core/characterDescription';
import { generateCharacterImage } from './core/characterImage';
import { exportCard, loreForCharacter } from './core/cardExport';
import { createImportedCharacter } from './core/cardImport';
import { characterFromCardFile, MAX_CARD_FILE_BYTES } from './core/characterCard';
import { fetchSharedCharacter } from './core/perchanceLink';
import type { ContextInfo } from './core/context';
import { backupDb, backupDirFor, pruneBackups } from './core/db';
import type { WriteFailures } from './core/failures';
import { databaseFile } from './core/openLibrary';
import { stamp, writeFileVerified } from './core/storage';
import { exportDumpBuffer, importDump, type ParsedDump, parseDumpBuffer, previewDump } from './core/dump';
import { buildImageRequest, imagePromptsIn, removeImageTag } from '../shared/imagePrompt';
import { applyAuthorsNote, cleanNote } from '../shared/authorsNote';
import { applyGroup, cleanGroup } from '../shared/group';
import { applyChatPersona } from '../shared/chatPersona';
import { checkpointsOf } from '../shared/checkpoints';
import { cleanTags } from '../shared/characterLibrary';
import { attachmentsOf, newAttachments, withAttachments } from '../shared/attachments';
import { readVariables } from '../shared/macros';
import { userNameFor } from '../shared/names';
import { NO_PERSONA, withLibraryPersona } from '../shared/personas';
import { cleanScript } from '../shared/regexScripts';
import { runScript, withDisplayText } from './core/regexRun';
import { buildReplay } from '../shared/replayExport';
import { type ReplayResult, type ReplayRun, replayReport } from '../shared/replayReport';
import { runReplay } from './core/replay';
import { listModels } from './core/llm';
import { generateSwarmImage, listSwarmModels, recommendSwarmStyle } from './core/swarm';
import { imageInstructionFor, type ResolvedImageStyle } from '../shared/imageStyles';
import type { SettingsService } from './core/settings';
import type { Store } from './core/store';
import { dismissWelcome, hasUserData, quickChat, welcomeState } from './core/welcome';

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

// The avatar as PNG bytes (a card picture must be a PNG), or null when there is none or it is not an inline image.
function avatarAsPng(character: Character): Buffer | null {
  const match = /^data:image\/([a-z0-9.+-]+);base64,(.+)$/is.exec(character.avatar?.url ?? '');
  if (!match) return null;
  const bytes = Buffer.from(match[2], 'base64');
  if (match[1].toLowerCase() === 'png') return bytes;
  const image = nativeImage.createFromBuffer(bytes);
  return image.isEmpty() ? null : image.toPNG();
}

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
  const dataOf = (message: Message): Record<string, unknown> => (message.customData && typeof message.customData === 'object' ? (message.customData as Record<string, unknown>) : {});
  const mapOf = (data: Record<string, unknown>, key: string): Record<string, unknown> => (data[key] && typeof data[key] === 'object' ? (data[key] as Record<string, unknown>) : {});

  const toDataUrl = (image: { bytes: Buffer; mime: string }): string => {
    const jpeg = nativeImage.createFromBuffer(image.bytes).toJPEG(90);
    return `data:${jpeg.length ? 'image/jpeg' : image.mime};base64,${(jpeg.length ? jpeg : image.bytes).toString('base64')}`;
  };

  const drawImage = async (messageId: number, tagPrompt: string): Promise<void> => {
    writable();
    const existing = store.getMessage(messageId);
    if (existing && mapOf(dataOf(existing), '__keptImages')[tagPrompt]) throw new Error('This image is kept. Unlock it first to draw it again.');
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
      userName: userNameFor(withLibraryPersona(thread, config, (id) => store.getCharacter(id)), chatCharacter, config.userName),
      prefix: speaker.imagePromptPrefix ?? '',
      suffix: speaker.imagePromptSuffix ?? '',
      triggers: speaker.imagePromptTriggers ?? '',
    });
    const setDrawing = (on: boolean) => {
      write(`message-image:${messageId}`, 'Drawing an image', () => {
        const current = store.getMessage(messageId);
        if (!current) return;
        const data = dataOf(current);
        const { [tagPrompt]: _was, ...others } = mapOf(data, '__drawingImages');
        current.customData = { ...data, __drawingImages: on ? { ...others, [tagPrompt]: Date.now() } : others };
        store.saveMessage(current);
      });
      emit('thread-changed', message.threadId);
    };
    setDrawing(true);
    let image: Awaited<ReturnType<typeof generateSwarmImage>>;
    try {
      image = await generateSwarmImage({ url: config.imageUrl, model: config.imageModel }, request);
    } catch (error) {
      setDrawing(false);
      throw error;
    }
    const dataUrl = toDataUrl(image);
    write(`message-image:${messageId}`, 'Saving a generated image', () => {
      const current = store.getMessage(messageId);
      if (!current) return;
      const data = (current.customData && typeof current.customData === 'object' ? current.customData : {}) as Record<string, unknown>;
      const saved = (data.__savedImages && typeof data.__savedImages === 'object' ? data.__savedImages : {}) as Record<string, unknown>;
      const { [tagPrompt]: _was, ...drawing } = mapOf(data, '__drawingImages');
      const sent = { prompt: request.prompt, negative: request.negative, width: request.width, height: request.height, model: image.model };
      current.customData = { ...data, __savedImages: { ...saved, [tagPrompt]: { dataUrl } }, __imageRequests: { ...mapOf(data, '__imageRequests'), [tagPrompt]: sent }, __drawingImages: drawing };
      store.saveMessage(current);
    });
    emit('thread-changed', message.threadId);
  };
  chat.setImageDrawer(drawImage);
  chat.setToolConfirmer(async (request, signal) => {
    const win = deps.window();
    if (!win || win.isDestroyed()) return false;
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      title: 'Allow a tool?',
      message: `The model wants to use "${request.tool}" in the chat "${request.chatName}".`,
      detail: `${request.description}\n\n${request.arguments}`,
      buttons: ['Deny', 'Allow'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
      signal,
    });
    return response === 1 && !signal.aborted;
  });
  chat.setImageInstruction(async () => {
    const config = settings.get();
    let recommended: ResolvedImageStyle = 'natural';
    if (config.imagePromptStyle === 'auto') {
      try {
        recommended = (await recommendSwarmStyle({ url: config.imageUrl, model: config.imageModel })).style;
      } catch {
        // SwarmUI not answering: drawing will report it; the prompt is still written in the default style.
      }
    }
    return imageInstructionFor(config.imagePromptStyle, config.imagePromptCustom, recommended);
  });
  handle('images:recommend', (url, model) => recommendSwarmStyle({ url: str(url), model: str(model) }));
  handle('images:generate', (id, prompt) => drawImage(num(id), str(prompt).trim()));
  handle('images:keep', (id, prompt, kept) => {
    const messageId = num(id);
    const tagPrompt = str(prompt).trim();
    const message = store.getMessage(messageId);
    if (!message) throw new Error('Message not found');
    write(`message-image:${messageId}`, 'Keeping an image', () => {
      const current = store.getMessage(messageId);
      if (!current) return;
      const data = dataOf(current);
      const { [tagPrompt]: _was, ...others } = mapOf(data, '__keptImages');
      current.customData = { ...data, __keptImages: kept === true ? { ...others, [tagPrompt]: true } : others };
      store.saveMessage(current);
    });
    emit('thread-changed', message.threadId);
  });
  handle('images:remove', (id, prompt) => {
    const messageId = num(id);
    const tagPrompt = str(prompt).trim();
    const message = store.getMessage(messageId);
    if (!message) throw new Error('Message not found');
    write(`message-image:${messageId}`, 'Removing an image', () => {
      const current = store.getMessage(messageId);
      if (!current) return;
      current.message = removeImageTag(current.message ?? '', tagPrompt);
      const data = dataOf(current);
      const usedElsewhere = current.variants.some((variant) => typeof variant === 'string' && imagePromptsIn(variant).includes(tagPrompt));
      if (usedElsewhere) {
        current.customData = data;
      } else {
        const { [tagPrompt]: _image, ...saved } = mapOf(data, '__savedImages');
        const { [tagPrompt]: _kept, ...kept } = mapOf(data, '__keptImages');
        const { [tagPrompt]: _sent, ...requests } = mapOf(data, '__imageRequests');
        current.customData = { ...data, __savedImages: saved, __keptImages: kept, __imageRequests: requests };
      }
      store.saveMessage(current);
    });
    emit('thread-changed', message.threadId);
  });
  handle('images:save', async (id, prompt): Promise<string | null> => {
    const tagPrompt = str(prompt).trim();
    const message = store.getMessage(num(id));
    if (!message) throw new Error('Message not found');
    const dataUrl = (mapOf(dataOf(message), '__savedImages')[tagPrompt] as { dataUrl?: unknown } | undefined)?.dataUrl;
    const match = typeof dataUrl === 'string' ? dataUrl.match(/^data:image\/([a-z0-9.+-]+);base64,(.*)$/is) : null;
    if (!match) throw new Error('This image has not been drawn yet');
    const extension = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
    const name = `${tagPrompt.replace(/\s*\(img\d+:\d+\)$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'image'}.${extension}`;
    const win = deps.window();
    const options = { title: 'Save image', defaultPath: name, filters: [{ name: 'Image', extensions: [extension] }] };
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    fs.writeFileSync(picked.filePath, Buffer.from(match[2], 'base64'));
    return picked.filePath;
  });

  handle('welcome:get', () => {
    const state = welcomeState(store);
    return { ...state, panel: state.panel && !deps.status().readOnly };
  });
  handle('welcome:dismiss', () => write('welcome', 'First-run panel', () => dismissWelcome(store)));
  handle('welcome:quick-chat', () => {
    const thread = write('thread:new', 'New chat', () => quickChat(store));
    emit('library-changed', null);
    return thread;
  });

  handle('library:path', () => deps.libraryPath);
  handle('library:status', () => deps.status());
  handle('library:choose', () => deps.chooseLibrary());

  handle('themes:list', () => listThemes(deps.libraryPath));
  handle('themes:save', (theme) => {
    writable();
    return saveTheme(deps.libraryPath, theme);
  });
  handle('themes:open-folder', async () => {
    const dir = themesDir(deps.libraryPath);
    if (!deps.status().readOnly) fs.mkdirSync(dir, { recursive: true });
    const failure = await shell.openPath(dir);
    if (failure) throw new Error(failure);
  });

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
    return previewDump(dump, pending.fileName, hasUserData(store));
  });
  handle('dump:apply', (mode): ImportResult => {
    if (!pending) throw new Error('No export was picked');
    if (mode !== 'merge' && mode !== 'replace') throw new Error('Unknown import mode');
    writable();
    if (mode === 'replace' && hasUserData(store)) {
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
    host.publish('core:imported', { mode });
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
  handle('characters:import-link', async (link) => {
    const fields = await fetchSharedCharacter(str(link));
    const created = write('character:new', 'Imported character', () => store.createCharacter(fields));
    emit('library-changed', null);
    return created;
  });
  handle('characters:import-card', async () => {
    const win = deps.window();
    const options = {
      title: 'Import a character card',
      properties: ['openFile' as const],
      filters: [{ name: 'Character card', extensions: ['png', 'json'] }],
    };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return null;
    if (fs.statSync(file).size > MAX_CARD_FILE_BYTES) throw new Error('That file is too large to import.');
    const fields = characterFromCardFile(fs.readFileSync(file));
    const created = write('character:new', 'Imported character', () => createImportedCharacter(store, fields));
    emit('library-changed', null);
    return created;
  });
  handle('characters:export-card', async (id): Promise<string | null> => {
    const character = store.getCharacter(num(id));
    if (!character) throw new Error('Character not found');
    const slug = character.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'character';
    const options = {
      title: 'Export the character as a card',
      defaultPath: `${slug}.png`,
      filters: [
        { name: 'PNG card', extensions: ['png'] },
        { name: 'JSON card', extensions: ['json'] },
      ],
    };
    const win = deps.window();
    const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return null;
    const format = chosen.filePath.toLowerCase().endsWith('.json') ? 'json' : 'png';
    writeFileVerified(chosen.filePath, exportCard(character, loreForCharacter(store, character), format, format === 'png' ? avatarAsPng(character) : null));
    return chosen.filePath;
  });
  const idList = (raw: unknown): number[] => (Array.isArray(raw) ? [...new Set(raw.map((item) => num(item)))].slice(0, 5000) : []);
  handle('characters:update', (ids, raw) => {
    const change = (raw && typeof raw === 'object' ? raw : {}) as { addTags?: unknown; removeTags?: unknown; favorite?: unknown };
    write('characters:update', 'Updating characters', () =>
      store.updateCharacters(idList(ids), {
        addTags: cleanTags(change.addTags),
        removeTags: cleanTags(change.removeTags),
        ...(typeof change.favorite === 'boolean' ? { favorite: change.favorite } : {}),
      }),
    );
    emit('library-changed', null);
  });
  handle('characters:duplicate', (id) => {
    const copy = write('character:new', 'Duplicating a character', () => store.duplicateCharacter(num(id)));
    emit('library-changed', null);
    return copy;
  });
  handle('characters:delete-many', (ids) => {
    const list = idList(ids);
    write('characters:delete-many', 'Deleting characters', () => {
      for (const id of list) store.deleteCharacter(id);
    });
    emit('library-changed', null);
    return list.length;
  });
  handle('characters:export-many', async (ids): Promise<{ folder: string; count: number } | null> => {
    const characters = idList(ids).flatMap((id) => store.getCharacter(id) ?? []);
    if (characters.length === 0) return null;
    const options = { title: 'Export the characters as cards into a folder', properties: ['openDirectory' as const, 'createDirectory' as const] };
    const win = deps.window();
    const chosen = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const folder = chosen.filePaths[0];
    if (chosen.canceled || !folder) return null;
    for (const character of characters) {
      const slug = character.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'character';
      writeFileVerified(path.join(folder, `${slug}-${character.id}.png`), exportCard(character, loreForCharacter(store, character), 'png', avatarAsPng(character)));
    }
    return { folder, count: characters.length };
  });
  handle('characters:save', (incoming) => {
    const next = incoming as Character;
    const existing = store.getCharacter(num(next.id));
    if (!existing) throw new Error('Character not found');
    const merged: Character = { ...existing, ...next, id: existing.id };
    const tags = cleanTags(merged.tags);
    if (tags.length) merged.tags = tags;
    else delete merged.tags;
    write(`character:${existing.id}`, `Character "${existing.name}"`, () => store.saveCharacter(merged));
    emit('library-changed', null);
  });
  handle('characters:delete', (id) => {
    const characterId = num(id);
    write(`character:${characterId}`, 'Deleting a character', () => store.deleteCharacter(characterId));
    emit('library-changed', null);
  });
  handle('characters:generate-description', (raw) => {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    return generateCharacterDescription(
      { settings, context },
      {
        prompt: typeof input.prompt === 'string' ? input.prompt : '',
        instruction: typeof input.instruction === 'string' ? input.instruction : '',
        maxTokens: typeof input.maxTokens === 'number' ? input.maxTokens : undefined,
        name: typeof input.name === 'string' ? input.name : '',
        currentRole: typeof input.currentRole === 'string' ? input.currentRole : '',
      },
    );
  });
  handle('characters:generate-image', async (raw) => {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const image = await generateCharacterImage(
      { settings, context },
      {
        prompt: typeof input.prompt === 'string' ? input.prompt : '',
        instruction: typeof input.instruction === 'string' ? input.instruction : '',
        name: typeof input.name === 'string' ? input.name : '',
        currentRole: typeof input.currentRole === 'string' ? input.currentRole : '',
        shape: typeof input.shape === 'string' ? input.shape : '',
        prefix: typeof input.prefix === 'string' ? input.prefix : '',
        suffix: typeof input.suffix === 'string' ? input.suffix : '',
        triggers: typeof input.triggers === 'string' ? input.triggers : '',
      },
    );
    return { dataUrl: toDataUrl(image), prompt: image.prompt, model: image.model };
  });

  handle('threads:list', (characterId) => store.listThreads(num(characterId)));
  handle('threads:listAll', () => store.listAllThreads());
  handle('threads:get', (id) => store.getThread(num(id)) ?? null);
  handle('threads:create', (characterId, name, raw) => {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const thread = write('thread:new', 'New chat', () => {
      const narratorOnly = num(characterId) === 0;
      return store.createThread(narratorOnly ? store.narratorCharacter().id : num(characterId), typeof name === 'string' ? name : undefined, Date.now(), {
        withoutUser: input.withoutUser === true,
        withoutCharacter: narratorOnly || input.withoutCharacter === true,
      });
    });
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
  handle('threads:branch', (id, messageId, name) => {
    const thread = write('thread:new', 'Branching a chat', () => store.branchThread(num(id), num(messageId), typeof name === 'string' ? name : undefined));
    emit('library-changed', null);
    host.publish('core:imported', { threadId: thread.id });
    return thread;
  });
  handle('threads:set-checkpoint', (id, messageId, name) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const target = num(messageId);
    if (!store.listMessages(thread.id).some((message) => message.id === target)) throw new Error('Message not found in this chat');
    const label = str(name).trim().slice(0, 100);
    const others = checkpointsOf(thread).filter((checkpoint) => checkpoint.messageId !== target);
    thread.checkpoints = label ? [...others, { messageId: target, name: label }] : others;
    write(`thread:${thread.id}`, 'Saving a checkpoint', () => store.saveThread(thread));
    emit('thread-changed', thread.id);
  });
  handle('threads:export-replay', async (id): Promise<string | null> => {
    const thread = store.getThread(num(id));
    const character = thread ? store.getCharacter(thread.characterId) : undefined;
    if (!thread || !character) throw new Error('Thread not found');
    const replay = buildReplay(thread, character, store.listMessages(thread.id), settings.get().userName);
    const win = deps.window();
    const slug = thread.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'chat';
    const options = { title: 'Export the chat as a replay', defaultPath: `replay-${slug}.json`, filters: [{ name: 'Chat replay', extensions: ['json'] }] };
    const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return null;
    writeFileVerified(chosen.filePath, Buffer.from(`${JSON.stringify(replay, null, 2)}\n`));
    return chosen.filePath;
  });
  handle('threads:search', (query) => searchMessages(store, str(query).slice(0, 200), settings.get()));
  handle('threads:export-chat', async (id): Promise<string | null> => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const slug = thread.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'chat';
    const options = {
      title: 'Export the chat',
      defaultPath: `${slug}.txt`,
      filters: [
        { name: 'Plain text', extensions: ['txt'] },
        { name: 'Markdown', extensions: ['md'] },
        { name: 'SillyTavern chat', extensions: ['jsonl'] },
      ],
    };
    const win = deps.window();
    const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return null;
    const extension = path.extname(chosen.filePath).toLowerCase();
    const format = extension === '.md' ? 'md' : extension === '.jsonl' ? 'jsonl' : 'txt';
    const messages = store.listMessages(thread.id).map((message) => ({ ...message, message: failures.pendingText(message.id) ?? message.message }));
    writeFileVerified(chosen.filePath, Buffer.from(exportChat(store, thread, messages, settings.get(), format)));
    return chosen.filePath;
  });
  handle('threads:import-chat', async (characterId) => {
    const target = num(characterId);
    const win = deps.window();
    const options = { title: 'Import a SillyTavern chat', properties: ['openFile' as const], filters: [{ name: 'SillyTavern chat', extensions: ['jsonl'] }] };
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return null;
    if (fs.statSync(file).size > MAX_CHAT_FILE_BYTES) throw new Error('That file is too large to import.');
    const chat = parseSillyTavernChat(fs.readFileSync(file, 'utf8'));
    const name = path.basename(file, path.extname(file));
    const thread = write('thread:new', 'Importing a chat', () => importChat(store, target === 0 ? store.narratorCharacter().id : target, chat, name));
    emit('library-changed', null);
    host.publish('core:imported', { threadId: thread.id });
    return thread;
  });
  let replayRun: AbortController | null = null;
  handle('replay:run', async (request): Promise<ReplayResult> => {
    if (replayRun) throw new Error('A replay is already running');
    const input = (request && typeof request === 'object' ? request : {}) as { threadId?: unknown; models?: unknown; runs?: unknown };
    const thread = store.getThread(num(input.threadId));
    const character = thread ? store.getCharacter(thread.characterId) : undefined;
    if (!thread || !character) throw new Error('Thread not found');
    const models = (Array.isArray(input.models) ? input.models : []).map(String).filter(Boolean).slice(0, 20);
    if (models.length === 0) throw new Error('Pick at least one model');
    const repeats = Math.min(Math.max(Math.floor(Number(input.runs) || 1), 1), 10);
    const current = settings.get();
    const fixture = buildReplay(thread, character, store.listMessages(thread.id), current.userName);
    if (fixture.steps.length === 0) throw new Error('This chat has no messages to replay yet');
    const controller = new AbortController();
    replayRun = controller;
    const runs: ReplayRun[] = [];
    try {
      for (const model of models) {
        for (let run = 1; run <= repeats && !controller.signal.aborted; run++) {
          const turns = await runReplay(fixture, {
            model,
            settings: current,
            signal: controller.signal,
            onTurn: (turn, index) => emit('replay-turn', { model, run, index, total: fixture.steps.length, turn }),
          });
          if (turns.length > 0) runs.push({ model, run, turns });
        }
      }
    } finally {
      replayRun = null;
    }
    return { name: fixture.name, server: current.baseUrl, steps: fixture.steps.length, runs };
  });
  handle('replay:stop', () => {
    replayRun?.abort();
  });
  handle('replay:save-report', async (result): Promise<string | null> => {
    const win = deps.window();
    const options = { title: 'Save the replay report', defaultPath: `replay-${new Date().toISOString().slice(0, 10)}.md`, filters: [{ name: 'Markdown', extensions: ['md'] }] };
    const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (chosen.canceled || !chosen.filePath) return null;
    writeFileVerified(chosen.filePath, Buffer.from(replayReport(result as ReplayResult)));
    return chosen.filePath;
  });
  handle('threads:set-shortcuts', (id, shortcuts) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    if (!Array.isArray(shortcuts)) throw new Error('Expected a list of shortcuts');
    thread.shortcutButtons = shortcuts.slice(0, 40).map((item) => {
      const entry = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const name = String(entry.name ?? '').trim().slice(0, 200);
      const message = String(entry.message ?? '').slice(0, 4000);
      if (!name || !message.trim()) throw new Error('Every shortcut needs a name and a message');
      const shortcut: Shortcut = { name, message, insertionType: String(entry.insertionType ?? 'replace') || 'replace', autoSend: entry.autoSend === true, clearAfterSend: entry.clearAfterSend === true, type: 'message' };
      if (entry.autoReply === true) shortcut.autoReply = true;
      return shortcut;
    });
    write(`thread:${thread.id}`, 'Saving shortcuts', () => store.saveThread(thread));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-variables', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const cleaned = readVariables({ variables: raw });
    const { variables: _old, ...rest } = thread;
    const next = (Object.keys(cleaned).length ? { ...rest, variables: cleaned } : rest) as typeof thread;
    write(`thread:${thread.id}`, 'Saving chat variables', () => store.saveThread(next));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-prompt-preset', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const asked = typeof raw === 'string' ? raw : '';
    const name = settings.get().promptPresets[asked] ? asked : '';
    const { promptPreset: _old, ...rest } = thread;
    write(`thread:${thread.id}`, 'Saving the prompt preset of a chat', () => store.saveThread((name ? { ...rest, promptPreset: name } : rest) as typeof thread));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-tools', (id, on) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const { tools: _old, ...rest } = thread;
    write(`thread:${thread.id}`, 'Saving the tool setting of a chat', () => store.saveThread((on === true ? { ...rest, tools: true } : rest) as typeof thread));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-authors-note', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    write(`thread:${thread.id}`, "Saving the author's note", () => store.saveThread(applyAuthorsNote(thread, cleanNote(raw))));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-persona-id', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const wanted = str(raw);
    const { personaId: _old, ...rest } = thread;
    const known = wanted === NO_PERSONA || /^character:[1-9]\d*$/.test(wanted) || settings.get().personas.some((persona) => persona.id === wanted);
    write(`thread:${thread.id}`, 'Saving the persona of the chat', () => store.saveThread((wanted && known ? { ...rest, personaId: wanted } : rest) as typeof thread));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-group', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    write(`thread:${thread.id}`, 'Saving the group settings', () => store.saveThread(applyGroup(thread, cleanGroup(raw))));
    emit('thread-changed', thread.id);
  });
  handle('threads:set-persona', (id, raw) => {
    const thread = store.getThread(num(id));
    if (!thread) throw new Error('Thread not found');
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const field = (key: string, max: number) => (typeof input[key] === 'string' ? (input[key] as string).slice(0, max) : '');
    const next = applyChatPersona(thread, {
      userName: field('userName', 200),
      userDescription: field('userDescription', 20000),
      userReminder: field('userReminder', 20000),
      characterReminder: field('characterReminder', 20000),
      withoutUser: input.withoutUser === true,
      withoutCharacter: input.withoutCharacter === true,
    });
    write(`thread:${thread.id}`, 'Saving chat options', () => store.saveThread(next));
    emit('thread-changed', thread.id);
  });
  handle('threads:delete', (id) => {
    const threadId = num(id);
    chat.stop(threadId);
    write(`thread:${threadId}`, 'Deleting a chat', () => store.deleteThread(threadId));
    emit('library-changed', null);
  });

  handle('messages:list', (threadId) => {
    const id = num(threadId);
    const listed = store.listMessages(id).map((message): ListedMessage => {
      const text = failures.pendingText(message.id);
      return text === null ? message : { ...message, message: text, unsaved: true };
    });
    const thread = store.getThread(id);
    const scripts = settings.get().regexScripts;
    if (!thread) return listed;
    const main = store.getCharacter(thread.characterId);
    const scripted = withDisplayText(scripts, listed, thread.characterId, { char: main?.name ?? '', user: userNameFor(thread, main ?? null, settings.get().userName), variables: readVariables(thread) });
    return scripted.map((message) => {
      const shown = host.displayText(message);
      return shown === null ? message : { ...message, shown };
    });
  });
  handle('regex:test', (rawScript, sample) => {
    const script = cleanScript(rawScript, 'test');
    if (!script || !script.pattern) return { ok: false, error: 'Enter a pattern first.' };
    return runScript({ ...script, enabled: true }, str(sample).slice(0, 20000), { char: 'Character', user: settings.get().userName || 'You' });
  });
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

  handle('messages:attachment', (id, index, action) => {
    const message = store.getMessage(num(id));
    if (!message) throw new Error('Message not found');
    const at = num(index);
    write(`message-attachment:${message.id}`, 'Changing an attached image', () => {
      const current = store.getMessage(message.id);
      if (!current) return;
      const list = attachmentsOf(current.customData);
      const changed = action === 'remove' ? list.filter((_, position) => position !== at) : list.map((item, position) => (position === at ? { ...item, hidden: action === 'hide' } : item));
      current.customData = withAttachments(current.customData, changed);
      store.saveMessage(current);
    });
    emit('thread-changed', message.threadId);
  });

  handle('chat:send', (threadId, text, images) => {
    writable();
    return chat.send(num(threadId), str(text), false, newAttachments(images));
  });
  handle('chat:regenerate', (threadId, mode) => {
    writable();
    return chat.regenerate(num(threadId), mode === 'retry' ? 'retry' : 'reply');
  });
  handle('chat:continue', (threadId) => {
    writable();
    return chat.continueMessage(num(threadId));
  });
  handle('chat:auto-run', (threadId) => {
    writable();
    return chat.autoRun(num(threadId));
  });
  handle('chat:stop', (threadId) => chat.stop(num(threadId)));
  handle('chat:is-generating', (threadId) => chat.isGenerating(num(threadId)));
  handle('chat:context-usage', (threadId) => chat.contextUsage(num(threadId)));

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
