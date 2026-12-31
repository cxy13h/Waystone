import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  BrowserWindow,
  Menu,
  Tray,
  app,
  screen,
  session,
  shell,
} from 'electron';
import type { StreamEventPayload } from '../shared/types';
import { applySettingsPatch } from './config';
import { createTrayNativeImage, createWindowNativeImage } from './icon';
import {
  LOGIN_CHROME_UA,
  POE2_COOKIE_DOMAIN,
  POE2_LOGIN_URL,
  isTrade2AuthenticatedUrl,
} from './poe2/auth';
import type { AppStore } from './store';

const LOGIN_PARTITION = 'persist:poe2login';

const ISLAND_COLLAPSED_W = 196;
const ISLAND_COLLAPSED_H = 42;
const ISLAND_EXPANDED_W = 636;
const ISLAND_EXPANDED_H_SHORT = 86;
const ISLAND_EXPANDED_H_TALL = 148;

function getPreloadPath(): string {
  return resolve(__dirname, '../preload/index.cjs');
}

function getPageUrl(pageName: 'main' | 'island'): string {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    return `${devUrl}/${pageName}.html`;
  }
  return pathToFileURL(resolve(__dirname, `../renderer/${pageName}.html`)).toString();
}

export class WindowManager {
  public mainWindow: BrowserWindow | null = null;
  public islandWindow: BrowserWindow | null = null;
  public loginWindow: BrowserWindow | null = null;
  private tray: Tray | null = null;
  private isQuitting = false;
  private dragOriginX: number | null = null;
  private blurCollapseTimer: NodeJS.Timeout | null = null;
  private topMostTimer: NodeJS.Timeout | null = null;
  private islandMenuOpen = false;
  private showMainOnReady = true;
  private islandTall = false;
  private onPoeLoginSuccess: ((poesessid: string) => void) | null = null;

  constructor(private readonly store: AppStore) {}

  public setLoginSuccessHandler(fn: (poesessid: string) => void): void {
    this.onPoeLoginSuccess = fn;
  }

  public setQuitting(quitting: boolean): void {
    this.isQuitting = quitting;
    if (quitting) this.stopTopMostWatchdog();
  }

  public init(opts: { requireLogin?: boolean } = {}): void {
    this.showMainOnReady = !opts.requireLogin;
    this.setupMediaPermissions();
    this.createMainWindow();
    this.createIslandWindow(this.showMainOnReady);
    this.createTray();

    screen.on('display-metrics-changed', () => this.repositionIsland());
    screen.on('display-added', () => this.repositionIsland());
    screen.on('display-removed', () => this.repositionIsland());

    if (opts.requireLogin) {
      void this.openLoginWindow({ fresh: true, revealMainOnClose: true });
    }
  }

  private commonWebPreferences(extra?: Partial<Electron.WebPreferences>): Electron.WebPreferences {
    return {
      preload: getPreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      ...extra,
    };
  }

