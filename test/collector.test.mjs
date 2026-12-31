import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStatus } from '../collector/docs.mjs';
import { normalizeHost, splitAddress, configureHosts, queueFromTracegateState } from '../collector/bus.mjs';
configureHosts({ aliases: { laptop: 'dev-laptop' } });
import { slugFromRemote } from '../collector/git.mjs';
import { summarizeTool, toolVerb } from '../collector/sessions.mjs';
import { buildSnapshot, prList } from '../collector/index.mjs';

test('PR lists arrive in any shape', () => {
  assert.deepEqual(prList('#6709 #6756'), ['6709', '6756']);
  assert.deepEqual(prList([1219, '#1134']), ['1219', '1134']);
  assert.deepEqual(prList(6709), ['6709']);
  assert.deepEqual(prList(null), []);
});

test('status lines: the leading words decide, prose later cannot make an implemented record blocked', () => {
  assert.equal(normalizeStatus('implemented (Phases 1–5 shipped) — the blocked import was fixed'), 'implemented');
  assert.equal(normalizeStatus('Accepted (P1 implemented 2026-10-26)'), 'accepted');
  assert.equal(normalizeStatus('Proposed (2026-11-15). Planning only'), 'proposed');
  assert.equal(normalizeStatus('Draft (Parked)'), 'blocked');
  assert.equal(normalizeStatus('Proposed, blocked on ADR 0901'), 'blocked');
  assert.equal(normalizeStatus('Active'), 'active');
  assert.equal(normalizeStatus('Superseded by RFC 0201'), 'superseded');
  assert.equal(normalizeStatus(''), 'unknown');
});

test('hosts and addresses normalise', () => {
  assert.equal(normalizeHost('build-box.local'), 'build-box');
  assert.equal(normalizeHost('Laptop'), 'dev-laptop');
  assert.deepEqual(splitAddress('api-14@build-box'), { agent: 'api-14', host: 'build-box' });
  assert.equal(slugFromRemote('https://github.com/acme/api.git'), 'acme/api');
  assert.equal(slugFromRemote('git@github.com:acme/repo.git'), 'acme/repo');
});

test('tool summaries are short and verbs are factory verbs', () => {
  assert.equal(summarizeTool('Edit', { file_path: '/a/b/router.ts' }), 'router.ts');
  assert.equal(summarizeTool('SendMessage', { to: 'api-76', summary: 'GO now' }), '→ api-76: GO now');
  assert.equal(toolVerb('Write'), 'build');
  assert.equal(toolVerb('Grep'), 'inspect');
  assert.equal(toolVerb('Agent'), 'delegate');
});

function snapWith({ prs = [], sessions = [], events = [] } = {}) {
  const now = Date.now();
  const repo = { id: 'acme/app', name: 'app', slug: 'acme/app', path: '/dev/app', worktrees: [{ path: '/dev/app', branch: 'main', main: true }], commits: [], branchCount: 1, staleBranches: 0 };
  return buildSnapshot({
    host: 'Studio',
    config: { lostAfterHours: 72 },
    status: { sessions: { ok: true, label: 'Claude sessions' } },
    data: {
      sessions, messages: [], repos: new Map([[repo.path, repo]]), docs: new Map(),
      github: [{ slug: 'acme/app', open: prs.map((p) => ({ id: `acme/app#${p.number}`, repo: 'acme/app', draft: false, ci: 'none', mergeable: 'MERGEABLE', createdAt: now - 9e8, updatedAt: now - p.idleH * 3600e3, ...p })), merged: [] }],
      bus: { events, queue: null }, queue: { log: [], slots: [] },
    },
  });
}

test('an old PR nobody holds is lost; a bot PR is unattended, not lost', () => {
  const s = snapWith({ prs: [
    { number: 1, branch: 'feat/x', author: 'dev', idleH: 100 },
    { number: 2, branch: 'deps/y', author: 'app/dependabot', idleH: 100 },
    { number: 3, branch: 'feat/z', author: 'dev', idleH: 5 },
  ] });
  const h = Object.fromEntries(s.prs.map((p) => [p.number, p.health]));
  assert.deepEqual(h, { 1: 'lost', 2: 'unattended', 3: 'ok' });
});

test('a PR mentioned on the bus today is not lost', () => {
  const s = snapWith({
    prs: [{ number: 77, branch: 'feat/x', author: 'dev', idleH: 200 }, { number: 88, branch: 'feat/y', author: 'dev', idleH: 200 }],
    events: [
      { id: 'e', at: Date.now() - 3600e3, text: 'gate GREEN on #77', from: 'devin', fromHost: 'Pro', kind: 'note' },
      { id: 'f', at: Date.now() - 3600e3, text: '', prs: [88], from: 'devin', fromHost: 'Pro', kind: 'gate' },
    ],
  });
  assert.deepEqual(s.prs.map((p) => p.health), ['ok', 'ok']);
});

test('many lost PRs in one repo light one andon lamp, with the list behind it', () => {
  const prs = Array.from({ length: 5 }, (_, i) => ({ number: 10 + i, branch: `b${i}`, author: 'dev', idleH: 200 }));
  const s = snapWith({ prs });
  const lost = s.alarms.filter((a) => a.kind === 'lost-pr');
  assert.equal(lost.length, 1);
  assert.equal(lost[0].count, 5);
  assert.equal(lost[0].items.length, 5);
});

test('bus authors that are machines, heartbeats or bare UUIDs are not drawn as agents', () => {
  const at = Date.now();
  const s = snapWith({ events: [
    { id: '1', at, from: 'build-box', fromHost: 'build-box', text: '', kind: 'note' },
    { id: '2', at, from: 'heartbeat', fromHost: 'build-box', text: '', kind: 'note' },
    { id: '3', at, from: '61eaa589-35f0-4e0d-b244-bba8eadb99cb', fromHost: 'ci-runner', text: '', kind: 'gate' },
    { id: '4', at, from: 'devin', fromHost: 'build-box', text: '', kind: 'note' },
  ] });
  assert.deepEqual(s.agents.filter((a) => a.remote).map((a) => a.name).sort(), ['devin', 'session-61eaa5']);
});

test('bus authors that are our own session ids get their session names', () => {
  const id = '8c52250f-5da7-43da-8d26-80b68b7770c8';
  const s = buildSnapshot({
    host: 'Studio', config: {}, status: {},
    data: {
      sessions: [{ id, name: 'release-76', subagents: [], prLinks: [] }], messages: [], repos: new Map(), docs: new Map(), github: [],
      bus: { events: [{ id: 'x', at: Date.now(), from: id, fromHost: 'Studio', to: 'devin', text: 'hi', kind: 'note' }], queue: null }, queue: { log: [], slots: [] },
    },
  });
  const e = s.events.find((x) => x.channel === 'bus');
  assert.equal(e.from, 'release-76');
  assert.ok(Array.isArray(s.allEvents) && !Object.keys(s).includes('allEvents'), 'full stream kept off the wire');
});

