/**
 * Typed IPC contract between main, preload and renderers.
 * Renderers only ever see `MagpieApi` (exposed by the preload on window.magpie).
 */
import type { AnnotationDoc, AnnotationType, DisplayInfo, Manifest, Rect } from '@magpie/format';
import type { Pipeline } from './pipeline';

export const CAPTURE_MODES = ['region', 'window', 'full', 'scroll', 'video'] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];
export const CAPTURE_MODE_LABELS: Record<CaptureMode, string> = {
  region: 'Region',
  window: 'Window',
  full: 'Full screen',
  scroll: 'Scrolling',
  video: 'Video',
};
export type LinuxRegionMode = 'overlay' | 'editor-crop';

export type { Pipeline, ProcessStep, OutputStep, PipelineMode } from './pipeline';

/** A pipeline as the overlay's picker shows it. */
export interface PipelineChoice {
  id: string;
  name: string;
  /** What it does, in a few words. */
  summary: string;
}

export interface Settings {
  hotkeys: Record<CaptureMode, string>;
  /** Linux only: how "region" works after the spikes decide (§4.3). */
  linuxRegionMode: LinuxRegionMode;
  /** null = default (~/Pictures/Magpie). */
  autosaveDir: string | null;
  /** Put the raw capture on the clipboard as soon as it is taken. */
  copyOnCapture: boolean;
  /** Write a flattened .png next to the .magpie on Save (Ctrl+S). */
  exportPngOnSave: boolean;
  launchAtLogin: boolean;
  /** Read text in captures in the background so library search finds it (Phase 4). */
  ocrEnabled: boolean;
  /** Named capture pipelines: how to capture, how to process, where it goes. */
  pipelines: Pipeline[];
  /** Global hotkey for "Repeat last capture". */
  repeatHotkey: string;
  /** The pipeline the last still capture ran through; what Repeat runs. */
  lastPipelineId: string | null;
  /** Video (Phase 5): record the microphone too. */
  recordMic: boolean;
  /** Video (Phase 5, Windows only): record system audio (loopback). */
  recordSystemAudio: boolean;
  /** Show a new capture in the editor (off = save to the library quietly). */
  openEditorAfterCapture: boolean;
}

export interface HotkeyStatus {
  /** Capture mode, 'repeat', or `pipeline:<id>`. */
  mode: CaptureMode | 'repeat' | `pipeline:${string}`;
  accelerator: string;
  ok: boolean;
  /** Why it isn't bound, in a few words ("Held by Snipping Tool"). */
  reason?: string;
  /** What the Fix button does. */
  fix?: 'snipping-tool' | 'gnome-shortcuts' | 'rebind';
}

export type MainView = 'library' | 'editor';
export const SETTINGS_SECTIONS = ['general', 'capture', 'hotkeys', 'storage', 'ocr', 'recording', 'privacy'] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export interface AppInfo {
  version: string;
  home: string;
  /** Outbound http(s)/ws requests any window has made since launch (dev server excluded). */
  networkRequests: number;
}

export interface OcrStatus {
  enabled: boolean;
  paused: boolean;
  running: boolean;
  /** Captures still waiting to be read. */
  pending: number;
}

/** A window the overlay can snap to (Windows only), logical coords, z-order top first. */
export interface WindowRect {
  title: string;
  bounds: Rect;
}

export interface OverlayDisplay {
  info: DisplayInfo;
  label: string;
}

export interface OverlayInit {
  /** PNG bytes, one entry per capture frame; null for frames this window never shows. */
  frames: Array<Uint8Array | null>;
  /** Which frame each display lives in. */
  frameIndex: Record<string, number>;
  displays: OverlayDisplay[];
  /** Display this window is showing, if main already knows it. */
  displayId: string | null;
  windows: WindowRect[];
  /** Linux: a single overlay that may not know where it landed, so show a picker. */
  showDisplayPicker: boolean;
  mode: 'region' | 'window';
  /** Where the frozen frame came from; 'portal' shows the GNOME handoff badge. */
  source: 'portal' | 'desktopCapturer';
  /** ISO time the frame was grabbed. */
  capturedAt: string;
  /** What can happen to this capture; the first entry is the built-in default. */
  pipelines: PipelineChoice[];
  /** The one this capture was started with. */
  pipelineId: string;
}

