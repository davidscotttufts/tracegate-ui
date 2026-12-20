// The mail room: the release queue as post. What we ship goes out as parcels and envelopes.
//   sorting table   gates and deploys running now: parcels being wrapped (bigger for more PRs)
//   pigeonholes     what is waiting its turn: an envelope in a cubby each
//   outgoing cart   what shipped green: sacks with green tags
//   return to sender what came back red: red-stamped parcels in the bin
//   held shelf      stale leases: parcels nobody came back for, gathering dust
//   freight scale   the heavy slot: one crate on the scale, the rest queued on pallets
//   board           the last shipment to production
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, board, glowMat, STILL } from './kit.js';
import { parcel, envelope, cabinet, plant, METAL } from './furniture.js';
import { makeWorker } from './people.js';

const prsOf = (x) => (Array.isArray(x.prs) ? x.prs : String(x.prs || '').match(/\d+/g) || []).map(Number);
const KIND = { gate: 0xe0a43a, deploy: 0x4a8fe0, other: 0x9a9a9a };

export function readQueue(snap) {
  const slots = (snap.queue?.slots || []).slice(-24);
  const active = snap.queue?.active || [];
  const leases = [];
  const seen = new Map();
  active.forEach((a, i) => {
    const key = `${a.host}|${a.kind}|${prsOf(a).join(',')}|${!!a.stale}`;
    if (seen.has(key)) { seen.get(key).copies++; return; }
    const l = { id: a.id, kind: a.kind === 'deploy' ? 'deploy' : 'gate', prs: prsOf(a), host: a.host, stale: !!a.stale, waiting: a.state === 'waiting', since: a.startedAt || a.queuedAt, copies: 1, pick: { type: 'lease', id: i } };
    seen.set(key, l); leases.push(l);
  });
  const asSlot = (s) => ({ id: s.id, kind: s.kind === 'deploy' ? 'deploy' : s.kind === 'gate' ? 'gate' : 'other', prs: prsOf(s), red: s.red || [], merged: s.merged || [], host: s.host, state: s.state, num: s.num, at: s.at, status: s.status, pick: { type: 'slot', id: s.id } });
  const running = [...slots.filter((s) => s.state === 'running').map(asSlot).reverse(), ...leases.filter((l) => !l.stale && !l.waiting)];
  const waiting = [...slots.filter((s) => s.state === 'queued').map(asSlot), ...leases.filter((l) => !l.stale && l.waiting)];
  const results = slots.filter((s) => s.state === 'done' || s.state === 'red').map(asSlot).reverse();
  return { running, waiting, stale: leases.filter((l) => l.stale), shipped: results.filter((r) => r.state === 'done'), returned: results.filter((r) => r.state === 'red'), production: snap.queue?.production, productions: snap.queue?.productions || {} };
}

