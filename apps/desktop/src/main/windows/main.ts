/**
 * The main window: one window with two views, Library and Editor. Every way of
 * opening a capture (library, tray, a new capture, the CLI) lands in its Editor
 * view; nothing opens a separate editor window.
 *
 * The renderer owns the open document and its autosave. Main keeps the
 * projects it has handed out (path → project) so saves can rebuild the file,
 * and remembers which capture the editor view should show.
 */
import { app, BrowserWindow, dialog, nativeImage, screen, type WebContents } from 'electron';
import { stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { AnnotationType, MagpieProject } from '@magpie/format';
import { CH, type EditorInit, type MainView, type SavePayload } from '../../shared/ipc';
import { copyPng } from '../clipboard';
import { settings } from '../settings';
import { loadProject, saveProject, writePngBeside } from '../store/project-store';
import { createAppWindow } from './common';

type StartTool = AnnotationType | 'select' | 'crop' | null;

let win: BrowserWindow | null = null;
let loaded = false;
let closeReady = false;
let current: { path: string; startTool: StartTool } | null = null;
/** Projects handed to the renderer, so a save can rebuild the file. Small LRU. */
const projects = new Map<string, MagpieProject>();
const saving = new Map<string, Promise<unknown>>();
const MAX_PROJECTS = 12;

/**
 * Quitting with the window open: it cancels its first close to flush an
 * autosave, which also cancels the app quit. Remember that a quit was asked
 * for and re-issue it once the window has closed.
 */
let quitting = false;
export function markQuitting(): void {
  quitting = true;
}

function remember(path: string, project: MagpieProject): void {
  projects.delete(path);
  projects.set(path, project);
  while (projects.size > MAX_PROJECTS) {
    const oldest = projects.keys().next().value as string;
    if (oldest === current?.path) break;
    projects.delete(oldest);
  }
}

export function mainWindow(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null;
}

function create(view: MainView): BrowserWindow {
  const work = screen.getPrimaryDisplay().workAreaSize;
  const w = createAppWindow('app', {
    width: Math.round(Math.min(work.width * 0.92, 1440)),
    height: Math.round(Math.min(work.height * 0.92, 900)),
    minWidth: 900,
    minHeight: 600,
    title: 'Magpie',
    customChrome: true,
    hash: view,
  });
  win = w;
  loaded = false;
  closeReady = false;
  w.webContents.once('did-finish-load', () => (loaded = true));
  w.once('ready-to-show', () => {
    w.show();
    w.focus();
  });

  // Close handshake: let the renderer flush its autosave before the window goes.
  w.on('close', (e) => {
    if (closeReady) return;
    e.preventDefault();
    w.webContents.send(CH.editorRequestClose);
    setTimeout(() => {
      if (!w.isDestroyed()) {
        closeReady = true;
        w.close();
      }
    }, 4000);
  });
  w.on('closed', () => {
    if (win === w) win = null;
    current = null;
    if (quitting) setImmediate(() => app.quit());
  });
  return w;
}

/** Show the main window, optionally switching view. */
export function showMain(view?: MainView): BrowserWindow {
  const existing = mainWindow();
  if (!existing) return create(view ?? 'library');
  if (view) existing.webContents.send(CH.mainView, view);
  if (existing.isMinimized()) existing.restore();
  existing.show();
  existing.focus();
  return existing;
}

/** Open a capture in the Editor view. */
export function openEditor(path: string, project: MagpieProject, startTool: StartTool = null): BrowserWindow {
  remember(path, project);
  current = { path, startTool };
  const existing = mainWindow();
  if (!existing) return create('editor'); // the page asks for `current` on load
  if (loaded) existing.webContents.send(CH.editorOpen, path, false);
  return showMain('editor');
}

function isMain(sender: WebContents): boolean {
  return !!win && !win.isDestroyed() && sender.id === win.webContents.id;
}

async function buildInit(path: string, project: MagpieProject, startTool: StartTool): Promise<EditorInit> {
  const size = await stat(path).then((s) => s.size).catch(() => 0);
  const m = project.manifest;
  return {
    path,
    title: m.title?.trim() || basename(path).replace(/\.magpie$/i, ''),
    customTitle: !!m.title?.trim(),
    tags: m.tags ?? [],
    fileSize: size,
    manifest: m,
    original: project.original,
    doc: project.doc,
    startTool,
    settings: settings.get(),
    assets: project.assets ?? {},
  };
}

/** The capture the editor view should show at startup (or null). */
export async function editorInitFor(sender: WebContents): Promise<EditorInit | null> {
  if (!isMain(sender) || !current) return null;
  const project = projects.get(current.path) ?? (await loadProject(current.path));
  remember(current.path, project);
  const init = await buildInit(current.path, project, current.startTool);
  current.startTool = null;
  return init;
}

/** The editor view switches to another capture. */
export async function editorLoad(sender: WebContents, path: string): Promise<EditorInit> {
  if (!isMain(sender)) throw new Error('Not the main window');
  // A pending save of this file must land before we read it back.
  await saving.get(path);
  const project = await loadProject(path);
  remember(path, project);
  const startTool = current?.path === path ? current.startTool : null;
  current = { path, startTool: null };
  return buildInit(path, project, startTool);
}

/** Read-only project data (library Copy / Export flatten it in the renderer). */
export async function projectData(path: string): Promise<EditorInit> {
  await saving.get(path);
  return buildInit(path, await loadProject(path), null);
}

export async function editorSave(sender: WebContents, payload: SavePayload): Promise<{ path: string }> {
  if (!isMain(sender)) throw new Error('Not the main window');
  const path = String(payload.path ?? '');
  if (!path) throw new Error('No file to save');
  // Serialize saves per file so an autosave never races an explicit save.
  const prev = saving.get(path) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    const base = projects.get(path) ?? (await loadProject(path));
    const next = await saveProject(path, base, payload.doc, payload.thumbWebp, payload.assets);
    remember(path, next);
    if (payload.flattenedPng) await writePngBeside(path, payload.flattenedPng);
  });
  const tail = run.catch(() => {});
  saving.set(path, tail);
  try {
    await run;
  } finally {
    if (saving.get(path) === tail) saving.delete(path);
  }
  return { path };
}

