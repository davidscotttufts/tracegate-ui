// Deploy targets at the control tower: which device deploys which project, read from tracegate-ci's
// pool and changed through it. tracegate itself is a fake here (a script that prints a snapshot and
// records its arguments); nothing reaches a real store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA, shapeDeployTargets, checkDeployTarget, setDeployTarget, collectDeployTargets, roleRoots } from '../collector/deploytargets.mjs';
import { projectRows, editorChoices, moveUp, changeBody, deployTargetsHtml, policyText, actionsHtml, deployChoices } from '../public/js/deploytargets.js';
import { shapePolicy, shapeApprovals, checkDeployAction, actionArgs, runDeployAction, resolveTip, allowedDevices } from '../collector/deploypolicy.mjs';
import { buildSnapshot } from '../collector/index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const SNAP = {
  schema: SCHEMA, host: 'mac-a', store: 'file', generatedAt: iso(now),
  devices: [
    { name: 'gate-box', capabilities: ['gate'], kind: 'linux' },
    { name: 'mac-a', capabilities: ['deploy', 'gate'] },
    { name: 'mac-b', capabilities: ['deploy', 'gate'] },
    { name: 'runner-1', capabilities: ['deploy'], kind: 'cloud' },
  ],
  gateDevices: ['gate-box', 'mac-a', 'mac-b'], deployDevices: ['mac-a', 'mac-b', 'runner-1'],
  projects: [
    { project: 'shop', role: 'deployer:shop', rule: 'list', from: 'shop', devices: ['mac-b', 'mac-a'], primary: 'mac-b', reason: 'b ships', updatedAt: iso(now), updatedBy: 'mac-a',
      holder: { host: 'mac-b', epoch: 4, until: iso(now + 6e5), live: true, allowed: true }, thisDevice: { ok: true, why: 'mac-a is a deploy target for shop' } },
    { project: 'blog', role: 'deployer:blog', rule: 'any', from: '*', devices: ['mac-a', 'mac-b', 'runner-1'], primary: null,
      holder: { host: 'gate-box', epoch: 2, until: iso(now + 6e5), live: true, allowed: false }, thisDevice: { ok: true, why: 'any' } },
    { project: '*', role: 'deployer', rule: 'any', from: '*', devices: ['mac-a', 'mac-b', 'runner-1'], primary: null, holder: null, thisDevice: { ok: true, why: 'any' } },
  ],
  history: [{ at: iso(now), host: 'mac-a', action: 'target-set', subject: 'shop', to: ['mac-b', 'mac-a'], reason: 'b ships' }],
};

/** A fake `tracegate`: prints the snapshot for `deploy-target show`, records `set` and answers like tracegate. */
function fakeTracegate(dir, { fail = false } = {}) {
  const log = path.join(dir, 'calls.jsonl');
  const bin = path.join(dir, 'fake-tracegate.mjs');
  fs.writeFileSync(bin, `import fs from 'node:fs';
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args: a, cwd: process.cwd() }) + '\\n');
if (a[0] === 'deploy-target' && a[1] === 'show') { console.log(${JSON.stringify(JSON.stringify(SNAP))}); process.exit(0); }
if (a[0] === 'deploy-target' && a[1] === 'set') {
  if (${fail}) { console.error('tracegate: mac-z is not in the pool'); process.exit(2); }
  console.log(a[2] + ': deploy target is now ' + a.slice(3).filter((x, i, all) => x !== '--reason' && all[i - 1] !== '--reason').join(', ') + ' (set by mac-a)'); process.exit(0);
}
if (a[0] === 'deploy' && a[1] === 'policy' && a[2] === 'show') { console.log(JSON.stringify([{ project: 'shop', stored: 'ask', by: 'mac-a (d)', at: new Date().toISOString(), cosignedBy: ['owner-pc (o)'] }])); process.exit(0); }
if (a[0] === 'deploy' && a[1] === 'approvals') { console.log('[]'); process.exit(0); }
if (a[0] === 'deploy' && a[1] === 'request') { console.log('tracegate deploy: asked ' + a[4] + ' to look at ' + a[2] + "'s tip (a request, never an approval)"); process.exit(0); }
if (a[0] === 'deploy' && a[1] === 'approve') { console.log('tracegate deploy: approved ' + a[2] + ' ' + a[3] + ' until later (signed; one deploy, this commit only)'); process.exit(0); }
if (a[0] === 'deploy' && a[1] === 'policy' && a[2] === 'set') { console.log('tracegate deploy: ' + a[3] + ' is ' + a[4] + ' (signed)'); process.exit(0); }
if (a[0] === 'deploy' && a[1] === 'policy' && a[2] === 'cosign') { console.log('tracegate deploy: co-signed ' + a[3] + "'s policy (ask); 1 co-signature(s)"); process.exit(0); }
process.exit(2);
`);
  return { bin, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []) };
}
function repoWithStore(dir, store = 'file:///shared/roles') {
  const repo = path.join(dir, 'app'); fs.mkdirSync(repo, { recursive: true });
  fs.writeFileSync(path.join(repo, 'tracegate.config.json'), JSON.stringify({ roles: { store } }));
  return repo;
}

