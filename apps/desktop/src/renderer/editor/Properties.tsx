/**
 * Properties for the selected annotation, or for the current tool when
 * nothing is selected. Changing a selected shape also updates that tool's
 * remembered style (last-used per tool, §7).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { BUILTIN_STAMPS, type AnnotationType, type BuiltinStamp, type Style } from '@magpie/format';
import { api } from '../shared/api';
import { Keycaps, TagPill, errText } from '../shared/ui';
import { useAsk } from './Dialogs';
import { deleteStylePreset, saveStylePreset, useStylePresets } from './presets';
import { useEditor } from './store';
import { ARROW_HEADS, STAMP_ART, TOOLS } from './tools';

const WIDTHS: Partial<Record<AnnotationType, [number, number]>> = {
  arrow: [2, 24],
  line: [1, 24],
  rect: [1, 20],
  ellipse: [1, 20],
  highlighter: [6, 60],
};

export function Properties({ capture }: { capture: { path: string; tags: string[] } | null }) {
  return (
    <aside className="props" aria-label="Inspector">
      <ToolProps />
      {capture && <CaptureTags key={capture.path} path={capture.path} initial={capture.tags} />}
    </aside>
  );
}

function ToolProps() {
  const tool = useEditor((s) => s.tool);
  const selected = useEditor((s) => s.annotations.find((a) => a.id === s.selectedId) ?? null);
  const styles = useEditor((s) => s.styles);
  const blur = useEditor((s) => s.blur);
  const crop = useEditor((s) => s.crop);
  const ed = useEditor.getState;
  const ask = useAsk();

  if (tool === 'crop') {
    return (
      <section>
        <h3>Crop</h3>
        <p className="muted">Drag on the image to draw a crop, or drag the handles. Press Enter or pick another tool when done.</p>
        <div className="row">
          <button className="primary" onClick={() => ed().setTool('select')}>
            Done
          </button>
          <button disabled={!crop} onClick={() => ed().setCrop(null)}>
            Reset
          </button>
        </div>
        {crop && (
          <p className="muted mono">
            {Math.round(crop.width)}×{Math.round(crop.height)} px · at {Math.round(crop.x)}, {Math.round(crop.y)}
          </p>
        )}
      </section>
    );
  }

  if (tool === 'ocr' && !selected) {
    return (
      <section>
        <h3>Grab text</h3>
        <p className="muted">Drag around text to read it, or click once to read the whole image. The text is copied to the clipboard. Reading runs offline on this computer.</p>
        <p className="muted">It reads the original capture, not your annotations.</p>
      </section>
    );
  }

  const type: AnnotationType | null = selected?.type ?? (tool === 'select' || tool === 'ocr' ? null : tool);
  if (!type) {
    return (
      <section>
        <h3>Select</h3>
        <p className="muted">Click a shape to select it. Drag to move, Delete to remove, arrow keys to nudge (Shift moves 10 px). Double-click text to edit.</p>
        <Shortcuts />
      </section>
    );
  }

  const style: Style = selected ? selected.style : styles[type];
  const setStyle = (patch: Partial<Style>) => {
    ed().setToolStyle(type, patch);
    if (selected) ed().update(selected.id, (a) => ({ ...a, style: { ...a.style, ...patch } }));
  };
  const title = type === 'image' ? 'Image' : TOOLS.find((t) => t.id === type)?.label ?? type;
  const applyBlur = (patch: { mode: 'blur' | 'pixelate'; amount: number }) => {
    ed().setBlurPrefs(patch);
    if (selected?.type === 'blur') ed().update(selected.id, (a) => (a.type === 'blur' ? { ...a, data: { ...a.data, ...patch } } : a));
  };

  return (
    <>
      <section>
      <h3>
        {title}
        {selected ? <span className="muted"> · selected</span> : null}
      </h3>
      </section>

      {(type === 'stamp' || (type === 'image' && !selected)) && <StampPicker selectedStampId={selected?.type === 'stamp' ? selected.id : null} />}

      {type === 'image' && selected?.type === 'image' && (
        <section>
          <p className="muted">Pasted or stamped image. Drag the corners to resize.</p>
          <button
            onClick={async () => {
              const png = ed().assets[selected.data.asset];
              if (!png) return;
              const name = await ask('Save as stamp', { label: 'Stamp name', initial: 'My stamp' });
              if (!name) return;
              const s = await api.saveStamp(name, png);
              ed().setCustomStamps([...ed().customStamps, s]);
            }}
          >
            Save as stamp
          </button>
        </section>
      )}

      {type !== 'blur' && type !== 'stamp' && type !== 'image' && (
        <section>
          <label>{type === 'step' ? 'Number' : 'Color'}</label>
          <Swatches value={style.stroke} onChange={(stroke) => stroke && setStyle({ stroke })} />
        </section>
      )}

      {(type === 'rect' || type === 'ellipse' || type === 'step') && (
        <section>
          <label>{type === 'step' ? 'Badge color' : 'Fill'}</label>
          <Swatches value={style.fill ?? null} allowNone={type !== 'step'} onChange={(fill) => setStyle({ fill: fill ?? undefined })} />
        </section>
      )}

      {WIDTHS[type] && (
        <section>
          <label>
            Width <span className="value mono">{style.strokeWidth} px</span>
          </label>
          <Range min={WIDTHS[type]![0]} max={WIDTHS[type]![1]} value={style.strokeWidth} onChange={(v) => setStyle({ strokeWidth: v })} label="Width" />
        </section>
      )}

      {type === 'arrow' && <ArrowHeads selectedId={selected?.type === 'arrow' ? selected.id : null} />}

      {type === 'highlighter' && (
        <section>
          <label>
            Opacity <span className="value mono">{Math.round((style.opacity ?? 0.45) * 100)}%</span>
          </label>
          <Range min={15} max={80} value={Math.round((style.opacity ?? 0.45) * 100)} onChange={(v) => setStyle({ opacity: v / 100 })} label="Opacity" />
        </section>
      )}

      {type === 'text' && (
        <section>
          <label>
            Size <span className="value mono">{style.fontSize ?? 28} px</span>
          </label>
          <Range min={10} max={120} value={style.fontSize ?? 28} onChange={(v) => setStyle({ fontSize: v })} label="Size" />
          <p className="muted">Click to place text, type, then Esc or click away.</p>
        </section>
      )}

      {type === 'step' && (
        <section>
          <label>
            Size <span className="value mono">{selected?.type === 'step' ? Math.round(selected.data.radius) : style.fontSize ?? 18} px</span>
          </label>
          <Range
            label="Size"
            min={10}
            max={60}
            value={selected?.type === 'step' ? Math.round(selected.data.radius) : style.fontSize ?? 18}
            onChange={(r) => {
              ed().setToolStyle('step', { fontSize: r });
              if (selected?.type === 'step') ed().update(selected.id, (a) => (a.type === 'step' ? { ...a, data: { ...a.data, radius: r } } : a));
            }}
          />
          <p className="muted">Click to drop the next number. Steps renumber when one is deleted.</p>
        </section>
      )}

      {type === 'blur' && (
        <BlurControls
          mode={selected?.type === 'blur' ? selected.data.mode : blur.mode}
          amount={selected?.type === 'blur' ? selected.data.amount : blur.amount}
          onChange={(patch) => {
            ed().setBlurPrefs(patch);
            if (selected?.type === 'blur') ed().update(selected.id, (a) => (a.type === 'blur' ? { ...a, data: { ...a.data, ...patch } } : a));
          }}
        />
      )}

      {type !== 'image' && <StylePresets type={type} style={style} onApply={(p) => (p.blur ? applyBlur(p.blur) : setStyle(p.style))} />}

      {selected && (
        <section className="row">
          <button onClick={() => ed().reorder(selected.id, 'front')}>To front</button>
          <button onClick={() => ed().reorder(selected.id, 'back')}>To back</button>
          <button onClick={() => ed().remove(selected.id)} title="Delete (Del)">
            Delete
          </button>
        </section>
      )}
    </>
  );
}

function Range({ min, max, value, onChange, label }: { min: number; max: number; value: number; onChange: (v: number) => void; label: string }) {
  const fill = `${((value - min) / (max - min)) * 100}%`;
  return <input type="range" aria-label={label} min={min} max={max} value={value} style={{ ['--fill' as string]: fill }} onChange={(e) => onChange(Number(e.target.value))} />;
}

function ArrowHeads({ selectedId }: { selectedId: string | null }) {
  const current = useEditor((s) => (selectedId ? (s.annotations.find((a) => a.id === selectedId) as { data: { head?: string } } | undefined)?.data.head : s.arrowHead) ?? 'filled');
  const ed = useEditor.getState;
  const icons: Record<string, string> = {
    filled: 'M3 13L13 3M13 3L7.5 4.5 11.5 8.5z',
    open: 'M3 13L13 3M8 3h5v5',
    both: 'M4 12L12 4M12 4H8M12 4v4M4 12h4M4 12V8',
    curved: 'M3 13C3 7 7 4 13 3M13 3L9.5 2.2M13 3l-1 3.4',
  };
  return (
    <section>
      <label>Head</label>
      <div className="segmented full" role="group" aria-label="Arrow head">
        {ARROW_HEADS.map((h) => (
          <button
            key={h.id}
            aria-pressed={current === h.id}
            aria-label={h.label}
            title={h.label}
            onClick={() => {
              ed().setArrowHead(h.id);
              if (selectedId) ed().update(selectedId, (a) => (a.type === 'arrow' ? { ...a, data: { ...a.data, head: h.id } } : a));
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <path d={icons[h.id]} fill={h.id === 'filled' ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        ))}
      </div>
    </section>
  );
}

/** Tag the open capture without leaving the editor. */
function CaptureTags({ path, initial }: { path: string; initial: string[] }) {
  const [tags, setTags] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const idRef = useRef<number | null>(null);
  useEffect(() => {
    const refresh = () =>
      void api.libraryItemByPath(path).then((it) => {
        idRef.current = it?.id ?? null;
        if (it) setTags(it.tags);
      });
    refresh();
    return api.onLibraryChanged(refresh);
  }, [path]);
  const run = async (fn: (id: number) => Promise<void>) => {
    if (idRef.current === null) {
      const it = await api.libraryItemByPath(path);
      idRef.current = it?.id ?? null;
    }
    if (idRef.current === null) return setErr('Not in the library yet');
    try {
      await fn(idRef.current);
      setErr(null);
    } catch (e) {
      setErr(errText(e));
    }
  };
  const add = () => {
    const t = draft.trim();
    setDraft('');
    setAdding(false);
    if (!t) return;
    setTags((x) => (x.some((y) => y.toLowerCase() === t.toLowerCase()) ? x : [...x, t]));
    void run((id) => api.libraryAddTag([id], t));
  };
  return (
    <section className="capture-tags">
      <h3>Capture</h3>
      <div className="pills">
        {tags.length === 0 && !adding && <span className="muted">Untagged</span>}
        {tags.map((t) => (
          <TagPill
            key={t}
            name={t}
            onRemove={() => {
              setTags((x) => x.filter((y) => y !== t));
              void run((id) => api.libraryRemoveTag([id], t));
            }}
          />
        ))}
        {adding ? (
          <input
            className="tag-input"
            autoFocus
            value={draft}
            placeholder="Tag name"
            aria-label="New tag"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={add}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' || e.key === ',') {
                e.preventDefault();
                add();
              } else if (e.key === 'Escape') {
                setDraft('');
                setAdding(false);
              }
            }}
          />
        ) : (
          <button className="badge add" onClick={() => setAdding(true)}>
            + Tag
          </button>
        )}
      </div>
      {err && <p className="muted">{err}</p>}
    </section>
  );
}

