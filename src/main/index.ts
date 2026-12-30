import { app, BrowserWindow } from 'electron';
import { AgentEngine } from './agent';
import { registerIpcHandlers } from './ipc';
import { AppStore } from './store';
import { WindowManager } from './windows';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let store: AppStore | null = null;
  let windows: WindowManager | null = null;
  let agent: AgentEngine | null = null;

  app.on('second-instance', () => {
    windows?.openMainWindow();
  });

  app.whenReady().then(() => {
    store = new AppStore();
    windows = new WindowManager(store);
    agent = new AgentEngine(store, windows);
    registerIpcHandlers(store, windows, agent);
    windows.init();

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
    agent?.abortAll();
    store?.close();
    windows?.destroyTray();
  });

  app.on('window-all-closed', () => {
    // Keep alive in tray on Windows/macOS until explicit Quit
  });
}
