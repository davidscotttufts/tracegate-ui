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

export async function collectGithub(slugs) {
  const since = new Date(Date.now() - 24 * HOUR).toISOString().slice(0, 10);
  const errors = [];
  const repos = await pmap(slugs, 3, async (slug) => {
    try {
      const [open, merged] = await Promise.all([
        gh(['pr', 'list', '-R', slug, '--state', 'open', '--limit', '100', '--json', FIELDS]),
        gh(['pr', 'list', '-R', slug, '--state', 'merged', '--limit', '25', '--search', `merged:>=${since}`, '--json', 'number,title,headRefName,mergedAt,author,url']),
      ]);
      return {
        slug,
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
      return { slug, open: [], merged: [], error: e.message };
    }
  });
  return { ok: errors.length < slugs.length, reason: errors.join('; ') || undefined, repos };
}
