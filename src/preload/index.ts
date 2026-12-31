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

  submitCommandBar: (prompt, images) => ipcRenderer.invoke('llai:submitCommandBar', prompt, images),
  abortCommandBar: () => ipcRenderer.invoke('llai:abortCommandBar'),
  resetCommandBar: () => ipcRenderer.invoke('llai:resetCommandBar'),
  collapseIsland: () => ipcRenderer.invoke('llai:collapseIsland'),
  expandIsland: () => ipcRenderer.invoke('llai:expandIsland'),
  setIslandTall: (tall) => ipcRenderer.send('llai:setIslandTall', tall),
  openMainWithConversation: (conversationId) =>
    ipcRenderer.invoke('llai:openMainWithConversation', conversationId),

  toggleCommandBar: () => ipcRenderer.invoke('llai:toggleCommandBar'),
  openMainWindow: () => ipcRenderer.invoke('llai:openMainWindow'),
  dragIslandStart: () => ipcRenderer.send('llai:dragIslandStart'),
  dragIslandMove: (deltaX) => ipcRenderer.send('llai:dragIslandMove', deltaX),
  dragIslandEnd: () => ipcRenderer.send('llai:dragIslandEnd'),
  showIslandMenu: () => ipcRenderer.send('llai:showIslandMenu'),
  windowControl: (action) => ipcRenderer.send('llai:windowControl', action),

  updateSettings: (patch) => ipcRenderer.invoke('llai:updateSettings', patch),
  testConnection: (draft) => ipcRenderer.invoke('llai:testConnection', draft),
  tradeWhisper: (input) => ipcRenderer.invoke('llai:tradeWhisper', input),
  openLoginWindow: () => ipcRenderer.invoke('llai:openLoginWindow'),
  logoutPoe: () => ipcRenderer.invoke('llai:logoutPoe'),
  openExternalUrl: (url) => ipcRenderer.invoke('llai:openExternalUrl', url),

  sendVoiceAudio: (samples) => ipcRenderer.send('llai:voiceAudio', samples),
  startVoiceListening: () => ipcRenderer.invoke('llai:startVoiceListening'),
  cancelVoice: () => ipcRenderer.invoke('llai:cancelVoice'),
  confirmVoiceNow: () => ipcRenderer.invoke('llai:confirmVoiceNow'),
  reportVoiceMicError: (message) => ipcRenderer.send('llai:voiceMicError', message),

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
