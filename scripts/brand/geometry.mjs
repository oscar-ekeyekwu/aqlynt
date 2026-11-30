// AQLYNT logo geometry: the single source for the application icons (build/icon.*), the SVG logo
// files in docs/brand/logo/ and the in-app logo (src/renderer/src/components/brandPaths.ts).
// Change a value here, then run `npm run brand` to regenerate every output.

const f = (v) => +v.toFixed(2);
const pt = (x, y) => `${f(x)} ${f(y)}`;
const rad = (deg) => (deg * Math.PI) / 180;

export const COLORS = {
  graphite: '#111315',
  edge: '#2A2F33',
  offWhite: '#F2F3EF',
  lime: '#B6D96C',
  limeInk: '#4E6E12',
  white: '#FFFFFF',
};

// ── Symbol: the keystone arch ────────────────────────────────────────────────
// Unit field 96 × 96. A semicircular arch (outer radius R, inner radius r) centred on (cx, cy),
// standing on two piers down to `base`. Two radial joints of width `gap` separate the keystone,
// which spans ±`key` degrees, rises `up` above the outer curve and drops `down` below the inner one.
export const ARCH = { cx: 48, cy: 46, R: 36, r: 23, base: 92, key: 11, gap: 3.2, up: 5, down: 3 };
// Drawn for 24 px and below: wider joints, a larger key and a heavier band survive pixel snapping.
export const ARCH_SMALL = { cx: 48, cy: 46, R: 38, r: 21, base: 92, key: 13, gap: 7, up: 7, down: 4 };

export function archParts(o = ARCH) {
  const { cx, cy, R, r, base, key, gap, up, down } = o;
  const ka = rad(key);
  const ga = ka + gap / ((R + r) / 2);
  const p = (radius, a) => [cx + radius * Math.sin(a), cy - radius * Math.cos(a)];
  const [lx1, ly1] = p(R, -ga), [lx2, ly2] = p(r, -ga), [rx1, ry1] = p(R, ga), [rx2, ry2] = p(r, ga);
  const left = `M${pt(cx - R, base)}V${f(cy)}A${R} ${R} 0 0 1 ${pt(lx1, ly1)}L${pt(lx2, ly2)}A${r} ${r} 0 0 0 ${pt(cx - r, cy)}V${f(base)}Z`;
  const right = `M${pt(cx + r, base)}V${f(cy)}A${r} ${r} 0 0 0 ${pt(rx2, ry2)}L${pt(rx1, ry1)}A${R} ${R} 0 0 1 ${pt(cx + R, cy)}V${f(base)}Z`;
  const [k1x, k1y] = p(R + up, -ka), [k2x, k2y] = p(R + up, ka), [k3x, k3y] = p(r - down, ka), [k4x, k4y] = p(r - down, -ka);
  const keystone = `M${pt(k1x, k1y)}L${pt(k2x, k2y)}L${pt(k3x, k3y)}A${r - down} ${r - down} 0 0 0 ${pt(k4x, k4y)}Z`;
  const top = cy - (R + up) * Math.cos(ka);
  return { left, right, keystone, bounds: { x: cx - R, y: top, w: 2 * R, h: base - top } };
}

/** Which part of the symbol covers (x, y) in field units: 0 nothing, 1 arch, 2 keystone. */
export function archHit(o, x, y) {
  const { cx, cy, R, r, base, key, gap, up, down } = o;
  const ka = rad(key);
  const ga = ka + gap / ((R + r) / 2);
  const dx = x - cx, dy = y - cy;
  if (y >= cy) {
    if (y > base) return 0;
    const ax = Math.abs(dx);
    return ax >= r && ax <= R ? 1 : 0;
  }
  const d = Math.hypot(dx, dy);
  const a = Math.atan2(dx, -dy); // 0 at the crown, positive to the right
  if (Math.abs(a) <= ka) return d >= r - down && y >= cy - (R + up) * Math.cos(ka) ? 2 : 0;
  return Math.abs(a) >= ga && d >= r && d <= R ? 1 : 0;
}

// ── Wordmark ─────────────────────────────────────────────────────────────────
// Drawn on a 100-unit cap height (baseline y = 100). Stem 15, horizontal strokes 13.5.
const W = { A: 86, Q: 104, L: 60, Y: 84, N: 78, T: 72 };
const STEM = 15, BAR = 13.5;
// Visible space between neighbouring letters, plus uniform tracking.
export const WORDMARK_GAPS = { AQ: 9, QL: 15, LY: 3, YN: 13, NT: 9 };
export const WORDMARK_TRACK = 3;
// The ring overshoots the cap line by 1; the Q keystone reaches 106.3 below it.
export const WORDMARK_TOP = -1.5;
export const WORDMARK_HEIGHT = 109;

