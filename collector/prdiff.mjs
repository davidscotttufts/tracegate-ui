// One PR's diff and metadata, read with the GitHub CLI already signed in on this machine. Read-only:
// it never comments, approves or merges. The diff is parsed here into files and hunks, so the page
// only renders. Pure parsing is exported for the tests.
import { runDetailed } from './util.mjs';

export const MAX_DIFF_BYTES = 4 * 1024 * 1024;
const SLUG = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;

/** `diff --git a/x b/y` … → [{ path, oldPath, status, add, del, binary, hunks: [{ head, lines: [[kind, oldNo, newNo, text]] }] }] */
export function parseDiff(text) {
  const files = [];
  let f = null;
  let h = null;
  let o = 0;
  let n = 0;
  for (const line of String(text).split('\n')) {
    if (line.startsWith('diff --git ')) {
      const m = line.match(/^diff --git a\/(.*) b\/(.*)$/);
      f = { path: m ? m[2] : line.slice(11), oldPath: m ? m[1] : null, status: 'modified', add: 0, del: 0, binary: false, hunks: [] };
      files.push(f);
      h = null;
      continue;
    }
    if (!f) continue;
    if (!h) {
      if (line.startsWith('new file mode')) f.status = 'added';
      else if (line.startsWith('deleted file mode')) f.status = 'removed';
      else if (line.startsWith('rename from ')) { f.status = 'renamed'; f.oldPath = line.slice(12); }
      else if (line.startsWith('Binary files ')) f.binary = true;
    }
    const hm = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hm) { o = +hm[1]; n = +hm[2]; h = { head: line, ctx: hm[3].trim(), lines: [] }; f.hunks.push(h); continue; }
    if (!h) continue;
    const c = line[0];
    if (c === '+') { h.lines.push(['+', null, n++, line.slice(1)]); f.add++; }
    else if (c === '-') { h.lines.push(['-', o++, null, line.slice(1)]); f.del++; }
    else if (c === ' ') h.lines.push([' ', o++, n++, line.slice(1)]);
    else if (c === '\\') h.lines.push(['\\', null, null, line]);
  }
  if (f && f.oldPath === f.path && f.status === 'renamed') f.status = 'modified';
  return files;
}

export async function prDiff({ repo, number, knownRepos }) {
  if (!SLUG.test(repo || '') || !knownRepos.has(repo)) return { ok: false, status: 404, error: 'not a repo on this floor' };
  if (!/^\d{1,7}$/.test(String(number))) return { ok: false, status: 400, error: 'bad PR number' };
  const fields = 'number,title,url,state,isDraft,author,headRefName,baseRefName,additions,deletions,changedFiles,mergeable,reviewDecision,statusCheckRollup,updatedAt';
  const [meta, diff] = await Promise.all([
    runDetailed('gh', ['pr', 'view', String(number), '-R', repo, '--json', fields], { timeout: 20000 }),
    runDetailed('gh', ['pr', 'diff', String(number), '-R', repo, '--color', 'never'], { timeout: 30000, maxBuffer: MAX_DIFF_BYTES + 1024 }),
  ]);
  if (!meta.ok) return { ok: false, status: 502, error: /auth|login/i.test(meta.err) ? 'gh needs `gh auth login`' : meta.err.split('\n')[0].slice(0, 200) || 'gh failed' };
  let m;
  try { m = JSON.parse(meta.out); } catch { return { ok: false, status: 502, error: 'gh returned something unreadable' }; }
  const checks = (m.statusCheckRollup || []).map((c) => ({ name: c.name || c.context, state: String(c.conclusion || c.state || c.status || '').toLowerCase(), url: c.detailsUrl || c.targetUrl || null }));
  const tooBig = !diff.ok && /maxBuffer|too large|exceeded/i.test(diff.err);
  return {
    ok: true,
    pr: {
      number: m.number, title: m.title, url: m.url, state: m.state, draft: m.isDraft, author: m.author?.login || null,
      head: m.headRefName, base: m.baseRefName, additions: m.additions, deletions: m.deletions, changedFiles: m.changedFiles,
      mergeable: m.mergeable, review: m.reviewDecision, updatedAt: m.updatedAt, checks,
    },
    files: diff.ok ? parseDiff(diff.out) : [],
    diffError: diff.ok ? null : tooBig ? `the diff is over ${MAX_DIFF_BYTES / 1048576} MB: open it on GitHub` : diff.err.split('\n')[0].slice(0, 200) || 'gh pr diff failed',
  };
}
