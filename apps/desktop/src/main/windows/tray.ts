/**
 * The tray window: a keyboard-first command list (capture, recent captures,
 * app commands). It behaves like a popover: it hides when it loses focus.
 */
import type { BrowserWindow } from 'electron';
import { CH } from '../../shared/ipc';
import { createAppWindow } from './common';

let win: BrowserWindow | null = null;

export function showTrayWindow(): BrowserWindow {
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    win.webContents.send(CH.trayShown);
    return win;
  }
  const w = createAppWindow('tray', {
    width: 544,
    height: 714,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    title: 'Magpie',
    customChrome: true,
  });
  win = w;
  w.once('ready-to-show', () => {
    w.show();
    w.focus();
  });
  // Popover: gone as soon as the user is somewhere else.
  w.on('blur', () => {
    if (!w.isDestroyed() && w.isVisible() && !w.webContents.isDevToolsOpened()) w.hide();
  });
  w.on('closed', () => {
    if (win === w) win = null;
  });
  return w;
}

export function hideTrayWindow(): void {
  if (win && !win.isDestroyed()) win.hide();
}

/** Hide it before a capture so it isn't in the shot. Returns true if it was visible. */
export function hideTrayForCapture(): boolean {
  if (win && !win.isDestroyed() && win.isVisible()) {
    win.hide();
    return true;
  }
  return false;
}
