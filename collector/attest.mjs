// Tracegate attestations: did a gate vouch for the default branch's head? tracegate-ci stores each
// signed gate result as a git note (refs/notes/tracegate) that travels with `git push`, so CI on any
// provider can publish one and anyone can check it. Read-only: this asks `tracegate verify` about the
// remote default branch and whether origin carries notes at all; it never fetches or writes refs.
import path from 'node:path';
import { access } from 'node:fs/promises';
import { runDetailed, clip } from './util.mjs';
import { tracegateCommand } from './tracegate.mjs';

export function shapeVerify(j, { remoteNotes = null } = {}) {
  if (!j || typeof j !== 'object') return null;
  return {
    commit: j.commit ? String(j.commit).slice(0, 12) : null,
    verified: j.ok === true,
    signature: j.signature || 'none',
    why: (j.why || []).map((w) => clip(w, 140)).slice(0, 3),
    lanes: (j.statement?.lanes || []).map((l) => ({ lane: l.lane, mode: l.mode, ran: l.ran, files: l.files, reused: l.reused })),
    remoteNotes,
  };
}

/** One attestation per repo root that uses tracegate. */
export async function collectAttestations(repos, config = {}) {
  const [cmd, pre] = tracegateCommand(config);
  const out = new Map();
  for (const r of repos) {
    if (!r?.path || !r.defaultBranch) continue;
    try { await access(path.join(r.path, 'tracegate.config.json')); } catch { continue; }
    const ls = await runDetailed('git', ['-C', r.path, 'ls-remote', 'origin', 'refs/notes/tracegate'], { timeout: 20000 });
    const remoteNotes = ls.ok ? ls.out.trim().length > 0 : null;
    const v = await runDetailed(cmd, [...pre, 'verify', `origin/${r.defaultBranch}`, '--json', '--allow-unsigned'], { cwd: r.path, timeout: 30000 });
    let j = null;
    try { j = JSON.parse(v.out); } catch { /* tracegate missing or older */ }
    const a = shapeVerify(j, { remoteNotes });
    if (a && !a.verified && remoteNotes) a.why = [...a.why, 'origin has notes: git fetch origin refs/notes/tracegate:refs/notes/tracegate to read them here'];
    if (a) out.set(r.path, a);
  }
  return { ok: true, byPath: out };
}