export async function editorCopy(png: Uint8Array): Promise<void> {
  await copyPng(png);
}

/** Save dialog for a flattened image; PNG as given, JPEG converted here. */
export async function exportImage(sender: WebContents, png: Uint8Array, suggested: string): Promise<string | null> {
  const parent = BrowserWindow.fromWebContents(sender) ?? undefined;
  const base = (suggested || 'capture').replace(/\.(magpie|png|jpe?g|webm|mp4)$/i, '');
  const opts = {
    title: 'Export',
    defaultPath: `${base}.png`,
    filters: [
      { name: 'PNG image', extensions: ['png'] },
      { name: 'JPEG image', extensions: ['jpg', 'jpeg'] },
    ],
  };
  const res = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts);
  if (res.canceled || !res.filePath) return null;
  let out = res.filePath;
  const ext = extname(out).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') {
    await writeFile(out, nativeImage.createFromBuffer(Buffer.from(png)).toJPEG(92));
  } else {
    if (ext !== '.png') out += '.png';
    await writeFile(out, png);
  }
  return out;
}

export async function exportImagesToFolder(sender: WebContents, files: Array<{ name: string; png: Uint8Array }>): Promise<string | null> {
  const parent = BrowserWindow.fromWebContents(sender) ?? undefined;
  const opts = { title: `Export ${files.length} captures`, properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
  const res = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts);
  const dir = res.canceled ? null : res.filePaths[0];
  if (!dir) return null;
  for (const f of files) {
    const stem = basename(String(f.name || 'capture')).replace(/[<>:"/\\|?*]+/g, '_').replace(/\.(magpie|png)$/i, '') || 'capture';
    let out = join(dir, `${stem}.png`);
    for (let i = 2; existsSync(out); i++) out = join(dir, `${stem} (${i}).png`);
    await writeFile(out, f.png);
  }
  return dir;
}

export function editorCloseReady(sender: WebContents): void {
  if (!isMain(sender) || !win) return;
  closeReady = true;
  if (!win.isDestroyed()) win.close();
}

/** The file is about to be trashed: drop it from the editor without saving. */
export function closeEditorsForPath(path: string): void {
  projects.delete(path);
  if (current?.path !== path) return;
  current = null;
  const w = mainWindow();
  if (w && loaded) w.webContents.send(CH.editorOpen, null, true);
}