function Swatches({ value, onChange, allowNone }: { value: string | null; onChange: (c: string | null) => void; allowNone?: boolean }) {
  const palette = useEditor((st) => st.palette);
  const picker = useRef<HTMLInputElement>(null);
  const ed = useEditor.getState;
  return (
    <div className="swatches">
      {allowNone && (
        <button className={`swatch none ${value ? '' : 'active'}`} title="None" aria-label="No fill" aria-pressed={!value} onClick={() => onChange(null)}>
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden>
            <path d="M6 22L22 6" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
      )}
      {palette.map((c) => (
        <button
          key={c}
          className={`swatch ${value?.toLowerCase() === c.toLowerCase() ? 'active' : ''}`}
          style={{ background: c }}
          title={`${c} · right-click to remove`}
          aria-label={`Color ${c}`}
          aria-pressed={value?.toLowerCase() === c.toLowerCase()}
          onClick={() => onChange(c)}
          onContextMenu={(e) => {
            e.preventDefault();
            if (palette.length > 1) ed().setPalette(palette.filter((x) => x !== c));
          }}
        />
      ))}
      <button className="swatch add" aria-label="Add a custom color" title="Add a custom color" onClick={() => picker.current?.click()}>
        +
      </button>
      <input
        ref={picker}
        type="color"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden
        defaultValue={value ?? '#ff5fa2'}
        onChange={(e) => {
          const c = e.target.value.toLowerCase();
          if (!palette.some((x) => x.toLowerCase() === c)) ed().setPalette([...palette, c].slice(-10));
          onChange(c);
        }}
      />
    </div>
  );
}