test('history keeps events once, frames only on change, and survives a reload', async () => {
  const { createHistory } = await import('../collector/history.mjs');
  const { mkdtemp } = await import('node:fs/promises');
  const os = await import('node:os');
  const dir = await mkdtemp(`${os.tmpdir()}/hf-hist-`);
  const h = createHistory({ dir, frameEveryMs: 0 });
  await h.load();
  const snap = { agents: [{ id: 'a', name: 'a', state: 'working', machine: 'm' }] };
  const ev = [{ id: 'e1', at: Date.now() - 1000, channel: 'commit' }];
  await h.record(snap, ev);
  await h.record(snap, ev);
  let q = h.query(24);
  assert.equal(q.events.length, 1);
  assert.equal(q.frames.length, 1);
  await h.record({ agents: [{ id: 'a', name: 'a', state: 'idle', machine: 'm' }] }, ev);
  assert.equal(h.query(24).frames.length, 2);
  const again = createHistory({ dir });
  await again.load();
  q = again.query(24);
  assert.equal(q.events.length, 1);
  assert.equal(q.frames.length, 2);
});

test('bus notes: checked before sending, and only the page itself can send', async () => {
  const { checkNote, createGuard, sendNote } = await import('../collector/send.mjs');
  assert.equal(checkNote({ to: 'a', re: 'x#1', text: 'hi' }, { knownRecipients: ['a'] }).ok, true);
  assert.equal(checkNote({ to: 'ghost', re: 'x#1', text: 'hi' }, { knownRecipients: ['a'] }).ok, false);
  assert.equal(checkNote({ to: 'a@Studio', re: 'x#1', text: 'hi' }, { knownRecipients: ['a'] }).ok, true);
  assert.equal(checkNote({ to: '*', re: 'x#1', text: 'hi' }, { knownRecipients: ['a'] }).ok, true);
  assert.equal(checkNote({ to: 'a; rm -rf', re: 'x', text: 'hi' }).ok, false);
  assert.equal(checkNote({ to: 'a', re: 'x', text: 'y'.repeat(1901) }).ok, false);
  assert.equal(checkNote({ to: 'a', re: '', text: 'hi' }).ok, false);
  const g = createGuard(4777);
  const ok = { host: 'localhost:4777', origin: 'http://localhost:4777', 'content-type': 'application/json', 'x-tracegate-ui-token': g.token };
  assert.equal(g.allows({ headers: ok }), null);
  assert.ok(g.allows({ headers: { ...ok, origin: 'https://evil.example' } }));
  assert.ok(g.allows({ headers: { ...ok, host: 'evil.example:4777' } }), 'DNS rebinding');
  assert.ok(g.allows({ headers: { ...ok, 'content-type': 'text/plain' } }), 'simple-request CSRF');
  assert.ok(g.allows({ headers: { ...ok, 'x-tracegate-ui-token': 'nope' } }));
  const { origin, ...noOrigin } = ok;
  assert.ok(g.allows({ headers: noOrigin }));
  const dry = await sendNote({ root: '/x', config: { tracegate: 'tracegate' }, note: { to: 'a', re: 'r#1', text: 'secret-ish' }, dryRun: true });
  assert.ok(dry.dryRun && !dry.command.includes('secret-ish'));
});

test('fix-it briefs exist for every alarm kind and fit on the bus', async () => {
  const { taskFor, recipients, MAX_BUS, BRIEF_MAX } = await import('../public/js/fixit.js');
  const now = Date.now();
  const prs = Array.from({ length: 60 }, (_, i) => ({ id: `o/r#${i}`, repo: 'o/r', number: i, title: `a fairly long PR title number ${i} about things`, branch: `feat/thing-${i}`, health: i % 3 ? 'lost' : 'conflict', idleH: 100 + i, mergeable: i % 3 ? 'MERGEABLE' : 'CONFLICTING', ci: 'none' }));
  const snap = {
    prs, repos: [{ id: 'o/r', slug: 'o/r', name: 'r', path: '/dev/r', worktrees: [] }],
    agents: [{ id: 's:1', name: 'busy', state: 'working', repo: 'o/r' }, { id: 's:2', name: 'calm', state: 'idle', repo: 'o/r' }, { id: 's:3', name: 'far', state: 'idle', remote: true, machine: 'Pro' }, { id: 's:4', name: 'stuck', state: 'stalled', lastActivity: now - 40 * 60e3, title: 'refactor' }],
    docs: [{ id: 'adr:1', kind: 'adr', number: '0269', title: 'Thing', status: 'blocked', stuck: true, idleDays: 30, statusLine: 'Proposed, blocked on X', file: 'docs/adr/0269.md', repos: ['o/r'] }],
    queue: { coordinator: 'calm', active: [{ id: 'gate-1', kind: 'gate', host: 'Pro', prs: [1], stale: true, leaseUntil: now - 3600e3 }], slots: [{ id: 'r:9', num: '9', kind: 'train', owner: 'busy (Air)', prs: '#1', status: 'RED e2e', state: 'red' }] },
    feeds: { bus: { label: 'Release bus', reason: 'auth' } }, alarms: [],
  };
  const targets = [[{ type: 'pr', id: 'o/r#1' }], [{ type: 'lost', id: 'o/r' }], [{ type: 'lost', id: '*' }], [{ type: 'repo-prs', id: 'o/r' }, { kind: 'conflict' }], [{ type: 'doc', id: 'adr:1' }], [{ type: 'docs', id: 'adr' }], [{ type: 'agent', id: 's:4' }], [{ type: 'queue', id: '*' }, { kind: 'stale-lease' }], [{ type: 'queue', id: 'r:9' }, { kind: 'red-slot' }], [{ type: 'feed', id: 'bus' }]];
  for (const [t, alarm] of targets) {
    const task = taskFor(t, snap, alarm);
    assert.ok(task && task.re && task.text, `a brief for ${t.type}`);
    assert.ok(task.text.length <= BRIEF_MAX, `${t.type} fits on the bus with room for a relay request (${task.text.length})`);
  }
  assert.ok(taskFor({ type: 'lost', id: 'o/r' }, snap).full.length > MAX_BUS, 'the copied version keeps the whole list');
  assert.match(taskFor({ type: 'lost', id: 'o/r' }, snap).text, /more \(Tracegate shows them all\)/);
  assert.match(taskFor({ type: 'queue', id: '*' }, snap, { kind: 'stale-lease' }).text, /release --id <id>/);
  assert.equal(recipients(snap, taskFor({ type: 'pr', id: 'o/r#1' }, snap))[0].name, 'calm', 'idle session on the same repo first');
  assert.equal(recipients(snap, taskFor({ type: 'agent', id: 's:4' }, snap))[0].name, 'stuck', 'a status check goes to the agent itself');
  // The picker says where each agent runs, grouped by machine.
  const { recipientOptions } = await import('../public/js/fixit.js');
  const two = recipients({ ...snap, machines: [{ id: 'air', name: 'MacBook Air', local: true }, { id: 'pro', name: 'MacBook Pro 48' }],
    agents: [{ name: 'here', state: 'idle', machine: 'air' }, { name: 'there', state: 'idle', machine: 'pro', remote: true }] }, {});
  assert.deepEqual(two.map((a) => [a.name, a.machine, a.local]), [['here', 'MacBook Air', true], ['there', 'MacBook Pro 48', false]]);
  const html = recipientOptions(two, { esc: (x) => x, host: (h) => h, agent: (n) => n });
  assert.match(html, /<optgroup label="MacBook Air · this machine"><option value="here">here · idle · on MacBook Air<\/option><\/optgroup>/);
  assert.match(html, /<optgroup label="MacBook Pro 48">.*there · idle · on MacBook Pro 48/);
});

