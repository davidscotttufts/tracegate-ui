/**
 * Pencil-annotated chart primitives: paper, hand-drawn pencil strokes, rings,
 * leaders, handwriting with a write-on reveal, set type, data dots, ink lines,
 * hatched bars, colour ramps and the two-colour pencil. Every colour is an
 * argument: the scenes pass the brand's palette (tokens.mjs), so nothing here
 * carries a hue of its own; only white and black (light and shadow) are literal.
 *
 * Ported from Lemo-Opuscar styles/dataviz/demo/engine.js (helpers clamp, lerp,
 * hash and vnoise from core/lib.js), https://github.com/lemomo-ai/lemo-opuscar
 * at commit 439b98af08b04400f8fd8a8dd19cd773c0c96532.
 * MIT, Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab.
 * Licence text: motion/NOTICE.md.
 *
 * What changed in the port:
 * - Pure functions of their arguments: no module caches, no OffscreenCanvas.
 *   The paper tile (getImageData noise), graphite grain mask and cached
 *   handwriting bitmaps are replaced by direct, seeded drawing on the given
 *   context (dot grid + seeded fibres; per-glyph jitter and alpha from
 *   mulberry32 seeded by the text and the scene seed).
 * - The camera works relative to the current transform (no setTransform), so
 *   the page's transform and the scene's design-space scale survive.
 * - Colours are arguments, from the brand's palette: the paper, ink, pencil,
 *   wood and the colour ramps (built by brandRamps from the brand's colours)
 *   replace Lemo's fixed palette and its red-blue "warming stripes" ramp.
 * - drawPencil keeps the painted hex body and wood cone but drops the blurred
 *   shadow and depth-of-field passes (they need offscreen canvases and filter
 *   blur); the shadow is a flat offset silhouette.
 * - inkBar is new, derived from inkShape: an axis-aligned bar whose fill,
 *   hatching and outline never extend past its value.
 * - The film-specific helpers (wavePath, heartPath, morphMark, plotShape,
 *   stripesFill, sparklePath, dotTrail, caption word timings) were not ported.
 */
import { mulberry32 } from '../../core/easing.mjs';
import { mix, alpha as withAlpha } from '../../color.mjs';

export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const hash = n => { n = Math.sin(n * 127.1 + 311.7) * 43758.5453; return n - Math.floor(n); };
export const vnoise = x => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash(i), hash(i + 1), u); };
/** Stable 31-bit hash of a string, for seeding per-text jitter. */
export const hashText = s => { let h = 2166136261; for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 1; };

export const W = 1920, H = 1080;

/**
 * The sheet's colours from a brand palette T (tokens.mjs): paper and dot grid,
 * ink and soft ink, rules, the annotation pencil (accent as a line), the
 * highlight (accent as a fill), wood and shadow for the pencil, a second
 * colour for line series, and the diverging and sequential ramps.
 */
export function paperColors(T) {
  return {
    paper: T.ground, dot: mix(T.rule, T.ground, 0.55), ink: T.ink, inkSoft: T.muted, rule: T.faint,
    annotation: T.accent, accent: T.fill, second: T.second, wood: mix(T.muted, T.ground, 0.55), shadow: T.ink,
    sheen: T.dark ? 0.08 : 0.35, ...brandRamps(T),
  };
}
/** Diverging ramp: second colour → ground → accent; sequential: pale accent → accent → deep accent. */
export function brandRamps(T) {
  const mid = mix(T.ground, T.ink, 0.06);
  return {
    diverging: [mix(T.second, T.ink, 0.2), T.second, mix(T.second, T.ground, 0.45), mix(T.second, mid, 0.8), mid, mix(T.fill, mid, 0.8), mix(T.fill, T.ground, 0.45), T.fill, mix(T.fill, T.ink, 0.25)],
    sequential: [mix(T.fill, T.ground, 0.8), mix(T.fill, T.ground, 0.55), mix(T.fill, T.ground, 0.25), T.fill, mix(T.fill, T.ink, 0.35)],
  };
}

