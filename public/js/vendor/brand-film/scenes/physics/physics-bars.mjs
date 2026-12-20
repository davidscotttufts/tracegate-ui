/**
 * physics-bars: 2.5D stat bars that drop in and settle on the floor
 * (closed-form physics; no baking, no WebGL).
 *
 * Each bar is an isometric box (front, side and top faces shaded from the
 * brand's accent fill). Its HEIGHT is always exactly its data value; only its
 * vertical POSITION moves, by `dropSettle` from core/physics.mjs: it falls from above
 * the frame, bounces with restitution and rests exactly on the floor. Bars start
 * one after another; the value label appears once a bar is at rest, so a number
 * is never shown next to a bar that is not at its true height.
 */
import { dropSettle } from '../../core/physics.mjs';
import { formatNumber } from '../../core/counter.mjs';
import { clamp, finite, resetState, shade, seconds } from './common.mjs';

export const MAX_BARS = 12;
const DEFAULTS = { font: 'sans-serif', duration: 4.5, restitution: 0.35, stagger: 0.12, maxBounces: 3, decimals: 0, prefix: '', suffix: '' };

/**
 * Geometry of every bar at a phase (pixels). Exported for tests: `height` is the
 * drawn front-face height and never differs from `valueHeight`.
 */
export function barLayout(rawParams, phase, width, height) {
  const params = { ...DEFAULTS, ...rawParams };
  const bars = (Array.isArray(params.bars) ? params.bars : []).slice(0, MAX_BARS);
  const n = Math.max(1, bars.length), D = Math.max(1, finite(params.duration, 4.5)), e = clamp(finite(params.restitution, 0.35), 0, 0.8);
  const values = bars.map(b => Math.max(0, finite(b.value)));
  const max = Math.max(finite(params.max, 0), ...values, 1e-9);
  const left = width * 0.1, right = width * 0.9, floor = height * 0.8, chartH = height * 0.56;
  const slot = (right - left) / n, bw = slot * 0.56, depth = bw * 0.32, dx = depth * Math.cos(Math.PI / 6), dy = depth * 0.5;
  // Timing: every bar must rest by 75 % of the scene; the fall time and stagger shrink to fit.
  const stagger = Math.min(clamp(finite(params.stagger, 0.12), 0, 1), (0.3 * D) / n);
  const settleFactor = (1 + e) / (1 - e);
  const T0 = clamp((0.75 * D - (n - 1) * stagger) / settleFactor, 0.2, 0.6);
  const highest = floor + chartH + dy + 8, g = (2 * highest) / (T0 * T0);
  const t = seconds(phase, D);
  return bars.map((bar, i) => {
    const valueHeight = (values[i] / max) * chartH, h0 = floor + valueHeight + dy + 8;  // starts fully above the frame
    const drop = dropSettle({ height: h0, gravity: g, restitution: e, maxBounces: params.maxBounces, restHeight: 1.5 });
    const start = i * stagger, state = drop.at(t - start), bottom = floor - state.y;
    return {
      label: String(bar.label ?? ''), value: values[i], x: left + slot * i + (slot - bw - dx) / 2, width: bw, dx, dy,
      bottom, top: bottom - valueHeight, height: valueHeight, valueHeight, lift: state.y, atRest: state.atRest,
      restAt: start + drop.restTime, labelAlpha: state.atRest ? clamp((t - start - drop.restTime) / 0.3) : 0,
    };
  });
}

function box(ctx, b, color) {
  const { x, top, bottom, width: w, dx, dy } = b;
  ctx.fillStyle = color; ctx.fillRect(x, top, w, bottom - top);
  ctx.fillStyle = shade(color, -0.28);
  ctx.beginPath(); ctx.moveTo(x + w, top); ctx.lineTo(x + w + dx, top - dy); ctx.lineTo(x + w + dx, bottom - dy); ctx.lineTo(x + w, bottom); ctx.closePath(); ctx.fill();
  ctx.fillStyle = shade(color, 0.3);
  ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x + w, top); ctx.lineTo(x + w + dx, top - dy); ctx.lineTo(x + dx, top - dy); ctx.closePath(); ctx.fill();
}

const valueText = (params, v) => formatNumber(v, { decimals: clamp(Math.floor(finite(params.decimals, 0)), 0, 4), prefix: params.prefix ?? '', suffix: params.suffix ?? '' });

