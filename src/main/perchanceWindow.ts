import { app, BrowserWindow, ipcMain, session, shell, WebContentsView } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { CaptureState, NavState } from '../shared/urlbar';
import { CaptureRecorder } from './perchanceCapture';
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

  let capture: { recorder: CaptureRecorder; stream: fs.WriteStream } | null = null;
  let captureState: CaptureState = { active: false, count: 0, file: '', error: '' };
  const setCaptureState = (state: Partial<CaptureState>) => {
    captureState = { ...captureState, ...state };
    if (!win.isDestroyed()) win.webContents.send('urlbar:capture-state', captureState);
  };
  const stopCapture = () => {
    if (!capture) return;
    capture.stream.end();
    capture = null;
    if (page.debugger.isAttached()) page.debugger.detach();
    setCaptureState({ active: false });
  };
  const startCapture = async () => {
    const directory = path.join(app.getPath('userData'), 'capture');
    fs.mkdirSync(directory, { recursive: true });
    const file = path.join(directory, `perchance-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`);
    const stream = fs.createWriteStream(file);
    const recorder = new CaptureRecorder({ send: (method, params, sessionId) => page.debugger.sendCommand(method, params, sessionId), write: (entry) => stream.write(`${JSON.stringify(entry)}\n`) }, (count) => setCaptureState({ count }));
    try {
      page.debugger.attach('1.3');
      page.debugger.on('message', (_event, method, params, sessionId) => {
        if (capture?.recorder === recorder) void recorder.handle(method, params, sessionId).catch(() => undefined);
      });
      capture = { recorder, stream };
      setCaptureState({ active: true, count: 0, file, error: '' });
      await recorder.start();
    } catch (error) {
      stream.end();
      capture = null;
      if (page.debugger.isAttached()) page.debugger.detach();
      setCaptureState({ active: false, error: error instanceof Error ? error.message : String(error) });
    }
  };
  win.on('closed', stopCapture);

  ipcMain.removeHandler('urlbar:capture');
  ipcMain.removeHandler('urlbar:capture-state');
  ipcMain.removeHandler('urlbar:open-capture');
  ipcMain.handle('urlbar:capture', async (event) => {
    if (event.sender !== win.webContents) return null;
    if (capture) stopCapture();
    else await startCapture();
    return captureState;
  });
  ipcMain.handle('urlbar:capture-state', (event) => (event.sender === win.webContents ? captureState : null));
  ipcMain.handle('urlbar:open-capture', (event) => {
    if (event.sender !== win.webContents || !captureState.file) return;
    shell.showItemInFolder(captureState.file);
  });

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