/** Every piece of drawing state a draw paints with, set to known values. */
export function resetState(g, ink) {
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none';
  g.shadowBlur = 0; g.shadowColor = 'rgba(0,0,0,0)'; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
  g.fillStyle = ink; g.strokeStyle = ink; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; g.miterLimit = 10;
  g.lineDashOffset = 0; g.setLineDash([]); g.font = '20px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.letterSpacing = '0px'; g.direction = 'ltr'; g.imageSmoothingEnabled = true;
}

// ---------- colour ramps (stops from brandRamps, u = (v - center) / half) ----------
const hex2 = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
/** Stops from hex colours spread evenly over u ∈ [-1, 1], or [u, hex] pairs as given. */
export function makeRamp(stops) {
  const pairs = typeof stops[0] === 'string' ? stops.map((h, i) => [-1 + (2 * i) / Math.max(1, stops.length - 1), h]) : stops;
  return pairs.map(([u, h]) => [u, hex2(h)]);
}
export function rampRGB(ramp, u) {
  if (u <= ramp[0][0]) return ramp[0][1];
  for (let i = 0; i < ramp.length - 1; i++) {
    const [a, ca] = ramp[i], [b, cb] = ramp[i + 1];
    if (u <= b) { const f = (u - a) / (b - a); return ca.map((c, j) => c + (cb[j] - c) * f); }
  }
  return ramp[ramp.length - 1][1];
}
export const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;

// ---------- camera (world units = design pixels; relative to the current transform) ----------
export function applyCam(g, c) {
  g.translate(W / 2 + (c.sx || 0), H / 2 + (c.sy || 0)); g.rotate(c.roll || 0); g.scale(c.zoom, c.zoom); g.translate(-c.x, -c.y);
}

