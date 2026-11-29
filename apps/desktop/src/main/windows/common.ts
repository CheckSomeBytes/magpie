import { BrowserWindow, type BrowserWindowConstructorOptions } from 'electron';
import { join } from 'node:path';
import appIcon from '../../../resources/icons/icon.png?asset';
import { CH } from '../../shared/ipc';

export type Page = 'overlay' | 'app' | 'tray' | 'settings' | 'scroll' | 'ocr' | 'record' | 'video';

/** Ground token: the window background before the page paints. */
export const GROUND = '#16181D';
const TITLEBAR_H = 40;

export interface AppWindowOptions extends BrowserWindowConstructorOptions {
  /**
   * Use Magpie's own title bar. Frameless everywhere; on Windows the caption
   * buttons stay native (titleBarOverlay) so Snap Layouts keep working.
   */
  customChrome?: boolean;
  /** Appended to the page URL (initial view, section…). */
  hash?: string;
}

export function createAppWindow(page: Page, opts: AppWindowOptions): BrowserWindow {
  const { customChrome, hash, ...rest } = opts;
  const chrome: BrowserWindowConstructorOptions = customChrome
    ? process.platform === 'win32'
      ? { titleBarStyle: 'hidden', titleBarOverlay: { color: GROUND, symbolColor: '#9AA0B0', height: TITLEBAR_H } }
      : { frame: false }
    : {};
  const win = new BrowserWindow({
    show: false,
    icon: appIcon,
    autoHideMenuBar: true,
    backgroundColor: GROUND,
    ...chrome,
    ...rest,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      ...rest.webPreferences,
    },
  });

  // No navigation away from our own pages, no popups.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  if (customChrome) {
    const send = () => !win.isDestroyed() && win.webContents.send(CH.winMaximized, win.isMaximized());
    win.on('maximize', send);
    win.on('unmaximize', send);
  }

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  const suffix = hash ? `#${hash}` : '';
  if (devUrl) void win.loadURL(`${devUrl}/${page}/index.html${suffix}`);
  else void win.loadFile(join(__dirname, `../renderer/${page}/index.html`), hash ? { hash } : undefined);
  return win;
}

export { appIcon };
