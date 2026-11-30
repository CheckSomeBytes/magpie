import { useState, type ReactNode } from 'react';
import { CAPTURE_MODES, CAPTURE_MODE_LABELS, type DoctorItem, type HotkeyStatus, type LinuxRegionMode, type Settings, type SettingsSection } from '../../shared/ipc';
import { acceleratorLabel } from '../../shared/accelerator';
import { assignHotkey } from '../../shared/hotkeys';
import { api } from '../shared/api';
import { Badge, Glyph, Keycaps, LocalBadge, Switch, errText, fmtBytes, fmtCount, shortPath } from '../shared/ui';
import { SECTION_TITLES, type Ctx } from './ctx';
import { HotkeyRecorder, RecordingHint } from './HotkeyRecorder';
import { PipelinesEditor } from './Pipelines';

// ---- layout pieces -----------------------------------------------------------

function Section({ id, children }: { id: SettingsSection; children: ReactNode }) {
  return (
    <section className="ssection" id={`sec-${id}`} aria-labelledby={`sec-${id}-h`}>
      <h2 id={`sec-${id}-h`}>{SECTION_TITLES[id]}</h2>
      {children}
    </section>
  );
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <div className="sgroup-wrap">
      {title && <h3 className="sgroup-title">{title}</h3>}
      <div className="sgroup">{children}</div>
    </div>
  );
}

export function Row({ id, label, hint, children, className }: { id?: string; label: ReactNode; hint?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={['srow', className].filter(Boolean).join(' ')} id={id ? `s-${id}` : undefined}>
      <div className="srow-label">
        <span className="lbl">{label}</span>
        {hint && <span className="hint">{hint}</span>}
      </div>
      {children !== undefined && <div className="srow-ctl">{children}</div>}
    </div>
  );
}

