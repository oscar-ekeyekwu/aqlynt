#!/usr/bin/env node
// Generates every logo output from scripts/brand/geometry.mjs:
//   build/icon.png                               1024 px app icon (macOS grid; also used for Linux)
//   build/icon.ico                               Windows icon, 16–256 px, small-size drawing up to 32 px
//   docs/brand/logo/*.svg                        SVG logo files (paths only)
//   src/renderer/src/components/brandPaths.ts   path data for the in-app logo
// Usage: npm run brand
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARCH, ARCH_SMALL, COLORS, WORDMARK_HEIGHT, WORDMARK_TOP, archParts, shiftPath, wordmarkPaths,
} from './brand/geometry.mjs';
import { encodeIco, encodePng, renderIcon } from './brand/raster.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const f = (v) => +v.toFixed(2);
const write = (rel, data) => {
  const file = join(ROOT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data);
  console.log(`wrote ${rel}`);
};

// ── Application icons ───────────────────────────────────────────────────────
const MAC = { tile: { inset: 100, radius: 186, edge: 4 }, symbol: { arch: ARCH, height: 452, offsetY: 8 } };
write('build/icon.png', encodePng(renderIcon(1024, MAC, 4), 1024));

const winSpec = (size) => {
  if (size <= 32) return { tile: { inset: 0, radius: size * 0.2, edge: 0 }, symbol: { arch: ARCH_SMALL, height: size * 0.66 } };
  if (size <= 64) return { tile: { inset: 0, radius: size * 0.2, edge: 0 }, symbol: { arch: ARCH, height: size * 0.6 } };
  return { tile: { inset: 0, radius: size * 0.2, edge: size / 128 }, symbol: { arch: ARCH, height: size * 0.58, offsetY: size / 256 } };
};
const WIN_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
write('build/icon.ico', encodeIco(WIN_SIZES.map((size) => ({ size, rgba: renderIcon(size, winSpec(size), size >= 128 ? 4 : 8) }))));

// ── SVG logo files ──────────────────────────────────────────────────────────
const word = wordmarkPaths();
const group = (fill, paths, rule = '') => `<g fill="${fill}"${rule ? ` fill-rule="${rule}"` : ''}>${paths.map((d) => `<path d="${d}"/>`).join('')}</g>`;
function symbolBody(fg, key, o = ARCH, dx = 0, dy = 0, s = 1) {
  const a = archParts(o);
  return group(fg, [a.left, a.right].map((d) => shiftPath(d, dx, dy, s))) + `<path fill="${key}" d="${shiftPath(a.keystone, dx, dy, s)}"/>`;
}
const wordBody = (fg, key, dx = 0, dy = 0) => group(fg, word.letters.map((d) => shiftPath(d, dx, dy)), 'evenodd') + `<path fill="${key}" d="${shiftPath(word.keystone, dx, dy)}"/>`;

function lockupH(fg, key) {
  // Symbol 1.35 × the cap height, centred on it; three stem widths between symbol and word.
  const b = archParts(ARCH).bounds;
  const symH = 135, s = symH / b.h, gap = 46, top = (100 - symH) / 2;
  const w = b.w * s + gap + word.width;
  return { vb: `0 ${f(top)} ${f(w)} ${symH}`, w, h: symH, body: symbolBody(fg, key, ARCH, -b.x * s, top - b.y * s, s) + wordBody(fg, key, b.w * s + gap) };
}
function lockupV(fg, key) {
  const b = archParts(ARCH).bounds;
  const symH = 230, s = symH / b.h, gap = 62;
  const h = symH + gap + WORDMARK_HEIGHT + WORDMARK_TOP;
  return { vb: `0 0 ${word.width} ${f(h)}`, w: word.width, h, body: symbolBody(fg, key, ARCH, (word.width - b.w * s) / 2 - b.x * s, -b.y * s, s) + wordBody(fg, key, 0, symH + gap) };
}
function appIconSvg() {
  const b = archParts(ARCH).bounds;
  const { tile, symbol } = MAC;
  const s = symbol.height / b.h, size = 1024, tw = size - 2 * tile.inset;
  const dx = size / 2 - (b.w * s) / 2 - b.x * s, dy = size / 2 - symbol.height / 2 - b.y * s + symbol.offsetY;
  return `<rect x="${tile.inset}" y="${tile.inset}" width="${tw}" height="${tw}" rx="${tile.radius}" fill="${COLORS.edge}"/>` +
    `<rect x="${tile.inset + tile.edge}" y="${tile.inset + tile.edge}" width="${tw - 2 * tile.edge}" height="${tw - 2 * tile.edge}" rx="${tile.radius - tile.edge}" fill="${COLORS.graphite}"/>` +
    symbolBody(COLORS.offWhite, COLORS.lime, ARCH, dx, dy, s);
}
function faviconSvg() {
  const b = archParts(ARCH_SMALL).bounds;
  const h = 21, s = h / b.h;
  return `<rect width="32" height="32" rx="6.4" fill="${COLORS.graphite}"/>` + symbolBody(COLORS.offWhite, COLORS.lime, ARCH_SMALL, 16 - (b.w * s) / 2 - b.x * s, 16 - h / 2 - b.y * s, s);
}

