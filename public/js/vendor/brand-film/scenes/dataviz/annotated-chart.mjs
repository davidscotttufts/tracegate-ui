/**
 * annotated-chart — a pencil-annotated chart on paper: bars and/or
 * line series draw on with a stagger, colour-ramped by value, then a two-colour
 * pencil rings one data point, draws a leader and writes a note beside it.
 *
 * Scene layer adapted from the film timeline of Lemo-Opuscar
 * styles/dataviz/demo (engine.js drawing primitives, see ./engine.mjs; scene
 * sequencing after film.js/timeline.js: axis → marks → ring → leader → note →
 * caption), https://github.com/lemomo-ai/lemo-opuscar at commit
 * 439b98af08b04400f8fd8a8dd19cd773c0c96532.
 * MIT, Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab.
 *
 * What changed: the film's fixed 75 s beat grid and its single dataset are
 * replaced by a phase-driven schedule (Lemo seconds t = phase × durationSeconds;
 * only the dot pop/ripple and pencil timing are in seconds) and by params:
 * data as a chart (rows of { label, value }), labels, note and ramp choice;
 * the pencil is a #2 pencil in the brand's colours (pencilStyle 'classic' for the
 * school-pencil yellow) and writes at half Lemo's speed.
 * Colours and faces come from the brand's tokens (style). No demo data, copy,
 * fonts or images were copied.
 * Honesty: a bar's drawn height is value × growth with growth in [0, 1] from a
 * non-overshooting curve, exactly the value at the end; value labels appear
 * only once their bar is complete, and print the data value itself.
 */
import { lagged, ease } from '../../core/easing.mjs';
import { legible } from '../../color.mjs';
import { formatNumber } from '../../core/counter.mjs';
import {
  W, H, clamp, lerp, resetState, paperColors, makeRamp, rampRGB, rgb, applyCam, drawPaper,
  pencilStroke, leader, ringPath, handText, wrap, setType, dataDot, inkLine, inkBar, drawPencil,
} from './engine.mjs';

const text = max => ({ type: 'string', maxLength: max });
const numeric = { type: 'number', minimum: -1e9, maximum: 1e9 };
export const MAX_ROWS = 12, MAX_LINES = 3;

export const schema = {
  type: 'object', additionalProperties: false, required: ['chart'],
  properties: {
    durationSeconds: { type: 'number', minimum: 2, maximum: 60 },
    seed: { type: 'integer', minimum: 0, maximum: 2147483647 },
    kicker: text(40), title: text(80), caption: text(160),
    chart: {
      // A chart dataset: rows is required; the rest describe the data.
      type: 'object', additionalProperties: false, required: ['rows'],
      properties: {
        version: { type: 'integer', enum: [1] }, kind: { type: 'string', enum: ['bar', 'line'] }, mode: { type: 'string', enum: ['animated', 'reduced'] },
        source: text(160), date: text(10), units: text(24), denominator: text(120), axisMin: numeric, axisMax: numeric,
        rows: { type: 'array', minItems: 2, maxItems: MAX_ROWS, items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string', pattern: '\\S', maxLength: 16 }, value: numeric, revealAt: { type: 'number' } } } },
      },
    },
    lines: { type: 'array', maxItems: MAX_LINES, items: { type: 'object', additionalProperties: false, required: ['name', 'values'], properties: { name: { type: 'string', pattern: '\\S', maxLength: 16 }, values: { type: 'array', minItems: 2, maxItems: MAX_ROWS, items: numeric } } } },
    highlight: { type: 'object', additionalProperties: false, properties: { row: { type: 'integer', minimum: 0, maximum: MAX_ROWS - 1 }, rowLabel: { type: 'string', maxLength: 16 }, line: { type: 'integer', minimum: 0, maximum: MAX_LINES - 1 }, note: text(60) } },
    format: { type: 'object', additionalProperties: false, properties: { decimals: { type: 'integer', minimum: 0, maximum: 4 }, prefix: text(4), suffix: text(12) } },
    valueLabels: { type: 'boolean' }, pencil: { type: 'boolean' }, pencilStyle: { type: 'string', enum: ['brand', 'classic'] }, camera: { type: 'boolean' }, texture: { type: 'boolean' },
    ramp: { type: 'string', enum: ['diverging', 'sequential', 'mono'] }, rampCenter: numeric,
  },
};

// Schedule, as fractions of the scene (Lemo time t = phase × durationSeconds).
// Every reveal finishes by REVEAL_END, so the last third of the scene is a settled
// hold for reading.
// Lemo's original ran to .94, leaving the note half-written and the pencil on the
// chart for most of the hold.
export const REVEAL_END = 0.68;
// The pencil's part (ring, leader, note) runs at half Lemo's speed, so its writing can be followed.
const LEMO = { title: [0, .14], axis: [.03, .16], ticks: [.08, .2], grow: [.14, .58], line: [.2, .62], ring: [.62, .78], leader: [.76, .88], note: [.86, 1.1], caption: [1.04, 1.12] };
const K = REVEAL_END / 1.12;
export const SCHEDULE = Object.freeze(Object.fromEntries(Object.entries(LEMO).map(([k, [a, b]]) => [k, Object.freeze([a * K, b * K])])));
const BAR_LAG = .25;
const win = ([a, b], phase) => clamp((phase - a) / (b - a));

function niceStep(span, count) {
  const raw = span / Math.max(1, count), mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
}
function ticks(min, max) {
  const step = niceStep(max - min, 5), out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12)));
  return out;
}

