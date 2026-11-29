// Capture latency: how long from "capture requested" to the frozen frame on screen.
// Usage: node drive-perf.mjs <appDir> <smokeDir> [runs=8] [width=3840] [height=2160]
// Uses the fake provider with a desktop-sized PNG, so it times Magpie's own
// pipeline (window, IPC, decode, paint), not the OS screen grab.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { encode } from './png.mjs';
const [appDir, dir, runsArg, wArg, hArg] = process.argv.slice(2);
const RUNS = Number(runsArg ?? 8);
const W = Number(wArg ?? 3840);
const H = Number(hArg ?? 2160);
const require = createRequire(join(appDir, 'package.json'));
const electron = require('electron');
const PORT = 9337;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A desktop-like image: flat panels, text-ish noise bands and a gradient, so PNG
// work is realistic (neither all-flat nor pure noise).
const rgba = new Uint8Array(W * H * 4);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) >>> 16) & 255;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const panel = ((x >> 9) + (y >> 8)) & 3;
    const texty = panel === 1 && (y & 31) < 14 && (x & 7) < 5 && rnd() > 120;
    const v = texty ? 30 : panel === 0 ? 245 : panel === 1 ? 252 : panel === 2 ? 40 + ((x * 180) / W) : 220 - (rnd() & 7);
    rgba[i] = v; rgba[i + 1] = panel === 2 ? v * 0.8 : v; rgba[i + 2] = panel === 3 ? v * 0.9 : v; rgba[i + 3] = 255;
  }
}
mkdirSync(dir, { recursive: true });
const desktop = join(dir, `perf-desktop-${W}x${H}.png`);
writeFileSync(desktop, encode(W, H, rgba));
const picDir = join(dir, 'perf-pictures'); rmSync(picDir, { recursive: true, force: true }); mkdirSync(picDir, { recursive: true });
const env = { ...process.env, MAGPIE_FAKE_CAPTURE: desktop, ELECTRON_ENABLE_LOGGING: '1', XDG_CONFIG_HOME: join(dir, 'perf-config'), HOME_PICTURES: picDir };
rmSync(env.XDG_CONFIG_HOME, { recursive: true, force: true });

let out = '';
const run = (args) => spawn(electron, ['.', '--no-sandbox', ...args], { cwd: appDir, env });
const main = run([`--remote-debugging-port=${PORT}`, '--hidden']);
main.stdout.on('data', (d) => (out += d));
main.stderr.on('data', (d) => (out += d));

async function targets() { try { return await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); } catch { return []; } }
const count = (re) => (out.match(re) ?? []).length;
async function until(fn, ms = 20000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(50); } return false; }

const stats = (a) => { const s = [...a].sort((x, y) => x - y); return { min: s[0], median: s[Math.floor(s.length / 2)], max: s[s.length - 1] }; };
let code = 0;
try {
  await until(async () => (await targets()).length > 0 || /\[library\] scan/.test(out));
  await sleep(2500); // let startup work (index, OCR init, any pre-warming) settle
  for (let i = 0; i < RUNS; i++) {
    const before = count(/overlay painted in/g);
    run(['--capture=region']);
    if (!(await until(() => count(/overlay painted in/g) > before))) throw new Error(`run ${i + 1}: overlay never painted`);
    // Cancel with Escape, over CDP, on whichever overlay page is showing.
    const t = (await targets()).filter((x) => x.url.includes('/overlay/'));
    for (const page of t) {
      const ws = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((r) => ws.addEventListener('open', r));
      ws.send(JSON.stringify({ id: 1, method: 'Input.dispatchKeyEvent', params: { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 } }));
      await sleep(100);
      ws.close();
    }
    const doneBefore = count(/\[capture\] region done/g);
    await until(() => count(/\[capture\] region done/g) >= i + 1 || count(/\[capture\] region done/g) > doneBefore, 5000);
    await sleep(1200); // idle gap, as between real captures
  }
  const grabbed = [...out.matchAll(/\[capture\] grabbed in (\d+) ms/g)].map((m) => Number(m[1]));
  const painted = [...out.matchAll(/overlay painted in (\d+) ms/g)].map((m) => Number(m[1]));
  console.log(`desktop ${W}×${H}, ${painted.length} runs`);
  console.log(`grab (fake: read file)   ${JSON.stringify(stats(grabbed))}  all=${grabbed.join(',')}`);
  console.log(`request → frame on screen ${JSON.stringify(stats(painted))}  all=${painted.join(',')}`);
} catch (err) {
  code = 1;
  console.error(String(err));
  console.error(out.split('\n').filter((l) => /capture|overlay|rror/.test(l)).slice(-20).join('\n'));
} finally {
  main.kill();
  await sleep(300);
  process.exit(code);
}
