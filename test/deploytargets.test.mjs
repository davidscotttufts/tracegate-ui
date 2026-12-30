// Deploy targets at the control tower: which device deploys which project, read from tracegate-ci's
// pool and changed through it. tracegate itself is a fake here (a script that prints a snapshot and
// records its arguments); nothing reaches a real store.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCHEMA, shapeDeployTargets, checkDeployTarget, setDeployTarget, collectDeployTargets, roleRoots } from '../collector/deploytargets.mjs';
import { projectRows, editorChoices, moveUp, changeBody, deployTargetsHtml } from '../public/js/deploytargets.js';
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
  const post = (token, body, origin = base) => fetch(`${base}/api/deploy-target`, { method: 'POST', headers: { 'content-type': 'application/json', origin, 'x-tracegate-ui-token': token }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const config = () => fetch(`${base}/api/config`).then((r) => r.json());
  return { p, post, config };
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
