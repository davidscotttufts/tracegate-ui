// Open PRs, their CI and merge state, and what merged in the last day, through the gh CLI (so it uses
// the developer's existing login and never stores a token).
import { runDetailed, clip, HOUR, pmap } from './util.mjs';

const FIELDS = 'number,title,headRefName,baseRefName,author,createdAt,updatedAt,isDraft,mergeable,reviewDecision,statusCheckRollup,url,labels';

export function ciOf(rollup) {
  // Local gates post commit statuses too (local/review, local/witness, local/pg-live). They are
  // inspection stations, not CI: keep them apart so a pending review doesn't read as "CI pending".
  const checks = { pass: 0, fail: 0, pending: 0 };
  const gates = {};
  for (const c of Array.isArray(rollup) ? rollup : []) {
    const v = (c.conclusion || c.state || c.status || '').toUpperCase();
    const s = /SUCCESS|NEUTRAL|SKIPPED/.test(v) ? 'pass' : /FAIL|ERROR|CANCEL|TIMED_OUT|ACTION_REQUIRED|STARTUP_FAILURE/.test(v) ? 'fail' : 'pending';
    const name = c.context || c.name || '';
    if (/^local\//.test(name)) { gates[name.slice(6)] = s; continue; }
    checks[s]++;
  }
  const n = checks.pass + checks.fail + checks.pending;
  const ci = !n ? 'none' : checks.fail ? 'fail' : checks.pending ? 'pending' : 'pass';
  return { ci, checks, gates };
}

async function gh(args) {
  const r = await runDetailed('gh', args, { timeout: 30000 });
  if (!r.ok) throw new Error(clip(r.err, 160));
  return JSON.parse(r.out || '[]');
}

// How many PRs to ask GitHub for, per repo. The first release asked for 100 open and 25 merged,
// with no reason recorded; a busy repo had 173 open and 93 merged in a day, so most of its work
// was silently missing. 1000 open took 5 s for 173 PRs with their check rollups.
export const DEFAULT_OPEN_LIMIT = 1000;
export const DEFAULT_MERGED_LIMIT = 1000;

const limitOf = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);

// One cheap question for a dozen repos: has any PR changed, and when did something last merge? A full read
// of a busy repo is several hundred PRs with their checks, so it is worth asking first.
export async function probeGithub(slugs, { run = gh } = {}) {
  const out = new Map();
  for (let i = 0; i < slugs.length; i += 12) {
    const q = `query { ${slugs.slice(i, i + 12).map((s, k) => {
      const [o, n] = s.split('/');
      return `r${k}: repository(owner:${JSON.stringify(o)}, name:${JSON.stringify(n)}) { nameWithOwner
        open: pullRequests(states:OPEN, first:1, orderBy:{field:UPDATED_AT, direction:DESC}) { totalCount nodes { number updatedAt } }
        merged: pullRequests(states:MERGED, first:10, orderBy:{field:UPDATED_AT, direction:DESC}) { nodes { number mergedAt } } }`;
    }).join('\n')} }`;
    const body = await run(['api', 'graphql', '-f', `query=${q}`]);
    for (const r of Object.values(body?.data || {})) {
      if (!r) continue;
      const merges = (r.merged?.nodes || []).map((m) => Date.parse(m.mergedAt)).filter(Boolean);
      out.set(r.nameWithOwner.toLowerCase(), { sig: JSON.stringify([r.open, r.merged]), lastMergedAt: merges.length ? Math.max(...merges) : null });
    }
  }
  return out;
}

// GitHub does not touch a PR's "updated" time when a check or a commit status lands, or when main moves and
// a conflict appears, so an unchanged repo is still read in full this often.
export const FULL_READ_MS = 10 * 60e3;

/** `prev` is the last result's repos: a repo whose probe has not changed is taken from there. */
export async function collectGithub(slugs, { openLimit, mergedLimit, run = gh, probe = run === gh ? probeGithub : null, prev = [], now = Date.now() } = {}) {
  const probes = probe ? await probe(slugs).catch(() => new Map()) : new Map();
  const before = new Map(prev.map((r) => [r.slug, r]));
  const since = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);
  const nOpen = limitOf(openLimit, DEFAULT_OPEN_LIMIT);
  const nMerged = limitOf(mergedLimit, DEFAULT_MERGED_LIMIT);
  const errors = [];
  const capped = [];
  const repos = await pmap(slugs, 3, async (slug) => {
    const p = probes.get(slug.toLowerCase());
    const old = before.get(slug);
    if (p && old && !old.error && old.sig === p.sig && now - old.readAt < FULL_READ_MS) {
      if (old.capped?.open) capped.push(`${slug}: showing the first ${nOpen} open PRs (github.openLimit)`);
      if (old.capped?.merged) capped.push(`${slug}: showing ${nMerged} PRs merged today (github.mergedLimit)`);
      return old;
    }
    try {
      const [open, merged] = await Promise.all([
        run(['pr', 'list', '-R', slug, '--state', 'open', '--limit', String(nOpen), '--json', FIELDS]),
        run(['pr', 'list', '-R', slug, '--state', 'merged', '--limit', String(nMerged), '--search', `merged:>=${since}`, '--json', 'number,title,headRefName,mergedAt,author,url']),
      ]);
      // A full page means there may be more: say so rather than cut silently.
      const cap = { open: open.length >= nOpen, merged: merged.length >= nMerged };
      if (cap.open) capped.push(`${slug}: showing the first ${nOpen} open PRs (github.openLimit)`);
      if (cap.merged) capped.push(`${slug}: showing ${nMerged} PRs merged today (github.mergedLimit)`);
      return {
        slug,
        sig: p?.sig || null,
        readAt: now,
        lastMergedAt: p?.lastMergedAt || null,
        capped: cap,
        open: open.map((p) => {
          const { ci, checks, gates } = ciOf(p.statusCheckRollup);
          return {
            id: `${slug}#${p.number}`,
            repo: slug,
            number: p.number,
            title: clip(p.title, 120),
            branch: p.headRefName,
            base: p.baseRefName,
            author: p.author?.login || null,
            createdAt: Date.parse(p.createdAt),
            updatedAt: Date.parse(p.updatedAt),
            draft: !!p.isDraft,
            mergeable: p.mergeable, // MERGEABLE | CONFLICTING | UNKNOWN
            review: p.reviewDecision || null,
            ci,
            checks,
            gates,
            url: p.url,
            labels: (p.labels || []).map((l) => l.name).slice(0, 6),
          };
        }),
        merged: merged.map((p) => ({ id: `${slug}#${p.number}`, repo: slug, number: p.number, title: clip(p.title, 120), branch: p.headRefName, mergedAt: Date.parse(p.mergedAt), author: p.author?.login || null, url: p.url })),
      };
    } catch (e) {
      errors.push(`${slug}: ${e.message}`);
      // One failed read must not make a repo's PRs vanish (and its alarms with them): keep the last good
      // ones, and say so. `readAt` is unchanged, so the next tick tries again.
      return old ? { ...old, sig: null, error: e.message } : { slug, open: [], merged: [], error: e.message };
    }
  });
  return { ok: errors.length < slugs.length, reason: [...errors, ...capped].join('; ') || undefined, repos };
}
