/**
 * Count-up numbers for stat scenes.
 *
 * The value shown at any moment is a pure function of the scene's progress, so a
 * seek to any frame shows the same digits the live stage showed. Formatting is
 * done here, not with Intl.NumberFormat: ICU data differs between the editor's
 * browser, Node and the pinned render image, and a stat must not change its
 * grouping between preview and MP4.
 *
 * Adapted from Manim Community v0.22.1 mobject/text/numbers.py (DecimalNumber:
 * num_decimal_places, include_sign, group_with_commas, unit) and
 * animation/numbers.py (ChangingDecimal / ChangeDecimalToValue), MIT licence,
 * Copyright (c) 2018 3Blue1Brown LLC and (c) 2024 the Manim Community Developers.
 * See motion/NOTICE.md.
 */
import { ease } from './easing.mjs';

const MAX_ABS = 1e15;
export const counterSchema = {
  type: 'object', additionalProperties: false, required: ['to'],
  properties: {
    from: { type: 'number', minimum: -MAX_ABS, maximum: MAX_ABS },
    to: { type: 'number', minimum: -MAX_ABS, maximum: MAX_ABS },
    decimals: { type: 'integer', minimum: 0, maximum: 4 },
    group: { type: 'boolean' },
    sign: { type: 'boolean' },
    prefix: { type: 'string', maxLength: 4 },
    suffix: { type: 'string', maxLength: 12 },
    groupSeparator: { type: 'string', enum: [',', '.', ' ', ' ', "'"] },
    decimalSeparator: { type: 'string', enum: ['.', ','] },
    easing: { type: 'string' },
  },
};

export function checkedCounter(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('A counter needs a target value.');
  const allowed = Object.keys(counterSchema.properties);
  if (Object.keys(raw).some(k => !allowed.includes(k))) throw Error('A counter has an unsupported setting.');
  const spec = { from: 0, decimals: 0, group: true, sign: false, prefix: '', suffix: '', groupSeparator: ',', decimalSeparator: '.', easing: 'ease-out-expo', ...raw };
  for (const k of ['from', 'to']) if (!Number.isFinite(spec[k]) || Math.abs(spec[k]) > MAX_ABS) throw Error('Counter values must be finite numbers within ±10^15.');
  if (!Number.isInteger(spec.decimals) || spec.decimals < 0 || spec.decimals > 4) throw Error('A counter shows 0–4 decimal places.');
  if (spec.groupSeparator === spec.decimalSeparator) throw Error('The thousands and decimal separators must differ.');
  if (!counterSchema.properties.groupSeparator.enum.includes(spec.groupSeparator) || !counterSchema.properties.decimalSeparator.enum.includes(spec.decimalSeparator)) throw Error('Choose a supported number separator.');
  if (typeof spec.prefix !== 'string' || spec.prefix.length > 4 || typeof spec.suffix !== 'string' || spec.suffix.length > 12) throw Error('Keep the counter prefix to 4 characters and the unit to 12.');
  ease(spec.easing, 0); // throws on an unknown easing name
  return spec;
}

/** Formats `value` the same way on every platform. */
export function formatNumber(value, { decimals = 0, group = true, sign = false, prefix = '', suffix = '', groupSeparator = ',', decimalSeparator = '.' } = {}) {
  const negative = value < 0 && Math.abs(value) >= 0.5 * 10 ** -decimals; // never print "-0"
  const fixed = Math.abs(value).toFixed(decimals);
  let [whole, fraction] = fixed.split('.');
  if (group) whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator);
  const signText = negative ? '−' : sign && value > 0 ? '+' : '';
  return `${signText}${prefix}${whole}${fraction ? decimalSeparator + fraction : ''}${suffix}`;
}

/**
 * The value at progress `t` (0–1). The end value is exact at t = 1.
 * The value is clamped between `from` and `to`: an overshooting easing (spring,
 * bounce, elastic) may move the number's position, but must never show a figure
 * the approved claim does not contain, such as 4.5M on the way to 4.2M.
 */
export function counterValue(spec, t) {
  if (t >= 1) return spec.to;
  const lo = Math.min(spec.from, spec.to), hi = Math.max(spec.from, spec.to);
  return Math.min(hi, Math.max(lo, spec.from + (spec.to - spec.from) * ease(spec.easing, t)));
}

/**
 * The text at progress `t`. `width` is the length of the widest string the
 * counter can show, so a renderer can reserve space (tabular digits) and the
 * layout never jumps while digits roll.
 */
export function counterText(spec, t) {
  const text = formatNumber(counterValue(spec, t), spec);
  const width = Math.max(formatNumber(spec.from, spec).length, formatNumber(spec.to, spec).length);
  return { text, width, final: formatNumber(spec.to, spec) };
}
