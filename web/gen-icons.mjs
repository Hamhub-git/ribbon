// Zero-dependency RGBA PNG & ICO generator for Ribbon (Tauri desktop + PWA + OG).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}
function encodePng(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}
function encodeIco(png32, size) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const entry = Buffer.alloc(16);
  entry[0] = size === 256 ? 0 : size;
  entry[1] = size === 256 ? 0 : size;
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png32.length, 8);
  entry.writeUInt32LE(22, 12);
  return Buffer.concat([header, entry, png32]);
}

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded square & a minimalist geometric bow/ribbon emblem
function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const inv = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const ux = (x + 0.5) * inv;
      const uy = (y + 0.5) * inv;
      const px = ux * 2 - 1;
      const py = uy * 2 - 1;

      // Squircle mask
      const qx = Math.abs(px) - 0.62;
      const qy = Math.abs(py) - 0.62;
      const sdBox = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.34;
      const bgAlpha = 1 - smoothstep(-inv * 2.2, inv * 2.2, sdBox);

      // Rose-to-violet luminous gradient background
      const t = clamp(ux * 0.58 + uy * 0.52 - 0.04, 0, 1);
      let r = 247 + (152 - 247) * t;
      let g = 88 + (62 - 88) * t;
      let b = 152 + (236 - 152) * t;
      const glow = Math.exp(-((ux - 0.28) ** 2 + (uy - 0.22) ** 2) * 3.8);
      r = clamp(r + glow * 45, 0, 255);
      g = clamp(g + glow * 35, 0, 255);
      b = clamp(b + glow * 40, 0, 255);

      // Stylized white silk bow (lemniscate / two tilted loops + knot + two tails)
      const by = py + 0.06;
      const ax = Math.abs(px);
      // Left/right bow wing (soft ellipse shifted outward and angled)
      const wx = (ax - 0.29) / 0.31;
      const wy = (by - (ax - 0.29) * -0.18) / (0.12 + ax * 0.26);
      const wing = 1 - smoothstep(0.86, 1.0, Math.hypot(wx, wy));
      // Inner cutout for airy ribbon feel
      const cut = 1 - smoothstep(0.32, 0.44, Math.hypot((ax - 0.33) / 0.24, by / 0.14));
      // Center knot
      const knot = 1 - smoothstep(0.11, 0.145, Math.hypot(px, by));
      // Two delicate ribbon tails
      const tx = ax - 0.09 - Math.max(0, by - 0.04) * 0.48;
      const inTailY = by > 0.05 && by < 0.48 ? 1 : 0;
      const tail = inTailY * (1 - smoothstep(0.055, 0.085, Math.abs(tx)));

      const glyph = clamp(Math.max(wing * (1 - cut * 0.85), knot, tail), 0, 1);
      const fr = r + (255 - r) * glyph;
      const fg = g + (252 - g) * glyph;
      const fb = b + (255 - b) * glyph;

      const idx = (y * size + x) * 4;
      buf[idx] = fr | 0;
      buf[idx + 1] = fg | 0;
      buf[idx + 2] = fb | 0;
      buf[idx + 3] = (bgAlpha * 255) | 0;
    }
  }
  return encodePng(size, size, buf);
}

export function ensureIcons(rootDir) {
  const tauriIcons = path.join(rootDir, 'src-tauri', 'icons');
  fs.mkdirSync(tauriIcons, { recursive: true });
  const p32 = renderIcon(32);
  const p128 = renderIcon(128);
  const p256 = renderIcon(256);
  fs.writeFileSync(path.join(tauriIcons, '32x32.png'), p32);
  fs.writeFileSync(path.join(tauriIcons, '128x128.png'), p128);
  fs.writeFileSync(path.join(tauriIcons, 'icon.png'), p256);
  fs.writeFileSync(path.join(tauriIcons, 'icon.ico'), encodeIco(p32, 32));
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('gen-icons.mjs')) {
  ensureIcons(process.cwd());
  console.log('Generated src-tauri/icons/{32x32.png,128x128.png,icon.png,icon.ico}');
}