/** Validates params and resolves defaults; throws plain-language errors. */
export function chartModel(params) {
  const c = params?.chart, rows = c?.rows;
  if (!Array.isArray(rows) || rows.length < 2 || rows.length > MAX_ROWS) throw Error(`A chart needs 2–${MAX_ROWS} rows.`);
  for (const r of rows) if (typeof r?.label !== 'string' || !r.label.trim() || r.label.length > 16 || !Number.isFinite(r.value) || Math.abs(r.value) > 1e9) throw Error('Each row needs a label of 1–16 characters and a finite value.');
  const lines = (params.lines ?? []).slice(0, MAX_LINES);
  if ((params.lines ?? []).length > MAX_LINES) throw Error(`Use at most ${MAX_LINES} extra line series.`);
  for (const l of lines) if (!Array.isArray(l.values) || l.values.length !== rows.length || !l.values.every(Number.isFinite)) throw Error('Each line series needs one finite value per row.');
  const kind = c.kind ?? 'bar', all = [...rows.map(r => r.value), ...lines.flatMap(l => l.values)];
  let axisMin = c.axisMin, axisMax = c.axisMax;
  if (axisMin === undefined || axisMax === undefined) {
    const lo = Math.min(...all, kind === 'bar' ? 0 : Infinity), hi = Math.max(...all, kind === 'bar' ? 0 : -Infinity);
    const step = niceStep((hi - lo) || Math.abs(hi) || 1, 5);
    axisMin ??= lo === 0 ? 0 : Math.floor(lo / step) * step; axisMax ??= hi === 0 ? 0 : Math.ceil(hi / step) * step;
    if (axisMax <= axisMin) axisMax = axisMin + step;
  }
  if (!(axisMax > axisMin)) throw Error('Choose an increasing axis range.');
  if (all.some(v => v < axisMin || v > axisMax)) throw Error('Every value must lie within the chosen axis.');
  if (kind === 'bar' && !(axisMin <= 0 && axisMax >= 0)) throw Error('Bar charts must include zero so bar lengths remain honest.');
  const h = params.highlight ?? {}, rowRef = h.rowLabel ?? h.row, hiRow = typeof rowRef === 'string' ? rows.findIndex(r => r.label === rowRef) : rowRef;
  if (rowRef !== undefined && !(hiRow >= 0 && hiRow < rows.length)) throw Error('The highlighted row is not in the data.');
  if (h.line !== undefined && h.line >= lines.length) throw Error('The highlighted line series does not exist.');
  const given = params.col;
  if (!given) throw Error('The chart needs the brand palette (style) to draw.');
  // Text colours pass 4.5:1 on the paper whatever the brand supplies. The
  // handwritten annotation is drawn with graphite grain down to 90 % opacity, so it
  // gets headroom (5.4:1 at full ink keeps ≥ 4.5:1 at the grain's floor).
  const col = { ...given, ink: legible(given.ink, given.paper, 4.5), inkSoft: legible(given.inkSoft, given.paper, 4.5), annotation: legible(given.annotation, given.paper, 5.4) };
  const values = rows.map(r => r.value), lo = Math.min(...values), hi = Math.max(...values);
  const rampKind = params.ramp ?? 'diverging';
  const center = params.rampCenter ?? values.reduce((a, b) => a + b, 0) / values.length, half = Math.max(...values.map(v => Math.abs(v - center))) || 1;
  const ramp = makeRamp(rampKind === 'sequential' ? col.sequential : col.diverging);
  const toU = v => (rampKind === 'sequential' ? (hi > lo ? ((v - lo) / (hi - lo)) * 2 - 1 : 1) : (v - center) / half);
  return {
    kind, rows, lines, axisMin, axisMax, ticks: ticks(axisMin, axisMax), units: c.units ?? '', source: c.source ?? '', date: c.date ?? '',
    highlight: rowRef === undefined ? null : { row: hiRow, line: h.line ?? null, note: h.note ?? '' },
    format: { decimals: 0, prefix: '', suffix: '', ...params.format }, col,
    colorOf: v => (rampKind === 'mono' ? col.annotation : rgb(rampRGB(ramp, clamp(toU(v), -1, 1)))),
    fonts: params.faces,
    D: params.durationSeconds ?? 8, seed: params.seed ?? 1, valueLabels: params.valueLabels ?? true,
    title: params.title ?? '', kicker: params.kicker ?? '', caption: params.caption ?? '',
    pencil: params.pencil ?? true, pencilStyle: params.pencilStyle ?? 'brand', camera: params.camera ?? true, texture: params.texture ?? true,
  };
}

