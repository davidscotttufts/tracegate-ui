// The GitLab plugin and the provider-neutral core it relies on. Against handwritten fixtures shaped from
// GitLab's REST API documentation (test/fixtures/gitlab): never against a live server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import setup, { collectGitlab, makeRequest, projectId, projectsFor, jobConclusion, mergeableOf, reviewOf, prFromMr, hasGlab } from '../plugins/gitlab.mjs';
import { remoteOf, slugFromRemote } from '../collector/git.mjs';
import { buildSnapshot, forgeRepos, adoptForgeSlugs, githubSlugs, createCollector } from '../collector/index.mjs';
import { resolvePlugin, BUNDLED_DIR } from '../collector/plugins.mjs';
import { closeCmd, checkoutCmd, repoUrl, forgeName, repoName, authHint } from '../public/js/forge.js';
import { taskFor } from '../public/js/fixit.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'gitlab');
const NOW = Date.parse('2026-12-30T12:00:00Z');
const HOST = 'gitlab.example.com';
const SLUG = 'platform/backend/api';
const fixture = (name, now = NOW) => JSON.parse(readFileSync(path.join(DIR, name), 'utf8').replace(/"NOW-(\d+)h"/g, (_, h) => JSON.stringify(new Date(now - h * 3600e3).toISOString())));

/** A fake GitLab: answers the plugin's REST paths from the fixtures, and records what was asked. */
function fakeGitlab({ fail = null, now = NOW } = {}) {
  const asked = [];
  const request = async (p) => {
    asked.push(p);
    if (fail && fail(p)) throw new Error('GitLab 503');
    const [route, qs] = p.split('?');
    const page = +(new URLSearchParams(qs).get('page') || 1);
    const id = projectId(SLUG);
    if (!route.startsWith(`projects/${id}/`)) throw new Error(`GitLab 404: ${route}`);
    const rest = route.slice(`projects/${id}/`.length);
    if (rest === 'merge_requests') return page > 1 ? [] : fixture(/state=opened/.test(qs) ? 'open.json' : 'merged.json', now);
    let m;
    if ((m = /^merge_requests\/(\d+)$/.exec(rest))) return fixture(`mr-${m[1]}.json`, now);
    if ((m = /^merge_requests\/(\d+)\/approvals$/.exec(rest))) return fixture(`approvals-${m[1]}.json`, now);
    if ((m = /^pipelines\/(\d+)\/jobs$/.exec(rest))) return page > 1 ? [] : fixture(`jobs-${m[1]}.json`, now);
    throw new Error(`GitLab 404: ${rest}`);
  };
  return { request, asked };
}

test('a project path in a URL: nested groups are one id, slashes encoded', () => {
  assert.equal(projectId('platform/backend/api'), 'platform%2Fbackend%2Fapi');
  assert.equal(projectId('team/app.web'), 'team%2Fapp.web');
});

test('remotes: any forge keeps its host and project path; slug stays GitHub-only', () => {
  assert.deepEqual(remoteOf('https://gitlab.example.com/platform/backend/api.git'), { host: HOST, path: SLUG });
  assert.deepEqual(remoteOf('git@gitlab.com:team/app.git'), { host: 'gitlab.com', path: 'team/app' });
  assert.deepEqual(remoteOf('ssh://git@gitlab.example.com:2222/platform/backend/api.git'), { host: HOST, path: SLUG });
  assert.deepEqual(remoteOf('https://oauth2:secret@gitlab.com/team/app'), { host: 'gitlab.com', path: 'team/app' }, 'credentials in a remote are dropped'); // leak-check: allow (a fake credential, to show it is dropped)
  assert.equal(remoteOf('/srv/git/local'), null);
  assert.equal(slugFromRemote('https://gitlab.com/team/app.git'), null);
});

