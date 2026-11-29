/**
 * The Settings window: title bar, a left nav with "Find a setting", and one
 * scrolling column of sections. Main opens it at a section (and optionally a
 * hotkey row) through the URL hash `section[:focus]` or onSettingsSection.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  CAPTURE_MODE_LABELS,
  SETTINGS_SECTIONS,
  type AppInfo,
  type HotkeyStatus,
  type LibraryOverview,
  type Settings,
  type SettingsSection,
} from '../../shared/ipc';
import { api } from '../shared/api';
import { Badge, Icon, Keycaps, TitleBar, errText } from '../shared/ui';
import { SECTION_TITLES, findEntries, searchEntries, type Ctx, type FindEntry, type Patch } from './ctx';
import { CaptureSection, GeneralSection, HotkeysSection, OcrSection, PrivacySection, RecordingSection, StorageSection } from './sections';

const FLASH_MS = 1600;
const isSection = (s: string): s is SettingsSection => (SETTINGS_SECTIONS as readonly string[]).includes(s);

/** "#hotkeys:region" → { section: 'hotkeys', focus: 'region' }. */
function initialTarget(): { section: SettingsSection; focus?: string } | null {
  const raw = decodeURIComponent(location.hash.replace(/^#/, ''));
  const i = raw.indexOf(':');
  const section = i < 0 ? raw : raw.slice(0, i);
  const focus = i < 0 ? undefined : raw.slice(i + 1) || undefined;
  return isSection(section) ? { section, focus } : null;
}

function flash(el: Element) {
  el.classList.remove('flash');
  // Restart the highlight if it is already showing.
  void (el as HTMLElement).offsetWidth;
  el.classList.add('flash');
  window.setTimeout(() => el.classList.remove('flash'), FLASH_MS);
}

/** The control to focus in a row: a Fix button first, then the row's own control. */
function firstControl(el: Element): HTMLElement | null {
  for (const sel of ['.hk-fix:not(:disabled)', '.srow-ctl button:not(:disabled)', '.srow-ctl input, .srow-ctl select', 'button:not(:disabled), input, select']) {
    const found = el.querySelector<HTMLElement>(sel);
    if (found) return found;
  }
  return null;
}

export function SettingsApp() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [hotkeys, setHotkeys] = useState<HotkeyStatus[]>([]);
  const [overview, setOverview] = useState<LibraryOverview | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [active, setActive] = useState<SettingsSection>('general');
  const [recording, setRecording] = useState<string | null>(null);
  const [toast, setToastState] = useState<{ tone: 'tag' | 'teal'; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [hit, setHit] = useState(0);
  const [statusReady, setStatusReady] = useState(false);

  const settingsRef = useRef<Settings | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  /** Section the user picked; the scroll spy leaves it selected while it is on screen. */
  const pinned = useRef<SettingsSection | null>(null);
  const pending = useRef(initialTarget());
  /** Settings and hotkey statuses are loaded, so rows can be jumped to. */
  const readyRef = useRef(false);
  const toastTimer = useRef(0);

  const isLinux = api.platform === 'linux';
  const isWindows = api.platform === 'win32';

  const showToast = useCallback((tone: 'tag' | 'teal', text: string) => {
    window.clearTimeout(toastTimer.current);
    setToastState({ tone, text });
    toastTimer.current = window.setTimeout(() => setToastState(null), 4000);
  }, []);

  const patch = useCallback(
    async (p: Patch) => {
      const cur = settingsRef.current;
      if (!cur) return;
      try {
        const res = await api.setSettings(typeof p === 'function' ? p(cur) : p);
        settingsRef.current = res.settings;
        setSettings(res.settings);
        setHotkeys(res.hotkeys);
      } catch (e) {
        showToast('tag', errText(e));
      }
    },
    [showToast],
  );

  const refreshHotkeys = useCallback(() => void api.getHotkeyStatus().then(setHotkeys, () => {}), []);
  const refreshOverview = useCallback(() => void api.libraryOverview().then(setOverview, () => {}), []);
  const refreshInfo = useCallback(() => void api.appInfo().then(setInfo, () => {}), []);

  // ---- load + live updates ----------------------------------------------------
  useEffect(() => {
    document.title = 'Magpie Settings';
    void api.getSettings().then((s) => {
      settingsRef.current = s;
      setSettings(s);
    });
    void api.getHotkeyStatus().then(setHotkeys, () => {}).finally(() => setStatusReady(true));
    refreshOverview();
    refreshInfo();
    const offLib = api.onLibraryChanged(refreshOverview);
    const onFocus = () => {
      refreshHotkeys();
      refreshOverview();
      refreshInfo();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      offLib();
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshHotkeys, refreshOverview, refreshInfo]);

  // Keep the OCR count moving while it indexes, even between library events.
  const indexing = !!overview && overview.ocr.pending > 0 && overview.ocr.running && !overview.ocr.paused;
  useEffect(() => {
    if (!indexing) return;
    const t = window.setInterval(refreshOverview, 3000);
    return () => window.clearInterval(t);
  }, [indexing, refreshOverview]);

  // ---- navigation ----------------------------------------------------------------
  const goTo = useCallback((section: SettingsSection, focus?: string) => {
    setActive(section);
    pinned.current = section;
    if (focus) {
      const row = document.getElementById(focus.startsWith('s-') ? focus : `hk-${focus}`);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        flash(row);
        firstControl(row)?.focus({ preventScroll: true });
        return;
      }
    }
    document.getElementById(`sec-${section}`)?.scrollIntoView({ block: 'start' });
  }, []);

  useEffect(
    () =>
      api.onSettingsSection((section, focus) => {
        if (readyRef.current) goTo(section, focus);
        else pending.current = { section, focus };
      }),
    [goTo],
  );

  // Open at the requested row once the rows and their hotkey statuses are in.
  const loaded = settings !== null && statusReady;
  useEffect(() => {
    readyRef.current = loaded;
    if (!loaded || !pending.current) return;
    const t = pending.current;
    pending.current = null;
    // Wait a frame so the rows are laid out.
    requestAnimationFrame(() => goTo(t.section, t.focus));
  }, [loaded, goTo]);

  const onScroll = () => {
    const c = contentRef.current;
    if (!c) return;
    const box = c.getBoundingClientRect();
    if (pinned.current) {
      const r = document.getElementById(`sec-${pinned.current}`)?.getBoundingClientRect();
      if (r && r.bottom > box.top + 24 && r.top < box.bottom - 24) return;
      pinned.current = null;
    }
    let cur: SettingsSection = SETTINGS_SECTIONS[0];
    for (const s of SETTINGS_SECTIONS) {
      const el = document.getElementById(`sec-${s}`);
      if (el && el.getBoundingClientRect().top <= box.top + 64) cur = s;
    }
    if (c.scrollTop + c.clientHeight >= c.scrollHeight - 2) cur = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1] ?? cur;
    setActive(cur);
  };

  // ---- find ------------------------------------------------------------------------
  const entries = useMemo(() => (settings ? findEntries(settings, isLinux, isWindows, CAPTURE_MODE_LABELS) : []), [settings, isLinux, isWindows]);
  const results = useMemo(() => searchEntries(entries, query), [entries, query]);
  useEffect(() => setHit(0), [query]);

  const jump = (en: FindEntry) => {
    setQuery('');
    setActive(en.section);
    pinned.current = en.section;
    const el = document.getElementById(en.target);
    if (!el) return goTo(en.section);
    el.scrollIntoView({ block: 'center' });
    flash(el);
    firstControl(el)?.focus({ preventScroll: true });
  };

  const onFindKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (query) {
        e.preventDefault();
        setQuery('');
      } else e.currentTarget.blur();
    } else if (e.key === 'Enter') {
      const en = results[hit] ?? results[0];
      if (en) {
        e.preventDefault();
        jump(en);
      }
    } else if (e.key === 'ArrowDown' && results.length) {
      e.preventDefault();
      setHit((h) => (h + 1) % results.length);
    } else if (e.key === 'ArrowUp' && results.length) {
      e.preventDefault();
      setHit((h) => (h - 1 + results.length) % results.length);
    }
  };

  // Ctrl+F and Ctrl+, focus the find field.
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() === 'f' || e.key === ',') {
        e.preventDefault();
        findRef.current?.focus();
        findRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ctx: Ctx | null = settings
    ? {
        settings,
        hotkeys,
        overview,
        info,
        isLinux,
        isWindows,
        patch,
        recording,
        setRecording,
        refreshHotkeys,
        refreshOverview,
        refreshInfo,
        toast: showToast,
      }
    : null;

  const searching = query.trim().length > 0;

  return (
    <div className="settings">
      <TitleBar center={<span className="tb-title">Settings</span>} />
      <div className="settings-body">
        <nav className="snav" aria-label="Settings sections">
          <div className="sfind">
            <Icon name="search" size={14} />
            <input
              ref={findRef}
              type="text"
              placeholder="Find a setting"
              aria-label="Find a setting"
              role="combobox"
              aria-expanded={searching}
              aria-controls="sfind-results"
              aria-autocomplete="list"
              aria-activedescendant={searching && results[hit] ? `sfind-${hit}` : undefined}
              value={query}
              spellCheck={false}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={onFindKey}
            />
            {!query && <Keycaps keys={['Ctrl', 'F']} />}
          </div>
          {searching ? (
            <ul className="sfind-results" id="sfind-results" role="listbox" aria-label="Matching settings">
              {results.length === 0 && <li className="sfind-empty muted">No matching setting</li>}
              {results.map((en, i) => (
                <li
                  key={en.target}
                  id={`sfind-${i}`}
                  role="option"
                  aria-selected={i === hit}
                  className={i === hit ? 'on' : undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setHit(i)}
                  onClick={() => jump(en)}
                >
                  <span className="r-label">{en.label}</span>
                  <span className="r-section">{SECTION_TITLES[en.section]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="snav-list">
              {SETTINGS_SECTIONS.map((s) => (
                <li key={s}>
                  <button type="button" className={active === s ? 'on' : undefined} aria-current={active === s ? 'true' : undefined} onClick={() => goTo(s)}>
                    {SECTION_TITLES[s]}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="snav-foot mono">{info ? `magpie ${info.version}` : 'magpie'}</div>
        </nav>
        <div className="scontent" ref={contentRef} onScroll={onScroll}>
          {ctx && (
            <div className="scontent-inner">
              <GeneralSection ctx={ctx} />
              <CaptureSection ctx={ctx} />
              <HotkeysSection ctx={ctx} />
              <StorageSection ctx={ctx} />
              <OcrSection ctx={ctx} />
              <RecordingSection ctx={ctx} />
              <PrivacySection ctx={ctx} />
            </div>
          )}
        </div>
      </div>
      {toast && (
        <div className="toast" role="status">
          <Badge tone={toast.tone} glyph={toast.tone === 'teal' ? 'check' : 'warn'} size="lg">
            {toast.text}
          </Badge>
        </div>
      )}
    </div>
  );
}
