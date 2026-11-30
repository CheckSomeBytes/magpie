// Pipelines smoke test: process steps, save outputs, the overlay picker, Repeat (with and
// without the same region), the Settings editor and changing hotkeys.
// Usage: node drive-pipeline.mjs <appDir> <smokeDir>
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, statSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { decode as decodePng } from './png.mjs';
const decode = (buf) => { const d = decodePng(buf); return { w: d.width, h: d.height, data: d.data }; };
const [appDir, dir] = process.argv.slice(2);
const require = createRequire(join(appDir, 'package.json'));
const { unzipSync, strFromU8 } = require('fflate');
const electron = require('electron');
const PORT = 9338;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; let out = '';
const check = (name, ok, extra = '') => { const line = `[${Math.round(process.uptime())}s] ${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + String(extra).slice(0, 300) : ''}`; results.push(line); console.log(line); };

const root = join(dir, 'pl-root'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const outDir = join(dir, 'pl-out'); rmSync(outDir, { recursive: true, force: true });
const cfg = join(dir, 'config-pl'); rmSync(cfg, { recursive: true, force: true }); mkdirSync(join(cfg, 'Magpie'), { recursive: true });
writeFileSync(join(cfg, 'Magpie', 'settings.json'), JSON.stringify({
  autosaveDir: root, ocrEnabled: false, copyOnCapture: false, openEditorAfterCapture: false, repeatHotkey: '',
  hotkeys: { region: '', window: '', full: '', scroll: '', video: '' },
  pipelines: [
    { id: 'docs', name: 'Docs', mode: 'full', delaySec: 0, tags: ['docs'], reuseRegion: false, hotkey: '',
      process: [{ type: 'resize', maxWidth: 400, maxHeight: 0 }, { type: 'border', width: 4, color: '#ff0000' }],
      outputs: [{ type: 'save', folder: outDir, format: 'jpg', quality: 80, pattern: 'shot {w}x{h}' }, { type: 'save', folder: outDir, format: 'png', quality: 90, pattern: '{pipeline} {mode}' }, { type: 'copyPath' }] },
    { id: 'area', name: 'Area', mode: 'region', delaySec: 0, tags: [], reuseRegion: true, hotkey: '', process: [],
      outputs: [{ type: 'save', folder: outDir, format: 'png', quality: 90, pattern: 'area' }] },
  ],
}));
const desktopPng = join(dir, 'desktop.png');
if (!existsSync(desktopPng)) writeFileSync(desktopPng, unzipSync(readFileSync(join(dir, 'test.magpie')))['original.png']);
const desktop = decode(readFileSync(desktopPng));
const env = { ...process.env, MAGPIE_FAKE_CAPTURE: desktopPng, XDG_CONFIG_HOME: cfg, ELECTRON_ENABLE_LOGGING: '1' };
const run = (args) => spawn(electron, ['.', '--no-sandbox', ...args], { cwd: appDir, env });
const main = run([`--remote-debugging-port=${PORT}`, '--hidden']);
main.stdout.on('data', (x) => (out += x)); main.stderr.on('data', (x) => (out += x));

async function targets() { try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; } }
async function until(fn, ms = 12000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(150); } return null; }
class Cdp {
  constructor(url) { this.ws = new WebSocket(url); this.id = 0; this.pending = new Map(); this.events = []; this.ready = new Promise((r) => this.ws.addEventListener('open', r));
    this.ws.addEventListener('message', (m) => { const msg = JSON.parse(m.data); if (msg.id && this.pending.has(msg.id)) { this.pending.get(msg.id)(msg); this.pending.delete(msg.id); } else this.events.push(msg); }); }
  async send(method, params = {}) { await this.ready; const id = ++this.id; this.ws.send(JSON.stringify({ id, method, params })); const msg = await new Promise((r) => this.pending.set(id, r)); if (msg.error) throw new Error(method + ': ' + msg.error.message); return msg.result; }
  async eval(expr) { const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval failed'); return r.result.value; }
  async shot(file) { const r = await this.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(file, Buffer.from(r.data, 'base64')); }
  async drag(x0, y0, x1, y1) {
    await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 8; i++) await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, button: 'left', buttons: 1 });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 }); }
  enter() { return this.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }).catch(() => {}); }
  errors() { return this.events.filter((e) => e.method === 'Runtime.exceptionThrown' || (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error')).map((e) => JSON.stringify(e.params.exceptionDetails?.exception?.description ?? e.params.args?.map((a) => a.value ?? a.description)).slice(0, 300)); }
}
/** The overlay page that has a capture in it (a warm, idle one has no toolbar). */
async function activeOverlay() {
  return until(async () => {
    for (const t of (await targets()).filter((x) => x.url.includes('/overlay/'))) {
      const c = new Cdp(t.webSocketDebuggerUrl);
      try { await c.send('Runtime.enable'); if (await c.eval(`!!document.querySelector('.modebar')`)) return c; } catch { /* closing */ }
      c.ws.close();
    }
    return null;
  });
}
const files = () => (existsSync(outDir) ? readdirSync(outDir).sort() : []);
const projects = () => { const res = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : f.endsWith('.magpie') && res.push(p); } }; walk(root); return res; };
const done = () => (out.match(/\[capture\] \w+ done in/g) ?? []).length;
const painted = () => (out.match(/overlay painted in/g) ?? []).length;
async function capture(args) { const n = done(); run(args); return n; }
const settled = (n) => until(() => done() > n);

