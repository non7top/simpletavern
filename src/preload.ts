import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { NavState, SimpletavernApi } from './shared/types';

const api: SimpletavernApi = {
  go: (input) => ipcRenderer.invoke('nav:go', input),
  getNavState: () => ipcRenderer.invoke('nav:state'),
  onNavState: (callback) => {
    const handler = (_event: IpcRendererEvent, state: NavState) => callback(state);
    ipcRenderer.on('nav:state', handler);
    return () => ipcRenderer.removeListener('nav:state', handler);
  },
  onFocusUrl: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('nav:focus-url', handler);
    return () => ipcRenderer.removeListener('nav:focus-url', handler);
  },
};

contextBridge.exposeInMainWorld('simpletavern', api);
