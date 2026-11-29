import type { BrowserWindow } from 'electron';
import { CH, SETTINGS_SECTIONS, type SettingsSection } from '../../shared/ipc';
import { createAppWindow } from './common';

let win: BrowserWindow | null = null;
let loaded = false;

/** Settings is its own window. `focus` names a row to jump to (a hotkey's mode). */
export function showSettings(section?: SettingsSection, focus?: string): BrowserWindow {
  const valid = section && SETTINGS_SECTIONS.includes(section) ? section : undefined;
  if (win && !win.isDestroyed()) {
    if (valid && loaded) win.webContents.send(CH.settingsSection, valid, focus);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return win;
  }
  const w = createAppWindow('settings', {
    width: 980,
    height: 700,
    minWidth: 760,
    minHeight: 560,
    title: 'Magpie Settings',
    customChrome: true,
    hash: valid ? `${valid}${focus ? `:${encodeURIComponent(focus)}` : ''}` : undefined,
  });
  win = w;
  loaded = false;
  w.webContents.once('did-finish-load', () => (loaded = true));
  w.once('ready-to-show', () => {
    w.show();
    w.focus();
  });
  w.on('closed', () => {
    if (win === w) win = null;
  });
  return w;
}
