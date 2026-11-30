/**
 * Capture overlay over a frozen screenshot (§4.3).
 *
 * Pointer events only: getCursorScreenPoint is unsupported on Wayland.
 * Everything that follows the pointer (scrim, selection, handles, crosshair,
 * loupe, readout) is painted imperatively from refs in one rAF, so React only
 * re-renders when the mode bar or display picker change.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DisplayInfo, Rect } from '@magpie/format';
import type { OverlayInit } from '../../shared/ipc';
import { containsPoint, intersect, rectFromPoints } from '../../shared/geometry';
import { api } from '../shared/api';
import { Badge, Icon, Keycaps, type IconName } from '../shared/ui';

const MIN_DRAG = 4; // CSS px before a press counts as a drag
const LOUPE = 144; // loupe size in CSS px
const LOUPE_N = 11; // physical pixels shown across the loupe
const LOUPE_GAP = 20; // distance from the cursor
const HANDLE = 8; // handle square, CSS px
const HANDLE_HIT = 7; // hit radius around a handle centre
const SNAP = 12; // Shift-snap distance, CSS px
const EDGE = 8; // keep floating chrome this far from the screen edge

type Mode = 'region' | 'window';
type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface Pt {
  x: number;
  y: number;
}

interface Win {
  rect: Rect; // CSS px, clipped to this display
  title: string;
}

type Op =
  | { kind: 'new'; ax: number; ay: number; moved: boolean }
  | { kind: 'move'; orig: Rect; sx: number; sy: number }
  | { kind: 'resize'; orig: Rect; handle: Handle };

interface Interaction {
  pointer: Pt | null;
  last: Pt | null;
  sel: Rect | null;
  prevSel: Rect | null;
  op: Op | null;
  space: boolean;
  shift: boolean;
  overChrome: boolean;
  cursor: string;
}

interface Env {
  display: DisplayInfo;
  windows: Win[];
  pixels: { data: Uint8ClampedArray; w: number; h: number } | null;
  mode: Mode;
}

interface Tokens {
  scrim: string;
  teal: string;
  tealInk: string;
  handle: string;
  ground: string;
}

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_CURSOR: Record<Handle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

/** Decode off the main thread, so the page stays free to lay out while it happens. */
async function decodeFrame(png: Uint8Array | null): Promise<ImageBitmap | null> {
  return png ? createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' })) : null;
}

