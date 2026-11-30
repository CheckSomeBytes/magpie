/**
 * Capture pipelines: what happens to a capture after it is taken.
 *
 * A pipeline is how to capture (mode, delay), an ordered list of process steps
 * applied to the exported copy, and a list of outputs. The untouched capture is
 * always kept in the library as a .magpie; processing never changes it.
 *
 * Pure: no Electron, no fs. The runner lives in main/pipeline.ts.
 */

export type PipelineMode = 'region' | 'window' | 'full';
export const PIPELINE_MODES: readonly PipelineMode[] = ['region', 'window', 'full'];

export type ProcessStep =
  /** Scale down to fit inside the box; 0 = no limit on that side. Never scales up. */
  | { type: 'resize'; maxWidth: number; maxHeight: number }
  /** Solid frame around the image. */
  | { type: 'border'; width: number; color: string };

export type OutputStep =
  /** Write the processed image to a folder. An empty folder means <captures>/Exports. */
  | { type: 'save'; folder: string; format: 'png' | 'jpg'; quality: number; pattern: string }
  | { type: 'copyImage' }
  /** Copy the path of the saved file (or of the library file when nothing was saved). */
  | { type: 'copyPath' }
  | { type: 'openEditor' };

export interface Pipeline {
  id: string;
  name: string;
  mode: PipelineMode;
  delaySec: number;
  tags: string[];
  /** Repeat takes the same screen region again instead of asking for a new one. */
  reuseRegion: boolean;
  process: ProcessStep[];
  outputs: OutputStep[];
  /** Optional global hotkey. */
  hotkey: string;
}

/** The pre-pipeline shape, still found in older settings files. */
export interface LegacyCapturePreset {
  id: string;
  name: string;
  mode: PipelineMode;
  delaySec: number;
  copyToClipboard: boolean;
  openEditor: boolean;
  tags: string[];
  hotkey: string;
}

/** Id of the built-in pipeline that follows the "After capture" settings. */
export const DEFAULT_PIPELINE_ID = 'default';
export const DEFAULT_PATTERN = 'Magpie {date} {time}';
export const MAX_DELAY_SEC = 30;
export const MAX_BORDER = 200;
export const MAX_SIDE = 32000;

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
};
const str = (v: unknown, max = 500): string => (typeof v === 'string' ? v.slice(0, max) : '');

export function cleanTags(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((t) => str(t, 60).trim()).filter(Boolean))].slice(0, 32);
}

