/**
 * OverlayManager (§4.3, §6): frozen-screenshot region selection.
 *
 * Linux/Wayland: we cannot position windows (A6). Open ONE fullscreen window,
 * let Mutter put it on the focused monitor, then work out which display it
 * landed on. The renderer shows a display picker as an escape hatch.
 *
 * Windows: one frameless always-on-top window per display, each with its own frame.
 *
 * Speed: the hotkey has to feel instant, so overlay windows are kept warm.
 * A hidden window with the page already loaded waits on its `overlayInit`
 * call; a capture answers that call, the page draws the frame and says so,
 * and only then is the window shown. Nothing is created on the hot path, and
 * the window never appears before it has the screenshot in it.
 */
import { BrowserWindow, screen, type Display, type WebContents } from 'electron';
import type { CaptureResult } from '../capture';
import { CH, type OverlayInit, type OverlaySelection, type PipelineChoice, type WindowRect } from '../../shared/ipc';
import { createAppWindow } from './common';

/** Show the window anyway if the page hasn't reported its first draw by then. */
const SHOW_FALLBACK_MS = 800;
/** Idle gap before building the next warm window(s). */
const REWARM_MS = 400;
/** Key for the single Linux overlay; Windows keys warm windows by display id. */
const LINUX_KEY = 'linux';

interface OverlayWin {
  win: BrowserWindow;
  displayId: string | null;
  /** Windows: where this window belongs. */
  bounds: Electron.Rectangle | null;
  shown: boolean;
  fallback: NodeJS.Timeout | null;
}

interface Session {
  capture: CaptureResult;
  mode: 'region' | 'window';
  windows: WindowRect[];
  wins: Map<number, OverlayWin>;
  resolve: (sel: OverlaySelection | null) => void;
  /** performance.now() when the capture was requested. */
  t0: number;
  drawn: boolean;
  painted: boolean;
  /** What the overlay's "then" picker offers, and what it starts on. */
  pick: { pipelines: PipelineChoice[]; pipelineId: string };
}

interface Warm {
  key: string;
  win: BrowserWindow;
}

let session: Session | null = null;
const warm: Warm[] = [];
/** Warm pages that already asked for their init and are waiting for a capture. */
const waiting = new Map<number, (init: OverlayInit) => void>();
let warmTimer: NodeJS.Timeout | null = null;
let prewarmEnabled = false;

export function isOverlayOpen(): boolean {
  return session !== null;
}

function labelFor(id: string, index: number): string {
  const d = screen.getAllDisplays().find((x) => String(x.id) === id);
  const name = d?.label?.trim();
  return name ? `${index + 1}: ${name}` : `Display ${index + 1}`;
}

// ---- windows ----------------------------------------------------------------------

