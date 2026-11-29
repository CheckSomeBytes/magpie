import type { AnnotationType, BuiltinStamp, Style } from '@magpie/format';

/** 'image' isn't a tool (images arrive by paste or custom stamps); 'ocr' is Grab text. */
export type Tool = 'select' | Exclude<AnnotationType, 'image'> | 'crop' | 'ocr';

export interface ToolDef {
  id: Tool;
  label: string;
  key: string;
  icon: string; // inline SVG path data (24×24 viewBox)
  /** Rail group: tools are split by hairlines. */
  group: 'shapes' | 'markup' | 'image';
}

export const TOOLS: ToolDef[] = [
  { id: 'select', label: 'Select', key: 'V', group: 'shapes', icon: 'M6 3.5l12 7.5-5.5 1.4L15.5 19l-2.6 1.1-3-6.6L6 16.5z' },
  { id: 'arrow', label: 'Arrow', key: 'A', group: 'shapes', icon: 'M5 19L18 6M18 6h-8M18 6v8' },
  { id: 'line', label: 'Line', key: 'L', group: 'shapes', icon: 'M5 19L19 5' },
  { id: 'rect', label: 'Rectangle', key: 'R', group: 'shapes', icon: 'M4.5 6.5h15v11h-15z' },
  { id: 'ellipse', label: 'Ellipse', key: 'E', group: 'shapes', icon: 'M12 5.5c4.1 0 7.5 2.9 7.5 6.5s-3.4 6.5-7.5 6.5-7.5-2.9-7.5-6.5 3.4-6.5 7.5-6.5z' },
  { id: 'text', label: 'Text', key: 'T', group: 'markup', icon: 'M5.5 6h13M12 6v12.5M9.5 18.5h5' },
  { id: 'highlighter', label: 'Highlight', key: 'H', group: 'markup', icon: 'M9 15.5l7.5-9 3 2.5-7.5 9H9zM9 15.5L6.5 19H11M4 21h16' },
  { id: 'blur', label: 'Blur', key: 'B', group: 'markup', icon: 'M5 5h4v4H5zM13 5h4v4h-4zM9 9h4v4H9zM15 11h4v4h-4zM5 13h4v4H5zM11 15h4v4h-4z' },
  { id: 'step', label: 'Step', key: 'N', group: 'markup', icon: 'M12 4a8 8 0 110 16 8 8 0 010-16zM10.8 9l1.8-1v8' },
  { id: 'stamp', label: 'Stamp', key: 'S', group: 'markup', icon: 'M12 4a8 8 0 110 16 8 8 0 010-16zM8.5 12.3l2.5 2.5 4.5-5.3' },
  { id: 'ocr', label: 'Grab text', key: 'G', group: 'image', icon: 'M4.5 8V5h3M16.5 5h3v3M19.5 16v3h-3M7.5 19h-3v-3M8.5 9h7M12 9v6.5' },
  { id: 'crop', label: 'Crop', key: 'C', group: 'image', icon: 'M7 3v14h14M3 7h14v14' },
];

/**
 * Annotation colors: a separate, user-editable set. They never appear in
 * chrome, so markup can't be mistaken for UI.
 */
export const PALETTE = ['#ff5fa2', '#5b8cff', '#9be22d', '#ffffff', '#111317'];

export const DEFAULT_STYLES: Record<AnnotationType, Style> = {
  arrow: { stroke: '#ff5fa2', strokeWidth: 6 },
  line: { stroke: '#ff5fa2', strokeWidth: 4 },
  rect: { stroke: '#ff5fa2', strokeWidth: 4 },
  ellipse: { stroke: '#ff5fa2', strokeWidth: 4 },
  text: { stroke: '#ff5fa2', strokeWidth: 0, fontSize: 28, fontFamily: 'Inter, system-ui, sans-serif' },
  highlighter: { stroke: '#9be22d', strokeWidth: 22, opacity: 0.45 },
  blur: { stroke: '#000000', strokeWidth: 0 },
  step: { stroke: '#ffffff', fill: '#ff5fa2', strokeWidth: 2, fontSize: 18 },
  /** fontSize = stamp size in px. */
  stamp: { stroke: '#ffffff', strokeWidth: 0, fontSize: 48 },
  image: { stroke: '#000000', strokeWidth: 0 },
};

/** Built-in stamp art: white glyph (24×24 path) on a coloured badge. */
export const STAMP_ART: Record<BuiltinStamp, { label: string; color: string; path: string; filled?: boolean }> = {
  check: { label: 'Check', color: '#30a46c', path: 'M6.5 12.5l3.5 3.5 7.5-8' },
  cross: { label: 'Cross', color: '#e5484d', path: 'M7.5 7.5l9 9M16.5 7.5l-9 9' },
  warning: { label: 'Warning', color: '#f5a524', path: 'M12 6.5v7M12 17.2v.3' },
  info: { label: 'Info', color: '#0090ff', path: 'M12 10.8v6.2M12 7v.3' },
  question: { label: 'Question', color: '#8e4ec6', path: 'M9.3 9.4a2.8 2.8 0 115.4 1c-.6 1.3-2.7 1.6-2.7 3.6M12 17.2v.3' },
  star: { label: 'Star', color: '#e8a300', path: 'M12 5.5l2 4.2 4.6.6-3.3 3.2.8 4.6L12 15.9l-4.1 2.2.8-4.6-3.3-3.2 4.6-.6z', filled: true },
};

export interface BlurPrefs {
  mode: 'blur' | 'pixelate';
  amount: number;
}

export const DEFAULT_BLUR: BlurPrefs = { mode: 'pixelate', amount: 12 };

export type ArrowHead = 'filled' | 'open' | 'both' | 'curved';
export const ARROW_HEADS: Array<{ id: ArrowHead; label: string }> = [
  { id: 'filled', label: 'Filled' },
  { id: 'open', label: 'Open' },
  { id: 'both', label: 'Both ends' },
  { id: 'curved', label: 'Curved' },
];
