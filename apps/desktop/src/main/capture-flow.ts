/**
 * Hotkey/tray/CLI → capture → (overlay) → autosaved .magpie → the pipeline's outputs (files, clipboard, editor).
 */
import { dialog, nativeImage } from 'electron';
import { basename, dirname } from 'node:path';
import { notify } from './notify';
import type { Rect } from '@magpie/format';
import type { CaptureMode, PipelineChoice } from '../shared/ipc';
import { DEFAULT_PIPELINE_ID, defaultPipeline, describePipeline, findPipeline, type Pipeline, type PipelineMode } from '../shared/pipeline';
import { runPipelineOutputs } from './pipeline';
import { CaptureCancelled, cropCapture, displaySlice, getCaptureProvider, type CaptureResult } from './capture';
import { settings } from './settings';
import { autosaveRoot, createProjectFromCapture, loadProject } from './store/project-store';
import { openEditor } from './windows/main';
import { hideTrayForCapture } from './windows/tray';
import { isOverlayOpen, openOverlay } from './windows/overlay';
import { startRecording } from './windows/record';
import { startScrollSession } from './windows/scroll';

let busy = false;

export { notify };

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A region on one display, logical px relative to that display's top-left. */
interface LastRegion {
  displayId: string;
  rect: Rect;
  windowTitle?: string;
}

export interface RunOptions {
  /** What happens to the capture. Omitted: the built-in default (the "After capture" settings). */
  pipeline?: Pipeline;
  /** Take this region without showing the overlay (Repeat with "same region"). */
  region?: LastRegion;
}

// What Repeat needs. The region is kept in memory only: display ids don't survive a restart.
let lastRegion: LastRegion | null = null;
let lastMode: PipelineMode = 'region';

const isStill = (m: CaptureMode): m is PipelineMode => m === 'region' || m === 'window' || m === 'full';

/** Run a named pipeline (by id or case-insensitive name). */
export function runPipeline(idOrName: string): void {
  const p = findPipeline(settings.get().pipelines, idOrName);
  if (!p) {
    notify('Unknown pipeline', `No pipeline called "${idOrName}".`, 'error');
    return;
  }
  void runCapture(p.mode, { pipeline: p });
}

/** Do the last capture again: same pipeline, and the same region if the pipeline says so. */
export async function repeatCapture(): Promise<void> {
  const s = settings.get();
  const p = (s.lastPipelineId ? findPipeline(s.pipelines, s.lastPipelineId) : undefined) ?? defaultPipeline(s, lastMode);
  await runCapture(p.mode, { pipeline: p, region: p.reuseRegion && lastRegion ? lastRegion : undefined });
}

function choices(): PipelineChoice[] {
  const s = settings.get();
  return [defaultPipeline(s), ...s.pipelines].map((p) => ({ id: p.id, name: p.name, summary: describePipeline(p) }));
}

export async function runCapture(mode: CaptureMode, opts: RunOptions = {}): Promise<void> {
  if (mode === 'video') {
    // Hotkey again (or the panel's Stop) ends the recording.
    hideTrayForCapture();
    startRecording();
    return;
  }
  if (mode === 'scroll') {
    // Its own session window; pressing the hotkey again finishes recording.
    hideTrayForCapture();
    startScrollSession();
    return;
  }
  if (!isStill(mode) || busy || isOverlayOpen()) return;
  busy = true;
  const t0 = performance.now();
  const pipeline = opts.pipeline ?? defaultPipeline(settings.get(), mode);
  try {
    if (hideTrayForCapture()) await delay(250); // let the compositor repaint without it
    if (pipeline.delaySec > 0) {
      notify('Magpie', `Capturing in ${pipeline.delaySec} s…`);
      await delay(pipeline.delaySec * 1000);
    }
    const provider = getCaptureProvider();

    if (mode === 'full') {
      const c = process.platform === 'linux' ? await provider.captureDesktop() : await provider.captureDisplay();
      await finish(c, wholeFrame(c), mode, pipeline);
      return;
    }

    // Repeat, same region: no overlay, as long as that display is still there.
    if (opts.region) {
      const c = await provider.captureDesktop();
      if (c.displays.some((d) => d.id === opts.region!.displayId)) {
        await finish(c, cropCapture(c, opts.region.displayId, opts.region.rect).png, mode, pipeline, { sourceApp: opts.region.windowTitle });
        return;
      }
    }

    if (mode === 'window' && provider.captureInteractive) {
      // Wayland: the compositor's own picker is the only way to get one window (§4.2).
      const c = await provider.captureInteractive();
      await finish(c, wholeFrame(c), mode, pipeline);
      return;
    }

    if (mode === 'region' && process.platform === 'linux' && settings.get().linuxRegionMode === 'editor-crop') {
      const c = await provider.captureDesktop();
      await finish(c, wholeFrame(c), mode, pipeline, { cropInEditor: true });
      return;
    }

    // Overlay path: region (both OSes) or window (Windows, with snapping).
    const [c, windows] = await Promise.all([provider.captureDesktop(), provider.listWindows?.() ?? Promise.resolve([])]);
    console.log(`[capture] grabbed in ${Math.round(performance.now() - t0)} ms`);
    const sel = await openOverlay(c, mode === 'window' ? 'window' : 'region', windows, t0, { pipelines: choices(), pipelineId: pipeline.id });
    if (!sel) return;
    if (sel.kind === 'switch') {
      // `busy` is still set until the finally below runs; start the next flow after it.
      const next = sel.mode;
      setImmediate(() => void runCapture(next));
      return;
    }
    if (sel.kind === 'display') {
      await finish(c, displaySlice(c, sel.displayId).png, mode, pipeline, { cropInEditor: true });
      return;
    }
    // The overlay's picker may have changed what happens to this capture.
    const chosen = pickPipeline(sel.pipelineId, pipeline, mode);
    if (sel.kind === 'full') {
      const d = c.displays.find((x) => x.id === sel.displayId);
      if (d) lastRegion = { displayId: d.id, rect: { x: 0, y: 0, width: d.bounds.width, height: d.bounds.height } };
      await finish(c, displaySlice(c, sel.displayId).png, mode, chosen);
    } else {
      lastRegion = { displayId: sel.displayId, rect: sel.rect, windowTitle: sel.windowTitle };
      await finish(c, cropCapture(c, sel.displayId, sel.rect).png, mode, chosen, { sourceApp: sel.windowTitle });
    }
  } catch (err) {
    if (err instanceof CaptureCancelled) return;
    console.error('[capture] failed', err);
    notify('Capture failed', (err as Error).message, 'error');
  } finally {
    busy = false;
    console.log(`[capture] ${mode} done in ${Math.round(performance.now() - t0)} ms`);
  }
}