const WAYS = {
  'on-dark': [COLORS.offWhite, COLORS.lime],
  'on-light': [COLORS.graphite, COLORS.limeInk],
  'mono-dark': [COLORS.graphite, COLORS.graphite],
  'mono-light': [COLORS.white, COLORS.white],
};
const svgFile = (vb, w, h, title, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" width="${f(w)}" height="${f(h)}" role="img" aria-labelledby="title"><title id="title">${title}</title>${body}</svg>\n`;
const LOGO = 'docs/brand/logo';
for (const [way, [fg, key]] of Object.entries(WAYS)) {
  const l = lockupH(fg, key);
  write(`${LOGO}/aqlynt-logo-${way}.svg`, svgFile(l.vb, l.w, l.h, 'AQLYNT', l.body));
  write(`${LOGO}/aqlynt-symbol-${way}.svg`, svgFile('0 0 96 96', 96, 96, 'AQLYNT symbol', symbolBody(fg, key)));
  write(`${LOGO}/aqlynt-wordmark-${way}.svg`, svgFile(`0 ${WORDMARK_TOP} ${word.width} ${WORDMARK_HEIGHT}`, word.width, WORDMARK_HEIGHT, 'AQLYNT', wordBody(fg, key)));
}
for (const way of ['on-dark', 'on-light']) {
  const [fg, key] = WAYS[way];
  const l = lockupV(fg, key);
  write(`${LOGO}/aqlynt-logo-stacked-${way}.svg`, svgFile(l.vb, l.w, l.h, 'AQLYNT', l.body));
  write(`${LOGO}/aqlynt-symbol-small-${way}.svg`, svgFile('0 0 96 96', 96, 96, 'AQLYNT symbol', symbolBody(fg, key, ARCH_SMALL)));
}
write(`${LOGO}/aqlynt-app-icon.svg`, svgFile('0 0 1024 1024', 1024, 1024, 'AQLYNT', appIconSvg()));
write(`${LOGO}/aqlynt-favicon.svg`, svgFile('0 0 32 32', 32, 32, 'AQLYNT', faviconSvg()));

// ── In-app logo ─────────────────────────────────────────────────────────────
const sym = (o) => {
  const a = archParts(o);
  return `{\n  left: '${a.left}',\n  right: '${a.right}',\n  keystone: '${a.keystone}',\n}`;
};
write('src/renderer/src/components/brandPaths.ts', `// Generated by scripts/generate-brand.mjs from scripts/brand/geometry.mjs. Do not edit by hand:
// change the geometry and run \`npm run brand\`.

export interface SymbolPaths {
  readonly left: string;
  readonly right: string;
  readonly keystone: string;
}

/** The keystone arch on its 96 × 96 field. */
export const SYMBOL: SymbolPaths = ${sym(ARCH)};

/** The keystone arch drawn for 24 px and below. */
export const SYMBOL_SMALL: SymbolPaths = ${sym(ARCH_SMALL)};

/** The wordmark: cap height 100, baseline at y = 100; the Q keystone is the accent. */
export const WORDMARK = {
  width: ${word.width},
  top: ${WORDMARK_TOP},
  height: ${WORDMARK_HEIGHT},
  letters: [
${word.letters.map((d) => `    '${d}',`).join('\n')}
  ],
  keystone: '${word.keystone}',
} as const;
`);
