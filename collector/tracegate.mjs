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
    broker: j.broker ? { version: j.broker.version, capacity: j.broker.capacity, used: j.broker.used, limit: j.broker.limit, running: (j.broker.running || []).length, queued: j.broker.queued || [] } : null,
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
