// Deploying from the control tower: each project's deploy policy and approvals (tracegate-ci
// `deploy policy show --json` and `deploy approvals --json`), and the three things a person can
// do from here.
//   - Send a deploy request to a device. A request names a project and a device and nothing else;
//     it is never an approval (the device applies its own signed policy).
//   - Approve one exact commit of a project.
//   - Set a project's policy (off, ask, auto), or co-sign the current one.
// The last two SIGN with this machine's SSH key (ssh-keygen -Y sign, through tracegate). They are
// off unless the config says "allowSigning": true, and they run only from a click on this page:
// the same per-boot token and same-origin guard as sending a note. Agents never sign, and the
// device checks each signature against its own signer lists, so this page grants nothing itself.
import path from 'node:path';
import { runDetailed, clip } from './util.mjs';
import { tracegateCommand } from './tracegate.mjs';

const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/; // tracegate-ci's own project rule: never a flag
const DEVICE = /^[A-Za-z0-9][\w.-]{0,99}$/;
const SHA = /^[0-9a-f]{40}$/;
export const MODES = ['off', 'ask', 'auto'];

/** Keep what the floor shows from `deploy policy show --json`, keyed by project. */
export function shapePolicy(rows) {
  const out = {};
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !PROJECT.test(String(r.project ?? ''))) continue;
    out[r.project] = {
      mode: MODES.includes(r.stored) ? r.stored : null,
      by: r.by ? clip(r.by, 80) : null,
      at: Date.parse(r.at) || null,
      cosignedBy: Array.isArray(r.cosignedBy) ? r.cosignedBy.map((x) => clip(x, 80)).slice(0, 10) : [],
      here: r.here ? { mode: MODES.includes(r.here.mode) ? r.here.mode : 'off', why: r.here.why ? clip(r.here.why, 200) : null } : null,
    };
  }
  return out;
}

/** Keep what the floor shows from `deploy approvals --json`: the newest 50. */
export function shapeApprovals(list, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter((a) => a && PROJECT.test(String(a.project ?? '')) && SHA.test(String(a.sha ?? ''))).slice(-50).map((a) => {
    const until = Date.parse(a.expiresAt) || null;
    return { project: a.project, sha: a.sha, by: a.by ? clip(a.by, 80) : null, until, usedAt: Date.parse(a.usedAt) || null, live: !a.usedAt && !!until && until > now };
  });
}

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };

/** Policies and approvals from the role store, beside the deploy targets. Best effort: an older
 *  tracegate-ci without these commands leaves them out, and the floor says so. */
export async function collectDeployPolicy({ root, config = {}, env = process.env }) {
  if (!root) return { ok: false, reason: 'no project with a role store configured' };
  const [cmd, pre] = tracegateCommand(config, env);
  const [p, a] = await Promise.all([
    runDetailed(cmd, [...pre, 'deploy', 'policy', 'show', '--json'], { cwd: root, timeout: 30000 }),
    runDetailed(cmd, [...pre, 'deploy', 'approvals', '--json'], { cwd: root, timeout: 30000 }),
  ]);
  const pj = parse(p.out); const aj = parse(a.out);
  if (!Array.isArray(pj)) {
    const old = /usage|unknown command/i.test(`${p.out}${p.err}`);
    return { ok: false, reason: old ? 'this tracegate-ci has no `deploy policy` command: upgrade it' : clip(p.err.trim() || p.out.trim() || 'no output', 160) };
  }
  return { ok: true, policy: shapePolicy(pj), approvals: Array.isArray(aj) ? shapeApprovals(aj) : [] };
}

/** Which devices a project's deploy target lets deploy it (its list, else every deploy device). */
export function allowedDevices(dt, project) {
  const p = (dt?.projects || []).find((x) => x.project === project) || (dt?.projects || []).find((x) => x.project === '*');
  const all = dt?.deployDevices || [];
  if (p?.rule === 'list') return p.devices.filter((d) => all.some((x) => x.toLowerCase() === d.toLowerCase()));
  return all;
}

/**
 * Validate one action against what the floor shows. Pure, so it is tested. tracegate checks again;
 * this stops nonsense early and keeps anything that looks like a flag off the command line.
 *   { kind: 'request', project, device } | { kind: 'approve', project, sha } | { kind: 'policy', project, mode } | { kind: 'cosign', project }
 */