test('job statuses: allowed failures and optional manual jobs never block, like GitHub neutral', () => {
  assert.equal(jobConclusion({ status: 'success' }), 'SUCCESS');
  assert.equal(jobConclusion({ status: 'failed', allow_failure: false }), 'FAILURE');
  assert.equal(jobConclusion({ status: 'failed', allow_failure: true }), 'NEUTRAL');
  assert.equal(jobConclusion({ status: 'manual', allow_failure: true }), 'NEUTRAL');
  assert.equal(jobConclusion({ status: 'manual', allow_failure: false }), 'PENDING');
  assert.equal(jobConclusion({ status: 'canceled' }), 'CANCELLED');
  assert.equal(jobConclusion({ status: 'running' }), 'PENDING');
  assert.equal(jobConclusion({ status: 'skipped' }), 'SKIPPED');
});

test('mergeable means conflicts only; review comes from approvals', () => {
  assert.equal(mergeableOf({ detailed_merge_status: 'mergeable' }), 'MERGEABLE');
  assert.equal(mergeableOf({ detailed_merge_status: 'conflict' }), 'CONFLICTING');
  assert.equal(mergeableOf({ has_conflicts: true, detailed_merge_status: 'not_approved' }), 'CONFLICTING');
  assert.equal(mergeableOf({ detailed_merge_status: 'need_rebase' }), 'MERGEABLE', 'behind but clean, as GitHub says');
  assert.equal(mergeableOf({ detailed_merge_status: 'checking' }), 'UNKNOWN');
  assert.equal(mergeableOf({ merge_status: 'unchecked' }), 'UNKNOWN', 'older GitLab without detailed_merge_status');
  assert.equal(mergeableOf({ merge_status: 'cannot_be_merged' }), 'CONFLICTING');
  assert.equal(reviewOf({}, { approved: true, approvals_left: 0 }), 'APPROVED');
  assert.equal(reviewOf({}, { approved: false, approvals_left: 1 }), 'REVIEW_REQUIRED');
  assert.equal(reviewOf({ detailed_merge_status: 'not_approved' }, null), 'REVIEW_REQUIRED');
  assert.equal(reviewOf({ detailed_merge_status: 'requested_changes' }, null), 'CHANGES_REQUESTED');
  assert.equal(reviewOf({}, null), null);
});

test('an MR without a jobs list still says what its pipeline said', () => {
  const p = prFromMr({ iid: 3, title: 't', created_at: 'x', updated_at: 'x', head_pipeline: { status: 'running' } }, 'a/b');
  assert.equal(p.ci, 'pending');
  assert.equal(prFromMr({ iid: 4, title: 't' }, 'a/b').ci, 'none');
});

