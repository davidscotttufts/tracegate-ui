// Things that happen: a message flies between robots, a capsule rides the bus, a commit rides the
// conveyor to GitHub, a merge lands in storage. Each is a short-lived object driven by tick().
import * as THREE from 'three';
import { C, CHANNEL_COLOR, esc } from './palette.js';
import { R } from './names.js';
import { HUB, TUBE_Y, DOCK_Z, PORT_Z, DOLLY_Z } from './layout.js';
import { suitcaseGeometry, suitcaseMaterial } from './airfield.js';

export function createFx(S, world) {
  const { scene, label } = S;
  const live = [];
  const orbGeo = new THREE.SphereGeometry(0.28, 16, 12);
  const capGeo = new THREE.CapsuleGeometry(0.28, 0.7, 6, 12);
  const bagGeo = suitcaseGeometry();

  function orb(color, geo = orbGeo) {
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.6 }));
    const trail = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.add(trail);
    scene.add(m);
    return m;
  }

  function bubble(anchor, html, cls, seconds = 5, offset = 2.9) {
    const l = label(html, `bubble ${cls || ''}`);
    l.position.set(0, offset, 0);
    if (anchor.isObject3D) anchor.add(l);
    else { l.position.copy(anchor).add(new THREE.Vector3(0, offset, 0)); scene.add(l); }
    const wp = new THREE.Vector3();
    live.push({ t: 0, dur: seconds, update: () => { l.getWorldPosition(wp); const d = wp.distanceTo(S.camera.position); l.element.style.opacity = d > 110 ? 0 : d > 70 ? (110 - d) / 40 : 1; }, done: () => { l.parent?.remove(l); l.element.remove(); } });
  }

  function along(curve, mesh, dur, { reverse = false, then } = {}) {
    live.push({
      t: 0, dur,
      update: (k) => { const u = reverse ? 1 - k : k; mesh.position.copy(curve.getPointAt(Math.min(1, Math.max(0, u)))); },
      done: () => { scene.remove(mesh); then?.(); },
    });
  }

  function robotFor(name) {
    for (const r of world.robots.values()) if (r.agent.name === name) return r;
    return null;
  }

  /** Peer message: a glowing orb arcs from one robot to another, then the summary pops up. */
  function peer(e) {
    const a = robotFor(e.from);
    const b = robotFor(e.to);
    if (!a && !b) return;
    const from = (a || b).robot.root.position.clone().setY(2.2);
    const to = (b || a).robot.root.position.clone().setY(2.2);
    const mid = from.clone().lerp(to, 0.5);
    mid.y += 3 + from.distanceTo(to) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(from, mid, to);
    const m = orb(CHANNEL_COLOR.peer);
    a && bubble(a.robot.root, `<b>to ${esc(R.agent(e.to))}</b>${esc(R.text(e.text))}`, '', 4.5);
    along(curve, m, 1.6, { then: () => { if (b) bubble(b.robot.root, `<b>from ${esc(R.agent(e.from))}</b>${esc(R.text(e.text))}`, '', 5); } });
  }

  /** Bus note: a capsule climbs the sender's tube, crosses the hub, and drops down the receiver's. */
  function bus(e) {
    const fromTube = world.tubes.get(e.fromHost);
    const toTube = e.toHost ? world.tubes.get(e.toHost) : null;
    const m = orb(CHANNEL_COLOR.bus, capGeo);
    const show = () => {
      const rb = e.to && robotFor(e.to);
      const where = rb ? rb.robot.root : world.layout?.halls.get(e.toHost)?.center || HUB;
      bubble(where, `<b>bus · ${esc(R.agent(e.from || '?'))} → ${esc(R.agent(e.to || 'all'))}</b>${esc(R.text(e.text).slice(0, 160))}`, 'bus', 6);
    };
    if (fromTube) along(fromTube, m, 2.2, { then: () => { if (toTube) { const m2 = orb(CHANNEL_COLOR.bus, capGeo); along(toTube, m2, 2.2, { reverse: true, then: show }); } else show(); } });
    else if (toTube) along(toTube, m, 2.2, { reverse: true, then: show });
    else { scene.remove(m); show(); }
  }

  /** Ledger line: a card pops at the release gate; the hosts it names light up their tubes. */
  function queue(e) {
    const g = world.layout?.gate;
    if (!g) return;
    bubble(g.clone().setY(2), `<b>release queue</b>${esc(R.text(e.text).slice(0, 180))}`, e.tone === 'bad' ? 'bad' : e.tone === 'good' ? 'good' : 'bus', 7, 4);
    for (const h of e.hosts || []) {
      const tube = world.tubes.get(h);
      if (tube) along(tube, orb(CHANNEL_COLOR.queue, capGeo), 2.4, { reverse: Math.random() < 0.5 });
    }
  }

  /** Commit: a suitcase rides the repo's conveyor down to its carousel at the terminal. */
  function commit(e) {
    const repo = world.snapshot?.repos.find((r) => r.id === e.repo);
    const curve = repo && world.belts.get(repo.id);
    if (!curve) return;
    const m = new THREE.Mesh(bagGeo, suitcaseMaterial({ color: C.blue, emissive: C.blue, emissiveIntensity: 0.7 }));
    m.castShadow = true;
    scene.add(m);
    along(curve, m, 6 + curve.getLength() / 30);
  }

  /** Merge: a bag lifts off its carousel, over the terminal, onto the repo's dolly for the flight. */
  function merge(e) {
    const slug = world.snapshot?.repos.find((r) => r.id === e.repo || r.slug === e.repo)?.slug;
    const dock = slug && world.layout?.docks.get(slug);
    if (!dock) return;
    const m = new THREE.Mesh(bagGeo, suitcaseMaterial({ color: C.green, emissive: C.green, emissiveIntensity: 1.2 }));
    m.scale.setScalar(1.6);
    scene.add(m);
    const from = new THREE.Vector3(dock.x, 0.8, DOCK_Z - 0.5);
    const to = new THREE.Vector3(dock.x, 0.6, DOLLY_Z);
    const curve = new THREE.QuadraticBezierCurve3(from, from.clone().lerp(to, 0.5).setY(13), to);
    along(curve, m, 3.2);
    bubble(new THREE.Vector3(dock.x, 4, DOCK_Z), `<b>merged</b>${esc(R.text(e.text).slice(0, 120))}`, 'good', 5);
  }

  function play(e) {
    try {
      if (e.channel === 'peer') peer(e);
      else if (e.channel === 'bus') bus(e);
      else if (e.channel === 'queue') queue(e);
      else if (e.channel === 'commit') commit(e);
      else if (e.channel === 'merge') merge(e);
    } catch (err) { console.warn('fx', err); }
  }

  function tick(dt) {
    for (let i = live.length - 1; i >= 0; i--) {
      const f = live[i];
      f.t += dt;
      const k = Math.min(1, f.t / f.dur);
      const eased = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      f.update(eased);
      if (k >= 1) { f.done(); live.splice(i, 1); }
    }
  }

  return { play, tick, get active() { return live.length; } };
}