function createOverlayWindow(d: Display | null): BrowserWindow {
  if (process.platform === 'linux' || !d) {
    return createAppWindow('overlay', {
      frame: false,
      fullscreen: true,
      skipTaskbar: true,
      alwaysOnTop: true,
      resizable: false,
      backgroundColor: '#000000',
      title: 'Magpie capture',
    });
  }
  const win = createAppWindow('overlay', {
    ...d.bounds,
    frame: false,
    transparent: false,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    enableLargerThanScreen: true,
    hasShadow: false,
    backgroundColor: '#000000',
    title: 'Magpie capture',
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  return win;
}

// ---- warm pool --------------------------------------------------------------------

function wantedKeys(): string[] {
  return process.platform === 'linux' ? [LINUX_KEY] : screen.getAllDisplays().map((d) => String(d.id));
}

function dropWarm(w: Warm): void {
  const i = warm.indexOf(w);
  if (i >= 0) warm.splice(i, 1);
  if (!w.win.isDestroyed()) {
    waiting.delete(w.win.webContents.id);
    w.win.destroy();
  }
}

/** Build any missing warm windows and drop ones whose display is gone. Idempotent. */
function prewarm(): void {
  warmTimer = null;
  if (!prewarmEnabled || session) return;
  const want = wantedKeys();
  for (const w of [...warm]) if (w.win.isDestroyed() || !want.includes(w.key)) dropWarm(w);
  for (const key of want) {
    if (warm.some((w) => w.key === key)) continue;
    const d = key === LINUX_KEY ? null : (screen.getAllDisplays().find((x) => String(x.id) === key) ?? null);
    const win = createOverlayWindow(d);
    const entry: Warm = { key, win };
    const id = win.webContents.id;
    warm.push(entry);
    const gone = () => {
      waiting.delete(id);
      const i = warm.indexOf(entry);
      if (i >= 0) warm.splice(i, 1);
    };
    win.once('closed', gone);
    // A crashed warm page would never answer; replace it.
    win.webContents.once('render-process-gone', () => {
      if (warm.includes(entry)) {
        dropWarm(entry);
        schedulePrewarm();
      }
    });
  }
}

function schedulePrewarm(ms = REWARM_MS): void {
  if (!prewarmEnabled) return;
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = setTimeout(prewarm, ms);
}

/** Start keeping overlay windows warm. Call once, after the app is ready. */
export function initOverlayPrewarm(delayMs = 1500): void {
  if (prewarmEnabled) return;
  prewarmEnabled = true;
  // Geometry changed: warm windows were built for the old layout.
  const rebuild = () => {
    for (const w of [...warm]) dropWarm(w);
    schedulePrewarm(1000);
  };
  screen.on('display-added', rebuild);
  screen.on('display-removed', rebuild);
  screen.on('display-metrics-changed', rebuild);
  schedulePrewarm(delayMs);
}

/** Stop pre-warming and drop the hidden windows (app is quitting). */
export function disposeOverlayPrewarm(): void {
  prewarmEnabled = false;
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = null;
  for (const w of [...warm]) dropWarm(w);
}

function takeWarm(key: string): BrowserWindow | null {
  const w = warm.find((x) => x.key === key && !x.win.isDestroyed());
  if (!w) return null;
  warm.splice(warm.indexOf(w), 1);
  return w.win;
}

// ---- session ----------------------------------------------------------------------

export function openOverlay(
  capture: CaptureResult,
  mode: 'region' | 'window',
  windows: WindowRect[],
  t0 = performance.now(),
  pick: { pipelines: PipelineChoice[]; pipelineId: string } = { pipelines: [], pipelineId: '' },
): Promise<OverlaySelection | null> {
  if (session) return Promise.resolve(null);
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = null;
  return new Promise((resolve) => {
    const s: Session = { capture, mode, windows, wins: new Map(), resolve, t0, drawn: false, painted: false, pick };
    session = s;
    if (process.platform === 'linux') openLinux(s);
    else openPerDisplay(s);
  });
}

function attach(s: Session, win: BrowserWindow, displayId: string | null, bounds: Electron.Rectangle | null): OverlayWin {
  const entry: OverlayWin = { win, displayId, bounds, shown: false, fallback: null };
  const id = win.webContents.id;
  s.wins.set(id, entry);
  win.on('closed', () => cancelIfOwner(win));
  entry.fallback = setTimeout(() => reveal(s, entry), SHOW_FALLBACK_MS);
  // A warm page is already waiting on its init: answer it now.
  const give = waiting.get(id);
  if (give) {
    waiting.delete(id);
    give(initFor(s, entry));
  }
  return entry;
}

function openLinux(s: Session): void {
  const primary = String(screen.getPrimaryDisplay().id);
  const win = takeWarm(LINUX_KEY) ?? createOverlayWindow(null);
  const entry = attach(s, win, s.capture.displays.some((d) => d.id === primary) ? primary : (s.capture.displays[0]?.id ?? null), null);
  const detect = () => {
    if (win.isDestroyed() || !entry.shown) return;
    const d = screen.getDisplayMatching(win.getBounds());
    const id = String(d.id);
    if (id !== entry.displayId && s.capture.displays.some((x) => x.id === id)) {
      entry.displayId = id;
      win.webContents.send(CH.overlayDisplay, id);
    }
  };
  win.once('show', () => setTimeout(detect, 50));
  win.on('resize', detect);
  win.on('move', detect);
}

function openPerDisplay(s: Session): void {
  const displays = screen.getAllDisplays().filter((d) => s.capture.displays.some((x) => x.id === String(d.id)));
  // The monitor being looked at goes first. Answering a window's init encodes
  // its frame as PNG (~100+ ms at 4K), so the others wait a tick each: the
  // first window is on its way to the screen before the next encode starts.
  const cursor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
  displays.sort((a, b) => Number(b.id === cursor) - Number(a.id === cursor));
  const open = (d: Display) => attach(s, takeWarm(String(d.id)) ?? createOverlayWindow(d), String(d.id), d.bounds);
  const [first, ...rest] = displays;
  if (first) open(first);
  const next = () => {
    const d = rest.shift();
    if (!d || session !== s) return;
    open(d);
    setImmediate(next);
  };
  if (rest.length) setImmediate(next);
}

/** Put the window on screen. Called once its page has drawn the frame (or on the fallback timer). */
function reveal(s: Session, entry: OverlayWin): void {
  if (entry.fallback) clearTimeout(entry.fallback);
  entry.fallback = null;
  const { win } = entry;
  if (entry.shown || session !== s || win.isDestroyed()) return;
  entry.shown = true;
  if (entry.bounds) {
    // Re-apply bounds at show: Windows can rescale across mixed-DPI monitors.
    win.setBounds(entry.bounds);
    win.show();
    if (entry.bounds.x === screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds.x) win.focus();
  } else {
    win.show();
    win.focus();
  }
}

function cancelIfOwner(win: BrowserWindow): void {
  if (session && [...session.wins.values()].some((w) => w.win === win)) finish(null);
}

function finish(sel: OverlaySelection | null): void {
  const s = session;
  if (!s) return;
  session = null;
  for (const entry of s.wins.values()) {
    if (entry.fallback) clearTimeout(entry.fallback);
    if (!entry.win.isDestroyed()) entry.win.destroy();
  }
  s.resolve(sel);
  schedulePrewarm();
}

// ---- IPC --------------------------------------------------------------------------

function initFor(s: Session, entry: OverlayWin): OverlayInit {
  const displays = s.capture.displays.map((info, i) => ({ info, label: labelFor(info.id, i) }));
  // Per-display windows only ever show their own frame; don't ship the others.
  const only = entry.bounds && entry.displayId !== null ? s.capture.frameIndex[entry.displayId] : undefined;
  return {
    frames: s.capture.frames.map((f, i) => (only === undefined || only === i ? f.png : null)),
    frameIndex: s.capture.frameIndex,
    displays,
    displayId: entry.displayId,
    windows: s.windows,
    showDisplayPicker: process.platform === 'linux' && displays.length > 1,
    mode: s.mode,
    source: s.capture.source,
    capturedAt: s.capture.capturedAt,
    pipelines: s.pick.pipelines,
    pipelineId: s.pick.pipelineId,
  };
}

export function overlayInitFor(sender: WebContents): OverlayInit | Promise<OverlayInit> {
  const entry = session?.wins.get(sender.id);
  if (session && entry) return initFor(session, entry);
  if (warm.some((w) => !w.win.isDestroyed() && w.win.webContents.id === sender.id)) {
    return new Promise((resolve) => waiting.set(sender.id, resolve));
  }
  throw new Error('No overlay session for this window');
}

/**
 * 'drawn': the page has the frame in its canvas, so the window can appear.
 * 'shown': a frame has been presented after that; the number that matters.
 */
export function overlayPainted(sender: WebContents, stage: 'drawn' | 'shown'): void {
  const s = session;
  const entry = s?.wins.get(sender.id);
  if (!s || !entry) return;
  if (stage === 'drawn') {
    if (!s.drawn) {
      s.drawn = true;
      console.log(`[capture] overlay drawn in ${Math.round(performance.now() - s.t0)} ms`);
    }
    reveal(s, entry);
  } else if (!s.painted) {
    s.painted = true;
    console.log(`[capture] overlay painted in ${Math.round(performance.now() - s.t0)} ms`);
  }
}

export function overlayCommit(sender: WebContents, sel: OverlaySelection): void {
  if (session?.wins.has(sender.id)) finish(sel);
}

export function overlayCancel(sender: WebContents): void {
  if (session?.wins.has(sender.id)) finish(null);
}