test('open MRs become PR records with CI, conflicts and review; only today\'s merges count', async () => {
  const gl = fakeGitlab();
  const r = await collectGitlab([SLUG], { request: gl.request, host: HOST, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(r.reason, undefined);
  const [g] = r.repos;
  assert.equal(g.slug, SLUG);
  assert.equal(g.host, HOST);
  const byNum = new Map(g.open.map((p) => [p.number, p]));
  const p12 = byNum.get(12);
  assert.deepEqual(
    { id: p12.id, repo: p12.repo, branch: p12.branch, base: p12.base, author: p12.author, draft: p12.draft, mergeable: p12.mergeable, review: p12.review, ci: p12.ci, url: p12.url, labels: p12.labels },
    { id: `${SLUG}#12`, repo: SLUG, branch: 'api-3f/rate-limits', base: 'main', author: 'dana', draft: false, mergeable: 'MERGEABLE', review: 'APPROVED', ci: 'pass', url: 'https://gitlab.example.com/platform/backend/api/-/merge_requests/12', labels: ['api', 'backend'] },
  );
  assert.deepEqual(p12.checks, { pass: 4, fail: 0, pending: 0 }, 'an allowed failure and an optional manual job are neutral');
  assert.equal(p12.updatedAt, NOW - 6 * 3600e3);
  const p13 = byNum.get(13);
  assert.equal(p13.draft, true);
  assert.equal(p13.mergeable, 'CONFLICTING');
  assert.equal(p13.ci, 'none', 'no pipeline');
  const p14 = byNum.get(14);
  assert.equal(p14.ci, 'fail');
  assert.deepEqual(p14.checks, { pass: 1, fail: 2, pending: 0 });
  assert.equal(p14.review, 'REVIEW_REQUIRED');
  assert.deepEqual(g.merged.map((m) => m.number), [10], 'merged 60 h ago but touched today is not "merged today"');
  assert.equal(g.lastMergedAt, NOW - 3 * 3600e3);
  // Every question went to the project by its encoded path, with the merged list bounded to the last day.
  assert.ok(gl.asked.every((p) => p.startsWith('projects/platform%2Fbackend%2Fapi/')));
  assert.ok(gl.asked.some((p) => p.includes('state=merged') && p.includes(`updated_after=${new Date(NOW - 24 * 3600e3).toISOString()}`)));
});

test('a quiet project costs two calls: unchanged MRs keep their pipeline and approvals for a while', async () => {
  const gl = fakeGitlab();
  const first = await collectGitlab([SLUG], { request: gl.request, host: HOST, now: NOW });
  const n1 = gl.asked.length;
  const again = await collectGitlab([SLUG], { request: gl.request, host: HOST, now: NOW + 60e3, prev: first.repos });
  assert.equal(gl.asked.length - n1, 2, 'only the open and merged lists');
  assert.deepEqual(again.repos[0].open.map((p) => p.ci), first.repos[0].open.map((p) => p.ci));
  const later = gl.asked.length;
  await collectGitlab([SLUG], { request: gl.request, host: HOST, now: NOW + 11 * 60e3, prev: again.repos });
  assert.ok(gl.asked.length - later > 2, 'pipelines finish without touching updated_at, so details are read again after 10 min');
});

test('detailLimit bounds the per-MR reads and says so', async () => {
  const gl = fakeGitlab();
  const r = await collectGitlab([SLUG], { request: gl.request, host: HOST, now: NOW, detailLimit: 1 });
  assert.equal(r.repos[0].open.filter((p) => p.ci !== 'none').length, 1);
  assert.match(r.reason, /pipelines read for the newest 1 of 3 open MRs/);
});

test('a failed read keeps the last good MRs and says why', async () => {
  const ok = await collectGitlab([SLUG], { request: fakeGitlab().request, host: HOST, now: NOW });
  const r = await collectGitlab([SLUG, 'other/proj'], { request: fakeGitlab({ fail: () => true }).request, host: HOST, now: NOW, prev: ok.repos });
  assert.equal(r.ok, false);
  assert.match(r.reason, /platform\/backend\/api: GitLab 503/);
  assert.equal(r.repos[0].open.length, 3, 'kept');
  assert.equal(r.repos[0].error, 'GitLab 503');
  assert.deepEqual(r.repos[1].open, []);
});

test('sign-in: GITLAB_TOKEN from the environment, to the configured host; glab when it is on PATH', async () => {
  const calls = [];
  const fetchFn = async (url, opts) => { calls.push({ url, headers: opts.headers }); return { ok: true, json: async () => [] }; };
  await makeRequest({ host: HOST, env: { GITLAB_TOKEN: 'glpat-test' }, glab: false, fetchFn })('projects/a%2Fb/merge_requests');
  assert.equal(calls[0].url, 'https://gitlab.example.com/api/v4/projects/a%2Fb/merge_requests');
  assert.equal(calls[0].headers['PRIVATE-TOKEN'], 'glpat-test');
  await makeRequest({ host: HOST, env: {}, glab: false, fetchFn })('x');
  assert.equal(calls[1].headers['PRIVATE-TOKEN'], undefined, 'anonymous without a token: public projects only');
  const denied = makeRequest({ host: HOST, env: {}, glab: false, fetchFn: async () => ({ ok: false, status: 401 }) });
  await assert.rejects(denied('x'), /401: set GITLAB_TOKEN or run `glab auth login`/);
  const ran = [];
  const run = async (cmd, args) => { ran.push([cmd, ...args]); return { ok: true, out: '[{"iid":1}]' }; };
  assert.deepEqual(await makeRequest({ host: HOST, glab: true, run })('projects/a%2Fb/merge_requests'), [{ iid: 1 }]);
  assert.deepEqual(ran[0], ['glab', 'api', '--hostname', HOST, 'projects/a%2Fb/merge_requests']);
  assert.throws(() => makeRequest({ host: 'evil.com/x?', glab: false }), /not a host name/);
  assert.equal(hasGlab({ PATH: '/nonexistent-dir' }), false);
});

test('projects: the configured ones, and every clone here whose origin is on that host', () => {
  const repos = [
    { remote: { host: HOST, path: SLUG } },
    { remote: { host: 'gitlab.com', path: 'someone/else' } },
    { slug: 'acme/app', remote: null },
  ];
  assert.deepEqual(projectsFor({ projects: ['ops/infra', 'not a path'] }, repos, HOST), ['ops/infra', SLUG]);
  assert.deepEqual(projectsFor({}, repos, `${HOST}:8443`), [SLUG], 'a port in the API host still matches the clone');
  assert.deepEqual(projectsFor({}, repos), ['someone/else'], 'gitlab.com by default');
});

/** The plugin set up against a stub of the plugin api. */
function stubApi(config, repos = []) {
  const feeds = {}, forges = new Map();
  return {
    feeds, forges,
    api: {
      config, host: 'Studio', data: { repos: new Map(repos.map((r, i) => [`/dev/r${i}`, r])) },
      addFeed: (name, opts, fn) => { feeds[name] = { ...opts, fn }; },
      setForge: (provider, list) => forges.set(provider, list),
    },
  };
}

test('the plugin refuses a token in the config and adds one GitLab feed', async () => {
  assert.throws(() => setup(stubApi({ providers: { gitlab: { token: 'glpat-x' } } }).api), /GITLAB_TOKEN, not in the config/);
  const s = stubApi({ providers: { gitlab: { host: HOST } } });
  setup(s.api);
  assert.deepEqual(Object.keys(s.feeds), ['gitlab']);
  assert.equal(s.feeds.gitlab.label, `GitLab MRs (${HOST})`);
  const r = await s.feeds.gitlab.fn();
  assert.equal(r.ok, false);
  assert.match(r.reason, /no GitLab projects/);
  assert.deepEqual(s.forges.get('gitlab'), []);
});

test('bundled plugins load by bare name; paths stay relative to the config', () => {
  assert.equal(resolvePlugin('gitlab', '/cfg'), path.join(BUNDLED_DIR, 'gitlab.mjs'));
  assert.equal(resolvePlugin('./mine.mjs', '/cfg'), '/cfg/mine.mjs');
  assert.equal(resolvePlugin('no-such-bundled', '/cfg'), '/cfg/no-such-bundled');
});

test('setForge takes another provider\'s repos, never GitHub\'s', async () => {
  const c = createCollector({ devRoot: '/nonexistent', plugins: [], configDir: '/' });
  // The api is internal: reach it through a plugin module written on the fly.
  const { writeFileSync, mkdtempSync, rmSync } = await import('node:fs');
  const os = await import('node:os');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'tgui-forge-'));
  try {
    writeFileSync(path.join(dir, 'p.mjs'), `export default (api) => { globalThis.__forgeApi = api; };`);
    const c2 = createCollector({ devRoot: '/nonexistent', plugins: ['./p.mjs'], configDir: dir });
    await c2.setupPlugins();
    const api = globalThis.__forgeApi;
    assert.throws(() => api.setForge('github', []), /other than "github"/);
    assert.throws(() => api.setForge('gitlab', 'nope'), /an array/);
    api.setForge('gitlab', [{ slug: SLUG, host: HOST, open: [], merged: [] }]);
    assert.equal(api.data.forges.get('gitlab')[0].provider, 'gitlab');
    c2.stop();
  } finally { rmSync(dir, { recursive: true, force: true }); delete globalThis.__forgeApi; c.stop(); }
});

