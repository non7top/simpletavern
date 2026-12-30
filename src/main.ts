import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import type { LibraryStatus } from './shared/types';
import path from 'node:path';
import { AddonHost } from './main/addons/host';
import { ADDONS } from './addons';
import { ChatService } from './main/core/chat';
import { ContextInfo } from './main/core/context';
import { WriteFailures } from './main/core/failures';
import { SettingsService } from './main/core/settings';
import { freeBytes, MB } from './main/core/storage';
import { Store } from './main/core/store';
import { seedWelcome } from './main/core/welcome';
import { registerIpc } from './main/ipc';
import { getLibraryPath, setLibraryPath } from './main/library';
import { openPerchanceWindow, perchanceWindowFocused, togglePerchanceDevConsole } from './main/perchanceWindow';
import { openLibraryInteractive } from './main/startup';

const LOW_DISK_MB = 200;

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

function createWindow(background: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    title: 'simpletavern',
    backgroundColor: background,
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

async function boot(): Promise<void> {
  const location = getLibraryPath();
  const opened = await openLibraryInteractive(location);
  if (!opened) {
    app.quit();
    return;
  }
  const libraryPath = opened.path;
  const store = new Store(opened.db);
  // First run only: the default folder with no library in it yet.
  if (opened.created && !location.configured) {
    try {
      seedWelcome(store);
    } catch (error) {
      opened.warnings.push(`The default assistant was not created: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const settings = new SettingsService(store, opened.readOnly);
  const context = new ContextInfo(settings);
  let emit: (channel: string, payload: unknown) => void = () => undefined;
  const failures = new WriteFailures((list) => emit('failures', list));
  const host = new AddonHost({ store, settings, context, emit: (channel, payload) => emit(channel, payload) }, ADDONS);
  host.start();
  const chat = new ChatService({ store, host, settings, context, failures, emit: (channel, payload) => emit(channel, payload) });
  const status = (): LibraryStatus => {
    const free = freeBytes(libraryPath);
    const warnings = [...opened.warnings];
    if (!opened.readOnly && free !== null && free < LOW_DISK_MB * MB) warnings.push(`Only ${Math.floor(free / MB)} MB are free on the library disk.`);
    return { path: libraryPath, readOnly: opened.readOnly, reason: opened.reason, warnings };
  };
  app.on('before-quit', () => {
    try {
      opened.db.close();
    } catch {
      // Already closed or unusable; nothing more to save.
    }
  });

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

  emit = registerIpc({ window: () => mainWindow, store, settings, context, host, chat, failures, status, libraryPath, chooseLibrary });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          { label: 'Import Perchance export...', accelerator: 'CmdOrCtrl+O', click: () => emit('menu', 'import') },
          { label: 'Export Perchance export...', accelerator: 'CmdOrCtrl+E', click: () => emit('menu', 'export') },
          { type: 'separator' },
          { label: 'Settings...', accelerator: 'CmdOrCtrl+,', click: () => emit('menu', 'settings') },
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
          {
            label: 'Hide images',
            type: 'checkbox',
            accelerator: 'CmdOrCtrl+Shift+H',
            checked: settings.get().hideImages === true,
            click: (item) => {
              settings.save({ hideImages: item.checked });
              emit('menu', 'reload-settings');
            },
          },
          // The way back when custom CSS hides the controls that would turn it off.
          {
            label: 'Turn off custom CSS',
            click: () => {
              settings.save({ appearance: { ...settings.get().appearance, customCssEnabled: false } });
              emit('menu', 'reload-settings');
            },
          },
          { type: 'separator' },
          { role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Tools',
        submenu: [
          { label: 'Lore lookup...', click: () => emit('menu', 'lore-lookup') },
          { label: 'Search index...', click: () => emit('menu', 'index') },
          { label: 'Perchance page (reference)', click: openPerchanceWindow },
        ],
      },
    ]),
  );

  mainWindow = createWindow(settings.get().appearance.colors.bg ?? '#f4f6fb');
  if (process.env.SIMPLETAVERN_OPEN_PERCHANCE) openPerchanceWindow();
}

app
  .whenReady()
  .then(boot)
  .catch((error) => {
    dialog.showErrorBox('simpletavern could not start', error instanceof Error ? error.message : String(error));
    app.exit(1);
  });

app.on('window-all-closed', () => app.quit());