test('round three: statuses, PR refs by repo, bus runs, local gates, families', async () => {
  const { normalizeStatus } = await import('../collector/docs.mjs');
  assert.equal(normalizeStatus('in-progress — Phase 1 implemented'), 'in-progress');
  assert.equal(normalizeStatus('Implemented (all phases)'), 'implemented');
  const { prResolver, deriveRuns, familyOf } = await import('../collector/index.mjs');
  const r = prResolver([{ slug: 'o/app', open: [{ number: 1250 }, { number: 6656 }] }, { slug: 'd/shop', open: [{ number: 1250 }, { number: 1194 }] }, { slug: 'm/web-app', open: [{ number: 77 }] }], { web: 'web-app' });
  assert.deepEqual(r('Shop #1250 stays'), ['d/shop#1250']);
  assert.deepEqual(r('gate', ['1250']), [], 'an ambiguous bare number credits nobody');
  assert.deepEqual(r('#1194 green'), ['d/shop#1194']);
  assert.deepEqual(r('web#77'), ['m/web-app#77']);
  const t0 = Date.now() - 3600e3;
  const runs = deriveRuns([
    { id: 'a', kind: 'gate', phase: 'start', host: 'P', at: t0, prs: '11,22' },
    { id: 'b', kind: 'gate', phase: 'result', host: 'P', at: t0 + 60e3, exit: '1', red: '22', merged: '11', result: 'RED #22' },
    { id: 'c', kind: 'certify', phase: 'end', host: 'P', at: t0 + 120e3, exit: '1', result: 'FAILED rc=1' },
    { id: 'd', kind: 'deploy', phase: 'start', host: 'Q', at: t0 + 180e3 },
  ]);
  assert.deepEqual(runs.map((x) => x.state), ['red', 'red', 'running']);
  assert.deepEqual(runs[0].red, [22]);
  const { ciOf } = await import('../collector/github.mjs');
  assert.equal(ciOf([{ context: 'local/review', state: 'PENDING' }]).ci, 'none', 'a local gate is not CI');
  const fam = familyOf({ upstream: 'o/app', members: ['d/a', 'd/b'] }, new Map([['o/app', { version: '0.24.0' }], ['d/a', { version: '0.23.0' }], ['d/b', { version: '0.24.0' }]]));
  assert.deepEqual(fam.members.map((m) => m.behind), [true, false]);
  const { shapeRuns } = await import('../collector/fleet.mjs');
  const w = shapeRuns([
    { name: 'Soak', status: 'completed', conclusion: 'failure', created_at: '2026-12-10T00:00Z', updated_at: '2026-12-10T01:00Z' },
    { name: 'Soak', status: 'completed', conclusion: 'failure', created_at: '2026-12-09T00:00Z', updated_at: '2026-12-09T01:00Z' },
    { name: 'Soak', status: 'completed', conclusion: 'success', created_at: '2026-12-08T00:00Z', updated_at: '2026-12-08T01:00Z' },
    { name: 'CI', status: 'queued', created_at: '2026-12-07T00:00Z' },
  ]);
  assert.equal(w.find((x) => x.name === 'Soak').failStreak, 2);
  assert.ok(w.find((x) => x.name === 'CI').queuedSince);
});

test('PR diffs parse into files, hunks and numbered lines', async () => {
  const { parseDiff } = await import('../collector/prdiff.mjs');
  const files = parseDiff([
    'diff --git a/src/a.js b/src/a.js', 'index 1..2 100644', '--- a/src/a.js', '+++ b/src/a.js',
    '@@ -10,3 +10,4 @@ function f() {', ' keep', '-old', '+new', '+added', ' tail',
    'diff --git a/img.png b/img.png', 'new file mode 100644', 'Binary files /dev/null and b/img.png differ',
    'diff --git a/old.md b/new.md', 'similarity index 100%', 'rename from old.md', 'rename to new.md',
  ].join('\n'));
  assert.deepEqual(files.map((f) => [f.path, f.status, f.add, f.del, f.binary]), [['src/a.js', 'modified', 2, 1, false], ['img.png', 'added', 0, 0, true], ['new.md', 'renamed', 0, 0, false]]);
  assert.equal(files[0].hunks[0].ctx, 'function f() {');
  assert.deepEqual(files[0].hunks[0].lines, [[' ', 10, 10, 'keep'], ['-', 11, null, 'old'], ['+', null, 11, 'new'], ['+', null, 12, 'added'], [' ', 12, 13, 'tail']]);
  const { prDiff } = await import('../collector/prdiff.mjs');
  assert.equal((await prDiff({ repo: 'x/y', number: 1, knownRepos: new Set() })).status, 404, 'only repos on the floor');
  assert.equal((await prDiff({ repo: 'x/y', number: '1; rm', knownRepos: new Set(['x/y']) })).status, 400);
});

test('reds group by PR, drop once fixed, and can be acknowledged until they go red again', async () => {
  const { groupReds, isAcked, filterAckedAlarms, redBriefs } = await import('../public/js/reds.js');
  const H = 3600e3;
  const now = 100 * H;
  const run = (id, at, state, prs, extra = {}) => ({ id, kind: 'gate', host: 'build-box', startedAt: at, endedAt: at + 0.5 * H, state, prs, refs: prs.map((n) => `o/casa#${n}`), red: state === 'red' ? prs : [], redRefs: state === 'red' ? prs.map((n) => `o/casa#${n}`) : [], result: state === 'red' ? `RED #${prs[0]}` : 'ok', ...extra });
  const runs = [run('a', 90 * H, 'red', [1213]), run('b', 92 * H, 'red', [1213]), run('c', 94 * H, 'red', [1213]), run('d', 95 * H, 'red', [1254]), run('e', 96 * H, 'red', [1300]), run('f', 97 * H, 'done', [1300])];
  const g = groupReds(runs, now);
  assert.deepEqual(g.map((x) => [x.ref, x.count]), [['o/casa#1213', 3], ['o/casa#1254', 1]], '#1300 passed later, so it is gone; worst first');
  assert.equal(g[0].repo, 'o/casa');
  assert.equal(g[0].number, 1213);

  const acks = { 'o/casa#1213': 95 * H };
  assert.equal(isAcked(g[0], acks, now), true);
  assert.equal(isAcked(groupReds([...runs, run('g', 98 * H, 'red', [1213])], now)[0], acks, now), false, 'a new red brings it back');

  const snap = { queue: { runs }, alarms: [{ kind: 'red-gate', target: { type: 'slot', id: 'c' } }, { kind: 'red-gate', target: { type: 'slot', id: 'd' } }, { kind: 'lost-pr', target: { type: 'pr', id: 'x' } }] };
  assert.deepEqual(filterAckedAlarms(snap, acks, now).alarms.map((a) => a.target.id), ['d', 'x']);

  const b = redBriefs(g[0], { owner: 'shop-fa', rm: 'codex-rm', where: 'MacBook Pro 48' });
  assert.equal(b.fix.suggest, 'shop-fa');
  assert.equal(b.regate.suggest, 'codex-rm');
  for (const x of Object.values(b)) {
    assert.match(x.text, /Tell me your plan before you merge/, 'every brief asks for a plan');
    assert.ok(x.text.length < 1100, 'and fits on the bus after a relay header');
  }
});