// ----- the core, with a GitLab project beside a GitHub one ----------------------------------------

async function mixedSnapshot() {
  const now = Date.now();
  const r = await collectGitlab([SLUG], { request: fakeGitlab({ now }).request, host: HOST, now });
  const gh = { id: 'acme/app', name: 'app', slug: 'acme/app', provider: 'github', path: '/dev/app', worktrees: [{ path: '/dev/app', branch: 'main', main: true }], commits: [], branchCount: 1, staleBranches: 0 };
  // A clone of the GitLab project: git.mjs gives it no slug, only its remote.
  const gl = { id: 'api', name: 'api', slug: null, provider: null, remote: { host: HOST, path: SLUG }, path: '/dev/api', worktrees: [{ path: '/dev/api', branch: 'main', main: true }, { path: '/dev/api-rl', branch: 'api-3f/rate-limits' }], commits: [], branchCount: 2, staleBranches: 0 };
  const forges = new Map([['gitlab', r.repos.map(({ details, ...g }) => ({ ...g, provider: 'gitlab' }))]]);
  const data = {
    sessions: [], messages: [], repos: new Map([[gh.path, gh], [gl.path, gl]]), docs: new Map(),
    github: [{ slug: 'acme/app', open: [], merged: [] }], forges,
    bus: { events: [], queue: null }, queue: { log: [], slots: [] },
  };
  const snap = buildSnapshot({ host: 'Studio', config: { lostAfterHours: 72 }, status: { github: { ok: true, label: 'GitHub PRs' }, gitlab: { ok: true, label: 'GitLab MRs' } }, data });
  return { snap, data };
}

