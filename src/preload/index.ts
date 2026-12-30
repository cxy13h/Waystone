import { contextBridge, ipcRenderer } from 'electron';
import type { LlaiApi, StreamEventPayload } from '../shared/types';

const api: LlaiApi = {
  getSnapshot: () => ipcRenderer.invoke('llai:getSnapshot'),
  getConversation: (conversationId) => ipcRenderer.invoke('llai:getConversation', conversationId),

  newDraft: () => ipcRenderer.invoke('llai:newDraft'),
  selectConversation: (conversationId) => ipcRenderer.invoke('llai:selectConversation', conversationId),
  deleteConversation: (conversationId) => ipcRenderer.invoke('llai:deleteConversation', conversationId),
  sendMessage: (input) => ipcRenderer.invoke('llai:sendMessage', input),
  abortGeneration: (conversationId) => ipcRenderer.invoke('llai:abortGeneration', conversationId),
  retryLastTurn: (conversationId) => ipcRenderer.invoke('llai:retryLastTurn', conversationId),
  toggleChecklistItem: (input) => ipcRenderer.invoke('llai:toggleChecklistItem', input),

  submitCommandBar: (prompt) => ipcRenderer.invoke('llai:submitCommandBar', prompt),
  abortCommandBar: () => ipcRenderer.invoke('llai:abortCommandBar'),
  resetCommandBar: () => ipcRenderer.invoke('llai:resetCommandBar'),
  hideCommandBar: () => ipcRenderer.invoke('llai:hideCommandBar'),
  openMainWithConversation: (conversationId) =>
    ipcRenderer.invoke('llai:openMainWithConversation', conversationId),

  toggleCommandBar: () => ipcRenderer.invoke('llai:toggleCommandBar'),
  openMainWindow: () => ipcRenderer.invoke('llai:openMainWindow'),
  dragDockStart: () => ipcRenderer.send('llai:dragDockStart'),
  dragDockMove: (deltaX, deltaY) => ipcRenderer.send('llai:dragDockMove', deltaX, deltaY),
  dragDockEnd: () => ipcRenderer.send('llai:dragDockEnd'),
  showWindowMenu: () => ipcRenderer.send('llai:showDockMenu'),
  windowControl: (action) => ipcRenderer.send('llai:windowControl', action),

  updateSettings: (patch) => ipcRenderer.invoke('llai:updateSettings', patch),
  testConnection: (draft) => ipcRenderer.invoke('llai:testConnection', draft),
  openExternalUrl: (url) => ipcRenderer.invoke('llai:openExternalUrl', url),

  onEvent: (listener: (event: StreamEventPayload) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, payload: StreamEventPayload) => {
      listener(payload);
    };
    ipcRenderer.on('llai:event', handler);
    return () => {
      ipcRenderer.removeListener('llai:event', handler);
    };
  },
};

contextBridge.exposeInMainWorld('llai', api);