export type OverlaySelection =
  /** rect is logical, relative to the display's top-left. */
  | { kind: 'region'; displayId: string; rect: Rect; windowTitle?: string; pipelineId?: string }
  /** Send the whole display to the editor with crop active. */
  | { kind: 'display'; displayId: string }
  /** Capture the whole display as-is (Full mode, F). */
  | { kind: 'full'; displayId: string; pipelineId?: string }
  /** Close the overlay and start another capture flow (L, Shift+R). */
  | { kind: 'switch'; mode: 'scroll' | 'video' };

export interface EditorInit {
  path: string;
  /** Display title (manifest title, or the file name). */
  title: string;
  customTitle: boolean;
  tags: string[];
  fileSize: number;
  manifest: Manifest;
  original: Uint8Array;
  doc: AnnotationDoc;
  startTool: AnnotationType | 'select' | 'crop' | null;
  settings: Settings;
  /** Embedded images (image annotations). */
  assets: Record<string, Uint8Array>;
}

export interface SavePayload {
  /** The project this doc belongs to (the editor view switches between captures). */
  path: string;
  doc: AnnotationDoc;
  thumbWebp: Uint8Array | null;
  /** Present on an explicit save when exportPngOnSave is set. */
  flattenedPng?: Uint8Array | null;
  /** Embedded images; orphans are dropped on save. */
  assets?: Record<string, Uint8Array>;
}

/** A user stamp (Phase 4), kept in the app's data folder. */
export interface CustomStamp {
  id: string;
  name: string;
  png: Uint8Array;
}

export interface OcrJob {
  id: number;
  png: Uint8Array;
}

export interface DoctorItem {
  level: 'ok' | 'warn' | 'error';
  message: string;
}

// ---- Scrolling capture (Phase 3) -------------------------------------------

export type ScrollPhase = 'select' | 'recording' | 'review';

export interface ScrollInit {
  /** Dev only (MAGPIE_FAKE_SCROLL): a tall PNG to fake a scrolling screen stream from. */
  fakeTall: Uint8Array | null;
  /** Hotkey that finishes recording (the scroll hotkey). */
  stopHotkey: string;
}

// ---- Video (Phase 5) -------------------------------------------------------

export interface RecordInit {
  /** Dev only (MAGPIE_FAKE_VIDEO): record a synthetic animated stream instead of the screen. */
  fake: boolean;
  mic: boolean;
  systemAudio: boolean;
  stopHotkey: string;
}

export interface VideoInit {
  path: string;
  name: string;
  /** magpie-media:// URL with Range support (seekable). */
  url: string;
  duration: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

export interface VideoExport {
  kind: 'mp4' | 'gif' | 'webm';
  start: number;
  end: number;
  /** GIF only. */
  gifWidth?: number;
  gifFps?: number;
}

// ---- Library (Phase 2) ----------------------------------------------------

export interface LibraryItem {
  id: number;
  path: string;
  /** Manifest title, or the file name when none was set. */
  title: string;
  customTitle: boolean;
  createdAt: string;
  modifiedAt: string;
  width: number;
  height: number;
  annotationCount: number;
  tags: string[];
  /** magpie-thumb:// URL, cache-busted by file mtime. */
  thumbUrl: string | null;
  kind: 'image' | 'video';
  /** Seconds, for videos. */
  duration: number | null;
  fileSize: number;
  /** The app or window the capture came from, when known. */
  source: string | null;
  /** null = OCR not run yet; 0 = no text found. */
  ocrChars: number | null;
}

export interface LibraryQuery {
  text?: string;
  /** Created at or after this ISO time. */
  since?: string;
  kind?: 'image' | 'video';
  /** Only captures where OCR found text. */
  hasText?: boolean;
  /** All of these tags (AND). */
  tags?: string[];
  untagged?: boolean;
  sort?: 'newest' | 'oldest';
  limit?: number;
  offset?: number;
}

export interface LibraryResult {
  total: number;
  items: LibraryItem[];
}

export interface TagCount {
  name: string;
  count: number;
}

export interface LibraryOverview {
  root: string;
  home: string;
  all: number;
  untagged: number;
  /** Since local midnight. */
  today: number;
  recordings: number;
  hasText: number;
  bytes: number;
  tags: TagCount[];
  scanning: boolean;
  watching: boolean;
  ocr: OcrStatus;
}

export interface MagpieApi {
  platform: NodeJS.Platform;

