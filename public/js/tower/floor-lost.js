// The basement lost & found: what was left behind.
//   bins        lost PRs (no owner, no worktree, nobody mentions them): an item each, in its repo's bin
//   coat rack   worktrees with uncommitted changes nobody has touched for three days: a coat each
//   key board   stale branches: a key per branch, on its repo's hook row
// A bare bulb, pipes on the ceiling, a boiler, and an attendant behind the counter.
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, cyl, hash, halo, glowMat, STILL } from './kit.js';
import { parcel, METAL } from './furniture.js';
import { makeWorker } from './people.js';

const ITEM_COLORS = [0x2f5d8a, 0x8a2f3a, 0x3a6b3a, 0xc9a23a, 0x5a3a6b, 0x1f1f1f, 0xb85a2a];

/** One left-behind thing: umbrella, hat, suitcase, scarf, boot or a box. */
function item(seed) {
  const r = hash(seed);
  const c = mat(ITEM_COLORS[r % ITEM_COLORS.length], { rough: 0.8 });
  const g = new THREE.Group();
  switch (r % 6) {
    case 0: { // umbrella, closed, leaning
      g.add(cyl(0.012, 0.012, 0.75, mat(0x2b2b2b), 0, 0, 0, 6));
      const canopy = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.5, 8), c); canopy.position.y = 0.5; canopy.rotation.x = Math.PI; g.add(canopy);
      g.rotation.z = 0.4; break;
    }
    case 1: { // hat
      g.add(cyl(0.2, 0.2, 0.02, c, 0, 0, 0, 16), cyl(0.12, 0.13, 0.16, c, 0, 0.02, 0, 16));
      g.add(cyl(0.131, 0.131, 0.03, mat(0x1b1b1b), 0, 0.04, 0, 16)); break;
    }
    case 2: { // suitcase
      g.add(box(0.42, 0.3, 0.14, c, 0, 0, 0), box(0.14, 0.04, 0.03, mat(0x1b1b1b), 0, 0.3, 0)); break;
    }
    case 3: { // scarf
      const s = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.04, 6, 14), c); s.rotation.x = Math.PI / 2; s.position.y = 0.04; g.add(s); break;
    }
    case 4: { // boot
      g.add(box(0.1, 0.26, 0.12, c, 0, 0, 0), box(0.1, 0.08, 0.22, c, 0, 0, 0.06)); break;
    }
    default: g.add(parcel(0.26, 0.18, 0.2, null));
  }
  // A paper tag on a string.
  g.add(box(0.07, 0.04, 0.005, mat(0xf4efe2), 0.08, 0.14, 0.08));
  return g;
}