function pickPipeline(id: string | undefined, started: Pipeline, mode: PipelineMode): Pipeline {
  if (!id || id === started.id) return started;
  const s = settings.get();
  return id === DEFAULT_PIPELINE_ID ? defaultPipeline(s, mode) : (findPipeline(s.pipelines, id) ?? started);
}

function wholeFrame(c: CaptureResult): Buffer {
  return c.frames[0]!.png;
}

async function finish(
  c: CaptureResult,
  png: Buffer,
  mode: PipelineMode,
  pipeline: Pipeline,
  extra: { sourceApp?: string; /** Whole frame goes to the editor to be cropped there; outputs don't apply. */ cropInEditor?: boolean } = {},
): Promise<void> {
  const { width, height } = nativeImage.createFromBuffer(png).getSize();
  // The untouched capture always goes to the library.
  const saving = createProjectFromCapture({
    png,
    widthPx: width,
    heightPx: height,
    displays: c.displays,
    source: c.source,
    capturedAt: c.capturedAt,
    tags: pipeline.tags,
    sourceApp: extra.sourceApp,
  });
  if (extra.cropInEditor) {
    const { path, project } = await saving;
    openEditor(path, project, 'crop');
    return;
  }

  // Repeat runs this again.
  lastMode = mode;
  if (settings.get().lastPipelineId !== pipeline.id) void settings.update({ lastPipelineId: pipeline.id });

  // Outputs don't wait for the library write unless they need its path.
  const [{ path, project }, out] = await Promise.all([
    saving,
    runPipelineOutputs(pipeline, {
      png,
      projectPath: () => saving.then((r) => r.path),
      capturedAt: new Date(c.capturedAt),
      mode,
      sourceApp: extra.sourceApp,
    }),
  ]);
  if (out.errors.length) notify(`${pipeline.name}: something didn't work`, out.errors.join('\n'), 'error');
  if (out.openEditor) {
    openEditor(path, project, null);
    return;
  }
  const first = out.saved[0];
  const facts = [`${width} × ${height}`];
  if (first) facts.push(`in ${dirname(first)}`);
  if (out.copiedImage) facts.push('copied to clipboard');
  else if (out.copiedPath) facts.push('path copied');
  notify(first ? `Saved ${basename(first)}` : 'Saved to library', facts.join(', '));
}

export async function openProjectFile(path: string): Promise<void> {
  try {
    openEditor(path, await loadProject(path));
  } catch (err) {
    notify('Could not open file', `${path}\n${(err as Error).message}`, 'error');
  }
}

export async function openProjectDialog(): Promise<void> {
  const res = await dialog.showOpenDialog({
    title: 'Open Magpie project',
    defaultPath: autosaveRoot(),
    filters: [{ name: 'Magpie project', extensions: ['magpie'] }],
    properties: ['openFile', 'multiSelections'],
  });
  for (const p of res.filePaths) await openProjectFile(p);
}
