// Tracegate UI: boot, data stream, interaction, tour.
import * as THREE from 'three';
import { createScene, reducedMotion } from './scene.js';
import { loadAssets } from './assets.js';
import { createWorld } from './world.js';
import { createFx } from './fx.js';
import { createHud } from './hud.js';
import { createDispatch } from './dispatch.js';
import { createDemo } from './demo.js';
import { R } from './names.js';
import { createSound, renderSoundtrack } from './sound.js';
import { createReplay } from './replay.js';
import { createViews, VIEWS } from './views.js';
import { createSpacePanel } from './spacepanel.js';
import { createPersonPanel } from './personpanel.js';
import { loadPerson } from './people.js';
import { createCommand } from './command.js';
import { makeAvatar } from './avatars.js';
import { filterAckedAlarms } from './reds.js';
import { createJamOverlay } from './jam.js';
import { jamTrend } from './jam-score.js';
import { esc } from './palette.js';
import { renderDashboard, wireDashboard } from './dashboard.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const bootMsg = (t) => { $('#boot-msg').textContent = t; };

const S = createScene($('#stage'), $('#labels'));
bootMsg('unloading the robots…');
const assets = await loadAssets((k, name) => bootMsg(`unloading the ${name}… ${Math.round(k * 100)}%`));
const world = createWorld(S, assets);
const views = createViews({ S, world });
const fx = createFx(S, world);

