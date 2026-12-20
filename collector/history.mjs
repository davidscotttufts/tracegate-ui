// A day of the floor, kept so it can be replayed: every event seen, plus a light "frame" of agent
// states whenever they change. Append-only NDJSON per day under ~/.cache/tracegate-ui/history, pruned
// after a week. Local only, like everything else.
import path from 'node:path';
import os from 'node:os';
import { mkdir, readFile, appendFile, readdir, unlink } from 'node:fs/promises';

const DAY = 24 * 3600e3;
const dayKey = (t) => new Date(t).toISOString().slice(0, 10).replace(/-/g, '');

export function createHistory({ dir = path.join(os.homedir(), '.cache', 'tracegate-ui', 'history'), keepDays = 7, frameEveryMs = 20000, jamEveryMs = 10 * 60e3, scoreJams = null } = {}) {
  const events = new Map(); // id -> event
  const frames = [];        // { t, a: [[id, name, state, machine]] }
  let lastFrameSig = '';
  let lastFrameAt = 0;
  let ready = false;
  const jams = [];          // { t, j: [[repoId, score]] }: where's the jam, every jamEveryMs, for the trend
  let lastJamAt = 0;

  async function load() {
    await mkdir(dir, { recursive: true });
    const since = Date.now() - 2 * DAY;
    for (const d of [dayKey(since), dayKey(Date.now() - DAY), dayKey(Date.now())]) {
      for (const [kind, sink] of [['events', (o) => events.set(o.id, o)], ['frames', (o) => frames.push(o)], ['jams', (o) => jams.push(o)]]) {
        const text = await readFile(path.join(dir, `${kind}-${d}.ndjson`), 'utf8').catch(() => '');
        for (const line of text.split('\n')) { if (!line) continue; try { sink(JSON.parse(line)); } catch { /* torn line */ } }
      }
    }
    frames.sort((a, b) => a.t - b.t);
    jams.sort((a, b) => a.t - b.t);
    lastJamAt = jams.at(-1)?.t || 0;
    ready = true;
    prune().catch(() => {});
  }

  async function prune() {
    const cutoff = dayKey(Date.now() - keepDays * DAY);
    for (const f of await readdir(dir).catch(() => [])) {
      const m = /-(\d{8})\.ndjson$/.exec(f);
      if (m && m[1] < cutoff) await unlink(path.join(dir, f)).catch(() => {});
    }
  }

  async function record(snap, allEvents) {
    if (!ready) return;
    const fresh = [];
    for (const e of allEvents || []) {
      if (!e?.id || events.has(e.id)) continue;
      events.set(e.id, e);
      fresh.push(e);
    }
    const byDay = new Map();
    for (const e of fresh) { const k = dayKey(e.at); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(JSON.stringify(e)); }
    for (const [k, lines] of byDay) await appendFile(path.join(dir, `events-${k}.ndjson`), lines.join('\n') + '\n').catch(() => {});
    // A frame only when an agent's state changed, at most every frameEveryMs.
    const a = (snap.agents || []).map((x) => [x.id, x.name, x.state, x.machine, x.repo || null]);
    const sig = JSON.stringify(a.map((x) => [x[0], x[2]]));
    const now = Date.now();
    if (sig !== lastFrameSig && now - lastFrameAt >= frameEveryMs) {
      lastFrameSig = sig;
      lastFrameAt = now;
      const f = { t: now, a };
      frames.push(f);
      await appendFile(path.join(dir, `frames-${dayKey(now)}.ndjson`), JSON.stringify(f) + '\n').catch(() => {});
    }
    // Not before the feeds have filled in: an empty first sample would read as a clear floor.
    if (scoreJams && snap.repos?.length && snap.prs?.length && now - lastJamAt >= jamEveryMs) {
      lastJamAt = now;
      const s = { t: now, j: scoreJams(snap, now).map((x) => [x.id, Math.round(x.score * 10) / 10]) };
      jams.push(s);
      await appendFile(path.join(dir, `jams-${dayKey(now)}.ndjson`), JSON.stringify(s) + '\n').catch(() => {});
    }
    // Keep memory bounded to two days.
    const cutoff = now - 2 * DAY;
    if (events.size > 20000) for (const [id, e] of events) if (e.at < cutoff) events.delete(id);
    while (frames.length && frames[0].t < cutoff) frames.shift();
    while (jams.length && jams[0].t < cutoff) jams.shift();
  }

  function query(hours = 24) {
    const since = Date.now() - hours * 3600e3;
    return {
      since,
      until: Date.now(),
      events: [...events.values()].filter((e) => e.at >= since).sort((a, b) => a.at - b.at),
      frames: frames.filter((f) => f.t >= since - 3600e3),
    };
  }

  /** The jam samples of the last `hours`, oldest first. */
  function jamTrend(hours = 24) {
    const since = Date.now() - hours * 3600e3;
    return { since, until: Date.now(), samples: jams.filter((s) => s.t >= since) };
  }

  return { load, record, query, jamTrend };
}
