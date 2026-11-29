// Regenerates every icon in resources/icons/ with no image dependencies:
//   magpie.svg, magpie-16.svg, magpie-symbolic.svg   source drawings
//   icon.png, 16x16.png … 512x512.png                 app icon (Linux PNG set, window icon)
//   icon.ico                                          Windows app icon (PNG-in-ICO, 16–256)
//   tray.png, tray@2x.png                             colored tray icon (Windows)
//   tray-symbolic.png, tray-symbolic@2x.png           white tray icon (Linux top bar)
//
// Mark: a lowercase m inside four crop corners, ink #06201E on a teal #2FA3A0 tile.
// Two drawings: a 32-grid one for 24 px and up, and a pixel-fit 16-grid one for
// 16 px (and its 2x). Both are defined once as primitives below; the SVGs are
// written from the same data the rasterizer draws, so they cannot drift.
//
// Rasterizer: each pixel is supersampled on an 8×8 grid (16×16 below 64 px);
// a sample is ink if it falls inside any stroke primitive (straight segments with
// butt/square/round ends, circular arcs), else tile if inside the rounded rect.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'resources', 'icons');
mkdirSync(out, { recursive: true });

const TEAL = '#2FA3A0';
const INK = '#06201E';
const WHITE = '#FFFFFF';

// ---- drawings ---------------------------------------------------------------
// line: polyline; caps 'round' | 'square' | 'butt'; joins 'round' | 'miter' (right angles only).
// arc: circular arc from (x0,y) to (x1,y) through the top (SVG sweep-flag 1), centre on y.

/** 32 grid: corners 2.4, m 2.6, tile radius 7. */
const MARK_32 = {
  view: 32,
  rx: 7,
  strokes: [
    ...[
      [[6, 11], [6, 6], [11, 6]],
      [[21, 6], [26, 6], [26, 11]],
      [[26, 21], [26, 26], [21, 26]],
      [[11, 26], [6, 26], [6, 21]],
    ].map((pts) => ({ kind: 'line', pts, w: 2.4, cap: 'round', join: 'round' })),
    { kind: 'line', pts: [[10.5, 20], [10.5, 12]], w: 2.6, cap: 'round', join: 'round' },
    { kind: 'arc', x0: 10.5, x1: 16, y: 14.75, w: 2.6, cap: 'round' },
    { kind: 'line', pts: [[16, 14.75], [16, 20]], w: 2.6, cap: 'round', join: 'round' },
    { kind: 'arc', x0: 16, x1: 21.5, y: 14.75, w: 2.6, cap: 'round' },
    { kind: 'line', pts: [[21.5, 14.75], [21.5, 20]], w: 2.6, cap: 'round', join: 'round' },
  ],
};

/**
 * 16 grid, pixel-fit: every edge lands on a pixel edge at 16 px (and 32 px).
 * Corners are 1 px on half-pixel centres with 3 px arms (cols/rows 3–5, 10–12).
 * At 16 px a 1 px arch is just mush, so the m is drawn the way pixel fonts draw
 * it: a 7×4 px glyph with 1 px stems, 2 px counters and notched shoulders
 * (cols 5–11, rows 6–9; half a pixel right of centre, unavoidable for three
 * odd-width stems on an even grid). Butt caps + miter joins keep it square.
 */
const MARK_16 = {
  view: 16,
  rx: 3.5,
  strokes: [
    ...[
      [[3.5, 5.5], [3.5, 3.5], [5.5, 3.5]],
      [[10.5, 3.5], [12.5, 3.5], [12.5, 5.5]],
      [[12.5, 10.5], [12.5, 12.5], [10.5, 12.5]],
      [[5.5, 12.5], [3.5, 12.5], [3.5, 10.5]],
    ].map((pts) => ({ kind: 'line', pts, w: 1, cap: 'square', join: 'miter' })),
    ...[
      [[5.5, 10], [5.5, 6.5], [8, 6.5]], // left stem + first shoulder
      [[8.5, 7], [8.5, 10]], // middle stem
      [[9, 6.5], [11, 6.5]], // second shoulder
      [[11.5, 7], [11.5, 10]], // right stem
    ].map((pts) => ({ kind: 'line', pts, w: 1, cap: 'butt', join: 'miter' })),
  ],
};

// ---- SVG output -------------------------------------------------------------

const n = (v) => String(+v.toFixed(3));
function pathData(s) {
  if (s.kind === 'line') return s.pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('');
  const r = (s.x1 - s.x0) / 2;
  return `M${n(s.x0)} ${n(s.y)}A${n(r)} ${n(r)} 0 0 1 ${n(s.x1)} ${n(s.y)}`;
}
function svg(d, { tile = true, ink = INK } = {}) {
  const lines = [`<svg xmlns="http://www.w3.org/2000/svg" width="${d.view}" height="${d.view}" viewBox="0 0 ${d.view} ${d.view}">`];
  if (tile) lines.push(`  <rect width="${d.view}" height="${d.view}" rx="${d.rx}" fill="${TEAL}"/>`);
  for (const s of d.strokes) {
    const join = s.join === 'miter' ? 'miter' : 'round';
    lines.push(
      `  <path d="${pathData(s)}" fill="none" stroke="${ink}" stroke-width="${s.w}" stroke-linecap="${s.cap}" stroke-linejoin="${join}"/>`,
    );
  }
  lines.push('</svg>', '');
  return lines.join('\n');
}