// Selection marker: a slowly turning amber ring under whatever is selected.
const marker = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.3, 48), new THREE.MeshBasicMaterial({ color: 0xf5b324, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
marker.rotation.x = -Math.PI / 2;
marker.visible = false;
S.scene.add(marker);

const sound = createSound();
const dispatch = createDispatch({ toast: (...a) => hud.toast(...a) });
dispatch.configure(new URLSearchParams(location.search).has('demo') ? 'demo' : 'live');
const hud = createHud({
  dispatch,
  onCritical: () => sound.alarm(),
  onFocus: (t) => focus(t),
  onSelect: (t) => { marker.userData.target = t; },
  isWalking: () => S.walk.on,
  onAck: () => { if (lastRaw) ingest(lastRaw); },
  onWalk: (t) => { stopTour(); S.walk.set(true); focus(t); },
  onPoint: (p, how) => {
    stopTour();
    if (how === 'walk') { if (!S.walk.on) S.walk.set(true); S.flyTo(p, { distance: 0 }); }
    else S.flyTo(p, { distance: 30, height: 0.55 });
  },
});

// A stage view (the office tower) owns its scene and answers for where things are.
const locate = (t) => (views.stage ? views.stage.locate(t) : world.locate(t));
function focus(t, opts = {}) {
  const loc = locate(t);
  if (!loc) return;
  views.stage?.focus?.(t);
  // In the tower, look straight into the floor: from above you would see only the slab.
  if (views.stage) {
    // The tower is slim: from a raised front corner you see to the back wall of a floor.
    // With the floors above lifted off, a higher view sees down into the room.
    const distance = Math.max(8, loc.size * 1.25);
    S.flyTo(loc.pos, { azimuth: 0.45, ...opts, distance, height: 0.42 });
    return;
  }
  S.flyTo(loc.pos, { distance: Math.max(10, loc.size * 1.6), ...opts });
}

const demoFloor = params.has('demo') ? createDemo() : null;
// Every event plays through the effects and, in the hive, as a waggle dance or a honey glow.
const fxAll = { play: (e) => { if (!views.stage) fx.play(e); views.event(e); }, tick: (dt) => fx.tick(dt) };
const replay = createReplay({ world, fx: fxAll, hud, sound, source: demoFloor ? () => demoFloor.history() : null });
const live = (e) => { if (replay.active) return; fxAll.play(e); sound.event(e); };

S.onTick((dt, t) => {
  if (views.stage) views.stage.tick(dt, t); else world.tick(dt, t);
  jam?.tick(t);
  fx.tick(dt);
  replay.tick(dt);
  const tgt = marker.userData.target;
  const loc = tgt && locate(tgt);
  marker.visible = !!loc;
  if (loc) {
    marker.position.copy(loc.pos).setY((loc.floorY ?? 0) + 0.25);
    const s = Math.max(1, Math.min(3.5, loc.size / 7));
    marker.scale.setScalar(s * (1 + 0.05 * Math.sin(t * 4)));
    marker.rotation.z = t * 0.5;
  }
});

// ------------------------------------------------------------------ data
const seen = new Set();
let first = true;
function walkBounds() {
  // Keep walkers on the plant: the halls, the port behind them and the gate and office beside the hub.
  S.walk.setStep(views.stage?.walkStep || null);
  if (views.stage) { S.walk.setBounds(views.stage.walkBounds()); return; }
  const L = world.layout;
  if (!L) return;
  let minX = -60, maxX = 60, maxZ = 40;
  for (const h of L.halls.values()) {
    minX = Math.min(minX, h.center.x - h.w / 2);
    maxX = Math.max(maxX, h.center.x + h.w / 2);
    maxZ = Math.max(maxZ, h.center.z + h.d / 2);
  }
  S.walk.setBounds({ minX: minX - 12, maxX: maxX + 12, minZ: -75, maxZ: maxZ + 12 });
}
let lastRaw = null;
// Tell the user when a note sent through a release manager is answered: relayed, or why not.
const relaySeen = new Map();
function relayNews(snap) {
  for (const r of snap.relays || []) {
    const was = relaySeen.get(r.id);
    relaySeen.set(r.id, r.status);
    if (was === undefined || was === r.status) continue;
    const t = { type: 'agent', id: snap.agents.find((a) => a.name === r.agent)?.id };
    if (r.status === 'relayed') hud.toast(`✓ ${R.agent(r.by || 'The release manager')} passed your note to ${R.agent(r.agent)}`, 'good', t.id ? t : null);
    else if (r.status === 'failed') hud.toast(`✗ Your note to ${R.agent(r.agent)} wasn't relayed: ${R.text(r.reason || 'no reason given')}`, '', t.id ? t : null);
    else if (r.status === 'late') hud.toast(`Your note to ${R.agent(r.agent)} has no answer yet${r.listening ? '' : ': its release manager isn\'t listening'}`, '', t.id ? t : null);
  }
}
function ingest(snap) {
  relayNews(snap);
  // Reds you acknowledged drop out of the alarms (and the storm) until they go red again.
  lastRaw = snap;
  snap = filterAckedAlarms({ ...snap, alarms: [...(snap.alarms || [])] });
  world.update(snap);
  views.update(snap);
  if (views.current === 'dashboard') renderDashboard($('#dashboard'), snap);
  walkBounds();
  if (jam?.on) { jam.sync(snap); renderJams(); }
  { const local = snap.agents.filter((a) => !a.remote); sound.activity(local.length ? local.filter((a) => a.state === 'working' || a.state === 'thinking').length / local.length : 0); }
  hud.update(snap);
  const fresh = snap.events.filter((e) => !seen.has(e.id));
  for (const e of snap.events) seen.add(e.id);
  if (first) {
    first = false;
    // Bring the floor to life at once: replay the last few minutes, quickly.
    const recent = fresh.filter((e) => Date.now() - e.at < 20 * 60e3).slice(-10);
    recent.forEach((e, i) => setTimeout(() => live(e), 1200 + i * 700));
    hud.markSeen(snap.events.map((e) => e.id));
    $('#boot').classList.add('gone');
    goHome({ duration: 2.6 });
    return;
  }
  fresh.forEach((e, i) => setTimeout(() => live(e), i * 450));
}

const demo = params.has('demo');
if (demo) {
  $('#mode-badge').hidden = false;
  $('#mode-badge').textContent = 'demo';
  const d = demoFloor;
  ingest(d.snapshot);
  setInterval(() => ingest(d.pulse()), 2200);
} else {
  bootMsg('clocking in with the collector…');
  let gotOne = false;
  const es = new EventSource('/api/stream');
  es.addEventListener('snapshot', (m) => { gotOne = true; ingest(JSON.parse(m.data)); });
  es.onerror = () => {
    if (!gotOne) {
      bootMsg('no collector here: showing the demo floor');
      setTimeout(() => { location.search = '?demo'; }, 1500);
    } else hud.toast('Lost the collector: retrying…');
  };
}

// ------------------------------------------------------------------ interaction
let down = null;
S.renderer.domElement.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
S.renderer.domElement.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const p = S.pickAt(e.clientX, e.clientY);
  stopTour();
  hud.select(p ? { type: p.type, id: p.id } : null, false);
});
S.renderer.domElement.addEventListener('dblclick', (e) => {
  const p = S.pickAt(e.clientX, e.clientY);
  if (p) { hud.select({ type: p.type, id: p.id }, false); S.flyTo(p.object.getWorldPosition(new THREE.Vector3()), { distance: 12 }); }
  else if (S.walk.on) {
    // On foot, double-clicking the floor strolls to that spot.
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), S.camera);
    const spot = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -S.walk.ground), new THREE.Vector3());
    if (spot && spot.distanceTo(S.camera.position) < 120) S.flyTo(spot, { distance: 0 });
  }
});
let hoverRaf = 0;
S.renderer.domElement.addEventListener('pointermove', (e) => {
  if (hoverRaf) return;
  hoverRaf = requestAnimationFrame(() => {
    hoverRaf = 0;
    if (e.buttons) { hud.tooltip(null); return; }
    const p = S.pickAt(e.clientX, e.clientY);
    hud.tooltip(p, e.clientX, e.clientY);
    S.renderer.domElement.style.cursor = p ? 'pointer' : 'default';
  });
});
S.renderer.domElement.addEventListener('pointerleave', () => hud.tooltip(null));
// Right-click (without dragging: right-drag still pans) opens the action menu for what is under the cursor.
let rdown = null;
S.renderer.domElement.addEventListener('pointerdown', (e) => { if (e.button === 2) rdown = { x: e.clientX, y: e.clientY }; });
S.renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
S.renderer.domElement.addEventListener('pointerup', (e) => {
  if (e.button !== 2 || !rdown || Math.hypot(e.clientX - rdown.x, e.clientY - rdown.y) > 5) return;
  rdown = null;
  const p = S.pickAt(e.clientX, e.clientY);
  if (p) return hud.openMenu({ type: p.type, id: p.id }, e.clientX, e.clientY);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), S.camera);
  const spot = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
  if (spot) hud.openMenu(null, e.clientX, e.clientY, { point: spot });
});

