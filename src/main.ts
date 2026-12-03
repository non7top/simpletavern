import { app, BrowserWindow, ipcMain, Menu, session, WebContentsView } from 'electron';
import path from 'node:path';
import { normalizeUrl } from './main/url';
import type { NavState } from './shared/types';

const START_URL = 'https://perchance.org/ai-character-chat';
// Keep in step with --toolbar-height in src/index.css.
const TOOLBAR_HEIGHT = 44;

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

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'simpletavern',
    webPreferences: { preload: path.join(__dirname, '../preload/preload.js') },
  });

  const pageSession = session.fromPartition('persist:perchance');
  pageSession.setPermissionRequestHandler((_contents, permission, callback) =>
    callback(ALLOWED_PERMISSIONS.has(permission)),
  );
  const view = new WebContentsView({ webPreferences: { session: pageSession } });
  const page = view.webContents;
  win.contentView.addChildView(view);

  const layout = () => {
    const [width, height] = win.getContentSize();
    view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(height - TOOLBAR_HEIGHT, 0) });
  };
  layout();
  win.on('resize', layout);

  const navState = (): NavState => ({ url: page.getURL(), loading: page.isLoading() });
  const sendNavState = () => win.webContents.send('nav:state', navState());
  page.on('did-start-loading', sendNavState);
  page.on('did-stop-loading', sendNavState);
  page.on('did-navigate', sendNavState);
  page.on('did-navigate-in-page', sendNavState);

  ipcMain.removeHandler('nav:go');
  ipcMain.removeHandler('nav:state');
  ipcMain.handle('nav:go', (event, input: unknown) => {
    if (event.sender !== win.webContents || typeof input !== 'string') return null;
    const url = normalizeUrl(input);
    if (url) page.loadURL(url);
    return url;
  });
  ipcMain.handle('nav:state', (event) => (event.sender === win.webContents ? navState() : null));

  // Links that want a new window load in the same view.
  page.setWindowOpenHandler(({ url }) => {
    const target = normalizeUrl(url);
    if (target) page.loadURL(target);
    return { action: 'deny' };
  });

  // Ctrl+scroll zoom is reported but not applied for a WebContentsView.
  page.on('zoom-changed', (_event, direction) => {
    const delta = direction === 'in' ? 0.1 : -0.1;
    page.setZoomFactor(Math.min(Math.max(page.getZoomFactor() + delta, 0.25), 3));
  });

  const toggleDevConsole = () => {
    if (page.isDevToolsOpened()) page.closeDevTools();
    else page.openDevTools({ mode: 'detach' });
  };
  const focusUrlBar = () => {
    win.webContents.focus();
    win.webContents.send('nav:focus-url');
  };

  // Menu accelerators are not guaranteed to fire while the page view has focus.
  page.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      event.preventDefault();
      toggleDevConsole();
    } else if ((input.control || input.meta) && !input.shift && !input.alt && key === 'l') {
      event.preventDefault();
      focusUrlBar();
    }
  });

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'View',
        submenu: [
          { label: 'Focus URL Bar', accelerator: 'CmdOrCtrl+L', click: focusUrlBar },
          { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => page.reload() },
          {
            label: 'Back',
            accelerator: 'Alt+Left',
            click: () => page.navigationHistory.canGoBack() && page.navigationHistory.goBack(),
          },
          {
            label: 'Forward',
            accelerator: 'Alt+Right',
            click: () => page.navigationHistory.canGoForward() && page.navigationHistory.goForward(),
          },
          { type: 'separator' },
          { label: 'Dev Console', accelerator: 'F12', click: toggleDevConsole },
          { label: 'Toolbar DevTools', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
          { type: 'separator' },
          { role: 'togglefullscreen' },
          { role: 'quit' },
        ],
      },
    ]),
  );

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
  page.loadURL(START_URL);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
