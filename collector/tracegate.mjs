// The tracegate-ci fleet: every project tracegate knows on this machine, read from
// `tracegate fleet status --json` (schema tracegate.fleet/v1, docs/fleet-snapshot.schema.json in
// tracegate-ci). It brings what the UI cannot see on its own: each project's tracegate-ci version
// against the newest one here, its lanes (shadow, enforce, suspended), untriaged misses, red runs, the
// merge train and the broker's tokens.
//
// Which tracegate: $TRACEGATE_UI_TRACEGATE (set by `tracegate floor`), then config.tracegate, then
// `tracegate` on the PATH. A path to a .mjs or .js file runs under this Node. Not installed is not an
// error: the feed says so and the dashboard leaves the card out.
import { runDetailed } from './util.mjs';

export const SCHEMA = 'tracegate.fleet/v1';

export function tracegateCommand(config = {}, env = process.env) {
  const bin = env.TRACEGATE_UI_TRACEGATE || config.tracegate || 'tracegate';
  return /\.(m?js|cjs)$/.test(bin) ? [process.execPath, [bin]] : [bin, []];
}

/** Keep what the floor shows; drop paths and anything bulky. */
export function shapeFleet(j) {
  if (!j || j.schema !== SCHEMA) throw new Error(`not a ${SCHEMA} snapshot (schema ${j?.schema ?? 'missing'})`);
  return {
    generatedAt: Date.parse(j.generatedAt) || Date.now(),
    tool: j.tool || null,
    broker: j.broker ? { version: j.broker.version, capacity: j.broker.capacity, used: j.broker.used, limit: j.broker.limit, running: (j.broker.running || []).length, jobs: (j.broker.running || []).map(({ id, label, class: cls, tokens, grantedAt, repo, nested, observe }) => ({ id, label, class: cls, tokens, grantedAt, repo, nested, observe })), queued: j.broker.queued || [] } : null,
    projects: (j.projects || []).map((p) => ({
      name: p.name, ok: p.ok !== false, error: p.error || null,
      git: p.git ? { branch: p.git.branch, remote: p.git.remote || null } : null,
      versions: p.versions || null,
      lanes: (p.lanes || []).map((l) => ({ name: l.name, mode: l.mode, why: l.why || null, entryBar: l.entryBar || null, savings: l.savings || null, misses: l.misses || null, lastFullHours: l.lastFullHours ?? null, seam: l.seam || null })),
      red: (p.red || []).slice(0, 5),
      train: p.train ? { queued: (p.train.queued || []).length, recent: (p.train.recent || []).slice(0, 3) } : null,
    })),
    alarms: (j.alarms || []).map((a) => ({ severity: a.severity, kind: a.kind, project: a.project || null, text: a.text })),
  };
}

export async function collectTracegate(config = {}) {
  const [cmd, pre] = tracegateCommand(config);
  const r = await runDetailed(cmd, [...pre, 'fleet', 'status', '--json'], { timeout: 90000 });
  // `fleet status` exits 1 when there is a critical alarm: the JSON is still whole.
  if (!r.out.trim()) {
    const missing = /ENOENT|not found/i.test(r.err);
    return { ok: false, reason: missing ? 'tracegate is not installed (npm i -g tracegate-ci, or set TRACEGATE_UI_TRACEGATE)' : `tracegate fleet status: ${r.err.slice(0, 140) || 'no output'}`, missing };
  }
  try {
    const fleet = shapeFleet(JSON.parse(r.out));
    return { ok: true, fleet, reason: fleet.projects.length ? undefined : 'no projects registered: run `tracegate fleet scan ~/dev`' };
  } catch (e) {
    return { ok: false, reason: e.message.slice(0, 160) };
  }
}

// ── tracegate-ci's broker and trains, as the floor's heavy slot and release gate ────────────────────
// The broker is the generic form of a "one heavy job at a time" lock: it hands out capacity tokens and
// queues the rest. The floor's fuel farm shows the longest-running grant as the slot and the queue as
// who waits. A plugin that reports its own heavy slot (data.machine) takes precedence.
export function heavyFromBroker(broker, now = Date.now()) {
  if (!broker) return null;
  const job = (j) => ({ owner: j.label || j.class || j.id, class: j.class || null, tokens: j.tokens ?? null, startedAt: Date.parse(j.grantedAt) || null, pid: null, alive: null, command: j.repo ? `${j.class || 'job'} in ${j.repo}` : (j.class || null) });
  // A shaped fleet (shapeFleet) carries the count in `running` and the grants in `jobs`.
  const grants = Array.isArray(broker.running) ? broker.running : (broker.jobs || []);
  const running = grants.filter((j) => !j.nested && !j.observe).sort((a, b) => (Date.parse(a.grantedAt) || 0) - (Date.parse(b.grantedAt) || 0));
  return {
    source: 'tracegate',
    capacity: broker.capacity ?? null,
    used: broker.used ?? null,
    pressure: broker.limit?.pressure || null,
    slot: running.length ? job(running[0]) : null,
    others: running.slice(1).map(job),
    waiting: (broker.queued || []).map((j) => ({ label: j.label || j.class || j.id, since: Date.parse(j.enqueuedAt) || now, priority: (j.priority ?? 0) > 0, pid: null, alive: null })),
    recent: [],
    trainLocks: [],
  };
}

const TRAIN_STATE = { merged: 'green', landed: 'green', pass: 'green', passed: 'green', rejected: 'red', red: 'red', failed: 'red', held: 'other', dropped: 'other', invalidated: 'other' };
/** Each project's local merge train: recent results as release-gate slots, the queue as waiting ones. */
export function slotsFromTrains(projects = [], now = Date.now()) {
  const out = [];
  for (const p of projects) {
    if (!p?.train) continue;
    for (const r of p.train.recent || []) {
      const at = Date.parse(r.at) || null;
      out.push({ id: `train:${p.name}:${r.at}:${r.pr}:${r.event}`, num: at ? new Date(at).toISOString().slice(11, 16) : '', kind: 'train', owner: p.name, host: null, at, prs: r.pr ? `#${String(r.pr).replace(/^#/, '')}` : '', status: [r.event, r.note].filter(Boolean).join(': '), state: TRAIN_STATE[r.event] || 'other', commit: r.sha ? String(r.sha).slice(0, 12) : null, source: 'train' });
    }
    for (const q of p.train.queued || []) {
      const at = Date.parse(q.at) || now;
      out.push({ id: `train:${p.name}:queued:${q.pr}`, num: new Date(at).toISOString().slice(11, 16), kind: 'train', owner: p.name, host: null, at, prs: `#${String(q.pr).replace(/^#/, '')}`, status: `queued for ${q.target || 'main'}`, state: 'waiting', commit: q.sha || null, source: 'train' });
    }
  }
  return out.sort((a, b) => (a.at || 0) - (b.at || 0));
}
