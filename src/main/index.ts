import { app, BrowserWindow } from 'electron';
import { AgentEngine } from './agent';
import { applySettingsPatch, resolveEffectiveConfig } from './config';
import { registerIpcHandlers } from './ipc';
import { verifyPoeSession } from './poe2/auth';
import { Poe2Service } from './poe2/service';
import { AppStore } from './store';
import { VoiceService } from './voice/service';
import { WindowManager } from './windows';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let store: AppStore | null = null;
  let windows: WindowManager | null = null;
  let agent: AgentEngine | null = null;
  let poe2: Poe2Service | null = null;
  let voice: VoiceService | null = null;

  app.on('second-instance', () => {
    if (windows?.loginWindow && !windows.loginWindow.isDestroyed()) {
      windows.loginWindow.show();
      windows.loginWindow.focus();
    } else {
      windows?.openMainWindow();
    }
  });

  app.whenReady().then(async () => {
    store = new AppStore();
    windows = new WindowManager(store);
    const eff = resolveEffectiveConfig(store.getSettings());
    poe2 = new Poe2Service(eff.poesessid || null);
    agent = new AgentEngine(store, windows, poe2);
    voice = new VoiceService(store, windows, agent);

    windows.setLoginSuccessHandler((poesessid) => {
      if (!store || !poe2) return;
      const next = applySettingsPatch(store.getSettings(), { poesessid });
      store.setSettings(next);
      poe2.reloadTradeConfig(poesessid);
    });

    registerIpcHandlers(store, windows, agent, poe2, voice);

    const sessionCheck = await verifyPoeSession(eff.poesessid);
    if (!sessionCheck.valid && eff.poesessid) {
      // Clear expired token so UI reflects logged-out state cleanly
      const next = applySettingsPatch(store.getSettings(), { clearPoesessid: true });
      store.setSettings(next);
      poe2.reloadTradeConfig(null);
    }

    windows.init({ requireLogin: !sessionCheck.valid });
    voice.init();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        windows?.init();
      } else {
        windows?.openMainWindow();
      }
    });
  });

  app.on('before-quit', () => {
    windows?.setQuitting(true);
    voice?.dispose();
    agent?.abortAll();
    poe2?.close();
    store?.close();
    windows?.destroyTray();
  });

  app.on('window-all-closed', () => {
    // Keep alive in tray until explicit Quit
  });
}
