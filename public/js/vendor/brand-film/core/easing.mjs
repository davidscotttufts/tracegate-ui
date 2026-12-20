/**
 * Motion curves: a closed, named catalog of pure easing functions and
 * staggered timing, for scene parts that are drawn as a pure function of time.
 *
 * Every export is a pure function of its arguments: no clock, no Math.random,
 * no DOM. The editor preview, the offline release and the MP4 frame capture
 * therefore agree on every frame.
 *
 * Ported code and its licences:
 *
 * - Rate functions, `lagged` and `sequenceTimings` are ports of
 *   manim/utils/rate_functions.py, Animation.get_sub_alpha and
 *   AnimationGroup.build_animations_with_timings from Manim Community v0.22.1
 *   (https://github.com/ManimCommunity/manim), MIT licence:
 *     Copyright (c) 2018 3Blue1Brown LLC
 *     Copyright (c) 2024, the Manim Community Developers
 * - `spring`, `monotone`, `track` and `mulberry32` are ports of core/lib.js from
 *   Lemo-Opuscar by Lemomo (LemoLab) (https://github.com/lemomo-ai/lemo-opuscar),
 *   MIT licence: Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab.
 *
 * The licence texts are in motion/NOTICE.md. Only MIT code was used; no
 * Lemo-Opuscar style prompt or guide (CC BY-NC 4.0) was copied.
 */

const clamp01 = t => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const finite = t => (Number.isFinite(t) ? t : 0);
/** Clamps the input to [0, 1] and pins the endpoints exactly (Manim's @unit_interval). */
const unit = f => t => { t = finite(t); return t <= 0 ? 0 : t >= 1 ? 1 : f(t); };
/** A curve that starts and ends at 0 (Manim's @zero). */
const zero = f => t => { t = finite(t); return t <= 0 || t >= 1 ? 0 : f(t); };
const sigmoid = x => 1 / (1 + Math.exp(-x));

export const linear = unit(t => t);
export const smooth = unit((t, inflection = 10) => {
  const error = sigmoid(-inflection / 2);
  return Math.min(Math.max((sigmoid(inflection * (t - 0.5)) - error) / (1 - 2 * error), 0), 1);
});
export const smoothstep = unit(t => 3 * t ** 2 - 2 * t ** 3);
export const smootherstep = unit(t => 6 * t ** 5 - 15 * t ** 4 + 10 * t ** 3);
export const smoothererstep = unit(t => 35 * t ** 4 - 84 * t ** 5 + 70 * t ** 6 - 20 * t ** 7);
export const rushInto = unit(t => 2 * smooth(t / 2));
export const rushFrom = unit(t => 2 * smooth(t / 2 + 0.5) - 1);
export const slowInto = unit(t => Math.sqrt(1 - (1 - t) * (1 - t)));
export const doubleSmooth = unit(t => (t < 0.5 ? 0.5 * smooth(2 * t) : 0.5 * (1 + smooth(2 * t - 1))));
export const thereAndBack = zero(t => smooth(t < 0.5 ? 2 * t : 2 * (1 - t)));
export function thereAndBackWithPause(t, pauseRatio = 1 / 3) {
  t = finite(t); if (t <= 0 || t >= 1) return 0;
  const a = 2 / (1 - pauseRatio);
  if (t < 0.5 - pauseRatio / 2) return smooth(a * t);
  if (t < 0.5 + pauseRatio / 2) return 1;
  return smooth(a - a * t);
}
/** Pulls back slightly before moving: a Bézier with control values [0, 0, p, p, 1, 1, 1]. */
export function runningStart(t, pullFactor = -0.5) {
  t = clamp01(finite(t)); if (t === 0 || t === 1) return t;
  const mt = 1 - t;
  return 15 * t ** 2 * mt ** 4 * pullFactor + 20 * t ** 3 * mt ** 3 * pullFactor + 15 * t ** 4 * mt ** 2 + 6 * t ** 5 * mt + t ** 6;
}
export const wiggle = (t, wiggles = 2) => thereAndBack(t) * Math.sin(wiggles * Math.PI * clamp01(finite(t)));
/** Compresses `f` into the window [a, b] of the whole animation (Manim's squish_rate_func). */
export const squish = (f, a = 0.4, b = 0.6) => t => {
  if (a === b) return a;
  t = finite(t);
  return f(t < a ? 0 : t > b ? 1 : (t - a) / (b - a));
};
export const lingering = unit(t => squish(x => x, 0, 0.8)(t));
export const exponentialDecay = unit((t, halfLife = 0.1) => 1 - Math.exp(-t / halfLife));