/** Plot geometry in design units (1920 × 1080). */
export function chartLayout(m) {
  const left = 260, right = 1660, top = 270, bottom = 820, n = m.rows.length, slot = (right - left) / n, bw = Math.min(140, slot * .56);
  const yOf = v => bottom - ((v - m.axisMin) / (m.axisMax - m.axisMin)) * (bottom - top);
  return { left, right, top, bottom, slot, bw, yOf, cx: i => left + slot * (i + .5), bx: i => left + slot * (i + .5) - bw / 2, base: yOf(Math.min(m.axisMax, Math.max(m.axisMin, 0))) };
}

/** Growth of bar i in [0, 1] and the value it shows (never beyond the data). */
export function barGrowth(m, i, phase) {
  const g = lagged(win(SCHEDULE.grow, phase), i, m.rows.length, BAR_LAG, 'ease-out');
  return clamp(g);
}
const barDone = (m, i) => { const [a, b] = SCHEDULE.grow, n = m.rows.length, full = (n - 1) * BAR_LAG + 1; return a + (b - a) * ((i * BAR_LAG + 1) / full); };
const lineWin = k => [SCHEDULE.line[0] + k * .04, SCHEDULE.line[1] - (MAX_LINES - k) * .04]; // up to MAX_LINES + 1 staggered series
const fmt = (m, v) => formatNumber(v, m.format);
const seriesValues = (m, j) => (j === null ? m.rows.map(r => r.value) : m.lines[j].values);

/** Points of a series (j = null: the rows) cut at draw-on progress p (by x). */
function partial(pts, p) {
  if (p >= 1) return pts;
  const X = lerp(pts[0][0], pts[pts.length - 1][0], p), out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][0] <= X) { out.push(pts[i]); continue; }
    const k = (X - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0]); out.push([X, lerp(pts[i - 1][1], pts[i][1], k)]); break;
  }
  return out;
}

