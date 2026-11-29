/**
 * Library tray: a strip of captures docked under the editor (like Snagit's).
 * Clicking one switches the editor to it (the current one autosaves first);
 * dragging one onto the canvas places it as an image. Collapsed state and the
 * filter persist for this user.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { LibraryItem, LibraryQuery, TagCount } from '../../shared/ipc';
import { openInEditor, useApp } from '../app/state';
import { api } from '../shared/api';
import { Glyph, Icon, Keycaps, PopMenu, fmtCount, fmtDuration, fmtTime } from '../shared/ui';

type Filter = 'recent' | 'today' | 'tag' | 'recordings';
const KEY = 'magpie.tray.v1';

interface Persisted {
  collapsed: boolean;
  filter: Filter;
  pinnedTag: string | null;
}

function load(): Persisted {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Persisted> | null;
    if (raw) return { collapsed: !!raw.collapsed, filter: raw.filter ?? 'recent', pinnedTag: raw.pinnedTag ?? null };
  } catch {
    /* storage unavailable */
  }
  return { collapsed: false, filter: 'recent', pinnedTag: null };
}

function persist(p: Persisted): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* ignore */
  }
}

export function LibraryTray({ active }: { active: boolean }) {
  const [state, setState] = useState<Persisted>(load);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [tags, setTags] = useState<TagCount[]>([]);
  const [tagMenu, setTagMenu] = useState(false);
  const doc = useApp((s) => s.doc);
  const strip = useRef<HTMLDivElement>(null);

  const update = (p: Partial<Persisted>) =>
    setState((s) => {
      const next = { ...s, ...p };
      persist(next);
      return next;
    });

  const pinned = state.pinnedTag && tags.some((t) => t.name === state.pinnedTag) ? state.pinnedTag : (tags[0]?.name ?? null);

  const reload = useCallback(async () => {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const q: LibraryQuery = { limit: 60, sort: 'newest' };
    if (state.filter === 'today') q.since = midnight.toISOString();
    if (state.filter === 'recordings') q.kind = 'video';
    if (state.filter === 'tag' && pinned) q.tags = [pinned];
    const [res, ov] = await Promise.all([api.libraryQuery(q), api.libraryOverview()]);
    setItems(res.items);
    setTotal(ov.all);
    setTags(ov.tags.slice().sort((a, b) => b.count - a.count));
  }, [state.filter, pinned]);

  useEffect(() => void reload(), [reload]);
  useEffect(() => api.onLibraryChanged(() => void reload()), [reload]);

  // Ctrl T collapses or expands.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        setState((s) => {
          const next = { ...s, collapsed: !s.collapsed };
          persist(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  // Keep the open capture in view.
  useEffect(() => {
    if (!doc) return;
    strip.current?.querySelector(`[data-path="${CSS.escape(doc.path)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [doc?.path, items]);

  const open = (it: LibraryItem) => {
    if (it.kind === 'video') api.libraryOpen([it.id]);
    else void openInEditor(it.path);
  };

  const onStripKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const btns = [...(strip.current?.querySelectorAll<HTMLButtonElement>('.tray-thumb') ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const next = btns[Math.max(0, Math.min(btns.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)))];
    next?.focus();
    e.preventDefault();
  };

  const pills: Array<{ id: Filter; label: string }> = [
    { id: 'recent', label: 'Recent' },
    { id: 'today', label: 'Today' },
    ...(pinned ? [{ id: 'tag' as Filter, label: pinned }] : []),
    { id: 'recordings', label: 'Recordings' },
  ];

  return (
    <section className={`lib-tray ${state.collapsed ? 'collapsed' : ''}`} aria-label="Library tray">
      <div className="tray-head">
        <button
          className="icon ghost"
          aria-label={state.collapsed ? 'Expand library tray (Ctrl T)' : 'Collapse library tray (Ctrl T)'}
          title="Ctrl T"
          aria-expanded={!state.collapsed}
          onClick={() => update({ collapsed: !state.collapsed })}
        >
          <Icon name={state.collapsed ? 'chevronUp' : 'chevronDown'} />
        </button>
        <div className="tray-filters" role="group" aria-label="Tray filter">
          {pills.map((p) => (
            <button
              key={p.id}
              className={`badge ${state.filter === p.id ? 'teal' : ''}`}
              aria-pressed={state.filter === p.id}
              onClick={() => update({ filter: p.id, collapsed: false })}
              onContextMenu={(e) => {
                if (p.id !== 'tag') return;
                e.preventDefault();
                setTagMenu(true);
              }}
              title={p.id === 'tag' ? 'Pinned tag. Right-click to pin another' : undefined}
            >
              {p.id === 'tag' && <Icon name="pin" size={11} />}
              {p.label}
            </button>
          ))}
          {tags.length > 1 && (
            <button className="icon ghost tiny" aria-label="Pin another tag" title="Pin another tag" onClick={() => setTagMenu(true)}>
              <Icon name="chevronDown" size={12} />
            </button>
          )}
          {tagMenu && (
            <PopMenu
              style={{ bottom: 30, left: 40 }}
              onClose={() => setTagMenu(false)}
              items={tags.slice(0, 20).map((t) => ({ label: `${t.name} · ${t.count}`, onClick: () => update({ pinnedTag: t.name, filter: 'tag', collapsed: false }) }))}
            />
          )}
        </div>
        <span className="spacer" />
        <span className="mono muted count">
          {fmtCount(items.length)} of {fmtCount(total)}
        </span>
        <button className="ghost" onClick={() => useApp.getState().setView('library')}>
          Open library <Keycaps keys={['Ctrl', '1']} />
        </button>
      </div>
      {!state.collapsed && (
        <div className="tray-strip" ref={strip} onKeyDown={onStripKey} role="listbox" aria-label="Captures" aria-orientation="horizontal">
          {items.length === 0 && <p className="muted tray-empty">Nothing here yet.</p>}
          {items.map((it) => {
            const current = doc?.path === it.path;
            return (
              <button
                key={it.id}
                role="option"
                aria-selected={current}
                data-path={it.path}
                className={`tray-thumb ${current ? 'current' : ''}`}
                title={it.title}
                draggable={it.kind === 'image'}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-magpie-capture', String(it.id));
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => open(it)}
              >
                <span className="img">
                  {it.thumbUrl ? <img src={it.thumbUrl} alt="" loading="lazy" draggable={false} /> : null}
                  {it.kind === 'video' && (
                    <span className="play">
                      <Glyph name="play" />
                    </span>
                  )}
                  {current && doc?.dirty && <span className="unsaved-dot" title="Unsaved changes" aria-label="Unsaved changes" />}
                </span>
                <span className="t">{it.title}</span>
                <span className="mono muted m">{it.kind === 'video' ? `${fmtTime(it.createdAt)} · ${fmtDuration(it.duration)}` : fmtTime(it.createdAt)}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