const toggle = (btn, on) => btn.setAttribute('aria-pressed', String(on));
// The health pill: show what needs you (closing any inspector over it), or hide the panel.
$('#btn-alarms').onclick = () => {
  if (document.body.classList.contains('inspecting')) { hud.select(null); $('#andon').hidden = false; }
  else $('#andon').hidden = !$('#andon').hidden;
  $('#btn-alarms').setAttribute('aria-expanded', String(!$('#andon').hidden));
};
$('#btn-labels').onclick = () => { const on = document.body.classList.toggle('no-labels'); toggle($('#btn-labels'), !on); };
$('#btn-redact').onclick = () => { R.on = !R.on; toggle($('#btn-redact'), R.on); hud.rerender(); if (world.snapshot) world.update(world.snapshot); hud.toast(R.on ? 'Privacy mode: codenames on, text masked' : 'Privacy mode off'); };
$('#btn-weather').onclick = () => {
  const on = !views.atmosphere.on;
  views.atmosphere.on = on;
  toggle($('#btn-weather'), on);
  try { localStorage.setItem('tracegate-ui.weather', on ? '1' : '0'); } catch { /* private mode */ }
  hud.toast(on ? 'Weather on: the sky follows your clock, storms follow alarms' : 'Weather off');
};
try { if (localStorage.getItem('tracegate-ui.weather') === '0') { views.atmosphere.on = false; toggle($('#btn-weather'), false); } } catch { /* private mode */ }
// Where's the jam: heat on the cells, and the top five with their reasons.
var jam = createJamOverlay({ scene: S.scene, world });
// The trend: the collector samples the jam every 10 min; refetched at most once a minute while shown.
let jamSamples = [];
let jamFetchedAt = 0;
async function refreshJamTrend() {
  if (demo || Date.now() - jamFetchedAt < 60e3) return;
  jamFetchedAt = Date.now();
  const r = await fetch('/api/jams?hours=24').then((x) => x.json()).catch(() => null);
  if (r?.samples) { jamSamples = r.samples; renderJams(); }
}
const TREND = { worse: ['▲', 'getting worse'], better: ['▼', 'easing'], flat: ['▬', 'steady'], new: ['', 'no trend yet'] };
function spark(series) {
  if (series.length < 2) return '';
  const t0 = series[0][0], t1 = series.at(-1)[0], max = Math.max(1, ...series.map((x) => x[1]));
  const pts = series.map(([t, v]) => `${(((t - t0) / Math.max(1, t1 - t0)) * 60).toFixed(1)},${(16 - (v / max) * 14).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 60 18" aria-hidden="true"><polyline points="${pts}"/></svg>`;
}
function renderJams() {
  const el = $('#jam-list');
  if (!jam.on) { el.hidden = true; return; }
  const repos = world.snapshot?.repos || [];
  const name = (id) => R.repo(repos.find((r) => r.id === id)?.name || String(id).split('/').pop());
  const top = jam.jams.filter((j) => j.heat >= 0.08).slice(0, 5);
  refreshJamTrend();
  const trendHtml = (id) => {
    const tr = jamTrend(jamSamples, id);
    const [arrow, words] = TREND[tr.dir];
    return `<span class="trend ${tr.dir}" title="Last 24 h: ${words}${tr.dir === 'new' ? '' : ` (${tr.delta > 0 ? '+' : ''}${tr.delta})`}">${spark(tr.series)}${arrow}</span>`;
  };
  el.hidden = false;
  el.innerHTML = `<h3>Where's the jam <button class="x" aria-label="Turn it off">✕</button></h3>${top.map((j) => `<button class="jam-row" data-id="${esc(j.id)}"><span class="heat" style="--h:${j.heat.toFixed(2)}"></span><span class="jam-text"><b>${esc(name(j.id))}</b><br><span class="why">${esc(j.reasons.slice(0, 3).join(' · '))}</span></span>${trendHtml(j.id)}</button>`).join('') || '<p class="why">Nothing is stuck right now.</p>'}`;
}
function setJam(on) {
  jam.set(on);
  toggle($('#btn-jam'), on);
  if (on && world.snapshot) jam.sync(world.snapshot);
  renderJams();
  try { localStorage.setItem('tracegate-ui.jam', on ? '1' : '0'); } catch { /* private mode */ }
}
$('#btn-jam').onclick = () => { setJam(!jam.on); hud.toast(jam.on ? 'Where\'s the jam: the hotter the cell, the more is stuck there' : 'Jam heat off'); };
$('#jam-list').addEventListener('click', (e) => {
  if (e.target.closest('.x')) return setJam(false);
  const row = e.target.closest('.jam-row');
  if (row) hud.select({ type: 'repo', id: row.dataset.id }, true);
});
try { if (localStorage.getItem('tracegate-ui.jam') === '1') setJam(true); } catch { /* private mode */ }
$('#btn-sound').onclick = () => { const on = sound.toggle(); toggle($('#btn-sound'), on); hud.toast(on ? 'Sound on' : 'Sound off'); };
$('#btn-help').onclick = () => { $('#help').hidden = false; };
$('#help-close').onclick = () => { $('#help').hidden = true; };
$('#help').addEventListener('click', (e) => { if (e.target.id === 'help') $('#help').hidden = true; });
$('#btn-tour').onclick = () => (touring ? stopTour() : document.body.classList.contains('flat') ? hud.toast('The tour is in the 3D views: Islands or Office (V)') : startTour());
$('#btn-walk').onclick = () => { if (document.body.classList.contains('flat')) { hud.toast('Walking is in the 3D views: Islands or Office (V)'); return; } stopTour(); S.walk.toggle(); };
// Views: the same floor as a hive, a factory, a city, islands or an office.
const seg = $('#view-seg');
seg.innerHTML = VIEWS.map((v) => `<button data-view="${v.id}" aria-pressed="false" title="${v.label} view (V cycles)">${v.label}</button>`).join('');
seg.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) views.set(b.dataset.view); });
const showView = (id) => {
  for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.view === id));
  document.body.dataset.view = id;
  // The dashboard: cards instead of a scene. Walking and the tour are 3D only.
  const flat = !!VIEWS.find((v) => v.id === id)?.flat;
  document.body.classList.toggle('flat', flat);
  $('#dashboard').hidden = !flat;
  if (flat) { stopTour(); S.walk.set(false); renderDashboard($('#dashboard'), world.snapshot); }
};
wireDashboard($('#dashboard'), (t) => { stopTour(); hud.select(t, false); });
const avatarFor = (id) => (views.stage?.avatar ? views.stage.avatar(avatarPerson()) : makeAvatar(id, { isLand: views.isLand, person: avatarPerson() }));
views.onSelect((t) => { stopTour(); hud.select(t, true); });
let wasFlat = !!VIEWS.find((x) => x.id === views.current)?.flat;
views.onChange((id) => { const flat = !!VIEWS.find((x) => x.id === id)?.flat; if (wasFlat && !flat) setTimeout(() => goHome({ duration: 1.2 }), 60); wasFlat = flat; showView(id); renderFloors(); sound.view(id); S.walk.setAvatar(avatarFor(id)); walkBounds(); if (touring) { stopTour(); startTour(); } hud.announce(`${VIEWS.find((x) => x.id === id).label} view`); });
views.set(views.initial);
function switchCam() {
  S.walk.setThird(!S.walk.third);
  hud.toast(S.walk.third ? 'Walking as yourself, seen from behind (G for your own eyes)' : 'Through your own eyes (G to see yourself)');
}
S.walk.onChange((on) => {
  toggle($('#btn-walk'), on);
  document.body.classList.toggle('walking', on);
  hud.announce(on ? 'Walking: W A S D or arrows to move, Shift to run, drag to look, Esc to stop' : 'Back to the overview');
  if (on) hud.toast('On foot: WASD or arrows · Shift run · drag to look · scroll to zoom · G own eyes · double-click to stroll there · F or Esc to stop');
});
if (params.has('privacy')) $('#btn-redact').click();

