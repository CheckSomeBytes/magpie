/**
 * The tray window: one keyboard-first command list. Typing filters the
 * commands and searches the library (titles, tags and OCR text).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CAPTURE_MODES, type CaptureMode, type HotkeyStatus, type LibraryItem, type Settings } from '../../shared/ipc';
import { api } from '../shared/api';
import { Badge, Icon, Keycaps, LocalBadge, TitleBar, fmtDuration, fmtTime, type IconName } from '../shared/ui';

const MODE_ROWS: Record<CaptureMode, { label: string; icon: IconName }> = {
  window: { label: 'Capture window', icon: 'window' },
  region: { label: 'Capture region', icon: 'region' },
  full: { label: 'Capture full screen', icon: 'full' },
  scroll: { label: 'Scrolling capture', icon: 'scroll' },
  video: { label: 'Record video', icon: 'record' },
};
const MODE_ORDER: CaptureMode[] = ['window', 'region', 'full', 'scroll', 'video'];

interface Row {
  id: string;
  group: 'capture' | 'recent' | 'app';
  label: string;
  icon?: IconName;
  right?: ReactNode;
  item?: LibraryItem;
  run: () => void;
}

export function TrayWindow() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [hotkeys, setHotkeys] = useState<HotkeyStatus[]>([]);
  const [text, setText] = useState('');
  const [recent, setRecent] = useState<LibraryItem[]>([]);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const refresh = () => {
    void api.getSettings().then(setSettings);
    void api.getHotkeyStatus().then(setHotkeys);
  };
  useEffect(() => {
    refresh();
    return api.onTrayShown(() => {
      refresh();
      setText('');
      setActive(0);
      input.current?.focus();
    });
  }, []);

  useEffect(() => {
    let alive = true;
    const q = text.trim();
    const t = setTimeout(
      () =>
        void api.libraryQuery({ text: q, limit: q ? 6 : 3, sort: 'newest' }).then((r) => {
          if (alive) setRecent(r.items);
        }),
      q ? 120 : 0,
    );
    const off = api.onLibraryChanged(() => void api.libraryQuery({ text: q, limit: q ? 6 : 3, sort: 'newest' }).then((r) => alive && setRecent(r.items)));
    return () => {
      alive = false;
      clearTimeout(t);
      off();
    };
  }, [text]);

  const rows = useMemo<Row[]>(() => {
    const q = text.trim().toLowerCase();
    const match = (label: string) => !q || label.toLowerCase().includes(q);
    const out: Row[] = [];
    for (const m of MODE_ORDER) {
      if (!CAPTURE_MODES.includes(m) || !match(MODE_ROWS[m].label)) continue;
      const acc = settings?.hotkeys[m] ?? '';
      const st = hotkeys.find((h) => h.mode === m);
      const unbound = !!acc && st && !st.ok;
      out.push({
        id: `cap:${m}`,
        group: 'capture',
        label: MODE_ROWS[m].label,
        icon: MODE_ROWS[m].icon,
        right: unbound ? <UnboundRight reason={st?.reason} /> : <Keycaps accelerator={acc} />,
        // A hotkey that failed to bind opens Settings at that hotkey, with the reason and a Fix action.
        run: () => (unbound ? api.openSettings('hotkeys', m) : api.capture(m)),
      });
    }
    if (match('Repeat last capture')) {
      const last = settings?.pipelines.find((p) => p.id === settings.lastPipelineId);
      out.push({
        id: 'cap:repeat',
        group: 'capture',
        label: last ? `Repeat last capture · ${last.name}` : 'Repeat last capture',
        icon: 'region',
        right: <Keycaps accelerator={settings?.repeatHotkey ?? ''} />,
        run: () => api.repeatCapture(),
      });
    }
    for (const p of settings?.pipelines ?? []) {
      if (!match(p.name)) continue;
      out.push({ id: `pipeline:${p.id}`, group: 'capture', label: p.name, icon: 'region', right: <Keycaps accelerator={p.hotkey} />, run: () => api.runPipeline(p.id) });
    }
    for (const it of recent) {
      out.push({
        id: `item:${it.id}`,
        group: 'recent',
        label: it.title,
        item: it,
        run: () => api.libraryOpen([it.id]),
      });
    }
    const app: Row[] = [
      { id: 'app:library', group: 'app', label: 'Open library', icon: 'library', right: <Keycaps keys={['Ctrl', 'K']} />, run: () => api.showMain('library') },
      { id: 'app:settings', group: 'app', label: 'Settings', icon: 'settings', right: <Keycaps keys={['Ctrl', ',']} />, run: () => api.openSettings() },
      { id: 'app:quit', group: 'app', label: 'Quit Magpie', icon: 'quit', right: <Keycaps keys={['Ctrl', 'Q']} />, run: () => api.quit() },
    ];
    out.push(...app.filter((r) => match(r.label)));
    return out;
  }, [settings, hotkeys, recent, text]);

  useEffect(() => setActive((a) => Math.min(a, Math.max(0, rows.length - 1))), [rows.length]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => (rows.length ? (a + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      rows[active]?.run();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const groups: Row['group'][] = ['capture', 'recent', 'app'];
      const cur = rows[active]?.group ?? 'capture';
      for (let i = 1; i <= groups.length; i++) {
        const g = groups[(groups.indexOf(cur) + (e.shiftKey ? -i : i) + groups.length * 2) % groups.length]!;
        const idx = rows.findIndex((r) => r.group === g);
        if (idx >= 0) {
          setActive(idx);
          break;
        }
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (text) setText('');
      else api.hideTray();
    } else if (mod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      api.showMain('library');
    } else if (mod && e.key === ',') {
      e.preventDefault();
      api.openSettings();
    } else if (mod && e.key.toLowerCase() === 'q') {
      e.preventDefault();
      api.quit();
    }
  };

  const section = (g: Row['group'], title: string) => {
    const mine = rows.map((r, i) => ({ r, i })).filter((x) => x.r.group === g);
    if (!mine.length) return null;
    return (
      <div className="cmd-group" role="group" aria-label={title}>
        <h4>{title}</h4>
        {mine.map(({ r, i }) => (
          <div
            key={r.id}
            id={r.id}
            role="option"
            aria-selected={i === active}
            className={`cmd-row ${r.item ? 'recent' : ''} ${i === active ? 'active' : ''}`}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={() => r.run()}
          >
            {r.item ? (
              <>
                <span className="thumb">{r.item.thumbUrl && <img src={r.item.thumbUrl} alt="" />}</span>
                <span className="label">
                  <span className="title">{r.label}</span>
                  <span className="meta mono">
                    {fmtTime(r.item.createdAt)} · {r.item.kind === 'video' ? fmtDuration(r.item.duration) : `${r.item.width}×${r.item.height}`}
                  </span>
                </span>
              </>
            ) : (
              <>
                {r.icon && <Icon name={r.icon} />}
                <span className="label">{r.label}</span>
                {r.right}
              </>
            )}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="tray" onKeyDown={onKey}>
      <TitleBar closeLabel="Close" closeOnly />
      <div className="cmd-search">
        <Icon name="search" />
        <input
          ref={input}
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="cmd-list"
          aria-activedescendant={rows[active]?.id}
          aria-label="Command or search"
          placeholder="Capture, search text in captures, or run a command"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
        />
      </div>
      <div className="cmd-list" id="cmd-list" role="listbox" ref={list}>
        {section('capture', 'Capture')}
        {section('recent', text.trim() ? 'Captures' : 'Recent')}
        {section('app', 'App')}
        {!rows.length && <p className="muted cmd-empty">Nothing matches.</p>}
      </div>
      <footer className="cmd-foot">
        <span>
          <Keycaps keys={['↑', '↓']} /> move
        </span>
        <span>
          <Keycaps keys={['Enter']} /> run
        </span>
        <span>
          <Keycaps keys={['Tab']} /> next group
        </span>
        <span className="spacer" />
        <LocalBadge />
      </footer>
    </div>
  );
}

function UnboundRight({ reason }: { reason?: string }) {
  return (
    <span className="unbound" title={`${reason ?? 'Not bound'}. Enter opens Settings to fix it`}>
      <Badge glyph="warn" size="sm">
        Not bound
      </Badge>
    </span>
  );
}
