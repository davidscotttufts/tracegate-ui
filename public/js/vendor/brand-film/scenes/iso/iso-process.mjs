/**
 * iso-process: an isometric process explainer: a dashed route runs
 * across a paper ground, each step's platform and building rises in turn with a
 * label pin (title, figure, unit, Isotype icon grid), a marker walks the route,
 * and an optional circular detail inset closes on one step while the rest of
 * the scene desaturates (the one-colour exception).
 *
 * Scene layer adapted from the film of Lemo-Opuscar
 * styles/iso-infographic/demo (drawing engine ported in ./engine.mjs; pins,
 * insets, tracking ring, cut line, icon grids and desaturation used as the film
 * uses them), https://github.com/lemomo-ai/lemo-opuscar at commit
 * 439b98af08b04400f8fd8a8dd19cd773c0c96532.
 * MIT, Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab.
 *
 * What changed: the film's fixed world, camera path and timeline are replaced
 * by a layout computed from params (1–6 steps, each with label, figure, unit,
 * icon, count, shape and colour) and a phase-driven schedule (Lemo seconds
 * t = phase × durationSeconds; only the ring's dash crawl and the walker's bob
 * run in seconds). Scenery is placed with mulberry32 seeded from params.
 * Every colour comes from the brand palette through isoPalette(T); a step
 * chooses its colour by role (tone: accent, second or muted).
 * No demo world, copy, facts, fonts or images were copied.
 */
import { minAlpha } from '../../color.mjs';
import { ease, mulberry32 } from '../../core/easing.mjs';
import { Iso, isoPalette, ICON, C30, TAU, clamp, lerp, seg, eo, back, haloText, pin, inset, ring, cutLine, iconGrid, person, shape, sparkPath } from './engine.mjs';

const W = 1920, H = 1080;
const text = max => ({ type: 'string', maxLength: max });
export const MAX_STEPS = 6, MAX_ICONS = 24;
/** Colour by role: the brand accent, its second colour or its muted tone. */
export const TONES = ['accent', 'second', 'muted'];
export const tone = { type: 'string', enum: TONES };
export const SHAPES = ['block', 'tower', 'house', 'silo', 'tank', 'spark'];
export const ICONS = ['box', 'sack', 'sun', 'moon', 'bean', 'cherry'];

export const schema = {
  type: 'object', additionalProperties: false, required: ['steps'],
  properties: {
    durationSeconds: { type: 'number', minimum: 2, maximum: 60 },
    seed: { type: 'integer', minimum: 0, maximum: 2147483647 },
    title: text(60), subtitle: text(90),
    steps: {
      type: 'array', minItems: 1, maxItems: MAX_STEPS,
      items: {
        type: 'object', additionalProperties: false, required: ['label'],
        properties: {
          label: { type: 'string', pattern: '\\S', maxLength: 24 }, figure: text(10), unit: text(12),
          shape: { type: 'string', enum: SHAPES }, tone,
          icon: { type: 'string', enum: ICONS }, count: { type: 'integer', minimum: 0, maximum: MAX_ICONS },
        },
      },
    },
    inset: { type: 'object', additionalProperties: false, required: ['step'], properties: { step: { type: 'integer', minimum: 0, maximum: MAX_STEPS - 1 }, caption: text(40) } },
    walker: { type: 'string', enum: ['person', 'sphere', 'none'] },
    scenery: { type: 'boolean' },
  },
};

