import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { CAPTURE_MODES, CH, type CaptureMode, type LibraryQuery, type MainView, type OverlaySelection, type SavePayload, type Settings, type SettingsSection } from '../shared/ipc';
import { setLaunchAtLogin } from './autostart';
import { openProjectDialog, openProjectFile, repeatCapture, runCapture, runPipeline } from './capture-flow';
import { setOcrPaused } from './library/ocr';
import { networkRequests } from './network';
import { autosaveRoot } from './store/project-store';
import { runDoctor } from './doctor';
import { hotkeyStatus, registerHotkeys, suspendHotkeys } from './hotkeys';
import * as library from './library/service';
import { settings } from './settings';
import * as stamps from './stamps';
import { editorCloseReady, editorCopy, editorInitFor, editorLoad, editorSave, exportImage, exportImagesToFolder, mainWindow, showMain } from './windows/main';
import { showSettings } from './windows/settings';
import { hideTrayWindow } from './windows/tray';
import { recordCancel, recordChunk, recordFinish, recordInit, recordStart } from './windows/record';
import { scrollCancel, scrollFinish, scrollInit, scrollPhase } from './windows/scroll';
import { openVideo, videoExport, videoInit, videoReveal, videoTrash } from './windows/video';
import { isVideoFile } from './media/sidecar';
import { overlayCancel, overlayCommit, overlayInitFor, overlayPainted } from './windows/overlay';

const MODES: readonly CaptureMode[] = CAPTURE_MODES;