function BlurControls({ mode, amount, onChange }: { mode: 'blur' | 'pixelate'; amount: number; onChange: (p: { mode?: 'blur' | 'pixelate'; amount?: number }) => void }) {
  return (
    <>
      <section>
        <label>Mode</label>
        <div className="segmented full" role="group" aria-label="Blur mode">
          <button aria-pressed={mode === 'pixelate'} onClick={() => onChange({ mode: 'pixelate' })}>
            Pixelate
          </button>
          <button aria-pressed={mode === 'blur'} onClick={() => onChange({ mode: 'blur' })}>
            Blur
          </button>
        </div>
      </section>
      <section>
        <label>
          Strength <span className="value mono">{amount}</span>
        </label>
        <Range min={4} max={40} value={amount} onChange={(v) => onChange({ amount: v })} label="Strength" />
      </section>
    </>
  );
}

function Shortcuts() {
  const rows: Array<[string, string[]]> = [
    ['Copy image', ['Ctrl', 'C']],
    ['Copy and close', ['Ctrl', 'Enter']],
    ['Save', ['Ctrl', 'S']],
    ['Export', ['Ctrl', 'Shift', 'E']],
    ['Fit', ['Ctrl', '0']],
    ['Apply preset', ['1', '9']],
  ];
  return (
    <div className="shortcuts">
      {rows.map(([l, k]) => (
        <div key={l}>
          <span>{l}</span>
          <Keycaps keys={k} />
        </div>
      ))}
    </div>
  );
}

