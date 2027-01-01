#!/usr/bin/env node
// Tracegate UI server: collects the factory state and streams it to the 3D floor.
// No dependencies. Binds to 127.0.0.1 only: the snapshot holds transcript excerpts and repo names.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCollector } from './collector/index.mjs';
import { createHistory } from './collector/history.mjs';
import { scoreJams } from './public/js/jam-score.js';
import { checkNote, createGuard, sendNote } from './collector/send.mjs';
import { busRoots } from './collector/bus.mjs';
import { prDiff } from './collector/prdiff.mjs';
import { checkDeployTarget, setDeployTarget } from './collector/deploytargets.mjs';
import { checkDeployAction, runDeployAction, resolveTip } from './collector/deploypolicy.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public');

// Be a good neighbour on a machine full of agents and CI gates.
try { os.setPriority(10); } catch { /* not permitted: fine */ }

// The config: $TRACEGATE_UI_CONFIG, else ./tracegate-ui.config.json, else ~/.config/tracegate-ui/config.json.
// Everything has a default, so no config file at all is fine.
function loadConfig() {
  const tries = [process.env.TRACEGATE_UI_CONFIG, path.join(process.cwd(), 'tracegate-ui.config.json'), path.join(os.homedir(), '.config', 'tracegate-ui', 'config.json')].filter(Boolean);
  const file = tries.find((f) => existsSync(f)) || null;
  const user = file ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const home = (p) => (p && p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p);
  const devRoot = home(user.devRoot) || process.env.TRACEGATE_UI_DEV_ROOT || path.join(os.homedir(), 'dev');
  // Keys the core doesn't know are kept for plugins (api.config), so a plugin's settings live in the same file.
  return {
    ...user,
    file,
    configDir: file ? path.dirname(file) : process.cwd(),
    devRoot,
    port: +(process.env.PORT || user.port || 4777),
    extraRepos: user.extraRepos || [],
    rfcRepos: user.rfcRepos || [],
    maxRepos: user.maxRepos || 16,
    repoActiveDays: user.repoActiveDays || 3,
    lostAfterHours: user.lostAfterHours || 72,
    host: user.host || process.env.TRACEGATE_UI_HOST || null,
    fleetRepos: user.fleetRepos || [],
    family: user.family || null,
    repoAliases: user.repoAliases || {},
    sender: user.sender || 'tracegate-ui',
    allowSend: user.allowSend ?? false,
    // Changing pool settings (which device deploys which project). Defaults to allowSend: a machine that
    // may write to the bus may change the pool, which is the user's rule for every machine in it.
    allowSettings: user.allowSettings ?? user.allowSend ?? false,
    // Signing deploy approvals and policies from a click on this page, with this machine's SSH key
    // (through ssh-agent). Never on by default, and never implied by allowSend or allowSettings.
    allowSigning: user.allowSigning === true,
    signingKey: home(user.signingKey) || null,
    hosts: user.hosts || {},
    tracegate: user.tracegate || null,
    plugins: user.plugins || [],
  };
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

const config = loadConfig();
const collector = createCollector(config);
const history = createHistory({ scoreJams });
const guard = createGuard(config.port);
let busRoot = null; // a project whose tracegate.config.json names the bus: where notes are sent from
const sendState = () => ({
  enabled: !!(config.allowSend && (collector.sender || busRoot)),
  via: collector.sender ? collector.sender.label : busRoot ? 'tracegate bus' : null,
  reason: !config.allowSend ? 'sending is off ("allowSend": true in tracegate-ui.config.json turns it on)' : !(collector.sender || busRoot) ? 'no project here has a tracegate bus' : null,
  from: `${config.sender}@${collector.host}`,
});
const settingsState = () => ({
  enabled: !!(config.allowSettings && collector.deployRoot),
  reason: !config.allowSettings ? 'changing settings is off ("allowSettings": true, or "allowSend": true, in tracegate-ui.config.json turns it on)' : !collector.deployRoot ? 'no project here names a tracegate role store' : null,
});
const signingState = () => ({
  enabled: !!(config.allowSigning && collector.deployRoot),
  reason: !config.allowSigning ? 'signing is off ("allowSigning": true in tracegate-ui.config.json turns it on; the key must be in ssh-agent)' : !collector.deployRoot ? 'no project here names a tracegate role store' : null,
});
setInterval(async () => { busRoot = (await busRoots(collector.repoRoots?.() || []))[0]?.root || null; }, 60000).unref();

function readBody(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > limit) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); };
const clients = new Set();
// The feeds slow right down when no page is open (a minute's grace, so a reload does not count).
let unwatch = null;
const watch = () => { clearTimeout(unwatch); unwatch = null; collector.setWatched(true); };
const maybeUnwatch = () => { clearTimeout(unwatch); unwatch = setTimeout(() => { if (!clients.size) collector.setWatched(false); }, 60000); unwatch.unref(); };
let lastHash = null;
let cached = null;

