// Reds to deal with: red gates, deploys and certifies from the bus, grouped by the PR that went red,
// with what you can do about each. "Acknowledge" is local to this browser and lasts until that PR goes
// red again (or 24 h). Pure, so it is tested.
const ACK_KEY = 'tracegate-ui.ack.reds';
const DAY = 864e5;

const refsOf = (r) => (r.redRefs?.length ? r.redRefs : r.red?.length ? r.red.map((n) => `#${n}`) : r.refs?.length ? r.refs : (r.prs || []).map((n) => `#${n}`));

/** Group red runs by PR. A PR a later run merged is fixed; a PR being re-gated now says so. */
export function groupReds(runs = [], now = Date.now()) {
  const sorted = [...runs].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0));
  const groups = new Map();
  for (const r of sorted) {
    if (r.state !== 'red') continue;
    const refs = refsOf(r);
    for (const ref of refs.length ? refs : [`${r.kind}@${r.host}`]) {
      const g = groups.get(ref) || { ref, kind: r.kind, count: 0, first: r.startedAt, last: 0, hosts: [], results: [], runs: [] };
      g.count++;
      g.last = Math.max(g.last, r.endedAt || r.startedAt || 0);
      if (!g.hosts.includes(r.host)) g.hosts.push(r.host);
      if (r.result && !g.results.includes(r.result)) g.results.push(r.result);
      g.runs.push(r.id);
      g.lastRun = r;
      groups.set(ref, g);
    }
  }
  const num = (ref) => (String(ref).match(/#(\d+)$/) || [])[1];
  const out = [];
  for (const g of groups.values()) {
    const n = num(g.ref);
    const later = sorted.filter((x) => (x.startedAt || 0) > (g.lastRun.startedAt || 0) && n && (x.prs || []).map(String).includes(n));
    if (later.some((x) => x.state === 'done' && ((x.merged || []).map(String).includes(n) || !(x.red || []).length))) continue; // fixed
    const m = String(g.ref).match(/^([\w.-]+\/[\w.-]+)#(\d+)$/);
    out.push({ ...g, repo: m ? m[1] : null, number: m ? +m[2] : n ? +n : null, regating: later.some((x) => x.state === 'running'), age: now - g.last });
  }
  return out.sort((a, b) => b.count - a.count || b.last - a.last);
}

/**
 * Drop the reds GitHub says are over: a PR that merged or closed some other way is not red any more,
 * even if no later gate merged it. `open` is the floor's open PRs ({ id: 'owner/repo#n', number });
 * `githubOk` says that list is current (if GitHub is offline, nothing is dropped). A ref without a repo
 * ('#n') is over only if no open PR anywhere has that number. Reds with no PR (a run that failed
 * before naming any) stay.
 */
export function stillRed(groups, { open = [], githubOk = false } = {}) {
  if (!githubOk) return groups;
  const ids = new Set(open.map((p) => p.id)), nums = new Set(open.map((p) => +p.number));
  return groups.filter((g) => (g.repo ? ids.has(g.ref) : g.number != null ? nums.has(+g.number) : true));
}

/** The first thing to try for a red, on the evidence: once is likely the train, more is the PR or a flake. */
export const firstMove = (g) => (g.count === 1 ? 'regate' : 'flake');

export function loadAcks(store = globalThis.localStorage) {
  try { return JSON.parse(store?.getItem(ACK_KEY) || '{}'); } catch { return {}; }
}
export function saveAck(ref, store = globalThis.localStorage, now = Date.now()) {
  const a = loadAcks(store);
  a[ref] = now;
  for (const k of Object.keys(a)) if (now - a[k] > DAY) delete a[k];
  store?.setItem(ACK_KEY, JSON.stringify(a));
}
export function clearAck(ref, store = globalThis.localStorage) {
  const a = loadAcks(store);
  delete a[ref];
  store?.setItem(ACK_KEY, JSON.stringify(a));
}
/** Acknowledged, and nothing went red for it since. */
export const isAcked = (g, acks, now = Date.now()) => !!acks[g.ref] && acks[g.ref] >= g.last && now - acks[g.ref] < DAY;

/** Drop the red-gate alarms whose every red PR is acknowledged, so the floor (and its storm) calms. */
export function filterAckedAlarms(snap, acks = loadAcks(), now = Date.now()) {
  if (!snap?.alarms || !Object.keys(acks).length) return snap;
  const groups = new Map(groupReds(snap.queue?.runs || [], now).map((g) => [g.ref, g]));
  const runs = new Map((snap.queue?.runs || []).map((r) => [r.id, r]));
  snap.alarms = snap.alarms.filter((a) => {
    if (a.target?.type === 'red') { const g = groups.get(a.target.id); return !(g ? isAcked(g, acks, now) : acks[a.target.id]); }
    if (!['red-gate', 'deploy-failed', 'certify-failed'].includes(a.kind) || a.target?.type !== 'slot') return true;
    const r = runs.get(a.target.id);
    if (!r) return true;
    const refs = refsOf(r);
    return !refs.length || !refs.every((ref) => groups.get(ref) ? isAcked(groups.get(ref), acks, now) : !!acks[ref]);
  });
  return snap;
}

/** The briefs for one red group. Each asks for a plan; none approves anything. */
export function redBriefs(g, { owner, rm, where }) {
  const pr = g.repo ? `${g.repo}#${g.number}` : g.ref;
  const link = g.repo ? ` (https://github.com/${g.repo}/pull/${g.number})` : '';
  const times = g.count === 1 ? 'once' : `${g.count} times`;
  const res = g.results.length ? ` Results: ${g.results.slice(-3).join('; ')}.` : '';
  const ASK = 'Tell me your plan before you merge, close, release or delete anything.';
  return {
    fix: { re: `red-fix:${pr}`, title: `Fix ${pr}: ${g.kind} red ${times}`, repo: g.repo, suggest: owner,
      text: `The ${g.kind} went RED for ${pr}${link} ${times} on ${where}, last ${Math.round(g.age / 60000)} min ago.${res} Reproduce the failing step on the PR head and fix it on the PR branch, then push. If it fails on its base too, it is not your change: say so on the bus instead of patching around it. ${ASK}` },
    regate: { re: `red-regate:${pr}`, title: `Re-gate ${pr} alone`, repo: g.repo, suggest: rm,
      text: `${pr}${link} went red ${times} on ${where}.${res} Please re-gate it ALONE (outside any batch) when the heavy slot is free, and post the failing step, not the verdict line, on the bus to its owner. If it is red at its base as well, stop and say so: re-running will not help. ${ASK}` },
    flake: { re: `red-flake:${pr}`, title: `Is ${pr} flaky?`, repo: g.repo, suggest: rm || owner,
      text: `${pr}${link} has gone red ${times} on ${where}.${res} Before anyone re-runs a full gate, run only the failing test files alone, at the PR head and at its base, and tell me which it is: the PR, main, or the machine (load or a flake). ${ASK}` },
    pull: { re: `red-pull:${pr}`, title: `Hold ${pr} out of the trains`, repo: g.repo, suggest: rm,
      text: `${pr}${link} has reddened ${times} on ${where}. Please leave it out of the next batches until its owner pushes a fix, so it stops taking the slot and failing the other cars, and tell its owner on the bus. Nothing is closed or reverted. ${ASK}` },
  };
}