export const easeInSine = unit(t => 1 - Math.cos((t * Math.PI) / 2));
export const easeOutSine = unit(t => Math.sin((t * Math.PI) / 2));
export const easeInOutSine = unit(t => -(Math.cos(Math.PI * t) - 1) / 2);
export const easeInQuad = unit(t => t * t);
export const easeOutQuad = unit(t => 1 - (1 - t) * (1 - t));
export const easeInOutQuad = unit(t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2));
export const easeInCubic = unit(t => t ** 3);
export const easeOutCubic = unit(t => 1 - (1 - t) ** 3);
export const easeInOutCubic = unit(t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2));
export const easeInQuart = unit(t => t ** 4);
export const easeOutQuart = unit(t => 1 - (1 - t) ** 4);
export const easeInOutQuart = unit(t => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2));
export const easeInQuint = unit(t => t ** 5);
export const easeOutQuint = unit(t => 1 - (1 - t) ** 5);
export const easeInOutQuint = unit(t => (t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2));
export const easeInExpo = unit(t => 2 ** (10 * t - 10));
export const easeOutExpo = unit(t => 1 - 2 ** (-10 * t));
export const easeInOutExpo = unit(t => (t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2));
export const easeInCirc = unit(t => 1 - Math.sqrt(1 - t ** 2));
export const easeOutCirc = unit(t => Math.sqrt(1 - (t - 1) ** 2));
export const easeInOutCirc = unit(t => (t < 0.5 ? (1 - Math.sqrt(1 - (2 * t) ** 2)) / 2 : (Math.sqrt(1 - (-2 * t + 2) ** 2) + 1) / 2));
const C1 = 1.70158, C2 = C1 * 1.525, C3 = C1 + 1, C4 = (2 * Math.PI) / 3, C5 = (2 * Math.PI) / 4.5;
export const easeInBack = unit(t => C3 * t ** 3 - C1 * t ** 2);
export const easeOutBack = unit(t => 1 + C3 * (t - 1) ** 3 + C1 * (t - 1) ** 2);
export const easeInOutBack = unit(t => (t < 0.5 ? ((2 * t) ** 2 * ((C2 + 1) * 2 * t - C2)) / 2 : ((2 * t - 2) ** 2 * ((C2 + 1) * (t * 2 - 2) + C2) + 2) / 2));
export const easeInElastic = unit(t => -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * C4));
export const easeOutElastic = unit(t => 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * C4) + 1);
export const easeInOutElastic = unit(t => (t < 0.5 ? -(2 ** (20 * t - 10) * Math.sin((20 * t - 11.125) * C5)) / 2 : (2 ** (-20 * t + 10) * Math.sin((20 * t - 11.125) * C5)) / 2 + 1));
export const easeOutBounce = unit(t => {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) return n1 * (t - 1.5 / d1) ** 2 + 0.75;
  if (t < 2.5 / d1) return n1 * (t - 2.25 / d1) ** 2 + 0.9375;
  return n1 * (t - 2.625 / d1) ** 2 + 0.984375;
});
export const easeInBounce = unit(t => 1 - easeOutBounce(1 - t));
export const easeInOutBounce = unit(t => (t < 0.5 ? (1 - easeOutBounce(1 - 2 * t)) / 2 : (1 + easeOutBounce(2 * t - 1)) / 2));

/**
 * A damped spring that settles on exactly 1 at t = 1 (Lemo-Opuscar `spring`,
 * evaluated over a fixed settle span). Lemo's spring only approaches 1, which
 * would leave a logo or a number a few pixels off its mark; the last 15% of the
 * span blends onto the target with smootherstep so the end state is exact.
 */
