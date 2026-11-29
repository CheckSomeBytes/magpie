/**
 * The Editor view of the main window: tool rail, canvas toolbar, canvas,
 * inspector, the library tray along the bottom and a status bar. It switches
 * between captures in place; switching (or closing) flushes the autosave first.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AnnotationType, Rect } from '@magpie/format';
import type { EditorInit } from '../../shared/ipc';
import { useApp } from '../app/state';
import { api, loadImage, pngUrl } from '../shared/api';
import { recognizeText } from '../shared/ocr';
import { Badge, Icon, Keycaps, LocalBadge, PopMenu, errText, fmtTime, shortPath } from '../shared/ui';
import { CanvasView, type CanvasHandle } from './CanvasView';
import { PromptContext, PromptDialog, TextResultDialog, type Ask, type PromptRequest } from './Dialogs';
import { flattenProject } from './flatten';
import { LibraryTray } from './LibraryTray';
import { deleteTemplate, instantiateTemplate, saveTemplate, useStylePresets, useTemplates } from './presets';
import { Properties } from './Properties';
import { newId, useEditor } from './store';
import { TOOLS, type Tool } from './tools';

const AUTOSAVE_MS = 800;
const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];

type Zoom = number | 'fit';

export function Editor({ active }: { active: boolean }) {
  const [init, setInit] = useState<EditorInit | null>(null);
  const [bg, setBg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [box, setBox] = useState({ w: 800, h: 600 });
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [home, setHome] = useState('');
  const canvas = useRef<CanvasHandle>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const savedRevision = useRef(0);
  const saveTimer = useRef<number | undefined>(undefined);
  const savePromise = useRef<Promise<void>>(Promise.resolve());
  const pathRef = useRef<string | null>(null);
  const bgUrl = useRef('');

  const tool = useEditor((s) => s.tool);
  const crop = useEditor((s) => s.crop);
  const revision = useEditor((s) => s.revision);
  const hasBlur = useEditor((s) => s.annotations.some((a) => a.type === 'blur'));
  const assets = useEditor((s) => s.assets);
  const hasAnnotations = useEditor((s) => s.annotations.length > 0);
  const templates = useTemplates();
  const presets = useStylePresets();
  const [assetImages, setAssetImages] = useState<Record<string, HTMLImageElement>>({});
  const [prompt, setPrompt] = useState<PromptRequest | null>(null);
  const [ocr, setOcr] = useState<{ busy: boolean; text: string; error: string | null } | null>(null);
  const [menu, setMenu] = useState(false);
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const ed = useEditor.getState;
  const setDoc = useApp((s) => s.setDoc);
  const patchDoc = useApp((s) => s.patchDoc);

  useEffect(() => void api.appInfo().then((i) => setHome(i.home)), []);

  const flash = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 1600);
  }, []);

  // ---- save -------------------------------------------------------------------
  const save = useCallback(
    async (explicit = false) => {
      const path = pathRef.current;
      if (!init || !path || path !== init.path) return;
      canvas.current?.commitText();
      const rev = ed().revision;
      const run = savePromise.current.then(async () => {
        const thumb = await canvas.current?.flatten({ maxWidth: 320, mimeType: 'image/webp', quality: 0.8 });
        const settings = await api.getSettings();
        const flattenedPng = explicit && settings.exportPngOnSave ? await canvas.current?.flatten() : null;
        const doc = { version: 1, crop: ed().crop, annotations: ed().annotations };
        await api.editorSave({ path, doc, thumbWebp: thumb ?? null, flattenedPng, assets: ed().assets });
        savedRevision.current = Math.max(savedRevision.current, rev);
        setSaveError(null);
        if (pathRef.current === path) patchDoc({ dirty: ed().revision !== savedRevision.current });
        if (explicit) flash(settings.exportPngOnSave ? 'Saved project and PNG' : 'Saved');
      });
      savePromise.current = run.catch((err: unknown) => setSaveError(errText(err)));
      await savePromise.current;
    },
    [init, ed, patchDoc, flash],
  );

  useEffect(() => {
    if (!init) return;
    patchDoc({ dirty: revision !== savedRevision.current });
    if (revision === 0 || revision === savedRevision.current) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void save(false), AUTOSAVE_MS);
  }, [revision, init, save, patchDoc]);

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    canvas.current?.commitText();
    if (pathRef.current && ed().revision !== savedRevision.current) await save(false);
    else await savePromise.current;
  }, [save, ed]);

  // ---- load / switch ----------------------------------------------------------------
  const show = useCallback(
    async (i: EditorInit | null) => {
      if (bgUrl.current) URL.revokeObjectURL(bgUrl.current);
      bgUrl.current = '';
      if (!i) {
        pathRef.current = null;
        ed().load({ annotations: [], crop: null });
        useEditor.setState({ assets: {} });
        setInit(null);
        setBg(null);
        setDoc(null);
        return;
      }
      const url = pngUrl(i.original);
      const img = await loadImage(url);
      bgUrl.current = url;
      savedRevision.current = 0;
      pathRef.current = i.path;
      ed().load({ annotations: i.doc.annotations, crop: i.doc.crop });
      useEditor.setState({ assets: i.assets ?? {} });
      setAssetImages({});
      if (i.startTool) ed().setTool(i.startTool as Tool);
      else if (ed().tool === 'crop' || ed().tool === 'ocr') ed().setTool('select');
      setZoom('fit');
      setInit(i);
      setBg(img);
      setError(null);
      setDoc({ path: i.path, title: i.title, customTitle: i.customTitle, dirty: false });
    },
    [ed, setDoc],
  );

  const openPath = useCallback(
    async (path: string) => {
      if (path === pathRef.current) return;
      try {
        await flush();
        setLoading(true);
        await show(await api.editorLoad(path));
      } catch (err) {
        setError(errText(err));
      } finally {
        setLoading(false);
      }
    },
    [flush, show],
  );

  useEffect(() => {
    useApp.getState().setOpener(openPath);
    return () => useApp.getState().setOpener(null);
  }, [openPath]);

  useEffect(() => {
    let alive = true;
    void api.listStamps().then((list) => alive && ed().setCustomStamps(list));
    api
      .editorInit()
      .then((i) => (alive ? show(i) : undefined))
      .catch((err) => setError(errText(err)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [ed, show]);

  useEffect(
    () =>
      api.onEditorOpen((path, discard) => {
        if (path) {
          useApp.getState().setView('editor');
          void openPath(path);
        } else if (discard) {
          window.clearTimeout(saveTimer.current);
          savedRevision.current = ed().revision;
          void show(null);
        }
      }),
    [openPath, show, ed],
  );

  useEffect(() => api.onEditorRequestClose(() => void flush().finally(() => api.editorCloseReady())), [flush]);

  // ---- layout / zoom --------------------------------------------------------------
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [bg]);

  const view: Rect | null = bg ? (tool !== 'crop' && crop ? crop : { x: 0, y: 0, width: bg.naturalWidth, height: bg.naturalHeight }) : null;
  const fitScale = view ? Math.min(1, (box.w - 48) / view.width, (box.h - 48) / view.height) : 1;
  const scale = zoom === 'fit' ? Math.max(0.05, fitScale) : zoom;

  const stepZoom = useCallback(
    (dir: 1 | -1) => {
      const cur = scale;
      const next = dir > 0 ? ZOOMS.find((z) => z > cur + 1e-3) : [...ZOOMS].reverse().find((z) => z < cur - 1e-3);
      if (next) setZoom(next);
    },
    [scale],
  );

  // ---- copy / export -------------------------------------------------------------------
  const copy = useCallback(async () => {
    if (!canvas.current) return;
    canvas.current.commitText();
    if (ed().tool === 'crop') ed().setTool('select');
    const png = await canvas.current.flatten();
    await api.editorCopy(png);
    flash('Copied to clipboard');
  }, [ed, flash]);

  const copyAndClose = useCallback(async () => {
    await copy();
    await flush();
    api.winClose();
  }, [copy, flush]);

  const exportImage = useCallback(async () => {
    if (!canvas.current || !init) return;
    canvas.current.commitText();
    const png = await canvas.current.flatten();
    const path = await api.exportImage(png, init.path);
    if (path) flash(`Exported ${path.split(/[\\/]/).pop()}`);
  }, [init, flash]);

  // ---- assets: decode embedded images once per id ----------------------------
  useEffect(() => {
    const missing = Object.keys(assets).filter((id) => !assetImages[id]);
    if (!missing.length) return;
    let alive = true;
    void Promise.all(missing.map(async (id) => [id, await loadImage(pngUrl(assets[id]!))] as const)).then((pairs) => {
      if (alive) setAssetImages((m) => ({ ...m, ...Object.fromEntries(pairs) }));
    });
    return () => {
      alive = false;
    };
  }, [assets, assetImages]);

  // ---- prompts ----------------------------------------------------------------
  const ask: Ask = useCallback((title, opts = {}) => new Promise((resolve) => setPrompt({ title, ...opts, resolve })), []);

  // ---- place an image (paste, or a tray thumbnail dropped on the canvas) ---------
  const placeImage = useCallback(
    async (blob: Blob, at?: { x: number; y: number }) => {
      if (!bg) return;
      const bmp = await createImageBitmap(blob);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext('2d')!.drawImage(bmp, 0, 0);
      const png = new Uint8Array(await (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))).arrayBuffer());
      const v = ed().crop ?? { x: 0, y: 0, width: bg.naturalWidth, height: bg.naturalHeight };
      const k = Math.min(1, (v.width * 0.6) / bmp.width, (v.height * 0.6) / bmp.height);
      const w = bmp.width * k;
      const h = bmp.height * k;
      const asset = `paste-${newId().slice(0, 8)}`;
      ed().addAsset(asset, png);
      const id = newId();
      const x = at ? at.x - w / 2 : v.x + (v.width - w) / 2;
      const y = at ? at.y - h / 2 : v.y + (v.height - h) / 2;
      ed().add({ id, type: 'image', x, y, rotation: 0, style: { stroke: '#000000', strokeWidth: 0 }, data: { asset, width: w, height: h } });
      ed().setTool('select');
      ed().select(id);
    },
    [bg, ed],
  );

  useEffect(() => {
    if (!active) return;
    const onPaste = async (e: ClipboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || !bg) return;
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
      const file = item?.getAsFile();
      if (!file) return;
      e.preventDefault();
      await placeImage(file);
      flash('Pasted image');
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [active, bg, placeImage, flash]);

  const onDrop = async (e: React.DragEvent) => {
    const id = Number(e.dataTransfer.getData('application/x-magpie-capture'));
    if (!id || !bg) return;
    e.preventDefault();
    const project = await api.libraryProject(id);
    if (!project) return;
    const png = await flattenProject(project);
    const wrap = scroller.current?.querySelector('.canvas-wrap')?.getBoundingClientRect();
    const v = view!;
    const at = wrap ? { x: v.x + (e.clientX - wrap.left) / scale, y: v.y + (e.clientY - wrap.top) / scale } : undefined;
    await placeImage(new Blob([png as BlobPart], { type: 'image/png' }), at);
    flash(`Added ${project.title}`);
  };

  // ---- grab text (OCR) ------------------------------------------------------------
  const grabText = useCallback(
    async (rect: Rect | null) => {
      if (!bg) return;
      const r = rect ?? ed().crop ?? { x: 0, y: 0, width: bg.naturalWidth, height: bg.naturalHeight };
      setOcr({ busy: true, text: '', error: null });
      try {
        // Upscale small regions: tesseract reads ~20px+ text far more reliably.
        const k = Math.max(1, Math.min(3, 1200 / Math.max(r.width, 1)));
        const c = document.createElement('canvas');
        c.width = Math.round(r.width * k);
        c.height = Math.round(r.height * k);
        const g = c.getContext('2d')!;
        g.imageSmoothingQuality = 'high';
        g.drawImage(bg, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);
        const text = await recognizeText(c);
        if (text) await api.copyText(text);
        setOcr({ busy: false, text, error: null });
      } catch (err) {
        setOcr({ busy: false, text: '', error: errText(err) });
      }
    },
    [bg, ed],
  );

  // ---- templates ------------------------------------------------------------------
  const saveAsTemplate = async () => {
    if (!bg) return;
    const name = await ask('Save as template', { label: 'Template name', initial: '' });
    if (!name) return;
    const n = saveTemplate(name, ed().annotations, bg.naturalWidth, bg.naturalHeight);
    flash(`Saved template ${name} · ${n} annotation${n === 1 ? '' : 's'}`);
  };

  // ---- keyboard -------------------------------------------------------------
  useEffect(() => {
    if (!active || !init) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT') return;
      if (document.querySelector('.modal-backdrop, .popmenu')) return;
      const st = ed();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();

      if (mod) {
        if (k === 'z' && !e.shiftKey) st.undo();
        else if ((k === 'z' && e.shiftKey) || k === 'y') st.redo();
        else if (k === 'c' && !e.shiftKey && !window.getSelection()?.toString()) void copy();
        else if (k === 'v') return; // handled by the paste event
        else if (k === 's' && !e.shiftKey) void save(true);
        else if (k === 'e' && e.shiftKey) void exportImage();
        else if (k === 'enter') void copyAndClose();
        else if (k === '0') setZoom('fit');
        else if (k === '=' || k === '+') stepZoom(1);
        else if (k === '-') stepZoom(-1);
        else return;
        e.preventDefault();
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedId) {
        st.remove(st.selectedId);
        e.preventDefault();
        return;
      }
      if (e.key === 'Escape') {
        if (st.selectedId) st.select(null);
        else st.setTool('select');
        return;
      }
      if (e.key === 'Enter' && st.tool === 'crop') {
        st.setTool('select');
        return;
      }
      if (st.selectedId && e.key.startsWith('Arrow')) {
        const d = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0;
        const dy = e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0;
        st.update(st.selectedId, (a) => ({ ...a, x: a.x + dx, y: a.y + dy }));
        e.preventDefault();
        return;
      }
      // 1 to 9 apply the current tool's presets.
      if (/^[1-9]$/.test(e.key) && !e.altKey) {
        const sel = st.annotations.find((a) => a.id === st.selectedId);
        const type = (sel?.type ?? st.tool) as AnnotationType;
        const p = presets.filter((x) => x.type === type)[Number(e.key) - 1];
        if (p) {
          if (p.blur) st.setBlurPrefs(p.blur);
          else st.setToolStyle(type, p.style);
          if (sel) st.update(sel.id, (a) => (p.blur && a.type === 'blur' ? { ...a, data: { ...a.data, ...p.blur } } : { ...a, style: { ...a.style, ...p.style } }));
          flash(`Preset ${p.name}`);
        }
        return;
      }
      const t = TOOLS.find((x) => x.key.toLowerCase() === k);
      if (t && !e.altKey && !e.shiftKey) st.setTool(t.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, init, copy, copyAndClose, exportImage, save, stepZoom, ed, presets, flash]);

  const onWheel = (e: React.WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    stepZoom(e.deltaY < 0 ? 1 : -1);
  };

  const out = bg ? (crop ?? { width: bg.naturalWidth, height: bg.naturalHeight }) : null;

  return (
    <PromptContext.Provider value={ask}>
      <div className="editor" hidden={!active}>
        <div className="ed-body">
          <ToolRail disabled={!init} />
          <div className="ed-center">
            <div className="canvas-toolbar">
              <button className="icon ghost" aria-label="Undo (Ctrl Z)" title="Undo (Ctrl Z)" disabled={!canUndo} onClick={() => ed().undo()}>
                <Icon name="undo" />
              </button>
              <button className="icon ghost" aria-label="Redo (Ctrl Shift Z)" title="Redo (Ctrl Shift Z)" disabled={!canRedo} onClick={() => ed().redo()}>
                <Icon name="redo" />
              </button>
              <div className="menu-wrap">
                <button className="ghost" aria-haspopup="menu" aria-expanded={menu} disabled={!init} onClick={() => setMenu((m) => !m)}>
                  Templates <Icon name="chevronDown" size={12} />
                </button>
                {menu && (
                  <PopMenu
                    style={{ top: 32, left: 0 }}
                    onClose={() => setMenu(false)}
                    items={[
                      ...templates.map((t) => ({
                        label: `${t.name} · ${t.annotations.length}`,
                        onClick: () => {
                          if (!bg) return;
                          ed().addMany(instantiateTemplate(t, bg.naturalWidth, bg.naturalHeight));
                          flash(`Applied ${t.name}`);
                        },
                      })),
                      ...(templates.length ? (['sep'] as const) : []),
                      { label: 'Save markup as template…', disabled: !hasAnnotations, onClick: () => void saveAsTemplate() },
                      ...templates.map((t) => ({ label: `Delete ${t.name}`, onClick: () => deleteTemplate(t.id) })),
                    ]}
                  />
                )}
              </div>
              <div className="spacer" />
              <div className="zoom" role="group" aria-label="Zoom">
                <button className="icon ghost" aria-label="Zoom out (Ctrl −)" title="Zoom out (Ctrl −)" disabled={!init} onClick={() => stepZoom(-1)}>
                  <Icon name="minus" />
                </button>
                <button className="ghost mono zoom-pct" title={zoom === 'fit' ? 'Fit (Ctrl 0). Click for 100%' : 'Click to fit (Ctrl 0)'} disabled={!init} onClick={() => setZoom(zoom === 'fit' ? 1 : 'fit')}>
                  {Math.round(scale * 100)}%
                </button>
                <button className="icon ghost" aria-label="Zoom in (Ctrl =)" title="Zoom in (Ctrl =)" disabled={!init} onClick={() => stepZoom(1)}>
                  <Icon name="plus" />
                </button>
              </div>
              <button disabled={!init} onClick={() => void exportImage()} title="Export (Ctrl Shift E)">
                Export…
              </button>
              <button className="primary" disabled={!init} onClick={() => void copy()} title="Copy to clipboard. Ctrl Enter copies and closes">
                Copy <Keycaps keys={['Ctrl', 'C']} />
              </button>
            </div>
            <div className="scroller" ref={scroller} onWheel={onWheel} onDragOver={(e) => e.dataTransfer.types.includes('application/x-magpie-capture') && e.preventDefault()} onDrop={(e) => void onDrop(e)}>
              {bg && init ? (
                <div className="center">
                  <CanvasView ref={canvas} bg={bg} scale={scale} assetImages={assetImages} onGrabText={(r) => void grabText(r)} />
                </div>
              ) : (
                <div className="ed-empty">
                  {error ? (
                    <>
                      <h3>Could not open this capture</h3>
                      <p className="muted">{error}</p>
                    </>
                  ) : loading ? null : (
                    <>
                      <h3>No capture open</h3>
                      <p className="muted">Pick one from the tray below or the library, or take a new capture.</p>
                      <div className="row">
                        <button className="primary" onClick={() => api.capture('region')}>
                          New capture <Keycaps keys={['Ctrl', 'Shift', 'S']} />
                        </button>
                        <button onClick={() => useApp.getState().setView('library')}>
                          Open library <Keycaps keys={['Ctrl', '1']} />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
          <Properties capture={init ? { path: init.path, tags: init.tags } : null} />
        </div>

        <LibraryTray active={active} />

        <footer className="statusbar">
          {init && out ? (
            <>
              <span>
                {Math.round(out.width)}×{Math.round(out.height)} px{crop ? ' · cropped' : ''}
              </span>
              {init.manifest.sourceApp && <span title="Source">{init.manifest.sourceApp}</span>}
              <span title={new Date(init.manifest.created).toLocaleString()}>{fmtTime(init.manifest.created)}</span>
              <span className="path" title={init.path}>
                {shortPath(init.path, home)}
              </span>
              {hasBlur && (
                <span title="Blur and pixelate are applied to copies and exports. The .magpie file keeps the original pixels, so don't share it.">
                  <Badge glyph="warn">Blur applies to exports only</Badge>
                </span>
              )}
              {saveError && (
                <span title={saveError}>
                  <Badge glyph="warn">Save failed</Badge>
                </span>
              )}
            </>
          ) : (
            <span>No capture open</span>
          )}
          <span className="spacer" />
          <LocalBadge />
        </footer>

        {toast && (
          <div className="toast">
            <Badge tone="teal" glyph="check" size="lg">
              {toast}
            </Badge>
          </div>
        )}
        {prompt && <PromptDialog req={prompt} onDone={() => setPrompt(null)} />}
        {ocr && (
          <TextResultDialog
            {...ocr}
            onCopy={() => {
              void api.copyText(ocr.text);
              flash('Copied text');
            }}
            onClose={() => setOcr(null)}
          />
        )}
      </div>
    </PromptContext.Provider>
  );
}

function ToolRail({ disabled }: { disabled: boolean }) {
  const tool = useEditor((s) => s.tool);
  const groups: Array<(typeof TOOLS)[number]['group']> = ['shapes', 'markup', 'image'];
  return (
    <nav className="tool-rail" role="toolbar" aria-orientation="vertical" aria-label="Tools">
      {groups.map((g, gi) => (
        <div className="rail-group" key={g}>
          {gi > 0 && <div className="rail-sep" />}
          {TOOLS.filter((t) => t.group === g).map((t) => (
            <button
              key={t.id}
              className={`rail-btn ${tool === t.id ? 'active' : ''}`}
              title={`${t.label} (${t.key})`}
              aria-label={`${t.label} (${t.key})`}
              aria-pressed={tool === t.id}
              disabled={disabled}
              onClick={() => useEditor.getState().setTool(t.id)}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden>
                <path d={t.icon} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="rail-key">{t.key}</span>
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}

export type { AnnotationType };