function SwitchRow({ ctx, id, k, label, hint, extra }: { ctx: Ctx; id: string; k: keyof Settings; label: string; hint?: ReactNode; extra?: ReactNode }) {
  return (
    <Row id={id} label={label} hint={hint}>
      {extra}
      <Switch checked={ctx.settings[k] as boolean} label={label} onChange={(v) => void ctx.patch({ [k]: v } as Partial<Settings>)} />
    </Row>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

function doctorSummary(items: DoctorItem[]): string {
  const bad = items.filter((d) => d.level !== 'ok').length;
  return `${bad ? `${bad} ${plural(bad, 'problem')}` : 'No problems'} · ${items.length} ${plural(items.length, 'check')}`;
}

// ---- General ---------------------------------------------------------------------

export function GeneralSection({ ctx }: { ctx: Ctx }) {
  const [doctor, setDoctor] = useState<DoctorItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      setDoctor(await api.runDoctor());
    } catch (e) {
      ctx.toast('tag', errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section id="general">
      <Group>
        <SwitchRow ctx={ctx} id="launch" k="launchAtLogin" label="Start Magpie when I log in" />
      </Group>
      <Group title="Diagnostics">
        <Row id="diagnostics" label="Check capture, hotkeys and tools" hint={doctor && !busy ? doctorSummary(doctor) : undefined}>
          {busy && (
            <Badge tone="mustard" glyph="half">
              Checking
            </Badge>
          )}
          <button type="button" onClick={() => void run()} disabled={busy}>
            {doctor ? 'Run again' : 'Run checks'}
          </button>
        </Row>
        {doctor && (
          <ul className="doctor" aria-label="Check results">
            {doctor.map((d, i) => (
              <li key={i}>
                {d.level === 'ok' ? (
                  <Badge tone="teal" glyph="check" size="sm">
                    OK
                  </Badge>
                ) : (
                  <Badge glyph="warn" size="sm">
                    {d.level === 'error' ? 'Error' : 'Warning'}
                  </Badge>
                )}
                <span className="doctor-msg">{d.message}</span>
              </li>
            ))}
          </ul>
        )}
      </Group>
    </Section>
  );
}

// ---- Capture ---------------------------------------------------------------------

export function CaptureSection({ ctx }: { ctx: Ctx }) {
  const { settings } = ctx;
  const regionModes: Array<[LinuxRegionMode, string]> = [
    ['overlay', 'Overlay'],
    ['editor-crop', 'Crop in editor'],
  ];
  return (
    <Section id="capture">
      {ctx.isLinux && (
        <Group>
          <Row
            id="region-mode"
            label="Region select mode"
            hint={settings.linuxRegionMode === 'overlay' ? 'Select on top of the current screen.' : 'Open the full desktop in the editor, then crop.'}
          >
            <div className="segmented" role="group" aria-label="Region select mode">
              {regionModes.map(([v, l]) => (
                <button key={v} type="button" aria-pressed={settings.linuxRegionMode === v} onClick={() => void ctx.patch({ linuxRegionMode: v })}>
                  {l}
                </button>
              ))}
            </div>
          </Row>
        </Group>
      )}
      <Group title="After capture">
        <SwitchRow ctx={ctx} id="copy" k="copyOnCapture" label="Copy every capture to the clipboard" hint="For plain captures. A pipeline decides for itself." />
        <SwitchRow ctx={ctx} id="png" k="exportPngOnSave" label="Also write a .png next to the project on save" extra={<Keycaps keys={['Ctrl', 'S']} />} />
        <SwitchRow ctx={ctx} id="open-editor" k="openEditorAfterCapture" label="Open the editor after capture" hint={settings.openEditorAfterCapture ? undefined : 'Captures go to the library quietly.'} />
      </Group>
      <Group title="Pipelines">
        <PipelinesEditor ctx={ctx} />
      </Group>
    </Section>
  );
}

// ---- Hotkeys ---------------------------------------------------------------------

interface HotkeyLine {
  key: string;
  label: string;
  /** A few words after the label ("pipeline"). */
  kind?: string;
  accelerator: string;
  commit: (acc: string) => void;
}

export function HotkeysSection({ ctx }: { ctx: Ctx }) {
  const { settings } = ctx;
  const commit = (key: string, label: string) => (acc: string) => {
    const { patch, movedFrom } = assignHotkey(ctx.settings, key, acc);
    void ctx.patch(patch).then(() => {
      if (movedFrom) ctx.toast('teal', `${acceleratorLabel(acc)} moved from ${movedFrom} to ${label}`);
    });
  };
  const line = (key: string, label: string, accelerator: string, kind?: string): HotkeyLine => ({ key, label, accelerator, commit: commit(key, label), ...(kind ? { kind } : {}) });
  const lines: HotkeyLine[] = [
    ...CAPTURE_MODES.map((m) => line(m, CAPTURE_MODE_LABELS[m], settings.hotkeys[m])),
    line('repeat', 'Repeat last capture', settings.repeatHotkey),
    ...settings.pipelines.filter((p) => p.hotkey).map((p) => line(`pipeline:${p.id}`, p.name, p.hotkey, 'pipeline')),
  ];
  return (
    <Section id="hotkeys">
      <Group>
        {lines.map((l) => (
          <HotkeyRow key={l.key} line={l} status={ctx.hotkeys.find((h) => h.mode === l.key)} ctx={ctx} />
        ))}
      </Group>
      {ctx.isLinux && (
        <p className="snote muted">
          GNOME asks once to allow these shortcuts. A GNOME custom shortcut can also run <code className="mono">magpie --capture=region</code>.
        </p>
      )}
    </Section>
  );
}

const FIX_TITLES: Record<NonNullable<HotkeyStatus['fix']>, string> = {
  'snipping-tool': 'Stop Snipping Tool from taking Print Screen',
  'gnome-shortcuts': 'Free the key in GNOME shortcuts',
  rebind: 'Pick another key',
};

function HotkeyRow({ line, status, ctx }: { line: HotkeyLine; status: HotkeyStatus | undefined; ctx: Ctx }) {
  const recKey = `hk:${line.key}`;
  const recording = ctx.recording === recKey;
  const conflict = !!line.accelerator && !!status && !status.ok;
  const [fixing, setFixing] = useState(false);

  const fix = async () => {
    if (status?.fix === 'rebind') {
      ctx.setRecording(recKey);
      return;
    }
    setFixing(true);
    try {
      await api.fixHotkey(line.key);
    } catch (e) {
      ctx.toast('tag', errText(e));
    } finally {
      setFixing(false);
      ctx.refreshHotkeys();
    }
  };

  return (
    <div className="srow hk-row" id={`hk-${line.key}`}>
      <div className="srow-label">
        <span className="lbl">
          {line.label}
          {line.kind && <span className="muted hk-kind"> · {line.kind}</span>}
        </span>
      </div>
      <div className="srow-ctl">
        {recording && <RecordingHint />}
        {conflict && !recording && (
          <>
            <Badge glyph="warn">Not bound</Badge>
            {status.reason && (
              <span className="hk-reason" title={status.reason}>
                {status.reason}
              </span>
            )}
            <button type="button" className="primary hk-fix" disabled={fixing} title={status.fix ? FIX_TITLES[status.fix] : undefined} aria-label={`Fix ${line.label} hotkey`} onClick={() => void fix()}>
              Fix
            </button>
          </>
        )}
        <HotkeyRecorder
          value={line.accelerator}
          label={line.label}
          recording={recording}
          onRecordingChange={(r) => ctx.setRecording(r ? recKey : null)}
          onCommit={line.commit}
        />
      </div>
    </div>
  );
}

// ---- Storage ---------------------------------------------------------------------

export function StorageSection({ ctx }: { ctx: Ctx }) {
  const { overview, settings } = ctx;
  const change = async () => {
    try {
      const dir = await api.chooseFolder();
      if (dir) {
        await ctx.patch({ autosaveDir: dir });
        ctx.refreshOverview();
      }
    } catch (e) {
      ctx.toast('tag', errText(e));
    }
  };
  const useDefault = async () => {
    await ctx.patch({ autosaveDir: null });
    ctx.refreshOverview();
  };
  const folder = overview ? shortPath(overview.root, overview.home) : settings.autosaveDir ?? '';
  return (
    <Section id="storage">
      <Group>
        <Row id="folder" className="srow-folder" label="Library folder" hint={<span className="mono path" title={overview?.root ?? settings.autosaveDir ?? ''}>{folder || '…'}</span>}>
          <button type="button" onClick={() => void change()}>
            Change…
          </button>
          <button type="button" onClick={() => api.openCapturesFolder()}>
            Open
          </button>
          {settings.autosaveDir && (
            <button type="button" className="ghost" onClick={() => void useDefault()}>
              Use default
            </button>
          )}
        </Row>
        <Row id="layout" label="Folder layout">
          <span className="mono fact">YYYY/MM/&lt;title&gt;.magpie</span>
        </Row>
        <Row id="space" label="Space used">
          <span className="mono fact">{overview ? `${fmtBytes(overview.bytes)} · ${fmtCount(overview.all)} ${plural(overview.all, 'capture')}` : '…'}</span>
        </Row>
        <Row id="watching" label="Watching for changes">
          {!overview ? (
            <span className="muted">…</span>
          ) : overview.scanning ? (
            <Badge tone="mustard" glyph="half">
              Scanning
            </Badge>
          ) : overview.watching ? (
            <Badge tone="teal" glyph="check">
              Watching
            </Badge>
          ) : (
            <Badge glyph="ring">Not watching</Badge>
          )}
        </Row>
      </Group>
    </Section>
  );
}

// ---- Text recognition --------------------------------------------------------------

export function OcrSection({ ctx }: { ctx: Ctx }) {
  const ocr = ctx.overview?.ocr;
  const setPaused = async (paused: boolean) => {
    try {
      await api.ocrSetPaused(paused);
    } catch (e) {
      ctx.toast('tag', errText(e));
    }
    ctx.refreshOverview();
  };
  let progress: ReactNode = <span className="muted">…</span>;
  if (ocr) {
    const n = <span className="mono">{fmtCount(ocr.pending)}</span>;
    if (ocr.paused) {
      progress = (
        <>
          <Badge glyph="ring">Paused · {n} waiting</Badge>
          <button type="button" onClick={() => void setPaused(false)}>
            Resume
          </button>
        </>
      );
    } else if (ocr.pending > 0 && (ocr.running || ocr.enabled)) {
      progress = (
        <>
          <Badge tone="mustard" glyph="half">
            OCR is indexing {n} {plural(ocr.pending, 'capture')}
          </Badge>
          <button type="button" onClick={() => void setPaused(true)}>
            Pause
          </button>
        </>
      );
    } else if (ocr.pending > 0) {
      progress = (
        <Badge glyph="ring">
          {n} {plural(ocr.pending, 'capture')} not indexed
        </Badge>
      );
    } else {
      progress = (
        <Badge tone="teal" glyph="check">
          All captures indexed
        </Badge>
      );
    }
  }
  return (
    <Section id="ocr">
      <Group>
        <SwitchRow ctx={ctx} id="ocr" k="ocrEnabled" label="Read text in new captures" hint="Library search finds the text. Runs offline on this CPU." />
        <Row id="languages" label="Languages">
          <Badge>
            English <span className="mono lang-code">eng</span>
          </Badge>
        </Row>
        <Row id="ocr-progress" label="Indexing">
          {progress}
        </Row>
      </Group>
    </Section>
  );
}

// ---- Recording ---------------------------------------------------------------------

export function RecordingSection({ ctx }: { ctx: Ctx }) {
  return (
    <Section id="recording">
      <Group>
        <SwitchRow ctx={ctx} id="mic" k="recordMic" label="Record my microphone" />
        {ctx.isWindows && <SwitchRow ctx={ctx} id="system-audio" k="recordSystemAudio" label="Record system audio" />}
      </Group>
    </Section>
  );
}

// ---- Privacy -----------------------------------------------------------------------

const PROMISES: Array<[string, string]> = [
  ['No account', 'There is nothing to sign in to.'],
  ['No telemetry', 'No usage data or crash reports are sent.'],
  ['OCR runs on this CPU', 'Captures are never uploaded to read their text.'],
  ['No network connections', 'Magpie does not talk to the internet.'],
];

export function PrivacySection({ ctx }: { ctx: Ctx }) {
  const [deleting, setDeleting] = useState(false);
  const del = async () => {
    setDeleting(true);
    try {
      if (await api.libraryDeleteAll()) ctx.toast('teal', 'Library moved to the trash');
    } catch (e) {
      ctx.toast('tag', errText(e));
    } finally {
      setDeleting(false);
      ctx.refreshOverview();
    }
  };
  return (
    <Section id="privacy">
      <Group>
        <div className="srow privacy-head" id="s-local">
          <LocalBadge size="lg" />
          <span className="lbl">Nothing leaves this machine.</span>
        </div>
        <ul className="promises">
          {PROMISES.map(([title, detail]) => (
            <li key={title}>
              <span className="check-dot">
                <Glyph name="check" />
              </span>
              <span className="lbl">{title}</span>
              <span className="muted">{detail}</span>
            </li>
          ))}
        </ul>
        <Row id="network" label="Network">
          <span className="mono fact">network: {ctx.info ? fmtCount(ctx.info.networkRequests) : '…'} connections since launch</span>
        </Row>
      </Group>
      <Group title="Library">
        <Row id="delete" label="Delete library" hint="Moves the captures folder to the system trash. You can restore it from there.">
          <button type="button" className="danger" disabled={deleting} onClick={() => void del()}>
            Delete library…
          </button>
        </Row>
      </Group>
    </Section>
  );
}