function letters() {
  const w = STEM, h = BAR;
  const out = {};
  {
    // A: flat apex, legs of perpendicular thickness w, crossbar at 60.
    const aw = W.A, t = 8, dx = aw / 2 - t / 2;
    const d = (w * Math.hypot(dx, 100)) / 100;
    const xL = (y) => d + (dx * (100 - y)) / 100;
    const xR = (y) => aw - xL(y);
    const yi = 100 * (1 - (aw / 2 - d) / dx);
    const cb = 60;
    out.A = {
      w: aw,
      d: `M0 100L${pt(dx, 0)}L${pt(dx + t, 0)}L${pt(aw, 100)}L${pt(aw - d, 100)}L${pt(xR(cb + h), cb + h)}L${pt(xL(cb + h), cb + h)}L${pt(d, 100)}Z` +
        `M${pt(xL(cb), cb)}L${pt(xR(cb), cb)}L${pt(aw / 2, yi)}Z`,
    };
  }
  {
    // Q: a true circle, interrupted at 45° by two radial joints; the keystone between them
    // protrudes outwards as the tail.
    const R = 51, r = R - w * 1.04, cx = R, cy = 50;
    const phi = rad(45), ka = rad(8.5), gap = 3.4, up = 19, down = 4;
    const ga = ka + gap / ((R + r) / 2);
    const p = (rr, a) => [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
    const [a1x, a1y] = p(R, phi + ga), [a2x, a2y] = p(R, phi - ga), [b1x, b1y] = p(r, phi + ga), [b2x, b2y] = p(r, phi - ga);
    const ring = `M${pt(a1x, a1y)}A${R} ${R} 0 1 1 ${pt(a2x, a2y)}L${pt(b2x, b2y)}A${r} ${r} 0 1 0 ${pt(b1x, b1y)}Z`;
    const [k1x, k1y] = p(r - down, phi - ka), [k2x, k2y] = p(R + up, phi - ka), [k3x, k3y] = p(R + up, phi + ka), [k4x, k4y] = p(r - down, phi + ka);
    const key = `M${pt(k1x, k1y)}L${pt(k2x, k2y)}L${pt(k3x, k3y)}L${pt(k4x, k4y)}A${r - down} ${r - down} 0 0 0 ${pt(k1x, k1y)}Z`;
    out.Q = { w: W.Q, d: ring, accent: key };
  }
  out.L = { w: W.L, d: `M0 0H${f(w)}V${f(100 - h)}H${f(W.L)}V100H0Z` };
  {
    // Y: arms of perpendicular thickness w meet the stem exactly at its width, at y ≈ 58.
    const yw = W.Y, c = yw / 2;
    let k = 0.6, d = w;
    for (let i = 0; i < 6; i++) { d = w * Math.hypot(1, k); k = (c - w / 2) / 58; }
    const yJoin = (c - w / 2) / k, yc = (c - d) / k;
    out.Y = { w: yw, d: `M0 0H${f(d)}L${pt(c, yc)}L${pt(yw - d, 0)}H${f(yw)}L${pt(c + w / 2, yJoin)}V100H${f(c - w / 2)}V${f(yJoin)}Z` };
  }
  {
    const nw = W.N;
    let dn = w * 1.17, s = 0.6;
    for (let i = 0; i < 6; i++) { s = (nw - dn) / 100; dn = w * Math.hypot(1, s) * 0.96; }
    const yB = (nw - w - dn) / s, yC = w / s;
    out.N = { w: nw, d: `M0 0H${f(dn)}L${pt(nw - w, yB)}V0H${f(nw)}V100H${f(nw - dn)}L${pt(w, yC)}V100H0Z` };
  }
  {
    const tw = W.T, c = tw / 2;
    out.T = { w: tw, d: `M0 0H${f(tw)}V${f(h)}H${f(c + w / 2)}V100H${f(c - w / 2)}V${f(h)}H0Z` };
  }
  return out;
}

/** The laid-out wordmark as absolute paths: the letters, and the Q keystone (the accent). */
export function wordmarkPaths() {
  const g = letters();
  const order = ['A', 'Q', 'L', 'Y', 'N', 'T'];
  let x = 0;
  const main = [];
  let keystone = '';
  order.forEach((ch, i) => {
    const glyph = g[ch];
    main.push(shiftPath(glyph.d, x, 0));
    if (glyph.accent) keystone = shiftPath(glyph.accent, x, 0);
    x += glyph.w + (i < order.length - 1 ? WORDMARK_GAPS[ch + order[i + 1]] + WORDMARK_TRACK : 0);
  });
  return { width: f(x), letters: main, keystone };
}

/** Translates and scales a path made of absolute M L H V A Z commands. */
export function shiftPath(d, dx, dy, s = 1) {
  const tokens = d.match(/[MLHVAZ]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let out = '', i = 0, cmd = '';
  const num = () => +tokens[i++];
  while (i < tokens.length) {
    if (/[MLHVAZ]/.test(tokens[i])) {
      cmd = tokens[i++];
      out += cmd;
      if (cmd === 'Z') continue;
    }
    if (cmd === 'M' || cmd === 'L') out += `${f(num() * s + dx)} ${f(num() * s + dy)}`;
    else if (cmd === 'H') out += f(num() * s + dx);
    else if (cmd === 'V') out += f(num() * s + dy);
    else if (cmd === 'A') {
      const rx = num() * s, ry = num() * s, rot = num(), la = num(), sw = num(), x = num() * s + dx, y = num() * s + dy;
      out += `${f(rx)} ${f(ry)} ${rot} ${la} ${sw} ${f(x)} ${f(y)}`;
    }
    if (i < tokens.length && !/[MLHVAZ]/.test(tokens[i])) out += ' ';
  }
  return out;
}
