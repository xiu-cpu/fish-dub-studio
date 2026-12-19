// Zero-dependency PNG (512x512) & Windows ICO (256x256) generator for FishDub Studio

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '..', 'build');
fs.mkdirSync(BUILD_DIR, { recursive: true });

function roundedRectAlpha(x, y, rx, ry, rw, rh, rad) {
  const cx = rx + rw / 2;
  const cy = ry + rh / 2;
  const dx = Math.abs(x - cx) - (rw / 2 - rad);
  const dy = Math.abs(y - cy) - (rh / 2 - rad);
  const dist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - rad;
  return Math.max(0, Math.min(1, 0.5 - dist));
}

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

function renderIconPng(size) {
  const s = size / 256;
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const bars = [
    { x: 56 * s, h: 52 * s },
    { x: 88 * s, h: 112 * s },
    { x: 120 * s, h: 156 * s },
    { x: 152 * s, h: 96 * s },
    { x: 184 * s, h: 48 * s },
  ];

  for (let y = 0; y < size; y++) {
    const rowOff = y * (size * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      const bgAlpha = roundedRectAlpha(x + 0.5, y + 0.5, 10 * s, 10 * s, 236 * s, 236 * s, 56 * s);
      if (bgAlpha <= 0) {
        raw[px] = 0; raw[px + 1] = 0; raw[px + 2] = 0; raw[px + 3] = 0;
        continue;
      }

      const t = Math.max(0, Math.min(1, (x * 0.55 + y * 0.45) / size));
      let r = Math.round(14 + (79 - 14) * t);
      let g = Math.round(165 + (70 - 165) * t);
      let b = Math.round(233 + (229 - 233) * t);

      const sheen = Math.max(0, 1 - y / (140 * s)) * 0.14;
      r = Math.min(255, Math.round(r + (255 - r) * sheen));
      g = Math.min(255, Math.round(g + (255 - g) * sheen));
      b = Math.min(255, Math.round(b + (255 - b) * sheen));

      let barAlpha = 0;
      for (const bar of bars) {
        const a = roundedRectAlpha(x + 0.5, y + 0.5, bar.x, (size - bar.h) / 2, 18 * s, bar.h, 9 * s);
        if (a > barAlpha) barAlpha = a;
      }

      raw[px] = Math.round(r * (1 - barAlpha) + 255 * barAlpha);
      raw[px + 1] = Math.round(g * (1 - barAlpha) + 255 * barAlpha);
      raw[px + 2] = Math.round(b * (1 - barAlpha) + 255 * barAlpha);
      raw[px + 3] = Math.round(bgAlpha * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const png512 = renderIconPng(512);
const png256 = renderIconPng(256);

fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), png512);

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);

const icoEntry = Buffer.alloc(16);
icoEntry[0] = 0; // 256px
icoEntry[1] = 0;
icoEntry[2] = 0;
icoEntry[3] = 0;
icoEntry.writeUInt16LE(1, 4);
icoEntry.writeUInt16LE(32, 6);
icoEntry.writeUInt32LE(png256.length, 8);
icoEntry.writeUInt32LE(22, 12);

const icoBuf = Buffer.concat([icoHeader, icoEntry, png256]);
fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), icoBuf);

console.log('ICONS_READY:', { png512Bytes: png512.length, ico256Bytes: icoBuf.length });