test('the snapshot is shaped: devices, gate and deploy devices, each project\'s holder now', () => {
  const s = shapeDeployTargets(SNAP);
  assert.deepEqual(s.gateDevices, ['gate-box', 'mac-a', 'mac-b']);
  assert.deepEqual(s.deployDevices, ['mac-a', 'mac-b', 'runner-1']);
  const shop = s.projects.find((p) => p.project === 'shop');
  assert.equal(shop.holder.host, 'mac-b'); assert.equal(shop.holder.epoch, 4); assert.equal(shop.primary, 'mac-b');
  assert.equal(s.projects.find((p) => p.project === 'blog').holder.allowed, false);
  assert.throws(() => shapeDeployTargets({ schema: 'tracegate.fleet/v1' }), /not a tracegate.deploy-targets\/v1/);
});

test('a change is checked before it reaches tracegate: known deploy devices only, no flags, "any" alone', () => {
  const known = { deployDevices: SNAP.deployDevices };
  assert.deepEqual(checkDeployTarget({ project: 'shop', devices: ['mac-a', 'runner-1'], reason: 'x' }, known).change, { project: 'shop', devices: ['mac-a', 'runner-1'], reason: 'x' });
  assert.ok(checkDeployTarget({ project: '*', devices: ['any'] }, known).ok);
  assert.match(checkDeployTarget({ project: 'shop', devices: ['gate-box'] }, known).error, /not a deploy-capable device/);
  assert.match(checkDeployTarget({ project: 'shop', devices: ['--skip-preflight'] }, known).error, /bad device name/);
  assert.match(checkDeployTarget({ project: '--json', devices: ['mac-a'] }, known).error, /name a project/);
  assert.match(checkDeployTarget({ project: 'shop', devices: ['any', 'mac-a'] }, known).error, /stands alone/);
  assert.match(checkDeployTarget({ project: 'shop', devices: ['mac-a', 'MAC-A'] }, known).error, /twice/);
  assert.match(checkDeployTarget({ project: 'shop', devices: [] }, known).error, /at least one/);
});

test('the pool is read from the project that names a role store; none is not an outage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-dt-'));
  const fake = fakeTracegate(dir);
  const plain = path.join(dir, 'plain'); fs.mkdirSync(plain);
  const repo = repoWithStore(dir);
  assert.deepEqual((await roleRoots([plain, repo], {})).map((r) => r.root), [repo]);
  const none = await collectDeployTargets({ repoRoots: [plain], config: { tracegate: fake.bin }, env: {} });
  assert.equal(none.none, true);
  const r = await collectDeployTargets({ repoRoots: [plain, repo], config: { tracegate: fake.bin }, env: {} });
  assert.equal(r.ok, true); assert.equal(r.root, repo);
  assert.equal(r.targets.projects.length, 3);
  assert.deepEqual(fake.calls()[0].args, ['deploy-target', 'show', '--json']);
  assert.equal(fs.realpathSync(fake.calls()[0].cwd), fs.realpathSync(repo));
});

