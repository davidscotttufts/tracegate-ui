// GitLab merge requests on the floor, beside GitHub's pull requests. It is also the example to copy for
// another forge (Gitea, Bitbucket, ...): read the forge, shape each MR like a GitHub PR, hand them to
// api.setForge(provider, repos), and the core draws them, raises their alarms and writes their briefs.
//
// Turn it on in tracegate-ui.config.json:
//
//   "plugins": ["gitlab"],
//   "providers": { "gitlab": { "host": "gitlab.com", "projects": ["group/sub/project"] } }
//
//   host         the GitLab server, "gitlab.com" by default; a self-hosted one is "gitlab.example.com"
//   projects     project paths to read, nested groups and all; clones here whose origin is on `host` are
//                read too, so this can stay empty
//   openLimit    open MRs to read per project (1000), mergedLimit merged ones in the last day (1000)
//   detailLimit  open MRs per project whose pipeline and approvals are read, newest first (100)
//
// Sign-in, never stored in the config: with the `glab` CLI on PATH it is used (and its own login, or
// GITLAB_TOKEN); without it Tracegate UI asks GitLab's REST API directly with GITLAB_TOKEN from the
// environment, or anonymously, which only sees public projects.
//
// Tested against recorded fixtures (test/fixtures/gitlab), not yet against a live GitLab server.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { runDetailed, clip, HOUR, pmap } from '../collector/util.mjs';
import { ciOf } from '../collector/github.mjs';

export const PROVIDER = 'gitlab';
export const DEFAULT_HOST = 'gitlab.com';
export const DEFAULT_OPEN_LIMIT = 1000;
export const DEFAULT_MERGED_LIMIT = 1000;
export const DEFAULT_DETAIL_LIMIT = 100;
const PER_PAGE = 100;
// GitLab, like GitHub, does not touch an MR's "updated" time when its pipeline finishes: re-read details
// at least this often.
export const DETAIL_TTL_MS = 10 * 60e3;

const limitOf = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*(:\d{1,5})?$/i;
const PROJECT = /^[\w.-]+(\/[\w.-]+)+$/;

/** Whether `glab` is on PATH (looked up, not run). */
export function hasGlab(env = process.env) {
  return String(env.PATH || '').split(path.delimiter).some((d) => d && existsSync(path.join(d, 'glab')));
}

/**
 * How to ask GitLab one REST question: `request(apiPath)` resolves the parsed JSON or throws. With glab, its
 * login; else fetch with GITLAB_TOKEN from the environment (never from the config), or none.
 */