export function buildLostFloor(ctx) {
  const { g, x0, x1, D, H, label } = ctx;
  const mid = (x0 + x1) / 2;
  ctx.floorPick({ type: 'lost', id: '*' });
  // Counter with the attendant, a bare bulb that sways, pipes and a boiler.
  const CT = { x: mid + 2, z: 2.2 };
  g.add(box(4.4, 1.0, 0.6, mat(0x6b5a45, { rough: 0.8 }), CT.x, 0, CT.z));
  g.add(box(4.5, 0.05, 0.7, mat(0x3b3226, { rough: 0.5 }), CT.x, 1.0, CT.z));
  const bell = cyl(0.06, 0.08, 0.06, mat(0xc9a23a, { metal: 0.8, rough: 0.25 }), CT.x - 1.4, 1.05, CT.z + 0.1, 12); g.add(bell);
  const attendant = makeWorker('lostattendant', { pose: 'lean', shirt: 0x4a5a3a });
  attendant.position.set(CT.x + 0.6, 0, CT.z - 0.7);
  g.add(attendant);
  const stool = cyl(0.2, 0.2, 0.5, mat(0x3b3226), CT.x + 0.6, 0, CT.z - 0.75, 12);
  g.add(stool);
  attendant.userData.pose('sit');
  attendant.userData.pose('sip');
  const lamp = new THREE.Group();
  lamp.add(cyl(0.006, 0.006, 1.1, mat(0x1b1b1b), 0, -1.1, 0, 4));
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), glowMat(0xffd08a, 2.4));
  bulb.position.y = -1.15; lamp.add(bulb);
  const bh = halo(0xffc070, 1.4, 0.6); bh.position.y = -1.15; lamp.add(bh);
  lamp.position.set(CT.x, H, CT.z - 0.4);
  g.add(lamp);
  for (const [z, r] of [[-D / 2 + 0.6, 0.16], [-D / 2 + 1.1, 0.09]]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(r, r, x1 - x0, 12).rotateZ(Math.PI / 2), mat(0x8a6a4a, { metal: 0.6, rough: 0.4 }));
    p.position.set(mid, H - 0.35 - r, z);
    g.add(p);
  }
  const boiler = new THREE.Group();
  boiler.add(cyl(0.8, 0.8, 2.4, mat(0x5a5f66, { metal: 0.5, rough: 0.5 }), 0, 0, 0, 20));
  boiler.add(cyl(0.12, 0.12, H - 2.4, mat(0x8a6a4a, { metal: 0.6 }), 0.4, 2.4, 0, 10));
  const gauge = new THREE.Mesh(new THREE.CircleGeometry(0.14, 16), mat(0xf4f1ea, { emissive: 0xffe0b0, ei: 0.2 }));
  gauge.position.set(0, 1.6, 0.81); boiler.add(gauge);
  boiler.position.set(x1 - 1.2, 0, -D / 2 + 1.2);
  g.add(boiler);

  // Bins along the back wall: one per repo with lost PRs.
  const bins = new THREE.Group();
  g.add(bins);
  // The coat rack (front left) and the key board (back wall, left).
  const RACK = { x: x0 + 1.4, z: 2.6 };
  {
    const rack = new THREE.Group();
    rack.add(box(2.6, 0.05, 0.05, METAL(), 0, 1.75, 0));
    for (const s of [-1, 1]) rack.add(box(0.05, 1.8, 0.05, METAL(), s * 1.3, 0, 0), box(0.05, 0.05, 0.6, METAL(), s * 1.3, 0, 0));
    rack.position.set(RACK.x, 0, RACK.z);
    g.add(rack);
    g.add(label('Coats left on the rack · dirty worktrees', 'tw-area', new THREE.Vector3(RACK.x, 2.3, RACK.z)));
  }
  const KEYS = { x: x0 + 0.6, z: -D / 2 + 0.34, w: 4.2, h: 1.6, y: 1.0 };
  g.add(box(KEYS.w, KEYS.h, 0.04, mat(0xb89a6a, { rough: 0.9 }), KEYS.x + KEYS.w / 2, KEYS.y, KEYS.z));
  g.add(label('Keys left behind · stale branches', 'tw-area', new THREE.Vector3(KEYS.x + KEYS.w / 2, KEYS.y + KEYS.h + 0.3, KEYS.z + 0.2)));
  const dyn = new THREE.Group();
  g.add(dyn);
  let sig = '';
  const binAt = new Map();
  let lostTag = label('', 'tw-area', new THREE.Vector3(CT.x, 2.2, CT.z));
  g.add(lostTag);

  function update(snap) {
    const lost = snap.prs.filter((p) => p.health === 'lost');
    const now = Date.now();
    const coats = [];
    for (const r of snap.repos) for (const w of r.worktrees || []) if (w.dirty && now - (w.touchedAt || now) > 3 * 86400e3) coats.push({ ...w, repo: r });
    const keys = snap.repos.map((r) => ({ r, n: Array.isArray(r.staleBranches) ? r.staleBranches.length : Number(r.staleBranches) || 0 })).filter((k) => k.n);
    lostTag.element.innerHTML = `Lost &amp; found<small>${lost.length} PR${lost.length === 1 ? '' : 's'} unclaimed · ${coats.length} coats · ${keys.reduce((s, k) => s + k.n, 0)} keys</small>`;
    const s = JSON.stringify([lost.map((p) => p.id), coats.map((c) => c.path), keys.map((k) => k.r.slug + k.n), R.on]);
    if (s === sig) return;
    sig = s;
    for (const o of [...dyn.children]) { ctx.unpick(o); dyn.remove(o); }
    for (const o of [...bins.children]) { ctx.unpick(o); bins.remove(o); }
    binAt.clear();
    // Bins: grouped by repo, along the back wall right of the key board.
    const byRepo = new Map();
    for (const p of lost) byRepo.set(p.repo, [...(byRepo.get(p.repo) || []), p]);
    const groups = [...byRepo].sort((a, b) => b[1].length - a[1].length);
    const bx0 = KEYS.x + KEYS.w + 1.2;
    const bw = Math.min(2.6, (x1 - 3 - bx0) / Math.max(1, groups.length) - 0.3);
    groups.forEach(([slug, list], gi) => {
      const bx = bx0 + gi * (bw + 0.3) + bw / 2, bz = -D / 2 + 1.0;
      const bin = new THREE.Group();
      const wood = mat(0x8a6a4a, { rough: 0.9 });
      bin.add(box(bw, 0.06, 1.2, wood, 0, 0, 0));
      for (const sx of [-1, 1]) bin.add(box(0.05, 0.7, 1.2, wood, sx * (bw / 2 - 0.025), 0, 0));
      for (const sz of [-1, 1]) bin.add(box(bw, 0.7, 0.05, wood, 0, 0, sz * 0.575));
      bin.position.set(bx, 0, bz);
      bins.add(bin);
      const repo = snap.repos.find((r) => r.slug === slug);
      bins.add(label(`${esc(R.repo(repo?.name || slug.split('/').pop()))}<small>${list.length} lost</small>`, 'tw-shelf', new THREE.Vector3(bx, 1.4, bz), { type: 'lost', id: slug }));
      binAt.set(slug, new THREE.Vector3(bx, 0, bz));
      list.forEach((p, i) => {
        const it = item(p.id);
        const per = Math.max(2, Math.floor(bw / 0.45));
        it.position.set(bx - bw / 2 + 0.3 + (i % per) * ((bw - 0.5) / Math.max(1, per - 1)), 0.08 + Math.floor(i / (per * 2)) * 0.25, bz + (Math.floor(i / per) % 2 ? 0.25 : -0.25));
        it.rotation.y = (hash(p.id) % 10) / 3;
        dyn.add(it);
        ctx.pick(it, { type: 'pr', id: p.id });
      });
    });
    // Coats: a hanger each along the rack.
    coats.slice(0, 12).forEach((w, i) => {
      const r = hash(w.path);
      const coat = new THREE.Group();
      const cm = mat(ITEM_COLORS[r % ITEM_COLORS.length], { rough: 0.95 });
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.2, 0.85, 10), cm); body.position.y = -0.5; coat.add(body);
      const sh = new THREE.Mesh(new THREE.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), cm); sh.position.y = -0.08; sh.scale.set(1.3, 0.5, 0.9); coat.add(sh);
      coat.position.set(RACK.x - 1.15 + i * (2.3 / 11), 1.75, RACK.z);
      coat.rotation.z = ((r % 7) - 3) * 0.02;
      dyn.add(coat);
      ctx.pick(coat, { type: 'worktree', id: w.path });
    });
    // Keys: a row of hooks per repo.
    let row = 0;
    for (const k of keys.slice(0, 7)) {
      const col = mat(0xc9a23a, { metal: 0.85, rough: 0.3 });
      for (let i = 0; i < Math.min(18, k.n); i++) {
        const key = new THREE.Group();
        key.add(new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.01, 6, 12), col));
        const blade = box(0.012, 0.09, 0.008, col, 0, -0.12, 0); key.add(blade);
        key.position.set(KEYS.x + 0.2 + i * 0.22, KEYS.y + KEYS.h - 0.15 - row * 0.21, KEYS.z + 0.04);
        dyn.add(key);
        ctx.pick(key, { type: 'repo', id: k.r.id });
      }
      row++;
    }
  }

  function tick(dt, t) {
    attendant.userData.tick(dt, t);
    if (!STILL) lamp.rotation.z = Math.sin(t * 0.7) * 0.05;
  }
  function locate(target) {
    if (target.type === 'lost') {
      const b = target.id !== '*' && binAt.get(target.id);
      return b ? { pos: b.clone().setY(ctx.y + 0.8), size: 6 } : { pos: new THREE.Vector3(mid, ctx.y + 1, 0), size: x1 - x0 };
    }
    if (target.type === 'pr') {
      const p = ctx.snap()?.prs.find((v) => v.id === target.id);
      if (p?.health === 'lost') { const b = binAt.get(p.repo); if (b) return { pos: b.clone().setY(ctx.y + 0.8), size: 5 }; }
    }
    if (target.type === 'worktree') return { pos: new THREE.Vector3(RACK.x, ctx.y + 1.2, RACK.z), size: 5 };
    return null;
  }
  return { update, tick, locate };
}