// The part of the window the panels leave free, in pixels.
function freeRect() {
  const shown = (el) => el && !el.hidden && el.getClientRects().length > 0 && getComputedStyle(el).opacity !== '0' && !document.body.classList.contains('capture');
  let x0 = 0, x1 = innerWidth, y0 = 0, y1 = innerHeight;
  const top = $('#topbar'); if (shown(top)) y0 = top.getBoundingClientRect().bottom;
  const tick = $('#ticker'); if (shown(tick)) y1 = tick.getBoundingClientRect().top;
  for (const id of ['#explorer', '#floor-picker']) { const el = $(id); if (shown(el)) x0 = Math.max(x0, el.getBoundingClientRect().right); }
  for (const id of ['#andon', '#inspector']) { const el = $(id); if (shown(el)) x1 = Math.min(x1, el.getBoundingClientRect().left); }
  if (x1 - x0 < 240) { x0 = 0; x1 = innerWidth; }
  return { x0, x1, y0, y1 };
}
// In the tower the picture is centred on that free part (a lens shift), checked a few times a second.
function syncLens() {
  if (!views.stage || S.walk.on) { S.setLens(0, 0); return; }
  const r = freeRect();
  S.setLens((r.x0 + r.x1) / 2 - innerWidth / 2, (r.y0 + r.y1) / 2 - innerHeight / 2);
}
setInterval(syncLens, 250);
// Fly to where a box fills about 88% of the free part of the screen, seen from the given side.
function frameBox(box, { azimuth = 0.45, height = 0.3, fill = 0.95, ...opts } = {}) {
  const r = freeRect();
  const halfW = (r.x1 - r.x0) / 2, halfH = (r.y1 - r.y0) / 2;
  const centre = box.getCenter(new THREE.Vector3());
  const cam = S.camera.clone();
  cam.clearViewOffset();
  const dir = new THREE.Vector3(Math.sin(azimuth), 0, Math.cos(azimuth));
  const corners = [];
  for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
  const p = new THREE.Vector3();
  let dist = box.getSize(new THREE.Vector3()).length();
  for (let k = 0; k < 10; k++) {
    cam.position.copy(centre).addScaledVector(dir, dist * Math.cos(Math.asin(height) * 0.9)).add(new THREE.Vector3(0, dist * height, 0));
    cam.lookAt(centre); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    let reach = 0;
    for (const c of corners) {
      p.copy(c).project(cam);
      if (p.z > 1) { reach = 3; break; }
      reach = Math.max(reach, Math.abs(p.x * innerWidth / 2) / halfW, Math.abs(p.y * innerHeight / 2) / halfH);
    }
    dist *= Math.max(0.5, Math.min(2, reach / fill));
  }
  S.flyTo(centre, { distance: Math.max(6, Math.min(300, dist)), height, azimuth, ...opts });
}
// One floor of the tower: the floors above lift off and the camera looks down into it.
function goFloor(y) {
  const stage = views.stage;
  if (!stage) return;
  stopTour();
  stage.setSection?.(true);
  stage.floorStep?.(y, 0); // the lift comes to that floor
  if (S.walk.on) S.walk.setGround(y);
  else if (stage.floorBounds) frameBox(stage.floorBounds(y), { azimuth: 0.28, height: 0.55, fill: 0.94 });
  hud.toast(stage.floorName(y));
  renderFloors();
}
// The floor picker: the building's floors, top down, like the buttons in a lift. Each says what the
// floor is and how it is doing; the one you are looking at is lit.
var floorsSig = '';
function renderFloors() {
  const floorPicker = $('#floor-picker');
  const stage = views.stage;
  if (!stage?.directory) { floorPicker.hidden = true; floorsSig = ''; return; }
  floorPicker.hidden = false;
  const cur = stage.current?.();
  const list = stage.directory();
  const sig = JSON.stringify([list, cur]);
  if (sig === floorsSig) return;
  floorsSig = sig;
  floorPicker.innerHTML = `<div class="fp-head">Floors <span>PgUp · PgDn</span></div>
    ${list.map((f) => `<button class="fp-floor${cur != null && Math.abs(cur - f.y) < 0.5 ? ' on' : ''}${f.tone ? ` ${f.tone}` : ''}" data-y="${f.y}" aria-pressed="${cur != null && Math.abs(cur - f.y) < 0.5}">
      <b>${esc(f.level)}</b><span><em>${esc(f.name)}</em><small>${esc(f.sub || '')}</small></span></button>`).join('')}
    <button class="fp-all${cur == null ? ' on' : ''}" data-all="1" aria-pressed="${cur == null}">Whole building <kbd>H</kbd></button>`;
}
$('#floor-picker').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.all) { stopTour(); S.walk.set(false); goHome(); setTimeout(renderFloors, 50); return; }
  goFloor(+b.dataset.y);
});
setInterval(() => { if (views.stage) renderFloors(); }, 400);

