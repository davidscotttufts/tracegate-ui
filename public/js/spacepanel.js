// The Layout panel: the current view's spacing, as sliders. How big a workcell is, the walkways,
// cells per row, the space between halls and between the campus's blocks. Kept per view; Reset goes
// back to the view's defaults.
import { SPACE_FIELDS, SPACE_DEFAULTS } from './layout.js';

export function createSpacePanel({ el, views, labelOf }) {
  let timer = null;
  function render() {
    const id = views.current;
    const base = SPACE_DEFAULTS[id] || SPACE_DEFAULTS.factory;
    const saved = views.spaceFor();
    const val = (k) => (saved[k] != null && saved[k] !== '' ? +saved[k] : base[k]);
    const changed = SPACE_FIELDS.some((f) => saved[f.key] != null && +saved[f.key] !== base[f.key]);
    el.innerHTML = `<div class="sp-head"><b>Layout</b><small>${labelOf(id)} view</small></div>
      ${SPACE_FIELDS.map((f) => `<label class="sp-row"><span>${f.label}</span>
        <input type="range" name="${f.key}" min="${f.min}" max="${f.max}" step="${f.step}" value="${val(f.key)}">
        <output>${fmt(f, val(f.key))}</output></label>`).join('')}
      <div class="sp-foot"><button type="button" data-act="reset" ${changed ? '' : 'disabled'}>Reset to the ${labelOf(id).toLowerCase()} defaults</button></div>`;
  }
  const fmt = (f, v) => (f.key === 'cols' && +v === 0 ? 'auto' : f.step < 1 ? `${(+v).toFixed(1)} m` : f.key === 'cols' ? v : `${v} m`);
  el.addEventListener('input', (e) => {
    const inp = e.target.closest('input[type=range]');
    if (!inp) return;
    const f = SPACE_FIELDS.find((x) => x.key === inp.name);
    inp.nextElementSibling.textContent = fmt(f, inp.value);
    // Rebuilding the floor takes a moment: wait until the slider rests.
    clearTimeout(timer);
    timer = setTimeout(() => {
      const next = {};
      for (const i of el.querySelectorAll('input[type=range]')) next[i.name] = +i.value;
      views.setSpace(next);
      el.querySelector('[data-act=reset]').disabled = false;
    }, 220);
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-act=reset]')) { views.setSpace(null); render(); }
  });
  views.onChange(() => { if (!el.hidden) render(); });
  return { render };
}