/** Validates params and resolves defaults; throws plain-language errors. */
export function processModel(params) {
  const steps = params?.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > MAX_STEPS) throw Error(`A process needs 1–${MAX_STEPS} steps.`);
  for (const s of steps) {
    if (typeof s?.label !== 'string' || !s.label.trim() || s.label.length > 24) throw Error('Each step needs a label of 1–24 characters.');
    if ((s.figure ?? '').length > 10 || (s.unit ?? '').length > 12) throw Error('Keep a figure to 10 characters and its unit to 12.');
    if (s.count !== undefined && !(Number.isInteger(s.count) && s.count >= 0 && s.count <= MAX_ICONS)) throw Error(`An icon count is a whole number from 0 to ${MAX_ICONS}.`);
    if (s.icon !== undefined && !ICONS.includes(s.icon)) throw Error(`Choose an icon from: ${ICONS.join(', ')}.`);
    if (s.shape !== undefined && !SHAPES.includes(s.shape)) throw Error(`Choose a shape from: ${SHAPES.join(', ')}.`);
    if (s.tone !== undefined && !TONES.includes(s.tone)) throw Error(`Choose a tone from: ${TONES.join(', ')}.`);
  }
  if (params.inset && !(params.inset.step >= 0 && params.inset.step < steps.length)) throw Error('The inset must point at one of the steps.');
  // Every step's pin finishes by 68 % (t0 of the last + 1.35 spans = .08 + (n + .35) spans), whatever n;
  // the focus and the detail inset follow by 80 %, so the last fifth of the scene is a still reading hold.
  const n = steps.length, span = .6 / (n + .35);
  return {
    steps: steps.map((s, i) => ({ shape: SHAPES[i % SHAPES.length], tone: TONES[i % TONES.length], ...s, t0: .08 + i * span })),
    n, span, title: params.title ?? '', subtitle: params.subtitle ?? '', inset: params.inset ?? null,
    D: params.durationSeconds ?? 8, seed: params.seed ?? 1, walker: params.walker ?? 'person', scenery: params.scenery ?? true,
    // Colours and faces come from style() (the brand palette), never from the public params.
    P: params.pal, col: params.pal ? { background: params.pal.bg, paper: params.pal.paper, ink: params.pal.ink, route: params.pal.ink } : null,
    font: params.font, labelFont: params.labelFont ?? params.font, bodyFont: params.bodyFont ?? params.font,
    // Unfocused steps dim, but never below the opacity that keeps their labels at 4.5:1; Lemo dimmed to 45 %.
    get fadeFloor() { return Math.max(0.45, minAlpha(this.col.ink, this.col.background, 4.5)); },
  };
}
const t3Of = (P, t) => P.tone[t] ?? P.tone.accent;

/** World positions: the steps run left → right on screen (+x, −y), zig-zagging in depth. */
export function processLayout(m) {
  const gap = 6.5, pos = m.steps.map((_, i) => { const u = (i - (m.n - 1) / 2) * gap, z = m.n > 1 ? (i % 2 ? 1.6 : -1.6) : 0; return [u + z, -u + z]; });
  const k = Math.min(30, 1100 / Math.max(1, (m.n - 1) * gap * 2 * C30)), shift = 130 / (C30 * k); // room on the right for the last pin
  return { pos, k, shift };
}
/** Times (phases) for step i. */
const FOCUS = [.66, .72], INSET = [.68, .8];
export const stepTimes = (m, i) => { const s = m.steps[i].t0, sp = m.span; return { route: [s - sp * .45, s], pad: [s - sp * .3, s + sp * .2], grow: [s, s + sp * .6], pin: [s + sp * .35, s + sp * 1.35] }; };

function building(iso, st, x, y, h, grow) {
  const P = iso.pal, t3 = t3Of(P, st.tone), H = h * grow;
  if (H <= .02) return;
  switch (st.shape) {
    case 'tower': iso.box(x - 1, y - 1, 0, 2, 2, H * 1.3, t3); iso.box(x - .6, y - .6, H * 1.3, 1.2, 1.2, .5 * grow, P.cream); break;
    case 'house': iso.box(x - 1.4, y - 1.2, 0, 2.8, 2.4, H * .6, P.cream); iso.roof(x - 1.4, y - 1.2, H * .6, 2.8, 2.4, 1.1 * grow, t3, { over: .15 }); break;
    case 'silo': iso.cyl(x, y, 0, 1.1, H, t3, { n: 20 }); iso.cone(x, y, H, 1.15, .9 * grow, P.cream, { n: 20 }); break;
    case 'tank': iso.cyl(x - 1.4, y, 1.1, 1.05, 2.8 * grow, t3, { axis: 'x', n: 18 }); iso.box(x - 1.2, y - .8, 0, .4, 1.6, .6, P.stone); iso.box(x + .8, y - .8, 0, .4, 1.6, .6, P.stone); break;
    case 'spark': shape(iso, sparkPath(4, 1.3), [x, y - .2, 1.4 + H * .4], { color: t3, depth: .5, scale: grow }); iso.box(x - .5, y - .5, 0, 1, 1, .4, P.stone); break;
    default: iso.box(x - 1.2, y - 1.2, 0, 2.4, 2.4, H, t3);
  }
}
const topOf = (st, h) => (st.shape === 'tower' ? h * 1.3 + .5 : st.shape === 'house' ? h * .6 + 1.1 : st.shape === 'silo' ? h + .9 : st.shape === 'tank' ? 2.2 : st.shape === 'spark' ? 1.4 + h * .4 + 1.3 : h);