test('jam heat: red gates, red PRs and queued jobs make a repo hot, with reasons', async () => {
  const { scoreJams } = await import('../public/js/jam-score.js');
  const H = 3600e3;
  const now = 100 * H;
  const snap = {
    repos: [{ id: 'casa', slug: 'o/casa', name: 'shop' }, { id: 'deck', slug: 'o/deck', name: 'docs' }, { id: 'calm', slug: 'o/calm', name: 'calm' }],
    prs: [{ repo: 'o/casa', health: 'red', updatedAt: now }, { repo: 'o/deck', health: 'ok', idleH: 72 }, { repo: 'o/calm', health: 'ok', idleH: 2 }, { repo: 'o/deck', health: 'red', draft: true }],
    queue: { runs: [1, 2, 3].map((i) => ({ id: `r${i}`, kind: 'gate', host: 'Pro', state: 'red', startedAt: (90 + i) * H, prs: [1213], refs: ['o/casa#1213'], red: [1213], redRefs: ['o/casa#1213'], result: 'RED' })) },
    agents: [{ name: 'deck-4a', repo: 'deck', state: 'idle' }],
    heavy: { waiting: [{ label: 'deck-4a:tests', since: now - 3 * H, alive: true }, { label: 'gone:x', since: now - H, alive: false }] },
  };
  const j = scoreJams(snap, now);
  assert.deepEqual(j.map((x) => x.id), ['casa', 'deck'], 'the calm repo and the draft add nothing');
  assert.equal(j[0].heat > j[1].heat, true);
  assert.match(j[0].reasons.join(' | '), /#1213 red 3× at the gate/);
  assert.match(j[1].reasons.join(' | '), /^1 job queued for the heavy slot/m);
  assert.match(j[1].reasons.join(' | '), /1 PR idle over a day/);
});

test('jam trend: worse, better, flat and new from the 10-minute samples', async () => {
  const { jamTrend } = await import('../public/js/jam-score.js');
  const H = 3600e3, now = 100 * H;
  const samples = [{ t: now - 20 * H, j: [['a', 10], ['b', 30], ['c', 5]] }, { t: now - 10 * H, j: [['a', 15], ['b', 20]] }, { t: now, j: [['a', 22], ['b', 12], ['c', 5.2]] }];
  assert.equal(jamTrend(samples, 'a', now).dir, 'worse');
  assert.equal(jamTrend(samples, 'a', now).delta, 12);
  assert.equal(jamTrend(samples, 'b', now).dir, 'better');
  assert.equal(jamTrend(samples, 'c', now).dir, 'flat');
  assert.deepEqual(jamTrend(samples, 'b', now).series.map((x) => x[1]), [30, 20, 12]);
  assert.equal(jamTrend(samples.slice(-1), 'a', now).dir, 'new');
  assert.equal(jamTrend(samples, 'gone', now).series.at(-1)[1], 0, 'missing from a sample counts as clear');
});

test('a batch the release manager stopped (rc=143) is stopped, not red, and blames no PR', async () => {
  const { deriveRuns } = await import('../collector/index.mjs');
  const { groupReds } = await import('../public/js/reds.js');
  const t0 = Date.now() - 3600e3;
  const ev = (id, host, at, extra) => ({ id, kind: 'gate', host, at: t0 + at * 60e3, ...extra });
  const runs = deriveRuns([
    ev('a1', 'A', 0, { phase: 'start', prs: '6585,6779,6755' }), ev('a2', 'A', 5, { phase: 'result', exit: '143', result: 'STOPPED rc=143' }),
    ev('b1', 'A', 10, { phase: 'start', prs: '6585,6779,6755' }), ev('b2', 'A', 15, { phase: 'result', result: 'STOPPED rc=143' }),
    ev('c1', 'A', 20, { phase: 'start', prs: '6585' }), ev('c2', 'A', 25, { phase: 'result', exit: '130' }),
    ev('d1', 'B', 0, { phase: 'start', prs: '1213' }), ev('d2', 'B', 5, { phase: 'result', exit: '137', result: 'KILLED rc=137' }),
    ev('e1', 'C', 0, { phase: 'start', prs: '192' }), ev('e2', 'C', 5, { phase: 'result', exit: '143', red: '192', result: 'RED #192' }),
  ]);
  assert.deepEqual(Object.fromEntries(runs.map((r) => [r.id, r.state])), { 'run:a1': 'stopped', 'run:b1': 'stopped', 'run:c1': 'stopped', 'run:d1': 'red', 'run:e1': 'red' }, 'SIGKILL and a named red PR still count');
  const reds = groupReds(runs).map((g) => g.ref).sort();
  assert.deepEqual(reds, ['#1213', '#192'], 'none of the stopped batch PRs is listed as red');
});

// ---- tracegate fleet ----
import { shapeFleet, tracegateCommand, SCHEMA as TG_SCHEMA } from '../collector/tracegate.mjs';

test('tracegate: shapes a fleet snapshot and keeps only what the floor shows', () => {
  const f = shapeFleet({
    schema: TG_SCHEMA, generatedAt: '2026-12-19T12:00:00Z', tool: { version: '0.14.0' },
    broker: { version: '0.14.0', capacity: 8, used: 3, limit: 8, running: [{ id: 'a' }], queued: [] },
    projects: [{ name: 'todo', path: '/secret/path', ok: true, git: { branch: 'main', head: 'abc', remote: 'o/todo' }, versions: { installed: '0.10.6', reference: '0.14.0', behind: true }, lanes: [{ name: 'unit', mode: 'shadow', misses: { untriaged: 2 } }], red: [1, 2, 3, 4, 5, 6], train: { queued: [1, 2], recent: [] } }],
    alarms: [{ severity: 'warn', kind: 'behind', project: 'todo', text: 'behind', installed: '0.10.6' }],
  });
  assert.equal(f.projects[0].path, undefined);
  assert.equal(f.projects[0].git.remote, 'o/todo');
  assert.equal(f.projects[0].red.length, 5);
  assert.equal(f.projects[0].train.queued, 2);
  assert.equal(f.broker.running, 1);
  assert.deepEqual(f.alarms[0], { severity: 'warn', kind: 'behind', project: 'todo', text: 'behind' });
});

test('tracegate: refuses anything that is not a fleet snapshot', () => {
  assert.throws(() => shapeFleet({ schema: 'other/v1' }), /tracegate\.fleet\/v1/);
});

test('tracegate: a script path runs under node, a name runs as is', () => {
  assert.deepEqual(tracegateCommand({}, { TRACEGATE_UI_TRACEGATE: '/x/cli.mjs' }), [process.execPath, ['/x/cli.mjs']]);
  assert.deepEqual(tracegateCommand({ tracegate: 'tg' }, {}), ['tg', []]);
  assert.deepEqual(tracegateCommand({}, {}), ['tracegate', []]);
});

test('bus: tracegate-ci leases read as queue.json active entries', () => {
  const q = queueFromTracegateState({ leases: [{ id: 'build-box-1', host: 'build-box', session: 's', kind: 'train', lane: 'unit', prs: ['12'], tree: 'abc', startedAt: '2026-12-19T10:00:00Z', leaseUntil: '2026-12-19T13:00:00Z' }] });
  assert.equal(q.active.length, 1);
  assert.deepEqual([q.active[0].kind, q.active[0].state, q.active[0].prs[0], q.active[0].commit], ['train', 'running', '12', 'abc']);
  assert.equal(queueFromTracegateState({ active: [] }), null, 'a queue.json is not a tracegate state');
});

test('a red PR is one card until a gate merges it or GitHub shows it merged or closed', async () => {
  const { groupReds, stillRed, firstMove } = await import('../public/js/reds.js');
  const H = 3600e3, now = 100 * H;
  const run = (id, at, prs, state = 'red', refs = prs.map((n) => `o/deck#${n}`)) => ({ id, kind: 'gate', host: 'build-box', startedAt: at, endedAt: at + 0.5 * H, state, prs, refs, red: state === 'red' ? prs : [], redRefs: state === 'red' ? refs : [], result: `RED #${prs[0]}` });
  const g = groupReds([run('a', 90 * H, [154]), run('b', 95 * H, [154]), run('c', 96 * H, [200])], now);
  assert.deepEqual(g.map((x) => [x.ref, x.count]), [['o/deck#154', 2], ['o/deck#200', 1]], 'two red runs of #154 are one red, said twice');
  assert.equal(firstMove(g[0]), 'flake'); assert.equal(firstMove(g[1]), 'regate');
  const open = [{ id: 'o/deck#200', number: 200 }];
  assert.deepEqual(stillRed(g, { open, githubOk: true }).map((x) => x.ref), ['o/deck#200'], '#154 merged or closed on GitHub: gone');
  assert.equal(stillRed(g, { open, githubOk: false }).length, 2, 'GitHub offline: nothing is dropped on a guess');
  const bare = groupReds([run('d', 97 * H, [1505], 'red', [])], now);
  assert.equal(stillRed(bare, { open: [{ id: 'x/y#1505', number: 1505 }], githubOk: true }).length, 1, 'a bare #n stays while some repo has it open');
  assert.equal(stillRed(bare, { open, githubOk: true }).length, 0);
});

test('clearing a red: briefs go to the PR\'s owner, the suggestion first, never the coordinator', async () => {
  const { redTask, taskFor } = await import('../public/js/fixit.js');
  const H = 3600e3, t = Date.now() - H;
  const runs = [1, 2].map((k) => ({ id: `r${k}`, kind: 'gate', host: 'build-box', startedAt: t + k, endedAt: t + k + 1, state: 'red', prs: [154], refs: ['o/deck#154'], red: [154], redRefs: ['o/deck#154'], result: 'RED #154' }));
  const snap = { queue: { runs, coordinator: 'shop-f8@build-box' }, prs: [{ id: 'o/deck#154', repo: 'o/deck', number: 154, owner: 'ag1' }], agents: [{ id: 'ag1', name: 'docs-4a' }, { id: 'ag2', name: 'shop-f8' }], releaseManagers: [{ machine: 'build-box', name: 'release-manager@build-box', session: 'codex-rm' }] };
  const task = redTask('o/deck#154', snap);
  assert.deepEqual(task.options.map((o) => o.key), ['flake', 'regate', 'fix', 'pull'], 'red twice: "is it flaky?" first');
  assert.equal(task.options.find((o) => o.key === 'fix').task.suggest, 'docs-4a', 'the fix goes to the PR\'s owner');
  assert.notEqual(task.suggest, 'shop-f8');
  for (const o of task.options) assert.match(o.task.text, /Tell me your plan before you merge/);
  assert.deepEqual(taskFor({ type: 'red', id: 'o/deck#154' }, snap).options.length, 4);
  assert.equal(redTask('o/deck#999', snap), null);
});

test('bus: reads tracegate-ci\'s own bus through its CLI, from the project that names it', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { collectBus, busRoots } = await import('../collector/bus.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-bus-'));
  const proj = path.join(dir, 'proj');
  fs.mkdirSync(proj);
  fs.writeFileSync(path.join(proj, 'tracegate.config.json'), JSON.stringify({ bus: path.join(dir, 'bus') }));
  // A stand-in tracegate: prints what `tracegate bus status --json` prints.
  const fake = path.join(dir, 'tracegate.mjs');
  fs.writeFileSync(fake, `console.log(JSON.stringify({ ok: true, url: 'x', host: 'h1', leases: [{ id: 'L1', host: 'h2', kind: 'gate', prs: ['12'], startedAt: '2026-12-20T10:00:00Z', leaseUntil: '2999-01-01T00:00:00Z' }], events: [{ at: '2026-12-20T10:00:01Z', host: 'h2', kind: 'start', work: 'gate', prs: ['12'] }, { at: '2026-12-20T10:00:02Z', host: 'h2', session: 'api-3', kind: 'note', to: '*', text: 'hello' }] }))`);
  assert.deepEqual((await busRoots([dir, proj])).map((b) => b.root), [proj]);
  const r = await collectBus({ repoRoots: [proj], config: { tracegate: fake } });
  assert.equal(r.ok, true);
  assert.equal(r.queue.active[0].kind, 'gate');
  assert.equal(r.queue.active[0].stale, false);
  assert.deepEqual(r.events.map((e) => [e.kind, e.phase]), [['gate', 'start'], ['note', null]]);
  assert.equal(r.events[1].from, 'api-3');
  assert.equal(r.events[1].to, null, 'a note to everyone has no single recipient');
  const none = await collectBus({ repoRoots: [dir], config: { tracegate: fake } });
  assert.equal(none.ok, false);
  assert.match(none.reason, /no bus configured/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('plugins: a module adds a feed and decorates the snapshot; a broken one is reported, not fatal', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadPlugins } = await import('../collector/plugins.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-plug-'));
  fs.writeFileSync(path.join(dir, 'good.mjs'), "export default function setup(api) { api.addFeed('builds', { every: 1000, label: 'Builds' }, async () => ({ ok: true })); api.decorate((snap) => { snap.extra = 1; }); }");
  fs.writeFileSync(path.join(dir, 'bad.mjs'), 'export const nothing = 1;');
  const ps = await loadPlugins(['good.mjs', 'bad.mjs', 'missing.mjs'], dir);
  assert.equal(typeof ps[0].setup, 'function');
  assert.match(ps[1].error, /no default export/);
  assert.ok(ps[2].error);
  const feeds = {}; const decs = [];
  ps[0].setup({ addFeed: (n, o, fn) => { feeds[n] = { o, fn }; }, decorate: (fn) => decs.push(fn) });
  assert.equal(feeds.builds.o.label, 'Builds');
  const snap = {}; decs[0](snap); assert.equal(snap.extra, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('attestations: tracegate verify output shapes into what the repo card shows', async () => {
  const { shapeVerify } = await import('../collector/attest.mjs');
  const ok = shapeVerify({ ok: true, commit: 'abcdef1234567890', signature: 'ssh', why: [], statement: { lanes: [{ lane: 'unit', mode: 'enforce', ran: 12, files: 300, reused: 288, audited: 3 }] } }, { remoteNotes: true });
  assert.deepEqual([ok.verified, ok.commit, ok.signature, ok.lanes[0].ran], [true, 'abcdef123456', 'ssh', 12]);
  const none = shapeVerify({ ok: false, commit: 'abc', signature: 'none', why: ['no attestation on this commit'], statement: null });
  assert.deepEqual([none.verified, none.why[0], none.lanes.length], [false, 'no attestation on this commit', 0]);
  assert.equal(shapeVerify(null), null);
});

test('tracegate broker shows as the heavy slot; trains as release-gate slots', async () => {
  const { heavyFromBroker, slotsFromTrains } = await import('../collector/tracegate.mjs');
  const now = Date.parse('2026-12-23T12:00:00Z');
  assert.equal(heavyFromBroker(null), null);
  const h = heavyFromBroker({ capacity: 8, used: 5, limit: { pressure: 'warn' }, running: [
    { id: 'b', class: 'gate', label: 'api gate', tokens: 4, grantedAt: '2026-12-23T11:50:00Z' },
    { id: 'a', class: 'build', label: 'web build', tokens: 1, grantedAt: '2026-12-23T11:30:00Z' },
    { id: 'o', class: 'gate', observe: true, grantedAt: '2026-12-23T11:00:00Z' },
  ], queued: [{ id: 'q', class: 'e2e', label: 'e2e', enqueuedAt: '2026-12-23T11:55:00Z', priority: 1 }] }, now);
  assert.deepEqual([h.source, h.slot.owner, h.others.length, h.waiting[0].label, h.waiting[0].priority, h.pressure], ['tracegate', 'web build', 1, 'e2e', true, 'warn']);
  assert.equal(heavyFromBroker({ capacity: 8, used: 0, running: [], queued: [] }).slot, null);
  // The collector passes the SHAPED fleet's broker, whose `running` is a count: the grants ride in `jobs`.
  const { shapeFleet } = await import('../collector/tracegate.mjs');
  const shaped = shapeFleet({ schema: 'tracegate.fleet/v1', broker: { capacity: 8, used: 2, running: [{ id: 'g1', label: 'gate', class: 'gate', grantedAt: '2026-12-29T10:00:00Z' }], queued: [] } }).broker;
  assert.equal(shaped.running, 1);
  assert.equal(heavyFromBroker(shaped).slot.owner, 'gate');
  const s = slotsFromTrains([{ name: 'api', train: { queued: [{ pr: '12', sha: 'abc', target: 'main', at: '2026-12-23T11:59:00Z' }], recent: [
    { at: '2026-12-23T11:00:00Z', event: 'merged', pr: '10', sha: 'deadbeef' }, { at: '2026-12-23T11:10:00Z', event: 'rejected', pr: '11', note: 'unit red' },
  ] } }, { name: 'x' }], now);
  assert.deepEqual(s.map((x) => [x.prs, x.state]), [['#10', 'green'], ['#11', 'red'], ['#12', 'waiting']]);
  assert.equal(s[1].status, 'rejected: unit red');
});

test('plugins can replace how notes are sent', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { createCollector } = await import('../collector/index.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-send-'));
  fs.writeFileSync(path.join(dir, 'sender.mjs'), "export default (api) => api.setSender(async ({ note, dryRun }) => ({ ok: true, dryRun, message: `to ${note.to}` }), { label: 'test bus' });");
  const c = createCollector({ devRoot: dir, plugins: ['sender.mjs'], configDir: dir, extraRepos: [], rfcRepos: [] });
  assert.equal(c.sender, null);
  await c.setupPlugins();
  assert.equal(c.sender.label, 'test bus');
  const r = await c.sender.fn({ note: { to: 'a', re: 'x', text: 'hi' }, dryRun: true });
  assert.deepEqual([r.ok, r.dryRun, r.message], [true, true, 'to a']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('hosts: a network domain is not part of a machine name; IPs and aliases are kept', async () => {
  const { normalizeHost, configureHosts, localHostName } = await import('../collector/bus.mjs');
  configureHosts({ aliases: { 'box.attlocal.net': 'build-box', laptop: 'dev-laptop' } });
  assert.equal(normalizeHost('studio.attlocal.net'), 'studio');
  assert.equal(normalizeHost('studio.local'), 'studio');
  assert.equal(normalizeHost('box.attlocal.net'), 'build-box', 'an alias may name the full form');
  assert.equal(normalizeHost('LAPTOP.lan'), 'dev-laptop', 'or the short form, any case');
  assert.equal(normalizeHost('10.0.0.5'), '10.0.0.5');
  assert.equal(localHostName({ platform: 'linux' }), null);
  assert.equal(localHostName({ platform: 'darwin', run: () => 'Studio\n' }), 'Studio');
  assert.equal(localHostName({ platform: 'darwin', run: () => { throw new Error('unset'); } }), null);
  configureHosts({});
});

test('a green PR nobody has moved gets a merge brief', async () => {
  const { taskFor } = await import('../public/js/fixit.js');
  const p = { id: 'o/r#7', repo: 'o/r', number: 7, title: 'feat: x', branch: 'feat/x', health: 'ok', ci: 'pass', mergeable: 'MERGEABLE', idleH: 9, readyWaiting: true };
  const t = taskFor({ type: 'pr', id: 'o/r#7' }, { prs: [p], repos: [], agents: [], docs: [], queue: { slots: [], active: [] }, feeds: {}, alarms: [] });
  assert.match(t.title, /Merge this green PR/);
  assert.match(t.text, /waited 9 h/);
  assert.equal(t.close, null);
});

test('github: PR limits come from config, and a reached cap is reported, not silent', async () => {
  const { collectGithub, DEFAULT_OPEN_LIMIT } = await import('../collector/github.mjs');
  const asked = [];
  const pr = (n) => ({ number: n, title: 't', headRefName: 'b', author: { login: 'a' }, createdAt: '2026-12-28T00:00:00Z', updatedAt: '2026-12-28T00:00:00Z', mergedAt: '2026-12-28T00:00:00Z', statusCheckRollup: [], labels: [] });
  const run = async (args) => { asked.push(args); const lim = Number(args[args.indexOf('--limit') + 1]); return Array.from({ length: Math.min(lim, 3) }, (_, i) => pr(i + 1)); };
  let r = await collectGithub(['o/app'], { run });
  assert.ok(asked.every((a) => a[a.indexOf('--limit') + 1] === String(DEFAULT_OPEN_LIMIT)), 'defaults ask for 1000, not 100/25');
  assert.equal(r.repos[0].open.length, 3);
  assert.deepEqual(r.repos[0].capped, { open: false, merged: false });
  assert.equal(r.reason, undefined);
  asked.length = 0;
  r = await collectGithub(['o/app'], { run, openLimit: 2, mergedLimit: 3 });
  assert.equal(asked[0][asked[0].indexOf('--limit') + 1], '2');
  assert.deepEqual(r.repos[0].capped, { open: true, merged: true });
  assert.match(r.reason, /o\/app: showing the first 2 open PRs/);
  assert.ok(r.ok, 'a reached cap is a warning, not an outage');
});

test('GitHub is asked once per repo, however many clones of it are on this machine', async () => {
  const { githubSlugs } = await import('../collector/index.mjs');
  const clones = [{ slug: 'o/app' }, { slug: 'o/app' }, { slug: null }, { slug: 'o/site' }, { slug: 'o/app' }];
  assert.deepEqual(githubSlugs(clones), ['o/app', 'o/site']);
});

test('ready means proven by CI or by a local gate, and nothing failing or still running', async () => {
  const { isReady } = await import('../collector/delivery.mjs');
  const p = (o) => ({ draft: false, ci: 'none', gates: {}, mergeable: 'MERGEABLE', ...o });
  assert.equal(isReady(p({ gates: { review: 'pass' } })), true, 'a repo with no hosted CI, reviewed locally');
  assert.equal(isReady(p({ ci: 'pass' })), true);
  assert.equal(isReady(p({})), false, 'nothing has proven it');
  assert.equal(isReady(p({ ci: 'pass', gates: { review: 'fail' } })), false);
  assert.equal(isReady(p({ gates: { review: 'pass', witness: 'pending' } })), false);
  assert.equal(isReady(p({ ci: 'pending', gates: { review: 'pass' } })), false);
  assert.equal(isReady(p({ ci: 'pass', draft: true })), false);
  assert.equal(isReady(p({ ci: 'pass', mergeable: 'CONFLICTING' })), false);
});

test('a repo is stalled only when finished work is old AND nothing has merged in that time', async () => {
  const { deliveryOf } = await import('../collector/delivery.mjs');
  const now = Date.now(), H = 3600e3;
  const state = (waitH, mergeH, extra = {}) => deliveryOf({ now, prs: [{ id: 'o/a#1', repo: 'o/a', ready: true, updatedAt: now - waitH * H }], github: [{ slug: 'o/a', merged: [], lastMergedAt: mergeH == null ? null : now - mergeH * H, ...extra }] })[0].state;
  assert.equal(state(8, 9), 'stalled');
  assert.equal(state(8, 1), 'moving', 'something merged an hour ago');
  assert.equal(state(0.5, 200), 'moving', 'a quiet repo is not stalled the minute a PR turns green');
  assert.equal(state(8, null), 'stalled', 'no known merge at all');
  assert.equal(state(8, 9, { error: 'HTTP 502' }), 'unknown', 'a failed read is not evidence of a stall');
  const blind = deliveryOf({ now, busOk: false, prs: [{ id: 'o/a#1', repo: 'o/a', ready: true, updatedAt: now - 8 * H }], github: [{ slug: 'o/a', merged: [] }] })[0];
  assert.match(blind.why, /could not be read/, 'an unreadable bus is not reported as "no gate"');
});

test('a stall is one alarm with its reason, in place of one per PR it holds up', () => {
  const at = Date.now();
  const prs = [11, 12, 13, 14].map((number) => ({ number, title: `t${number}`, branch: `b${number}`, idleH: 8, gates: { review: 'pass' }, author: 'a' }));
  const events = [
    { id: 'a', kind: 'gate', phase: 'start', host: 'gate-mac-1', at: at - 6 * 3600e3, prs: '11,12' },
    { id: 'b', kind: 'gate', phase: 'remote-start', host: 'gate-mac-1', at: at - 6 * 3600e3 + 1, prs: '11,12' },
    { id: 'c', kind: 'gate', phase: 'remote-end', host: 'gate-mac-1', at: at - 5.5 * 3600e3, result: 'fallback', reason: 'busy (held by Studio)' },
    { id: 'd', kind: 'gate', phase: 'result', host: 'gate-mac-1', at: at - 4 * 3600e3, exit: '1', result: 'RED' },
  ];
  const s = snapWith({ prs, events });
  const hits = s.alarms.filter((a) => a.kind === 'delivery-stalled');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].severity, 'warn', 'four PRs for a few hours');
  assert.match(hits[0].title, /^app: nothing merged for 8 h, 4 PRs ready$/);
  assert.match(hits[0].detail, /went red 4 h ago, after the shared gate machine turned it away: busy \(held by Studio\)/);
  assert.equal(s.alarms.filter((a) => a.kind === 'ready-wait').length, 0);
});

test('github: an unchanged repo is not read again, a changed or old one is, and a failed read keeps the last PRs', async () => {
  const { collectGithub, FULL_READ_MS } = await import('../collector/github.mjs');
  let reads = 0, sig = 'one', broken = false;
  const pr = { number: 1, title: 't', headRefName: 'b', createdAt: '2026-12-28T00:00:00Z', updatedAt: '2026-12-28T00:00:00Z', statusCheckRollup: [] };
  const run = async (args) => { reads++; if (broken) throw new Error('HTTP 502'); return args.includes('open') ? [pr] : []; };
  const probe = async () => new Map([['o/app', { sig, lastMergedAt: 5 }]]);
  const t0 = 1e12;
  let r = await collectGithub(['o/app'], { run, probe, now: t0 });
  assert.equal(reads, 2);
  assert.equal(r.repos[0].lastMergedAt, 5);
  r = await collectGithub(['o/app'], { run, probe, prev: r.repos, now: t0 + 60e3 });
  assert.equal(reads, 2, 'nothing changed, so no full read');
  sig = 'two';
  r = await collectGithub(['o/app'], { run, probe, prev: r.repos, now: t0 + 120e3 });
  assert.equal(reads, 4);
  r = await collectGithub(['o/app'], { run, probe, prev: r.repos, now: t0 + 120e3 + FULL_READ_MS });
  assert.equal(reads, 6, 'check results do not move "updated", so it is read in full now and then');
  broken = true; sig = 'three';
  r = await collectGithub(['o/app'], { run, probe, prev: r.repos, now: t0 + 130e3 + FULL_READ_MS });
  assert.equal(r.repos[0].open.length, 1);
  assert.match(r.repos[0].error, /502/);
  assert.equal(r.ok, false);
});

test('feeds slow down when no page is open, and network feeds when the machine is overloaded', async () => {
  const { pace } = await import('../collector/index.mjs');
  assert.equal(pace(1000, { load: 1, cores: 8, name: 'github' }).every, 1000);
  assert.equal(pace(1000, { watched: false, load: 1, cores: 8, name: 'github' }).every, 10000);
  const busy = pace(1000, { load: 80, cores: 8, name: 'github' });
  assert.equal(busy.every, 4000);
  assert.match(busy.why, /overloaded \(load 80\)/);
  assert.equal(pace(1000, { load: 80, cores: 8, name: 'sessions' }).every, 1000, 'reading local files stays live');
});

test('at most three network commands run at once; git does not queue behind them', async () => {
  const { limited } = await import('../collector/util.mjs');
  let now = 0, most = 0;
  const work = () => new Promise((r) => { now++; most = Math.max(most, now); setTimeout(() => { now--; r(); }, 5); });
  await Promise.all(Array.from({ length: 12 }, () => limited('gh', work)));
  assert.equal(most, 3);
  let git = 0;
  const release = [];
  const held = [1, 2, 3].map(() => limited('gh', () => new Promise((r) => release.push(r))));
  await limited('git', async () => { git++; });
  assert.equal(git, 1);
  release.forEach((r) => r());
  await Promise.all(held);
});

test('the dashboard opens with the repo that has stopped shipping, and why', async () => {
  const { deliverySection } = await import('../public/js/dashboard.js');
  const now = Date.now();
  const html = deliverySection({ feeds: {}, delivery: [
    { slug: 'o/app', state: 'stalled', ready: 30, drafts: 177, blocked: 9, merged24h: 0, lastMergeAt: now - 9 * 3600e3, oldestReadyAt: now - 40 * 3600e3, why: 'No gate is running.' },
    { slug: 'o/quiet', state: 'clear', ready: 0, drafts: 0, blocked: 0, merged24h: 1, lastMergeAt: now },
  ] }, now);
  assert.match(html, /app has stopped shipping/);
  assert.match(html, /No gate is running\./);
  assert.match(html, /1 other repo with nothing waiting/);
  assert.equal(deliverySection({ delivery: [] }), '');
});

test('a big stall is critical and leads the list, ahead of lost PRs', () => {
  const ready = Array.from({ length: 6 }, (_, i) => ({ number: 20 + i, title: 't', branch: `b${i}`, idleH: 8, gates: { review: 'pass' }, author: 'a' }));
  const lost = Array.from({ length: 9 }, (_, i) => ({ number: 40 + i, title: 'old', branch: `l${i}`, idleH: 200, author: 'a' }));
  const s = snapWith({ prs: [...lost, ...ready] });
  assert.equal(s.alarms[0].kind, 'delivery-stalled');
  assert.equal(s.alarms[0].severity, 'critical');
});

test('remarks on the bus are not runs, and work sent straight to a shared gate machine opens and closes', async () => {
  const { deriveRuns } = await import('../collector/index.mjs');
  const at = Date.now() - 4 * 3600e3;
  assert.equal(deriveRuns([{ id: 'x', kind: 'gate', phase: 'docs-lane', host: 'P', at, prs: '8219', result: 'NOT-ELIGIBLE' }]).length, 0);
  const sent = { id: 's', kind: 'gate', phase: 'remote-start', host: 'P', at, prs: '11,12' };
  const end = (result) => deriveRuns([sent, { id: 'e', kind: 'gate', phase: 'remote-end', host: 'P', at: at + 60e3, result, reason: 'worker busy' }]).map((r) => r.state);
  const s = snapWith({ prs: [{ number: 11, title: 't', branch: 'b', idleH: 8, gates: { review: 'pass' }, author: 'a' }], events: [{ ...sent, at: Date.now() - 20 * 60e3 }] });
  assert.match(s.delivery[0].why, /running on the shared gate machine \(sent from P\) for 20 min/);
  assert.deepEqual(end('green'), ['done']);
  assert.deepEqual(end('red'), ['red']);
  assert.deepEqual(end('fallback'), ['stopped']);
});

test('clones of one repo are one repo on the floor, with every clone\'s worktrees and sessions', async () => {
  const { mergeClones } = await import('../collector/index.mjs');
  const c = (p, sha) => ({ id: p, path: `/dev/${p}`, slug: 'o/app', worktrees: [{ path: `/dev/${p}` }], commits: [{ sha, at: 1 }, { sha: 'same', at: 2 }] });
  const { repos, byPath } = mergeClones([c('app-gate', 'x'), c('app', 'y'), { id: 'n', path: '/dev/n', slug: null, worktrees: [], commits: [] }]);
  assert.equal(repos.length, 2);
  assert.equal(repos[0].id, 'app', 'the clone named after the repo speaks for it');
  assert.deepEqual(repos[0].worktrees.map((w) => w.path), ['/dev/app', '/dev/app-gate']);
  assert.equal(repos[0].commits.length, 3, 'a commit in two clones counts once');
  assert.equal(byPath.get('/dev/app-gate'), repos[0]);
});

test('a tab open across a server restart fetches the new token once and retries', async () => {
  const { postWithToken } = await import('../public/js/token.js');
  let token = 'old'; let reloads = 0; const seen = [];
  const server = { token: 'new' };
  const fetchImpl = async (url, init) => {
    seen.push(init.headers['x-tracegate-ui-token']);
    const ok = init.headers['x-tracegate-ui-token'] === server.token;
    return { status: ok ? 200 : 403, json: async () => (ok ? { ok: true, body: JSON.parse(init.body) } : { error: 'refused: bad token' }) };
  };
  const reload = async () => { reloads++; token = server.token; };
  const r = await postWithToken('/api/pr-diff', { repo: 'o/a', number: 1 }, { getToken: () => token, reload, fetchImpl });
  assert.deepEqual(r, { ok: true, body: { repo: 'o/a', number: 1 } });
  assert.deepEqual(seen, ['old', 'new']);
  assert.equal(reloads, 1);

  // Any other refusal is the answer, not a reason to retry; and a dead token after a reload fails once.
  const other = async () => ({ status: 403, json: async () => ({ error: 'refused: wrong origin' }) });
  assert.equal((await postWithToken('/x', {}, { getToken: () => 't', reload, fetchImpl: other })).error, 'refused: wrong origin');
  assert.equal(reloads, 1, 'no reload for a wrong origin');
  let calls = 0;
  const dead = async () => { calls++; return { status: 403, json: async () => ({ error: 'refused: bad token' }) }; };
  assert.match((await postWithToken('/x', {}, { getToken: () => 't', reload: async () => {}, fetchImpl: dead })).error, /bad token/);
  assert.equal(calls, 2, 'one retry, never a loop');
  assert.match((await postWithToken('/x', {}, { getToken: () => 't', reload, fetchImpl: async () => { throw new Error('offline'); } })).error, /offline/);
});