// Home / Fit: the whole campus in view, however big the layout makes it. Like openflow3d's frameAll:
// start from the bounds' size, then tighten or back off until the layout's corners fill about 90% of
// the part of the screen the panels leave free.
function goHome(opts = {}) {
  if (views.stage) {
    // A diorama is shown from the front, a little to one side and a little above.
    views.stage.setSection?.(false);
    if (views.stage.bounds) { frameBox(views.stage.bounds(), { azimuth: 0.45, height: 0.3, ...opts }); return; }
    const h = views.stage.home();
    S.flyTo(h.target, { distance: h.size * 1.55, height: h.height ?? 0.3, azimuth: h.azimuth ?? 0.5, ...opts });
    return;
  }
  const b = world.layout?.bounds;
  if (!b) { S.flyTo(new THREE.Vector3(0, 0, 4), { distance: 120, height: 0.62, azimuth: 0.15, ...opts }); return; }
  const height = 0.62, azimuth = opts.azimuth ?? 0.15;
  const free = (() => {
    const l = $('#explorer')?.getBoundingClientRect(), r = $('#andon')?.getBoundingClientRect();
    const left = l && l.width && !document.body.classList.contains('capture') ? l.right : 0;
    const right = r && r.width && !document.body.classList.contains('capture') ? r.left : innerWidth;
    return { x0: left / innerWidth * 2 - 1, x1: right / innerWidth * 2 - 1 };
  })();
  const cx = (free.x0 + free.x1) / 2, half = Math.max(0.3, (free.x1 - free.x0) / 2);
  const centre = b.center.clone();
  const cam = S.camera.clone();
  const dir = new THREE.Vector3(Math.sin(azimuth), 0, Math.cos(azimuth));
  const corners = [];
  for (const x of [b.minX, b.maxX]) for (const z of [b.minZ, b.maxZ]) for (const y of [0, 3]) corners.push(new THREE.Vector3(x, y, z));
  const p = new THREE.Vector3();
  let dist = Math.max(30, b.size * 0.8);
  for (let k = 0; k < 8; k++) {
    cam.position.copy(centre).addScaledVector(dir, dist * Math.cos(Math.asin(height) * 0.9)).add(new THREE.Vector3(0, dist * height, 0));
    cam.lookAt(centre); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    let reach = 0;
    for (const c of corners) {
      p.copy(c).project(cam);
      if (p.z > 1) { reach = 2; break; }
      reach = Math.max(reach, Math.abs(p.x - cx) / half, Math.abs(p.y) / 0.82);
    }
    dist *= Math.max(0.6, Math.min(1.8, reach / 0.9));
  }
  S.flyTo(centre, { distance: Math.max(25, Math.min(300, dist)), height, azimuth, ...opts });
}
// Your person, unless asked for the old stand-ins.
function avatarPerson() { return params.has('simple-avatar') ? null : loadPerson(); }
const personPanel = createPersonPanel({ el: $('#person'), onChange: () => S.walk.setAvatar(avatarFor(views.current)) });

