import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  screen,
  shell,
} from 'electron';
import type { DockSide, StreamEventPayload } from '../shared/types';
import { applySettingsPatch } from './config';
import { createTrayNativeImage, createWindowNativeImage } from './icon';
import type { AppStore } from './store';

const DOCK_WIDTH = 72;
const DOCK_HEIGHT = 112;
const CMD_WIDTH = 636;
const CMD_HEIGHT = 148;

function getPreloadPath(): string {
  return resolve(__dirname, '../preload/index.cjs');
}

function getPageUrl(pageName: 'main' | 'dock' | 'command-bar'): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    return `${devUrl}/${pageName}.html`;
  }
  return pathToFileURL(resolve(__dirname, `../renderer/${pageName}.html`)).toString();
}

export class WindowManager {
  public mainWindow: BrowserWindow | null = null;
  public dockWindow: BrowserWindow | null = null;
  public commandBarWindow: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private isQuitting = false;
  private dragOrigin: { x: number; y: number } | null = null;
  private blurHideTimer: NodeJS.Timeout | null = null;

  constructor(private readonly store: AppStore) {}

  public setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
  }

  public init(): void {
    this.createMainWindow();
    this.createDockWindow();
    this.createCommandBarWindow();
    this.createTray();

    screen.on('display-metrics-changed', () => this.repositionFloatingWindows());
    screen.on('display-added', () => this.repositionFloatingWindows());
    screen.on('display-removed', () => this.repositionFloatingWindows());
  }

  private commonWebPreferences(): Electron.WebPreferences {
    return {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    };
  }

  private attachSafeExternalLinks(win: BrowserWindow): void {
    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void shell.openExternal(url);
        }
      } catch {
        // ignore invalid URLs
      }
      return { action: 'deny' };
    });
  }

  private createMainWindow(): void {
    const { workArea } = screen.getPrimaryDisplay();
    const width = Math.min(1160, Math.round(workArea.width * 0.86));
    const height = Math.min(760, Math.round(workArea.height * 0.86));

    const win = new BrowserWindow({
      width,
      height,
      minWidth: 780,
      minHeight: 520,
      x: Math.round(workArea.x + (workArea.width - width) / 2),
      y: Math.round(workArea.y + (workArea.height - height) / 2),
      frame: false,
      show: false,
      backgroundColor: '#ffffff',
      icon: createWindowNativeImage(),
      title: 'Lumen Agent',
      webPreferences: this.commonWebPreferences(),
    });

    this.attachSafeExternalLinks(win);
    void win.loadURL(getPageUrl('main'));

    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });

    win.on('focus', () => {
      const activeId = this.store.getActiveConversationId();
      if (activeId) this.store.markRead(activeId);
    });

    win.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        win.hide();
      }
    });

    this.mainWindow = win;
  }

  private getDockBounds(side: DockSide, offsetYRatio: number): Electron.Rectangle {
    const { workArea } = screen.getPrimaryDisplay();
    const x = side === 'left' ? workArea.x : workArea.x + workArea.width - DOCK_WIDTH;
    const minY = workArea.y + 12;
    const maxY = Math.max(minY, workArea.y + workArea.height - DOCK_HEIGHT - 12);
    const y = Math.round(workArea.y + (workArea.height - DOCK_HEIGHT) * offsetYRatio);
    return {
      x,
      y: Math.min(maxY, Math.max(minY, y)),
      width: DOCK_WIDTH,
      height: DOCK_HEIGHT,
    };
  }

  private createDockWindow(): void {
    const dockPrefs = this.store.getSettings().dock;
    const bounds = this.getDockBounds(dockPrefs.side, dockPrefs.offsetYRatio);

    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      focusable: false,
      hasShadow: false,
      show: dockPrefs.visible,
      webPreferences: this.commonWebPreferences(),
    });

    win.setAlwaysOnTop(true, 'floating');
    this.attachSafeExternalLinks(win);
    void win.loadURL(getPageUrl('dock'));

    win.on('closed', () => {
      this.dockWindow = null;
    });

    this.dockWindow = win;
  }

  private getCommandBarBounds(): Electron.Rectangle {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const { workArea } = display;
    return {
      x: Math.round(workArea.x + (workArea.width - CMD_WIDTH) / 2),
      y: Math.round(workArea.y + 24),
      width: CMD_WIDTH,
      height: CMD_HEIGHT,
    };
  }

  private createCommandBarWindow(): void {
    const bounds = this.getCommandBarBounds();

    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      hasShadow: false,
      show: false,
      webPreferences: this.commonWebPreferences(),
    });

    win.setAlwaysOnTop(true, 'floating');
    this.attachSafeExternalLinks(win);
    void win.loadURL(getPageUrl('command-bar'));

    win.on('show', () => {
      this.store.setCommandBarOpen(true);
    });

    win.on('hide', () => {
      this.store.setCommandBarOpen(false);
    });

    win.on('blur', () => {
      // Critical UX contract: never auto-hide the top command bar while Agent is running
      if (this.store.isCommandBarRunning()) return;
      if (this.blurHideTimer) clearTimeout(this.blurHideTimer);
      this.blurHideTimer = setTimeout(() => {
        this.blurHideTimer = null;
        if (
          this.commandBarWindow &&
          !this.commandBarWindow.isDestroyed() &&
          this.commandBarWindow.isVisible() &&
          !this.commandBarWindow.isFocused() &&
          !this.store.isCommandBarRunning()
        ) {
          this.hideCommandBar();
        }
      }, 120);
    });

    win.on('closed', () => {
      this.commandBarWindow = null;
    });

    this.commandBarWindow = win;
  }

  private createTray(): void {
    const tray = new Tray(createTrayNativeImage());
    tray.setToolTip('Lumen');
    const menu = Menu.buildFromTemplate([
      {
        label: '唤起顶部工具栏',
        click: () => this.showCommandBar(),
      },
      {
        label: '打开主窗口',
        click: () => this.openMainWindow(),
      },
      {
        label: '显示/隐藏侧边悬浮窗',
        click: () => {
          const cur = this.store.getSettings();
          const nextVisible = !cur.dock.visible;
          const next = applySettingsPatch(cur, { dock: { visible: nextVisible } });
          this.store.setSettings(next);
          if (this.dockWindow && !this.dockWindow.isDestroyed()) {
            if (nextVisible) this.dockWindow.showInactive();
            else this.dockWindow.hide();
          }
        },
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          this.isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => this.openMainWindow());
    this.tray = tray;
  }

  public showCommandBar(): void {
    if (!this.commandBarWindow || this.commandBarWindow.isDestroyed()) {
      this.createCommandBarWindow();
    }
    const win = this.commandBarWindow!;
    if (this.blurHideTimer) {
      clearTimeout(this.blurHideTimer);
      this.blurHideTimer = null;
    }
    const bounds = this.getCommandBarBounds();
    win.setBounds(bounds, false);
    win.show();
    win.focus();
    win.webContents.focus();
  }

  public hideCommandBar(): void {
    if (this.commandBarWindow && !this.commandBarWindow.isDestroyed()) {
      this.commandBarWindow.hide();
    }
  }

  public toggleCommandBar(): void {
    if (this.commandBarWindow && !this.commandBarWindow.isDestroyed() && this.commandBarWindow.isVisible()) {
      this.hideCommandBar();
    } else {
      this.showCommandBar();
    }
  }

  public openMainWindow(conversationId?: string | null): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      this.createMainWindow();
    }
    const win = this.mainWindow!;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (conversationId) {
      this.store.selectConversation(conversationId);
    } else {
      const activeId = this.store.getActiveConversationId();
      if (activeId) this.store.markRead(activeId);
    }
  }

  public dragDockStart(): void {
    if (!this.dockWindow || this.dockWindow.isDestroyed()) return;
    const [x, y] = this.dockWindow.getPosition();
    this.dragOrigin = { x, y };
  }

  public dragDockMove(deltaX: number, deltaY: number): void {
    if (!this.dockWindow || this.dockWindow.isDestroyed()) return;
    if (!this.dragOrigin) {
      this.dragDockStart();
    }
    const origin = this.dragOrigin!;
    const { workArea } = screen.getDisplayNearestPoint({
      x: origin.x + Math.round(deltaX),
      y: origin.y + Math.round(deltaY),
    });
    const nextX = Math.min(
      workArea.x + workArea.width - DOCK_WIDTH,
      Math.max(workArea.x, Math.round(origin.x + deltaX))
    );
    const nextY = Math.min(
      workArea.y + workArea.height - DOCK_HEIGHT - 8,
      Math.max(workArea.y + 8, Math.round(origin.y + deltaY))
    );
    this.dockWindow.setPosition(nextX, nextY, false);
  }

  public dragDockEnd(): void {
    this.dragOrigin = null;
    if (!this.dockWindow || this.dockWindow.isDestroyed()) return;
    const [x, y] = this.dockWindow.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x, y });
    const midX = x + DOCK_WIDTH / 2;
    const screenMid = workArea.x + workArea.width / 2;
    const side: DockSide = midX < screenMid ? 'left' : 'right';
    const ratio = (y - workArea.y) / Math.max(1, workArea.height - DOCK_HEIGHT);
    const clampedRatio = Math.min(0.88, Math.max(0.08, ratio));

    const bounds = this.getDockBounds(side, clampedRatio);
    this.dockWindow.setBounds(bounds, true);

    const next = applySettingsPatch(this.store.getSettings(), {
      dock: { side, offsetYRatio: clampedRatio },
    });
    this.store.setSettings(next);
  }

  public showDockContextMenu(): void {
    const menu = Menu.buildFromTemplate([
      { label: '唤起顶部工具栏', click: () => this.showCommandBar() },
      { label: '打开主窗口', click: () => this.openMainWindow() },
      { type: 'separator' },
      {
        label: '隐藏侧边悬浮窗',
        click: () => {
          const next = applySettingsPatch(this.store.getSettings(), {
            dock: { visible: false },
          });
          this.store.setSettings(next);
          this.dockWindow?.hide();
        },
      },
      {
        label: '退出',
        click: () => {
          this.isQuitting = true;
          app.quit();
        },
      },
    ]);
    menu.popup({ window: this.dockWindow ?? undefined });
  }

  public repositionFloatingWindows(): void {
    if (this.dockWindow && !this.dockWindow.isDestroyed()) {
      const dockPrefs = this.store.getSettings().dock;
      this.dockWindow.setBounds(this.getDockBounds(dockPrefs.side, dockPrefs.offsetYRatio), false);
    }
    if (this.commandBarWindow && !this.commandBarWindow.isDestroyed() && this.commandBarWindow.isVisible()) {
      this.commandBarWindow.setBounds(this.getCommandBarBounds(), false);
    }
  }

  public handleMainWindowControl(action: 'minimize' | 'maximize' | 'close'): void {
    const win = this.mainWindow;
    if (!win || win.isDestroyed()) return;
    if (action === 'minimize') win.minimize();
    else if (action === 'maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else {
      win.hide();
    }
  }

  public isMainFocused(): boolean {
    return Boolean(this.mainWindow && !this.mainWindow.isDestroyed() && this.mainWindow.isFocused());
  }

  public broadcast(event: StreamEventPayload): void {
    const windows = [this.mainWindow, this.dockWindow, this.commandBarWindow];
    for (const win of windows) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('llai:event', event);
      }
    }
  }

  public destroyTray(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
