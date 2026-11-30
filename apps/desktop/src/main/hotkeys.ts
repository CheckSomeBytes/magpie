/**
 * Global hotkeys (§5). On Wayland, globalShortcut goes through the
 * GlobalShortcuts portal; that needs a valid desktopName matching an
 * installed .desktop file or GNOME silently denies every bind.
 */
import { globalShortcut } from 'electron';
import type { CaptureMode, HotkeyStatus, Settings } from '../shared/ipc';

let status: HotkeyStatus[] = [];

export function registerHotkeys(
  s: Settings,
  onCapture: (mode: CaptureMode) => void,
  onPipeline: (id: string) => void,
  onRepeat: () => void,
): HotkeyStatus[] {
  globalShortcut.unregisterAll();
  const bind = (mode: HotkeyStatus['mode'], accelerator: string, fn: () => void): HotkeyStatus => {
    if (!accelerator) return { mode, accelerator, ok: false };
    let ok = false;
    try {
      ok = globalShortcut.register(accelerator, fn);
    } catch (err) {
      console.warn(`[hotkeys] ${accelerator} rejected`, err);
    }
    if (ok) return { mode, accelerator, ok };
    console.warn(`[hotkeys] could not register ${accelerator} for ${mode} (taken by another app or denied by the portal)`);
    return { mode, accelerator, ok, ...whyNotBound(accelerator) };
  };
  status = [
    ...(Object.keys(s.hotkeys) as CaptureMode[]).map((mode) => bind(mode, s.hotkeys[mode], () => onCapture(mode))),
    ...(s.repeatHotkey ? [bind('repeat', s.repeatHotkey, onRepeat)] : []),
    ...s.pipelines.filter((p) => p.hotkey).map((p) => bind(`pipeline:${p.id}`, p.hotkey, () => onPipeline(p.id))),
  ];
  return status;
}

/** Best guess at who holds a key, in a few words, and what Fix should do. */
function whyNotBound(accelerator: string): Pick<HotkeyStatus, 'reason' | 'fix'> {
  const prtsc = /(^|\+)PrintScreen$/i.test(accelerator);
  if (process.platform === 'win32' && prtsc && accelerator.toLowerCase() === 'printscreen') {
    return { reason: 'Held by Snipping Tool', fix: 'snipping-tool' };
  }
  if (process.platform === 'linux' && prtsc) return { reason: 'GNOME also uses Print', fix: 'gnome-shortcuts' };
  if (process.platform === 'linux') return { reason: 'Declined or taken by another app', fix: 'rebind' };
  return { reason: 'Taken by another app', fix: 'rebind' };
}

export function hotkeyStatus(): HotkeyStatus[] {
  return status;
}

/** While the settings UI records a new shortcut (Electron ≥ 42). */
export function suspendHotkeys(suspended: boolean): void {
  const gs = globalShortcut as typeof globalShortcut & { setSuspended?: (s: boolean) => void };
  if (gs.setSuspended) gs.setSuspended(suspended);
}

export function unregisterAllHotkeys(): void {
  globalShortcut.unregisterAll();
}
