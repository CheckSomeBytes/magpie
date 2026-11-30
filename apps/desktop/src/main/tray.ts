import { app, Menu, nativeImage, shell, Tray } from 'electron';
import { mkdir } from 'node:fs/promises';
import trayIconPath from '../../resources/icons/tray.png?asset';
import traySymbolicPath from '../../resources/icons/tray-symbolic.png?asset';
import { openProjectDialog, repeatCapture, runCapture, runPipeline } from './capture-flow';
import { settings } from './settings';
import { autosaveRoot } from './store/project-store';
import { showMain } from './windows/main';
import { showSettings } from './windows/settings';
import { showTrayWindow } from './windows/tray';

let tray: Tray | null = null;

/** Fallback notice when the OS has no notification service. */
export function trayNotice(title: string, body: string): void {
  if (!tray) return console.log(`[notice] ${title}: ${body}`);
  if (process.platform === 'win32') tray.displayBalloon({ title, content: body });
  else {
    tray.setToolTip(`Magpie: ${title}`);
    setTimeout(() => tray?.setToolTip('Magpie'), 8000);
  }
  console.log(`[notice] ${title}: ${body}`);
}

/** The app stays resident in the tray so copied images remain pasteable on Wayland (A7). */
export function createTray(): Tray {
  const icon = nativeImage.createFromPath(process.platform === 'linux' ? traySymbolicPath : trayIconPath);
  tray = new Tray(icon);
  tray.setToolTip('Magpie');
  const build = () => {
    const pipelines = settings.get().pipelines;
    return Menu.buildFromTemplate([
      { label: 'Capture Region', click: () => void runCapture('region') },
      { label: 'Capture Window', click: () => void runCapture('window') },
      { label: 'Capture Full Screen', click: () => void runCapture('full') },
      { label: 'Scrolling Capture', click: () => void runCapture('scroll') },
      { label: 'Record Video (start/stop)', click: () => void runCapture('video') },
      { label: 'Repeat Last Capture', click: () => void repeatCapture() },
      ...(pipelines.length
        ? [{ label: 'Pipelines', submenu: pipelines.map((p) => ({ label: p.name, click: () => runPipeline(p.id) })) }]
        : []),
      { type: 'separator' },
      { label: 'Command list…', click: () => showTrayWindow() },
      { label: 'Library', click: () => showMain('library') },
      { label: 'Open Project…', click: () => void openProjectDialog() },
      {
        label: 'Open Captures Folder',
        click: async () => {
          const dir = autosaveRoot();
          await mkdir(dir, { recursive: true });
          await shell.openPath(dir);
        },
      },
      { type: 'separator' },
      { label: 'Settings…', click: () => showSettings() },
      { label: 'Quit Magpie', click: () => app.quit() },
    ]);
  };
  const menu = build();
  settings.onChange((next, prev) => {
    if (next.pipelines !== prev.pipelines) tray?.setContextMenu(build());
  });
  tray.setContextMenu(menu);
  // Windows: left click opens the command list. (GNOME AppIndicator only shows the menu.)
  tray.on('click', () => showTrayWindow());
  return tray;
}
