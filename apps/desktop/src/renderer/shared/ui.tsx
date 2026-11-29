/**
 * Shared chrome for every Magpie screen: the mark, badges, keycaps, icons,
 * switches and the custom title bar.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { acceleratorCaps } from '../../shared/accelerator';
import { api } from './api';

// ---- mark -------------------------------------------------------------------

/**
 * The m in crop corners. `size` <= 20 uses the 16 px pixel-fit drawing,
 * larger sizes the 32 grid. Colors come from tokens so the mark follows theme.
 */
export function Mark({ size = 16, symbolic = false }: { size?: number; symbolic?: boolean }) {
  const ink = symbolic ? 'currentColor' : 'var(--teal-ink)';
  if (size <= 20) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="mark">
        {!symbolic && <rect width="16" height="16" rx="3.5" fill="var(--teal)" />}
        <path d="M3.5 5.5V3.5H5.5M10.5 3.5h2v2M12.5 10.5v2h-2M5.5 12.5h-2v-2" fill="none" stroke={ink} strokeWidth="1" strokeLinecap="square" />
        <path d="M5.5 10V6.5H8M8.5 7V10M9 6.5H11M11.5 7V10" fill="none" stroke={ink} strokeWidth="1" strokeLinecap="butt" strokeLinejoin="miter" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="mark">
      {!symbolic && <rect width="32" height="32" rx="7" fill="var(--teal)" />}
      <g fill="none" stroke={ink} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M6 11V6h5M21 6h5v5M26 21v5h-5M11 26H6v-5" />
      </g>
      <g fill="none" stroke={ink} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.5 20v-8M10.5 14.75a2.75 2.75 0 0 1 5.5 0V20M16 14.75a2.75 2.75 0 0 1 5.5 0V20" />
      </g>
    </svg>
  );
}

// ---- status glyphs ----------------------------------------------------------

export type GlyphName = 'dot' | 'check' | 'ring' | 'half' | 'arrow' | 'rec' | 'warn' | 'play';