export function buildMailFloor(ctx) {
  const { g, x0, x1, D, H, label } = ctx;
  const mid = (x0 + x1) / 2;
  const span = x1 - x0;
  ctx.floorPick({ type: 'queue', id: '*' });

  // ---- pigeonholes on the back wall
  const PH = { cols: 14, rows: 5, w: 0.34, h: 0.3, x: x0 + 0.8, y: 0.85, z: -D / 2 + 0.55 };
  {
    const frame = new THREE.Group();
    const wood = mat(0x8a6240, { rough: 0.7 });
    const W = PH.cols * PH.w, Hh = PH.rows * PH.h;
    frame.add(box(W + 0.08, Hh + 0.08, 0.4, mat(0x5a3d26), W / 2, -0.04, 0));
    for (let c = 0; c <= PH.cols; c++) frame.add(box(0.02, Hh, 0.38, wood, c * PH.w, 0, 0.02));
    for (let r = 0; r <= PH.rows; r++) frame.add(box(W, 0.02, 0.38, wood, W / 2, r * PH.h, 0.02));
    frame.add(box(W + 0.3, 0.85, 0.5, mat(0x6b4a2f), W / 2, -0.85, 0.05)); // counter base
    frame.position.set(PH.x, PH.y, PH.z);
    g.add(frame);
    const t = label('Waiting', 'tw-area', new THREE.Vector3(PH.x + (PH.cols * PH.w) / 2, PH.y + PH.rows * PH.h + 0.35, PH.z + 0.2));
    g.add(t);
    ctx.pigeon = { tag: t };
  }
  // ---- the sorting table and its clerks
  const TB = { x: x0 + 3.2 + 2.6, z: -0.6, w: 5.2, d: 1.3 };
  g.add(box(TB.w, 0.06, TB.d, mat(0xc9b28a, { rough: 0.6 }), TB.x, 0.86, TB.z));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.06, 0.86, 0.06, METAL(), TB.x + sx * (TB.w / 2 - 0.1), 0, TB.z + sz * (TB.d / 2 - 0.1)));
  g.add(box(TB.w - 0.3, 0.04, TB.d - 0.3, METAL(), TB.x, 0.25, TB.z)); // shelf under
  const clerks = [];
  for (const [k, dx] of [[0, -1.2], [1, 1.2]]) {
    const c = makeWorker(`mailclerk${k}`, { pose: 'sort', shirt: 0x7a5a3a });
    c.position.set(TB.x + dx, 0, TB.z - TB.d / 2 - 0.45);
    g.add(c);
    clerks.push(c);
  }
  // A runner who carries envelopes from the table to the pigeonholes and back.
  const runner = makeWorker('mailrunner', { pose: 'walk', shirt: 0x3f6fb5 });
  g.add(runner);
  const carry = envelope(0xf2ead8); carry.scale.setScalar(1.3); carry.position.set(0.15, 1.05, 0.25); runner.add(carry);

  // ---- the conveyor from the table to the outgoing cart
  const CV = { x0: TB.x + TB.w / 2 + 0.2, x1: x1 - 4.6, z: -0.6, y: 0.7 };
  g.add(box(CV.x1 - CV.x0, 0.08, 0.7, mat(0x2b2e33, { rough: 0.9 }), (CV.x0 + CV.x1) / 2, CV.y, CV.z));
  for (const sz of [-1, 1]) g.add(box(CV.x1 - CV.x0, 0.12, 0.05, mat(0xe0a43a), (CV.x0 + CV.x1) / 2, CV.y + 0.02, CV.z + sz * 0.36));
  for (let x = CV.x0 + 0.3; x < CV.x1; x += 1.2) g.add(box(0.06, CV.y, 0.6, METAL(), x, 0, CV.z));
  const belt = [];
  for (let i = 0; i < 7; i++) { const e = envelope(i % 3 ? 0xf2ead8 : 0xd8e6f2); e.rotation.x = -Math.PI / 2; e.position.set(CV.x0 + ((CV.x1 - CV.x0) / 7) * i, CV.y + 0.1, CV.z); g.add(e); belt.push(e); }

  // ---- outgoing cart (shipped) at the right
  const OUT = { x: x1 - 2.4, z: -1.2 };
  {
    const cart = new THREE.Group();
    cart.add(box(2.6, 0.08, 1.4, METAL(), 0, 0.3, 0));
    for (const sx of [-1, 1]) cart.add(box(0.05, 0.9, 1.4, METAL(), sx * 1.28, 0.3, 0));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cart.add(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 12).rotateX(Math.PI / 2), mat(0x1b1b1b)).translateX(sx * 1.1).translateY(0.12).translateZ(sz * 0.6));
    cart.position.set(OUT.x, 0, OUT.z);
    g.add(cart);
    g.add(label('Shipped', 'tw-area', new THREE.Vector3(OUT.x, 2.1, OUT.z)));
  }
  // ---- return to sender (red) at the front left
  const RET = { x: x0 + 1.8, z: 3.6 };
  {
    const bin = new THREE.Group();
    const red = mat(0xa8322a, { rough: 0.7 });
    bin.add(box(2.4, 0.08, 1.4, red, 0, 0, 0));
    for (const sx of [-1, 1]) bin.add(box(0.06, 0.8, 1.4, red, sx * 1.17, 0, 0));
    for (const sz of [-1, 1]) bin.add(box(2.4, 0.8, 0.06, red, 0, 0, sz * 0.67));
    bin.position.set(RET.x, 0, RET.z);
    g.add(bin);
    g.add(label('Return to sender', 'tw-area', new THREE.Vector3(RET.x, 1.6, RET.z)));
  }
  // ---- the held shelf (stale) on the left wall
  const HELD = { x: x0 + 0.45, z: -2.2 };
  {
    const sh = new THREE.Group();
    for (let i = 0; i < 4; i++) sh.add(box(0.7, 0.04, 3.2, METAL(), 0, 0.2 + i * 0.6, 0));
    for (const sz of [-1, 1]) sh.add(box(0.05, 2.2, 0.05, METAL(), -0.33, 0, sz * 1.58), box(0.05, 2.2, 0.05, METAL(), 0.33, 0, sz * 1.58));
    sh.position.set(HELD.x, 0, HELD.z);
    g.add(sh);
    g.add(label('Held · unclaimed', 'tw-area', new THREE.Vector3(HELD.x + 0.4, 2.6, HELD.z)));
  }
  // ---- the freight scale (heavy slot) at the front right
  const FR = { x: x1 - 2.6, z: 3.4 };
  {
    g.add(box(2.0, 0.1, 2.0, mat(0x6d7178, { metal: 0.5, rough: 0.4 }), FR.x, 0, FR.z));
    const col = box(0.12, 1.4, 0.12, METAL(), FR.x + 1.05, 0, FR.z - 0.9); g.add(col);
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 24).rotateX(Math.PI / 2), mat(0xf4f1ea, { emissive: 0xfff4d8, ei: 0.15 }));
    dial.position.set(FR.x + 1.05, 1.55, FR.z - 0.86); g.add(dial);
    const needle = box(0.02, 0.22, 0.01, mat(0xc0392b), 0, 0, 0); needle.position.set(FR.x + 1.05, 1.55, FR.z - 0.82); g.add(needle);
    ctx.needle = needle;
    g.add(label('Freight · heavy slot', 'tw-area', new THREE.Vector3(FR.x, 2.2, FR.z)));
  }
  // ---- the "last shipment" board on the back wall, right
  const bd = board(512, 256);
  const bdMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.6), new THREE.MeshBasicMaterial({ map: bd.tex, toneMapped: false }));
  bdMesh.position.set(x1 - 2.2, 1.9, -D / 2 + 0.33);
  g.add(bdMesh);
  ctx.pick(bdMesh, { type: 'queue', id: '*' });
  g.add(cabinet(4).translateX(x1 - 0.6).translateZ(-D / 2 + 0.5));
  g.add(plant(1.2, () => 0.3).translateX(mid + 1).translateZ(-D / 2 + 0.6));

  // ---- the dynamic contents, rebuilt when the queue changes
  const dyn = new THREE.Group();
  g.add(dyn);
  let sig = '';
  let tags = [];
  function update(snap) {
    const q = readQueue(snap);
    const s = JSON.stringify([q.running.map((x) => x.id + x.prs.length), q.waiting.map((x) => x.id), q.stale.map((x) => x.id + x.copies), q.shipped.slice(0, 6).map((x) => x.id), q.returned.slice(0, 5).map((x) => x.id), snap.heavy?.slot?.owner, (snap.heavy?.waiting || []).length, R.on]);
    drawBoard(q, snap);
    ctx.pigeon.tag.element.innerHTML = `Waiting <small>${q.waiting.length}</small>`;
    if (s === sig) return;
    sig = s;
    for (const o of [...dyn.children]) { ctx.unpick(o); dyn.remove(o); }
    for (const t of tags) t.parent?.remove(t);
    tags = [];
    // Running: parcels on the table, sized by how many PRs ride in them.
    q.running.slice(0, 4).forEach((r, i) => {
      const n = Math.max(1, r.prs.length);
      const s3 = Math.min(1.1, 0.35 + Math.sqrt(n) * 0.13);
      const p = parcel(s3 * 1.2, s3 * 0.7, s3, KIND[r.kind]);
      p.position.set(TB.x - TB.w / 2 + 0.7 + i * 1.25, 0.89, TB.z);
      p.rotation.y = (i % 2 ? 0.12 : -0.08);
      dyn.add(p);
      ctx.pick(p, r.pick);
      const tag = label(`${r.kind === 'deploy' ? 'Deploy' : 'Gate'}${r.prs.length ? ` · ${r.prs.length} PR${r.prs.length === 1 ? '' : 's'}` : ''}<small>${esc(R.host(String(r.host || '').replace(/-/g, ' ')))}</small>`, 'tw-tag tw-parcel', new THREE.Vector3(p.position.x, 1.9, TB.z));
      g.add(tag); tags.push(tag);
    });
    if (q.running.length > 4) { const t = label(`+${q.running.length - 4} more on the table`, 'tw-area', new THREE.Vector3(TB.x, 2.4, TB.z)); g.add(t); tags.push(t); }
    // Waiting: envelopes in the cubbies.
    q.waiting.slice(0, PH.cols * PH.rows).forEach((w, i) => {
      const c = i % PH.cols, r = PH.rows - 1 - Math.floor(i / PH.cols);
      const e = envelope(KIND[w.kind], 0.26, 0.16);
      e.rotation.x = -0.2;
      e.position.set(PH.x + c * PH.w + PH.w / 2, PH.y + r * PH.h + 0.04, PH.z + 0.05);
      dyn.add(e);
      ctx.pick(e, w.pick);
    });
    // Stale: dusty parcels on the held shelf.
    q.stale.slice(0, 8).forEach((l, i) => {
      const n = Math.max(1, l.prs.length);
      const s3 = Math.min(0.55, 0.28 + Math.sqrt(n) * 0.05);
      const p = parcel(s3, s3 * 0.7, s3, 0xd99a2a);
      p.position.set(HELD.x, 0.22 + (i % 4) * 0.6, HELD.z - 1.2 + Math.floor(i / 4) * 0.9);
      p.rotation.y = 0.3 * (i % 3 - 1);
      dyn.add(p);
      ctx.pick(p, l.pick);
    });
    // Shipped: sacks in the cart, newest on top.
    q.shipped.slice(0, 6).forEach((s2, i) => {
      const sack = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 10), mat(0xb8a27a, { rough: 1 }));
      sack.scale.set(1, 1.15, 0.9);
      sack.position.set(OUT.x - 0.85 + (i % 3) * 0.85, 0.72 + Math.floor(i / 3) * 0.5, OUT.z + (Math.floor(i / 3) ? 0.1 : -0.15));
      const tagM = box(0.16, 0.1, 0.01, glowMat(0x3ccf6e, 0.7), 0, 0.1, 0.34);
      sack.add(tagM);
      dyn.add(sack);
      ctx.pick(sack, s2.pick);
    });
    // Returned: red-stamped parcels in the bin.
    q.returned.slice(0, 5).forEach((s2, i) => {
      const p = parcel(0.55, 0.35, 0.45, 0xd62b20);
      p.position.set(RET.x - 0.75 + (i % 3) * 0.72, 0.08 + Math.floor(i / 3) * 0.36, RET.z + (i % 2 ? 0.2 : -0.2));
      p.rotation.y = (i - 2) * 0.25;
      dyn.add(p);
      ctx.pick(p, s2.pick);
    });
    // Heavy: the job holding the slot on the scale, the waiting ones on pallets behind it.
    const hv = snap.heavy || {};
    if (hv.slot) {
      const c = parcel(1.1, 0.9, 1.0, hv.slot.alive === false ? 0xd62b20 : 0x3ccf6e);
      c.position.set(FR.x, 0.1, FR.z);
      dyn.add(c);
      ctx.pick(c, { type: 'heavy', id: '*' });
      const t = label(`${esc(R.text(String(hv.slot.owner || 'heavy job')))}`, 'tw-tag tw-parcel', new THREE.Vector3(FR.x, 1.5, FR.z));
      g.add(t); tags.push(t);
    }
    (hv.waiting || []).slice(0, 8).forEach((w, i) => {
      const c = parcel(0.6, 0.5, 0.6, null);
      c.position.set(FR.x - 2.4 - (i % 4) * 0.75, 0.12, FR.z - 0.4 + Math.floor(i / 4) * 0.8);
      const pal = box(0.7, 0.12, 0.7, mat(0xa07a4f), 0, -0.12, 0);
      c.add(pal);
      dyn.add(c);
      ctx.pick(c, { type: 'heavy', id: '*' });
    });
    ctx.needleTo = hv.slot ? 1.2 + Math.min(1.6, (hv.waiting || []).length * 0.25) : 0;
  }

  let lastDraw = 0;
  function drawBoard(q, snap) {
    const now = Date.now();
    if (now - lastDraw < 900 && lastDraw) return;
    lastDraw = now;
    bd.redraw((c, w, h) => {
      c.fillStyle = '#16221b'; c.fillRect(0, 0, w, h);
      c.strokeStyle = '#7a6a48'; c.lineWidth = 10; c.strokeRect(5, 5, w - 10, h - 10);
      c.fillStyle = '#e9e4cf'; c.font = '700 30px Georgia, serif'; c.fillText('LAST SHIPMENT', 28, 52);
      const p = q.production;
      c.font = '600 40px Menlo, monospace'; c.fillStyle = '#9fe8a8';
      c.fillText(p?.commit ? String(p.commit).slice(0, 9) : '—', 28, 112);
      c.font = '400 22px Georgia, serif'; c.fillStyle = '#d8d2bc';
      const at = p?.at ? Date.parse(p.at) : null;
      c.fillText(at ? `${ago(at)} · ${R.host(String(p.host || '').replace(/-/g, ' '))}` : 'nothing shipped yet', 28, 150);
      c.fillText(`${Object.keys(q.productions).length} targets in production`, 28, 186);
      c.fillText(`${q.shipped.length} shipped · ${q.returned.length} returned · ${q.running.length} at the table`, 28, 222);
    });
  }

  let rt = 0;
  function tick(dt, t) {
    for (const c of clerks) c.userData.tick(dt, t);
    if (STILL) return;
    for (const e of belt) { e.position.x += dt * 0.6; if (e.position.x > CV.x1 - 0.2) e.position.x = CV.x0 + 0.1; }
    // The runner walks between the table and the pigeonholes.
    rt += dt;
    const period = 12, k = (rt % period) / period;
    const a = new THREE.Vector3(TB.x - 1.8, 0, TB.z - 1.9), b = new THREE.Vector3(PH.x + 2.4, 0, PH.z + 1.0);
    const legs = k < 0.4 ? [a, b, k / 0.4] : k < 0.5 ? [b, b, 1] : k < 0.9 ? [b, a, (k - 0.5) / 0.4] : [a, a, 1];
    const [p0, p1, f] = legs;
    runner.position.lerpVectors(p0, p1, f);
    const moving = p0 !== p1 && f < 1;
    runner.userData.pose(moving ? 'walk' : 'stand');
    if (moving) runner.rotation.y = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    carry.visible = k < 0.45;
    runner.userData.tick(dt, t);
    if (ctx.needle) ctx.needle.rotation.z += ((-(ctx.needleTo || 0)) - ctx.needle.rotation.z) * Math.min(1, dt * 2);
  }

  function locate(target) {
    if (['queue', 'slot', 'lease', 'heavy', 'event'].includes(target.type)) return { pos: new THREE.Vector3(mid, ctx.y + 1, 0), size: span * 0.8 };
    return null;
  }
  function event(e) {
    if (e.channel === 'queue') ctx.pop(new THREE.Vector3(TB.x, ctx.y + 2.2, TB.z), e.tone === 'bad' ? 0xff4a3a : e.tone === 'good' ? 0x3ccf6e : 0xffd27a);
  }
  return { update, tick, locate, event };
}

function ago(t) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 90) return `${Math.round(s)} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 172800) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
