/**
 * The Library view of the main window: collections and tags on the left, a
 * day-grouped grid (or list), an inspector for the selection, and a status bar.
 * The folder is watched, so there is no Rescan.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LibraryItem, LibraryOverview, LibraryQuery } from '../../shared/ipc';
import { openInEditor } from '../app/state';
import { flattenProject } from '../editor/flatten';
import { api } from '../shared/api';
import { Badge, Glyph, Icon, Keycaps, LocalBadge, PopMenu, TagPill, errText, fmtBytes, fmtCount, fmtDuration, fmtTime, shortPath, type IconName } from '../shared/ui';
import { groupByDay } from './group';

const PAGE = 200;

type Collection = 'all' | 'today' | 'untagged' | 'recordings' | 'hasText';
type Filter = { kind: 'collection'; id: Collection } | { kind: 'tag'; name: string };
type Layout = 'grid' | 'list';

const COLLECTIONS: Array<{ id: Collection; label: string; icon: IconName; count: (o: LibraryOverview) => number }> = [
  { id: 'all', label: 'All captures', icon: 'library', count: (o) => o.all },
  { id: 'today', label: 'Today', icon: 'calendar', count: (o) => o.today },
  { id: 'untagged', label: 'Untagged', icon: 'tag', count: (o) => o.untagged },
  { id: 'recordings', label: 'Recordings', icon: 'video', count: (o) => o.recordings },
  { id: 'hasText', label: 'Has text', icon: 'text', count: (o) => o.hasText },
];

const PREFS = 'magpie.library.v1';
function loadLayout(): Layout {
  try {
    return localStorage.getItem(PREFS) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

export function Library({ active }: { active: boolean }) {
  const [overview, setOverview] = useState<LibraryOverview | null>(null);
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [filter, setFilter] = useState<Filter>({ kind: 'collection', id: 'all' });
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest');
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const [sortMenu, setSortMenu] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const anchor = useRef<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 180);
    return () => clearTimeout(t);
  }, [text]);

  const query: LibraryQuery = useMemo(() => {
    const q: LibraryQuery = { text: debounced, sort, limit };
    if (filter.kind === 'tag') q.tags = [filter.name];
    else if (filter.id === 'untagged') q.untagged = true;
    else if (filter.id === 'recordings') q.kind = 'video';
    else if (filter.id === 'hasText') q.hasText = true;
    else if (filter.id === 'today') {
      const m = new Date();
      m.setHours(0, 0, 0, 0);
      q.since = m.toISOString();
    }
    return q;
  }, [debounced, filter, sort, limit]);

  const reload = useCallback(async () => {
    const [res, ov] = await Promise.all([api.libraryQuery(query), api.libraryOverview()]);
    setItems(res.items);
    setTotal(res.total);
    setOverview(ov);
    setLoaded(true);
    setSelected((sel) => {
      const ids = new Set(res.items.map((i) => i.id));
      const next = new Set([...sel].filter((id) => ids.has(id)));
      return next.size === sel.size ? sel : next;
    });
  }, [query]);

  useEffect(() => void reload(), [reload]);
  useEffect(() => api.onLibraryChanged(() => void reload()), [reload]);
  useEffect(() => setLimit(PAGE), [debounced, filter, sort]);

  // Infinite scroll.
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && items.length < total) setLimit((l) => l + PAGE);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [items.length, total]);

  const say = useCallback((t: string, error = false) => {
    setNotice({ text: t, error });
    window.setTimeout(() => setNotice((n) => (n?.text === t ? null : n)), error ? 6000 : 2000);
  }, []);
  const run = useCallback(
    async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (err) {
        say(errText(err), true);
      }
    },
    [say],
  );

  // ---- selection ------------------------------------------------------------
  const indexOf = (id: number) => items.findIndex((i) => i.id === id);
  const onItemClick = (e: React.MouseEvent, item: LibraryItem) => {
    const idx = indexOf(item.id);
    if (e.shiftKey && anchor.current !== null) {
      const a = indexOf(anchor.current);
      const [lo, hi] = a < idx ? [a, idx] : [idx, a];
      const range = items.slice(lo, hi + 1).map((i) => i.id);
      setSelected(new Set(e.ctrlKey || e.metaKey ? [...selected, ...range] : range));
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selected);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      setSelected(next);
    } else setSelected(new Set([item.id]));
    anchor.current = item.id;
  };

  const selectedItems = items.filter((i) => selected.has(i.id));
  const selectedIds = selectedItems.map((i) => i.id);

  const open = useCallback((item: LibraryItem) => {
    if (item.kind === 'video') api.libraryOpen([item.id]);
    else void openInEditor(item.path);
  }, []);

  /** Columns in the grid right now (for Up/Down). */
  const columns = () => {
    const cards = [...(gridRef.current?.querySelectorAll<HTMLElement>('.card') ?? [])];
    if (cards.length < 2) return 1;
    const top = cards[0]!.offsetTop;
    const n = cards.findIndex((c) => c.offsetTop !== top);
    return n <= 0 ? cards.length : n;
  };

  const move = (delta: number) => {
    if (!items.length) return;
    const cur = anchor.current !== null ? indexOf(anchor.current) : -1;
    const next = Math.max(0, Math.min(items.length - 1, cur < 0 ? 0 : cur + delta));
    const id = items[next]!.id;
    anchor.current = id;
    setSelected(new Set([id]));
    const el = document.querySelector<HTMLElement>(`[data-id="${id}"]`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus({ preventScroll: true });
  };

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA';
      const mod = e.ctrlKey || e.metaKey;
      if (document.querySelector('.popmenu')) return;
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (typing) {
        if (e.key === 'ArrowDown' && t === searchRef.current) {
          e.preventDefault();
          move(0);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelected(new Set(items.map((i) => i.id)));
      } else if (e.key === 'Escape') setSelected(new Set());
      else if (e.key === 'Enter' && selectedItems.length === 1) open(selectedItems[0]!);
      else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedIds.length) void run(api.libraryTrash(selectedIds));
      else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        move(e.key === 'ArrowRight' ? 1 : -1);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const c = layout === 'grid' ? columns() : 1;
        move(e.key === 'ArrowDown' ? c : -c);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, items, selectedIds.join(','), layout, open, run]);

  const groups = useMemo(() => groupByDay(items, sort), [items, sort]);
  const filtered = !!debounced || !(filter.kind === 'collection' && filter.id === 'all');

  /** The tag field lives in the inspector; + in the sidebar just opens it. */
  const addTagToSelection = () => {
    if (selectedIds.length) document.querySelector<HTMLButtonElement>('.lib-inspector .badge.add')?.click();
  };

  const isActive = (f: Filter) => (f.kind === 'tag' ? filter.kind === 'tag' && filter.name === f.name : filter.kind === 'collection' && filter.id === f.id);
  const clips = overview?.recordings ?? 0;

  return (
    <div className="library" hidden={!active}>
      <nav className="lib-side" aria-label="Collections and tags">
        <div className="side-list">
          {COLLECTIONS.map((c) => (
            <button
              key={c.id}
              className={`side-row ${isActive({ kind: 'collection', id: c.id }) ? 'active' : ''}`}
              aria-current={isActive({ kind: 'collection', id: c.id })}
              onClick={() => setFilter({ kind: 'collection', id: c.id })}
            >
              <Icon name={c.icon} />
              <span className="label">{c.label}</span>
              <span className="n mono">{overview ? fmtCount(c.count(overview)) : ''}</span>
            </button>
          ))}
        </div>
        <div className="side-head">
          <h4>Tags</h4>
          <button
            className="icon ghost"
            aria-label="Tag the selected captures"
            title={selectedIds.length ? 'Tag the selected captures' : 'Select captures to tag them'}
            disabled={!selectedIds.length}
            onClick={addTagToSelection}
          >
            <Icon name="plus" />
          </button>
        </div>
        <div className="side-list tags">
          {overview?.tags.length ? (
            overview.tags.map((t) => (
              <button
                key={t.name}
                className={`side-row ${isActive({ kind: 'tag', name: t.name }) ? 'active' : ''}`}
                aria-current={isActive({ kind: 'tag', name: t.name })}
                onClick={() => setFilter(isActive({ kind: 'tag', name: t.name }) ? { kind: 'collection', id: 'all' } : { kind: 'tag', name: t.name })}
              >
                <span className="hash" aria-hidden>
                  #
                </span>
                <span className="label">{t.name}</span>
                <span className="n mono">{fmtCount(t.count)}</span>
              </button>
            ))
          ) : (
            <p className="muted side-note">No tags yet. Select a capture and add one in the inspector.</p>
          )}
        </div>
        <footer className="side-foot mono">
          <button className="ghost path" title={`${overview?.root ?? ''} · open folder`} onClick={() => api.openCapturesFolder()}>
            {overview ? shortPath(overview.root, overview.home) : ''}
          </button>
          <span className="muted">
            {overview ? `${fmtBytes(overview.bytes)} · ${overview.scanning ? 'indexing' : overview.watching ? 'watching' : 'not watching'}` : ''}
          </span>
        </footer>
      </nav>

      <section className="lib-main">
        <header className="lib-toolbar">
          <label className="search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              placeholder="Search titles, tags and text in captures"
              aria-label="Search (Ctrl F)"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && text) {
                  e.stopPropagation();
                  setText('');
                }
              }}
            />
            <Keycaps keys={['Ctrl', 'F']} />
          </label>
          <div className="menu-wrap">
            <button className="ghost" aria-haspopup="menu" aria-expanded={sortMenu} onClick={() => setSortMenu((m) => !m)}>
              <Icon name="sort" /> {sort === 'newest' ? 'Newest first' : 'Oldest first'}
            </button>
            {sortMenu && (
              <PopMenu
                style={{ top: 32, right: 0 }}
                onClose={() => setSortMenu(false)}
                items={[
                  { label: 'Newest first', onClick: () => setSort('newest') },
                  { label: 'Oldest first', onClick: () => setSort('oldest') },
                ]}
              />
            )}
          </div>
          <div className="segmented" role="group" aria-label="Layout">
            {(['grid', 'list'] as const).map((l) => (
              <button
                key={l}
                className="icon"
                aria-label={l === 'grid' ? 'Grid' : 'List'}
                aria-pressed={layout === l}
                onClick={() => {
                  setLayout(l);
                  try {
                    localStorage.setItem(PREFS, l);
                  } catch {
                    /* ignore */
                  }
                }}
              >
                <Icon name={l} />
              </button>
            ))}
          </div>
        </header>

        <div className="lib-scroll" ref={gridRef} onClick={(e) => e.target === e.currentTarget && setSelected(new Set())}>
          {loaded && items.length === 0 && (
            <div className="empty">
              {filtered ? (
                <>
                  <h3>Nothing matches</h3>
                  <p className="muted">Try fewer words, or pick All captures.</p>
                </>
              ) : (
                <>
                  <h3>No captures yet</h3>
                  <p className="muted">Take one with New capture or your capture hotkey. Every capture lands here.</p>
                </>
              )}
            </div>
          )}
          {groups.map((g) => (
            <section key={g.key} className="group">
              <h3 className="group-head">
                {g.label} <span className="mono muted">{fmtCount(g.items.length)}</span>
              </h3>
              <div className={layout === 'grid' ? 'grid' : 'list'} role="listbox" aria-multiselectable aria-label={g.label}>
                {g.items.map((item) => (
                  <button
                    key={item.id}
                    data-id={item.id}
                    role="option"
                    aria-selected={selected.has(item.id)}
                    className={`card ${selected.has(item.id) ? 'selected' : ''}`}
                    onClick={(e) => onItemClick(e, item)}
                    onDoubleClick={() => open(item)}
                    title={item.title}
                  >
                    <span className="thumb">
                      {item.thumbUrl ? <img src={item.thumbUrl} alt="" loading="lazy" draggable={false} /> : <span className="noimg muted mono">no preview</span>}
                      {item.kind === 'video' && (
                        <span className="play" aria-label="Recording">
                          <Glyph name="play" />
                        </span>
                      )}
                    </span>
                    <span className="card-title">{item.title}</span>
                    <span className="card-meta">
                      <span className="mono muted">
                        {fmtTime(item.createdAt)} · {item.kind === 'video' ? fmtDuration(item.duration) : `${item.width}×${item.height}`}
                      </span>
                      {item.tags.length > 0 && (
                        <span className="card-tags">
                          {item.tags.slice(0, 2).map((t) => (
                            <Badge key={t} size="sm">
                              {t}
                            </Badge>
                          ))}
                          {item.tags.length > 2 && <Badge size="sm">+{item.tags.length - 2}</Badge>}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          <div ref={sentinel} className="sentinel" />
        </div>
      </section>

      <aside className="lib-inspector" aria-label="Inspector">
        {selectedItems.length === 0 && (
          <div className="insp-empty muted">
            <p>Select a capture to see its details.</p>
            <p>
              <Keycaps keys={['Ctrl']} /> or <Keycaps keys={['Shift']} /> click to select several.
            </p>
          </div>
        )}
        {selectedItems.length === 1 && <Details item={selectedItems[0]!} run={run} say={say} open={open} />}
        {selectedItems.length > 1 && <MultiDetails items={selectedItems} run={run} say={say} />}
      </aside>

      <footer className="statusbar lib-status">
        <span>{selectedIds.length ? `${fmtCount(selectedIds.length)} selected` : filtered ? `${fmtCount(total)} shown` : 'Nothing selected'}</span>
        <span>
          {fmtCount((overview?.all ?? 0) - clips)} captures · {fmtCount(clips)} clips
        </span>
        {overview && overview.ocr.enabled && overview.ocr.pending > 0 && !overview.ocr.paused && overview.ocr.running && (
          <Badge tone="mustard" glyph="half">
            OCR is indexing {fmtCount(overview.ocr.pending)} captures
          </Badge>
        )}
        {notice && (
          <span role={notice.error ? 'alert' : 'status'} title={notice.text} className="notice">
            {notice.error ? <Badge glyph="warn">{notice.text.split('\n')[0]}</Badge> : <Badge tone="teal" glyph="check">{notice.text}</Badge>}
          </span>
        )}
        <span className="spacer" />
        <LocalBadge />
      </footer>
    </div>
  );
}

type Run = (p: Promise<unknown>) => Promise<void>;
type Say = (t: string, error?: boolean) => void;

async function copyItem(item: LibraryItem, say: Say): Promise<void> {
  const p = await api.libraryProject(item.id);
  if (!p) return say('Recordings can be copied from their review window', true);
  await api.editorCopy(await flattenProject(p));
  say('Copied to clipboard');
}

async function exportItem(item: LibraryItem, say: Say): Promise<void> {
  const p = await api.libraryProject(item.id);
  if (!p) {
    api.libraryOpen([item.id]); // recordings export from their review window
    return;
  }
  const out = await api.exportImage(await flattenProject(p), item.path);
  if (out) say(`Exported ${out.split(/[\\/]/).pop()}`);
}

function ocrLabel(item: LibraryItem): string {
  if (item.kind === 'video') return 'not read';
  if (item.ocrChars === null) return 'waiting';
  return item.ocrChars === 0 ? 'no text found' : `${fmtCount(item.ocrChars)} chars`;
}

function Details({ item, run, say, open }: { item: LibraryItem; run: Run; say: Say; open: (i: LibraryItem) => void }) {
  const [title, setTitle] = useState(item.title);
  useEffect(() => setTitle(item.title), [item.id, item.title]);
  const commitTitle = () => {
    const next = title.trim();
    if (next && next !== item.title) void run(api.librarySetTitle(item.id, next));
    else setTitle(item.title);
  };

  return (
    <div className="details">
      <button className="preview" onDoubleClick={() => open(item)} onClick={() => open(item)} aria-label={`Open ${item.title}`} title="Open">
        {item.thumbUrl && <img src={item.thumbUrl} alt="" draggable={false} />}
        {item.kind === 'video' && (
          <span className="play">
            <Glyph name="play" />
          </span>
        )}
      </button>
      <input
        className="title-input"
        aria-label="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={commitTitle}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setTitle(item.title);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <TagEditor tags={item.tags} onAdd={(t) => run(api.libraryAddTag([item.id], t))} onRemove={(t) => run(api.libraryRemoveTag([item.id], t))} />
      <dl className="info mono">
        <dt>size</dt>
        <dd>
          {item.width}×{item.height} px
        </dd>
        <dt>captured</dt>
        <dd title={new Date(item.createdAt).toLocaleString()}>
          {new Date(item.createdAt).toLocaleDateString('en-CA')} · {fmtTime(item.createdAt)}
        </dd>
        <dt>source</dt>
        <dd>{item.source ?? 'unknown'}</dd>
        {item.kind === 'video' ? (
          <>
            <dt>length</dt>
            <dd>{fmtDuration(item.duration)}</dd>
          </>
        ) : (
          <>
            <dt>markup</dt>
            <dd>{item.annotationCount} items</dd>
          </>
        )}
        <dt>ocr</dt>
        <dd>
          {item.ocrChars ? (
            <button
              className="link mono"
              title="Copy the text found in this capture"
              onClick={() =>
                void run(
                  api.libraryOcrText(item.id).then(async (t) => {
                    if (t) await api.copyText(t);
                    say('Copied text');
                  }),
                )
              }
            >
              {ocrLabel(item)} · copy
            </button>
          ) : (
            ocrLabel(item)
          )}
        </dd>
        <dt>file</dt>
        <dd>{fmtBytes(item.fileSize)}</dd>
      </dl>
      <div className="actions">
        <button className="primary wide" onClick={() => open(item)}>
          {item.kind === 'video' ? 'Open recording' : 'Open in editor'} <Keycaps keys={['Enter']} />
        </button>
        <div className="actions-row">
          <button onClick={() => void run(copyItem(item, say))} disabled={item.kind === 'video'}>
            <Icon name="copy" /> Copy
          </button>
          <button onClick={() => void run(exportItem(item, say))}>
            <Icon name="export" /> Export…
          </button>
        </div>
        <div className="actions-row">
          <button onClick={() => api.libraryReveal(item.id)}>
            <Icon name="folder" /> Show in folder
          </button>
          <button onClick={() => void run(api.libraryTrash([item.id]))} title="Delete (Del)">
            <Icon name="trash" /> Delete…
          </button>
        </div>
      </div>
    </div>
  );
}

function MultiDetails({ items, run, say }: { items: LibraryItem[]; run: Run; say: Say }) {
  const ids = items.map((i) => i.id);
  const union = [...new Set(items.flatMap((i) => i.tags))].sort((a, b) => a.localeCompare(b));
  const images = items.filter((i) => i.kind === 'image');
  const exportAll = async () => {
    const files: Array<{ name: string; png: Uint8Array }> = [];
    for (const it of images) {
      const p = await api.libraryProject(it.id);
      if (p) files.push({ name: it.title, png: await flattenProject(p) });
    }
    const dir = await api.exportImagesToFolder(files);
    if (dir) say(`Exported ${files.length} images`);
  };
  return (
    <div className="details">
      <h3 className="multi-count">
        <span className="mono">{fmtCount(items.length)}</span> captures selected
      </h3>
      <span className="field-label">Tags on any of them</span>
      <TagEditor tags={union} onAdd={(t) => run(api.libraryAddTag(ids, t))} onRemove={(t) => run(api.libraryRemoveTag(ids, t))} />
      <div className="actions">
        <button onClick={() => void run(exportAll())} disabled={!images.length}>
          <Icon name="export" /> Export {fmtCount(images.length)} as PNG…
        </button>
        <button onClick={() => void run(api.libraryTrash(ids))}>
          <Icon name="trash" /> Delete {fmtCount(items.length)}…
        </button>
      </div>
    </div>
  );
}

function TagEditor({ tags, onAdd, onRemove }: { tags: string[]; onAdd: (t: string) => Promise<void>; onRemove: (t: string) => Promise<void> }) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const add = () => {
    const t = draft.trim();
    setDraft('');
    setAdding(false);
    if (t) void onAdd(t);
  };
  return (
    <div className="pills">
      {tags.length === 0 && !adding && <Badge>Untagged</Badge>}
      {tags.map((t) => (
        <TagPill key={t} name={t} onRemove={() => void onRemove(t)} />
      ))}
      {adding ? (
        <input
          className="tag-input"
          autoFocus
          aria-label="New tag"
          placeholder="Tag name"
          value={draft}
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
  );
}