test('a change runs `tracegate deploy-target set` with the devices in order and the reason, no shell', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-dt-'));
  const fake = fakeTracegate(dir);
  const repo = repoWithStore(dir);
  const r = await setDeployTarget({ root: repo, config: { tracegate: fake.bin }, change: { project: '*', devices: ['runner-1', 'mac-a'], reason: 'nightly from the runner; $(whoami)' }, env: {} });
  assert.equal(r.ok, true, r.message);
  assert.deepEqual(fake.calls().at(-1).args, ['deploy-target', 'set', '*', 'runner-1', 'mac-a', '--reason', 'nightly from the runner; $(whoami)']);
  const bad = fakeTracegate(fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-dt-')), { fail: true });
  const no = await setDeployTarget({ root: repo, config: { tracegate: bad.bin }, change: { project: 'shop', devices: ['mac-a'], reason: '' }, env: {} });
  assert.equal(no.ok, false); assert.match(no.message, /not in the pool/);
});

test('the tower lists each project\'s target, who deploys it now, and the gate devices', () => {
  const dt = shapeDeployTargets(SNAP);
  const rows = projectRows(dt);
  assert.equal(rows.find((r) => r.project === 'shop').holder.tone, 'good');
  assert.equal(rows.find((r) => r.project === 'blog').holder.tone, 'warn');
  assert.equal(rows.find((r) => r.project === 'blog').inherited, true);
  const html = deployTargetsHtml(dt, { edit: { enabled: false, reason: 'changing settings is off' } });
  assert.match(html, /gates: gate-box, mac-a, mac-b/);
  assert.match(html, /mac-b, mac-a/);
  assert.match(html, /prefers mac-b/);
  assert.match(html, /no longer a target/);
  assert.doesNotMatch(html, /data-dt-edit/, 'no Change button when settings are off');
  assert.match(html, /changing settings is off/);
  assert.match(deployTargetsHtml(dt, { edit: { enabled: true } }), /data-dt-edit="shop"/);
  const masked = deployTargetsHtml(dt, { R: { on: true, host: () => 'Machine X', repo: () => 'Repo Y' } });
  assert.doesNotMatch(masked, /mac-b|runner-1|shop/, 'privacy mode hides machine and project names');
  const evil = deployTargetsHtml(shapeDeployTargets({ ...SNAP, projects: [{ ...SNAP.projects[0], project: '<img src=x onerror=alert(1)>' }] }));
  assert.doesNotMatch(evil, /<img/);
});

test('the editor lists the target in order, then the other deploy devices; reorder and save make the request body', () => {
  const dt = shapeDeployTargets(SNAP);
  const c = editorChoices(dt, 'shop');
  assert.deepEqual(c.devices.map((d) => [d.name, d.on]), [['mac-b', true], ['mac-a', true], ['runner-1', false]]);
  const up = moveUp(c, 'mac-a');
  assert.deepEqual(changeBody(up, ' mac-a first ').devices, ['mac-a', 'mac-b']);
  assert.equal(changeBody(up, ' mac-a first ').reason, 'mac-a first');
  assert.deepEqual(changeBody({ ...c, any: true }).devices, ['any']);
  assert.match(changeBody({ ...c, devices: c.devices.map((d) => ({ ...d, on: false })) }).error, /at least one/);
  assert.equal(editorChoices(dt, 'blog').any, true);
});

test('a holder the target dropped is an alarm', () => {
  const dt = shapeDeployTargets(SNAP);
  const s = buildSnapshot({ host: 'mac-a', config: {}, status: {}, data: { sessions: [], messages: [], repos: new Map(), docs: new Map(), github: [], bus: { events: [], queue: null }, queue: { log: [], slots: [] }, deploy: dt } });
  assert.equal(s.deployTargets.projects.length, 3);
  const a = s.alarms.find((x) => x.kind === 'deploy-target-dropped');
  assert.ok(a, JSON.stringify(s.alarms.map((x) => x.kind)));
  assert.match(a.title, /gate-box holds deployer:blog/);
});