  overlayInit(): Promise<OverlayInit>;
  overlayCommit(sel: OverlaySelection): void;
  overlayCancel(): void;
  /** 'drawn': the frame is in the canvas, show the window. 'shown': it has been presented. */
  overlayPainted(stage: 'drawn' | 'shown'): void;
  onOverlayDisplay(cb: (displayId: string) => void): () => void;

  /** The capture main asked the editor view to show, or null. */
  editorInit(): Promise<EditorInit | null>;
  /** Load a capture into the editor view (main remembers it as the open one). */
  editorLoad(path: string): Promise<EditorInit>;
  /** Main wants the editor view to open `path` (after flushing the current one), or to drop the open capture (null; discard = don't save, it was trashed). */
  onEditorOpen(cb: (path: string | null, discard: boolean) => void): () => void;
  editorSave(payload: SavePayload): Promise<{ path: string }>;
  editorCopy(png: Uint8Array): Promise<void>;
  /** Save dialog with PNG/JPEG; returns the written path. */
  exportImage(png: Uint8Array, suggestedPath: string): Promise<string | null>;
  /** Pick a folder and write each PNG into it (never overwriting). Returns the folder, or null. */
  exportImagesToFolder(files: Array<{ name: string; png: Uint8Array }>): Promise<string | null>;
  editorCloseReady(): void;
  onEditorRequestClose(cb: () => void): () => void;

  winMinimize(): void;
  winToggleMaximize(): void;
  winClose(): void;
  winIsMaximized(): Promise<boolean>;
  onWinMaximized(cb: (maximized: boolean) => void): () => void;

  showMain(view?: MainView): void;
  onMainView(cb: (view: MainView) => void): () => void;
  openSettings(section?: SettingsSection, focus?: string): void;
  onSettingsSection(cb: (section: SettingsSection, focus?: string) => void): () => void;
  openProjectDialog(): void;
  /** Tray window: hide it (Esc), and hear when it is shown again (refocus search). */
  hideTray(): void;
  onTrayShown(cb: () => void): () => void;
  openCapturesFolder(): void;
  quit(): void;
  appInfo(): Promise<AppInfo>;
  /** Run the Fix action for a hotkey that failed to bind. */
  fixHotkey(mode: string): Promise<void>;
  ocrSetPaused(paused: boolean): Promise<void>;
  /** Move the whole captures folder to the system trash, after a native confirm. */
  libraryDeleteAll(): Promise<boolean>;

  capture(mode: CaptureMode): void;
  getSettings(): Promise<Settings>;
  setSettings(patch: Partial<Settings>): Promise<{ settings: Settings; hotkeys: HotkeyStatus[] }>;
  getHotkeyStatus(): Promise<HotkeyStatus[]>;
  suspendHotkeys(suspended: boolean): void;
  chooseFolder(title?: string): Promise<string | null>;
  runDoctor(): Promise<DoctorItem[]>;

  copyText(text: string): Promise<void>;
  listStamps(): Promise<CustomStamp[]>;
  importStamp(): Promise<CustomStamp | null>;
  saveStamp(name: string, png: Uint8Array): Promise<CustomStamp>;
  deleteStamp(id: string): Promise<void>;
  /** Run a pipeline by id or name. */
  runPipeline(id: string): void;
  /** Run the last capture's pipeline again. */
  repeatCapture(): void;

  /** OCR worker window only. */
  onOcrJob(cb: (job: OcrJob) => void): () => void;
  ocrResult(id: number, text: string | null, error?: string): void;
  ocrReady(): void;
  libraryOcrText(id: number): Promise<string | null>;

  recordInit(): Promise<RecordInit>;
  recordStart(): Promise<void>;
  recordChunk(bytes: Uint8Array): Promise<void>;
  recordFinish(): Promise<void>;
  recordCancel(): void;
  onRecordStop(cb: () => void): () => void;

  videoInit(): Promise<VideoInit>;
  videoExport(opts: VideoExport): Promise<string>;
  onVideoProgress(cb: (fraction: number) => void): () => void;
  videoReveal(path?: string): void;
  videoTrash(): Promise<boolean>;

  scrollInit(): Promise<ScrollInit>;
  /** Reshape the scroll window for a phase; resolves once the window has moved out of the way. */
  scrollPhase(phase: ScrollPhase): Promise<void>;
  scrollFinish(png: Uint8Array): Promise<void>;
  scrollCancel(): void;
  onScrollStop(cb: () => void): () => void;