export function StampIcon({ name, size = 28 }: { name: BuiltinStamp; size?: number }) {
  const art = STAMP_ART[name];
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden>
      <circle cx="12" cy="12" r="11" fill={art.color} />
      <path d={art.path} transform="translate(2.16 2.16) scale(0.82)" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" fill={art.filled ? '#fff' : 'none'} />
    </svg>
  );
}

function StampPicker({ selectedStampId }: { selectedStampId: string | null }) {
  const stamp = useEditor((s) => s.stamp);
  const custom = useEditor((s) => s.customStamps);
  const size = useEditor((s) => s.styles.stamp.fontSize ?? 48);
  const ed = useEditor.getState;
  const urls = useMemo(() => Object.fromEntries(custom.map((c) => [c.id, URL.createObjectURL(new Blob([c.png as BlobPart], { type: 'image/png' }))])), [custom]);
  useEffect(() => () => Object.values(urls).forEach(URL.revokeObjectURL), [urls]);

  const pickBuiltin = (name: BuiltinStamp) => {
    ed().setStamp({ kind: 'builtin', name });
    if (selectedStampId) ed().update(selectedStampId, (a) => (a.type === 'stamp' ? { ...a, data: { ...a.data, stamp: name } } : a));
  };

  return (
    <>
      <section>
        <label>Stamp</label>
        <div className="stamp-grid">
          {BUILTIN_STAMPS.map((n) => (
            <button key={n} className={`stamp-btn ${stamp.kind === 'builtin' && stamp.name === n ? 'active' : ''}`} title={STAMP_ART[n].label} aria-label={STAMP_ART[n].label} onClick={() => pickBuiltin(n)}>
              <StampIcon name={n} />
            </button>
          ))}
          {custom.map((c) => (
            <span key={c.id} className="stamp-custom">
              <button className={`stamp-btn ${stamp.kind === 'custom' && stamp.id === c.id ? 'active' : ''}`} title={c.name} aria-label={c.name} onClick={() => ed().setStamp({ kind: 'custom', id: c.id })}>
                <img src={urls[c.id]} alt="" />
              </button>
              <button
                className="stamp-del"
                title={`Delete ${c.name}`}
                aria-label={`Delete stamp ${c.name}`}
                onClick={async () => {
                  await api.deleteStamp(c.id);
                  ed().setCustomStamps(ed().customStamps.filter((x) => x.id !== c.id));
                  if (stamp.kind === 'custom' && stamp.id === c.id) ed().setStamp({ kind: 'builtin', name: 'check' });
                }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <button
          className="small-btn"
          onClick={async () => {
            const s = await api.importStamp();
            if (!s) return;
            ed().setCustomStamps([...ed().customStamps, s]);
            ed().setStamp({ kind: 'custom', id: s.id });
          }}
        >
          Add image as stamp…
        </button>
      </section>
      <section>
        <label>
          Size <span className="value mono">{size} px</span>
        </label>
        <Range
          label="Stamp size"
          min={16}
          max={160}
          value={size}
          onChange={(v) => {
            ed().setToolStyle('stamp', { fontSize: v });
            if (selectedStampId) ed().update(selectedStampId, (a) => (a.type === 'stamp' ? { ...a, data: { ...a.data, size: v } } : a));
          }}
        />
        <p className="muted">Click the image to place a stamp. Paste with Ctrl V to drop in any image.</p>
      </section>
    </>
  );
}

function StylePresets({ type, style, onApply }: { type: AnnotationType; style: Style; onApply: (p: { style: Style; blur?: { mode: 'blur' | 'pixelate'; amount: number } }) => void }) {
  const all = useStylePresets();
  const blur = useEditor((s) => s.blur);
  const ask = useAsk();
  const mine = all.filter((p) => p.type === type);
  return (
    <section>
      <label>Presets</label>
      <div className="preset-rows">
        {mine.map((p, i) => (
          <div key={p.id} className="preset-row">
            <button className="preset-apply" onClick={() => onApply(p)} title={`Apply ${p.name}`}>
              <svg width="28" height="12" viewBox="0 0 28 12" aria-hidden className="stroke-sample">
                <path
                  d="M2 6h24"
                  stroke={type === 'blur' || type === 'stamp' ? 'currentColor' : p.style.fill && type === 'step' ? p.style.fill : p.style.stroke}
                  strokeWidth={Math.max(1.5, Math.min(8, (p.style.strokeWidth || 3) / 1.5))}
                  strokeLinecap="round"
                  opacity={p.style.opacity ?? 1}
                />
              </svg>
              <span className="name">{p.name}</span>
              {i < 9 && <kbd>{i + 1}</kbd>}
            </button>
            <button className="icon ghost preset-del" aria-label={`Delete preset ${p.name}`} title="Delete preset" onClick={() => deleteStylePreset(p.id)}>
              ×
            </button>
          </div>
        ))}
        <button
          className="ghost add-row"
          onClick={async () => {
            const name = await ask('Save style preset', { label: 'Preset name', initial: '' });
            if (name) saveStylePreset({ name, type, style: { ...style }, ...(type === 'blur' ? { blur: { ...blur } } : {}) });
          }}
        >
          + Save current as preset
        </button>
      </div>
    </section>
  );
}