export function checkDeployAction(body, { deployTargets = null } = {}) {
  const kind = String(body?.kind ?? '');
  const project = String(body?.project ?? '').trim();
  if (!PROJECT.test(project)) return { ok: false, error: 'name a project' };
  if (kind === 'request') {
    const device = String(body?.device ?? '').trim();
    if (!DEVICE.test(device)) return { ok: false, error: 'choose a device' };
    if (!allowedDevices(deployTargets, project).some((d) => d.toLowerCase() === device.toLowerCase())) return { ok: false, error: `${device} may not deploy ${project}: change its deploy target first` };
    return { ok: true, action: { kind, project, device }, signs: false };
  }
  if (kind === 'approve') {
    const sha = String(body?.sha ?? '').trim().toLowerCase();
    if (!SHA.test(sha)) return { ok: false, error: 'an approval names one full commit (40 hex characters)' };
    return { ok: true, action: { kind, project, sha }, signs: true };
  }
  if (kind === 'policy') {
    const mode = String(body?.mode ?? '');
    if (!MODES.includes(mode)) return { ok: false, error: 'the policy is off, ask or auto' };
    return { ok: true, action: { kind, project, mode }, signs: true };
  }
  if (kind === 'cosign') return { ok: true, action: { kind, project }, signs: true };
  return { ok: false, error: 'unknown action' };
}

/** The tracegate arguments for an action. An array: no shell ever sees them. */
export function actionArgs(action, { signingKey = null } = {}) {
  const key = signingKey ? ['--key', signingKey] : [];
  if (action.kind === 'request') return ['deploy', 'request', action.project, '--to', action.device];
  if (action.kind === 'approve') return ['deploy', 'approve', action.project, action.sha, ...key];
  if (action.kind === 'policy') return ['deploy', 'policy', 'set', action.project, action.mode, ...key];
  if (action.kind === 'cosign') return ['deploy', 'policy', 'cosign', action.project, ...key];
  throw new Error('unknown action');
}

const DONE = { request: /asked .* to look at/, approve: /approved /, policy: /\(signed\)/, cosign: /co-signed /i };

/** Run an action through tracegate. Signing goes through ssh-agent: a key with a passphrase must be
 *  loaded there first (`ssh-add --apple-use-keychain <key>` on a Mac), since no terminal is attached. */
export async function runDeployAction({ root, config = {}, action, dryRun = false, env = process.env }) {
  const [cmd, pre] = tracegateCommand(config, env);
  const args = [...pre, ...actionArgs(action, { signingKey: config.signingKey || null })];
  if (dryRun) return { ok: true, dryRun: true, command: [cmd, ...args].join(' ') };
  if (!root) return { ok: false, message: 'no project with a role store configured' };
  const r = await runDetailed(cmd, args, { cwd: root, timeout: 60000 });
  const text = `${r.out}\n${r.err}`.trim();
  const ok = DONE[action.kind].test(r.out);
  let message = clip(text.split('\n').filter((l) => !/signing with/.test(l)).join(' · ') || 'no answer from tracegate', 400);
  if (!ok && /ssh-keygen -Y sign failed|passphrase|incorrect passphrase/i.test(text)) message = `${message} · load your key into ssh-agent first (ssh-add --apple-use-keychain <key>)`;
  return { ok, message };
}

/** The tip a project would deploy: `git ls-remote origin HEAD` in a local checkout named like the
 *  project. Returns { sha, subject? } or { error }. Shown before an approval, so a person signs a
 *  commit they have seen. */
export async function resolveTip({ repoRoots = [], project }) {
  if (!PROJECT.test(String(project ?? ''))) return { error: 'name a project' };
  const root = repoRoots.find((r) => path.basename(r).toLowerCase() === project.toLowerCase());
  if (!root) return { error: `no checkout named ${project} here: paste the commit instead` };
  const r = await runDetailed('git', ['-C', root, 'ls-remote', 'origin', 'HEAD'], { timeout: 20000 });
  const sha = /^([0-9a-f]{40})\s/m.exec(r.out)?.[1];
  if (!sha) return { error: clip(r.err.trim() || 'the remote did not answer', 160) };
  const s = await runDetailed('git', ['-C', root, 'log', '-1', '--format=%s', sha], { timeout: 10000 });
  return { sha, subject: s.ok ? clip(s.out.trim(), 120) : null };
}