export default {
  id: 'physics-bars',
  title: 'Physics bars',
  summary: 'Isometric stat bars drop in one after another, bounce and settle on the floor; each value appears once its bar is at rest.',
  context: '2d',
  fit: 'fill',
  ground: 'card',
  params: {
    type: 'object', additionalProperties: false, required: ['bars'],
    properties: {
      bars: { type: 'array', minItems: 1, maxItems: MAX_BARS, items: { type: 'object', additionalProperties: false, required: ['label', 'value'], properties: { label: { type: 'string', maxLength: 24 }, value: { type: 'number', minimum: 0, maximum: 1e9 } } } },
      title: { type: 'string', maxLength: 80 }, max: { type: 'number', minimum: 0.001 },
      duration: { type: 'number', minimum: 1, maximum: 30 }, restitution: { type: 'number', minimum: 0, maximum: 0.8 },
      stagger: { type: 'number', minimum: 0, maximum: 1 }, maxBounces: { type: 'integer', minimum: 0, maximum: 6 },
      decimals: { type: 'integer', minimum: 0, maximum: 4 }, prefix: { type: 'string', maxLength: 4 }, suffix: { type: 'string', maxLength: 12 },
    },
  },
  example: {
    title: 'Pipeline by quarter', suffix: 'M', prefix: '$', decimals: 1,
    bars: [{ label: 'Q1', value: 1.8 }, { label: 'Q2', value: 2.6 }, { label: 'Q3', value: 3.1 }, { label: 'Q4', value: 4.2 }],
  },
  style: (T) => ({ color: T.fill, ink: T.ink, rule: T.rule, font: T.font.body, titleFont: T.font.headline }),
  events: (params) => {
    const p = { ...DEFAULTS, ...params }, D = Math.max(1, finite(p.duration, 4.5));
    return barLayout(p, 0, 1280, 720).map((b, i) => ({ name: `land-${i + 1}`, phase: clamp(b.restAt / D) }));
  },
  init(ctx) {
    return {
      draw({ phase, params, width, height }) {
        const p = { ...DEFAULTS, ...params }, layout = barLayout(p, phase, width, height), t = seconds(phase, p.duration);
        const floor = height * 0.8, family = p.font, intro = clamp(t / 0.4), u = Math.min(width, height);
        // Type is sized from the frame's shorter side, then shrunk so a line fits its room.
        const fit = (weight, px, fam, s, room) => {
          ctx.font = `${weight} ${px}px ${fam}`;
          const w = ctx.measureText(s).width;
          if (w > room) { px = Math.max(6, Math.floor((px * room) / w)); ctx.font = `${weight} ${px}px ${fam}`; }
          return px;
        };
        ctx.save();
        resetState(ctx);
        if (p.title) {
          ctx.globalAlpha = intro; ctx.fillStyle = p.ink; fit(600, Math.round(u * 0.07), p.titleFont ?? family, p.title, width * 0.8);
          ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText(p.title, width * 0.1, height * 0.07);
        }
        ctx.globalAlpha = intro; ctx.fillStyle = p.rule ?? shade(p.ink, 0.8); ctx.fillRect(width * 0.08, floor, width * 0.84, Math.max(2, height * 0.003));
        const slot = layout.length ? (width * 0.8) / layout.length : width;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.fillStyle = p.ink;
        for (const b of layout) { fit(500, Math.round(u * 0.045), family, b.label, slot * 0.92); ctx.fillText(b.label, b.x + b.width / 2, floor + u * 0.035); }
        for (const b of layout) {
          if (b.top > height || b.bottom < -b.dy) continue;  // still above the frame
          // A contact shadow that darkens as the bar nears the floor.
          const near = 1 - clamp(b.lift / (height * 0.4));
          if (near > 0) {
            ctx.globalAlpha = 0.16 * near; ctx.fillStyle = p.ink;
            ctx.beginPath(); ctx.ellipse(b.x + (b.width + b.dx) / 2, floor, (b.width / 2 + b.dx) * (0.7 + 0.3 * near), b.dy + 2, 0, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = 1; box(ctx, b, p.color);
          if (b.labelAlpha > 0) {
            ctx.globalAlpha = b.labelAlpha; ctx.fillStyle = p.ink; fit(700, Math.round(u * 0.055), family, valueText(p, b.value), slot * 0.92);
            ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText(valueText(p, b.value), b.x + (b.width + b.dx) / 2, b.top - b.dy - height * 0.012);
          }
        }
        ctx.restore();
      },
      dispose() {},
    };
  },
  text(params, phase) {
    const p = { ...DEFAULTS, ...params }, layout = barLayout(p, phase, 1280, 720);
    const shown = layout.map(b => (b.labelAlpha > 0 ? `${b.label} ${valueText(p, b.value)}` : b.label)).join(', ');
    return `${p.title ? `${p.title}: ` : ''}${shown}`.slice(0, 1000);
  },
};
