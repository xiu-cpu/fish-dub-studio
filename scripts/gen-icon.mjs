// Zero-dependency PNG (256x256) & ICO generator for FishDub Studio desktop icon

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'build');
fs.mkdirSync(BUILD_DIR, { recursive: true });

const W = 256;
const H = 256;

// Helper: rounded rect signed distance
function roundedRectAlpha(x, y, rx, ry, rw, rh, rad) {
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const dx = Math.abs(x - cx) - (rw / 2 - rad);
  const dy = Math.abs(y - cy) - (rh / 2 - rad);
  const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - rad;
  // Anti-aliased edge
  return Math.max(0, Math.min(1, 0.5 - dist));
}

const raw = Buffer.alloc((W * 4 + 1) * H);

// 5 acoustic waveform bars (centered cleanly inside 256x256 icon)
const bars = [
  { x: 56, h: 52 },
  { x: 88, h: 112 },
  { x: 120, h: 156 },
  { x: 152, h: 96 },
  { x: 184, h: 48 },
];

for (let y = 0; y < H; y++) {
  const rowOff = y * (W * 4 + 1);
  raw[rowOff] = 0; // filter none
  for (let x = 0; x < W; x++) {
    const px = rowOff + 1 + x * 4;
    const bgAlpha = roundedRectAlpha(x + 0.5, y + 0.5, 10, 10, 236, 236, 56);
    if (bgAlpha <= 0) {
      raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
      continue;
    }

    // Diagonal sky-cyan (#0ea5e9) to indigo (#4f46e5) gradient
    const t = Math.max(0, Math.min(1, (x * 0.55 + y * 0.45) / W));
    let r = Math.round(14 + (79 - 14) * t);
    let g = Math.round(165 + (70 - 165) * t);
    let b = Math.round(233 + (229 - 233) * t);

    // Subtle top sheen
    const sheen = Math.max(0, 1 - y / 140) * 0.14;
    r = Math.min(255, Math.round(r + (255 - r) * sheen));
    g = Math.min(255, Math.round(g + (255 - g) * sheen));
    b = Math.min(255, Math.round(b + (255 - b) * sheen));

    // Composite white acoustic bars
    let barAlpha = 0;
    for (const bar of bars) {
      const a = roundedRectAlpha(x + 0.5, y + 0.5, bar.x, (H - bar.h) / 2, 18, bar.h, 9);
      if (a > barAlpha) barAlpha = a;
    }

    r = Math.round(r * (1 - barAlpha) + 255 * barAlpha);
    g = Math.round(g * (1 - barAlpha) + 255 * barAlpha);
    b = Math.round(b * (1 - barAlpha) + 255 * barAlpha);

    raw[px] = r;
    raw[px + 1] = g;
    raw[px + 2] = b;
    raw[px + 3] = Math.round(bgAlpha * 255);
  }
}

// Encode valid PNG
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const idat = zlib.deflateSync(raw, { level: 9 });
const pngBuf = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', idat),
  pngChunk('IEND', Buffer.alloc(0)),
]);

const pngPath = path.join(BUILD_DIR, 'icon.png');
fs.writeFileSync(pngPath, pngBuf);

// Wrap 256x256 PNG inside standard ICO container (modern Windows & electron-builder native format)
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // icon type
icoHeader.writeUInt16LE(1, 4); // 1 image

const icoEntry = Buffer.alloc(16);
icoEntry[0] = 0; // 0 means 256px
icoEntry[1] = 0; // 0 means 256px
icoEntry[2] = 0;
icoEntry[3] = 0;
icoEntry.writeUInt16LE(1, 4);  // planes
icoEntry.writeUInt16LE(32, 6); // bpp
icoEntry.writeUInt32LE(pngBuf.length, 8);
icoEntry.writeUInt32LE(22, 12); // offset = 6 + 16

const icoBuf = Buffer.concat([icoHeader, icoEntry, pngBuf]);
const icoPath = path.join(BUILD_DIR, 'icon.ico');
fs.writeFileSync(icoPath, icoBuf);

console.log('ICONS_READY:', { pngBytes: pngBuf.length, icoBytes: icoBuf.length });