export function setupIpc(): void {
  ipcMain.handle(CH.overlayInit, (e) => overlayInitFor(e.sender));
  ipcMain.on(CH.overlayCommit, (e, sel: OverlaySelection) => overlayCommit(e.sender, sel));
  ipcMain.on(CH.overlayCancel, (e) => overlayCancel(e.sender));
  ipcMain.on(CH.overlayPainted, (e, stage: unknown) => overlayPainted(e.sender, stage === 'shown' ? 'shown' : 'drawn'));

  ipcMain.handle(CH.editorInit, (e) => editorInitFor(e.sender));
  ipcMain.handle(CH.editorLoad, (e, path: string) => editorLoad(e.sender, String(path ?? '')));
  ipcMain.handle(CH.editorSave, (e, payload: SavePayload) => editorSave(e.sender, payload));
  ipcMain.handle(CH.editorCopy, (_e, png: Uint8Array) => editorCopy(png));
  ipcMain.handle(CH.exportImage, (e, png: Uint8Array, suggested: string) => exportImage(e.sender, png, String(suggested ?? '')));
  ipcMain.handle(CH.exportImagesToFolder, (e, files: Array<{ name: string; png: Uint8Array }>) => exportImagesToFolder(e.sender, Array.isArray(files) ? files : []));
  ipcMain.on(CH.editorCloseReady, (e) => editorCloseReady(e.sender));

  // Window controls for the custom title bar.
  const winOf = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender);
  ipcMain.on(CH.winMinimize, (e) => winOf(e)?.minimize());
  ipcMain.on(CH.winToggleMaximize, (e) => {
    const w = winOf(e);
    if (!w || !w.isMaximizable()) return;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  });
  ipcMain.on(CH.winClose, (e) => winOf(e)?.close());
  ipcMain.handle(CH.winIsMaximized, (e) => winOf(e)?.isMaximized() ?? false);

  const VIEWS: MainView[] = ['library', 'editor'];
  ipcMain.on(CH.showMain, (_e, view?: MainView) => {
    hideTrayWindow();
    showMain(view && VIEWS.includes(view) ? view : undefined);
  });
  ipcMain.on(CH.openSettings, (_e, section?: SettingsSection, focus?: string) => {
    hideTrayWindow();
    showSettings(section, typeof focus === 'string' ? focus : undefined);
  });
  ipcMain.on(CH.openProjectDialog, () => {
    hideTrayWindow();
    void openProjectDialog();
  });
  ipcMain.on(CH.openCapturesFolder, async () => {
    const dir = autosaveRoot();
    await mkdir(dir, { recursive: true }).catch(() => {});
    await shell.openPath(dir);
  });
  ipcMain.on(CH.hideTray, () => hideTrayWindow());
  ipcMain.on(CH.quit, () => app.quit());
  ipcMain.handle(CH.appInfo, () => ({ version: app.getVersion(), home: app.getPath('home'), networkRequests: networkRequests() }));
  ipcMain.handle(CH.fixHotkey, async (_e, mode: string) => {
    const st = hotkeyStatus().find((h) => h.mode === mode);
    if (st?.fix === 'snipping-tool') await shell.openExternal('ms-settings:easeofaccess-keyboard');
    else if (st?.fix === 'gnome-shortcuts') {
      spawn('gnome-control-center', ['keyboard'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    }
  });
  ipcMain.handle(CH.ocrSetPaused, (_e, paused: boolean) => setOcrPaused(Boolean(paused)));

  ipcMain.on(CH.capture, async (e, mode: CaptureMode) => {
    if (!MODES.includes(mode)) return;
    hideTrayWindow();
    // Started from the main window (New capture): keep it out of the frozen frame.
    const main = mainWindow();
    const still = mode === 'region' || mode === 'window' || mode === 'full';
    if (still && main && main.webContents.id === e.sender.id && main.isVisible()) {
      main.hide();
      await new Promise((r) => setTimeout(r, 250));
      await runCapture(mode);
      if (!main.isDestroyed() && !main.isVisible()) main.show(); // cancelled: bring it back
      return;
    }
    void runCapture(mode);
  });

  ipcMain.handle(CH.getSettings, () => settings.get());
  ipcMain.handle(CH.setSettings, async (_e, patch: Partial<Settings>) => {
    const next = await settings.update(patch);
    if (patch.hotkeys || patch.pipelines || patch.repeatHotkey !== undefined) {
      registerHotkeys(next, (m) => void runCapture(m), runPipeline, () => void repeatCapture());
    }
    if (patch.launchAtLogin !== undefined) await setLaunchAtLogin(next.launchAtLogin);
    return { settings: next, hotkeys: hotkeyStatus() };
  });
  ipcMain.handle(CH.hotkeyStatus, () => hotkeyStatus());
  ipcMain.on(CH.suspendHotkeys, (_e, s: boolean) => suspendHotkeys(Boolean(s)));
  ipcMain.handle(CH.chooseFolder, async (e, title?: string) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined;
    const opts = { title: typeof title === 'string' && title ? title.slice(0, 80) : 'Choose captures folder', properties: ['openDirectory', 'createDirectory'] as Array<'openDirectory' | 'createDirectory'> };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? null : res.filePaths[0] ?? null;
  });
  ipcMain.handle(CH.runDoctor, () => runDoctor(hotkeyStatus()));

  ipcMain.handle(CH.copyText, (_e, text: string) => clipboard.writeText(String(text ?? '')));
  ipcMain.handle(CH.listStamps, () => stamps.listStamps());
  ipcMain.handle(CH.importStamp, (e) => stamps.importStamp(BrowserWindow.fromWebContents(e.sender) ?? undefined));
  ipcMain.handle(CH.saveStamp, (_e, name: string, png: Uint8Array) => stamps.saveStamp(String(name ?? ''), png));
  ipcMain.handle(CH.deleteStamp, (_e, id: string) => stamps.deleteStamp(String(id)));
  ipcMain.on(CH.runPipeline, (_e, id: string) => {
    hideTrayWindow();
    runPipeline(String(id));
  });
  ipcMain.on(CH.repeatCapture, () => {
    hideTrayWindow();
    void repeatCapture();
  });
  ipcMain.handle(CH.libraryOcrText, (_e, id: number) => library.lib().ocrText(Number(id)));

  ipcMain.handle(CH.recordInit, (e) => recordInit(e.sender));
  ipcMain.handle(CH.recordStart, (e) => recordStart(e.sender));
  ipcMain.handle(CH.recordChunk, (e, bytes: Uint8Array) => recordChunk(e.sender, bytes));
  ipcMain.handle(CH.recordFinish, (e) => recordFinish(e.sender));
  ipcMain.on(CH.recordCancel, (e) => recordCancel(e.sender));
  ipcMain.handle(CH.videoInit, (e) => videoInit(e.sender));
  ipcMain.handle(CH.videoExport, (e, opts) => videoExport(e.sender, opts));
  ipcMain.on(CH.videoReveal, (e, path?: string) => videoReveal(e.sender, typeof path === 'string' ? path : undefined));
  ipcMain.handle(CH.videoTrash, (e) => videoTrash(e.sender));

  ipcMain.handle(CH.scrollInit, (e) => scrollInit(e.sender));
  ipcMain.handle(CH.scrollPhase, (e, phase) => scrollPhase(e.sender, phase));
  ipcMain.handle(CH.scrollFinish, (e, png: Uint8Array) => scrollFinish(e.sender, png));
  ipcMain.on(CH.scrollCancel, (e) => scrollCancel(e.sender));

  const ids = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []);
  ipcMain.on(CH.openLibrary, () => {
    hideTrayWindow();
    showMain('library');
  });
  ipcMain.handle(CH.libraryItemByPath, (_e, path: string) => library.itemByPath(String(path ?? '')));
  ipcMain.handle(CH.libraryProject, (_e, id: number) => library.projectFor(Number(id)));
  ipcMain.handle(CH.libraryDeleteAll, (e) => library.deleteAll(BrowserWindow.fromWebContents(e.sender) ?? undefined));
  ipcMain.handle(CH.libraryQuery, (_e, q: LibraryQuery) => library.libraryQuery(q ?? {}));
  ipcMain.handle(CH.libraryOverview, () => library.libraryOverview());
  ipcMain.handle(CH.librarySetTitle, (_e, id: number, title: string) => library.setTitle(id, String(title ?? '')));
  ipcMain.handle(CH.libraryAddTag, (_e, list: unknown, tag: string) => library.addTag(ids(list), String(tag ?? '')));
  ipcMain.handle(CH.libraryRemoveTag, (_e, list: unknown, tag: string) => library.removeTag(ids(list), String(tag ?? '')));
  ipcMain.handle(CH.libraryTrash, (e, list: unknown) => library.trash(ids(list), BrowserWindow.fromWebContents(e.sender) ?? undefined));
  // One editor: open the first capture (videos still get their review window).
  ipcMain.on(CH.libraryOpen, (_e, list: unknown) => {
    hideTrayWindow();
    const paths = library.libraryPaths(ids(list).slice(0, 12));
    for (const p of paths.filter(isVideoFile)) openVideo(p);
    const first = paths.find((p) => !isVideoFile(p));
    if (first) void openProjectFile(first);
  });
  ipcMain.on(CH.libraryReveal, (_e, id: number) => library.reveal(id));
  ipcMain.handle(CH.libraryRescan, () => library.rescan());
}
