// Which device deploys which project: tracegate-ci's pool (`tracegate deploy-target show --json`,
// schema tracegate.deploy-targets/v1). For each project: the devices allowed to deploy it (an ordered
// list, or any deploy-capable device), who holds its `deployer:<project>` role right now, and the
// devices that run gates. This program never writes the pool itself: a change goes through
// `tracegate deploy-target set`, which checks the devices, writes by compare-and-swap and records
// who changed it. Like sending a note, changing it is off unless the config allows it.
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { runDetailed, clip } from './util.mjs';
import { tracegateCommand } from './tracegate.mjs';

export const SCHEMA = 'tracegate.deploy-targets/v1';

/** Repos whose tracegate.config.json names a role store (one root per store), or the env's store. */
export async function roleRoots(repoRoots, env = process.env) {
  const seen = new Map();
  for (const root of repoRoots) {
    try {
      const cfg = JSON.parse(await readFile(path.join(root, 'tracegate.config.json'), 'utf8'));
      const url = cfg.roles?.store;
      if (url && !seen.has(url)) seen.set(url, root);
    } catch { /* no tracegate config here */ }
  }
  if (env.TRACEGATE_ROLES_STORE && repoRoots[0] && !seen.size) seen.set(env.TRACEGATE_ROLES_STORE, repoRoots[0]);
  return [...seen.entries()].map(([url, root]) => ({ url, root }));
}

/** Keep what the floor shows. Throws on anything that is not a deploy-targets snapshot. */
export function shapeDeployTargets(j) {
  if (!j || j.schema !== SCHEMA) throw new Error(`not a ${SCHEMA} snapshot (schema ${j?.schema ?? 'missing'})`);
  const devices = (j.devices || []).map((d) => ({ name: String(d.name), capabilities: Array.isArray(d.capabilities) ? d.capabilities.map(String) : [], kind: d.kind || null, note: d.note ? clip(d.note, 120) : null }));
  return {
    host: j.host || null,
    store: j.store || null,
    devices,
    gateDevices: devices.filter((d) => d.capabilities.includes('gate')).map((d) => d.name),
    deployDevices: devices.filter((d) => d.capabilities.includes('deploy')).map((d) => d.name),
    projects: (j.projects || []).map((p) => ({
      project: String(p.project), role: p.role || null, rule: p.rule || 'unrestricted', from: p.from ?? null,
      devices: Array.isArray(p.devices) ? p.devices.map(String) : [], primary: p.primary || null,
      reason: p.reason ? clip(p.reason, 200) : null, updatedAt: Date.parse(p.updatedAt) || null, updatedBy: p.updatedBy || null,
      holder: p.holder ? { host: p.holder.host, epoch: p.holder.epoch ?? null, until: Date.parse(p.holder.until) || null, live: !!p.holder.live, allowed: p.holder.allowed !== false } : null,
      here: p.thisDevice ? { ok: !!p.thisDevice.ok, why: clip(p.thisDevice.why, 200) } : null,
    })),
    history: (j.history || []).slice(-10).map((h) => ({ at: Date.parse(h.at) || null, host: h.host || null, action: h.action || null, subject: h.subject || null, to: h.to ?? null, reason: h.reason ? clip(h.reason, 200) : null })),
  };
}

/** The pool from the first project that names a role store. */
export async function collectDeployTargets({ repoRoots, config = {}, env = process.env }) {
  const roots = await roleRoots(repoRoots, env);
  if (!roots.length) return { ok: false, none: true, reason: 'no role store configured (set "roles": {"store": …} in a project\'s tracegate.config.json)' };
  const [cmd, pre] = tracegateCommand(config, env);
  const { root } = roots[0];
  const r = await runDetailed(cmd, [...pre, 'deploy-target', 'show', '--json'], { cwd: root, timeout: 30000 });
  let j = null;
  try { j = JSON.parse(r.out); } catch { /* not JSON: tracegate printed why */ }
  if (!j) {
    const old = /usage|unknown command|tracegate --help/i.test(`${r.out}${r.err}`);
    return { ok: false, reason: old ? 'this tracegate-ci has no `deploy-target` command: upgrade it' : clip(r.err.trim() || r.out.trim() || 'no output', 160) };
  }
  try { return { ok: true, root, targets: shapeDeployTargets(j) }; } catch (e) { return { ok: false, reason: clip(e.message, 160) }; }
}

const DEVICE = /^[A-Za-z0-9][\w.-]{0,99}$/;
const PROJECT = /^(?:\*|[\w.@][\w.@-]{0,99})$/; // never a leading "-": it would read as a flag

/**
 * Validate a change request against what the floor already shows. Returns { ok, error, change }.
 * Pure, so it is tested. The real check is tracegate's own; this one stops nonsense early and keeps
 * anything that looks like a flag from reaching the command line.
 */
export function checkDeployTarget(body, { deployDevices = [] } = {}) {
  const project = String(body?.project ?? '').trim();
  const devices = Array.isArray(body?.devices) ? body.devices.map((d) => String(d).trim()).filter(Boolean) : [];
  const reason = String(body?.reason ?? '').trim();
  if (!PROJECT.test(project)) return { ok: false, error: 'name a project ("*" is the default for every project)' };
  if (!devices.length) return { ok: false, error: 'choose at least one device, or "any"' };
  if (devices.length > 50) return { ok: false, error: 'at most 50 devices' };
  if (devices.includes('any') && devices.length > 1) return { ok: false, error: '"any" stands alone' };
  if (devices[0] !== 'any') {
    for (const d of devices) {
      if (!DEVICE.test(d)) return { ok: false, error: `bad device name ${JSON.stringify(clip(d, 40))}` };
      if (!deployDevices.some((x) => x.toLowerCase() === d.toLowerCase())) return { ok: false, error: `${d} is not a deploy-capable device in the pool` };
    }
    if (new Set(devices.map((d) => d.toLowerCase())).size !== devices.length) return { ok: false, error: 'a device is listed twice' };
  }
  if (reason.length > 500) return { ok: false, error: 'the reason is over 500 characters' };
  return { ok: true, change: { project, devices, reason } };
}

/** Run `tracegate deploy-target set`. The command arguments are an array: no shell sees them. */
export async function setDeployTarget({ root, config = {}, change, dryRun = false, env = process.env }) {
  const [cmd, pre] = tracegateCommand(config, env);
  const args = [...pre, 'deploy-target', 'set', change.project, ...change.devices, ...(change.reason ? ['--reason', change.reason] : [])];
  if (dryRun) return { ok: true, dryRun: true, command: [cmd, ...args].join(' ') };
  if (!root) return { ok: false, message: 'no project with a role store configured' };
  const r = await runDetailed(cmd, args, { cwd: root, timeout: 30000 });
  const lines = `${r.out}\n${r.err}`.trim().split('\n').filter(Boolean);
  const ok = /deploy target is now/.test(r.out);
  return { ok, message: clip(lines.join(' · ') || 'no answer from tracegate', 400) };
}
