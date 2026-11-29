/**
 * Build an Electron accelerator string from a DOM KeyboardEvent-like object.
 * Returns null while only modifiers are held.
 */
export interface KeyLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

const CODE_MAP: Record<string, string> = {
  PrintScreen: 'PrintScreen',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Escape: 'Escape',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  ScrollLock: 'Scrolllock',
  Pause: 'MediaPlayPause',
};

export function acceleratorFromEvent(e: KeyLike): string | null {
  const { code } = e;
  if (/^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/.test(code) || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) {
    return null;
  }
  let key: string | undefined;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code;
  else if (/^Numpad[0-9]$/.test(code)) key = 'num' + code.slice(6);
  else key = CODE_MAP[code];
  if (!key) return null;

  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  return [...mods, key].join('+');
}

const CAP_NAMES: Record<string, string> = {
  control: 'Ctrl',
  ctrl: 'Ctrl',
  commandorcontrol: 'Ctrl',
  cmdorctrl: 'Ctrl',
  command: 'Super',
  cmd: 'Super',
  super: 'Super',
  meta: 'Super',
  alt: 'Alt',
  option: 'Alt',
  altgr: 'AltGr',
  shift: 'Shift',
  printscreen: 'PrtSc',
  escape: 'Esc',
  esc: 'Esc',
  return: 'Enter',
  enter: 'Enter',
  plus: '+',
  space: 'Space',
  backspace: 'Bksp',
  delete: 'Del',
  insert: 'Ins',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  scrolllock: 'ScrLk',
  mediaplaypause: 'Pause',
};

/** "Control+Shift+PrintScreen" → ["Ctrl", "Shift", "PrtSc"]: one entry per keycap. */
export function acceleratorCaps(acc: string): string[] {
  if (!acc) return [];
  // "Control++" means the plus key; split on '+' that separates parts only.
  const parts = acc.split(/\+(?!$)/).filter(Boolean);
  return parts.map((p) => {
    const named = CAP_NAMES[p.toLowerCase()];
    if (named) return named;
    if (/^num[0-9]$/i.test(p)) return `Num${p.slice(3)}`;
    return p.length === 1 ? p.toUpperCase() : p;
  });
}

/** Plain-text form for titles and aria labels: "Ctrl Shift PrtSc". */
export function acceleratorLabel(acc: string): string {
  return acceleratorCaps(acc).join(' ');
}
