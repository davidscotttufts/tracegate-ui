// The cross-machine picture: tracegate-ci's release bus. Every project whose tracegate.config.json
// names a bus ("bus": "gs://bucket/prefix" or a shared directory) is read through tracegate itself
// (`tracegate bus status --json`), so this program needs no cloud SDK and never writes to the bus.
// The bus records leases (what each machine is gating, training or deploying right now) and events
// (starts, results, notes), and names other computers and the agents on them.
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { runDetailed, clip } from './util.mjs';
import { tracegateCommand } from './tracegate.mjs';

/** "agent@host" -> { agent, host }. */
export function splitAddress(s) {
  if (!s) return { agent: null, host: null };
  const [agent, host] = String(s).split('@');
  return { agent: agent || null, host: host || null };
}

// Which machine is which. Names come from the config's "hosts.aliases" ({ "laptop": "my-laptop-hostname" }):
// what notes and people call a machine (any case) -> its hostname. A domain suffix is dropped ("name.lan" is "name").
let HOSTS = { aliases: new Map() };
export function configureHosts(h = {}) {
  HOSTS = { aliases: new Map(Object.entries(h.aliases || {}).map(([k, v]) => [k.toLowerCase(), v])) };
  return HOSTS;
}

export function normalizeHost(h) {
  if (!h) return null;
  const full = String(h).trim();
  // A network's domain is not part of the machine's name ("name.local", "name.attlocal.net",
  // "name.lan"): keep the first label. An IP address stays whole. An alias may name either form.
  const s = /^\d+(\.\d+){3}$/.test(full) || full.includes(':') ? full : full.split('.')[0];
  return HOSTS.aliases.get(full.toLowerCase()) || HOSTS.aliases.get(s.toLowerCase()) || s;
}

/** This machine's name: on macOS the LocalHostName (set by the user, not by the network), else the OS's. */
export function localHostName({ platform = process.platform, run = null } = {}) {
  if (platform !== 'darwin') return null;
  try {
    const out = run ? run() : execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'] });
    return String(out).trim() || null;
  } catch { return null; }
}

/** tracegate-ci's bus leases as the floor's queue ({ active: [...] }). */
export function queueFromTracegateState(st) {
  if (!st || !Array.isArray(st.leases)) return null;
  return {
    updatedAt: st.updatedAt || null,
    active: st.leases.map((l) => ({ id: l.id, host: l.host, session: l.session, kind: l.kind, state: 'running', targets: l.target ? [l.target] : [], prs: l.prs || [], commit: l.tree || null, startedAt: l.startedAt, leaseUntil: l.leaseUntil, lane: l.lane })),
  };
}

export function shapeEvent(e) {
  // tracegate-ci's bus events say `kind: start|end` and name the work in `work` (gate, train, deploy).
  if (e.work && (e.kind === 'start' || e.kind === 'end')) e = { ...e, kind: e.work, phase: e.phase || e.kind };
  const from = splitAddress(e.from || e.session);
  const to = splitAddress(e.to);
  return {
    id: e.id || path.basename(e.uri || `${e.at}-${e.host}`, '.json'),
    at: Date.parse(e.at),
    host: normalizeHost(e.host || from.host),
    kind: e.kind || 'event',
    from: from.agent || e.session || e.host,
    fromHost: normalizeHost(from.host || e.host),
    to: to.agent && to.agent !== '*' ? to.agent : null,
    toHost: normalizeHost(to.host),
    re: clip(e.re, 100),
    text: clip(e.text || e.result || e.status || '', 400),
    prs: e.prs || null,
    channel: 'bus',
    phase: e.phase || null,
    exit: e.exit != null ? String(e.exit) : null,
    red: e.red || null,
    merged: e.merged || null,
    result: clip(e.result, 120) || null,
    revision: e.revision || null,
    commit: e.commit ? String(e.commit).slice(0, 12) : e.tree ? String(e.tree).slice(0, 12) : null,
    targets: e.targets || e.target || null,
    where: e.where || null,
    reason: clip(e.reason, 120) || null,
  };
}

export function shapeQueue(q) {
  if (!q) return null;
  return {
    production: q.production || null,
    updatedAt: q.updatedAt ? Date.parse(q.updatedAt) : null,
    active: (q.active || []).map((a) => ({
      id: a.id || null,
      host: normalizeHost(a.host),
      session: a.session || null,
      kind: a.kind,
      state: a.state || 'running',
      targets: a.targets || [],
      commit: a.commit ? String(a.commit).slice(0, 12) : null,
      prs: a.prs || [],
      startedAt: Date.parse(a.startedAt) || null,
      expectedEndAt: Date.parse(a.expectedEndAt) || null,
      leaseUntil: Date.parse(a.leaseUntil) || null,
      stale: a.leaseUntil ? Date.parse(a.leaseUntil) < Date.now() : false,
    })),
  };
}

/** The repo roots whose tracegate.config.json names a bus, one per distinct bus. */
export async function busRoots(repoRoots) {
  const seen = new Map();
  for (const root of repoRoots) {
    try {
      const cfg = JSON.parse(await readFile(path.join(root, 'tracegate.config.json'), 'utf8'));
      if (cfg.bus && !seen.has(cfg.bus)) seen.set(cfg.bus, root);
    } catch { /* no tracegate config here */ }
  }
  if (process.env.TRACEGATE_BUS && process.env.TRACEGATE_BUS !== 'off' && repoRoots[0] && !seen.size) seen.set(process.env.TRACEGATE_BUS, repoRoots[0]);
  return [...seen.entries()].map(([url, root]) => ({ url, root }));
}

/** Leases and recent events from every bus the floor's repos use. */
export async function collectBus({ repoRoots, config = {}, maxEvents = 120 }) {
  const roots = await busRoots(repoRoots);
  if (!roots.length) return { ok: false, reason: 'no bus configured (set "bus" in a project\'s tracegate.config.json)', events: [], queue: null };
  const [cmd, pre] = tracegateCommand(config);
  const events = [], active = [];
  const errors = [];
  for (const { url, root } of roots) {
    const r = await runDetailed(cmd, [...pre, 'bus', 'status', '--json', '--n', String(maxEvents)], { cwd: root, timeout: 30000 });
    let j = null;
    try { j = JSON.parse(r.out); } catch { /* not JSON: tracegate printed why */ }
    if (!j) { errors.push(clip(r.out.trim() || r.err || 'no output', 140)); continue; }
    for (const e of j.events || []) events.push(shapeEvent({ ...e, id: e.id || `${url}:${e.at}:${e.host}:${e.kind}` }));
    active.push(...(queueFromTracegateState(j)?.active || []));
  }
  if (!events.length && !active.length && errors.length) return { ok: false, reason: `tracegate bus: ${errors[0]}`, events: [], queue: null };
  events.sort((a, b) => a.at - b.at);
  return { ok: true, events: events.slice(-maxEvents), queue: shapeQueue({ active }) };
}
