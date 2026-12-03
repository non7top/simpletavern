import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import path from 'node:path';
import { AddonHost } from './main/addons/host';
import { ADDONS } from './addons';
import { ChatService } from './main/core/chat';
import { ContextInfo } from './main/core/context';
import { openDb } from './main/core/db';
import { SettingsService } from './main/core/settings';
import { Store } from './main/core/store';
import { registerIpc } from './main/ipc';
import { databaseFile, getLibraryPath, setLibraryPath } from './main/library';
import { openPerchanceWindow, perchanceWindowFocused, togglePerchanceDevConsole } from './main/perchanceWindow';

// Containers often cannot start a GPU process at all.
if (process.env.SIMPLETAVERN_DISABLE_GPU) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('disable-gpu-compositing');
  app.commandLine.appendSwitch('disable-software-rasterizer');
}

// Opt-in: an open CDP port lets any local process control the app.
if (process.env.SIMPLETAVERN_REMOTE_DEBUGGING_PORT) {
  app.commandLine.appendSwitch('remote-debugging-port', process.env.SIMPLETAVERN_REMOTE_DEBUGGING_PORT);
}

let mainWindow: BrowserWindow | null = null;

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    title: 'simpletavern',
    backgroundColor: '#f4f4f4',
    webPreferences: { preload: path.join(__dirname, '../preload/preload.js') },
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else win.loadFile(path.join(__dirname, '../renderer/index.html'));
  win.on('closed', () => {
    mainWindow = null;
  });
  return win;
}

function toggleDevConsole(): void {
  if (perchanceWindowFocused()) {
    togglePerchanceDevConsole();
    return;
  }
  mainWindow?.webContents.toggleDevTools();
}

app.whenReady().then(() => {
  const libraryPath = getLibraryPath();
  const store = new Store(openDb(databaseFile(libraryPath)));
  const settings = new SettingsService(store);
  const context = new ContextInfo(settings);
  let emit: (channel: string, payload: unknown) => void = () => undefined;
  const host = new AddonHost({ store, settings, context, emit: (channel, payload) => emit(channel, payload) }, ADDONS);
  host.start();
  const chat = new ChatService({ store, host, settings, context, emit: (channel, payload) => emit(channel, payload) });

  const chooseLibrary = async () => {
    const chosen = await dialog.showOpenDialog({
      title: 'Choose the library folder',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: libraryPath,
    });
    if (chosen.canceled || !chosen.filePaths[0]) return;
    setLibraryPath(chosen.filePaths[0]);
    app.relaunch();
    app.exit(0);
  };

  emit = registerIpc({ window: () => mainWindow, store, settings, context, host, chat, libraryPath, chooseLibrary });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'Import Perchance export...', accelerator: 'CmdOrCtrl+O', click: () => emit('menu', 'import') },
          { label: 'Export Perchance export...', accelerator: 'CmdOrCtrl+E', click: () => emit('menu', 'export') },
          { type: 'separator' },
          { label: 'Choose library folder...', click: () => void chooseLibrary() },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      { role: 'editMenu' },
      {
        label: 'View',
        submenu: [
          { role: 'reload' },
          { label: 'Dev Console', accelerator: 'F12', click: toggleDevConsole },
          { label: 'Dev Console (alternate)', accelerator: 'CmdOrCtrl+Shift+I', visible: false, click: toggleDevConsole },
          { type: 'separator' },
          { role: 'resetZoom' },
          { role: 'zoomIn' },
          { role: 'zoomOut' },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Tools',
        submenu: [{ label: 'Perchance page (reference)', click: openPerchanceWindow }],
      },
    ]),
  );

  mainWindow = createWindow();
  if (process.env.SIMPLETAVERN_OPEN_PERCHANCE) openPerchanceWindow();
});

app.on('window-all-closed', () => app.quit());