// ---------- paper ----------
export function drawPaper(g, o = {}) {
  const { paper, dot, fibre, sheen = 0.35, dots = 1, dotStep = 32, fibres = 120, seed = 7 } = o;
  g.save(); g.globalAlpha = 1; g.fillStyle = paper; g.fillRect(-40, -40, W + 80, H + 80);
  if (dots > 0) {                                                   // faint dot grid
    g.fillStyle = dot; g.globalAlpha = dots; const r = 1.4;
    for (let x = dotStep / 2; x < W; x += dotStep) for (let y = dotStep / 2; y < H; y += dotStep) g.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  if (fibres > 0) {                                                 // paper fibres (seeded; no pixel noise pass)
    const R = mulberry32(seed); g.lineCap = 'round';
    for (let k = 0; k < fibres; k++) {
      const x = R() * W, y = R() * H, a = R() * Math.PI * 2, l = 3 + R() * 14, light = R() < .5;
      g.globalAlpha = 1; g.strokeStyle = light ? withAlpha(fibre, 0.07) : `rgba(255,255,255,${sheen})`; g.lineWidth = .6 + R() * .6;
      g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + Math.cos(a + .6) * l * .5, y + Math.sin(a + .6) * l * .5, x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    }
  }
  g.restore();
}

// ---------- hand-drawn pencil stroke ----------
export function resample(pts, step = 3) {
  const out = [pts[0]], L = [0]; let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i], d = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(d / step));
    for (let k = 1; k <= n; k++) { acc += d / n; out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]); L.push(acc); }
  }
  return { pts: out, len: L, total: acc };
}
/** Draws pts as a graphite stroke up to `progress`; returns the pencil tip. */
export function pencilStroke(g, pts, o = {}) {
  const { color, width = 2, progress = 1, seed = 1, wobble = .6, passes = 2, alpha = .92, grain = .5, taper = true, step = 4 } = o;
  if (progress <= 0 || pts.length < 2) return pts[0];
  const R = resample(pts, step), n = R.pts.length, end = R.total * clamp(progress);
  const P2 = R.pts.map((p, i) => {                                  // low-frequency wobble perpendicular to the path
    const a = R.pts[Math.max(0, i - 1)], b = R.pts[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const w = (vnoise(R.len[i] * .02 + seed * 13.1) - .5) * 2 * wobble * width;
    return [p[0] - dy / l * w, p[1] + dx / l * w];
  });
  const a0 = g.globalAlpha;
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = color;
  let tip = P2[0];
  for (let pass = 0; pass < passes; pass++) {
    const off = pass ? (hash(seed + pass) - .5) * width * .5 : 0;
    for (let i = 1; i < n; i++) {
      if (R.len[i - 1] > end) break;
      const f = R.len[i] / Math.max(1, R.total);
      const tp = taper ? Math.min(1, f * 8, (1 - f) * 8 + .35) : 1;
      const gr = 1 - grain * hash(i * 1.7 + seed * 31 + pass * 7);   // graphite: alpha breaks up along the stroke
      g.globalAlpha = a0 * alpha * gr * (pass ? .45 : 1);
      g.lineWidth = width * (.75 + .25 * tp) * (pass ? .6 : 1);
      let [bx, by] = P2[i];
      if (R.len[i] > end) { const [ax, ay] = P2[i - 1], k = (end - R.len[i - 1]) / (R.len[i] - R.len[i - 1]); bx = ax + (bx - ax) * k; by = ay + (by - ay) * k; }
      g.beginPath(); g.moveTo(P2[i - 1][0] + off, P2[i - 1][1] + off); g.lineTo(bx + off, by + off); g.stroke();
      if (!pass) tip = [bx, by];
    }
  }
  g.restore(); return tip;
}
export const quadPath = (a, c, b, n = 24) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]; });
/** Curved annotation leader from a (text) to b (mark). */
export function leader(g, a, b, o = {}) {
  const bend = o.bend ?? .22, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, dx = b[0] - a[0], dy = b[1] - a[1];
  return pencilStroke(g, quadPath(a, [mx - dy * bend, my + dx * bend], b), { width: 1.4, wobble: .4, passes: 1, ...o });
}
/** An un-closed hand-drawn circle. */
export function ringPath(x, y, r, seed = 1, turns = 1.12, a0 = -2.2) {
  const n = 48, out = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = a0 + t * turns * Math.PI * 2, rr = r * (1 + .08 * Math.sin(t * 5 + seed) + t * .06); out.push([x + Math.cos(a) * rr * 1.08, y + Math.sin(a) * rr]); }
  return out;
}
/** Curly underline bracket. */
export function bracketPath(x0, x1, y, h = 14) {
  const m = (x0 + x1) / 2;
  return [[x0, y - h], ...quadPath([x0, y - h], [x0, y], [x0 + h, y], 6).slice(1), [m - h, y], ...quadPath([m - h, y], [m, y], [m, y + h], 6).slice(1),
    ...quadPath([m, y + h], [m, y], [m + h, y], 6).slice(1), [x1 - h, y], ...quadPath([x1 - h, y], [x1, y], [x1, y - h], 6).slice(1)];
}