export function makeRequest({ host = DEFAULT_HOST, env = process.env, glab = hasGlab(env), run = runDetailed, fetchFn = globalThis.fetch } = {}) {
  if (!HOST.test(host)) throw new Error(`providers.gitlab.host "${host}" is not a host name`);
  if (glab) {
    return async (apiPath) => {
      const r = await run('glab', ['api', '--hostname', host, apiPath], { timeout: 30000 });
      if (!r.ok) throw new Error(clip(r.err || 'glab api failed', 160));
      return JSON.parse(r.out || 'null');
    };
  }
  const token = env.GITLAB_TOKEN;
  return async (apiPath) => {
    const res = await fetchFn(`https://${host}/api/v4/${apiPath}`, { headers: { accept: 'application/json', ...(token ? { 'PRIVATE-TOKEN': token } : {}) }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`GitLab ${res.status}${res.status === 401 ? ': set GITLAB_TOKEN or run `glab auth login`' : res.status === 404 ? ': no such project, or it is private (set GITLAB_TOKEN)' : ''}`);
    return res.json();
  };
}

/** A project path as GitLab's API wants it in a URL: "group/sub/project" → "group%2Fsub%2Fproject". */
export const projectId = (p) => encodeURIComponent(p);

async function pages(request, apiPath, limit) {
  const out = [];
  for (let page = 1; out.length < limit; page++) {
    const batch = await request(`${apiPath}${apiPath.includes('?') ? '&' : '?'}per_page=${PER_PAGE}&page=${page}`);
    if (!Array.isArray(batch)) throw new Error('GitLab answered with something other than a list');
    out.push(...batch);
    if (batch.length < PER_PAGE) break;
  }
  return out.slice(0, limit);
}

// A job's status as a check conclusion ciOf understands. A job allowed to fail, and a manual one nobody has
// to press, never hold up a merge on GitLab: neutral, as GitHub calls it.
export function jobConclusion(j) {
  const s = String(j?.status || '');
  if (s === 'success') return 'SUCCESS';
  if (s === 'skipped') return 'SKIPPED';
  if (s === 'manual') return j.allow_failure === false ? 'PENDING' : 'NEUTRAL';
  if (s === 'failed') return j.allow_failure ? 'NEUTRAL' : 'FAILURE';
  if (s === 'canceled' || s === 'canceling') return 'CANCELLED';
  return 'PENDING'; // created, waiting_for_resource, preparing, pending, running, scheduled
}

/** Conflicts are the only thing GitHub's `mergeable` means; GitLab's other blockers live in ci and review. */
export function mergeableOf(mr) {
  const d = mr?.detailed_merge_status;
  if (mr?.has_conflicts || d === 'conflict' || mr?.merge_status === 'cannot_be_merged') return 'CONFLICTING';
  if (['checking', 'unchecked', 'preparing', 'approvals_syncing'].includes(d) || (!d && /unchecked|checking|recheck/.test(mr?.merge_status || ''))) return 'UNKNOWN';
  return 'MERGEABLE';
}

export function reviewOf(mr, approvals) {
  if (mr?.detailed_merge_status === 'requested_changes') return 'CHANGES_REQUESTED';
  if (approvals?.approved === true && !(approvals.approvals_left > 0)) return 'APPROVED';
  if (mr?.detailed_merge_status === 'not_approved' || approvals?.approvals_left > 0) return 'REVIEW_REQUIRED';
  return null;
}

/**
 * One GitLab MR in the shape of a GitHub PR record. `detail` is the single-MR answer (it carries the head
 * pipeline), `jobs` that pipeline's jobs; with neither, its CI is unknown ('none').
 */
export function prFromMr(mr, slug, { detail = null, jobs = null, approvals = null } = {}) {
  const m = { ...mr, ...(detail || {}) };
  // No jobs list but a pipeline status still says something: one check standing for the pipeline.
  const rollup = jobs ? jobs.map((j) => ({ name: j.name, conclusion: jobConclusion(j) }))
    : m.head_pipeline?.status ? [{ name: 'pipeline', conclusion: jobConclusion({ status: m.head_pipeline.status }) }] : [];
  const { ci, checks, gates } = ciOf(rollup);
  return {
    id: `${slug}#${m.iid}`,
    repo: slug,
    number: m.iid,
    title: clip(m.title, 120),
    branch: m.source_branch,
    base: m.target_branch,
    author: m.author?.username || null,
    createdAt: Date.parse(m.created_at),
    updatedAt: Date.parse(m.updated_at),
    draft: !!(m.draft ?? m.work_in_progress),
    mergeable: mergeableOf(m),
    review: reviewOf(m, approvals),
    ci,
    checks,
    gates,
    url: m.web_url,
    labels: (m.labels || []).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean).slice(0, 6),
  };
}

export const mergedFromMr = (mr, slug) => ({ id: `${slug}#${mr.iid}`, repo: slug, number: mr.iid, title: clip(mr.title, 120), branch: mr.source_branch, mergedAt: Date.parse(mr.merged_at), author: mr.author?.username || null, url: mr.web_url });

/**
 * Open and recently merged MRs for each project. `prev` is the last result: an MR whose `updated_at` has
 * not changed keeps its pipeline and approvals for DETAIL_TTL_MS, so a quiet project costs two calls.
 */
