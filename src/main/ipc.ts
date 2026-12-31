import { ipcMain, shell } from 'electron';
import type {
  AppSnapshot,
  ImageAttachmentInput,
  TradeWhisperInput,
  UpdateSettingsInput,
} from '../shared/types';
import type { AgentEngine } from './agent';
import {
  applySettingsPatch,
  resolveEffectiveConfig,
  testApiConnection,
  toPublicSettings,
} from './config';
import type { Poe2Service } from './poe2/service';
import type { AppStore } from './store';
import type { VoiceService } from './voice/service';
import type { WindowManager } from './windows';

export function registerIpcHandlers(
  store: AppStore,
  windows: WindowManager,
  agent: AgentEngine,
  poe2: Poe2Service,
  voice: VoiceService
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
      islandStatus: store.getIslandStatus(),
      voice: store.getVoiceState(),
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

  ipcMain.handle('llai:submitCommandBar', (_e, prompt: string, images?: ImageAttachmentInput[]) => {
    const text = (prompt ?? '').trim();
    const validImages = Array.isArray(images) ? images : [];
    if (!text && validImages.length === 0) throw new Error('请输入内容');
    if (store.isCommandBarRunning()) {
      const current = store.getCommandBarState();
      return { conversationId: current.conversationId ?? '' };
    }
    windows.setIslandTall(false);
    const { conversationId } = agent.startTurn(null, text, 'command_bar', validImages);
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
    windows.setIslandTall(false);
    store.resetCommandBar();
  });

  ipcMain.handle('llai:collapseIsland', () => {
    if (store.isVoiceActive()) {
      voice.cancel();
      return;
    }
    windows.collapseIsland();
  });

  ipcMain.handle('llai:expandIsland', () => {
    windows.expandIsland();
  });

  ipcMain.on('llai:setIslandTall', (_e, tall: boolean) => {
    windows.setIslandTall(Boolean(tall));
  });

  ipcMain.handle('llai:openMainWithConversation', (_e, conversationId?: string | null) => {
    windows.openMainWindow(conversationId ?? store.getCommandBarState().conversationId);
    if (!store.isCommandBarRunning()) {
      windows.collapseIsland();
    }
  });

  ipcMain.handle('llai:toggleCommandBar', () => {
    windows.toggleCommandBar();
  });

  ipcMain.handle('llai:openMainWindow', () => {
    windows.openMainWindow();
  });

  ipcMain.on('llai:dragIslandStart', () => windows.dragIslandStart());
  ipcMain.on('llai:dragIslandMove', (_e, dx: number) => {
    if (Number.isFinite(dx)) windows.dragIslandMove(dx);
  });
  ipcMain.on('llai:dragIslandEnd', () => windows.dragIslandEnd());
  ipcMain.on('llai:showIslandMenu', () => windows.showIslandContextMenu());
  ipcMain.on('llai:windowControl', (_e, action: 'minimize' | 'maximize' | 'close') => {
    windows.handleMainWindowControl(action);
  });

  ipcMain.handle('llai:updateSettings', (_e, patch: UpdateSettingsInput) => {
    const prevEff = resolveEffectiveConfig(store.getSettings());
    const next = applySettingsPatch(store.getSettings(), patch);
    store.setSettings(next);
    const eff = resolveEffectiveConfig(next);
    if (prevEff.poesessid !== eff.poesessid) {
      poe2.reloadTradeConfig(eff.poesessid || null);
    }
    if (patch.voice) {
      voice.onSettingsChanged();
    }
    if (windows.islandWindow && !windows.islandWindow.isDestroyed()) {
      if (next.island.visible) windows.showIslandInactive();
      else {
        store.setIslandExpanded(false);
        windows.islandWindow.hide();
      }
    }
    return toPublicSettings(next);
  });

  ipcMain.handle(
    'llai:testConnection',
    (_e, draft?: { baseUrl?: string; model?: string; apiKey?: string }) => {
      return testApiConnection(store.getSettings(), draft);
    }
  );

  ipcMain.handle('llai:tradeWhisper', (_e, input: TradeWhisperInput) => {
    return poe2.whisper(input);
  });

  ipcMain.handle('llai:openLoginWindow', async () => {
    await windows.openLoginWindow({ fresh: true });
  });

  ipcMain.handle('llai:logoutPoe', async () => {
    const next = applySettingsPatch(store.getSettings(), { clearPoesessid: true });
    store.setSettings(next);
    poe2.reloadTradeConfig(null);
    await windows.clearPoeLoginSession().catch(() => {});
    return toPublicSettings(next);
  });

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

  ipcMain.on('llai:voiceAudio', (_e, samples: unknown) => {
    if (samples instanceof Float32Array) {
      voice.pushAudio(samples);
    } else if (ArrayBuffer.isView(samples)) {
      const view = samples as ArrayBufferView;
      const copy = new Float32Array(
        view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)
      );
      voice.pushAudio(copy);
    }
  });

  ipcMain.handle('llai:startVoiceListening', () => {
    voice.startManualListening();
  });

  ipcMain.handle('llai:cancelVoice', () => {
    voice.cancel();
  });

  ipcMain.handle('llai:confirmVoiceNow', () => {
    voice.confirmNow();
  });

  ipcMain.on('llai:voiceMicError', (_e, message: string | null) => {
    voice.reportMicError(typeof message === 'string' && message.trim() ? message.trim() : null);
  });
}