  openLibrary(): void;
  libraryItemByPath(path: string): Promise<LibraryItem | null>;
  /** Project data for a library capture without opening it (flatten for Copy/Export). */
  libraryProject(id: number): Promise<EditorInit | null>;
  libraryQuery(q: LibraryQuery): Promise<LibraryResult>;
  libraryOverview(): Promise<LibraryOverview>;
  librarySetTitle(id: number, title: string): Promise<void>;
  libraryAddTag(ids: number[], tag: string): Promise<void>;
  libraryRemoveTag(ids: number[], tag: string): Promise<void>;
  libraryTrash(ids: number[]): Promise<number>;
  libraryOpen(ids: number[]): void;
  libraryReveal(id: number): void;
  libraryRescan(): Promise<void>;
  onLibraryChanged(cb: () => void): () => void;
}

/** Channel names, so main and preload can't drift. */
export const CH = {
  overlayInit: 'overlay:init',
  overlayCommit: 'overlay:commit',
  overlayCancel: 'overlay:cancel',
  overlayPainted: 'overlay:painted',
  overlayDisplay: 'overlay:display',
  editorInit: 'editor:init',
  editorSave: 'editor:save',
  editorCopy: 'editor:copy',
  editorLoad: 'editor:load',
  editorOpen: 'editor:open',
  exportImage: 'app:export-image',
  exportImagesToFolder: 'app:export-images-to-folder',
  editorCloseReady: 'editor:close-ready',
  editorRequestClose: 'editor:request-close',
  winMinimize: 'win:minimize',
  winToggleMaximize: 'win:toggle-maximize',
  winClose: 'win:close',
  winIsMaximized: 'win:is-maximized',
  winMaximized: 'win:maximized',
  showMain: 'app:show-main',
  mainView: 'app:main-view',
  openSettings: 'app:open-settings',
  settingsSection: 'app:settings-section',
  openProjectDialog: 'app:open-project-dialog',
  hideTray: 'tray:hide',
  trayShown: 'tray:shown',
  openCapturesFolder: 'app:open-captures-folder',
  quit: 'app:quit',
  appInfo: 'app:info',
  fixHotkey: 'settings:fix-hotkey',
  ocrSetPaused: 'ocr:set-paused',
  libraryDeleteAll: 'library:delete-all',
  libraryItemByPath: 'library:item-by-path',
  libraryProject: 'library:project',
  capture: 'app:capture',
  getSettings: 'settings:get',
  setSettings: 'settings:set',
  hotkeyStatus: 'settings:hotkey-status',
  suspendHotkeys: 'settings:suspend-hotkeys',
  chooseFolder: 'settings:choose-folder',
  runDoctor: 'app:doctor',
  copyText: 'app:copy-text',
  listStamps: 'stamps:list',
  importStamp: 'stamps:import',
  saveStamp: 'stamps:save',
  deleteStamp: 'stamps:delete',
  runPipeline: 'app:run-pipeline',
  repeatCapture: 'app:repeat-capture',
  ocrJob: 'ocr:job',
  ocrResult: 'ocr:result',
  ocrReady: 'ocr:ready',
  libraryOcrText: 'library:ocr-text',
  recordInit: 'record:init',
  recordStart: 'record:start',
  recordChunk: 'record:chunk',
  recordFinish: 'record:finish',
  recordCancel: 'record:cancel',
  recordStop: 'record:stop',
  videoInit: 'video:init',
  videoExport: 'video:export',
  videoProgress: 'video:progress',
  videoReveal: 'video:reveal',
  videoTrash: 'video:trash',
  scrollInit: 'scroll:init',
  scrollPhase: 'scroll:phase',
  scrollFinish: 'scroll:finish',
  scrollCancel: 'scroll:cancel',
  scrollStop: 'scroll:stop',
  openLibrary: 'library:open-window',
  libraryQuery: 'library:query',
  libraryOverview: 'library:overview',
  librarySetTitle: 'library:set-title',
  libraryAddTag: 'library:add-tag',
  libraryRemoveTag: 'library:remove-tag',
  libraryTrash: 'library:trash',
  libraryOpen: 'library:open',
  libraryReveal: 'library:reveal',
  libraryRescan: 'library:rescan',
  libraryChanged: 'library:changed',
} as const;
