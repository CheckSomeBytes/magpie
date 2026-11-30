/**
 * Assigning a global hotkey to one of Magpie's actions. Pure.
 *
 * A key can drive only one action, so taking a key that another action holds
 * moves it: the previous holder is left unbound and named in the result.
 */
import { CAPTURE_MODES, CAPTURE_MODE_LABELS, type CaptureMode, type Settings } from './ipc';

/** `region`, `repeat`, or `pipeline:<id>`; the same keys HotkeyStatus.mode uses. */
export type HotkeyTarget = string;

export interface HotkeyAssignment {
  patch: Partial<Settings>;
  /** Label of the action that held the key before, if any. */
  movedFrom?: string;
}

const same = (a: string, b: string): boolean => !!a && a.toLowerCase() === b.toLowerCase();

export function assignHotkey(s: Settings, target: HotkeyTarget, accelerator: string): HotkeyAssignment {
  const hotkeys = { ...s.hotkeys };
  let repeatHotkey = s.repeatHotkey;
  let pipelines = s.pipelines;
  let movedFrom: string | undefined;

  for (const m of CAPTURE_MODES) {
    if (m !== target && same(hotkeys[m], accelerator)) {
      hotkeys[m] = '';
      movedFrom = CAPTURE_MODE_LABELS[m];
    }
  }
  if (target !== 'repeat' && same(repeatHotkey, accelerator)) {
    repeatHotkey = '';
    movedFrom = 'Repeat last capture';
  }
  pipelines = pipelines.map((p) => {
    if (`pipeline:${p.id}` === target || !same(p.hotkey, accelerator)) return p;
    movedFrom = p.name;
    return { ...p, hotkey: '' };
  });

  if (target === 'repeat') repeatHotkey = accelerator;
  else if (target.startsWith('pipeline:')) pipelines = pipelines.map((p) => (`pipeline:${p.id}` === target ? { ...p, hotkey: accelerator } : p));
  else if ((CAPTURE_MODES as readonly string[]).includes(target)) hotkeys[target as CaptureMode] = accelerator;

  return { patch: { hotkeys, repeatHotkey, pipelines }, ...(movedFrom ? { movedFrom } : {}) };
}