/** Every status badge pairs its color with one of these shapes. */
export function Glyph({ name }: { name: GlyphName }) {
  const p = { className: 'glyph', viewBox: '0 0 10 10', 'aria-hidden': true } as const;
  switch (name) {
    case 'dot':
      return (
        <svg {...p}>
          <circle cx="5" cy="5" r="3" fill="currentColor" />
        </svg>
      );
    case 'check':
      return (
        <svg {...p}>
          <path d="M1.8 5.2l2.1 2.1 4.3-4.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'ring':
      return (
        <svg {...p}>
          <circle cx="5" cy="5" r="3.2" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case 'half':
      return (
        <svg {...p}>
          <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <path d="M5 1.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" />
        </svg>
      );
    case 'arrow':
      return (
        <svg {...p}>
          <path d="M2 5h6M5.5 2.5L8 5 5.5 7.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'rec':
      return (
        <svg {...p}>
          <circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="1.2" />
          <circle cx="5" cy="5" r="2.2" fill="currentColor" />
        </svg>
      );
    case 'warn':
      return (
        <svg {...p}>
          <path d="M5 1.2L9.2 8.6H.8z" fill="currentColor" />
          <path d="M5 4v2M5 7.2v.1" stroke="var(--tag)" strokeWidth="1.1" strokeLinecap="round" />
        </svg>
      );
    case 'play':
      return (
        <svg {...p}>
          <path d="M3 1.8l5.2 3.2L3 8.2z" fill="currentColor" />
        </svg>
      );
  }
}

type Tone = 'tag' | 'teal' | 'mustard' | 'coral';

export function Badge({
  tone = 'tag',
  glyph,
  size,
  selected,
  title,
  children,
}: {
  tone?: Tone;
  glyph?: GlyphName;
  size?: 'sm' | 'lg';
  selected?: boolean;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <span className={['badge', tone !== 'tag' && tone, size, selected && 'selected'].filter(Boolean).join(' ')} title={title}>
      {glyph && <Glyph name={glyph} />}
      {children}
    </span>
  );
}

/** The "everything stays on this machine" badge. */
export function LocalBadge({ size }: { size?: 'sm' | 'lg' }) {
  return (
    <Badge tone="teal" glyph="dot" size={size} title="Nothing leaves this machine">
      Local
    </Badge>
  );
}

/** A tag pill, optionally removable. */
export function TagPill({ name, onRemove, size }: { name: string; onRemove?: () => void; size?: 'sm' | 'lg' }) {
  return (
    <Badge size={size}>
      {name}
      {onRemove && (
        <button aria-label={`Remove tag ${name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </Badge>
  );
}

// ---- keycaps ------------------------------------------------------------------

/** "Control+Shift+PrintScreen" renders as three caps. Pass `keys` for literal caps. */
export function Keycaps({ accelerator, keys }: { accelerator?: string; keys?: string[] }) {
  const caps = keys ?? acceleratorCaps(accelerator ?? '');
  if (!caps.length) return null;
  return (
    <span className="kbds">
      {caps.map((c, i) => (
        <kbd key={i}>{c}</kbd>
      ))}
    </span>
  );
}

// ---- switch ---------------------------------------------------------------------

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />;
}

// ---- icons ------------------------------------------------------------------------

const ICONS = {
  window: 'M2.5 3.5h11v9h-11zM2.5 6h11',
  region: 'M2.5 5V2.5H5M11 2.5h2.5V5M13.5 11v2.5H11M5 13.5H2.5V11M6 6h4v4H6z',
  full: 'M1.5 3h13v8.5h-13zM5.5 14h5M8 11.5V14',
  scroll: 'M4 2.5h8v11H4zM8 5v6M6.2 6.8L8 5l1.8 1.8M6.2 9.2L8 11l1.8-1.8',
  record: 'M8 3a5 5 0 110 10A5 5 0 018 3z',
  library: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  settings:
    'M8 5.6a2.4 2.4 0 110 4.8 2.4 2.4 0 010-4.8zM8 1.5v1.8M8 12.7v1.8M14.5 8h-1.8M3.3 8H1.5M12.6 3.4l-1.3 1.3M4.7 11.3l-1.3 1.3M12.6 12.6l-1.3-1.3M4.7 4.7L3.4 3.4',
  quit: 'M6.5 2.5h-4v11h4M10 5l3 3-3 3M13 8H6',
  search: 'M7 2.5a4.5 4.5 0 110 9 4.5 4.5 0 010-9zM10.3 10.3l3.2 3.2',
  plus: 'M8 3v10M3 8h10',
  chevronDown: 'M4 6l4 4 4-4',
  chevronUp: 'M4 10l4-4 4 4',
  grid: 'M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM9 9h4.5v4.5H9z',
  list: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  undo: 'M5.5 3.5L2.5 6.5l3 3M2.5 6.5H10a3.5 3.5 0 010 7H7',
  redo: 'M10.5 3.5l3 3-3 3M13.5 6.5H6a3.5 3.5 0 000 7h3',
  minus: 'M3 8h10',
  folder: 'M1.5 4V13h13V5.5H7.5L6 4z',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5V2.5h-8v8h3',
  export: 'M8 10V2.5M5 5.5l3-3 3 3M2.5 9.5v4h11v-4',
  trash: 'M2.5 4.5h11M6 4.5V2.5h4v2M3.8 4.5l.7 9h7l.7-9',
  tag: 'M2.5 2.5h5.5l6 6-5.5 5.5-6-6zM5.3 5.3h.1',
  calendar: 'M2.5 3.5h11v10h-11zM2.5 6.5h11M5 2v3M11 2v3',
  text: 'M3 3.5h10M8 3.5v9M6 12.5h4',
  image: 'M2 3h12v10H2zM2 11l3.5-3.5 3 3 2-2L14 12',
  video: 'M2 4h8.5v8H2zM10.5 7l3.5-2v6l-3.5-2z',
  sort: 'M5 2.5v11M2.5 11L5 13.5 7.5 11M11 13.5v-11M8.5 5L11 2.5 13.5 5',
  close: 'M4 4l8 8M12 4l-8 8',
  clock: 'M8 2.5a5.5 5.5 0 110 11 5.5 5.5 0 010-11zM8 5v3.2l2 1.3',
  open: 'M9.5 2.5h4v4M13.5 2.5L7.5 8.5M11.5 9.5v4h-9v-9h4',
  pin: 'M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2zM8 9.5v4',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const filled = name === 'record';
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="icon">
      <path d={ICONS[name]} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ---- title bar ------------------------------------------------------------------------

export interface MenuItem {
  label: string;
  keys?: string[];
  onClick: () => void;
  disabled?: boolean;
}

export function PopMenu({ items, onClose, style }: { items: Array<MenuItem | 'sep'>; onClose: () => void; style?: React.CSSProperties }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <>
      <div className="menu-scrim" onMouseDown={onClose} />
      <div className="popmenu" role="menu" style={style}>
        {items.map((it, i) =>
          it === 'sep' ? (
            <div key={i} className="sep" />
          ) : (
            <button
              key={i}
              role="menuitem"
              className="item"
              disabled={it.disabled}
              autoFocus={i === 0}
              onClick={() => {
                onClose();
                it.onClick();
              }}
            >
              <span>{it.label}</span>
              {it.keys && <Keycaps keys={it.keys} />}
            </button>
          ),
        )}
      </div>
    </>
  );
}

const DEFAULT_MENU: Array<MenuItem | 'sep'> = [
  { label: 'Open library', keys: ['Ctrl', '1'], onClick: () => api.showMain('library') },
  { label: 'Open project…', keys: ['Ctrl', 'O'], onClick: () => api.openProjectDialog() },
  { label: 'Settings', keys: ['Ctrl', ','], onClick: () => api.openSettings() },
  'sep',
  { label: 'Quit Magpie', keys: ['Ctrl', 'Q'], onClick: () => api.quit() },
];

/**
 * The one custom title bar, identical on Windows 11 and GNOME. On Windows the
 * caption buttons are native (titleBarOverlay) so Snap Layouts keep working;
 * on Linux we draw them.
 */
export function TitleBar({
  left,
  center,
  right,
  menu = DEFAULT_MENU,
  closeLabel = 'Close',
  closeOnly = false,
}: {
  left?: ReactNode;
  center?: ReactNode;
  right?: ReactNode;
  menu?: Array<MenuItem | 'sep'>;
  closeLabel?: string;
  /** Popover windows (the tray command list) only get a close button. */
  closeOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const native = api.platform === 'win32';
  return (
    <header className="titlebar" onDoubleClick={(e) => e.target === e.currentTarget && api.winToggleMaximize()}>
      <div className="tb-left">
        <button className="tb-brand ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} aria-label="Magpie menu">
          <Mark size={16} />
          <span className="wordmark">magpie</span>
        </button>
        {open && <PopMenu items={menu} onClose={() => setOpen(false)} style={{ top: 36, left: 8 }} />}
        {left}
      </div>
      <div className="tb-center" onDoubleClick={(e) => e.target === e.currentTarget && api.winToggleMaximize()}>
        {center}
      </div>
      <div className="tb-right">
        {right}
        {!native && <WindowControls closeLabel={closeLabel} closeOnly={closeOnly} />}
      </div>
    </header>
  );
}

function WindowControls({ closeLabel, closeOnly }: { closeLabel: string; closeOnly: boolean }) {
  const [max, setMax] = useState(false);
  useEffect(() => {
    void api.winIsMaximized().then(setMax);
    return api.onWinMaximized(setMax);
  }, []);
  return (
    <div className="winctl">
      {!closeOnly && (
        <>
        <button className="wc" aria-label="Minimize" onClick={() => api.winMinimize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M0 5.5h10" stroke="currentColor" />
        </svg>
      </button>
      <button className="wc" aria-label={max ? 'Restore' : 'Maximize'} onClick={() => api.winToggleMaximize()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          {max ? <path d="M2.5 .5h7v7M.5 2.5h7v7h-7z" fill="none" stroke="currentColor" /> : <path d="M.5 .5h9v9h-9z" fill="none" stroke="currentColor" />}
        </svg>
      </button>
      </>
      )}
      <button className="wc close" aria-label={closeLabel} onClick={() => api.winClose()}>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M.5 .5l9 9M9.5 .5l-9 9" stroke="currentColor" />
        </svg>
      </button>
    </div>
  );
}

// ---- formatting -----------------------------------------------------------------------

/** "C:\Users\me\OneDrive\Pictures\Magpie" → "~/OneDrive/Pictures/Magpie". */
export function shortPath(p: string, home: string): string {
  if (!p) return '';
  const norm = (s: string) => s.replace(/\\/g, '/').replace(/\/+$/, '');
  const a = norm(p);
  const h = norm(home);
  if (h && (a === h || a.toLowerCase().startsWith(`${h.toLowerCase()}/`))) return `~${a.slice(h.length)}`;
  return a;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

export function fmtTime(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

export function fmtDuration(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '–:––';
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function fmtCount(n: number): string {
  return n.toLocaleString('en-US');
}

/** Strip Electron's "Error invoking remote method" wrapper. */
export function errText(err: unknown): string {
  return ((err as Error)?.message ?? String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}
