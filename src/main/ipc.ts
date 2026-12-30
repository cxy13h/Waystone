import { ipcMain, shell } from 'electron';
import type {
  AppSnapshot,
  ImageAttachmentInput,
  UpdateSettingsInput,
} from '../shared/types';
import type { AgentEngine } from './agent';
import { applySettingsPatch, testApiConnection, toPublicSettings } from './config';
import type { AppStore } from './store';
import type { WindowManager } from './windows';

export function registerIpcHandlers(
  store: AppStore,
  windows: WindowManager,
  agent: AgentEngine
): void {
  store.setEventListener((event) => {
    windows.broadcast(event);
  });

  ipcMain.handle('llai:getSnapshot', (): AppSnapshot => {
    const activeConversationId = store.getActiveConversationId();
    return {
      conversations: store.getSummaries(),
      activeConversationId,
      activeConversation: store.getConversation(activeConversationId),
      settings: toPublicSettings(store.getSettings()),
      commandBar: store.getCommandBarState(),
      dockStatus: store.getDockStatus(),
    };
  });

  ipcMain.handle('llai:getConversation', (_e, conversationId: string) => {
    return store.getConversation(conversationId);
  });

  ipcMain.handle('llai:newDraft', () => {
    store.startDraft();
  });

  ipcMain.handle('llai:selectConversation', (_e, conversationId: string | null) => {
    return store.selectConversation(conversationId);
  });

  ipcMain.handle('llai:deleteConversation', (_e, conversationId: string) => {
    agent.abort(conversationId);
    store.deleteConversation(conversationId);
  });

  ipcMain.handle(
    'llai:sendMessage',
    (
      _e,
      input: {
        conversationId: string | null;
        prompt: string;
        images?: ImageAttachmentInput[];
        source?: 'main' | 'command_bar';
      }
    ) => {
      const text = (input?.prompt ?? '').trim();
      const images = Array.isArray(input?.images) ? input.images : [];
      if (!text && images.length === 0) throw new Error('消息内容不能为空');
      return agent.startTurn(input.conversationId, text, input.source ?? 'main', images);
    }
  );

  ipcMain.handle('llai:abortGeneration', (_e, conversationId: string) => {
    agent.abort(conversationId);
  });

  ipcMain.handle('llai:retryLastTurn', (_e, conversationId: string) => {
    agent.retryLastTurn(conversationId);
  });

  ipcMain.handle(
    'llai:toggleChecklistItem',
    (
      _e,
      input: { conversationId: string; messageId: string; blockId: string; itemId: string }
    ) => {
      store.toggleChecklistItem(
        input.conversationId,
        input.messageId,
        input.blockId,
        input.itemId
      );
    }
  );

  ipcMain.handle('llai:submitCommandBar', (_e, prompt: string) => {
    const text = (prompt ?? '').trim();
    if (!text) throw new Error('请输入内容');
    if (store.isCommandBarRunning()) {
      const current = store.getCommandBarState();
      return { conversationId: current.conversationId ?? '' };
    }
    const { conversationId } = agent.startTurn(null, text, 'command_bar');
    return { conversationId };
  });

  ipcMain.handle('llai:abortCommandBar', () => {
    const state = store.getCommandBarState();
    if (state.conversationId) {
      agent.abort(state.conversationId);
    } else {
      store.setCommandBarState({ phase: 'aborted', endedAt: Date.now(), stageText: '已终止' });
    }
  });

  ipcMain.handle('llai:resetCommandBar', () => {
    store.resetCommandBar();
  });

  ipcMain.handle('llai:hideCommandBar', () => {
    windows.hideCommandBar();
  });

  ipcMain.handle('llai:openMainWithConversation', (_e, conversationId?: string | null) => {
    windows.openMainWindow(conversationId ?? store.getCommandBarState().conversationId);
    if (!store.isCommandBarRunning()) {
      windows.hideCommandBar();
    }
  });

  ipcMain.handle('llai:toggleCommandBar', () => {
    windows.toggleCommandBar();
  });

  ipcMain.handle('llai:openMainWindow', () => {
    windows.openMainWindow();
  });

  ipcMain.on('llai:dragDockStart', () => windows.dragDockStart());
  ipcMain.on('llai:dragDockMove', (_e, dx: number, dy: number) => {
    if (Number.isFinite(dx) && Number.isFinite(dy)) {
      windows.dragDockMove(dx, dy);
    }
  });
  ipcMain.on('llai:dragDockEnd', () => windows.dragDockEnd());
  ipcMain.on('llai:showDockMenu', () => windows.showDockContextMenu());
  ipcMain.on('llai:windowControl', (_e, action: 'minimize' | 'maximize' | 'close') => {
    windows.handleMainWindowControl(action);
  });

  ipcMain.handle('llai:updateSettings', (_e, patch: UpdateSettingsInput) => {
    const next = applySettingsPatch(store.getSettings(), patch);
    store.setSettings(next);
    if (windows.dockWindow && !windows.dockWindow.isDestroyed()) {
      if (next.dock.visible) windows.dockWindow.showInactive();
      else windows.dockWindow.hide();
    }
    return toPublicSettings(next);
  });

  ipcMain.handle(
    'llai:testConnection',
    (_e, draft?: { baseUrl?: string; model?: string; apiKey?: string }) => {
      return testApiConnection(store.getSettings(), draft);
    }
  );

  ipcMain.handle('llai:openExternalUrl', async (_e, url: string) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        await shell.openExternal(parsed.toString());
      }
    } catch {
      // ignore invalid URL
    }
  });
}
