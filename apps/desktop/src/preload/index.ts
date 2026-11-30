import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { CH, type MagpieApi } from '../shared/ipc';

function listen<T extends unknown[]>(channel: string, cb: (...args: T) => void): () => void {
  const fn = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...(args as T));
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const api: MagpieApi = {
  platform: process.platform,

  overlayInit: () => ipcRenderer.invoke(CH.overlayInit),
  overlayCommit: (sel) => ipcRenderer.send(CH.overlayCommit, sel),
  overlayCancel: () => ipcRenderer.send(CH.overlayCancel),
  overlayPainted: (stage) => ipcRenderer.send(CH.overlayPainted, stage),
  onOverlayDisplay: (cb) => listen<[string]>(CH.overlayDisplay, cb),

  editorInit: () => ipcRenderer.invoke(CH.editorInit),
  editorLoad: (path) => ipcRenderer.invoke(CH.editorLoad, path),
  onEditorOpen: (cb) => listen<[string | null, boolean]>(CH.editorOpen, (p, d) => cb(p, !!d)),
  editorSave: (payload) => ipcRenderer.invoke(CH.editorSave, payload),
  editorCopy: (png) => ipcRenderer.invoke(CH.editorCopy, png),
  exportImage: (png, suggestedPath) => ipcRenderer.invoke(CH.exportImage, png, suggestedPath),
  exportImagesToFolder: (files) => ipcRenderer.invoke(CH.exportImagesToFolder, files),
  editorCloseReady: () => ipcRenderer.send(CH.editorCloseReady),
  onEditorRequestClose: (cb) => listen<[]>(CH.editorRequestClose, cb),

  winMinimize: () => ipcRenderer.send(CH.winMinimize),
  winToggleMaximize: () => ipcRenderer.send(CH.winToggleMaximize),
  winClose: () => ipcRenderer.send(CH.winClose),
  winIsMaximized: () => ipcRenderer.invoke(CH.winIsMaximized),
  onWinMaximized: (cb) => listen<[boolean]>(CH.winMaximized, cb),

  showMain: (view) => ipcRenderer.send(CH.showMain, view),
  onMainView: (cb) => listen<[import('../shared/ipc').MainView]>(CH.mainView, cb),
  openSettings: (section, focus) => ipcRenderer.send(CH.openSettings, section, focus),
  onSettingsSection: (cb) => listen<[import('../shared/ipc').SettingsSection, string | undefined]>(CH.settingsSection, cb),
  openProjectDialog: () => ipcRenderer.send(CH.openProjectDialog),
  hideTray: () => ipcRenderer.send(CH.hideTray),
  onTrayShown: (cb) => listen<[]>(CH.trayShown, cb),
  openCapturesFolder: () => ipcRenderer.send(CH.openCapturesFolder),
  quit: () => ipcRenderer.send(CH.quit),
  appInfo: () => ipcRenderer.invoke(CH.appInfo),
  fixHotkey: (mode) => ipcRenderer.invoke(CH.fixHotkey, mode),
  ocrSetPaused: (paused) => ipcRenderer.invoke(CH.ocrSetPaused, paused),
  libraryDeleteAll: () => ipcRenderer.invoke(CH.libraryDeleteAll),

  capture: (mode) => ipcRenderer.send(CH.capture, mode),
  getSettings: () => ipcRenderer.invoke(CH.getSettings),
  setSettings: (patch) => ipcRenderer.invoke(CH.setSettings, patch),
  getHotkeyStatus: () => ipcRenderer.invoke(CH.hotkeyStatus),
  suspendHotkeys: (s) => ipcRenderer.send(CH.suspendHotkeys, s),
  chooseFolder: (title) => ipcRenderer.invoke(CH.chooseFolder, title),
  runDoctor: () => ipcRenderer.invoke(CH.runDoctor),

  copyText: (text) => ipcRenderer.invoke(CH.copyText, text),
  listStamps: () => ipcRenderer.invoke(CH.listStamps),
  importStamp: () => ipcRenderer.invoke(CH.importStamp),
  saveStamp: (name, png) => ipcRenderer.invoke(CH.saveStamp, name, png),
  deleteStamp: (id) => ipcRenderer.invoke(CH.deleteStamp, id),
  runPipeline: (id) => ipcRenderer.send(CH.runPipeline, id),
  repeatCapture: () => ipcRenderer.send(CH.repeatCapture),
  onOcrJob: (cb) => listen<[import('../shared/ipc').OcrJob]>(CH.ocrJob, cb),
  ocrResult: (id, text, error) => ipcRenderer.send(CH.ocrResult, id, text, error),
  ocrReady: () => ipcRenderer.send(CH.ocrReady),
  libraryOcrText: (id) => ipcRenderer.invoke(CH.libraryOcrText, id),

  recordInit: () => ipcRenderer.invoke(CH.recordInit),
  recordStart: () => ipcRenderer.invoke(CH.recordStart),
  recordChunk: (bytes) => ipcRenderer.invoke(CH.recordChunk, bytes),
  recordFinish: () => ipcRenderer.invoke(CH.recordFinish),
  recordCancel: () => ipcRenderer.send(CH.recordCancel),
  onRecordStop: (cb) => listen<[]>(CH.recordStop, cb),
  videoInit: () => ipcRenderer.invoke(CH.videoInit),
  videoExport: (opts) => ipcRenderer.invoke(CH.videoExport, opts),
  onVideoProgress: (cb) => listen<[number]>(CH.videoProgress, cb),
  videoReveal: (path) => ipcRenderer.send(CH.videoReveal, path),
  videoTrash: () => ipcRenderer.invoke(CH.videoTrash),

  scrollInit: () => ipcRenderer.invoke(CH.scrollInit),
  scrollPhase: (phase) => ipcRenderer.invoke(CH.scrollPhase, phase),
  scrollFinish: (png) => ipcRenderer.invoke(CH.scrollFinish, png),
  scrollCancel: () => ipcRenderer.send(CH.scrollCancel),
  onScrollStop: (cb) => listen<[]>(CH.scrollStop, cb),

  openLibrary: () => ipcRenderer.send(CH.openLibrary),
  libraryItemByPath: (path) => ipcRenderer.invoke(CH.libraryItemByPath, path),
  libraryProject: (id) => ipcRenderer.invoke(CH.libraryProject, id),
  libraryQuery: (q) => ipcRenderer.invoke(CH.libraryQuery, q),
  libraryOverview: () => ipcRenderer.invoke(CH.libraryOverview),
  librarySetTitle: (id, title) => ipcRenderer.invoke(CH.librarySetTitle, id, title),
  libraryAddTag: (ids, tag) => ipcRenderer.invoke(CH.libraryAddTag, ids, tag),
  libraryRemoveTag: (ids, tag) => ipcRenderer.invoke(CH.libraryRemoveTag, ids, tag),
  libraryTrash: (ids) => ipcRenderer.invoke(CH.libraryTrash, ids),
  libraryOpen: (ids) => ipcRenderer.send(CH.libraryOpen, ids),
  libraryReveal: (id) => ipcRenderer.send(CH.libraryReveal, id),
  libraryRescan: () => ipcRenderer.invoke(CH.libraryRescan),
  onLibraryChanged: (cb) => listen<[]>(CH.libraryChanged, cb),
};

contextBridge.exposeInMainWorld('magpie', api);