let code = 0;
try {
  await until(async () => (await targets()).some((t) => t.url.includes('/overlay/')), 20000); // warm overlay is up
  await sleep(500);

  // 1. A full-screen pipeline: resize + border, two files, tagged library copy, no editor.
  await settled(await capture(['--pipeline=Docs']));
  const scaledH = Math.round((desktop.h * 400) / desktop.w) + 8;
  const jpg = `shot 408x${scaledH}.jpg`;
  check('JPEG saved under its pattern, at the processed size', files().includes(jpg) && statSync(join(outDir, jpg)).size > 500, files().join(' | '));
  const pngName = 'Docs full.png';
  const exported = files().includes(pngName) ? decode(readFileSync(join(outDir, pngName))) : null;
  check('PNG saved, resized to 400 wide plus a 4 px border', !!exported && exported.w === 408 && exported.h === scaledH, exported ? `${exported.w}×${exported.h}` : 'missing');
  const px = (img, x, y) => [...img.data.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 3)];
  check('border is the chosen colour, on every side', !!exported && [[0, 0], [407, 0], [0, scaledH - 1], [3, 3], [404, scaledH - 4]].every(([x, y]) => px(exported, x, y).join() === '255,0,0'), exported ? String(px(exported, 0, 0)) : '');
  check('pixels inside the border are the image, not the border', !!exported && px(exported, 4, 4).join() !== '255,0,0', exported ? String(px(exported, 4, 4)) : '');
  const first = projects();
  const zip = first[0] ? unzipSync(readFileSync(first[0])) : null;
  const manifest = zip ? JSON.parse(strFromU8(zip['manifest.json'])) : {};
  const kept = zip ? decode(Buffer.from(zip['original.png'])) : null;
  check('library keeps the original, untouched and tagged', first.length === 1 && kept?.w === desktop.w && kept?.h === desktop.h && (manifest.tags ?? []).includes('docs'), `${kept?.w}×${kept?.h} tags=${JSON.stringify(manifest.tags)}`);
  check('no editor opened', !(await targets()).some((t) => t.url.includes('/app/')));

  // 2. Repeat runs the same pipeline again.
  await settled(await capture(['--repeat']));
  check('Repeat runs the last pipeline again', files().includes('Docs full (2).png') && projects().length === 2, files().join(' | '));

  // 3. A region pipeline through the overlay, then Repeat with the same region and no overlay.
  let n = await capture(['--pipeline=Area']);
  let ov = await activeOverlay();
  const vw = await ov.eval(`({ w: innerWidth, h: innerHeight })`);
  const picker = await ov.eval(`[...document.querySelectorAll('.modebar .then option')].map((o) => o.textContent)`);
  check('overlay offers the pipelines, starting on the one that was run', picker.join() === 'Default,Docs,Area' && (await ov.eval(`document.querySelector('.modebar .then select').value`)) === 'area', picker.join());
  await ov.shot(join(dir, 'PL1-overlay-picker.png'));
  await ov.drag(vw.w * 0.2, vw.h * 0.3, vw.w * 0.5, vw.h * 0.6);
  void ov.enter();
  await settled(n);
  const area = files().includes('area.png') ? decode(readFileSync(join(outDir, 'area.png'))) : null;
  const wantW = Math.round(desktop.w * 0.3);
  check('region pipeline saves the selection', !!area && Math.abs(area.w - wantW) <= 3, area ? `${area.w}×${area.h} (want ~${wantW})` : files().join(' | '));
  const shown = painted();
  await settled(await capture(['--repeat']));
  const again = files().includes('area (2).png') ? decode(readFileSync(join(outDir, 'area (2).png'))) : null;
  check('Repeat takes the same region again', !!again && !!area && again.w === area.w && again.h === area.h && Buffer.compare(Buffer.from(again.data), Buffer.from(area.data)) === 0, again ? `${again.w}×${again.h}` : files().join(' | '));
  check('…without showing the overlay', painted() === shown, `${painted()} vs ${shown}`);

  // 4. Plain capture, pipeline chosen in the overlay.
  n = await capture(['--capture=region']);
  ov = await activeOverlay();
  const startsOn = await ov.eval(`document.querySelector('.modebar .then select').value`);
  await ov.eval(`(() => { const s = document.querySelector('.modebar .then select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'docs'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await sleep(150);
  await ov.drag(vw.w * 0.1, vw.h * 0.1, vw.w * 0.6, vw.h * 0.6);
  const ovErr = ov.errors();
  void ov.enter();
  await settled(n);
  check('a plain capture starts on Default; picking Docs in the overlay runs Docs', startsOn === 'default' && files().includes('Docs region.png'), `${startsOn} | ${files().join(' | ')}`);
  check('no overlay console errors', ovErr.length === 0, ovErr.join(' | '));

  // 5. Settings shows the editor.
  run(['--settings']);
  const st = await until(async () => (await targets()).find((t) => t.url.includes('/settings/')));
  const set = new Cdp(st.webSocketDebuggerUrl);
  await set.send('Runtime.enable'); await set.send('Page.enable');
  await sleep(1200);
  await set.eval(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === 'Capture')?.click()`);
  await sleep(600);
  await set.eval(`document.querySelector('#s-pipelines')?.scrollIntoView({ block: 'start' })`);
  await sleep(300);
  await set.shot(join(dir, 'PL2-settings-pipelines.png'));
  const cards = await set.eval(`document.querySelectorAll('.pipeline').length`);
  const summary = await set.eval(`document.querySelector('.pipeline .steps:last-child .steps-head .muted')?.textContent`);
  check('Settings lists both pipelines with their steps', cards === 2 && /Resize · Border · JPEG to pl-out · PNG to pl-out · Copy path/.test(summary ?? ''), `${cards} | ${summary}`);
  await set.eval(`[...document.querySelectorAll('.presets-foot button')].find((b) => b.textContent.includes('Add pipeline'))?.click()`);
  const added = await until(() => set.eval(`document.querySelectorAll('.pipeline').length === 3`));
  const saved = JSON.parse(readFileSync(join(cfg, 'Magpie', 'settings.json'), 'utf8'));
  check('Add pipeline writes a third one to settings', !!added && saved.pipelines.length === 3 && saved.lastPipelineId === 'docs', `${saved.pipelines.length} last=${saved.lastPipelineId}`);
  // 6. Hotkeys can be changed, moved between actions and cleared.
  const cfgNow = () => JSON.parse(readFileSync(join(cfg, 'Magpie', 'settings.json'), 'utf8'));
  const press = async (key, code, vk, modifiers = 0) => {
    await set.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, modifiers });
    await set.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const record = async (row) => {
    await set.eval(`document.getElementById(${JSON.stringify(row)})?.querySelector('.hk-keys')?.click()`);
    return until(() => set.eval(`!!document.getElementById(${JSON.stringify(row)})?.querySelector('.hk-keys.recording')`), 4000);
  };
  await set.eval(`[...document.querySelectorAll('button, a')].find((b) => b.textContent.trim() === 'Hotkeys')?.click()`);
  await sleep(500);
  const rec1 = await record('hk-repeat');
  await press('F9', 'F9', 120, 2 | 8); // Ctrl+Shift
  const bound = await until(() => cfgNow().repeatHotkey === 'Control+Shift+F9', 4000);
  const caps = await set.eval(`document.querySelector('#hk-repeat .hk-keys')?.textContent`);
  const live = await set.eval(`!document.querySelector('#hk-repeat .hk-fix')`);
  check('recording a hotkey for Repeat saves it', !!rec1 && !!bound, `${cfgNow().repeatHotkey} | caps=${caps} | registered=${live}`);
  await record('hk-region');
  await press('F9', 'F9', 120, 2 | 8);
  const moved = await until(() => cfgNow().hotkeys.region === 'Control+Shift+F9' && cfgNow().repeatHotkey === '', 4000);
  const toast = await until(() => set.eval(`[...document.querySelectorAll('[role=status], .toast')].map((t) => t.textContent).find((t) => /moved from/.test(t)) ?? null`), 2000);
  check('a key another action holds moves to the new one', !!moved && /Repeat last capture/.test(toast ?? ''), `region=${cfgNow().hotkeys.region} repeat="${cfgNow().repeatHotkey}" | ${toast}`);
  await record('hk-region');
  await press('Escape', 'Escape', 27);
  await sleep(300);
  check('Esc cancels without changing the key', cfgNow().hotkeys.region === 'Control+Shift+F9', cfgNow().hotkeys.region);
  await record('hk-region');
  await press('Backspace', 'Backspace', 8);
  const cleared = await until(() => cfgNow().hotkeys.region === '', 4000);
  check('Backspace clears a hotkey', !!cleared, `"${cfgNow().hotkeys.region}"`);
  await set.shot(join(dir, 'PL3-settings-hotkeys.png'));
  const setErr = set.errors();
  check('no settings console errors', setErr.length === 0, setErr.join(' | '));
} catch (err) {
  code = 1;
  console.error(String(err?.stack ?? err));
  console.error(out.split('\n').filter((l) => /capture|pipeline|rror/i.test(l)).slice(-15).join('\n'));
} finally {
  writeFileSync(join(dir, 'electron-pl.log'), out);
  const passed = results.filter((r) => r.includes('PASS')).length;
  console.log(`-- ${passed}/${results.length} passed`);
  if (passed !== results.length) code = 1;
  main.kill();
  await sleep(300);
  process.exit(code);
}
