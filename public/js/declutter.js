// Labels that would land on top of each other: keep the most important one and fade the rest.
// Run a few times a second. It ranks labels by kind (machine names first, then zones, cells, agents,
// small sub-labels), walks them in that order, keeps each label that doesn't overlap one already kept,
// and gives the others .lbl-cluttered. A label you hover, a selected one, and a label in the walking
// view's near field are always kept.
const RANK = [['lbl-hall', 50], ['tw-floor', 50], ['lbl-zone', 40], ['tw-shelf', 35], ['tw-area', 32], ['lbl-cell', 30], ['tw-parcel', 25], ['lbl-agent', 20], ['tw-tag', 20], ['tw-level', 5], ['lbl-sub', 10]];
const PAD = 3;

export function createDeclutter(container) {
  let last = 0;
  return function declutter(now = performance.now()) {
    if (now - last < 160) return;
    last = now;
    const items = [];
    for (const el of container.children) {
      if (el.style.display === 'none' || !el.classList.contains('lbl')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      let rank = 0;
      for (const [c, v] of RANK) if (el.classList.contains(c)) { rank = v; break; }
      if (el.matches(':hover') || el.classList.contains('selected') || el.dataset.keep) rank += 100;
      // Nearer labels win ties: CSS2DRenderer sorts by depth into zIndex.
      items.push({ el, r, rank, z: +el.style.zIndex || 0 });
    }
    items.sort((a, b) => b.rank - a.rank || b.z - a.z);
    const kept = [];
    for (const it of items) {
      const { r } = it;
      // data-keep: always shown (the tower's floor callouts, which stand in a column of their own).
      const hit = !it.el.dataset.keep && kept.some((k) => r.left < k.right + PAD && r.right > k.left - PAD && r.top < k.bottom + PAD && r.bottom > k.top - PAD);
      it.el.classList.toggle('lbl-cluttered', hit);
      if (!hit) kept.push(r);
    }
  };
}