function draw(g, m, phase, width, height) {
  const L = chartLayout(m), s = Math.min(width / W, height / H), sec = phase * m.D;
  g.save(); resetState(g, m.col.ink);
  g.translate((width - W * s) / 2, (height - H * s) / 2); g.scale(s, s);
  g.beginPath(); g.rect(0, 0, W, H); g.clip();
  drawPaper(g, { paper: m.col.paper, dot: m.col.dot, fibre: m.col.ink, sheen: m.col.sheen, dots: m.texture ? .9 : 0, fibres: m.texture ? 120 : 0, seed: m.seed });

  // Highlight target (world units).
  const hl = m.highlight, lineKind = m.kind === 'line';
  let hp = null;
  if (hl) {
    const onLine = hl.line !== null || lineKind, v = seriesValues(m, hl.line)[hl.row];
    hp = { x: L.cx(hl.row), y: L.yOf(v), r: onLine ? 26 : L.bw * .72, onLine, v };
  }
  const zoom = m.camera && hp ? ease('smooth', win([.6 * K, .74 * K], phase)) : 0;
  g.save();
  applyCam(g, { x: lerp(W / 2, hp ? hp.x : W / 2, zoom * .22), y: lerp(H / 2, hp ? hp.y : H / 2, zoom * .22), zoom: 1 + .06 * zoom });

  // Title and kicker.
  const tp = win(SCHEDULE.title, phase);
  if (m.kicker) setType(g, m.kicker, L.left, 120, { size: 24, family: m.fonts.type, color: m.col.inkSoft, progress: tp, track: 2 });
  if (m.title) setType(g, m.title, L.left, 180, { size: 50, family: m.fonts.serif, weight: 500, color: m.col.ink, progress: tp });

  // Axis: gridlines, tick labels, units, baseline.
  const ax = win(SCHEDULE.axis, phase), tk = win(SCHEDULE.ticks, phase);
  m.ticks.forEach((v, i) => {
    const y = L.yOf(v), k = clamp(tk * (m.ticks.length + 2) - i, 0, 2) / 2;
    if (k <= 0) return;
    g.save(); g.globalAlpha = k; g.strokeStyle = m.col.rule; g.lineWidth = 1; g.lineCap = 'butt';
    g.beginPath(); g.moveTo(L.left, y); g.lineTo(lerp(L.left, L.right, ease('ease-out', k)), y); g.stroke(); g.restore();
    setType(g, fmt(m, v), L.left - 18, y + 7, { size: 22, family: m.fonts.type, color: m.col.inkSoft, align: 'right', alpha: k });
  });
  if (m.units) setType(g, m.units, L.left - 18, L.top - 34, { size: 22, family: m.fonts.type, color: m.col.inkSoft, progress: tk });
  pencilStroke(g, [[L.left - 10, L.base], [L.right + 10, L.base]], { color: m.col.ink, width: 2.2, progress: ax, seed: m.seed + 2, wobble: .3 });

  // Bars (kind 'bar').
  m.rows.forEach((r, i) => {
    const labelK = win([barDone(m, i) - .08, barDone(m, i)], phase);
    if (labelK > 0) setType(g, r.label, L.cx(i), L.bottom + 44, { size: 24, family: m.fonts.type, color: m.col.ink, align: 'center', progress: labelK });
    if (lineKind) return;
    const gr = barGrowth(m, i, phase);
    if (gr <= 0) return;
    const shown = gr >= 1 ? r.value : r.value * gr, isHi = hl && hl.line === null && hl.row === i;
    inkBar(g, L.bx(i), L.base, L.bw, L.yOf(shown), { fill: isHi ? m.col.accent : m.colorOf(r.value), stroke: m.col.ink, seed: m.seed + i, outline: clamp(gr * 1.4) });
    const vk = m.valueLabels ? win([barDone(m, i), barDone(m, i) + .05], phase) : 0;
    if (vk > 0) setType(g, fmt(m, r.value), L.cx(i), r.value >= 0 ? L.yOf(r.value) - 14 : L.yOf(r.value) + 30, { size: 24, family: m.fonts.type, weight: isHi ? 500 : 400, color: m.col.ink, align: 'center', alpha: vk });
  });

  // Line series: the rows (kind 'line') and the extra lines.
  const series = [...(lineKind ? [{ j: null, values: m.rows.map(r => r.value), color: m.col.ink, name: '' }] : []), ...m.lines.map((l, j) => ({ j, values: l.values, color: [m.col.accent, m.col.second, m.col.inkSoft][j], name: l.name }))];
  // End labels: past the last bar's right edge (never on a bar), spread at least 30 px apart vertically.
  const labelX = lineKind ? L.cx(m.rows.length - 1) + 18 : L.bx(m.rows.length - 1) + L.bw + 14;
  const labelY = new Map(series.map((sr, k) => [k, L.yOf(sr.values[sr.values.length - 1]) + 7]).filter((_, k) => series[k].name).sort((x, y) => x[1] - y[1])
    .reduce((acc, [k, y]) => { const prev = acc.at(-1); acc.push([k, prev && y - prev[1] < 30 ? prev[1] + 30 : y]); return acc; }, []));
  series.forEach((sr, k) => {
    const [a, b] = lineWin(k), p = ease('ease-in-out', win([a, b], phase));
    if (p <= 0) return;
    const pts = sr.values.map((v, i) => [L.cx(i), L.yOf(v)]);
    inkLine(g, partial(pts, p), { color: sr.color, width: 2.6 });
    const n = pts.length;
    pts.forEach(([x, y], i) => {
      const land = a + (b - a) * (n > 1 ? i / (n - 1) : 1), isHi = hl && hl.row === i && hl.line === sr.j && (sr.j !== null || lineKind);
      dataDot(g, x, y, isHi ? 9 : 7, isHi ? m.col.accent : sr.j === null ? m.colorOf(sr.values[i]) : sr.color, { fresh: (phase - land) * m.D, ring: m.col.ink });
    });
    const nk = win([b, b + .05], phase);
    if (sr.name && nk > 0) setType(g, sr.name, labelX, labelY.get(k), { size: 24, family: m.fonts.type, weight: 500, color: legible(sr.color, m.col.paper, 4.5), alpha: nk });
  });

  // Annotation: ring → leader → handwritten note, written by the pencil.
  let tip = null, writing = false;
  if (hp) {
    const ink = m.col.annotation, ringP = win(SCHEDULE.ring, phase), leadP = win(SCHEDULE.leader, phase), noteP = win(SCHEDULE.note, phase);
    const cy = hp.onLine ? hp.y : hp.y + (hp.v >= 0 ? hp.r * .15 : -hp.r * .15);
    const ring = ringPath(hp.x, cy, hp.r, m.seed);
    tip = pencilStroke(g, ring, { color: ink, width: 2.2, progress: ringP, seed: m.seed + 5, wobble: .5 }); writing = ringP > 0 && ringP < 1;
    const side = hp.x > W / 2 ? -1 : 1, size = 40, font = `500 ${size}px ${m.fonts.hand}`;
    const lines = hl.note ? wrap(g, hl.note, font, 460) : [];
    const nx = hp.x + side * (hp.r + 150), ny = clamp(hp.y - hp.r - 110 - (lines.length - 1) * size, 250, H - 200);
    if (lines.length) {
      const start = [nx - side * 14, ny + (lines.length - 1) * size * 1.05 + 10], end = [hp.x + side * hp.r * .9, cy - hp.r * .45];
      if (leadP > 0) { tip = leader(g, start, end, { color: ink, progress: leadP, seed: m.seed + 7, width: 1.8 }); writing = leadP < 1; }
      const total = lines.reduce((a, l) => a + l.length, 0); let done = 0;
      lines.forEach((ln, i) => {
        const lp = clamp((noteP * total - done) / ln.length); done += ln.length;
        if (lp <= 0) return;
        const r = handText(g, ln, nx, ny + i * size * 1.05, { size, color: ink, progress: lp, align: side < 0 ? 'right' : 'left', family: m.fonts.hand, seed: m.seed });
        if (lp < 1 || (i === lines.length - 1)) { tip = r.tip; writing = lp < 1; }
      });
    }
    // The pencil: comes in lifted, writes, leaves lifted.
    const t0 = SCHEDULE.ring[0] - .07, t1 = (lines.length ? SCHEDULE.note[1] : SCHEDULE.ring[1]) + .1;
    if (m.pencil && phase > t0 && phase < t1) {
      const enter = ease('smooth', win([t0, SCHEDULE.ring[0]], phase)), exit = ease('smooth', win([t1 - .1, t1], phase));
      const at = tip ?? ring[0], away = 1 - enter + exit, lift = clamp(away + (writing ? 0 : .15));
      drawPencil(g, { tip: [at[0] + away * 620, at[1] + away * 450], s: 1, lift, colors: { blue: ink, red: m.col.accent, wood: m.col.wood, shadow: m.col.shadow, classic: m.pencilStyle === 'classic' }, ang: .62 + Math.sin(sec * 3) * .02 * (writing ? 1 : 0) });
    }
  }
  g.restore();

  // Caption and source (screen-fixed, outside the camera).
  const cp = win(SCHEDULE.caption, phase);
  if (cp > 0 && (m.caption || m.source)) {
    g.save(); g.globalAlpha = 1; g.strokeStyle = m.col.ink; g.lineWidth = 1; g.lineCap = 'butt';
    g.beginPath(); g.moveTo(L.left, 925); g.lineTo(L.left + 1000 * ease('ease-out', clamp(cp * 1.4)), 925); g.stroke(); g.restore();
    if (m.caption) {
      const words = m.caption.split(/\s+/).filter(Boolean), font = `400 34px ${m.fonts.serif}`;
      g.save(); g.font = font; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = m.col.ink;
      const sp = g.measureText(' ').width; let x = L.left, y = 972;
      words.forEach((w, i) => {
        const ww = g.measureText(w).width; if (x > L.left && x + ww > L.left + 1400) { x = L.left; y += 40; }
        const k = clamp(cp * (words.length + 3) - i, 0, 3) / 3;
        if (k > 0) { g.globalAlpha = k; g.fillText(w, x, y + (1 - k) * 6); }
        x += ww + sp;
      });
      g.restore();
    }
    const src = [m.source, m.date].filter(Boolean).join(' · ');
    if (src) setType(g, src, L.left, 1050, { size: 22, family: m.fonts.type, color: m.col.inkSoft, progress: cp });
  }
  g.restore();
}