  private setupMediaPermissions(): void {
    const devUrl = process.env.VITE_DEV_SERVER_URL;
    const isTrustedOrigin = (rawUrl: string): boolean => {
      if (!rawUrl) return false;
      if (rawUrl.startsWith('file://')) return true;
      if (devUrl) {
        try {
          return new URL(rawUrl).origin === new URL(devUrl).origin;
        } catch {
          return false;
        }
      }
      return false;
    };

    const defaultSess = session.defaultSession;
    defaultSess.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const origin = details?.requestingUrl || webContents.getURL();
      if (permission === 'media' && isTrustedOrigin(origin)) {
        callback(true);
        return;
      }
      callback(false);
    });
    defaultSess.setPermissionCheckHandler((webContents, permission, requestingOrigin) => {
      const origin = requestingOrigin || webContents?.getURL() || '';
      if (permission === 'media' && isTrustedOrigin(origin)) {
        return true;
      }
      return false;
    });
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
      title: 'Lumen',
      webPreferences: this.commonWebPreferences(),
    });

    this.attachSafeExternalLinks(win);
    void win.loadURL(getPageUrl('main'));

    win.once('ready-to-show', () => {
      if (this.showMainOnReady) {
        win.show();
        win.focus();
      }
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

  private getIslandBounds(expanded: boolean, tall = false): Electron.Rectangle {
    const { workArea } = screen.getPrimaryDisplay();
    const ratio = this.store.getSettings().island.offsetXRatio;
    const width = expanded ? ISLAND_EXPANDED_W : ISLAND_COLLAPSED_W;
    const height = expanded
      ? tall
        ? ISLAND_EXPANDED_H_TALL
        : ISLAND_EXPANDED_H_SHORT
      : ISLAND_COLLAPSED_H;
    const centerX = workArea.x + workArea.width * ratio;
    const minX = workArea.x + 8;
    const maxX = Math.max(minX, workArea.x + workArea.width - width - 8);
    const x = Math.min(maxX, Math.max(minX, Math.round(centerX - width / 2)));
    const y = workArea.y + (expanded ? 10 : 4);
    return { x, y, width, height };
  }

  private createIslandWindow(allowShow = true): void {
    const islandPrefs = this.store.getSettings().island;
    const bounds = this.getIslandBounds(false, false);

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
      show: allowShow && islandPrefs.visible,
      webPreferences: this.commonWebPreferences({ backgroundThrottling: false }),
    });

    this.ensureIslandOnTop(win);
    try {
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    } catch {
      // ignore if unsupported on current platform
    }
    this.attachSafeExternalLinks(win);
    void win.loadURL(getPageUrl('island'));

    win.on('show', () => {
      this.ensureIslandOnTop(win);
    });

    win.on('blur', () => {
      if (!this.store.isIslandExpanded()) return;
      // Keep running or active voice capture visible on blur
      if (this.store.isCommandBarRunning() || this.store.isVoiceActive()) return;
      if (this.blurCollapseTimer) clearTimeout(this.blurCollapseTimer);
      this.blurCollapseTimer = setTimeout(() => {
        this.blurCollapseTimer = null;
        if (
          this.islandWindow &&
          !this.islandWindow.isDestroyed() &&
          this.store.isIslandExpanded() &&
          !this.islandWindow.isFocused() &&
          !this.store.isCommandBarRunning() &&
          !this.store.isVoiceActive()
        ) {
          this.collapseIsland();
        }
      }, 120);
    });

    win.on('closed', () => {
      this.stopTopMostWatchdog();
      this.islandWindow = null;
    });

    this.islandWindow = win;
    this.startTopMostWatchdog();
  }

  /**
   * Re-asserts highest Electron topmost band (`screen-saver`) so the island stays
   * above borderless-fullscreen apps/games and survives Windows HWND_TOPMOST z-order decay.
   */
  public ensureIslandOnTop(target?: BrowserWindow | null): void {
    const win = target ?? this.islandWindow;
    if (!win || win.isDestroyed() || this.islandMenuOpen || this.isQuitting) return;
    win.setAlwaysOnTop(true, 'screen-saver', 1);
    win.moveTop();
  }

  private startTopMostWatchdog(): void {
    if (this.topMostTimer) return;
    this.topMostTimer = setInterval(() => {
      if (
        this.isQuitting ||
        this.islandMenuOpen ||
        !this.store.getSettings().island.visible ||
        !this.islandWindow ||
        this.islandWindow.isDestroyed() ||
        !this.islandWindow.isVisible()
      ) {
        return;
      }
      this.ensureIslandOnTop(this.islandWindow);
    }, 2500);
  }

  private stopTopMostWatchdog(): void {
    if (this.topMostTimer) {
      clearInterval(this.topMostTimer);
      this.topMostTimer = null;
    }
  }

  public showIslandInactive(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return;
    this.islandWindow.showInactive();
    this.ensureIslandOnTop(this.islandWindow);
  }

  /**
   * Expands the island visually above fullscreen/borderless games WITHOUT stealing
   * keyboard or mouse focus (`focusable: false` + `showInactive()`), used for voice wake-up.
   */
  public expandIslandInactive(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) {
      this.createIslandWindow(true);
    }
    const win = this.islandWindow!;
    if (this.blurCollapseTimer) {
      clearTimeout(this.blurCollapseTimer);
      this.blurCollapseTimer = null;
    }
    this.store.setIslandExpanded(true);
    win.setFocusable(false);
    const bounds = this.getIslandBounds(true, this.islandTall);
    win.setBounds(bounds, false);
    win.showInactive();
    this.ensureIslandOnTop(win);
  }

  public expandIsland(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) {
      this.createIslandWindow(true);
    }
    const win = this.islandWindow!;
    if (this.blurCollapseTimer) {
      clearTimeout(this.blurCollapseTimer);
      this.blurCollapseTimer = null;
    }
    this.store.setIslandExpanded(true);
    const bounds = this.getIslandBounds(true, this.islandTall);
    win.setBounds(bounds, false);
    win.setFocusable(true);
    win.show();
    this.ensureIslandOnTop(win);
    win.focus();
    win.webContents.focus();
  }

  public collapseIsland(): void {
    if (this.blurCollapseTimer) {
      clearTimeout(this.blurCollapseTimer);
      this.blurCollapseTimer = null;
    }
    this.islandTall = false;
    this.store.setIslandExpanded(false);
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return;
    const win = this.islandWindow;
    win.setFocusable(false);
    win.setBounds(this.getIslandBounds(false, false), false);
    if (this.store.getSettings().island.visible) {
      win.showInactive();
      this.ensureIslandOnTop(win);
    } else {
      win.hide();
    }
  }

  public setIslandTall(tall: boolean): void {
    if (this.islandTall === tall) return;
    this.islandTall = tall;
    if (
      this.islandWindow &&
      !this.islandWindow.isDestroyed() &&
      this.store.isIslandExpanded()
    ) {
      this.islandWindow.setBounds(this.getIslandBounds(true, tall), false);
      this.ensureIslandOnTop(this.islandWindow);
    }
  }

  public toggleCommandBar(): void {
    if (this.store.isIslandExpanded()) {
      this.collapseIsland();
    } else {
      this.expandIsland();
    }
  }

  public dragIslandStart(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed() || this.store.isIslandExpanded()) {
      return;
    }
    const [x] = this.islandWindow.getPosition();
    this.dragOriginX = x;
  }

  public dragIslandMove(deltaX: number): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed() || this.store.isIslandExpanded()) {
      return;
    }
    if (this.dragOriginX === null) this.dragIslandStart();
    const { workArea } = screen.getPrimaryDisplay();
    const nextX = Math.min(
      workArea.x + workArea.width - ISLAND_COLLAPSED_W - 8,
      Math.max(workArea.x + 8, Math.round((this.dragOriginX ?? workArea.x) + deltaX))
    );
    this.islandWindow.setPosition(nextX, workArea.y + 4, false);
  }

  public dragIslandEnd(): void {
    this.dragOriginX = null;
    if (!this.islandWindow || this.islandWindow.isDestroyed() || this.store.isIslandExpanded()) {
      return;
    }
    const [x] = this.islandWindow.getPosition();
    const { workArea } = screen.getPrimaryDisplay();
    const center = x + ISLAND_COLLAPSED_W / 2;
    const ratio = (center - workArea.x) / Math.max(1, workArea.width);
    const clampedRatio = Math.min(0.88, Math.max(0.12, ratio));
    const next = applySettingsPatch(this.store.getSettings(), {
      island: { offsetXRatio: clampedRatio },
    });
    this.store.setSettings(next);
    this.islandWindow.setBounds(this.getIslandBounds(false, false), false);
    this.ensureIslandOnTop(this.islandWindow);
  }

  public showIslandContextMenu(): void {
    const menu = Menu.buildFromTemplate([
      {
        label: this.store.isIslandExpanded() ? '收起悬浮栏' : '展开输入栏',
        click: () => this.toggleCommandBar(),
      },
      { label: '打开主窗口', click: () => this.openMainWindow() },
      { label: '登录市集账号', click: () => void this.openLoginWindow({ fresh: true }) },
      { type: 'separator' },
      {
        label: '重置到顶部居中',
        click: () => {
          const next = applySettingsPatch(this.store.getSettings(), {
            island: { offsetXRatio: 0.5 },
          });
          this.store.setSettings(next);
          this.repositionIsland();
        },
      },
      {
        label: '隐藏顶部悬浮栏',
        click: () => {
          const next = applySettingsPatch(this.store.getSettings(), {
            island: { visible: false },
          });
          this.store.setSettings(next);
          this.store.setIslandExpanded(false);
          this.islandWindow?.hide();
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
    this.islandMenuOpen = true;
    menu.popup({
      window: this.islandWindow ?? undefined,
      callback: () => {
        this.islandMenuOpen = false;
        if (this.store.getSettings().island.visible) {
          this.ensureIslandOnTop(this.islandWindow);
        }
      },
    });
  }

  public repositionIsland(): void {
    if (!this.islandWindow || this.islandWindow.isDestroyed()) return;
    const expanded = this.store.isIslandExpanded();
    this.islandWindow.setBounds(this.getIslandBounds(expanded, this.islandTall), false);
    if (this.islandWindow.isVisible()) {
      this.ensureIslandOnTop(this.islandWindow);
    }
  }

  private createTray(): void {
    const tray = new Tray(createTrayNativeImage());
    tray.setToolTip('Lumen');
    const menu = Menu.buildFromTemplate([
      {
        label: '展开顶部悬浮栏',
        click: () => this.expandIsland(),
      },
      {
        label: '打开主窗口',
        click: () => this.openMainWindow(),
      },
      {
        label: '登录市集账号',
        click: () => void this.openLoginWindow({ fresh: true }),
      },
      {
        label: '显示/隐藏顶部悬浮栏',
        click: () => {
          const cur = this.store.getSettings();
          const nextVisible = !cur.island.visible;
          const next = applySettingsPatch(cur, { island: { visible: nextVisible } });
          this.store.setSettings(next);
          if (this.islandWindow && !this.islandWindow.isDestroyed()) {
            if (nextVisible) this.showIslandInactive();
            else {
              this.store.setIslandExpanded(false);
              this.islandWindow.hide();
            }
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

  public async clearPoeLoginSession(): Promise<void> {
    const loginSession = session.fromPartition(LOGIN_PARTITION);
    await loginSession.clearStorageData({ storages: ['cookies'] });
  }

  public async openLoginWindow(
    opts: { fresh?: boolean; revealMainOnClose?: boolean } = {}
  ): Promise<void> {
    if (this.loginWindow && !this.loginWindow.isDestroyed()) {
      this.loginWindow.show();
      this.loginWindow.focus();
      return;
    }

    const loginSession = session.fromPartition(LOGIN_PARTITION);
    loginSession.setUserAgent(LOGIN_CHROME_UA);

    if (opts.fresh) {
      await loginSession.clearStorageData({ storages: ['cookies'] }).catch(() => {});
    }

    const win = new BrowserWindow({
      width: 980,
      height: 700,
      minWidth: 760,
      minHeight: 560,
      title: '登录《流放之路：降临》',
      backgroundColor: '#ffffff',
      icon: createWindowNativeImage(),
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        session: loginSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.removeMenu();

    let captured = false;

    const tryCapture = async () => {
      if (captured || win.isDestroyed()) return;
      const curUrl = win.webContents.getURL();
      if (!isTrade2AuthenticatedUrl(curUrl)) return;

      const cookies = await loginSession.cookies
        .get({ url: POE2_COOKIE_DOMAIN, name: 'POESESSID' })
        .catch(() => []);
      const value = cookies[0]?.value?.trim();
      if (!value) return;

      captured = true;
      this.onPoeLoginSuccess?.(value);
      if (!win.isDestroyed()) win.close();
      this.showMainAndIsland();
    };

    const onCookieChanged = (
      _e: Electron.Event,
      cookie: Electron.Cookie,
      _cause: string,
      removed: boolean
    ) => {
      if (!removed && cookie.name === 'POESESSID' && cookie.domain?.includes('poe.game.qq.com')) {
        void tryCapture();
      }
    };
    loginSession.cookies.on('changed', onCookieChanged);

    win.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          void win.loadURL(url);
        }
      } catch {
        // ignore invalid URL
      }
      return { action: 'deny' };
    });

    win.webContents.on('did-navigate', () => void tryCapture());
    win.webContents.on('did-redirect-navigation', () => void tryCapture());
    win.webContents.on('did-finish-load', () => void tryCapture());

    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });

    win.on('closed', () => {
      loginSession.cookies.removeListener('changed', onCookieChanged);
      this.loginWindow = null;
      if (opts.revealMainOnClose && !captured && !this.isQuitting) {
        this.showMainAndIsland();
      }
    });

    this.loginWindow = win;
    void win.loadURL(POE2_LOGIN_URL);
  }

  private showMainAndIsland(): void {
    this.showMainOnReady = true;
    this.openMainWindow();
    if (
      this.islandWindow &&
      !this.islandWindow.isDestroyed() &&
      this.store.getSettings().island.visible
    ) {
      this.showIslandInactive();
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
    const windows = [this.mainWindow, this.islandWindow];
    for (const win of windows) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send('llai:event', event);
      }
    }
  }

  public destroyTray(): void {
    this.stopTopMostWatchdog();
    this.tray?.destroy();
    this.tray = null;
  }
}
