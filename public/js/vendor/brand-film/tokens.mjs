/**
 * The brand's tokens, as a canvas scene needs them.
 *
 * A canvas cannot read var(--video-*), so the page resolves the tokens once
 * (dom/tokens.mjs reads brand-tokens.css through the browser, oklch() and all)
 * into { colors, fonts }, and every scene draws from the palette for its ground
 * that `palette()` builds here. A scene never carries a colour or a face of its
 * own: its public params have no colour keys, and tests/motion-scenes.test.mjs
 * draws every scene with two different brands and fails on any hue that did not
 * change with the brand. White and black at any opacity are allowed, as light
 * and shadow, never as colour.
 *
 * Grounds. A scene sits on the stage (the brand's scene ground, usually dark)
 * or on the card (paper); the palette names roles relative to that ground, so
 * one scene works on either:
 *   ground   the ground colour          ink     text on it
 *   muted    secondary text             rule    hairlines, empty bars
 *   faint    the faintest mark          accent  the accent as text or a line on it
 *   fill     the accent as a fill       second  a genuine second category (`support`, else muted)
 *   other / otherInk   the opposite ground and its text (a card on the stage)
 *   font.headline, font.body, font.label
 */
import { parseHex, luminance, mix, alpha } from './color.mjs';

/** Colour roles and the custom property each comes from. Extras (support, …) are read when the brand defines them. */
export const ROLES = Object.freeze({
  stage: '--video-stage', stageText: '--video-stage-text', stageMuted: '--video-stage-muted', stageRule: '--video-stage-rule',
  card: '--video-card', cardText: '--video-card-text', cardMuted: '--video-card-muted', cardFaint: '--video-card-faint',
  accent: '--video-accent', accentOnStage: '--video-accent-on-stage', accentOnCard: '--video-accent-on-card',
  support: '--video-support',
});
export const FONT_ROLES = Object.freeze({ headline: '--video-font-headline', body: '--video-font-body', label: '--video-font-label' });
export const GROUNDS = Object.freeze(['stage', 'card']);
const REQUIRED = Object.keys(ROLES).filter((k) => k !== 'support');

/** Checks resolved tokens: every required role a '#rrggbb', every face a non-empty string. Returns them. */
export function checkedTokens(tokens) {
  const c = tokens?.colors ?? {}, f = tokens?.fonts ?? {};
  const bad = REQUIRED.filter((k) => !parseHex(c[k]));
  if (bad.length) throw new Error(`brand tokens: ${bad.map((k) => ROLES[k]).join(', ')} did not resolve to a colour (run npm run tokens and load brand-tokens.css before lib/motion.js)`);
  for (const k of Object.keys(FONT_ROLES)) if (typeof f[k] !== 'string' || !f[k].trim()) throw new Error(`brand tokens: ${FONT_ROLES[k]} is not set`);
  return tokens;
}

/** The palette for a scene on `ground` ('stage' or 'card'). */
export function palette(tokens, ground = 'stage') {
  const { colors: t, fonts } = checkedTokens(tokens);
  if (!GROUNDS.includes(ground)) throw new Error(`ground "${ground}": use one of ${GROUNDS.join(', ')}`);
  const stage = ground === 'stage';
  const p = stage
    ? { ground: t.stage, ink: t.stageText, muted: t.stageMuted, rule: t.stageRule, accent: t.accentOnStage, other: t.card, otherInk: t.cardText, otherMuted: t.cardMuted }
    : { ground: t.card, ink: t.cardText, muted: t.cardMuted, rule: t.cardFaint, accent: t.accentOnCard, other: t.stage, otherInk: t.stageText, otherMuted: t.stageMuted };
  return Object.freeze({
    ...p,
    name: ground,
    fill: t.accent,
    faint: mix(p.rule, p.ground, 0.5),
    second: parseHex(t.support) ? t.support : p.muted,
    dark: luminance(parseHex(p.ground)) < 0.2,
    font: Object.freeze({ ...fonts }),
    tokens: Object.freeze({ ...t }),
  });
}

export { mix, alpha };

/**
 * Two complete, deliberately different brands for tests and for drawing a
 * scene in Node (the catalog's previews). Neither is a real brand.
 */
export const TEST_TOKENS = Object.freeze([
  Object.freeze({
    colors: Object.freeze({ stage: '#15171b', stageText: '#f3f2ef', stageMuted: '#a4a8af', stageRule: '#3e434b', card: '#f6f5f2', cardText: '#15171b', cardMuted: '#4b5059', cardFaint: '#5e636c', accent: '#1f8fbf', accentOnStage: '#5cb8e0', accentOnCard: '#106a90' }),
    fonts: Object.freeze({ headline: '"Space Grotesk", sans-serif', body: 'Inter, sans-serif', label: '"JetBrains Mono", monospace' }),
  }),
  Object.freeze({
    colors: Object.freeze({ stage: '#20103a', stageText: '#fdf6e3', stageMuted: '#c9b8e8', stageRule: '#4a3570', card: '#fff8ec', cardText: '#2a1a12', cardMuted: '#6b4a3a', cardFaint: '#8a6a58', accent: '#e4572e', accentOnStage: '#ff8a65', accentOnCard: '#b23a16', support: '#2e9e6b' }),
    fonts: Object.freeze({ headline: 'Georgia, serif', body: 'Verdana, sans-serif', label: 'Courier, monospace' }),
  }),
]);
