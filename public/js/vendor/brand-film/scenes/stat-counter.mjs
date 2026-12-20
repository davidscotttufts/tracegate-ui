/**
 * stat-counter: a headline figure that counts up and lands exactly on its
 * value, with an accent rule that grows under it and a label that settles in.
 * The reference scene for the canvas scenes: pure, seekable, sets every piece
 * of drawing state it paints with, colours and faces only from the palette.
 *
 * The figure is sized to the box, so it fits a 16:9, 9:16 or 1:1 stage: the
 * widest text the counter can show (counterText's `width`) decides the size.
 */
import { checkedCounter, counterText, counterSchema } from '../core/counter.mjs';
import { ease, squish } from '../core/easing.mjs';

const clamp = (t) => Math.min(1, Math.max(0, t));
export default {
  id: 'stat-counter',
  title: 'Stat counter',
  summary: 'A figure counts up and lands exactly on its value; an accent rule grows under it and the label settles in.',
  context: '2d',
  fit: 'fill',
  ground: 'stage',
  params: {
    type: 'object', additionalProperties: false, required: ['counter', 'label'],
    properties: {
      counter: counterSchema,
      label: { type: 'string', maxLength: 80 },
    },
  },
  example: { counter: { to: 4.2, decimals: 1, prefix: '$', suffix: 'M', easing: 'ease-out-expo' }, label: 'Pipeline added this quarter' },
  style: (T) => ({ ink: T.ink, accent: T.fill, figure: T.accent, font: T.font.headline, labelFont: T.font.body }),
  events: () => [{ name: 'land', phase: 0.8 }],
  init(ctx) {
    return {
      draw({ phase, params, width, height }) {
        const spec = checkedCounter(params.counter);
        const count = clamp(phase / 0.8), rule = squish((t) => ease('ease-out', t), 0.1, 0.7)(phase), label = squish((t) => ease('smooth', t), 0.35, 0.75)(phase);
        const { text, width: chars } = counterText(spec, count);
        // The figure fills at most 80 % of the width at its widest, and a quarter of the height.
        const size = Math.round(Math.min(height * 0.24, (width * 0.8) / (Math.max(chars, 3) * 0.62)));
        const left = width * 0.1, base = height * 0.5 + size * 0.2;
        ctx.save();
        ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over'; ctx.filter = 'none'; ctx.shadowBlur = 0; ctx.shadowColor = 'rgba(0,0,0,0)';
        ctx.font = `700 ${size}px ${params.font}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = params.figure;
        ctx.fillText(text, left, base);
        ctx.fillStyle = params.accent; ctx.fillRect(left, base + size * 0.18, width * 0.5 * rule, Math.max(4, height * 0.012));
        const labelSize = Math.round(Math.min(height * 0.05, (width * 0.8) / Math.max(12, params.label.length * 0.55)));
        ctx.globalAlpha = label; ctx.font = `500 ${labelSize}px ${params.labelFont}`; ctx.fillStyle = params.ink;
        ctx.fillText(params.label, left, base + size * 0.18 + labelSize * 1.9 + (1 - label) * height * 0.02);
        ctx.restore();
      },
      dispose() {},
    };
  },
  text(params, phase) {
    const spec = checkedCounter(params.counter);
    return `${counterText(spec, clamp(phase / 0.8)).text} ${phase >= 0.35 ? params.label : ''}`.trim();
  },
};
