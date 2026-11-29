/**
 * The main window: one custom title bar, then the Library or Editor view.
 * Both views stay mounted so the open capture and its autosave survive a
 * switch.
 */
import { useEffect, useRef, useState } from 'react';
import { Editor } from '../editor/Editor';
import { Library } from '../library/Library';
import { api } from '../shared/api';
import { Badge, Icon, Keycaps, TitleBar, errText } from '../shared/ui';
import { useApp } from './state';

export function App() {
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);

  useEffect(() => api.onMainView(setView), [setView]);

  useEffect(() => {
    const doc = useApp.getState().doc;
    document.title = view === 'editor' && doc ? `${doc.title} · Magpie` : 'Magpie';
  });

  // Window-wide shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === '1' && !e.shiftKey) setView('library');
      else if (k === '2' && !e.shiftKey) setView('editor');
      else if (k === 's' && e.shiftKey) api.capture('region');
      else if (k === ',') api.openSettings();
      else if (k === 'o' && !e.shiftKey) api.openProjectDialog();
      else if (k === 'q' && !e.shiftKey) api.quit();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setView]);

  return (
    <div className="app">
      <TitleBar
        left={
          <div className="segmented view-switch" role="tablist" aria-label="View">
            <button role="tab" aria-selected={view === 'library'} onClick={() => setView('library')} title="Library (Ctrl 1)">
              Library <Keycaps keys={['Ctrl', '1']} />
            </button>
            <button role="tab" aria-selected={view === 'editor'} onClick={() => setView('editor')} title="Editor (Ctrl 2)">
              Editor <Keycaps keys={['Ctrl', '2']} />
            </button>
          </div>
        }
        center={view === 'editor' ? <DocTitle /> : null}
        right={
          <button className="primary new-capture" onClick={() => api.capture('region')} title="New capture (Ctrl Shift S)">
            <Icon name="region" /> New capture <Keycaps keys={['Ctrl', 'Shift', 'S']} />
          </button>
        }
      />
      <div className="views">
        <Library active={view === 'library'} />
        <Editor active={view === 'editor'} />
      </div>
    </div>
  );
}

/** Capture title (double-click to rename) and its Saved / Unsaved badge. */
function DocTitle() {
  const doc = useApp((s) => s.doc);
  const patchDoc = useApp((s) => s.patchDoc);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  if (!doc) return null;

  const commit = async () => {
    setEditing(false);
    const t = draft.trim();
    if (!t || t === doc.title) return;
    try {
      const item = await api.libraryItemByPath(doc.path);
      if (!item) throw new Error('This capture is not in the library yet');
      await api.librarySetTitle(item.id, t);
      patchDoc({ title: t, customTitle: true });
      setError(null);
    } catch (err) {
      setError(errText(err));
    }
  };

  return (
    <div className="doc-title no-drag">
      {editing ? (
        <input
          ref={input}
          className="doc-title-input"
          aria-label="Capture title"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') void commit();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
      ) : (
        <span
          className="doc-title-text"
          tabIndex={0}
          role="button"
          title={error ?? 'Double-click to rename'}
          onDoubleClick={() => {
            setDraft(doc.title);
            setEditing(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'F2' || e.key === 'Enter') {
              setDraft(doc.title);
              setEditing(true);
            }
          }}
        >
          {doc.title}
        </span>
      )}
      {doc.dirty ? (
        <Badge tone="mustard" glyph="ring" size="sm">
          Unsaved
        </Badge>
      ) : (
        <Badge glyph="check" size="sm">
          Saved
        </Badge>
      )}
    </div>
  );
}