export function Overlay() {
  const [init, setInit] = useState<OverlayInit | null>(null);
  const [displayId, setDisplayId] = useState<string | null>(null);
  const [frames, setFrames] = useState<Array<ImageBitmap | null>>([]);
  /** Set once the frame is on screen; work that isn't needed for first paint waits for it. */
  const [settled, setSettled] = useState(false);
  const [mode, setModeState] = useState<Mode>('region');
  /** What happens to this capture; read from a ref so the commit callbacks stay stable. */
  const [pipelineId, setPipelineIdState] = useState('');
  const pipelineRef = useRef('');
  const setPipelineId = useCallback((id: string) => {
    pipelineRef.current = id;
    setPipelineIdState(id);
  }, []);

  const stageRef = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const uiRef = useRef<HTMLCanvasElement>(null);
  const loupeRef = useRef<HTMLDivElement>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement>(null);
  const loupeXYRef = useRef<HTMLDivElement>(null);
  const loupeHexRef = useRef<HTMLSpanElement>(null);
  const loupeRgbRef = useRef<HTMLDivElement>(null);
  const swatchRef = useRef<HTMLSpanElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<HTMLSpanElement>(null);
  const originRef = useRef<HTMLSpanElement>(null);
  const titleRef = useRef<HTMLSpanElement>(null);

  const st = useRef<Interaction>({
    pointer: null,
    last: null,
    sel: null,
    prevSel: null,
    op: null,
    space: false,
    shift: false,
    overChrome: false,
    cursor: '',
  });
  const env = useRef<Env | null>(null);
  const tokens = useRef<Tokens | null>(null);
  const raf = useRef(0);

  useEffect(() => {
    // In a pre-warmed window this call stays pending until a capture starts.
    void api.overlayInit().then(async (i) => {
      const imgs = await Promise.all(i.frames.map(decodeFrame));
      setInit(i);
      setModeState(i.mode);
      setPipelineId(i.pipelineId);
      setDisplayId(i.displayId ?? i.displays[0]?.info.id ?? null);
      setFrames(imgs);
    });
    const off = api.onOverlayDisplay(setDisplayId);
    return off;
  }, [setPipelineId]);

  const display: DisplayInfo | null = useMemo(() => init?.displays.find((d) => d.info.id === displayId)?.info ?? null, [init, displayId]);
  const frame = display && init ? (frames[init.frameIndex[display.id] ?? 0] ?? null) : null;

  /** Window rects in CSS px relative to this display, clipped to it. Empty on Linux. */
  const windows = useMemo<Win[]>(() => {
    if (!init || !display) return [];
    const b = display.bounds;
    const local = { x: 0, y: 0, width: b.width, height: b.height };
    const kx = window.innerWidth / b.width;
    const ky = window.innerHeight / b.height;
    const out: Win[] = [];
    for (const w of init.windows) {
      const r = intersect({ ...w.bounds, x: w.bounds.x - b.x, y: w.bounds.y - b.y }, local);
      if (r) out.push({ title: w.title, rect: { x: r.x * kx, y: r.y * ky, width: r.width * kx, height: r.height * ky } });
    }
    return out;
  }, [init, display]);

  /** This display's slice of the frame at physical resolution, for the loupe. */
  // Reading back a whole 4K frame takes tens of ms, so it waits until after first paint.
  const pixels = useMemo(() => {
    if (!frame || !display || !settled) return null;
    const r = display.rectPx;
    if (r.width <= 0 || r.height <= 0) return null;
    const c = document.createElement('canvas');
    c.width = r.width;
    c.height = r.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(frame, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
    try {
      return { data: ctx.getImageData(0, 0, r.width, r.height).data, w: r.width, h: r.height };
    } catch {
      return null;
    }
  }, [frame, display, settled]);

  // ---- geometry helpers (read refs, so they stay stable) ----------------------

  const hoveredWindow = (p: Pt | null): Win | null => {
    const e = env.current;
    if (!p || !e) return null;
    return e.windows.find((w) => containsPoint(w.rect, p.x, p.y)) ?? null;
  };

  const titleFor = (r: Rect): string | undefined => {
    const e = env.current;
    const near = (a: number, b: number) => Math.abs(a - b) <= 1.5;
    return e?.windows.find((w) => near(w.rect.x, r.x) && near(w.rect.y, r.y) && near(w.rect.width, r.width) && near(w.rect.height, r.height))?.title;
  };

  /** Window and display edges for Shift-snap. Nothing when there is no window list. */
  const snapEdges = (): { xs: number[]; ys: number[] } => {
    const e = env.current;
    if (!e || !e.windows.length) return { xs: [], ys: [] };
    const xs = [0, window.innerWidth];
    const ys = [0, window.innerHeight];
    for (const { rect } of e.windows) {
      xs.push(rect.x, rect.x + rect.width);
      ys.push(rect.y, rect.y + rect.height);
    }
    return { xs, ys };
  };

  // ---- painting -------------------------------------------------------------------

  const paintBase = useCallback(() => {
    const c = baseRef.current;
    if (!c || !frame || !display) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(window.innerWidth * dpr);
    c.height = Math.round(window.innerHeight * dpr);
    const ctx = c.getContext('2d')!;
    const s = display.rectPx;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(frame, s.x, s.y, s.width, s.height, 0, 0, c.width, c.height);
  }, [frame, display]);

  const paint = useCallback(() => {
    raf.current = 0;
    const e = env.current;
    const c = uiRef.current;
    if (!e || !c) return;
    const tok = (tokens.current ??= readTokens());
    const s = st.current;
    const dpr = window.devicePixelRatio || 1;
    const W = window.innerWidth;
    const H = window.innerHeight;
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
    }
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const p = s.pointer;
    const hover = !s.sel && !s.op && !s.overChrome ? hoveredWindow(p) : null;
    const focus = s.sel ?? hover?.rect ?? null;

    // Scrim outside the focus rect.
    ctx.fillStyle = tok.scrim;
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    if (focus) ctx.rect(focus.x, focus.y, focus.width, focus.height);
    ctx.fill('evenodd');

    if (focus) {
      ctx.strokeStyle = tok.teal;
      if (s.sel) {
        ctx.lineWidth = 1;
        ctx.strokeRect(Math.round(focus.x) - 0.5, Math.round(focus.y) - 0.5, Math.round(focus.width) + 1, Math.round(focus.height) + 1);
        const moving = s.op?.kind === 'new';
        if (!moving) {
          ctx.fillStyle = tok.handle;
          ctx.strokeStyle = tok.tealInk;
          for (const h of HANDLES) {
            const hp = handlePoint(focus, h);
            const x = Math.round(hp.x - HANDLE / 2) + 0.5;
            const y = Math.round(hp.y - HANDLE / 2) + 0.5;
            ctx.fillRect(x, y, HANDLE - 1, HANDLE - 1);
            ctx.strokeRect(x, y, HANDLE - 1, HANDLE - 1);
          }
        }
      } else {
        // Hovered window: thicker outline drawn inside so it stays on-screen.
        ctx.lineWidth = 2;
        ctx.strokeRect(focus.x + 1, focus.y + 1, focus.width - 2, focus.height - 2);
      }
    }

    // Full-width and full-height crosshair through the cursor.
    const showCursorChrome = !!p && !s.overChrome && s.op?.kind !== 'move';
    if (showCursorChrome && p) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = tok.handle;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const cx = Math.round(p.x) + 0.5;
      const cy = Math.round(p.y) + 0.5;
      ctx.moveTo(0, cy);
      ctx.lineTo(W, cy);
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, H);
      ctx.stroke();
      ctx.restore();
    }

    updateReadout(e.display, focus, focus ? (hover?.title ?? (s.op ? undefined : titleFor(focus))) : undefined, W, H);
    updateLoupe(e, showCursorChrome ? p : null, W, H, dpr, tok);

    // Cursor
    let cursor = 'crosshair';
    if (s.overChrome) cursor = 'default';
    else if (s.op?.kind === 'move') cursor = 'move';
    else if (s.op?.kind === 'resize') cursor = HANDLE_CURSOR[s.op.handle];
    else if (s.sel && p && !s.op) {
      const h = hitHandle(s.sel, p);
      if (h) cursor = HANDLE_CURSOR[h];
      else if (containsPoint(s.sel, p.x, p.y)) cursor = 'move';
    } else if (hover) cursor = 'pointer';
    if (cursor !== s.cursor && stageRef.current) {
      s.cursor = cursor;
      stageRef.current.style.cursor = cursor;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function updateReadout(d: DisplayInfo, focus: Rect | null, title: string | undefined, W: number, H: number): void {
    const el = readoutRef.current;
    if (!el) return;
    if (!focus || focus.width < 1 || focus.height < 1) {
      show(el, false);
      return;
    }
    const kx = d.rectPx.width / W;
    const ky = d.rectPx.height / H;
    const x0 = Math.round(focus.x * kx);
    const y0 = Math.round(focus.y * ky);
    const w = Math.round((focus.x + focus.width) * kx) - x0;
    const h = Math.round((focus.y + focus.height) * ky) - y0;
    setText(sizeRef.current, `${w} × ${h}`);
    setText(originRef.current, `${x0}, ${y0} · ${fmtScale(d.rectPx.width / d.bounds.width)}`);
    const t = titleRef.current;
    if (t) {
      setText(t, title ?? '');
      show(t, !!title);
    }
    show(el, true);
    const rw = el.offsetWidth;
    const rh = el.offsetHeight;
    let top = focus.y + focus.height + 8;
    if (top + rh > H - EDGE) top = focus.y - rh - 8;
    if (top < EDGE) top = Math.min(focus.y + focus.height - rh - 8, H - rh - EDGE);
    const left = Math.max(EDGE, Math.min(focus.x, W - rw - EDGE));
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  }

  function updateLoupe(e: Env, p: Pt | null, W: number, H: number, dpr: number, tok: Tokens): void {
    const el = loupeRef.current;
    const lc = loupeCanvasRef.current;
    if (!el || !lc) return;
    if (!p) {
      show(el, false);
      return;
    }
    show(el, true);
    const d = e.display;
    const px = Math.min(d.rectPx.width - 1, Math.max(0, Math.floor((p.x * d.rectPx.width) / W)));
    const py = Math.min(d.rectPx.height - 1, Math.max(0, Math.floor((p.y * d.rectPx.height) / H)));

    const size = Math.round(LOUPE * dpr);
    if (lc.width !== size) {
      lc.width = size;
      lc.height = size;
    }
    const ctx = lc.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const half = Math.floor(LOUPE_N / 2);
    const pix = e.pixels;
    let center: [number, number, number] = [0, 0, 0];
    for (let j = 0; j < LOUPE_N; j++) {
      const y0 = Math.round((j * LOUPE) / LOUPE_N);
      const y1 = Math.round(((j + 1) * LOUPE) / LOUPE_N);
      for (let i = 0; i < LOUPE_N; i++) {
        const x0 = Math.round((i * LOUPE) / LOUPE_N);
        const x1 = Math.round(((i + 1) * LOUPE) / LOUPE_N);
        const sx = px - half + i;
        const sy = py - half + j;
        if (pix && sx >= 0 && sy >= 0 && sx < pix.w && sy < pix.h) {
          const k = (sy * pix.w + sx) * 4;
          const r = pix.data[k] ?? 0;
          const g = pix.data[k + 1] ?? 0;
          const b = pix.data[k + 2] ?? 0;
          if (i === half && j === half) center = [r, g, b];
          ctx.fillStyle = `rgb(${r},${g},${b})`;
        } else ctx.fillStyle = tok.ground;
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    // Faint pixel grid.
    ctx.save();
    ctx.globalAlpha = 0.08;
    ctx.strokeStyle = tok.handle;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < LOUPE_N; i++) {
      const v = Math.round((i * LOUPE) / LOUPE_N) + 0.5;
      ctx.moveTo(v, 0);
      ctx.lineTo(v, LOUPE);
      ctx.moveTo(0, v);
      ctx.lineTo(LOUPE, v);
    }
    ctx.stroke();
    ctx.restore();
    // Centre pixel in teal.
    const c0 = Math.round((half * LOUPE) / LOUPE_N);
    const c1 = Math.round(((half + 1) * LOUPE) / LOUPE_N);
    ctx.strokeStyle = tok.teal;
    ctx.lineWidth = 2;
    ctx.strokeRect(c0, c0, c1 - c0, c1 - c0);

    const hex = `#${center.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    setText(loupeXYRef.current, `${px}, ${py}`);
    setText(loupeHexRef.current, hex);
    setText(loupeRgbRef.current, `rgb ${center.join(' ')}`);
    if (swatchRef.current) swatchRef.current.style.background = hex;

    // Keep it on-screen: right/below by default, flip at the edges.
    const lw = el.offsetWidth;
    const lh = el.offsetHeight;
    let x = p.x + LOUPE_GAP;
    let y = p.y + LOUPE_GAP;
    if (x + lw > W - EDGE) x = p.x - LOUPE_GAP - lw;
    if (y + lh > H - EDGE) y = p.y - LOUPE_GAP - lh;
    x = Math.max(EDGE, Math.min(x, W - lw - EDGE));
    y = Math.max(EDGE, Math.min(y, H - lh - EDGE));
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }

  const schedule = useCallback(() => {
    if (!raf.current) raf.current = requestAnimationFrame(paint);
  }, [paint]);

  useLayoutEffect(() => {
    env.current = display ? { display, windows, pixels, mode } : null;
    schedule();
  }, [display, windows, pixels, mode, schedule]);

  // A different display means a different frame: start over.
  useEffect(() => {
    const s = st.current;
    s.sel = null;
    s.op = null;
    schedule();
  }, [displayId, schedule]);

  const reported = useRef(false);
  useEffect(() => {
    paintBase();
    schedule();
    if (frame && display && !reported.current) {
      reported.current = true;
      // The frame is in the canvas: main can show the window now.
      api.overlayPainted('drawn');
      // Two frames: the first rAF runs before this paint is presented.
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          api.overlayPainted('shown');
          setSettled(true);
        }),
      );
    }
    const onResize = () => {
      paintBase();
      schedule();
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [paintBase, schedule, frame, display]);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  // ---- commit ---------------------------------------------------------------------

  const commit = useCallback(() => {
    const e = env.current;
    if (!e) return;
    const s = st.current;
    const d = e.display;
    let r = s.sel;
    if (!r && e.mode === 'window') r = hoveredWindow(s.pointer)?.rect ?? null;
    if (!r || r.width < 1 || r.height < 1) {
      api.overlayCommit({ kind: 'full', displayId: d.id, pipelineId: pipelineRef.current });
      return;
    }
    const kx = d.bounds.width / window.innerWidth;
    const ky = d.bounds.height / window.innerHeight;
    const rect = rectFromPoints(r.x * kx, r.y * ky, (r.x + r.width) * kx, (r.y + r.height) * ky);
    api.overlayCommit({ kind: 'region', displayId: d.id, rect, windowTitle: titleFor(r), pipelineId: pipelineRef.current });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commitFull = useCallback(() => {
    const d = env.current?.display;
    if (d) api.overlayCommit({ kind: 'full', displayId: d.id, pipelineId: pipelineRef.current });
  }, []);

  /** P steps through the pipelines. */
  const cyclePipeline = useCallback(
    (back: boolean) => {
      const list = init?.pipelines ?? [];
      if (list.length < 2) return;
      const i = Math.max(0, list.findIndex((p) => p.id === pipelineRef.current));
      setPipelineId(list[(i + (back ? list.length - 1 : 1)) % list.length]!.id);
    },
    [init, setPipelineId],
  );

  const setMode = useCallback(
    (m: Mode) => {
      setModeState(m);
      if (env.current) env.current.mode = m;
      schedule();
    },
    [schedule],
  );

  // ---- interaction ------------------------------------------------------------------

  const applyOp = useCallback(
    (raw: Pt) => {
      const s = st.current;
      const op = s.op;
      if (!op) return;
      const W = window.innerWidth;
      const H = window.innerHeight;
      const p = { x: clamp(Math.round(raw.x), 0, W), y: clamp(Math.round(raw.y), 0, H) };
      const last = s.last ?? p;
      const dx = p.x - last.x;
      const dy = p.y - last.y;
      s.last = p;
      const edges = s.shift ? snapEdges() : null;
      const q = edges ? { x: snapVal(p.x, edges.xs), y: snapVal(p.y, edges.ys) } : p;

      if (op.kind === 'new') {
        if (!op.moved && Math.hypot(p.x - op.ax, p.y - op.ay) >= MIN_DRAG) op.moved = true;
        if (!op.moved) return;
        if (s.space && s.sel) {
          // Space: move the rect being drawn instead of growing it.
          op.ax += dx;
          op.ay += dy;
          s.sel = rectFromPoints(op.ax, op.ay, p.x, p.y);
        } else s.sel = rectFromPoints(op.ax, op.ay, q.x, q.y);
      } else if (op.kind === 'resize') {
        if (s.space) {
          op.orig = { ...op.orig, x: op.orig.x + dx, y: op.orig.y + dy };
          s.sel = resizeRect(op.orig, op.handle, p);
        } else s.sel = resizeRect(op.orig, op.handle, q);
      } else {
        let r = { ...op.orig, x: op.orig.x + p.x - op.sx, y: op.orig.y + p.y - op.sy };
        r.x = clamp(r.x, 0, W - r.width);
        r.y = clamp(r.y, 0, H - r.height);
        if (edges) r = snapMove(r, edges);
        s.sel = r;
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = st.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (s.op) {
          s.sel = s.prevSel;
          s.op = null;
          stageRef.current?.classList.remove('dragging');
          schedule();
        } else api.overlayCancel();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!s.op) commit();
        return;
      }
      if (e.key === ' ') {
        e.preventDefault();
        s.space = true;
        return;
      }
      if (e.key === 'Shift') {
        s.shift = true;
        if (s.op && s.pointer) applyOp(s.pointer);
        schedule();
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat || s.op) return;
      const k = e.key.toLowerCase();
      if (k === 'r' && e.shiftKey) api.overlayCommit({ kind: 'switch', mode: 'video' });
      else if (k === 'r') setMode('region');
      else if (k === 'w') setMode('window');
      else if (k === 'f') commitFull();
      else if (k === 'l') api.overlayCommit({ kind: 'switch', mode: 'scroll' });
      else if (k === 'p') cyclePipeline(e.shiftKey);
      else if (e.key.startsWith('Arrow') && s.sel) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const r = { ...s.sel };
        if (e.key === 'ArrowLeft') r.x -= step;
        if (e.key === 'ArrowRight') r.x += step;
        if (e.key === 'ArrowUp') r.y -= step;
        if (e.key === 'ArrowDown') r.y += step;
        r.x = clamp(r.x, 0, window.innerWidth - r.width);
        r.y = clamp(r.y, 0, window.innerHeight - r.height);
        s.sel = r;
        schedule();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const s = st.current;
      if (e.key === ' ') s.space = false;
      if (e.key === 'Shift') {
        s.shift = false;
        if (s.op && s.pointer) applyOp(s.pointer);
        schedule();
      }
    };
    const onBlur = () => {
      st.current.space = false;
      st.current.shift = false;
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [applyOp, commit, commitFull, cyclePipeline, schedule, setMode]);

  const onPointerMove = (e: React.PointerEvent) => {
    const s = st.current;
    const p = { x: e.clientX, y: e.clientY };
    s.pointer = p;
    s.shift = e.shiftKey;
    s.overChrome = !s.op && !!(e.target as Element).closest?.('.chrome');
    if (s.op) applyOp(p);
    schedule();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) {
      api.overlayCancel();
      return;
    }
    if (e.button !== 0 || (e.target as Element).closest?.('.chrome')) return;
    const s = st.current;
    stageRef.current?.setPointerCapture(e.pointerId);
    const p = { x: Math.round(e.clientX), y: Math.round(e.clientY) };
    s.pointer = p;
    s.last = p;
    s.shift = e.shiftKey;
    s.overChrome = false;
    s.prevSel = s.sel;
    const h = s.sel ? hitHandle(s.sel, p) : null;
    if (s.sel && h) s.op = { kind: 'resize', orig: s.sel, handle: h };
    else if (s.sel && containsPoint(s.sel, p.x, p.y)) s.op = { kind: 'move', orig: s.sel, sx: p.x, sy: p.y };
    else s.op = { kind: 'new', ax: p.x, ay: p.y, moved: false };
    stageRef.current?.classList.add('dragging');
    schedule();
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const s = st.current;
    const op = s.op;
    if (!op) return;
    s.op = null;
    stageRef.current?.classList.remove('dragging');
    if (op.kind === 'new' && !op.moved) {
      // A click: pick the window under it (Windows), otherwise clear the selection.
      const w = hoveredWindow({ x: e.clientX, y: e.clientY });
      if (w && env.current?.mode === 'window') {
        s.sel = w.rect;
        commit();
        return;
      }
      s.sel = w ? { ...w.rect } : null;
    } else if (s.sel && (s.sel.width < 1 || s.sel.height < 1)) s.sel = null;
    schedule();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    const s = st.current;
    if (s.sel && containsPoint(s.sel, e.clientX, e.clientY)) commit();
  };

  const onPointerLeave = () => {
    const s = st.current;
    if (s.op) return;
    s.pointer = null;
    schedule();
  };

  // ---- render ---------------------------------------------------------------------

  const ready = !!(init && frame && display);
  const multi = !!init?.showDisplayPicker && init.displays.length > 1;
  const canSnap = windows.length > 0;
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();

  return (
    <div
      ref={stageRef}
      className="stage"
      onPointerMove={onPointerMove}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerLeave={onPointerLeave}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={baseRef} className="layer" />
      <canvas ref={uiRef} className="layer" />

      <div ref={readoutRef} className="readout" style={{ display: 'none' }}>
        <span ref={sizeRef} className="badge teal mono" title="Size in pixels" />
        <span ref={originRef} className="badge mono" title="Origin in pixels · display scale" />
        <span ref={titleRef} className="badge win-title" />
      </div>

      <div ref={loupeRef} className="loupe" style={{ display: 'none' }}>
        <canvas ref={loupeCanvasRef} />
        <div className="loupe-info">
          <div ref={loupeXYRef} />
          <div>
            <span ref={swatchRef} className="swatch" />
            <span ref={loupeHexRef} />
          </div>
          <div ref={loupeRgbRef} className="dim" />
        </div>
      </div>

      {ready && (
        <div className="topbar chrome" onPointerDown={stop} onPointerUp={stop} onDoubleClick={stop}>
          <div className="modebar" role="toolbar" aria-label="Capture mode">
            {init!.source === 'portal' && (
              <>
                <Badge tone="teal" glyph="check" title="Frame from the GNOME screenshot portal">
                  Portal <span className="mono">{fmtClock(init!.capturedAt)}</span>
                </Badge>
                <span className="sep" />
              </>
            )}
            <ModeButton icon="region" label="Region" keys={['R']} active={mode === 'region'} onClick={() => setMode('region')} />
            <ModeButton
              icon="window"
              label="Window"
              keys={['W']}
              active={mode === 'window'}
              onClick={() => setMode('window')}
              title={canSnap ? undefined : 'No window list on this desktop · drag a region'}
            />
            <ModeButton icon="full" label="Full" keys={['F']} onClick={commitFull} />
            <ModeButton icon="scroll" label="Scrolling" keys={['L']} onClick={() => api.overlayCommit({ kind: 'switch', mode: 'scroll' })} />
            <button className="mode" onClick={() => api.overlayCommit({ kind: 'switch', mode: 'video' })}>
              <span className="rec-dot" aria-hidden />
              Record
              <Keycaps keys={['Shift', 'R']} />
            </button>
            <span className="sep" />
            {init!.pipelines.length > 1 && (
              <label className="then" title={init!.pipelines.find((p) => p.id === pipelineId)?.summary}>
                <span className="muted">Then</span>
                <select
                  aria-label="What happens to this capture"
                  value={pipelineId}
                  onChange={(e) => {
                    setPipelineId(e.target.value);
                    e.target.blur(); // keys go back to the overlay
                  }}
                  onKeyDown={stop}
                >
                  {init!.pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <Keycaps keys={['P']} />
              </label>
            )}
            <button className="act" onClick={commit}>
              <Keycaps keys={['Enter']} />
              Capture
            </button>
            <button className="act" onClick={() => api.overlayCancel()}>
              <Keycaps keys={['Esc']} />
              Cancel
            </button>
          </div>

          {multi && (
            <div className="picker">
              <span className="label">Screen</span>
              <div className="segmented">
                {init!.displays.map((d) => (
                  <button key={d.info.id} aria-pressed={d.info.id === displayId} onClick={() => setDisplayId(d.info.id)}>
                    {d.label}
                  </button>
                ))}
              </div>
              <span className="sep" />
              {init!.displays
                .filter((d) => d.info.id !== displayId)
                .map((d) => (
                  <button key={`send-${d.info.id}`} className="act" onClick={() => api.overlayCommit({ kind: 'display', displayId: d.info.id })}>
                    Crop {d.label} in editor
                  </button>
                ))}
            </div>
          )}
        </div>
      )}

      {ready && (
        <div className="hint chrome">
          {mode === 'window' && canSnap ? (
            <span>Click a window</span>
          ) : (
            <span>{mode === 'window' ? 'No window list here · drag a region' : 'Drag to select'}</span>
          )}
          <span className="dot">·</span>
          <span>Double-click to capture</span>
          {canSnap && (
            <>
              <span className="dot">·</span>
              <Keycaps keys={['Shift']} />
              <span>snaps to windows</span>
            </>
          )}
          <span className="dot">·</span>
          <Keycaps keys={['Space']} />
          <span>moves while dragging</span>
        </div>
      )}
    </div>
  );
}

function ModeButton({
  icon,
  label,
  keys,
  active,
  onClick,
  title,
}: {
  icon: IconName;
  label: string;
  keys: string[];
  active?: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button className={`mode${active ? ' active' : ''}`} aria-pressed={active ?? false} onClick={onClick} title={title}>
      <Icon name={icon} size={14} />
      {label}
      <Keycaps keys={keys} />
    </button>
  );
}

// ---- pure helpers -------------------------------------------------------------------

function readTokens(): Tokens {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return { scrim: v('--scrim'), teal: v('--teal'), tealInk: v('--teal-ink'), handle: v('--handle'), ground: v('--ground') };
}

function show(el: HTMLElement, on: boolean): void {
  const want = on ? '' : 'none';
  if (el.style.display !== want) el.style.display = want;
}

function setText(el: HTMLElement | null, text: string): void {
  if (el && el.textContent !== text) el.textContent = text;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function fmtScale(k: number): string {
  const r = Math.round(k * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toFixed(2).replace(/0$/, '')}x`;
}

function fmtClock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function handlePoint(r: Rect, h: Handle): Pt {
  const x = h.includes('w') ? r.x : h.includes('e') ? r.x + r.width : r.x + r.width / 2;
  const y = h.includes('n') ? r.y : h.includes('s') ? r.y + r.height : r.y + r.height / 2;
  return { x, y };
}

function hitHandle(r: Rect, p: Pt): Handle | null {
  for (const h of HANDLES) {
    const c = handlePoint(r, h);
    if (Math.abs(c.x - p.x) <= HANDLE_HIT && Math.abs(c.y - p.y) <= HANDLE_HIT) return h;
  }
  return null;
}

function resizeRect(o: Rect, h: Handle, p: Pt): Rect {
  let l = o.x;
  let t = o.y;
  let r = o.x + o.width;
  let b = o.y + o.height;
  if (h.includes('w')) l = p.x;
  if (h.includes('e')) r = p.x;
  if (h.includes('n')) t = p.y;
  if (h.includes('s')) b = p.y;
  return rectFromPoints(l, t, r, b);
}

function snapVal(v: number, edges: number[]): number {
  let best = v;
  let dist = SNAP;
  for (const e of edges) {
    const d = Math.abs(e - v);
    if (d <= dist) {
      dist = d;
      best = e;
    }
  }
  return best;
}

/** Shift the whole rect so its nearest edge lands on a window edge. */
function snapMove(r: Rect, edges: { xs: number[]; ys: number[] }): Rect {
  const off = (a: number, b: number, list: number[]) => {
    const da = snapVal(a, list) - a;
    const db = snapVal(b, list) - b;
    if (da === 0) return db;
    if (db === 0) return da;
    return Math.abs(da) <= Math.abs(db) ? da : db;
  };
  return { ...r, x: r.x + off(r.x, r.x + r.width, edges.xs), y: r.y + off(r.y, r.y + r.height, edges.ys) };
}