export function spring(t, stiffness = 7, damping = 0.35, span = 2.4) {
  t = clamp01(finite(t)); if (t === 0 || t === 1) return t;
  const s = t * span, k = stiffness, z = Math.min(Math.max(damping, 0.05), 0.95);
  const raw = 1 - Math.exp(-z * k * s) * Math.cos(k * Math.sqrt(1 - z * z) * s * 1.6);
  const w = smootherstep((t - 0.85) / 0.15);
  return raw * (1 - w) + w;
}

/**
 * The closed catalog a scene chooses from. Names are stable identifiers a
 * scene saves; labels are what a person reads. Adding a curve is a reviewed change.
 */
export const EASINGS = Object.freeze({
  linear: { label: 'Even', fn: linear },
  smooth: { label: 'Smooth', fn: smooth },
  'ease-out': { label: 'Glide in', fn: easeOutCubic },
  'ease-in-out': { label: 'Ease in and out', fn: easeInOutCubic },
  'ease-out-expo': { label: 'Fast then gentle', fn: easeOutExpo },
  'running-start': { label: 'Wind-up', fn: runningStart },
  'overshoot': { label: 'Overshoot', fn: easeOutBack },
  'spring': { label: 'Spring', fn: spring },
  'bounce': { label: 'Bounce', fn: easeOutBounce },
  'elastic': { label: 'Elastic', fn: easeOutElastic },
  'rush-from': { label: 'Snap', fn: rushFrom },
  'slow-into': { label: 'Settle', fn: slowInto },
});
export const easingNames = Object.freeze(Object.keys(EASINGS));
export function ease(name, t) {
  const entry = EASINGS[name];
  if (!entry) throw Error(`Unknown easing "${name}". Choose one of: ${easingNames.join(', ')}.`);
  return entry.fn(t);
}

/**
 * Progress of item `index` of `count` when they start one after another with
 * overlap `lagRatio` (0 = all together, 1 = strictly one after another).
 * Port of Manim's Animation.get_sub_alpha; the easing is applied per item.
 */
export function lagged(t, index, count, lagRatio = 0.15, easing = 'smooth') {
  t = clamp01(finite(t));
  const n = Math.max(1, Math.floor(count)), lag = Math.min(Math.max(finite(lagRatio), 0), 1);
  const fullLength = (n - 1) * lag + 1;
  return ease(easing, clamp01(t * fullLength - index * lag));
}

/**
 * Start and end times for a sequence of animations with the given run times,
 * each starting `lagRatio` of the previous one's run time after it.
 * Port of Manim's AnimationGroup.build_animations_with_timings.
 */
export function sequenceTimings(runTimes, lagRatio = 1) {
  const out = []; let start = 0;
  runTimes.forEach((runTime, i) => {
    if (!(runTime >= 0)) throw Error('Run times must be non-negative numbers.');
    if (i > 0) start += runTimes[i - 1] * lagRatio;
    out.push({ start, end: start + runTime });
  });
  return out;
}

/** Manim's Write default: lag = min(4 / n, 0.2), so long text still finishes in its run time. */
export const writeLagRatio = count => Math.min(4 / Math.max(1, count), 0.2);

/** Monotone cubic (Fritsch–Carlson) keyframe interpolation: no overshoot between keys. */
export function monotone(keys) {
  if (!Array.isArray(keys) || !keys.length) throw Error('Keyframes need at least one key.');
  const n = keys.length, xs = keys.map(k => k[0]), ys = keys.map(k => k[1]);
  for (let i = 1; i < n; i++) if (!(xs[i] > xs[i - 1])) throw Error('Keyframe times must increase.');
  if (n === 1) return () => ys[0];
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); m[i] = k * a * d[i]; m[i + 1] = k * b * d[i]; }
  }
  return t => {
    t = finite(t);
    if (t <= xs[0]) return ys[0]; if (t >= xs[n - 1]) return ys[n - 1];
    let i = 0; while (t > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], u = (t - xs[i]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * ys[i + 1] + (u3 - u2) * h * m[i + 1];
  };
}
/** Several channels keyed together: keys are [time, [v0, v1, …]]. */
export function track(keys) {
  const dim = keys[0][1].length, fs = [];
  for (let j = 0; j < dim; j++) fs.push(monotone(keys.map(k => [k[0], k[1][j]])));
  return t => fs.map(f => f(t));
}

/** Seeded PRNG (mulberry32). Seed it from saved scene data, never from the clock. */
export function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
