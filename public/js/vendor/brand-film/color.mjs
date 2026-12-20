/**
 * Colour arithmetic for canvas scenes: hex parsing, WCAG contrast, mixing.
 * Scenes draw only with the brand's tokens (tokens.mjs) and colours mixed from
 * them; nothing here invents a hue. `legible` and `minAlpha` find the least
 * change that keeps a token readable on a ground (a dimmed label, a shade),
 * moving only lightness. Pure: the same inputs always give the same output.
 */

/** '#rgb' | '#rrggbb' → [r, g, b] (0–255), or null. */
export function parseHex(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map(c => c + c).join('') : m[1];
  const n = parseInt(h, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
export const toHex = ([r, g, b]) => '#' + [r, g, b].map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');

/** WCAG 2 relative luminance of an [r, g, b]. */
export function luminance([r, g, b]) {
  const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
/** WCAG 2 contrast ratio between two colours (hex strings or [r, g, b]). */
export function contrast(a, b) {
  const x = luminance(typeof a === 'string' ? parseHex(a) : a), y = luminance(typeof b === 'string' ? parseHex(b) : b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function toHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl([h, s, l]) {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const c = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [c(h + 1 / 3) * 255, c(h) * 255, c(h - 1 / 3) * 255];
}

/**
 * `fg` adjusted to at least `ratio` contrast with `bg` (both '#rrggbb'). Lightens
 * on a dark ground, darkens on a light one (whichever direction can reach the
 * ratio, preferring away from the ground), by binary search on HSL lightness.
 * Returns '#rrggbb'. Inputs that are not hex colours are returned unchanged.
 */
export function legible(fg, bg, ratio = 4.5) {
  const f = parseHex(fg), g = parseHex(bg);
  if (!f || !g) return fg;
  if (contrast(f, g) >= ratio) return toHex(f);
  const [h, s, l] = toHsl(f), lg = luminance(g);
  const towards = lg < 0.18 ? [1, 0] : [0, 1];  // try away from the ground first
  for (const end of towards) {
    if (contrast(fromHsl([h, s, end]), g) < ratio) continue;
    let lo = l, hi = end;
    for (let i = 0; i < 24; i++) { const mid = (lo + hi) / 2; if (contrast(fromHsl([h, s, mid]), g) >= ratio) hi = mid; else lo = mid; }
    // Rounding to whole channel values can land just under the ratio: step on until the hex itself passes.
    for (let k = 0; k <= 256; k++) {
      const l2 = hi + (end - hi) * Math.min(1, k / 256), hex = toHex(fromHsl([h, s, l2]));
      if (contrast(hex, g) >= ratio) return hex;
    }
  }
  return lg < 0.18 ? '#ffffff' : '#000000';
}

/**
 * The lowest opacity at which `fg` drawn over `bg` still has `ratio` contrast with
 * `bg` (for dimming an element without making it unreadable). 1 when even full
 * opacity falls short, so callers never dim a colour that is already too weak.
 */
export function minAlpha(fg, bg, ratio = 4.5) {
  const f = parseHex(fg), g = parseHex(bg);
  if (!f || !g) return 1;
  const at = a => contrast(f.map((v, i) => v * a + g[i] * (1 - a)), g);
  if (at(1) < ratio) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (at(mid) >= ratio) hi = mid; else lo = mid; }
  return Math.ceil(hi * 1000) / 1000;
}

/** a and b ('#rrggbb') mixed k of the way from a to b, as '#rrggbb'. */
export function mix(a, b, k) {
  const x = parseHex(a), y = parseHex(b);
  if (!x || !y) return a;
  return toHex(x.map((v, i) => v + (y[i] - v) * Math.min(1, Math.max(0, k))));
}
/** '#rrggbb' at opacity a, as 'rgba(r,g,b,a)'. */
export function alpha(hex, a) {
  const c = parseHex(hex) ?? [0, 0, 0];
  return `rgba(${c[0]},${c[1]},${c[2]},${Math.round(Math.min(1, Math.max(0, a)) * 1000) / 1000})`;
}
