import { useEffect, useState } from 'react';
import { CAPTURE_MODE_LABELS } from '../../shared/ipc';
import {
  DEFAULT_PATTERN,
  MAX_BORDER,
  MAX_DELAY_SEC,
  MAX_SIDE,
  PATTERN_TOKENS,
  PIPELINE_MODES,
  describePipeline,
  newPipeline,
  opensEditor,
  type OutputStep,
  type Pipeline,
  type ProcessStep,
} from '../../shared/pipeline';
import { api } from '../shared/api';
import { Badge, Icon, Switch, errText, shortPath } from '../shared/ui';
import { acceleratorLabel } from '../../shared/accelerator';
import { assignHotkey } from '../../shared/hotkeys';
import type { Ctx } from './ctx';
import { HotkeyRecorder, RecordingHint } from './HotkeyRecorder';

type SaveStep = Extract<OutputStep, { type: 'save' }>;
type Simple = Exclude<OutputStep['type'], 'save'>;

const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') e.currentTarget.blur();
};

/** Capture pipelines: how to capture, what to do to the image, where it goes. */
export function PipelinesEditor({ ctx }: { ctx: Ctx }) {
  const list = ctx.settings.pipelines;
  const update = (id: string, p: Partial<Pipeline>) => ctx.patch((s) => ({ pipelines: s.pipelines.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const remove = (id: string) => ctx.patch((s) => ({ pipelines: s.pipelines.filter((x) => x.id !== id) }));
  const add = () => ctx.patch((s) => ({ pipelines: [...s.pipelines, newPipeline(crypto.randomUUID(), `Pipeline ${s.pipelines.length + 1}`)] }));

  return (
    <div className="presets" id="s-pipelines">
      {list.length === 0 && (
        <p className="presets-empty muted">
          No pipelines yet. A pipeline is a named capture: what to grab, what to do to the image, and where it goes. Every capture is still kept in the library.
        </p>
      )}
      {list.map((p) => (
        <PipelineCard key={p.id} p={p} ctx={ctx} update={(patch) => void update(p.id, patch)} remove={() => void remove(p.id)} />
      ))}
      <div className="presets-foot">
        <button type="button" onClick={() => void add()}>
          <Icon name="plus" size={14} />
          Add pipeline
        </button>
        <span className="muted">
          Run one from the tray, the capture overlay, or with <code className="mono">magpie --pipeline=&lt;name&gt;</code>
        </span>
      </div>
    </div>
  );
}

/** A whole number that commits on blur or Enter. */
function Num({ value, min, max, label, onCommit, width = 60 }: { value: number; min: number; max: number; label: string; onCommit: (n: number) => void; width?: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Math.max(min, Math.min(max, Math.round(Number(text)) || 0));
    setText(String(n));
    if (n !== value) onCommit(n);
  };
  return <input type="number" className="mono" style={{ width }} min={min} max={max} value={text} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={blurOnEnter} />;
}

/** Text that commits on blur or Enter; an empty value falls back. */
function Text({ value, label, placeholder, className, fallback, onCommit }: { value: string; label: string; placeholder?: string; className?: string; fallback?: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const commit = () => {
    const v = text.trim() || fallback || '';
    setText(v);
    if (v !== value) onCommit(v);
  };
  return <input className={className} value={text} placeholder={placeholder} aria-label={label} onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={blurOnEnter} />;
}

function PipelineCard({ p, ctx, update, remove }: { p: Pipeline; ctx: Ctx; update: (patch: Partial<Pipeline>) => void; remove: () => void }) {
  const tagKey = p.tags.join('\n');
  const commitTags = (v: string) => update({ tags: [...new Set(v.split(',').map((t) => t.trim()).filter(Boolean))] });

  const setProcess = (i: number, s: ProcessStep | null) => update({ process: s ? p.process.map((x, j) => (j === i ? s : x)) : p.process.filter((_, j) => j !== i) });
  const addProcess = (s: ProcessStep) => update({ process: [...p.process, s] });
  const setOutput = (i: number, s: OutputStep | null) => update({ outputs: s ? p.outputs.map((x, j) => (j === i ? s : x)) : p.outputs.filter((_, j) => j !== i) });
  const has = (t: Simple) => p.outputs.some((o) => o.type === t);
  // Simple outputs are on or off; the editor always goes last.
  const toggle = (t: Simple, on: boolean) => {
    const rest = p.outputs.filter((o) => o.type !== t);
    const next = on ? [...rest, { type: t } as OutputStep] : rest;
    update({ outputs: [...next.filter((o) => o.type !== 'openEditor'), ...next.filter((o) => o.type === 'openEditor')] });
  };
  const addSave = () => {
    const save: SaveStep = { type: 'save', folder: '', format: 'png', quality: 90, pattern: DEFAULT_PATTERN };
    update({ outputs: [...p.outputs.filter((o) => o.type !== 'openEditor'), save, ...p.outputs.filter((o) => o.type === 'openEditor')] });
  };

  const recKey = `pipeline:${p.id}`;
  const commitHotkey = (acc: string) => {
    const { patch, movedFrom } = assignHotkey(ctx.settings, recKey, acc);
    void ctx.patch(patch).then(() => {
      if (movedFrom) ctx.toast('teal', `${acceleratorLabel(acc)} moved from ${movedFrom} to ${p.name}`);
    });
  };
  const recording = ctx.recording === recKey;
  const status = ctx.hotkeys.find((h) => h.mode === recKey);
  const conflict = !!p.hotkey && !!status && !status.ok;
  const saves = p.outputs.some((o) => o.type === 'save');

  return (
    <div className="preset pipeline" id={`s-pipeline-${p.id}`}>
      <div className="preset-line">
        <Text className="preset-name" value={p.name} label="Pipeline name" fallback={p.name} onCommit={(name) => update({ name })} />
        <select aria-label={`${p.name} capture mode`} value={p.mode} onChange={(e) => update({ mode: e.target.value as Pipeline['mode'] })}>
          {PIPELINE_MODES.map((m) => (
            <option key={m} value={m}>
              {CAPTURE_MODE_LABELS[m]}
            </option>
          ))}
        </select>
        <label className="preset-delay">
          <span className="muted">Delay</span>
          <Num value={p.delaySec} min={0} max={MAX_DELAY_SEC} width={52} label={`${p.name} delay in seconds`} onCommit={(delaySec) => update({ delaySec })} />
          <span className="muted">s</span>
        </label>
        <span className="spacer" />
        <button type="button" onClick={() => api.runPipeline(p.id)}>
          Run
        </button>
        <button type="button" className="icon ghost" aria-label={`Delete pipeline ${p.name}`} title="Delete pipeline" onClick={remove}>
          <Icon name="trash" />
        </button>
      </div>

      <div className="preset-line preset-sub">
        <Text key={tagKey} className="preset-tags" value={p.tags.join(', ')} placeholder="Tags, comma separated" label={`${p.name} tags`} onCommit={commitTags} />
        {p.mode !== 'full' && (
          <label className="preset-switch" title="Repeat takes the same area of the screen again, without asking">
            <Switch checked={p.reuseRegion} label="Repeat takes the same region" onChange={(v) => update({ reuseRegion: v })} />
            Same region on Repeat
          </label>
        )}
        <span className="spacer" />
        {recording && <RecordingHint />}
        {conflict && !recording && (
          <Badge glyph="warn" title={status?.reason}>
            Not bound
          </Badge>
        )}
        <HotkeyRecorder value={p.hotkey} label={p.name} recording={recording} onRecordingChange={(r) => ctx.setRecording(r ? recKey : null)} onCommit={commitHotkey} />
      </div>

      <div className="steps">
        <div className="steps-head">
          <span className="steps-title">Process</span>
          <span className="muted">Applied to the saved and copied image. The library keeps the original.</span>
        </div>
        {p.process.map((s, i) => (
          <div className="step" key={i}>
            {s.type === 'resize' ? (
              <>
                <span className="step-name">Resize to fit</span>
                <Num value={s.maxWidth} min={0} max={MAX_SIDE} width={72} label="Maximum width in pixels" onCommit={(maxWidth) => setProcess(i, { ...s, maxWidth })} />
                <span className="muted">×</span>
                <Num value={s.maxHeight} min={0} max={MAX_SIDE} width={72} label="Maximum height in pixels" onCommit={(maxHeight) => setProcess(i, { ...s, maxHeight })} />
                <span className="muted">px · 0 = no limit</span>
              </>
            ) : (
              <>
                <span className="step-name">Border</span>
                <Num value={s.width} min={0} max={MAX_BORDER} width={56} label="Border width in pixels" onCommit={(width) => setProcess(i, { ...s, width })} />
                <span className="muted">px</span>
                <input type="color" className="step-color" value={s.color} aria-label="Border colour" onChange={(e) => setProcess(i, { ...s, color: e.target.value })} />
              </>
            )}
            <span className="spacer" />
            <button type="button" className="icon ghost" aria-label="Remove step" title="Remove step" onClick={() => setProcess(i, null)}>
              <Icon name="trash" size={14} />
            </button>
          </div>
        ))}
        <div className="step-add">
          <button type="button" className="ghost" onClick={() => addProcess({ type: 'resize', maxWidth: 1600, maxHeight: 0 })}>
            <Icon name="plus" size={14} />
            Resize
          </button>
          <button type="button" className="ghost" onClick={() => addProcess({ type: 'border', width: 1, color: '#000000' })}>
            <Icon name="plus" size={14} />
            Border
          </button>
        </div>
      </div>

      <div className="steps">
        <div className="steps-head">
          <span className="steps-title">Then</span>
          <span className="muted">{describePipeline(p)}</span>
        </div>
        {p.outputs.map((o, i) => (o.type === 'save' ? <SaveRow key={i} o={o} ctx={ctx} set={(s) => setOutput(i, s)} /> : null))}
        <div className="step step-toggles">
          <button type="button" className="ghost" onClick={addSave}>
            <Icon name="plus" size={14} />
            Save to folder
          </button>
          <span className="spacer" />
          <label className="preset-switch">
            <Switch checked={has('copyImage')} label="Copy the image to the clipboard" onChange={(v) => toggle('copyImage', v)} />
            Copy image
          </label>
          <label className="preset-switch" title="The saved file's path, or the library file's when nothing is saved">
            <Switch checked={has('copyPath')} label="Copy the file path to the clipboard" onChange={(v) => toggle('copyPath', v)} />
            Copy path
          </label>
          <label className="preset-switch">
            <Switch checked={has('openEditor')} label="Open in the editor" onChange={(v) => toggle('openEditor', v)} />
            Open editor
          </label>
        </div>
        {saves && opensEditor(p) && <p className="step-note muted">Files are saved as captured. Annotations you add in the editor afterwards are not in them.</p>}
      </div>
    </div>
  );
}

function SaveRow({ o, ctx, set }: { o: SaveStep; ctx: Ctx; set: (s: SaveStep | null) => void }) {
  const choose = async () => {
    try {
      const dir = await api.chooseFolder('Save captures to');
      if (dir) set({ ...o, folder: dir });
    } catch (e) {
      ctx.toast('tag', errText(e));
    }
  };
  const where = o.folder ? shortPath(o.folder, ctx.info?.home ?? '') : 'Library folder / Exports';
  return (
    <div className="step step-save">
      <span className="step-name">Save</span>
      <select aria-label="File type" value={o.format} onChange={(e) => set({ ...o, format: e.target.value === 'jpg' ? 'jpg' : 'png' })}>
        <option value="png">PNG</option>
        <option value="jpg">JPEG</option>
      </select>
      {o.format === 'jpg' && (
        <label className="preset-delay" title="JPEG quality, 1 to 100">
          <span className="muted">Quality</span>
          <Num value={o.quality} min={1} max={100} width={56} label="JPEG quality" onCommit={(quality) => set({ ...o, quality })} />
        </label>
      )}
      <span className="muted">to</span>
      <span className="mono path step-folder" title={o.folder || undefined}>
        {where}
      </span>
      <button type="button" onClick={() => void choose()}>
        Choose…
      </button>
      <span className="spacer" />
      <button type="button" className="icon ghost" aria-label="Remove save step" title="Remove save step" onClick={() => set(null)}>
        <Icon name="trash" size={14} />
      </button>
      <span className="step-break" />
      <span className="muted step-name">Named</span>
      <Text className="step-pattern mono" value={o.pattern} label="File name pattern" fallback={DEFAULT_PATTERN} onCommit={(pattern) => set({ ...o, pattern })} />
      <span className="muted step-tokens mono" title="Replaced when the file is written">
        {PATTERN_TOKENS.join(' ')}
      </span>
    </div>
  );
}