function draw(g, m, phase, width, height) {
  const s = Math.min(width / W, height / H), sec = phase * m.D, L = processLayout(m), R = mulberry32(m.seed);
  g.save();
  g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none'; g.shadowBlur = 0; g.shadowColor = 'rgba(0,0,0,0)'; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
  g.fillStyle = m.col.ink; g.strokeStyle = m.col.ink; g.lineWidth = 1; g.lineCap = 'butt'; g.lineJoin = 'miter'; g.miterLimit = 10; g.lineDashOffset = 0; g.setLineDash([]);
  g.font = `20px ${m.font}`; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.letterSpacing = '0px'; g.direction = 'ltr'; g.imageSmoothingEnabled = true;
  g.translate((width - W * s) / 2, (height - H * s) / 2); g.scale(s, s);
  g.beginPath(); g.rect(0, 0, W, H); g.clip();
  g.fillStyle = m.col.background; g.fillRect(0, 0, W, H);

  const P = m.P, iso = new Iso(g, W, H, P); iso.font = m.labelFont;
  iso.cam = { x: L.shift / 2, y: -L.shift / 2, z: 1.2, k: L.k * (1 + .03 * ease('smooth', phase)) };
  const hi = m.inset ? m.inset.step : -1, focus = hi >= 0 ? ease('smooth', seg(phase, ...FOCUS)) : 0;
  iso.desat = .75 * focus;
  const heights = m.steps.map((_, i) => 2.2 + ((i * 7 + m.seed) % 3) * .6);

  // Ground decals: platforms (paper tiles) and scenery, then the buildings.
  m.steps.forEach((st, i) => {
    const [x, y] = L.pos[i], T = stepTimes(m, i), pad = back(seg(phase, ...T.pad), 1.6);
    iso.keep = i === hi;
    if (pad > 0) { const r = 2.6 * pad; iso.box(x - r, y - r, -.45, 2 * r, 2 * r, .45, P.cream, { bias: -50 }); }
    if (m.scenery) for (let k = 0; k < 2; k++) {                       // two trees per step, seeded
      const a = R() * TAU, d = 3.6 + R() * 1.2, tx = x + Math.cos(a) * d, ty = y + Math.sin(a) * d, tg = back(seg(phase, T.pad[0] + .02 * k, T.pad[1] + .02 * k), 2);
      if (tg > 0) { iso.cyl(tx, ty, 0, .12, .5 * tg, P.trunk, { n: 6 }); iso.cone(tx, ty, .45 * tg, .55 * tg, 1.5 * tg, P.leaf, { n: 8 }); }
    }
    building(iso, st, x, y, heights[i], back(seg(phase, ...T.grow), 1.4));
  });
  iso.keep = false;

  // Route: dashed cut line from step to step, drawn on just before each step rises.
  const routeScreen = L.pos.map(([x, y]) => iso.P(x, y, 0));
  let walkerAt = routeScreen[0], walking = false;
  iso.flush();
  for (let i = 1; i < m.n; i++) {
    const a = ease('ease-in-out', seg(phase, ...stepTimes(m, i).route));
    if (a <= 0) continue;
    const p0 = routeScreen[i - 1], p1 = routeScreen[i], mid = [lerp(p0[0], p1[0], .5), lerp(p0[1], p1[1], .5) + 26];
    g.save(); g.globalAlpha = 1 - .5 * focus; cutLine(g, [p0, mid, p1], a, { color: m.col.route, lw: 2.5, pal: P }); g.restore();
    walkerAt = a < .5 ? [lerp(p0[0], mid[0], a * 2), lerp(p0[1], mid[1], a * 2)] : [lerp(mid[0], p1[0], a * 2 - 1), lerp(mid[1], p1[1], a * 2 - 1)];
    walking = a < 1;
  }
  const showWalker = seg(phase, .04, .1) * (1 - focus);
  if (m.walker !== 'none' && showWalker > 0) {
    g.save(); g.globalAlpha = showWalker; g.translate(walkerAt[0], walkerAt[1]);
    if (m.walker === 'person') { const k = L.k * .55, bob = walking ? Math.abs(Math.sin(sec * 9)) * .12 : 0; g.scale(k, k); person(g, P, { h: 3, body: P.tone.second[1], face: 1, bob, arm: walking ? Math.sin(sec * 9) * .5 : .2 }); }
    else { g.beginPath(); g.arc(0, -10, 10, 0, TAU); g.fillStyle = P.tone.accent[1]; g.fill(); }
    g.restore();
  }
  // Tracking ring on the step being built.
  m.steps.forEach((_, i) => {
    const T = stepTimes(m, i), a = seg(phase, T.grow[0], T.grow[0] + m.span * .2) * (1 - seg(phase, T.pin[0], T.pin[0] + m.span * .4));
    if (a > 0) { const [sx, sy] = routeScreen[i]; ring(g, sx, sy, L.k * 3.4, a, sec, null, { color: m.col.ink, pal: P }); }
  });

  // Pins: label, figure, unit and icon grid; alternate sides and heights so neighbours do not collide.
  m.steps.forEach((st, i) => {
    const [x, y] = L.pos[i], T = stepTimes(m, i), a = seg(phase, ...T.pin);
    if (a <= 0) return;
    const dir = 1, up = (i % 2 ? 230 : 120) + (topOf(st, heights[i]) - 2) * L.k * .3, count = st.icon ? st.count ?? 0 : 0;
    const lit = count * eo(seg(phase, T.pin[0] + m.span * .5, T.pin[1]));
    pin(iso, x, y, topOf(st, heights[i]), {
      a, fade: 1 - (1 - m.fadeFloor) * focus * (i === hi ? 0 : 1), dir, up, len: 46, title: st.label.toUpperCase(), num: st.figure, unit: st.unit, family: m.labelFont,
      ink: m.col.ink, paper: m.col.paper, color: m.col.ink, haloColor: m.col.background, dot: t3Of(P, st.tone)[1],
      icons: count ? (gg, tx, ty, d) => { const cols = Math.min(count, 6), gap = 30; iconGrid(gg, d > 0 ? tx : tx - cols * gap, ty, count, lit, cols, gap, (q, px, py, sz, on) => (st.icon === 'box' ? ICON.box(q, P, px, py, sz, t3Of(P, st.tone), on) : ICON[st.icon](q, P, px, py, sz, on))); } : null,
    });
  });

  // Detail inset on one step.
  if (hi >= 0) {
    const a = seg(phase, ...INSET), st = m.steps[hi];
    if (a > 0) {
      const [ax, ay] = iso.P(L.pos[hi][0], L.pos[hi][1], topOf(st, heights[hi]) * .5), r = 140, cx = clamp(ax + (ax > W / 2 ? -380 : 380), r + 60, W - r - 60), cy = 800;
      inset(iso, ax, ay, cx, cy, r, a, (q, x, y, R, c) => {
        const mini = new Iso(q, W, H, P); mini.font = m.labelFont; mini.cam = { x: 0, y: 0, z: 1.4, k: R / 3.4 }; mini.W = 2 * x; mini.H = 2 * y + R * .25;
        building(mini, st, 0, 0, heights[hi], c); mini.flush();
      }, { ink: m.col.ink, paper: m.col.paper });
      const ca = seg(a, .6, 1);
      if (m.inset.caption && ca > 0) { g.save(); g.globalAlpha = ca; haloText(g, m.inset.caption, cx, cy + r + 48, { font: `600 26px ${m.labelFont}`, align: 'center', track: 2, color: m.col.ink, haloColor: m.col.background }); g.restore(); }
    }
  }

  // Title block.
  const ta = ease('smooth', seg(phase, 0, .08));
  if (ta > 0 && (m.title || m.subtitle)) {
    g.save(); g.globalAlpha = ta; g.translate(0, (1 - ta) * 12);
    if (m.title) haloText(g, m.title, 120, 130, { font: `600 50px ${m.font}`, track: 1, halo: false, color: m.col.ink });
    if (m.subtitle) haloText(g, m.subtitle, 120, 178, { font: `400 26px ${m.bodyFont}`, halo: false, color: m.col.ink });
    g.restore();
  }
  g.restore();
}

