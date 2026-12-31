// Repos, worktrees, branches and recent commits, straight from git. Light on I/O: dirty checks run
// only for worktrees touched in the last day, and never for more than a handful per repo.
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { run, statOrNull, clip, HOUR } from './util.mjs';

const DIRTY_LIMIT = 10;

export async function repoRootOf(dir) {
  const out = await run('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { timeout: 5000 });
  if (!out) return null;
  const common = out.trim();
  // The main checkout is the parent of a ".git" common dir.
  return common.endsWith('/.git') ? path.dirname(common) : common;
}

export function slugFromRemote(url) {
  if (!url) return null;
  const m = /github\.com[:/]([^/]+\/[^/.]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? m[1] : null;
}

/**
 * Any remote's host and project path, for forges other than GitHub (a GitLab project can sit in nested
 * groups: "group/sub/project"). `slug` stays GitHub's alone, so the GitHub feed never asks about these.
 *   https://gitlab.example.com/group/sub/proj.git  git@gitlab.com:group/proj.git  ssh://git@host:2222/g/p
 */
export function remoteOf(url) {
  const u = String(url || '').trim();
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+?)(?:\.git)?\/?$/i.exec(u);
  if (!m || !m[2].includes('/')) return null;
  return { host: m[1].toLowerCase(), path: m[2].replace(/^\/+/, '') };
}

/** Main checkouts under devRoot whose git activity is recent. */
export async function discoverRepos(devRoot, { sinceMs = 3 * 24 * HOUR } = {}) {
  const entries = await readdir(devRoot, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const dir = path.join(devRoot, e.name);
    const gitDir = await statOrNull(path.join(dir, '.git'));
    if (!gitDir?.isDirectory()) continue; // worktrees have a .git FILE; we reach them through their repo
    const logs = await statOrNull(path.join(dir, '.git', 'logs', 'HEAD'));
    const fetchHead = await statOrNull(path.join(dir, '.git', 'FETCH_HEAD'));
    const touched = Math.max(logs?.mtimeMs || 0, fetchHead?.mtimeMs || 0);
    if (Date.now() - touched < sinceMs) out.push(dir);
  }
  return out;
}

function parseWorktrees(text) {
  const list = [];
  let cur = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('worktree ')) { cur = { path: line.slice(9) }; list.push(cur); }
    else if (!cur) continue;
    else if (line.startsWith('HEAD ')) cur.head = line.slice(5, 15);
    else if (line.startsWith('branch ')) cur.branch = line.slice(7).replace('refs/heads/', '');
    else if (line === 'detached') cur.detached = true;
    else if (line.startsWith('prunable')) cur.prunable = true;
    else if (line.startsWith('locked')) cur.locked = true;
  }
  return list;
}

export async function collectRepo(root) {
  const commonDir = path.join(root, '.git');
  const [remote, wtText, refsText, logText, headBranch] = await Promise.all([
    run('git', ['-C', root, 'remote', 'get-url', 'origin'], { timeout: 5000 }),
    run('git', ['-C', root, 'worktree', 'list', '--porcelain'], { timeout: 10000 }),
    run('git', ['-C', root, 'for-each-ref', 'refs/heads', '--format=%(refname:short)\t%(committerdate:unix)\t%(upstream:track)\t%(upstream:short)'], { timeout: 10000 }),
    run('git', ['-C', root, 'log', '--all', '--since=24.hours', '--format=%h\t%ct\t%an\t%D\t%s', '-n', '60'], { timeout: 10000 }),
    run('git', ['-C', root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { timeout: 5000 }),
  ]);
  const slug = slugFromRemote(remote);
  const defaultBranch = headBranch?.trim().replace(/^origin\//, '') || 'main';

  const branches = (refsText || '').trim().split('\n').filter(Boolean).map((l) => {
    const [name, ts, track, upstream] = l.split('\t');
    const ahead = +(/ahead (\d+)/.exec(track)?.[1] || 0);
    const behind = +(/behind (\d+)/.exec(track)?.[1] || 0);
    return { name, at: +ts * 1000, ahead, behind, gone: /gone/.test(track), upstream: upstream || null };
  });
  const branchAt = new Map(branches.map((b) => [b.name, b]));

  const worktrees = parseWorktrees(wtText || '');
  for (const w of worktrees) {
    const isMain = w.path === root;
    const name = path.basename(w.path);
    const meta = isMain ? commonDir : path.join(commonDir, 'worktrees', name);
    const st = (await statOrNull(path.join(meta, 'logs', 'HEAD'))) || (await statOrNull(path.join(meta, 'HEAD')));
    const idx = await statOrNull(path.join(meta, 'index'));
    w.main = isMain;
    w.name = isMain ? `${path.basename(root)} (main)` : name;
    w.agent = /\.claude\/worktrees\/agent-/.test(w.path);
    w.touchedAt = Math.max(st?.mtimeMs || 0, idx?.mtimeMs || 0) || null;
    const b = branchAt.get(w.branch);
    w.ahead = b?.ahead || 0;
    w.behind = b?.behind || 0;
    w.branchGone = !!b?.gone;
    w.dirty = null;
  }
  // Dirty checks: only the most recently touched few.
  const recent = worktrees.filter((w) => !w.prunable && w.touchedAt && Date.now() - w.touchedAt < 24 * HOUR)
    .sort((a, b) => b.touchedAt - a.touchedAt).slice(0, DIRTY_LIMIT);
  await Promise.all(recent.map(async (w) => {
    const s = await run('git', ['-C', w.path, 'status', '--porcelain=v1', '-uno'], { timeout: 8000 });
    if (s != null) w.dirty = s.split('\n').filter(Boolean).length;
  }));

  const commits = (logText || '').trim().split('\n').filter(Boolean).map((l) => {
    const [sha, ts, author, refs, subject] = l.split('\t');
    return { sha, at: +ts * 1000, author, refs: refs || '', subject: clip(subject, 120) };
  });

  return {
    id: slug || path.basename(root),
    name: slug ? slug.split('/')[1] : path.basename(root),
    slug,
    provider: slug ? 'github' : null,
    remote: slug ? null : remoteOf(remote),
    owner: slug ? slug.split('/')[0] : null,
    path: root,
    defaultBranch,
    worktrees: worktrees.sort((a, b) => (b.main - a.main) || ((b.touchedAt || 0) - (a.touchedAt || 0))),
    branchCount: branches.length,
    staleBranches: branches.filter((b) => b.gone || Date.now() - b.at > 30 * 24 * HOUR).length,
    recentBranches: branches.sort((a, b) => b.at - a.at).slice(0, 30),
    commits,
  };
}