// Popovers in the top bar: feeds and "more" (labels, sound, privacy, legend).
function popover(btn, pop) {
  const set = (open) => { pop.hidden = !open; btn.setAttribute('aria-expanded', String(open)); };
  btn.addEventListener('click', (e) => { e.stopPropagation(); const open = pop.hidden; for (const p of document.querySelectorAll('.popover')) p.hidden = true; set(open); if (open) pop.querySelector('button')?.focus(); });
  document.addEventListener('pointerdown', (e) => { if (!pop.hidden && !pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) set(false); });
  // Esc closes it even when focus has left it (a choice re-renders its buttons).
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden && !pop.contains(document.activeElement)) set(false); });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); set(false); if (btn.offsetParent) btn.focus(); else document.activeElement?.blur?.(); } });
  return set;
}
popover($('#btn-feeds'), $('#feeds'));
const closeMore = popover($('#btn-more'), $('#more'));
$('#more').addEventListener('click', (e) => { if (e.target.closest('#btn-help')) closeMore(false); });
// Layout: opened from the "more" menu (or Y), shown in its own popover.
const spacePanel = createSpacePanel({ el: $('#space'), views, labelOf: (id) => VIEWS.find((v) => v.id === id)?.label || id });
const setSpaceOpen = popover($('#btn-space'), $('#space'));
$('#btn-space').addEventListener('click', () => spacePanel.render(), true); // fresh values before it opens
const setPersonOpen = popover($('#btn-person'), $('#person'));
$('#btn-person').addEventListener('click', () => personPanel.open(), true);
function openPerson() { for (const p of document.querySelectorAll('.popover')) p.hidden = true; personPanel.open(); setPersonOpen(true); }
$('#btn-fit').onclick = () => { stopTour(); S.walk.set(false); goHome(); };
function openSpace() { for (const p of document.querySelectorAll('.popover')) p.hidden = true; spacePanel.render(); setSpaceOpen(true); $('#space input:not([disabled])')?.focus(); }

const command = createCommand({
  snapshot: () => world.snapshot,
  select: (t) => { stopTour(); hud.select(t, true); },
  menu: (t, x, y) => hud.openMenu(t, x, y),
  actions: () => [
    ...VIEWS.map((v) => ({ label: `${v.label} view`, hint: views.current === v.id ? 'current' : 'switch view', key: 'V', words: 'view switch look', run: () => views.set(v.id) })),
    { label: S.walk.on ? 'Stop walking' : 'Walk the floor', hint: S.walk.third ? 'as yourself, seen from behind' : 'through your own eyes', key: 'F', words: 'walk', run: () => $('#btn-walk').click() },
    { label: S.walk.third ? 'Walk through your own eyes' : 'Walk as yourself, seen from behind', hint: 'on foot, by kayak or on a desk chair', key: 'G', words: 'avatar third person first person camera eyes', run: () => switchCam() },
    { label: touring ? 'Stop the tour' : 'Start the cinematic tour', key: 'T', words: 'tour cinematic', run: () => $('#btn-tour').click() },
    { label: replay.active ? 'Back to live' : 'Replay the last day', key: 'R', words: 'replay history timeline', run: () => $('#btn-replay').click() },
    { label: 'What needs you', hint: 'show or hide the panel', key: 'A', words: 'alarms andon needs', run: () => $('#btn-alarms').click() },
    { label: 'Home: the whole floor', key: 'H', words: 'home overview reset camera', run: () => { stopTour(); S.walk.set(false); goHome(); } },
    { label: 'Your person: who you are when you walk', key: 'U', words: 'person avatar human character me pov walk look appearance', run: openPerson },
    { label: 'Layout: cell size, walkways, spacing', key: 'Y', words: 'layout spacing grid cell size aisle walkway rows columns compact footprint', run: openSpace },
    { label: `Weather ${views.atmosphere.on ? 'off' : 'on'}`, hint: 'sky follows your clock; storms follow alarms', words: 'weather sky rain storm time day night', run: () => $('#btn-weather').click() },
    { label: `Sound ${sound.on ? 'off' : 'on'}`, key: 'S', words: 'sound audio mute', run: () => $('#btn-sound').click() },
    { label: `Labels ${document.body.classList.contains('no-labels') ? 'on' : 'off'}`, key: 'L', words: 'labels names', run: () => $('#btn-labels').click() },
    { label: `Privacy mode ${R.on ? 'off' : 'on'}`, hint: 'codenames for recordings', key: 'P', words: 'privacy redact smoke record', run: () => $('#btn-redact').click() },
    { label: 'Refresh every feed', words: 'refresh reload feeds', run: async () => { for (const k of Object.keys(world.snapshot?.feeds || {})) await dispatch.refresh(k); hud.toast('Refreshed every feed', 'good'); } },
    { label: 'Where\'s the jam', key: 'J', hint: 'heat where work is stuck', words: 'jam heat map stuck bottleneck waiting', run: () => $('#btn-jam').click() },
    { label: 'Legend and keys', key: '?', words: 'help legend keys shortcuts', run: () => { $('#help').hidden = false; } },
    { label: 'Clear the ticker focus', words: 'ticker filter all events', run: () => hud.focusTicker(null) },
  ],
});
$('#btn-cmd').onclick = () => command.open();

