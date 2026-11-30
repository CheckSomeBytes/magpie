import { app, dialog } from 'electron';
import { parseCli, type CliCommand } from '../shared/cli';
import { APP_ID } from '../shared/constants';
import { openProjectFile, runCapture, repeatCapture, runPipeline } from './capture-flow';
import { disconnectBus } from './capture/portal-dbus';
import { runDoctor } from './doctor';
import { registerHotkeys, unregisterAllHotkeys } from './hotkeys';
import { enablePipeWireCapture, setupDisplayMedia } from './capture/display-media';
import { setupIpc } from './ipc';
import { initOcr } from './library/ocr';
import { closeLibrary, initLibrary } from './library/service';
import { registerAssetProtocol, registerMediaProtocol, registerPrivilegedSchemes } from './protocols';
import { settings } from './settings';
import { createTray } from './tray';
import { watchNetwork } from './network';
import { markQuitting, showMain } from './windows/main';
import { showSettings } from './windows/settings';
import { showTrayWindow } from './windows/tray';
import { disposeOverlayPrewarm, initOverlayPrewarm } from './windows/overlay';

if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
registerPrivilegedSchemes(); // must run before 'ready'
enablePipeWireCapture();

// One resident instance; `magpie --capture region` from a GNOME custom shortcut forwards here (§5).
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const cmd = parseCli(argv);
    if (!handleCli(cmd)) showMain();
  });

  app.on('before-quit', () => {
    markQuitting();
    disposeOverlayPrewarm();
  });

  // Never quit when the last window closes: tray-resident (A7).
  app.on('window-all-closed', () => {});
  app.on('will-quit', () => {
    unregisterAllHotkeys();
    disconnectBus();
    closeLibrary();
  });

  void app.whenReady().then(start);
}

/** Returns true if the command did something. */
function handleCli(cmd: CliCommand): boolean {
  let acted = false;
  for (const f of cmd.open) {
    void openProjectFile(f);
    acted = true;
  }
  if (cmd.capture) {
    void runCapture(cmd.capture);
    acted = true;
  }
  if (cmd.pipeline) {
    runPipeline(cmd.pipeline);
    acted = true;
  }
  if (cmd.repeat) {
    void repeatCapture();
    acted = true;
  }
  if (cmd.library) {
    showMain('library');
    acted = true;
  }
  if (cmd.tray) {
    showTrayWindow();
    acted = true;
  }
  if (cmd.settings) {
    showSettings();
    acted = true;
  }
  return acted;
}

async function start(): Promise<void> {
  settings.load();
  const cmd = parseCli(process.argv);

  if (cmd.doctor) {
    const items = await runDoctor([]);
    for (const i of items) console.log(`[${i.level}] ${i.message}`);
    app.exit(items.some((i) => i.level === 'error') ? 1 : 0);
    return;
  }

  watchNetwork();
  setupIpc();
  setupDisplayMedia();
  registerAssetProtocol();
  registerMediaProtocol();
  createTray();
  // Index in the background; never block startup on it.
  initOcr();
  initLibrary().catch((err) => console.error('[library] init failed', err));
  const hotkeys = registerHotkeys(settings.get(), (mode) => void runCapture(mode), runPipeline, () => void repeatCapture());

  // Keep the capture overlay loaded and hidden so a hotkey doesn't wait on a new window.
  initOverlayPrewarm();

  const acted = handleCli(cmd);
  if (!acted && !process.argv.includes('--hidden')) showMain('library');

  if (process.platform === 'linux') void firstRunChecks(hotkeys);
}

/** Surface blocking setup problems once, in plain words. */
async function firstRunChecks(hotkeys: ReturnType<typeof registerHotkeys>): Promise<void> {
  try {
    const items = await runDoctor(hotkeys);
    const errors = items.filter((i) => i.level === 'error');
    if (errors.length) {
      void dialog.showMessageBox({
        type: 'warning',
        title: 'Magpie setup',
        message: 'Magpie needs a little setup on this system',
        detail: errors.map((e) => `• ${e.message}`).join('\n\n'),
      });
    }
  } catch (err) {
    console.warn('[doctor] failed', err);
  }
}