export function onScreenText(params, phase) {
  const m = chartModel(params), out = [], cut = (s, p) => s.slice(0, Math.round(s.length * clamp(p)));
  const tp = win(SCHEDULE.title, phase);
  if (tp > 0) out.push(cut(m.kicker, tp), cut(m.title, tp));
  if (win(SCHEDULE.ticks, phase) > 0) out.push(m.units, ...m.ticks.map(v => fmt(m, v)));
  m.rows.forEach((r, i) => {
    if (win([barDone(m, i) - .08, barDone(m, i)], phase) > 0) out.push(r.label);
    if (m.kind === 'bar' && m.valueLabels && phase > barDone(m, i)) out.push(fmt(m, r.value));
  });
  [...(m.kind === 'line' ? [''] : []), ...m.lines.map(l => l.name)].forEach((name, k) => { if (name && phase > lineWin(k)[1]) out.push(name); });
  if (m.highlight?.note && phase > SCHEDULE.note[0]) out.push(cut(m.highlight.note, win(SCHEDULE.note, phase)));
  const cp = win(SCHEDULE.caption, phase);
  if (cp > 0) { const words = m.caption.split(/\s+/).filter(Boolean); out.push(words.filter((_, i) => cp * (words.length + 3) - i > 0).join(' '), [m.source, m.date].filter(Boolean).join(' · ')); }
  return out.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

export default {
  id: 'annotated-chart',
  title: 'Annotated chart',
  summary: 'Bars or lines draw on over a paper sheet, then a pencil rings one point, draws a leader and handwrites a note beside it.',
  context: '2d',
  fit: 'design',
  ground: 'card',
  params: schema,
  example: {
    durationSeconds: 8, seed: 1,
    kicker: 'Kicker', title: 'Chart title',
    chart: { kind: 'bar', units: 'Units', source: 'Source name', axisMin: 0, axisMax: 40, rows: [{ label: 'A', value: 12 }, { label: 'B', value: 18 }, { label: 'C', value: 15 }, { label: 'D', value: 24 }, { label: 'E', value: 31 }, { label: 'F', value: 27 }] },
    lines: [{ name: 'Series 2', values: [10, 14, 16, 19, 22, 25] }],
    highlight: { rowLabel: 'E', note: 'Note about this point' },
    caption: 'One sentence that explains the chart.',
  },
  style: (T) => ({
    col: paperColors(T),
    faces: { hand: T.font.label, type: T.font.label, serif: T.font.headline },
  }),
  init(ctx) {
    return {
      draw({ phase, params, width, height }) { draw(ctx, chartModel(params), clamp(phase), width, height); },
      dispose() {},
    };
  },
  text(params, phase) { return onScreenText(params, clamp(phase)); },
};