export function onScreenText(params, phase) {
  const m = processModel(params), out = [];
  if (phase > 0) out.push(m.title, m.subtitle);
  m.steps.forEach((st, i) => { if (seg(phase, ...stepTimes(m, i).pin) > .45) out.push(st.label.toUpperCase(), st.figure ?? '', st.unit ?? ''); });
  if (m.inset?.caption && seg(seg(phase, ...INSET), .6, 1) > 0) out.push(m.inset.caption);
  return out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

export default {
  id: 'iso-process',
  title: 'Isometric process',
  summary: 'Steps rise one by one as isometric buildings along a dashed route, each with a label pin and icon grid, and a detail inset closes on one step.',
  context: '2d',
  fit: 'design',
  ground: 'card',
  params: schema,
  example: {
    durationSeconds: 10, seed: 3,
    title: 'Process title', subtitle: 'A short line that frames the steps',
    steps: [
      { label: 'Step one', figure: '1', unit: 'unit', shape: 'house', icon: 'box', count: 4 },
      { label: 'Step two', figure: '2', unit: 'units', shape: 'silo', icon: 'sack', count: 6 },
      { label: 'Step three', figure: '3', unit: 'units', shape: 'tank', icon: 'sun', count: 3 },
      { label: 'Step four', figure: '4', unit: 'units', shape: 'tower', icon: 'cherry', count: 8 },
    ],
    inset: { step: 3, caption: 'Detail caption' },
  },
  style: (T) => ({ pal: isoPalette(T), font: T.font.headline, labelFont: T.font.label, bodyFont: T.font.body }),
  init(ctx) {
    return {
      draw({ phase, params, width, height }) { draw(ctx, processModel(params), clamp(phase), width, height); },
      dispose() {},
    };
  },
  text(params, phase) { return onScreenText(params, clamp(phase)); },
};