// ---------- handwriting with a write-on reveal ----------
/** Handwriting at baseline (x, y); progress 0..1 reveals left → right. Returns { tip, w, left }. */
export function handText(g, text, x, y, o = {}) {
  const { size = 30, color, progress = 1, weight = 500, align = 'left', family = 'cursive', alpha = 1, seed = 1 } = o;
  g.save(); g.font = `${weight} ${size}px ${family}`; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = color;
  const tw = g.measureText(text).width, pad = size * .3, pr = clamp(progress);
  const left = align === 'right' ? x - tw : align === 'center' ? x - tw / 2 : x;
  if (pr > 0) {
    const a0 = g.globalAlpha * alpha;
    g.beginPath(); g.rect(left - pad, y - size * 1.2, pad + tw * pr + (pr >= 1 ? pad : 0), size * 1.7); g.clip();
    const R = mulberry32(hashText(text) + seed * 97 + size);
    let cx = left;
    for (const ch of text) {                                         // per-glyph jitter = hand; alpha = graphite grain
      const dy = (R() - .5) * size * .05, rot = (R() - .5) * .06, ga = .9 + R() * .1, cw = g.measureText(ch).width;
      g.save(); g.globalAlpha = a0 * ga; g.translate(cx, y + dy); g.rotate(rot); g.fillText(ch, 0, 0); g.restore();
      cx += cw;
    }
  }
  g.restore();
  const f = pr * tw, wig = Math.sin(f * .55) * .5 + Math.sin(f * 1.31 + 1) * .3;   // tip dances over x-height while writing
  return { tip: [left + f, y - size * (.28 + .22 * wig)], w: tw, left };
}
/** Greedy word wrap by measured width (tolerant: the tape and the browser measure differently). */
export function wrap(g, text, font, maxW) {
  g.save(); g.font = font;
  const lines = [''];
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const cur = lines[lines.length - 1], next = cur ? `${cur} ${word}` : word;
    if (cur && g.measureText(next).width > maxW) lines.push(word); else lines[lines.length - 1] = next;
  }
  g.restore(); return lines;
}

// ---------- set type (printed chart elements) ----------
export function setType(g, text, x, y, o = {}) {
  const { size = 20, family = 'monospace', weight = 400, color, align = 'left', progress = 1, alpha = 1, rise = 0, track = 0 } = o;
  g.save(); g.font = `${weight} ${size}px ${family}`; g.fillStyle = color; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.letterSpacing = `${track}px`;
  const a0 = g.globalAlpha;
  const tw = g.measureText(text).width; let cx = align === 'right' ? x - tw : align === 'center' ? x - tw / 2 : x;
  const chars = [...text], n = chars.length;
  if (progress >= 1 && !rise) { g.globalAlpha = a0 * alpha; g.fillText(text, cx, y); g.restore(); return tw; }
  for (let i = 0; i < n; i++) {                                     // typeset letter by letter: each glyph fades & settles
    const k = clamp(progress * (n + 4) - i, 0, 4) / 4;
    const cw = g.measureText(chars[i]).width;
    if (k > 0) { g.globalAlpha = a0 * alpha * k; g.fillText(chars[i], cx, y + (1 - k) * (rise || size * .25)); }
    cx += cw + track;
  }
  g.restore(); return tw;
}

// ---------- data marks ----------
/** fresh = seconds since the dot landed (pop + ripple); negative = not yet. */
export function dataDot(g, x, y, r, fill, o = {}) {
  const { fresh = 9, ring, ringW = 1.5, alpha = 1, ripple = 1 } = o;
  if (fresh < 0) return;
  const pop = fresh < .25 ? 1 + .55 * Math.sin(clamp(fresh / .25) * Math.PI) * (1 - fresh / .25 * .4) : 1;
  const a0 = g.globalAlpha;
  g.save(); g.globalAlpha = a0 * alpha;
  if (ripple && fresh < .6) {                                       // landing ripple
    const k = fresh / .6; g.strokeStyle = fill; g.globalAlpha = a0 * alpha * (1 - k) * .55; g.lineWidth = 1.2;
    g.beginPath(); g.arc(x, y, r * (1.2 + k * 2.4 * ripple), 0, Math.PI * 2); g.stroke(); g.globalAlpha = a0 * alpha;
  }
  g.beginPath(); g.arc(x, y, r * pop, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
  g.lineWidth = ringW; g.strokeStyle = ring; g.stroke();
  g.restore();
}
/** Polyline through pts, drawn on to `progress` of its length. */
export function inkLine(g, pts, o = {}) {
  const { color, width = 2.5, alpha = 1, progress = 1 } = o;
  if (pts.length < 2 || progress <= 0) return;
  const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const end = L[L.length - 1] * clamp(progress);
  g.save(); g.globalAlpha *= alpha; g.strokeStyle = color; g.lineWidth = width; g.lineJoin = 'round'; g.lineCap = 'round';
  g.beginPath(); g.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    if (L[i] <= end) { g.lineTo(pts[i][0], pts[i][1]); continue; }
    const k = (end - L[i - 1]) / ((L[i] - L[i - 1]) || 1); g.lineTo(lerp(pts[i - 1][0], pts[i][0], k), lerp(pts[i - 1][1], pts[i][1], k)); break;
  }
  g.stroke(); g.restore();
}
/**
 * An axis-aligned bar from baseline y0 to value line y1 (either order), as an
 * inkShape: flat fill, graphite hatching clipped to the bar, pencil outline
 * inset by half its width so no ink lies past the value.
 */
