// Smoke test: drive Magpie over CDP. Usage: node drive.mjs <appDir> <smokeDir>
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const [appDir, dir] = process.argv.slice(2);
const require = createRequire(join(appDir, 'package.json'));
const { unzipSync, strFromU8 } = require('fflate');
const electron = require('electron');
const PORT = 9333;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const results = [];
const check = (name, ok, extra = '') => { results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`); };

const proj = join(dir, 'work.magpie');
copyFileSync(join(dir, 'test.magpie'), proj);
writeFileSync(join(dir, 'desktop.png'), unzipSync(readFileSync(proj))['original.png']);
const picDir = join(dir, 'Pictures'); rmSync(picDir, { recursive: true, force: true }); mkdirSync(picDir, { recursive: true });
const env = { ...process.env, MAGPIE_FAKE_CAPTURE: join(dir, 'desktop.png'), ELECTRON_ENABLE_LOGGING: '1', XDG_CONFIG_HOME: join(dir, 'config'), HOME_PICTURES: picDir };

const run = (args) => spawn(electron, ['.', '--no-sandbox', ...args], { cwd: appDir, env });
const main = run([`--remote-debugging-port=${PORT}`, proj]);
main.stdout.on('data', (d) => log.push(String(d)));
main.stderr.on('data', (d) => log.push(String(d)));

async function targets() { try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; } }
async function waitTarget(pred, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const t = (await targets()).find(pred); if (t) return t; await sleep(250); }
  throw new Error('target not found');
}
class Cdp {
  constructor(url) { this.ws = new WebSocket(url); this.id = 0; this.pending = new Map(); this.events = [];
    this.ready = new Promise((r) => this.ws.addEventListener('open', r));
    this.ws.addEventListener('message', (m) => { const msg = JSON.parse(m.data);
      if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); } else this.events.push(msg); }); }
  async send(method, params = {}) { await this.ready; const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params }));
    const msg = await new Promise((r) => this.pending.set(id, r)); if (msg.error) throw new Error(method + ': ' + msg.error.message); return msg.result; }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result.value; }
  async shot(file) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(r.data, 'base64')); }
  async key(key, code, vk, modifiers = 0, text) {
    await this.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers }); }
  async drag(x0, y0, x1, y1) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 8; i++) await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, button: 'left', buttons: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 }); }
  errors() { return this.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error'))
    .map((e) => JSON.stringify(e.params.exceptionDetails?.exception?.description ?? e.params.args?.map((a) => a.value ?? a.description)).slice(0, 400)); }
}
const annCount = () => JSON.parse(strFromU8(unzipSync(readFileSync(proj))['annotations.json'])).annotations;

try {
  // ---- A: the main window opens the project in its Editor view
  const ed = new Cdp((await waitTarget((t) => t.url.includes('/app/'))).webSocketDebuggerUrl);
  await ed.send('Runtime.enable'); await ed.send('Page.enable');
  await sleep(3000);
  await ed.shot(join(dir, '1-editor-open.png'));
  const hasCanvas = await ed.eval(`!!document.querySelector('.editor:not([hidden]) .canvas-wrap canvas')`);
  check('editor view renders Konva canvas', hasCanvas);
  const fonts = await ed.eval(`document.fonts.check('13px Inter') && document.fonts.check('11px "JetBrains Mono"')`);
  check('bundled fonts load', fonts);
  const rail = await ed.eval(`document.querySelectorAll('.tool-rail .rail-btn').length`);
  check('tool rail has 12 tools', rail === 12, String(rail));
  const docTitle = await ed.eval(`document.querySelector('.doc-title')?.textContent`);
  check('title bar shows capture title and Saved', /Saved/.test(docTitle ?? ''), docTitle);

  // ---- B: draw a rectangle with the R tool
  const box = await ed.eval(`(() => { const r = document.querySelector('.canvas-wrap').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`);
  await ed.key('r', 'KeyR', 82, 0, 'r');
  await ed.drag(box.x + box.w * 0.06, box.y + box.h * 0.75, box.x + box.w * 0.3, box.y + box.h * 0.93);
  await sleep(300);
  // ---- arrow too, with an open head
  await ed.key('a', 'KeyA', 65, 0, 'a');
  await sleep(300);
  const headBtn = await ed.eval(`(() => { const b = document.querySelector('.props [aria-label="Open"]'); b?.click(); return !!b; })()`);
  check('arrow inspector shows head choices', headBtn);
  await sleep(200);
  await ed.drag(box.x + box.w * 0.9, box.y + box.h * 0.9, box.x + box.w * 0.75, box.y + box.h * 0.7);
  await sleep(300);
  await ed.shot(join(dir, '2-editor-drawn.png'));

  // ---- C: explicit save, verify on disk
  await ed.key('s', 'KeyS', 83, 2);
  await sleep(2500);
  const anns = annCount();
  check('save writes new annotations to .magpie', anns.length === 10, `count=${anns.length}`);
  check('arrow keeps its head style', anns.some((a) => a.type === 'arrow' && a.data.head === 'open'));
  const entries = Object.keys(unzipSync(readFileSync(proj)));
  check('save writes thumb.webp', entries.includes('thumb.webp'), entries.join(','));

  // ---- D: undo then autosave
  await ed.key('z', 'KeyZ', 90, 2);
  await sleep(2000);
  check('undo + autosave removes last shape', annCount().length === 9, `count=${annCount().length}`);

  // ---- E: crop tool + copy
  await ed.key('c', 'KeyC', 67, 0, 'c');
  await ed.drag(box.x + box.w * 0.15, box.y + box.h * 0.08, box.x + box.w * 0.7, box.y + box.h * 0.7);
  await sleep(300);
  await ed.shot(join(dir, '3-editor-crop.png'));
  await ed.key('Enter', 'Enter', 13);
  await sleep(400);
  await ed.shot(join(dir, '4-editor-cropped.png'));
  await ed.key('c', 'KeyC', 67, 2);
  await sleep(800);
  const toast = await ed.eval(`document.querySelector('.toast')?.textContent ?? null`);
  check('Ctrl+C copies (toast shown)', toast === 'Copied to clipboard', String(toast));
  const status = await ed.eval(`document.querySelector('.editor .statusbar')?.textContent`);
  check('status bar shows cropped size', /cropped/.test(status), status);

  // ---- E2: library view in the same window
  await ed.key('1', 'Digit1', 49, 2);
  await sleep(1200);
  const libShown = await ed.eval(`!document.querySelector('.library').hidden && document.querySelector('.editor').hidden`);
  check('Ctrl+1 switches to the Library view', libShown);
  await ed.shot(join(dir, '4b-library-view.png'));
  await ed.key('2', 'Digit2', 50, 2);
  await sleep(500);
  const edErrors = ed.errors();
  check('no main window console errors', edErrors.length === 0, edErrors.join(' | '));

  // ---- F: capture region through overlay (fake provider), via second instance CLI
  run(['--capture', 'region']);
  const ovT = await waitTarget((t) => t.url.includes('/overlay/'));
  const ov = new Cdp(ovT.webSocketDebuggerUrl);
  await ov.send('Runtime.enable'); await ov.send('Page.enable');
  await sleep(1500);
  const vw = await ov.eval(`({w: innerWidth, h: innerHeight})`);
  await ov.drag(vw.w * 0.2, vw.h * 0.25, vw.w * 0.6, vw.h * 0.65);
  await ov.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: vw.w * 0.75, y: vw.h * 0.4 });
  await sleep(300);
  await ov.shot(join(dir, '5-overlay.png'));
  const ovErr = ov.errors();
  check('no overlay console errors', ovErr.length === 0, ovErr.join(' | '));
  // Enter closes the overlay, so its keyUp never gets a reply: don't wait for it.
  void ov.key('Enter', 'Enter', 13).catch(() => {});
  await sleep(300);
  const size = await (async () => { for (let i = 0; i < 40; i++) { await sleep(250); const t = await ed.eval(`document.querySelector('.editor .statusbar span')?.textContent ?? ''`); if (t && !/cropped/.test(t) && !/^1600×1000/.test(t)) return t; } return null; })();
  await ed.shot(join(dir, '6-editor-from-capture.png'));
  check('region capture opens in the same window with the cropped image', !!size, String(size));
  const editorTargets = (await targets()).filter((t) => t.url.includes('/app/')).length;
  check('still one main window', editorTargets === 1, String(editorTargets));
  const trayStrip = await ed.eval(`document.querySelectorAll('.tray-thumb').length`);
  check('library tray lists captures', trayStrip >= 1, String(trayStrip));

  // ---- G: tray command list and Settings via the CLI
  run(['--tray']);
  const tray = new Cdp((await waitTarget((t) => t.url.includes('/tray/'))).webSocketDebuggerUrl);
  await tray.send('Runtime.enable'); await tray.send('Page.enable');
  await sleep(1500);
  await tray.shot(join(dir, '7-tray.png'));
  const rows = await tray.eval(`document.querySelectorAll('.cmd-row').length`);
  check('tray lists commands', rows >= 8, String(rows));
  const trayErr = tray.errors();
  check('no tray console errors', trayErr.length === 0, trayErr.join(' | '));
  run(['--settings']);
  const st = new Cdp((await waitTarget((t) => t.url.includes('/settings/'))).webSocketDebuggerUrl);
  await st.send('Runtime.enable'); await st.send('Page.enable');
  await sleep(1500);
  await st.shot(join(dir, '8-settings.png'));
  await st.eval(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Run checks')?.click()`);
  await sleep(1200);
  const stErr = st.errors();
  check('no settings console errors', stErr.length === 0, stErr.join(' | '));
  void st.eval(`window.magpie.winClose()`).catch(() => {});

  // ---- H: close the main window → app stays resident (tray)
  void ed.eval(`window.magpie.winClose()`).catch(() => {});
  await sleep(2000);
  check('app stays resident after closing the main window', main.exitCode === null);

  // ---- I: quitting with the main window open must still exit (it flushes first)
  run(['--library']);
  await sleep(2500);
  const exited = new Promise((r) => main.once('exit', () => r(true)));
  main.kill('SIGTERM');
  const ok = await Promise.race([exited, sleep(8000).then(() => false)]);
  check('app quits with the main window open', ok === true);
} catch (err) {
  results.push('ERROR ' + err.stack);
} finally {
  if (main.exitCode === null && main.signalCode === null) main.kill('SIGKILL');
  await sleep(500);
  writeFileSync(join(dir, 'electron.log'), log.join(''));
  console.log(results.join('\n'));
}
