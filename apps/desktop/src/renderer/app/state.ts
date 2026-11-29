/** App-shell state shared by the title bar, the two views and the library tray. */
import { create } from 'zustand';
import type { MainView } from '../../shared/ipc';

export interface OpenDoc {
  path: string;
  title: string;
  customTitle: boolean;
  dirty: boolean;
}

interface AppState {
  view: MainView;
  setView(v: MainView): void;
  /** The capture open in the Editor view. */
  doc: OpenDoc | null;
  setDoc(doc: OpenDoc | null): void;
  patchDoc(p: Partial<OpenDoc>): void;
  /** Registered by the Editor: flush the current capture, then open `path`. */
  opener: ((path: string) => Promise<void>) | null;
  setOpener(fn: ((path: string) => Promise<void>) | null): void;
}

export const useApp = create<AppState>()((set, get) => ({
  view: location.hash.replace('#', '') === 'editor' ? 'editor' : 'library',
  setView: (view) => set({ view }),
  doc: null,
  setDoc: (doc) => set({ doc }),
  patchDoc: (p) => {
    const d = get().doc;
    if (d) set({ doc: { ...d, ...p } });
  },
  opener: null,
  setOpener: (opener) => set({ opener }),
}));

/** Open a capture in the editor view (library cards, the tray strip). */
export async function openInEditor(path: string): Promise<void> {
  const { opener, setView } = useApp.getState();
  setView('editor');
  if (opener) await opener(path);
}

/** Read a design token for canvas drawing (Konva can't use CSS variables). */
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#2fa3a0';
}
