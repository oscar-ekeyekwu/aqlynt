#!/usr/bin/env node
// Generates the placeholder Aqlynt application icon (build/icon.png, 1024×1024 RGBA).
// Pure Node: a tiny PNG encoder (zlib + CRC32) and an anti-aliased geometric "A" mark.
// electron-builder derives .ico/.icns/Linux icon sizes from this single PNG.
//
// Usage: node scripts/generate-icon.mjs [outputPath] [size]

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const out = resolve(process.argv[2] ?? 'build/icon.png');
const SIZE = Number.parseInt(process.argv[3] ?? '1024', 10);
if (!Number.isInteger(SIZE) || SIZE < 16 || SIZE > 4096) {
  console.error(`Invalid size: ${process.argv[3]}`);
  process.exit(2);
}

// ── Geometry (unit square, y grows downwards) ──────────────────────────────
const CORNER = 0.22; // squircle-ish corner radius of the tile
const MARGIN = 0.0; // tile fills the canvas; OS masks add their own padding

function insideRoundedRect(x, y, r) {
  const cx = Math.min(Math.max(x, r), 1 - r);
  const cy = Math.min(Math.max(y, r), 1 - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

// Distance from point P to segment AB.
function distToSegment(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby)));
  const qx = ax + t * abx;
  const qy = ay + t * aby;
  return Math.hypot(px - qx, py - qy);
}

// The "A": two strokes meeting at the apex, a crossbar, and an accent node at the apex.
const APEX = [0.5, 0.2];
const LEFT_FOOT = [0.25, 0.8];
const RIGHT_FOOT = [0.75, 0.8];
const STROKE = 0.065;
const BAR_Y = 0.6;
const barX = (y, foot) => APEX[0] + ((foot[0] - APEX[0]) * (y - APEX[1])) / (foot[1] - APEX[1]);
const BAR = [barX(BAR_Y, LEFT_FOOT), BAR_Y, barX(BAR_Y, RIGHT_FOOT), BAR_Y];
const NODE_R = 0.075;

function sample(x, y) {
  if (!insideRoundedRect((x - MARGIN) / (1 - 2 * MARGIN), (y - MARGIN) / (1 - 2 * MARGIN), CORNER)) {
    return null; // transparent
  }
  // Background: diagonal gradient deep indigo → teal.
  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let r = 24 + (18 - 24) * t;
  let g = 28 + (94 - 28) * t;
  let b = 74 + (120 - 74) * t;

  const dStrokes = Math.min(
    distToSegment(x, y, APEX[0], APEX[1], LEFT_FOOT[0], LEFT_FOOT[1]),
    distToSegment(x, y, APEX[0], APEX[1], RIGHT_FOOT[0], RIGHT_FOOT[1]),
    distToSegment(x, y, BAR[0], BAR[1], BAR[2], BAR[3]),
  );
  if (dStrokes <= STROKE / 2) {
    r = 244;
    g = 246;
    b = 250;
  }
  // Accent node (an "agent" joining the graph) at the apex.
  if (Math.hypot(x - APEX[0], y - APEX[1]) <= NODE_R) {
    r = 255;
    g = 184;
    b = 77;
  }
  return [r, g, b];
}

// ── Rasterise with 4×4 supersampling ───────────────────────────────────────
const SS = 4;
const stride = SIZE * 4 + 1; // filter byte per row
const raw = Buffer.alloc(stride * SIZE);
for (let py = 0; py < SIZE; py++) {
  raw[py * stride] = 0; // filter: none
  for (let px = 0; px < SIZE; px++) {
    let ar = 0;
    let ag = 0;
    let ab = 0;
    let coverage = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const c = sample((px + (sx + 0.5) / SS) / SIZE, (py + (sy + 0.5) / SS) / SIZE);
        if (c) {
          ar += c[0];
          ag += c[1];
          ab += c[2];
          coverage++;
        }
      }
    }
    const o = py * stride + 1 + px * 4;
    if (coverage > 0) {
      raw[o] = Math.round(ar / coverage);
      raw[o + 1] = Math.round(ag / coverage);
      raw[o + 2] = Math.round(ab / coverage);
      raw[o + 3] = Math.round((255 * coverage) / (SS * SS));
    }
  }
}

// ── PNG encoding ───────────────────────────────────────────────────────────
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([len, typeAndData, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // colour type RGBA
ihdr[10] = 0; // compression
ihdr[11] = 0; // filter
ihdr[12] = 0; // interlace

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png);
console.log(`Wrote ${out} (${SIZE}x${SIZE}, ${png.length} bytes)`);