/** `#rgb` or `#rrggbb` → [r, g, b]; anything else is black. */
export function parseColor(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return [0, 0, 0];
  const h = m[1]!.length === 3 ? [...m[1]!].map((x) => x + x).join('') : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function cleanColor(v: unknown): string {
  const [r, g, b] = parseColor(str(v, 9));
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function cleanProcess(v: unknown): ProcessStep | null {
  const s = v as { type?: unknown; [k: string]: unknown } | null;
  if (!s || typeof s !== 'object') return null;
  if (s.type === 'resize') return { type: 'resize', maxWidth: clampInt(s['maxWidth'], 0, MAX_SIDE, 0), maxHeight: clampInt(s['maxHeight'], 0, MAX_SIDE, 0) };
  if (s.type === 'border') return { type: 'border', width: clampInt(s['width'], 0, MAX_BORDER, 1), color: cleanColor(s['color']) };
  return null;
}

function cleanOutput(v: unknown): OutputStep | null {
  const s = v as { type?: unknown; [k: string]: unknown } | null;
  if (!s || typeof s !== 'object') return null;
  if (s.type === 'save') {
    return {
      type: 'save',
      folder: str(s['folder'], 1000).trim(),
      format: s['format'] === 'jpg' ? 'jpg' : 'png',
      quality: clampInt(s['quality'], 1, 100, 90),
      pattern: str(s['pattern'], 200).trim() || DEFAULT_PATTERN,
    };
  }
  if (s.type === 'copyImage' || s.type === 'copyPath' || s.type === 'openEditor') return { type: s.type };
  return null;
}

/** Coerce anything (a settings file, an IPC payload) into a valid pipeline, or null. */
export function normalizePipeline(raw: unknown): Pipeline | null {
  const p = raw as { [k: string]: unknown } | null;
  if (!p || typeof p !== 'object') return null;
  const id = str(p['id'], 80).trim();
  if (!id || id === DEFAULT_PIPELINE_ID) return null;
  const mode = PIPELINE_MODES.includes(p['mode'] as PipelineMode) ? (p['mode'] as PipelineMode) : 'region';
  const outputs = (Array.isArray(p['outputs']) ? p['outputs'] : []).map(cleanOutput).filter((x): x is OutputStep => !!x);
  // One of each simple output is enough; several save steps are fine.
  const seen = new Set<string>();
  const deduped = outputs.filter((o) => o.type === 'save' || (!seen.has(o.type) && !!seen.add(o.type)));
  return {
    id,
    name: str(p['name'], 80).trim() || 'Pipeline',
    mode,
    delaySec: clampInt(p['delaySec'], 0, MAX_DELAY_SEC, 0),
    tags: cleanTags(p['tags']),
    reuseRegion: p['reuseRegion'] === true,
    process: (Array.isArray(p['process']) ? p['process'] : []).map(cleanProcess).filter((x): x is ProcessStep => !!x).slice(0, 16),
    outputs: deduped.slice(0, 16),
    hotkey: str(p['hotkey'], 80),
  };
}

export function normalizePipelines(raw: unknown): Pipeline[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  const out: Pipeline[] = [];
  for (const r of raw) {
    const p = normalizePipeline(r);
    if (p && !ids.has(p.id)) {
      ids.add(p.id);
      out.push(p);
    }
  }
  return out;
}

/** An old capture preset as a pipeline that does exactly what the preset did. */
export function pipelineFromPreset(p: LegacyCapturePreset): Pipeline | null {
  const outputs: OutputStep[] = [];
  if (p.copyToClipboard) outputs.push({ type: 'copyImage' });
  if (p.openEditor !== false) outputs.push({ type: 'openEditor' });
  return normalizePipeline({ ...p, reuseRegion: false, process: [], outputs });
}

/** The built-in pipeline: plain captures, driven by the "After capture" settings. */
export function defaultPipeline(s: { copyOnCapture: boolean; openEditorAfterCapture: boolean }, mode: PipelineMode = 'region'): Pipeline {
  const outputs: OutputStep[] = [];
  if (s.copyOnCapture) outputs.push({ type: 'copyImage' });
  if (s.openEditorAfterCapture !== false) outputs.push({ type: 'openEditor' });
  return { id: DEFAULT_PIPELINE_ID, name: 'Default', mode, delaySec: 0, tags: [], reuseRegion: false, process: [], outputs, hotkey: '' };
}

export function newPipeline(id: string, name: string): Pipeline {
  return { id, name, mode: 'region', delaySec: 0, tags: [], reuseRegion: false, process: [], outputs: [{ type: 'copyImage' }, { type: 'openEditor' }], hotkey: '' };
}

/** Find by id, or by name ignoring case. */
export function findPipeline(list: readonly Pipeline[], idOrName: string): Pipeline | undefined {
  const key = idOrName.trim().toLowerCase();
  return list.find((x) => x.id === idOrName) ?? list.find((x) => x.name.trim().toLowerCase() === key);
}

export function opensEditor(p: Pipeline): boolean {
  return p.outputs.some((o) => o.type === 'openEditor');
}

// ---- geometry ---------------------------------------------------------------------

/** Size after a resize step: fit inside the box, keep the aspect ratio, never grow. */
export function fitSize(width: number, height: number, maxWidth: number, maxHeight: number): { width: number; height: number } {
  let k = 1;
  if (maxWidth > 0 && width > maxWidth) k = Math.min(k, maxWidth / width);
  if (maxHeight > 0 && height > maxHeight) k = Math.min(k, maxHeight / height);
  if (k >= 1) return { width, height };
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Frame a 4-bytes-per-pixel bitmap. `pixel` is the border colour in the
 * bitmap's own channel order (so the caller decides RGBA or BGRA).
 */
export function addBorder(
  data: Uint8Array,
  width: number,
  height: number,
  border: number,
  pixel: readonly [number, number, number, number],
): { data: Uint8Array; width: number; height: number } {
  const b = Math.max(0, Math.round(border));
  if (!b) return { data, width, height };
  const w = width + b * 2;
  const h = height + b * 2;
  const out = new Uint8Array(w * h * 4);
  const word = new Uint32Array(out.buffer);
  // One 32-bit fill, written through the same bytes so byte order doesn't matter.
  const probe = new Uint8Array(4);
  probe.set(pixel);
  word.fill(new Uint32Array(probe.buffer)[0]!);
  for (let y = 0; y < height; y++) {
    out.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + b) * w + b) * 4);
  }
  return { data: out, width: w, height: h };
}

// ---- file names -------------------------------------------------------------------

export interface NameContext {
  at: Date;
  pipeline: string;
  mode: string;
  width: number;
  height: number;
  /** Window or app the capture came from, when known. */
  app?: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Characters no file name may hold on Windows or Linux, plus control characters. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  return cleaned.slice(0, 120) || 'capture';
}

export const PATTERN_TOKENS = ['{date}', '{time}', '{pipeline}', '{mode}', '{w}', '{h}', '{app}'] as const;

/** `Magpie {date} {time}` → `Magpie 2026-11-29 16.04.05`. Unknown tokens are left as typed. */
export function expandPattern(pattern: string, c: NameContext): string {
  const d = c.at;
  const values: Record<string, string> = {
    date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}.${pad(d.getMinutes())}.${pad(d.getSeconds())}`,
    pipeline: c.pipeline,
    mode: c.mode,
    w: String(c.width),
    h: String(c.height),
    app: c.app?.trim() ?? '',
  };
  const out = (pattern.trim() || DEFAULT_PATTERN).replace(/\{(\w+)\}/g, (m, k: string) => values[k] ?? m);
  return safeFileName(out);
}

// ---- summaries --------------------------------------------------------------------

/** A few words for a menu or picker: "Resize · JPEG to Shots · Copy · Editor". */
export function describePipeline(p: Pipeline): string {
  const parts: string[] = [];
  for (const s of p.process) parts.push(s.type === 'resize' ? 'Resize' : 'Border');
  for (const o of p.outputs) {
    if (o.type === 'save') {
      const leaf = o.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
      parts.push(`${o.format === 'jpg' ? 'JPEG' : 'PNG'} to ${leaf || 'Exports'}`);
    } else if (o.type === 'copyImage') parts.push('Copy');
    else if (o.type === 'copyPath') parts.push('Copy path');
    else parts.push('Editor');
  }
  return parts.length ? parts.join(' · ') : 'Library only';
}
