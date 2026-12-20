// Plays brand-film's canvas scenes (vendor/brand-film, MIT) in Tracegate's own colours.
//
// A brand-film scene is a pure function of its phase, 0 to 1: the same phase always draws the same
// frame, and phase 1 is the true picture (a counter on its value, every bar at its height). Here a
// scene plays once, from 0 to 1, when it first shows and whenever its data changes; between changes
// it holds on its last frame and only redraws when the card is resized. With reduced motion
// (?still, or the OS setting) it goes straight to phase 1.
import { palette } from './vendor/brand-film/tokens.mjs';

// Tracegate's palette in brand-film's colour roles. "stage" is a dark card, "card" a slightly
// raised one; the accent is the floor's amber, and a genuine second series is teal.
const TOKENS = {
  colors: {
    stage: '#17120b', stageText: '#f3ead8', stageMuted: '#a99d86', stageRule: '#3d3426',
    card: '#1d170f', cardText: '#f3ead8', cardMuted: '#b3a68d', cardFaint: '#4a4030',
    accent: '#f5b324', accentOnStage: '#f5b324', accentOnCard: '#f5b324',
    support: '#4fd6c6',
  },
  fonts: {
    headline: 'ui-rounded, "SF Pro Rounded", -apple-system, "Segoe UI", system-ui, sans-serif',
    body: 'ui-sans-serif, -apple-system, "SF Pro Text", "Inter", "Segoe UI", system-ui, sans-serif',
    label: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, monospace',
  },
};
const still = () => document.body.classList.contains('still') || /[?&]still\b/.test(location.search) || matchMedia('(prefers-reduced-motion: reduce)').matches;
const ease = (t) => t; // the scenes ease themselves; time runs linearly
const DW = 1920, DH = 1080;

// A "design" scene centres a 1920 x 1080 picture with wide margins of its own. To fill a card, draw
// its last frame small once, find where it differs from its background, and later frames scale
// that area (in design units) to the card. Returns [x0, y0, x1, y1] or null for the whole frame.
function contentBox(scene, params) {
  const w = 480, h = 270, k = w / DW;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  try { const inst = scene.init(g, { pixelRatio: 1 }); inst.draw({ phase: 1, params, width: w, height: h }); inst.dispose?.(); } catch { return null; }
  const px = g.getImageData(0, 0, w, h).data, bg = [px[0], px[1], px[2]];
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    if (Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) > 30) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const pad = 6;
  return [Math.max(0, x0 - pad) / k, Math.max(0, y0 - pad) / k, Math.min(w, x1 + pad) / k, Math.min(h, y1 + pad) / k];
}

/**
 * Mount `scene` (a brand-film scene module's default export) in `el`.
 * Returns { set(params, key) }: set new data; a new `key` plays the scene again, the same key
 * only redraws its last frame with the new params.
 */
export function mountMotion(el, scene, { seconds = 2.4, ground } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'motion';
  el.append(canvas);
  const ctx = canvas.getContext('2d');
  const T = palette(TOKENS, ground ?? (scene.ground === 'card' ? 'card' : 'stage'));
  let inst = null, params = null, key, phase = 0, start = 0, raf = 0, box = null;
  const design = scene.fit === 'design';
  const size = () => {
    const dpr = Math.max(1, Math.min(2, devicePixelRatio || 1));
    const w = Math.max(1, Math.round(el.clientWidth * dpr)), h = Math.max(1, Math.round(el.clientHeight * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; inst?.dispose?.(); inst = scene.init(ctx, { pixelRatio: dpr }); }
    inst ??= scene.init(ctx, { pixelRatio: dpr });
  };
  const draw = () => {
    if (!params || !el.isConnected) return;
    size();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    let width = canvas.width, height = canvas.height;
    if (design && box) {
      // Scale the drawn area, not the whole design frame, to the card, and centre it.
      const [x0, y0, x1, y1] = box, k = Math.min(width / (x1 - x0), height / (y1 - y0));
      ctx.setTransform(k, 0, 0, k, (width - (x1 - x0) * k) / 2 - x0 * k, (height - (y1 - y0) * k) / 2 - y0 * k);
      width = DW; height = DH;
    }
    try { inst.draw({ phase, params, width, height }); } catch (e) { console.warn(`[motion] ${scene.id}:`, e.message); }
  };
  const tick = (now) => {
    phase = Math.min(1, ease((now - start) / (seconds * 1000)));
    draw();
    raf = phase < 1 ? requestAnimationFrame(tick) : 0;
  };
  new ResizeObserver(() => { if (!raf) draw(); }).observe(el);
  return {
    set(p, k) {
      const own = { ...p };
      if (scene.params?.properties?.durationSeconds && own.durationSeconds === undefined) own.durationSeconds = seconds;
      params = { ...scene.style(T, own), ...own };
      if (k !== key) {
        key = k;
        if (design) box = contentBox(scene, params);
        cancelAnimationFrame(raf);
        if (still()) { phase = 1; raf = 0; draw(); return; }
        phase = 0; start = performance.now(); raf = requestAnimationFrame(tick);
      } else if (!raf) draw();
    },
  };
}