window.addEventListener('keydown', (e) => {
  if (e.target.matches?.('input, textarea, select') || !document.querySelector('#send-dialog').hidden || command.isOpen || document.querySelector('#diff')?.hidden === false) return;
  const k = e.key.toLowerCase();
  if (k === '/') { e.preventDefault(); $('#search').focus(); }
  else if (k === 't') $('#btn-tour').click();
  else if (k === 'f') $('#btn-walk').click();
  else if (k === 'g') switchCam();
  else if (k === 'v') views.cycle();
  else if ((e.key === 'PageUp' || e.key === 'PageDown') && views.stage?.floorStep) {
    // The tower's lift: a floor up or down, walking or looking.
    e.preventDefault();
    const dir = e.key === 'PageUp' ? 1 : -1;
    const from = S.walk.on ? S.walk.ground : views.stage.floorAt(S.controls.target);
    // Standing in the lift car: ride it. Anywhere else, the key is a shortcut to the next floor.
    const ride = S.walk.on && views.stage.liftRide?.(dir);
    if (ride) { hud.toast(`Lift ${dir > 0 ? 'up' : 'down'} to ${ride}`); return; }
    const y = views.stage.floorStep(from, dir);
    goFloor(y);
  }
  else if (k === 'r') $('#btn-replay').click();
  else if (k === 's') $('#btn-sound').click();
  else if (k === ' ') { e.preventDefault(); replay.togglePause(); }
  else if (k === 'a') $('#btn-alarms').click();
  else if (k === 'l') $('#btn-labels').click();
  else if (k === 'j') $('#btn-jam').click();
  else if (k === 'p') $('#btn-redact').click();
  else if (k === 'h') { stopTour(); S.walk.set(false); goHome(); }
  else if (k === 'y') { e.preventDefault(); openSpace(); }
  else if (k === 'u') { e.preventDefault(); openPerson(); }
  else if (k === '?') $('#help').hidden = !$('#help').hidden;
  else if (k === 'escape') {
    // First Esc closes what is open; with nothing open it steps off the floor.
    if (!$('#help').hidden || hud.selected) { $('#help').hidden = true; hud.select(null); }
    else S.walk.set(false);
    stopTour();
  }
  else if (/^[1-9]$/.test(k)) {
    const ms = [...(world.snapshot?.machines || [])].sort((a, b) => b.local - a.local);
    const m = ms[+k - 1];
    if (m) hud.select({ type: 'machine', id: m.id }, true);
  }
});