export async function collectGitlab(projects, { request, host = DEFAULT_HOST, openLimit, mergedLimit, detailLimit, prev = [], now = Date.now() } = {}) {
  const nOpen = limitOf(openLimit, DEFAULT_OPEN_LIMIT);
  const nMerged = limitOf(mergedLimit, DEFAULT_MERGED_LIMIT);
  const nDetail = limitOf(detailLimit, DEFAULT_DETAIL_LIMIT);
  const since = now - 24 * HOUR;
  const before = new Map(prev.map((r) => [r.slug, r]));
  const errors = [];
  const notes = [];
  const repos = await pmap(projects, 3, async (slug) => {
    const old = before.get(slug);
    try {
      if (!PROJECT.test(slug)) throw new Error('not a project path (group/project)');
      const id = projectId(slug);
      const [open, merged] = await Promise.all([
        pages(request, `projects/${id}/merge_requests?state=opened&order_by=updated_at&sort=desc`, nOpen),
        pages(request, `projects/${id}/merge_requests?state=merged&order_by=updated_at&sort=desc&updated_after=${new Date(since).toISOString()}`, nMerged),
      ]);
      if (open.length >= nOpen) notes.push(`${slug}: showing the first ${nOpen} open MRs (providers.gitlab.openLimit)`);
      if (open.length > nDetail) notes.push(`${slug}: pipelines read for the newest ${nDetail} of ${open.length} open MRs (providers.gitlab.detailLimit)`);
      const cached = new Map((old?.details || []).map((d) => [d.iid, d]));
      const details = await pmap(open.slice(0, nDetail), 4, async (mr) => {
        const c = cached.get(mr.iid);
        if (c && c.updatedAt === mr.updated_at && now - c.readAt < DETAIL_TTL_MS) return c;
        const detail = await request(`projects/${id}/merge_requests/${mr.iid}`);
        const pid = detail?.head_pipeline?.id;
        const [jobs, approvals] = await Promise.all([
          pid ? pages(request, `projects/${id}/pipelines/${pid}/jobs`, 500).catch(() => null) : null,
          request(`projects/${id}/merge_requests/${mr.iid}/approvals`).catch(() => null),
        ]);
        return { iid: mr.iid, updatedAt: mr.updated_at, readAt: now, detail, jobs, approvals };
      });
      const byIid = new Map(details.map((d) => [d.iid, d]));
      const mergedToday = merged.filter((m) => Date.parse(m.merged_at) >= since);
      const merges = mergedToday.map((m) => Date.parse(m.merged_at)).filter(Boolean);
      return {
        slug,
        host,
        readAt: now,
        details,
        lastMergedAt: merges.length ? Math.max(...merges) : old?.lastMergedAt || null,
        open: open.map((mr) => prFromMr(mr, slug, byIid.get(mr.iid) || {})),
        merged: mergedToday.map((m) => mergedFromMr(m, slug)),
      };
    } catch (e) {
      errors.push(`${slug}: ${e.message}`);
      // Keep the last good read, so one failure does not make a project's MRs (and their alarms) vanish.
      return old ? { ...old, error: e.message } : { slug, host, open: [], merged: [], error: e.message };
    }
  });
  return { ok: errors.length < projects.length, reason: [...errors, ...notes].join('; ') || undefined, repos };
}

/** The projects to read: the configured ones, and every clone here whose origin is on this GitLab host. */
export function projectsFor(cfg, repos, host = DEFAULT_HOST) {
  const out = new Set((cfg?.projects || []).filter((p) => typeof p === 'string' && PROJECT.test(p)));
  for (const r of repos || []) if (r?.remote?.host === host.toLowerCase().replace(/:\d+$/, '') && PROJECT.test(r.remote.path)) out.add(r.remote.path);
  return [...out];
}

export default function setup(api) {
  const cfg = api.config.providers?.gitlab || {};
  const host = cfg.host || DEFAULT_HOST;
  // A token in a config file ends up in a repo or a screenshot: refuse to read one.
  if (cfg.token || cfg.privateToken) throw new Error('providers.gitlab: put the token in GITLAB_TOKEN, not in the config');
  const request = makeRequest({ host });
  let last = [];
  api.addFeed(PROVIDER, { every: cfg.every || 120000, label: host === DEFAULT_HOST ? 'GitLab MRs' : `GitLab MRs (${host})` }, async () => {
    const projects = projectsFor(cfg, api.data.repos?.values?.(), host);
    if (!projects.length) { api.setForge(PROVIDER, []); return { ok: false, reason: `no GitLab projects: list them in providers.gitlab.projects, or clone one from ${host}` }; }
    const r = await collectGitlab(projects, { request, host, openLimit: cfg.openLimit, mergedLimit: cfg.mergedLimit, detailLimit: cfg.detailLimit, prev: last });
    last = r.repos;
    // The cached details stay with the plugin; the snapshot gets only what it draws.
    api.setForge(PROVIDER, r.repos.map(({ details, ...g }) => g));
    return r;
  });
}
