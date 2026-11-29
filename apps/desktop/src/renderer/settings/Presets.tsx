import { useEffect, useState } from 'react';
import { CAPTURE_MODE_LABELS, type CapturePreset } from '../../shared/ipc';
import { api } from '../shared/api';
import { Badge, Icon, Switch } from '../shared/ui';
import type { Ctx } from './ctx';
import { HotkeyRecorder, RecordingHint } from './HotkeyRecorder';

const PRESET_MODES = ['region', 'window', 'full'] as const;

/** Capture presets: one compact two-line row each. */
export function PresetsEditor({ ctx }: { ctx: Ctx }) {
  const presets = ctx.settings.capturePresets;
  const update = (id: string, p: Partial<CapturePreset>) =>
    ctx.patch((s) => ({ capturePresets: s.capturePresets.map((x) => (x.id === id ? { ...x, ...p } : x)) }));
  const remove = (id: string) => ctx.patch((s) => ({ capturePresets: s.capturePresets.filter((x) => x.id !== id) }));
  const add = () =>
    ctx.patch((s) => ({
      capturePresets: [
        ...s.capturePresets,
        {
          id: crypto.randomUUID(),
          name: `Preset ${s.capturePresets.length + 1}`,
          mode: 'region',
          delaySec: 0,
          copyToClipboard: true,
          openEditor: true,
          tags: [],
          hotkey: '',
        },
      ],
    }));

  return (
    <div className="presets" id="s-presets">
      {presets.length === 0 && <p className="presets-empty muted">No presets yet. A preset is a named capture with its own delay, tags and hotkey.</p>}
      {presets.map((p) => (
        <PresetRow key={p.id} p={p} ctx={ctx} update={(patch) => void update(p.id, patch)} remove={() => void remove(p.id)} />
      ))}
      <div className="presets-foot">
        <button type="button" onClick={() => void add()}>
          <Icon name="plus" size={14} />
          Add preset
        </button>
        <span className="muted">
          Run one from the tray or with <code className="mono">magpie --preset=&lt;name&gt;</code>
        </span>
      </div>
    </div>
  );
}

function PresetRow({ p, ctx, update, remove }: { p: CapturePreset; ctx: Ctx; update: (patch: Partial<CapturePreset>) => void; remove: () => void }) {
  const [name, setName] = useState(p.name);
  const [tags, setTags] = useState(p.tags.join(', '));
  const [delay, setDelay] = useState(String(p.delaySec));
  const tagKey = p.tags.join('\n');
  useEffect(() => setName(p.name), [p.name]);
  useEffect(() => setTags(tagKey.split('\n').filter(Boolean).join(', ')), [tagKey]);
  useEffect(() => setDelay(String(p.delaySec)), [p.delaySec]);

  const commitName = () => {
    const n = name.trim();
    if (!n) setName(p.name);
    else if (n !== p.name) update({ name: n });
  };
  const commitTags = () => {
    const next = [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))];
    if (next.join('\n') !== tagKey) update({ tags: next });
    else setTags(p.tags.join(', '));
  };
  const commitDelay = () => {
    const n = Math.max(0, Math.min(30, Math.round(Number(delay)) || 0));
    setDelay(String(n));
    if (n !== p.delaySec) update({ delaySec: n });
  };
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') e.currentTarget.blur();
  };

  const recKey = `preset:${p.id}`;
  const recording = ctx.recording === recKey;
  const status = ctx.hotkeys.find((h) => h.mode === `preset:${p.id}`);
  const conflict = !!p.hotkey && !!status && !status.ok;

  return (
    <div className="preset" id={`s-preset-${p.id}`}>
      <div className="preset-line">
        <input className="preset-name" value={name} aria-label="Preset name" onChange={(e) => setName(e.target.value)} onBlur={commitName} onKeyDown={blurOnEnter} />
        <select aria-label={`${p.name} capture mode`} value={p.mode} onChange={(e) => update({ mode: e.target.value as CapturePreset['mode'] })}>
          {PRESET_MODES.map((m) => (
            <option key={m} value={m}>
              {CAPTURE_MODE_LABELS[m]}
            </option>
          ))}
        </select>
        <label className="preset-delay">
          <span className="muted">Delay</span>
          <input
            type="number"
            className="mono"
            min={0}
            max={30}
            value={delay}
            aria-label={`${p.name} delay in seconds`}
            onChange={(e) => setDelay(e.target.value)}
            onBlur={commitDelay}
            onKeyDown={blurOnEnter}
          />
          <span className="muted">s</span>
        </label>
        <span className="spacer" />
        <button type="button" onClick={() => api.runPreset(p.id)}>
          Run
        </button>
        <button type="button" className="icon ghost" aria-label={`Delete preset ${p.name}`} title="Delete preset" onClick={remove}>
          <Icon name="trash" />
        </button>
      </div>
      <div className="preset-line preset-sub">
        <input className="preset-tags" value={tags} placeholder="Tags, comma separated" aria-label={`${p.name} tags`} onChange={(e) => setTags(e.target.value)} onBlur={commitTags} onKeyDown={blurOnEnter} />
        <label className="preset-switch">
          <Switch checked={p.copyToClipboard} label="Copy to clipboard" onChange={(v) => update({ copyToClipboard: v })} />
          Copy
        </label>
        <label className="preset-switch">
          <Switch checked={p.openEditor} label="Open in the editor" onChange={(v) => update({ openEditor: v })} />
          Open editor
        </label>
        <span className="spacer" />
        {recording && <RecordingHint />}
        {conflict && !recording && (
          <Badge glyph="warn" title={status?.reason}>
            Not bound
          </Badge>
        )}
        <HotkeyRecorder
          value={p.hotkey}
          label={p.name}
          recording={recording}
          onRecordingChange={(r) => ctx.setRecording(r ? recKey : null)}
          onCommit={(hotkey) => update({ hotkey })}
        />
      </div>
    </div>
  );
}
