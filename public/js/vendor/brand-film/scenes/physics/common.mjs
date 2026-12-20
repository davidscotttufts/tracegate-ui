/**
 * Shared helpers for the closed-form physics scenes: drawing-state reset for a
 * shared context, colour shading and parameter guards. Colours always arrive
 * from the brand palette (each scene's style()); nothing here picks a hue.
 */
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const finite = (v, d = 0) => (Number.isFinite(v) ? v : d);
export const HEX = '^#[0-9a-fA-F]{6}$';

/** Sets every piece of state a paint reads, so nothing leaks in from an earlier draw. */
export function resetState(ctx) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none';
  ctx.shadowBlur = 0; ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.lineWidth = 1; ctx.strokeStyle = '#000000'; ctx.fillStyle = '#000000';
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.font = '16px sans-serif';
}

export function rgb(hex, fallback = '#000000') {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex ?? '') ? hex : fallback;
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
}
/** Mixes a colour towards white (amount > 0) or black (amount < 0). */
export function shade(hex, amount) {
  const t = clamp(Math.abs(amount)), to = amount >= 0 ? 255 : 0;
  const [r, g, b] = rgb(hex).map(c => Math.round(c + (to - c) * t));
  return `rgb(${r},${g},${b})`;
}
/** Seconds into the scene for a phase. */
export const seconds = (phase, duration) => clamp(finite(phase)) * duration;
