import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { CaptureState, NavState, UrlBarApi } from './shared/urlbar';

const api: UrlBarApi = {
  go: (input) => ipcRenderer.invoke('urlbar:go', input),
  getNavState: () => ipcRenderer.invoke('urlbar:state'),
  onNavState: (callback) => {
    const handler = (_event: IpcRendererEvent, state: NavState) => callback(state);
    ipcRenderer.on('urlbar:state', handler);
    return () => ipcRenderer.removeListener('urlbar:state', handler);
  },
  onFocusUrl: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('urlbar:focus', handler);
    return () => ipcRenderer.removeListener('urlbar:focus', handler);
  },
  toggleCapture: () => ipcRenderer.invoke('urlbar:capture'),
  getCaptureState: () => ipcRenderer.invoke('urlbar:capture-state'),
  openCapture: () => ipcRenderer.invoke('urlbar:open-capture'),
  onCaptureState: (callback) => {
    const handler = (_event: IpcRendererEvent, state: CaptureState) => callback(state);
    ipcRenderer.on('urlbar:capture-state', handler);
    return () => ipcRenderer.removeListener('urlbar:capture-state', handler);
  },
};

contextBridge.exposeInMainWorld('urlBar', api);
