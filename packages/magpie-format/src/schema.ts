/**
 * The .magpie project schema. Pure data: no DOM, no Node, no Konva.
 *
 * All coordinates are in image pixels of `original.png` (physical pixels of
 * the capture). The editor maps them to screen space; the file never stores
 * view state.
 */

export const FORMAT_ID = 'magpie';
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = '.magpie';

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DisplayInfo {
  id: string;
  /** Logical (DIP) bounds as Electron reports them. */
  bounds: Rect;
  scaleFactor: number;
  /** Where this display sits inside the captured frame, in image pixels. */
  rectPx: Rect;
}

export interface Manifest {
  format: typeof FORMAT_ID;
  version: number;
  app: { name: string; version: string };
  created: string;
  modified: string;
  os: { platform: string; release: string; session?: string };
  image: { widthPx: number; heightPx: number };
  source: 'portal' | 'desktopCapturer' | 'import';
  displays: DisplayInfo[];
  /** Zip entry name of the thumbnail, or null when none was written. */
  thumb: 'thumb.webp' | 'thumb.png' | null;
  /** User-set title; when absent, readers derive one from the file name. */
  title?: string;
  /** Library tags (Phase 2). Stored in the file so the SQLite index is a rebuildable cache. */
  tags?: string[];
  /** The window or app the capture came from, when the platform tells us. */
  sourceApp?: string;
}

export interface Style {
  stroke: string;
  fill?: string;
  strokeWidth: number;
  opacity?: number;
  fontSize?: number;
  fontFamily?: string;
}

interface Base<T extends string, D> {
  id: string;
  type: T;
  x: number;
  y: number;
  rotation: number;
  style: Style;
  data: D;
}

/** Two-point shapes. `points` are relative to (x, y). */
export type ArrowAnnotation = Base<'arrow', { points: [number, number, number, number]; head?: 'filled' | 'open' | 'both' | 'curved' }>;
export type LineAnnotation = Base<'line', { points: [number, number, number, number] }>;
export type RectAnnotation = Base<'rect', { width: number; height: number; cornerRadius?: number }>;
export type EllipseAnnotation = Base<'ellipse', { radiusX: number; radiusY: number }>;
export type TextAnnotation = Base<'text', { text: string; width: number }>;
/** Freehand stroke, flat [x0, y0, x1, y1, ...] relative to (x, y). */
export type HighlighterAnnotation = Base<'highlighter', { points: number[] }>;
export type BlurAnnotation = Base<
  'blur',
  { width: number; height: number; mode: 'blur' | 'pixelate'; amount: number }
>;
/** Numbered callout. `number` is derived from order but stored for readers. */
export type StepAnnotation = Base<'step', { number: number; radius: number }>;

/** Built-in stamp glyphs (Phase 4). */
export const BUILTIN_STAMPS = ['check', 'cross', 'warning', 'info', 'question', 'star'] as const;
export type BuiltinStamp = (typeof BUILTIN_STAMPS)[number];
export type StampAnnotation = Base<'stamp', { stamp: BuiltinStamp; size: number }>;

/** Placed image (pasted, or a custom stamp). Pixels live in the project's assets/<asset>.png. */
export type ImageAnnotation = Base<'image', { asset: string; width: number; height: number }>;

export type Annotation =
  | ArrowAnnotation
  | LineAnnotation
  | RectAnnotation
  | EllipseAnnotation
  | TextAnnotation
  | HighlighterAnnotation
  | BlurAnnotation
  | StepAnnotation
  | StampAnnotation
  | ImageAnnotation;

export type AnnotationType = Annotation['type'];

export const ANNOTATION_TYPES: readonly AnnotationType[] = [
  'arrow',
  'line',
  'rect',
  'ellipse',
  'text',
  'highlighter',
  'blur',
  'step',
  'stamp',
  'image',
];

export interface AnnotationDoc {
  version: number;
  /** Crop applied on export, in image pixels. null = whole image. */
  crop: Rect | null;
  annotations: Annotation[];
}

export interface MagpieProject {
  manifest: Manifest;
  /** PNG bytes of the untouched capture. */
  original: Uint8Array;
  doc: AnnotationDoc;
  thumb: Uint8Array | null;
  /** Embedded images referenced by image annotations: asset id → PNG bytes. */
  assets?: Record<string, Uint8Array>;
}

export const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Assets actually referenced by the document (drop orphans on save). */
export function usedAssets(doc: AnnotationDoc, assets: Record<string, Uint8Array> | undefined): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  if (!assets) return out;
  for (const a of doc.annotations) {
    if (a.type === 'image' && assets[a.data.asset]) out[a.data.asset] = assets[a.data.asset]!;
  }
  return out;
}

/** Searchable text from text annotations (for the library index). */
export function annotationText(doc: AnnotationDoc): string {
  return doc.annotations
    .filter((a): a is TextAnnotation => a.type === 'text')
    .map((a) => a.data.text.trim())
    .filter(Boolean)
    .join('\n');
}

/** Trim, collapse whitespace, drop empties and case-insensitive duplicates. */
export function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.replace(/\s+/g, ' ').trim().slice(0, 64);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

export function emptyDoc(): AnnotationDoc {
  return { version: FORMAT_VERSION, crop: null, annotations: [] };
}
