import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { NavState, UrlBarApi } from './shared/urlbar';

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
};

contextBridge.exposeInMainWorld('urlBar', api);