test('the GitHub feed never asks about a GitLab clone', () => {
  const repos = [{ slug: 'acme/app', provider: 'github' }, { slug: null, remote: { host: HOST, path: SLUG } }, { slug: SLUG, provider: 'gitlab' }];
  assert.deepEqual(githubSlugs(repos), ['acme/app']);
});

test('forges: GitHub\'s repos and a plugin\'s, each tagged with its provider', () => {
  const list = forgeRepos({ github: [{ slug: 'acme/app', open: [], merged: [] }], forges: new Map([['gitlab', [{ slug: SLUG, host: HOST, open: [], merged: [] }]]]) });
  assert.deepEqual(list.map((g) => [g.slug, g.provider]), [['acme/app', 'github'], [SLUG, 'gitlab']]);
  const adopted = adoptForgeSlugs([{ id: 'api', slug: null, remote: { host: HOST, path: SLUG } }, { id: 'x', slug: null, remote: { host: 'elsewhere.example', path: SLUG } }], list);
  assert.deepEqual([adopted[0].slug, adopted[0].name, adopted[0].provider, adopted[0].host], [SLUG, 'api', 'gitlab', HOST]);
  assert.equal(adopted[1].slug, null, 'same path on another host is another project');
});

test('a GitLab MR is a PR on the floor: its provider, its clone\'s worktree, its delivery row', async () => {
  const { snap } = await mixedSnapshot();
  const p12 = snap.prs.find((p) => p.id === `${SLUG}#12`);
  assert.equal(p12.provider, 'gitlab');
  assert.equal(p12.host, HOST);
  assert.equal(p12.worktree, '/dev/api-rl', 'the clone took the project\'s slug, so its worktree meets the MR');
  assert.equal(p12.health, 'ok');
  assert.equal(p12.ready, true);
  assert.equal(snap.prs.find((p) => p.number === 13).health, 'conflict');
  assert.equal(snap.prs.find((p) => p.number === 14).health, 'red');
  const repo = snap.repos.find((r) => r.slug === SLUG);
  assert.deepEqual([repo.name, repo.provider, repo.host, repo.openPrs, !!repo.remoteOnly], ['api', 'gitlab', HOST, 3, false]);
  assert.ok(snap.delivery.some((d) => d.slug === SLUG && d.ready === 1));
  assert.ok(snap.merged.some((m) => m.id === `${SLUG}#10` && m.provider === 'gitlab'));
  assert.ok(snap.events.some((e) => e.channel === 'merge' && e.pr === `${SLUG}#10`));
});

