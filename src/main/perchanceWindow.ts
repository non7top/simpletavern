import { BrowserWindow, ipcMain, session, WebContentsView } from 'electron';
import path from 'node:path';
import type { NavState } from '../shared/urlbar';
import { normalizeUrl } from './url';

const START_URL = 'https://perchance.org/ai-character-chat';
// Keep in step with --toolbar-height in src/urlbar.css.
const TOOLBAR_HEIGHT = 44;
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

let current: { win: BrowserWindow; page: Electron.WebContents } | null = null;

export function perchanceWindowFocused(): boolean {
  return current !== null && current.win.isFocused();
}

export function togglePerchanceDevConsole(): void {
  if (!current) return;
  const { page } = current;
  if (page.isDevToolsOpened()) page.closeDevTools();
  else page.openDevTools({ mode: 'detach' });
}

// A reference window onto the Perchance chat page, with its own persistent session, for comparing behavior.
export function openPerchanceWindow(): void {
  if (current && !current.win.isDestroyed()) {
    current.win.focus();
    return;
  }
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    title: 'Perchance page',
    webPreferences: { preload: path.join(__dirname, '../preload/urlbarPreload.js') },
  });
  const pageSession = session.fromPartition('persist:perchance');
  pageSession.setPermissionRequestHandler((_contents, permission, callback) => callback(ALLOWED_PERMISSIONS.has(permission)));
  const view = new WebContentsView({ webPreferences: { session: pageSession } });
  const page = view.webContents;
  win.contentView.addChildView(view);
  current = { win, page };
  win.on('closed', () => {
    current = null;
  });

  const layout = () => {
    const [width, height] = win.getContentSize();
    view.setBounds({ x: 0, y: TOOLBAR_HEIGHT, width, height: Math.max(height - TOOLBAR_HEIGHT, 0) });
  };
  layout();
  win.on('resize', layout);

  const navState = (): NavState => ({ url: page.getURL(), loading: page.isLoading() });
  const sendNavState = () => {
    if (!win.isDestroyed()) win.webContents.send('urlbar:state', navState());
  };
  page.on('did-start-loading', sendNavState);
  page.on('did-stop-loading', sendNavState);
  page.on('did-navigate', sendNavState);
  page.on('did-navigate-in-page', sendNavState);

  ipcMain.removeHandler('urlbar:go');
  ipcMain.removeHandler('urlbar:state');
  ipcMain.handle('urlbar:go', (event, input: unknown) => {
    if (event.sender !== win.webContents || typeof input !== 'string') return null;
    const url = normalizeUrl(input);
    if (url) page.loadURL(url);
    return url;
  });
  ipcMain.handle('urlbar:state', (event) => (event.sender === win.webContents ? navState() : null));

  page.setWindowOpenHandler(({ url }) => {
    const target = normalizeUrl(url);
    if (target) page.loadURL(target);
    return { action: 'deny' };
  });
  page.on('zoom-changed', (_event, direction) => {
    const delta = direction === 'in' ? 0.1 : -0.1;
    page.setZoomFactor(Math.min(Math.max(page.getZoomFactor() + delta, 0.25), 3));
  });

  // Menu accelerators are not guaranteed to fire while the page view has focus.
  page.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (key === 'f12' || (input.control && input.shift && key === 'i')) {
      event.preventDefault();
      togglePerchanceDevConsole();
    } else if ((input.control || input.meta) && !input.shift && !input.alt && key === 'l') {
      event.preventDefault();
      win.webContents.focus();
      win.webContents.send('urlbar:focus');
    }
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(new URL('urlbar.html', `${process.env.ELECTRON_RENDERER_URL}/`).href);
  } else {
    win.loadFile(path.join(__dirname, '../renderer/urlbar.html'));
  }
  page.loadURL(START_URL);
}
