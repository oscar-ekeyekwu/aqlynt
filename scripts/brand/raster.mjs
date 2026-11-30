// Pure-Node rasteriser for the application icon: the keystone arch on a rounded graphite tile,
// sampled analytically from geometry.mjs, plus minimal PNG and ICO encoders. No dependencies.
import { deflateSync } from 'node:zlib';
import { archHit, archParts, COLORS } from './geometry.mjs';

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function insideRoundedRect(x, y, x0, y0, w, h, r) {
  if (x < x0 || y < y0 || x > x0 + w || y > y0 + h) return false;
  const cx = Math.min(Math.max(x, x0 + r), x0 + w - r);
  const cy = Math.min(Math.max(y, y0 + r), y0 + h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/**
 * Renders one square icon as straight-alpha RGBA.
 * tile: { inset, radius, edge } in pixels; symbol: { arch, height, offsetY } in pixels.
 */
export function renderIcon(size, { tile, symbol }, ss = 8) {
  const bg = hex(COLORS.graphite), edge = hex(COLORS.edge), arch = hex(COLORS.offWhite), key = hex(COLORS.lime);
  const b = archParts(symbol.arch).bounds;
  const s = symbol.height / b.h;
  const ox = size / 2 - (b.w * s) / 2 - b.x * s;
  const oy = size / 2 - symbol.height / 2 - b.y * s + (symbol.offsetY ?? 0);
  const tw = size - 2 * tile.inset;
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, bl = 0, n = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const x = px + (sx + 0.5) / ss, y = py + (sy + 0.5) / ss;
          if (!insideRoundedRect(x, y, tile.inset, tile.inset, tw, tw, tile.radius)) continue;
          let c = bg;
          if (tile.edge > 0 && !insideRoundedRect(x, y, tile.inset + tile.edge, tile.inset + tile.edge, tw - 2 * tile.edge, tw - 2 * tile.edge, tile.radius - tile.edge)) c = edge;
          const hit = archHit(symbol.arch, (x - ox) / s, (y - oy) / s);
          if (hit === 1) c = arch;
          else if (hit === 2) c = key;
          r += c[0]; g += c[1]; bl += c[2]; n++;
        }
      }
      const o = (py * size + px) * 4;
      if (n) {
        out[o] = Math.round(r / n);
        out[o + 1] = Math.round(g / n);
        out[o + 2] = Math.round(bl / n);
        out[o + 3] = Math.round((255 * n) / (ss * ss));
      }
    }
  }
  return out;
}

// ── PNG ─────────────────────────────────────────────────────────────────────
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
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

export function encodePng(rgba, size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) rgba.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── ICO ─────────────────────────────────────────────────────────────────────
// Entries below 256 px are classic 32-bit DIBs (read by every Windows tool, including the NSIS
// compiler); the 256 px entry is PNG-compressed, as Windows Vista and later expect.
function dib(rgba, size) {
  const header = Buffer.alloc(40);
  const maskRow = Math.ceil(size / 32) * 4;
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // colour rows + AND-mask rows
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4 + maskRow * size, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = ((size - 1 - y) * size + x) * 4, d = (y * size + x) * 4; // bottom-up, BGRA
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
    }
  }
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

export function encodeIco(images) {
  const dir = Buffer.alloc(6);
  dir.writeUInt16LE(1, 2); // type: icon
  dir.writeUInt16LE(images.length, 4);
  const entries = [], blobs = [];
  let offset = 6 + 16 * images.length;
  for (const { size, rgba } of images) {
    const blob = size >= 256 ? encodePng(rgba, size) : dib(rgba, size);
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size;
    e[1] = size >= 256 ? 0 : size;
    e.writeUInt16LE(1, 4); // planes
    e.writeUInt16LE(32, 6); // bits per pixel
    e.writeUInt32LE(blob.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += blob.length;
    entries.push(e);
    blobs.push(blob);
  }
  return Buffer.concat([dir, ...entries, ...blobs]);
}