test('a GitLab project with no clone here still gets a rack, named for its last path part', async () => {
  const { data } = await mixedSnapshot();
  data.repos.delete('/dev/api');
  const snap = buildSnapshot({ host: 'Studio', config: {}, status: {}, data });
  const r = snap.repos.find((x) => x.slug === SLUG);
  assert.deepEqual([r.name, r.provider, r.remoteOnly], ['api', 'gitlab', true]);
});

test('a GitLab feed offline is a warning that says how to sign in', async () => {
  const { data } = await mixedSnapshot();
  const snap = buildSnapshot({ host: 'Studio', config: {}, status: { gitlab: { ok: false, label: 'GitLab MRs', reason: 'GitLab 401' } }, data });
  const a = snap.alarms.find((x) => x.kind === 'feed' && x.target.id === 'gitlab');
  assert.equal(a.severity, 'warn');
  assert.match(a.detail, /GitLab 401 · Run `glab auth status`/);
});

test('briefs and commands name the forge\'s own tool', async () => {
  const { snap } = await mixedSnapshot();
  const p = { ...snap.prs.find((x) => x.number === 13), health: 'lost', idleH: 200 };
  const task = taskFor({ type: 'pr', id: p.id }, { ...snap, prs: [p] });
  assert.equal(task.close, `glab mr note 13 -R https://gitlab.example.com/platform/backend/api -m "Closing: no owner and idle 8 days. Reopen if still needed." && glab mr close 13 -R https://gitlab.example.com/platform/backend/api`);
  assert.match(task.text, /merge_requests\/13/);
  assert.equal(checkoutCmd(p), 'glab mr checkout 13 -R https://gitlab.example.com/platform/backend/api');
  assert.equal(checkoutCmd({ provider: 'gitlab', host: 'gitlab.com', repo: 'team/app', number: 5 }), 'glab mr checkout 5 -R team/app');
  // GitHub's are what they always were.
  assert.equal(checkoutCmd({ repo: 'acme/app', number: 7 }), 'gh pr checkout 7 -R acme/app');
  assert.equal(closeCmd({ repo: 'acme/app', number: 7 }, 'Closing: idle.'), 'gh pr close 7 -R acme/app --comment "Closing: idle."');
  assert.equal(closeCmd({ repo: 'acme/app', number: 7 }, 'say "$(rm -rf ~)"'), 'gh pr close 7 -R acme/app --comment "say \\"\\$(rm -rf ~)\\""', 'a title in a comment cannot break out of its quotes');
});

test('links, names and hints per forge', () => {
  assert.equal(repoUrl({ slug: SLUG, provider: 'gitlab', host: HOST }), `https://${HOST}/${SLUG}`);
  assert.equal(repoUrl({ slug: 'team/app', provider: 'gitlab' }), 'https://gitlab.com/team/app');
  assert.equal(repoUrl({ slug: 'acme/app' }), 'https://github.com/acme/app');
  assert.equal(repoUrl({ slug: 'a/b/c' }), null, 'GitHub has no nested repos');
  assert.equal(repoUrl({ slug: 'team/app', provider: 'gitlab', host: 'evil.example/x' }), null);
  assert.deepEqual([forgeName({}), forgeName({ provider: 'gitlab' })], ['GitHub', 'GitLab']);
  assert.equal(repoName('platform/backend/api'), 'api');
  assert.match(authHint('gitlab'), /GITLAB_TOKEN/);
});