// ---- rasterizer -------------------------------------------------------------

/** Is (x,y) inside stroke s (drawing units)? */
function inStroke(s, x, y) {
  const hw = s.w / 2;
  if (s.kind === 'arc') {
    const r = (s.x1 - s.x0) / 2;
    const cx = s.x0 + r;
    const d = Math.hypot(x - cx, y - s.y);
    if (y <= s.y) return Math.abs(d - r) <= hw;
    if (s.cap === 'round') return Math.hypot(x - s.x0, y - s.y) <= hw || Math.hypot(x - s.x1, y - s.y) <= hw;
    return false;
  }
  for (let i = 0; i + 1 < s.pts.length; i++) {
    const [ax, ay] = s.pts[i];
    const [bx, by] = s.pts[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    const t = (x - ax) * ux + (y - ay) * uy;
    const p = Math.abs(-(x - ax) * uy + (y - ay) * ux);
    const startEnd = i === 0 ? s.cap : s.join;
    const endEnd = i + 2 === s.pts.length ? s.cap : s.join;
    const ext = (e) => (e === 'square' || e === 'miter' ? hw : 0);
    if (p <= hw && t >= -ext(startEnd) && t <= len + ext(endEnd)) return true;
    if (startEnd === 'round' && Math.hypot(x - ax, y - ay) <= hw) return true;
    if (endEnd === 'round' && Math.hypot(x - bx, y - by) <= hw) return true;
  }
  return false;
}

function inRoundRect(x, y, size, r) {
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  return x >= 0 && y >= 0 && x <= size && y <= size && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** RGBA buffer of drawing d at size px. */
function rasterize(d, size, { tile = true, ink = INK } = {}) {
  const ss = size < 64 ? 16 : 8;
  const k = d.view / size;
  const inkC = rgb(ink);
  const tileC = rgb(TEAL);
  const buf = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = (px + (sx + 0.5) / ss) * k;
          const y = (py + (sy + 0.5) / ss) * k;
          let c = null;
          if (d.strokes.some((s) => inStroke(s, x, y))) c = inkC;
          else if (tile && inRoundRect(x, y, d.view, d.rx)) c = tileC;
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a++;
          }
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        buf[i] = Math.round(r / a);
        buf[i + 1] = Math.round(g / a);
        buf[i + 2] = Math.round(b / a);
      }
      buf[i + 3] = Math.round((255 * a) / (ss * ss));
    }
  }
  return buf;
}

// ---- PNG / ICO encoders -----------------------------------------------------

const crcTable = Array.from({ length: 256 }, (_, c) => {
  for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
/** ICO with PNG-compressed entries (Vista+). */
function ico(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach(({ size, data }, i) => {
    const o = i * 16;
    dir[o] = size >= 256 ? 0 : size;
    dir[o + 1] = size >= 256 ? 0 : size;
    dir.writeUInt16LE(1, o + 4); // planes
    dir.writeUInt16LE(32, o + 6); // bpp
    dir.writeUInt32LE(data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += data.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.data)]);
}

// ---- outputs ----------------------------------------------------------------

/** App icon: the pixel-fit drawing at 16 px, the 32 grid from 24 px up. */
const appIcon = (size) => png(size, rasterize(size < 24 ? MARK_16 : MARK_32, size));
const write = (name, data) => writeFileSync(join(out, name), data);

write('magpie.svg', svg(MARK_32));
write('magpie-16.svg', svg(MARK_16));
write('magpie-symbolic.svg', svg(MARK_16, { tile: false, ink: WHITE }));

const pngs = new Map();
for (const s of [16, 24, 32, 48, 64, 128, 256, 512]) {
  pngs.set(s, appIcon(s));
  write(`${s}x${s}.png`, pngs.get(s));
}
write('icon.png', pngs.get(512));
write('icon.ico', ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: pngs.get(size) }))));

// Tray: the 16 drawing at 1x and 2x (pixel-fit at both).
write('tray.png', png(16, rasterize(MARK_16, 16)));
write('tray@2x.png', png(32, rasterize(MARK_16, 32)));
write('tray-symbolic.png', png(16, rasterize(MARK_16, 16, { tile: false, ink: WHITE })));
write('tray-symbolic@2x.png', png(32, rasterize(MARK_16, 32, { tile: false, ink: WHITE })));

console.log('icons written to', out);