// The endpoint, through the real server: the page's guard, the settings switch, then tracegate.
async function boot(dir, cfg) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ devRoot: dir, extraRepos: ['app'], repoActiveDays: 0, ...cfg }));
  const home = path.join(dir, 'home'); fs.mkdirSync(home, { recursive: true });
  const p = spawn(process.execPath, [path.join(ROOT, 'server.mjs')], { cwd: dir, env: { ...process.env, HOME: home, PORT: String(port), TRACEGATE_UI_CONFIG: file, TRACEGATE_UI_TRACEGATE: '', TRACEGATE_ROLES_STORE: '' }, stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) { try { await fetch(`${base}/api/config`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  const postTo = (route, token, body, origin = base) => fetch(`${base}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-tracegate-ui-token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const post = (token, body, origin = base) => fetch(`${base}/api/deploy-target`, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-tracegate-ui-token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const config = () => fetch(`${base}/api/config`).then((r) => r.json());
  return { p, post, postTo, config };
}

test('the endpoint: refused without the token, off unless settings are allowed, then applied through tracegate', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-dt-srv-'));
  repoWithStore(dir);
  const fake = fakeTracegate(dir);
  const off = await boot(dir, { tracegate: fake.bin });
  try {
    const cfg = await off.config();
    assert.equal(cfg.settings.enabled, false);
    assert.match(cfg.settings.reason, /allowSettings/);
    assert.equal((await off.post('wrong', { project: 'shop', devices: ['mac-a'] })).status, 403);
    assert.equal((await off.post(cfg.token, { project: 'shop', devices: ['mac-a'] }, 'http://evil.test')).status, 403);
    assert.equal((await off.post(cfg.token, { project: 'shop', devices: ['mac-a'] })).status, 409);
  } finally { off.p.kill(); }
  assert.equal(fake.calls().filter((c) => c.args[1] === 'set').length, 0, 'nothing was changed');

  const on = await boot(dir, { tracegate: fake.bin, allowSend: true });
  try {
    let cfg;
    for (let i = 0; i < 300; i++) { cfg = await on.config(); if (cfg.settings?.enabled) break; await new Promise((r) => setTimeout(r, 100)); }
    assert.equal(cfg.settings.enabled, true, `settings never enabled: ${cfg.settings?.reason}`);
    assert.equal((await on.post(cfg.token, { project: 'shop', devices: ['gate-box'] })).status, 400, 'a gate-only device is refused before tracegate');
    const r = await on.post(cfg.token, { project: 'shop', devices: ['runner-1', 'mac-b'], reason: 'runner first' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(fake.calls().filter((c) => c.args[1] === 'set').at(-1).args, ['deploy-target', 'set', 'shop', 'runner-1', 'mac-b', '--reason', 'runner first']);
  } finally { on.p.kill(); }
});

// ── deploying from the tower: policies, approvals, requests (collector/deploypolicy.mjs) ──────
const spawnSyncGit = (cwd, args) => spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' } });
const DT = { ...shapeDeployTargets(SNAP), policy: shapePolicy([{ project: 'shop', stored: 'ask', by: 'mac-a (d)', at: iso(now), cosignedBy: ['owner-pc (o)'] }]),
  approvals: shapeApprovals([{ project: 'shop', sha: 'a'.repeat(40), expiresAt: iso(now + 6e5), by: 'mac-a (d)' }, { project: 'shop', sha: 'b'.repeat(40), expiresAt: iso(now + 6e5), usedAt: iso(now), by: 'x' }]) };

test('deploy actions are checked before tracegate: listed devices only, one full commit, known modes, no flags', () => {
  const ok = (b) => checkDeployAction(b, { deployTargets: DT });
  assert.deepEqual(ok({ kind: 'request', project: 'shop', device: 'mac-a' }), { ok: true, action: { kind: 'request', project: 'shop', device: 'mac-a' }, signs: false });
  assert.match(ok({ kind: 'request', project: 'shop', device: 'runner-1' }).error, /may not deploy shop/, 'shop lists mac-b and mac-a only');
  assert.ok(ok({ kind: 'request', project: 'blog', device: 'runner-1' }).ok, 'blog is any deploy device');
  assert.deepEqual(allowedDevices(DT, 'newapp'), ['mac-a', 'mac-b', 'runner-1'], 'a project with no target of its own follows *');
  assert.match(ok({ kind: 'request', project: 'shop', device: '--to' }).error, /choose a device/);
  assert.equal(ok({ kind: 'approve', project: 'shop', sha: 'A'.repeat(40) }).action.sha, 'a'.repeat(40));
  assert.equal(ok({ kind: 'approve', project: 'shop', sha: 'A'.repeat(40) }).signs, true);
  assert.match(ok({ kind: 'approve', project: 'shop', sha: 'abc123' }).error, /full commit/);
  assert.match(ok({ kind: 'policy', project: 'shop', mode: 'yolo' }).error, /off, ask or auto/);
  assert.match(ok({ kind: 'cosign', project: '-rf' }).error, /name a project/);
  assert.match(ok({ kind: 'merge', project: 'shop' }).error, /unknown action/);
});

test('deploy actions become tracegate arguments, with the configured signing key on signing ones only', async () => {
  assert.deepEqual(actionArgs({ kind: 'request', project: 'shop', device: 'mac-a' }, { signingKey: '/k' }), ['deploy', 'request', 'shop', '--to', 'mac-a']);
  assert.deepEqual(actionArgs({ kind: 'approve', project: 'shop', sha: 'a'.repeat(40) }, { signingKey: '/k' }), ['deploy', 'approve', 'shop', 'a'.repeat(40), '--key', '/k']);
  assert.deepEqual(actionArgs({ kind: 'policy', project: 'shop', mode: 'auto' }), ['deploy', 'policy', 'set', 'shop', 'auto']);
  assert.deepEqual(actionArgs({ kind: 'cosign', project: 'shop' }, { signingKey: '/k' }), ['deploy', 'policy', 'cosign', 'shop', '--key', '/k']);
  const r = await runDeployAction({ config: { tracegate: '/bin/tg' }, action: { kind: 'policy', project: 'shop', mode: 'ask' }, dryRun: true });
  assert.equal(r.command, '/bin/tg deploy policy set shop ask');
});

test('the tip an approval names comes from the checkout named like the project, shown before signing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-tip-'));
  const g = (cwd, ...a) => { const r = spawnSyncGit(cwd, a); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  g(dir, 'init', '-q', '--bare', '-b', 'main', path.join(dir, 'origin.git'));
  g(dir, 'clone', '-q', path.join(dir, 'origin.git'), path.join(dir, 'shop'));
  g(path.join(dir, 'shop'), 'commit', '-q', '--allow-empty', '-m', 'ship the cart');
  g(path.join(dir, 'shop'), 'push', '-q', 'origin', 'HEAD:main');
  const sha = g(path.join(dir, 'shop'), 'rev-parse', 'HEAD');
  assert.deepEqual(await resolveTip({ repoRoots: [path.join(dir, 'shop')], project: 'shop' }), { sha, subject: 'ship the cart' });
  assert.match((await resolveTip({ repoRoots: [path.join(dir, 'shop')], project: 'blog' })).error, /no checkout named blog/);
  assert.match((await resolveTip({ repoRoots: [], project: '--upload-pack=x' })).error, /name a project/);
});

test('the tower shows each project\'s policy and live approvals; signing buttons only when signing is on', () => {
  assert.deepEqual(policyText(DT, 'shop'), { mode: 'ask', text: 'ask (each commit needs an approval), signed by mac-a (d); co-signed by owner-pc (o)', tone: 'warn' });
  assert.equal(policyText(DT, 'blog').mode, 'off');
  assert.equal(policyText({ ...DT, policy: null }, 'shop'), null);
  const html = deployTargetsHtml(DT, { edit: { enabled: true }, sign: { enabled: false, reason: 'signing is off' } });
  assert.match(html, /policy:.*ask \(each commit needs an approval\)/);
  assert.match(html, /approved:<\/span> <code>aaaaaaaaaaaa<\/code>/);
  assert.doesNotMatch(html, /bbbbbbbbbbbb/, 'a used approval is not shown');
  assert.match(html, /data-dp-open="request" data-dp-project="shop"/);
  assert.doesNotMatch(html, /data-dp-open="approve"|data-dp-policy|data-dp-cosign/, 'no signing buttons while signing is off');
  assert.match(html, /To approve or set a policy here: signing is off/);
  const signing = actionsHtml(DT, 'shop', { edit: { enabled: true }, sign: { enabled: true } });
  assert.match(signing, /data-dp-open="approve"/); assert.match(signing, /data-dp-policy="auto"/); assert.match(signing, /data-dp-policy="off"/);
  assert.doesNotMatch(signing, /data-dp-policy="ask"/, 'no button for the mode it already has');
  assert.match(signing, /data-dp-cosign="shop"/);
  assert.equal(actionsHtml(DT, '*', { edit: { enabled: true }, sign: { enabled: true } }), '', 'the default row has no deploy buttons');
});

test('the request form offers only the devices the target allows; the approval form names the commit', () => {
  assert.deepEqual(deployChoices(DT, 'shop'), ['mac-b', 'mac-a']);
  const req = actionsHtml(DT, 'shop', { edit: { enabled: true }, act: { project: 'shop', kind: 'request' } });
  assert.match(req, /<option value="mac-b">mac-b<\/option><option value="mac-a">mac-a<\/option><\/select>/);
  assert.match(req, /never an approval/);
  const ap = actionsHtml(DT, 'shop', { sign: { enabled: true }, act: { project: 'shop', kind: 'approve', tip: { sha: 'c'.repeat(40), subject: '<b>x</b>' } } });
  assert.match(ap, /Approve <code>cccccccccccc<\/code> &lt;b&gt;x&lt;\/b&gt;\?/);
  assert.match(ap, new RegExp(`data-dp-sha="${'c'.repeat(40)}"`));
  const typed = actionsHtml(DT, 'shop', { sign: { enabled: true }, act: { project: 'shop', kind: 'approve', tip: { error: 'no checkout named shop here' } } });
  assert.match(typed, /data-dp-sha-input/); assert.match(typed, /no checkout named shop/);
  const masked = actionsHtml(DT, 'shop', { R: { on: true, host: () => 'Machine X', repo: (x) => x }, edit: { enabled: true }, act: { project: 'shop', kind: 'request' } });
  assert.match(masked, /<option value="mac-b">Machine X<\/option>/);
});

test('the deploy-action endpoint: requests under the settings switch, signing only when allowSigning is on', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tgui-dp-srv-'));
  repoWithStore(dir);
  const fake = fakeTracegate(dir);
  const ready = async (srv, key) => { let cfg; for (let i = 0; i < 300; i++) { cfg = await srv.config(); if (cfg[key]?.enabled) break; await new Promise((r) => setTimeout(r, 100)); } return cfg; };
  const a = await boot(dir, { tracegate: fake.bin, allowSend: true });
  try {
    const cfg = await ready(a, 'settings');
    assert.equal(cfg.signing.enabled, false, 'allowSend never turns signing on');
    assert.match(cfg.signing.reason, /allowSigning/);
    assert.equal((await a.postTo('/api/deploy-action', 'wrong', { kind: 'request', project: 'shop', device: 'mac-a' })).status, 403);
    let r = await a.postTo('/api/deploy-action', cfg.token, { kind: 'request', project: 'shop', device: 'mac-b' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(fake.calls().filter((c) => c.args[1] === 'request').at(-1).args, ['deploy', 'request', 'shop', '--to', 'mac-b']);
    r = await a.postTo('/api/deploy-action', cfg.token, { kind: 'request', project: 'shop', device: 'runner-1' });
    assert.equal(r.status, 400, 'a device the target does not list is refused before tracegate');
    r = await a.postTo('/api/deploy-action', cfg.token, { kind: 'approve', project: 'shop', sha: 'd'.repeat(40) });
    assert.equal(r.status, 409, 'signing is off');
    assert.equal(fake.calls().filter((c) => c.args[1] === 'approve').length, 0, 'nothing was signed');
  } finally { a.p.kill(); }
  const b = await boot(dir, { tracegate: fake.bin, allowSigning: true, signingKey: '~/.ssh/id_ed25519' });
  try {
    const cfg = await ready(b, 'signing');
    assert.equal(cfg.signing.enabled, true, `signing never enabled: ${cfg.signing?.reason}`);
    assert.equal(cfg.settings.enabled, false, 'allowSigning does not turn on requests or targets');
    let r = await b.postTo('/api/deploy-action', cfg.token, { kind: 'approve', project: 'shop', sha: 'd'.repeat(40) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(fake.calls().filter((c) => c.args[1] === 'approve').at(-1).args, ['deploy', 'approve', 'shop', 'd'.repeat(40), '--key', path.join(dir, 'home', '.ssh', 'id_ed25519')]);
    r = await b.postTo('/api/deploy-action', cfg.token, { kind: 'policy', project: 'shop', mode: 'auto' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await b.postTo('/api/deploy-action', cfg.token, { kind: 'cosign', project: 'shop' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await b.postTo('/api/deploy-action', cfg.token, { kind: 'request', project: 'shop', device: 'mac-a' });
    assert.equal(r.status, 409, 'requests stay under the settings switch');
  } finally { b.p.kill(); }
});