function snapshot() {
  // One malformed record from any feed must never take the floor down: keep the last good snapshot.
  try { cached = collector.snapshot(); } catch (e) { console.error('snapshot failed:', e.message); }
  return cached || { generatedAt: Date.now(), machines: [], agents: [], repos: [], prs: [], merged: [], docs: [], events: [], alarms: [], feeds: collector.status, queue: {} };
}

function broadcast() {
  const snap = snapshot();
  history.record(snap, snap.allEvents).catch(() => {});
  if (snap.hash === lastHash) return;
  lastHash = snap.hash;
  const payload = `event: snapshot\ndata: ${JSON.stringify(snap)}\n\n`;
  for (const res of clients) res.write(payload);
}

let pending = null;
collector.onChange(() => {
  // Coalesce bursts of feed updates into one push.
  if (pending) return;
  pending = setTimeout(() => { pending = null; broadcast(); }, 250);
});

const diffCache = new Map();
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/snapshot') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(cached || snapshot()));
  }
  if (url.pathname === '/api/config') {
    // Same-origin only: no CORS headers, so another site can't read the token.
    // The host check stops DNS rebinding from reaching the token.
    if (!guard.hostOk(req)) return json(res, 403, {});
    return json(res, 200, { token: guard.token, send: sendState(), settings: settingsState(), signing: signingState() });
  }
  if (url.pathname === '/api/send') {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    const st = sendState();
    if (!st.enabled) return json(res, 409, { error: st.reason });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
    const snap = cached || snapshot();
    const known = [...snap.agents.map((a) => a.name), ...(snap.releaseManagers || []).map((r) => r.name)];
    const c = checkNote(body, { knownRecipients: known });
    if (!c.ok) return json(res, 400, { error: c.error });
    let r;
    try { r = collector.sender ? await collector.sender.fn({ note: c.note, dryRun: !!body.dryRun }) : await sendNote({ root: busRoot, config, note: c.note, dryRun: !!body.dryRun }); }
    catch (e) { r = { ok: false, message: String(e.message).slice(0, 200) }; }
    console.log(`Tracegate UI: ${r.dryRun ? 'dry-run' : r.ok ? 'sent' : 'NOT sent'} note to ${c.note.to} re ${c.note.re}${r.message ? ' · ' + r.message : ''}`);
    if (r.ok && !r.dryRun) setTimeout(() => collector.refresh('bus'), 1500);
    return json(res, r.ok ? 200 : 502, r);
  }
  if (url.pathname === '/api/deploy-target') {
    // Change which devices may deploy a project. Same guard as sending (same origin, per-boot token),
    // its own switch, and only devices the pool already lists as deploy-capable. tracegate itself checks
    // again, writes by compare-and-swap and records this machine as the one that changed it.
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    const st = settingsState();
    if (!st.enabled) return json(res, 409, { error: st.reason });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
    const snap = cached || snapshot();
    const c = checkDeployTarget(body, { deployDevices: snap.deployTargets?.deployDevices || [] });
    if (!c.ok) return json(res, 400, { error: c.error });
    let r;
    try { r = await setDeployTarget({ root: collector.deployRoot, config, change: c.change, dryRun: !!body.dryRun }); }
    catch (e) { r = { ok: false, message: String(e.message).slice(0, 200) }; }
    console.log(`Tracegate UI: ${r.dryRun ? 'dry-run' : r.ok ? 'changed' : 'NOT changed'} deploy target for ${c.change.project} → ${c.change.devices.join(', ')}${r.message ? ' · ' + r.message : ''}`);
    if (r.ok && !r.dryRun) await Promise.resolve(collector.refresh('deploy')).catch(() => {});
    return json(res, r.ok ? 200 : 502, r);
  }
  if (url.pathname === '/api/deploy-action') {
    // A deploy request (the settings switch), or an approval, policy or co-sign (the signing switch,
    // off by default). Same guard as sending. tracegate checks every one again, and each device
    // checks a signature against its own signer lists: nothing here grants anything by itself.
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
    const snap = cached || snapshot();
    const c = checkDeployAction(body, { deployTargets: snap.deployTargets });
    if (!c.ok) return json(res, 400, { error: c.error });
    const st = c.signs ? signingState() : settingsState();
    if (!st.enabled) return json(res, 409, { error: st.reason });
    let r;
    try { r = await runDeployAction({ root: collector.deployRoot, config, action: c.action, dryRun: !!body.dryRun }); }
    catch (e) { r = { ok: false, message: String(e.message).slice(0, 200) }; }
    console.log(`Tracegate UI: ${r.dryRun ? 'dry-run' : r.ok ? 'done' : 'NOT done'} deploy ${c.action.kind} for ${c.action.project}${r.message ? ' · ' + r.message : ''}`);
    if (r.ok && !r.dryRun) await Promise.resolve(collector.refresh('deploy')).catch(() => {});
    return json(res, r.ok ? 200 : 502, r);
  }
  if (url.pathname === '/api/deploy-tip') {
    // The commit an approval would name, shown before signing. POST with the token: it runs git.
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
    const r = await resolveTip({ repoRoots: collector.repoRoots?.() || [], project: body.project });
    return json(res, r.error ? 404 : 200, r);
  }
  if (url.pathname === '/api/refresh') {
    // Re-run one feed now (the floor's "Refresh" button). Same guard as sending: same-origin, token.
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    const feed = url.searchParams.get('feed') || '';
    if (!/^[a-z]{2,12}$/.test(feed)) return json(res, 400, { error: 'bad feed' });
    const r = collector.refresh(feed);
    if (!r) return json(res, 404, { error: 'no such feed' });
    await Promise.resolve(r).catch(() => {});
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/pr-diff') {
    // A PR's diff, read with this machine's gh. Code leaves gh only for this page, so it takes the
    // same guard as sending (same origin, per-boot token) and only repos already on the floor.
    if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
    const why = guard.allows(req);
    if (why) return json(res, 403, { error: `refused: ${why}` });
    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return json(res, 400, { error: 'bad request' }); }
    const snap = cached || snapshot();
    const knownRepos = new Set([...snap.prs.map((p) => p.repo), ...snap.repos.map((r) => r.slug).filter(Boolean)]);
    const key = `${body.repo}#${body.number}`;
    const hit = diffCache.get(key);
    if (hit && Date.now() - hit.at < 60000 && !body.fresh) return json(res, 200, hit.r);
    const r = await prDiff({ repo: String(body.repo || ''), number: body.number, knownRepos });
    if (r.ok) { diffCache.set(key, { at: Date.now(), r }); if (diffCache.size > 30) diffCache.delete(diffCache.keys().next().value); }
    return json(res, r.ok ? 200 : r.status || 502, r);
  }
  if (url.pathname === '/api/history') {
    const hours = Math.min(48, Math.max(1, +(url.searchParams.get('hours') || 24)));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(history.query(hours)));
  }
  if (url.pathname === '/api/jams') {
    const hours = Math.min(48, Math.max(1, +(url.searchParams.get('hours') || 24)));
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(history.jamTrend(hours)));
  }
  if (url.pathname === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`retry: 2000\nevent: snapshot\ndata: ${JSON.stringify(cached || snapshot())}\n\n`);
    clients.add(res);
    watch();
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); clients.delete(res); if (!clients.size) maybeUnwatch(); });
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': rel.startsWith('/vendor/') || rel.startsWith('/assets/') ? 'max-age=86400' : 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});

server.listen(config.port, '127.0.0.1', async () => {
  console.log(`Tracegate UI: http://localhost:${config.port}  (host ${collector.host}, dev root ${config.devRoot}, config ${config.file || 'none: defaults'})`);
  console.log(`           demo mode with synthetic data: http://localhost:${config.port}/?demo`);
  await history.load();
  await collector.start();
  if (!clients.size) maybeUnwatch();
  busRoot = (await busRoots(collector.repoRoots())).find(Boolean)?.root || null;
  broadcast();
  const s = collector.status;
  for (const [k, v] of Object.entries(s)) console.log(`  ${v.ok ? '✓' : '✗'} ${v.label.padEnd(16)} ${v.ms ?? '-'} ms ${v.reason ? '· ' + v.reason : ''}`);
});

process.on('SIGINT', () => { collector.stop(); process.exit(0); });
process.on('SIGTERM', () => { collector.stop(); process.exit(0); });