// ------------------------------------------------------------------ tour
// A cinematic loop for the big screen and the YouTube cut: wide, then each part of the plant.
var touring = false; // var: the view listener above can run before this line
let andonBefore = false;
let tourTimer = null;
let caption = null;
// Each view tells the same story in its own words.
const TOUR_WORDS = {
  islands: { machine: ['The home concourse', (n) => `${n} sessions packing commits for the flight`], bus: ['The control tower', 'Every machine talks to the release bus, the airport’s air traffic control'], remote: [null, 'Another island, reached across the sea'], port: ['Tracegate International', (n) => `${n} open PRs riding the baggage carousels`], lost: ['Lost luggage', (n) => `${n} bags (PRs) nobody has claimed`], queue: ['Runway 09', 'Trains board at the gates; the batch in the gate holds short; a release that goes live takes off'] },
  office: { machine: [null, (n) => `${n} sessions at their desks, one floor per machine`], bus: ['The tube station', 'Notes between machines ride the pneumatic tube up the tower'], remote: [null, 'Another machine: its own floor of the tower'], port: ['The library', (n) => `${n} open PRs on the shelves, a bookcase per repo`], lost: ['Lost & found', (n) => `${n} PRs left in the basement`], docs: ['The card catalogue', (n) => `${n} ADRs and RFCs stuck`], queue: ['The mail room', 'What we ship goes out as parcels and envelopes'] },
};
function shots() {
  const snap = world.snapshot;
  if (!snap) return [];
  const words = TOUR_WORDS[views.current] || {};
  const say = (k, title, sub, n) => {
    const w = words[k] || [];
    const pick = (x, d) => (x == null ? d : typeof x === 'function' ? x(n) : x);
    return { title: pick(w[0], title), sub: pick(w[1], sub) };
  };
  const busiest = [...snap.agents].filter((a) => !a.remote).sort((a, b) => (b.subagents?.filter((s) => !s.finished).length || 0) - (a.subagents?.filter((s) => !s.finished).length || 0))[0];
  const remoteHall = snap.machines.find((m) => !m.local);
  const lostN = snap.prs.filter((p) => p.health === 'lost').length;
  const local = snap.agents.filter((a) => !a.remote).length;
  const subs = busiest?.subagents?.filter((s) => !s.finished).length || 0;
  const stuck = snap.docs.filter((d) => d.stuck).length;
  const shot = (t, k, title, sub, n, cam) => ({ t, ...say(k, title, sub, n), ...cam });
  const list = [
    shot({ type: 'machine', id: snap.host }, 'machine', R.host(snap.machines.find((m) => m.local)?.name || 'This machine'), `${local} Claude Code sessions at their benches`, local, { d: 70, az: 0.5 }),
    busiest && shot({ type: 'agent', id: busiest.id }, 'agent', R.agent(busiest.name), `${subs} subagents fetching from their worktrees`, subs, { d: 14, az: -0.6 }),
    shot({ type: 'bus', id: 'hub' }, 'bus', 'The release bus', 'Notes between machines ride the tubes', 0, { d: 46, az: 0.9, h: 0.45 }),
    remoteHall && shot({ type: 'machine', id: remoteHall.id }, 'remote', R.host(remoteHall.name), 'Another computer, seen through the bus', 0, { d: 40, az: -0.4 }),
    shot({ type: 'repo-prs', id: snap.repos.find((r) => r.slug)?.slug }, 'port', 'The GitHub port', `${snap.prs.length} open PRs waiting at the docks`, snap.prs.length, { d: 50, az: 0.2 }),
    lostN && shot({ type: 'lost', id: '*' }, 'lost', 'Lost & found', `${lostN} PRs nobody is holding`, lostN, { d: 24, az: -0.9 }),
    shot({ type: 'docs', id: '*' }, 'docs', 'The design office', `${stuck} ADRs and RFCs stuck`, stuck, { d: 30, az: 0.1, h: 0.35 }),
    shot({ type: 'queue', id: '*' }, 'queue', 'The release gate', 'Merge trains, gates and deploys', 0, { d: 34, az: 0.7 }),
  ].filter(Boolean);
  return list;
}
function startTour() {
  S.walk.set(false);
  touring = true;
  document.body.classList.add('tour');
  toggle($('#btn-tour'), true);
  andonBefore = $('#andon').hidden;
  $('#andon').hidden = true;
  hud.select(null);
  let i = 0;
  const list = shots();
  const next = () => {
    if (!touring) return;
    const s = list[i % list.length];
    i++;
    focus(s.t, { distance: s.d, azimuth: s.az, height: s.h ?? 0.55, duration: 2.6 });
    caption?.remove();
    caption = document.createElement('div');
    caption.className = 'tour-caption';
    caption.innerHTML = `${s.title}<small>${s.sub}</small>`;
    document.body.appendChild(caption);
    hud.announce(`${s.title}. ${caption.querySelector('small')?.textContent || ''}`);
    tourTimer = tourClock + 7; // on the floor's clock, so a captured tour cuts at the same frames
  };
  tourNext = next;
  next();
}
function stopTour() {
  if (!touring) return;
  touring = false;
  tourTimer = null;
  caption?.remove();
  caption = null;
  document.body.classList.remove('tour');
  $('#andon').hidden = andonBefore;
  toggle($('#btn-tour'), false);
}
// Slow orbit while touring makes every shot a moving shot.
let tourClock = 0;
let tourNext = null;
S.onTick((dt) => {
  tourClock += dt;
  if (touring && tourTimer != null && tourClock >= tourTimer) { tourTimer = null; tourNext?.(); }
  if (touring && !S.isFlying() && !reducedMotion()) {
    const off = S.camera.position.clone().sub(S.controls.target);
    off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.06);
    S.camera.position.copy(S.controls.target).add(off);
  }
});
if (params.has('tour') && !params.has('capture')) setTimeout(startTour, 4000);
if (params.has('walk')) setTimeout(() => S.walk.set(true), 3200);

// ------------------------------------------------------------------ capture
// ?capture: no wall clock. scripts/capture.mjs calls window.render(t) for each frame (t in seconds of
// video), which steps the floor in 1/60 s steps up to t and draws once, so a video comes out the same
// however slowly the frames render. The replay plays the last day at ?speed (default 300×), ?tour
// moves the camera, and window.soundtrack() renders the sound of everything that played.
if (params.has('capture')) {
  document.body.classList.add('capture');
  const speed = +params.get('speed') || 300;
  let simT = 0;
  const cues = sound.record(() => simT);
  let wavB64 = '';
  window.render = (t) => {
    while (simT < t - 1e-9) { const dt = Math.min(1 / 60, t - simT); simT += dt; S.step(dt, simT); }
    S.draw();
  };
  window.renderReady = (async () => {
    while (!world.snapshot) await new Promise((r) => setTimeout(r, 100));
    window.render(3); // the opening fly-in
    replay.setSpeed(speed);
    await replay.enter();
    if (params.has('tour')) startTour();
    const span = replay.span;
    window.duration = span ? (span.until - span.since) / 1000 / speed : 60;
    simT = 0; tourClock = 0; if (tourTimer != null) tourTimer = 7; cues.length = 0;
    return window.duration;
  })();
  window.soundtrack = async () => {
    const wav = await renderSoundtrack(cues, simT + 1, views.current);
    let s = '';
    for (let i = 0; i < wav.length; i += 0x8000) s += String.fromCharCode(...wav.subarray(i, i + 0x8000));
    wavB64 = btoa(s);
    return Math.ceil(wavB64.length / 4e6);
  };
  window.soundChunk = (i) => wavB64.slice(i * 4e6, (i + 1) * 4e6);
} else S.start();
if (params.has('replay') && !params.has('capture')) setTimeout(() => replay.enter(), 3500);
window.tracegateUI = { S, world, fx, hud, replay, sound, views, command };
