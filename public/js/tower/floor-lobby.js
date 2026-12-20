// The ground-floor lobby.
//   directory     the building's floor list, like any office lobby: what is on each floor
//   departures    the latest events, on a split-flap board
//   fire panel    alarms: a lamp each, red (critical) blinking, amber (warn), blue (info)
//   tube station  the release bus: notes between machines ride the pneumatic tube up the building
//   reception     a receptionist with a headset; sofas, plants and a rug for visitors
import * as THREE from 'three';
import { R } from '../names.js';
import { mat, box, board, cyl, glowMat, halo, STILL } from './kit.js';
import { sofa, plant, pendant } from './furniture.js';
import { makeWorker } from './people.js';

const SEV = { critical: 0xff3b2f, warn: 0xf5b324, info: 0x4a8fe0 };

export function buildLobbyFloor(ctx, { directory }) {
  const { g, x0, x1, D, H, label } = ctx;
  const mid = (x0 + x1) / 2;
  ctx.floorPick({ type: 'bus', id: 'hub' });
  // Rug and reception.
  g.add(box(9, 0.02, 5, mat(0x2f4a5a, { rough: 1 }), mid, 0.01, 1.2));
  const rec = new THREE.Group();
  const curve = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 1.1, 32, 1, true, -Math.PI / 2.6, Math.PI / 1.3), mat(0xe9e2d2, { rough: 0.5, side: THREE.DoubleSide }));
  curve.position.y = 0.55; rec.add(curve);
  const top = new THREE.Mesh(new THREE.RingGeometry(1.95, 2.3, 32, 1, -Math.PI / 2.6 + Math.PI / 2, Math.PI / 1.3).rotateX(-Math.PI / 2), mat(0x3b2818, { rough: 0.4, side: THREE.DoubleSide }));
  top.position.y = 1.11; rec.add(top);
  rec.add(box(1.6, 0.04, 0.5, mat(0x3b2818), 0, 0.72, -1.8));
  rec.position.set(mid, 0, -1.4);
  g.add(rec);
  const receptionist = makeWorker('receptionist', { headset: true, pose: 'stand', shirt: 0xe9e2d2 });
  receptionist.position.set(mid, 0, -2.6);
  g.add(receptionist);
  g.add(label('Reception', 'tw-area', new THREE.Vector3(mid, 2.0, -0.1)));
  // Sofas and plants.
  for (const [sx, rot] of [[-1, Math.PI / 2], [1, -Math.PI / 2]]) { const s = sofa(2.4, 0x7a4b3a); s.position.set(mid + sx * 5.6, 0, 2.2); s.rotation.y = rot; g.add(s); }
  g.add(box(1.2, 0.4, 0.7, mat(0x3b2818, { rough: 0.4 }), mid, 0, 2.6));
  for (const px of [x0 + 2.0, x1 - 0.7]) g.add(plant(1.5, () => 0.2).translateX(px).translateZ(D / 2 - 1));
  for (const px of [mid - 3, mid + 3]) { const p = pendant(0xffe7c0, 1.0); p.position.set(px, H, 0.5); g.add(p); }

  // The directory, on the back wall left of centre.
  const dir = board(512, 640);
  const dirMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 2.375), new THREE.MeshBasicMaterial({ map: dir.tex, toneMapped: false }));
  dirMesh.position.set(mid - 4.4, 1.7, -D / 2 + 0.33);
  g.add(dirMesh);
  // The departures board, back wall right of centre.
  const dep = board(1024, 384);
  const depMesh = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.8), new THREE.MeshBasicMaterial({ map: dep.tex, toneMapped: false }));
  depMesh.position.set(mid + 3.0, 2.0, -D / 2 + 0.33);
  g.add(depMesh);
  ctx.pick(depMesh, { type: 'event', id: '*' });
  // The fire panel: on the left wall.
  const FP = { x: x0 + 0.08, z: -1.2, cols: 6, rows: 5 };
  g.add(box(0.06, 1.5, 1.9, mat(0xb8322a, { rough: 0.6 }), FP.x, 0.9, FP.z));
  g.add(label('Fire panel · alarms', 'tw-area', new THREE.Vector3(FP.x + 0.3, 2.7, FP.z)));
  const lampGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const lamps = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), FP.cols * FP.rows);
  g.add(lamps);
  ctx.pick(lamps, (h) => {
    const a = h.instanceId != null && lamps.userData.alarms?.[h.instanceId];
    return a ? (a.target?.type ? a.target : { type: 'feed', id: 'alarms' }) : null;
  });
  // The pneumatic tube station: a brass terminal behind reception.
  const TUBE = { x: ctx.tubeX, z: ctx.tubeZ };
  const term = new THREE.Group();
  term.add(cyl(0.35, 0.4, 1.2, mat(0xb08d3a, { metal: 0.8, rough: 0.3 }), 0, 0, 0, 16));
  term.add(cyl(0.2, 0.2, 0.3, glowMat(0x9fd8ff, 0.6), 0, 1.2, 0, 16));
  term.position.set(TUBE.x, 0, TUBE.z);
  g.add(term);
  ctx.pick(term, { type: 'bus', id: 'hub' });
  g.add(label('Tube station · release bus', 'tw-area', new THREE.Vector3(TUBE.x, 2.0, TUBE.z)));

  let alarms = [];
  let lastDep = 0;
  function update(snap) {
    // Directory.
    dir.redraw((c, w, h) => {
      c.fillStyle = '#121418'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#b08d3a'; c.lineWidth = 12; c.strokeRect(6, 6, w - 12, h - 12);
      c.fillStyle = '#e9d9a8'; c.font = '700 40px Georgia, serif'; c.textAlign = 'center'; c.fillText('DIRECTORY', w / 2, 66);
      c.textAlign = 'left';
      const list = directory();
      const lh = Math.min(52, (h - 120) / Math.max(1, list.length));
      list.forEach((f, i) => {
        const y = 110 + i * lh;
        c.fillStyle = '#e9d9a8'; c.font = `600 ${Math.round(lh * 0.5)}px Menlo, monospace`; c.fillText(f.level, 34, y + lh * 0.55);
        c.fillStyle = '#f4efe2'; c.font = `500 ${Math.round(lh * 0.48)}px Georgia, serif`; c.fillText(f.name.slice(0, 26), 110, y + lh * 0.55);
      });
    });
    // Alarms on the fire panel.
    alarms = [...(snap.alarms || [])].sort((a, b) => ['critical', 'warn', 'info'].indexOf(a.severity) - ['critical', 'warn', 'info'].indexOf(b.severity)).slice(0, FP.cols * FP.rows);
    lamps.userData.alarms = alarms;
    const m = new THREE.Matrix4(), col = new THREE.Color();
    for (let i = 0; i < FP.cols * FP.rows; i++) {
      const c = i % FP.cols, r = Math.floor(i / FP.cols);
      m.makeTranslation(FP.x + 0.06, 1.55 - r * 0.25, FP.z - 0.7 + c * 0.28);
      lamps.setMatrixAt(i, m);
      lamps.setColorAt(i, col.set(alarms[i] ? SEV[alarms[i].severity] || 0x888888 : 0x2a1210));
    }
    lamps.instanceMatrix.needsUpdate = true;
    if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
    drawDepartures(snap);
  }
  function drawDepartures(snap) {
    if (Date.now() - lastDep < 1500 && lastDep) return;
    lastDep = Date.now();
    const evs = [...(snap.events || [])].sort((a, b) => b.at - a.at).slice(0, 7);
    dep.redraw((c, w, h) => {
      c.fillStyle = '#0c0d10'; c.fillRect(0, 0, w, h);
      c.fillStyle = '#f5b324'; c.font = '700 30px Menlo, monospace'; c.fillText('TIME   LINE     NEWS', 24, 42);
      evs.forEach((e, i) => {
        const y = 86 + i * 42;
        c.fillStyle = '#1a1c22'; c.fillRect(16, y - 30, w - 32, 38);
        const d = new Date(e.at);
        const tone = e.tone === 'bad' ? '#ff5a4a' : e.tone === 'good' ? '#5ae07a' : '#f4efe2';
        c.fillStyle = '#f4efe2'; c.font = '600 26px Menlo, monospace';
        c.fillText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, 24, y);
        c.fillStyle = '#9fd8ff'; c.fillText(String(e.channel || '').toUpperCase().slice(0, 7).padEnd(7), 130, y);
        c.fillStyle = tone; c.font = '500 24px Menlo, monospace';
        c.fillText(R.text(String(e.text || '')).replace(/\s+/g, ' ').slice(0, 54), 270, y);
      });
    });
  }

  function tick(dt, t) {
    receptionist.userData.tick(dt, t);
    // Critical lamps blink.
    if (STILL || !alarms.length) return;
    const on = Math.sin(t * 6) > 0;
    const col = new THREE.Color();
    alarms.forEach((a, i) => { if (a.severity === 'critical') lamps.setColorAt(i, col.set(on ? SEV.critical : 0x5a1410)); });
    if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
  }
  function locate(target) {
    if (target.type === 'bus' || target.type === 'feed' || target.type === 'event') return { pos: new THREE.Vector3(mid, ctx.y + 1.2, 0), size: x1 - x0 };
    return null;
  }
  return { update, tick, locate };
}