export function inkBar(g, x, y0, w, y1, o = {}) {
  const { fill, stroke, hatch = .5, seed = 3, width = 1.6, outline = 1 } = o;
  const top = Math.min(y0, y1), h = Math.abs(y1 - y0);
  if (h <= 0) return;
  g.save(); g.fillStyle = fill; g.fillRect(x, top, w, h);
  if (hatch > 0) {
    g.beginPath(); g.rect(x, top, w, h); g.clip(); g.strokeStyle = withAlpha(stroke, 0.12); g.lineWidth = 1; g.lineCap = 'butt';
    const a0 = g.globalAlpha;
    for (let s = x - h; s < x + w; s += 7) { g.globalAlpha = a0 * hatch * (.5 + .5 * hash(s - x + seed)); g.beginPath(); g.moveTo(s, top + h); g.lineTo(s + h, top); g.stroke(); }
  }
  g.restore();
  if (outline > 0 && h > width) {
    const i = width / 2, t = top + i, b = top + h - i;
    pencilStroke(g, [[x + i, b], [x + i, t], [x + w - i, t], [x + w - i, b]], { color: stroke, width, progress: outline, seed, passes: 1, wobble: 0, grain: .35 });
  }
}

// ---------- the pencil (Lemo's red-blue pencil, now a #2 pencil) ----------
// A #2 pencil, worn to about half its length (about 13:1, a new one is 27:1) so the whole of it,
// eraser included, stays in frame while it writes. In design units with x along the axis from the
// point: graphite point, sharpened wood cone, hexagonal body (three faces show), crimped metal
// ferrule, eraser. By default every colour comes from the brand: the body is the accent, the point
// the annotation ink, the cone the paper's wood, the ferrule and eraser mixed from the brand's
// shadow and accent. `classic` (the scene's pencilStyle: 'classic') draws the school-pencil yellow,
// cedar and pink instead: the one place a scene may draw colours the brand did not supply.
const PENCIL = Object.freeze({ width: 40, point: 18, cone: 118, body: 260, ferrule: 70, eraser: 38 });
export const CLASSIC_PENCIL = Object.freeze({ body: '#f2b81d', bodyLight: '#fbd65a', bodyDark: '#c98f0c', graphite: '#3b3a38', ferrule: '#c9c6bd', ferruleDark: '#8f8b80', eraser: '#e98f96', eraserDark: '#c96f78', wood: '#e8c393', woodDark: '#c99a62' });
function pencilColors(colors) {
  if (colors.classic) return CLASSIC_PENCIL;
  const body = colors.red, sh = colors.shadow;
  return {
    body, bodyLight: mix(body, '#ffffff', 0.3), bodyDark: mix(body, sh, 0.3),
    graphite: mix(colors.blue, sh, 0.35),
    ferrule: mix(sh, '#ffffff', 0.72), ferruleDark: mix(sh, '#ffffff', 0.42),
    eraser: mix(body, '#ffffff', 0.55), eraserDark: mix(body, '#ffffff', 0.32),
    wood: colors.wood, woodDark: mix(colors.wood, sh, 0.3),
  };
}
function pencilBody(g, end, axisScale, colors, silhouette) {
  const { width: Wd, point: Lg, cone: Lc, body: Lb, ferrule: Lf, eraser: Le } = PENCIL, h = Wd / 2, C = pencilColors(colors);
  const paint = c => silhouette || c;
  const x0 = Lg + Lc, x1 = x0 + Lb, x2 = x1 + Lf, x3 = x2 + Le;
  g.save(); g.scale(axisScale, 1);
  // Body: three hex faces, light, mid, dark, and a thin dark line between them.
  const faces = [[-h, -h / 3, C.bodyLight], [-h / 3, h / 3, C.body], [h / 3, h, C.bodyDark]];
  for (const [a, b, c] of faces) { g.fillStyle = paint(c); g.fillRect(x0 - 1, a, Lb + 2, b - a); }
  if (!silhouette) { g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x0, -h / 3 - .75, Lb, 1.5); g.fillRect(x0, h / 3 - .75, Lb, 1.5); }
  // Ferrule: metal band with crimp lines, then the eraser with a rounded end.
  g.fillStyle = paint(C.ferrule); g.fillRect(x1, -h - 1, Lf, Wd + 2);
  if (!silhouette) {
    g.fillStyle = C.ferruleDark;
    for (const f of [.12, .2, .8, .88]) g.fillRect(x1 + Lf * f, -h - 1, 3, Wd + 2);
    g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x1, -h + 3, Lf, 4);
  }
  g.fillStyle = paint(C.eraser); g.beginPath(); g.moveTo(x2, -h); g.lineTo(x3 - 8, -h); g.quadraticCurveTo(x3, -h, x3, -h + 8); g.lineTo(x3, h - 8); g.quadraticCurveTo(x3, h, x3 - 8, h); g.lineTo(x2, h); g.closePath(); g.fill();
  if (!silhouette) { g.fillStyle = C.eraserDark; g.fillRect(x2, h / 3, Le - 4, h * 2 / 3); }
  // Sharpened cone: bare wood, scalloped where the paint stops.
  g.fillStyle = paint(C.wood); g.beginPath(); g.moveTo(Lg, -4.5); g.lineTo(x0, -h);
  for (let i = 1; i <= 6; i++) g.quadraticCurveTo(x0 + 7, -h + Wd * (i - .5) / 6, x0, -h + Wd * i / 6);
  g.lineTo(Lg, 4.5); g.closePath(); g.fill();
  if (!silhouette) { g.fillStyle = C.woodDark; g.beginPath(); g.moveTo(Lg, 1.5); g.lineTo(x0, h / 3); g.lineTo(x0, h); g.lineTo(Lg, 4.5); g.closePath(); g.fill(); }
  // Graphite point.
  g.fillStyle = paint(C.graphite); g.beginPath(); g.moveTo(0, 0); g.lineTo(Lg, -4.5); g.lineTo(Lg, 4.5); g.closePath(); g.fill();
  g.restore();
}
/** The pencil, tip at `tip`, body extending along `ang`; lift 0..1 raises it (bigger, shadow farther). */
export function drawPencil(g, o) {
  const { tip, s = 1, lift = 0, flip = 0, ang = 0.62, alpha = 1, colors } = o;
  if (alpha <= 0) return;
  const axisScale = Math.cos(clamp(flip) * Math.PI), end = axisScale >= 0 ? 'blue' : 'red', as = Math.max(.04, Math.abs(axisScale));
  const lz = 1 + lift * .35, sh = 3 + lift * 70 * s;
  const place = (dx, dy) => { g.translate(tip[0] + dx, tip[1] + dy); g.rotate(ang); g.scale(s * lz, s * lz); g.translate(180 * (1 - as), 0); };
  const a0 = g.globalAlpha;
  g.save(); g.globalAlpha = a0 * alpha * (.2 - lift * .08); place(sh * .8, sh * 1.1); pencilBody(g, end, as, colors, colors.shadow); g.restore();
  g.save(); g.globalAlpha = a0 * alpha; place(0, 0); pencilBody(g, end, as, colors, null); g.restore();
}
