// Where's the jam, the numbers: how much work is stuck in each repo, and why. Pure, so it is tested.
import { groupReds } from './reds.js';

const H = 3600e3;

export function scoreJams(snap, now = Date.now()) {
  if (!snap) return [];
  const repoBySlug = new Map((snap.repos || []).filter((r) => r.slug).map((r) => [r.slug, r]));
  const idOf = (slug) => repoBySlug.get(slug)?.id || slug;
  const out = new Map();
  const add = (id, pts, why) => {
    if (!id || pts <= 0) return;
    const j = out.get(id) || { id, score: 0, reasons: new Map() };
    j.score += pts;
    const r = j.reasons.get(why.key) || { text: why.text, n: 0, pts: 0 };
    r.n += why.n ?? 1;
    r.pts += pts;
    j.reasons.set(why.key, r);
    out.set(id, j);
  };
  for (const p of snap.prs || []) {
    if (p.draft) continue;
    const id = idOf(p.repo);
    if (p.health === 'red') add(id, 3, { key: 'red', text: 'red PRs' });
    else if (p.health === 'conflict') add(id, 2, { key: 'conflict', text: 'PRs in conflict' });
    else if (p.health === 'lost') add(id, 2, { key: 'lost', text: 'PRs nobody holds' });
    const idleH = p.idleH ?? (now - (p.updatedAt || now)) / H;
    if (idleH > 24) add(id, Math.min(3, idleH / 48), { key: 'idle', text: 'PRs idle over a day' });
  }
  for (const g of groupReds(snap.queue?.runs || [], now)) {
    if (!g.repo) continue;
    add(idOf(g.repo), 2 + 2 * g.count, { key: `gate:${g.number}`, text: `#${g.number} red ${g.count}× at the gate`, n: 0 });
  }
  const agentRepo = new Map((snap.agents || []).map((a) => [a.name, a.repo]));
  for (const a of snap.agents || []) if (a.state === 'stalled' && a.repo) add(a.repo, 2, { key: 'stalled', text: 'sessions stalled' });
  for (const w of snap.heavy?.waiting || []) {
    if (w.alive === false) continue;
    const repo = agentRepo.get(String(w.label || '').split(':')[0]);
    const hours = (now - (w.since || now)) / H;
    if (repo) add(repo, 1 + Math.min(4, hours), { key: 'heavy', text: 'jobs queued for the heavy slot' });
  }
  const list = [...out.values()];
  const max = Math.max(1, ...list.map((j) => j.score));
  return list.map((j) => ({
    id: j.id,
    score: j.score,
    heat: Math.min(1, j.score / Math.max(8, max)),
    reasons: [...j.reasons.values()].sort((a, b) => b.pts - a.pts).map((r) => (r.n ? `${r.n} ${r.n === 1 ? r.text.replace(/^(PR|job|session)s\b/, '$1') : r.text}` : r.text)),
  })).sort((a, b) => b.score - a.score);
}


/** One repo's trend from the samples: the series (oldest first) and the change over the window. */
export function jamTrend(samples = [], id, now = Date.now(), hours = 24) {
  const since = now - hours * 3600e3;
  const series = samples.filter((s) => s.t >= since).map((s) => [s.t, (s.j.find((x) => x[0] === id) || [, 0])[1]]);
  if (series.length < 2) return { series, delta: 0, dir: 'new' };
  const first = series[0][1];
  const last = series.at(-1)[1];
  const delta = Math.round((last - first) * 10) / 10;
  const dir = Math.abs(delta) < Math.max(1, first * 0.1) ? 'flat' : delta > 0 ? 'worse' : 'better';
  return { series, delta, dir };
}
