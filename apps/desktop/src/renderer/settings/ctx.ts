import type { AppInfo, HotkeyStatus, LibraryOverview, Settings, SettingsSection } from '../../shared/ipc';

export const SECTION_TITLES: Record<SettingsSection, string> = {
  general: 'General',
  capture: 'Capture',
  hotkeys: 'Hotkeys',
  storage: 'Storage',
  ocr: 'Text recognition',
  recording: 'Recording',
  privacy: 'Privacy',
};

export type Patch = Partial<Settings> | ((current: Settings) => Partial<Settings>);

/** Everything a section needs, handed down from the Settings shell. */
export interface Ctx {
  settings: Settings;
  hotkeys: HotkeyStatus[];
  overview: LibraryOverview | null;
  info: AppInfo | null;
  isLinux: boolean;
  isWindows: boolean;
  patch: (p: Patch) => Promise<void>;
  /** Key of the hotkey recorder that is listening, if any. */
  recording: string | null;
  setRecording: (key: string | null) => void;
  refreshHotkeys: () => void;
  refreshOverview: () => void;
  refreshInfo: () => void;
  toast: (tone: 'tag' | 'teal', text: string) => void;
}

/** One searchable setting. `target` is the DOM id of its row. */
export interface FindEntry {
  target: string;
  section: SettingsSection;
  label: string;
  keywords?: string;
}

export function findEntries(s: Settings, isLinux: boolean, isWindows: boolean, modeLabels: Record<string, string>): FindEntry[] {
  const e: FindEntry[] = [
    { target: 's-launch', section: 'general', label: 'Start Magpie when I log in', keywords: 'startup login autostart boot' },
    { target: 's-diagnostics', section: 'general', label: 'Diagnostics', keywords: 'run checks doctor troubleshoot problems' },
  ];
  if (isLinux) e.push({ target: 's-region-mode', section: 'capture', label: 'Region select mode', keywords: 'overlay crop wayland gnome' });
  e.push(
    { target: 's-copy', section: 'capture', label: 'Copy every capture to the clipboard', keywords: 'clipboard paste' },
    { target: 's-png', section: 'capture', label: 'Also write a .png next to the project on save', keywords: 'export png image ctrl s' },
    { target: 's-open-editor', section: 'capture', label: 'Open the editor after capture', keywords: 'editor quiet library' },
    { target: 's-pipelines', section: 'capture', label: 'Capture pipelines', keywords: 'pipeline preset profile delay timer tags save folder png jpeg resize border export repeat' },
  );
  for (const [mode, label] of Object.entries(modeLabels)) {
    e.push({ target: `hk-${mode}`, section: 'hotkeys', label: `${label} hotkey`, keywords: 'shortcut keyboard binding keys' });
  }
  e.push({ target: 'hk-repeat', section: 'hotkeys', label: 'Repeat last capture hotkey', keywords: 'repeat again same shortcut keyboard binding' });
  for (const p of s.pipelines) {
    if (p.hotkey) e.push({ target: `hk-pipeline:${p.id}`, section: 'hotkeys', label: `${p.name} hotkey`, keywords: 'pipeline preset shortcut keyboard binding' });
  }
  e.push(
    { target: 's-folder', section: 'storage', label: 'Library folder', keywords: 'captures folder location directory path save autosave' },
    { target: 's-layout', section: 'storage', label: 'Folder layout', keywords: 'year month file names' },
    { target: 's-space', section: 'storage', label: 'Space used', keywords: 'size disk bytes count' },
    { target: 's-watching', section: 'storage', label: 'Watching for changes', keywords: 'watch sync scan' },
    { target: 's-ocr', section: 'ocr', label: 'Read text in new captures', keywords: 'ocr text recognition index search' },
    { target: 's-languages', section: 'ocr', label: 'Languages', keywords: 'english eng ocr' },
    { target: 's-ocr-progress', section: 'ocr', label: 'Indexing progress', keywords: 'ocr pause resume pending' },
    { target: 's-mic', section: 'recording', label: 'Record my microphone', keywords: 'audio mic video voice' },
  );
  if (isWindows) e.push({ target: 's-system-audio', section: 'recording', label: 'Record system audio', keywords: 'audio sound loopback video' });
  e.push(
    { target: 's-local', section: 'privacy', label: 'Nothing leaves this machine', keywords: 'privacy offline local account telemetry' },
    { target: 's-network', section: 'privacy', label: 'Network connections', keywords: 'network internet requests telemetry' },
    { target: 's-delete', section: 'privacy', label: 'Delete library', keywords: 'trash remove erase wipe' },
  );
  return e;
}

export function searchEntries(entries: FindEntry[], query: string): FindEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits = entries.filter((en) => {
    const hay = `${en.label} ${SECTION_TITLES[en.section]} ${en.keywords ?? ''}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
  const first = terms[0] ?? '';
  // Labels that start with the query first, then labels that contain it.
  const rank = (en: FindEntry) => {
    const l = en.label.toLowerCase();
    return l.startsWith(first) ? 0 : l.includes(first) ? 1 : 2;
  };
  return hits.map((h, i) => ({ h, i })).sort((a, b) => rank(a.h) - rank(b.h) || a.i - b.i).map((x) => x.h);
}
