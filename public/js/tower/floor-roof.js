// The roof: the fleet. Every repo we ship is an antenna mast; its beacon is green when its last action
// passed, amber when one failed, and blinks red when it has open security alerts. A water tower, the
// air handlers and the building's name in neon.
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, cyl, halo, sign, hash, STILL } from './kit.js';
import { METAL, plant } from './furniture.js';

export function buildRoof(ctx) {
  const { g, x0, x1, D, W, label } = ctx;
  const mid = (x0 + x1) / 2;
  // A terrace on the left: decking, a big yellow umbrella over a round table, benches and plants.
  {
    const tx = x0 + 3.2, tz = 1.6;
    g.add(box(6.2, 0.06, 5.6, mat(0xb08a5a, { rough: 0.8 }), tx, 0.02, tz));
    for (let i = 0; i < 4; i++) g.add(cyl(1.7 - i * 0.42, 1.8 - i * 0.42, 0.14, mat(i % 2 ? 0xf2d24a : 0xe8c03a, { rough: 0.8 }), tx, 2.3 + i * 0.14, tz, 8));
    g.add(cyl(0.04, 0.04, 2.3, mat(0xe9e6df), tx, 0.06, tz, 8));
    g.add(cyl(0.55, 0.55, 0.05, mat(0xf2efe8), tx, 0.72, tz, 16), cyl(0.06, 0.06, 0.7, mat(0x8a8f94), tx, 0.06, tz, 8));
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + 0.4; g.add(box(0.4, 0.45, 0.4, mat(0x8a6a48), tx + Math.cos(a) * 0.95, 0.06, tz + Math.sin(a) * 0.95)); }
    for (const [bx, bz, ry] of [[x0 + 0.7, tz, Math.PI / 2], [tx, tz + 2.4, 0]]) {
      const bench = new THREE.Group();
      bench.add(box(2.2, 0.08, 0.5, mat(0xc49a62), 0, 0.42, 0), box(2.2, 0.4, 0.08, mat(0xc49a62), 0, 0.5, -0.24));
      for (const s3 of [-1, 1]) bench.add(box(0.08, 0.42, 0.45, mat(0x4a4f57), s3 * 1.0, 0, 0));
      bench.position.set(bx, 0.06, bz); bench.rotation.y = ry; g.add(bench);
    }
    for (const [px, pz] of [[x0 + 0.6, -0.8], [tx + 2.6, tz + 2.4]]) g.add(plant(1.0, () => 0.5).translateX(px).translateZ(pz));
  }
  // Gravel and a parapet.
  g.add(box(W, 0.04, D, mat(0x6d6a63, { rough: 1 }), 0, 0, 0));
  // Gaps in the side parapets: the stair house's door on the left, the lift's on the right.
  const gapL = [D / 2 - 1.4, D / 2 - 0.4], gapR = [-1.2, 0.2];
  const parapet = [[W, 0.3, 0, -D / 2 + 0.15], [W, 0.3, 0, D / 2 - 0.15]];
  for (const [sx, [a, b]] of [[-1, gapL], [1, gapR]]) for (const [z0, z1] of [[-D / 2, a], [b, D / 2]]) parapet.push([0.3, z1 - z0, sx * (W / 2 - 0.15), (z0 + z1) / 2]);
  for (const [w, d, x, z] of parapet) g.add(box(w, 0.7, d, mat(0x8a5a44, { rough: 0.9 }), x, 0, z));
  // Water tower on legs.
  const wt = new THREE.Group();
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) wt.add(box(0.1, 2.4, 0.1, mat(0x3b3226), sx * 0.7, 0, sz * 0.7));
  wt.add(cyl(1.1, 1.1, 1.8, mat(0x8a6a4a, { rough: 0.9 }), 0, 2.4, 0, 20));
  const cone = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.8, 20), mat(0x5a4636)); cone.position.y = 4.6; wt.add(cone);
  wt.position.set(x0 + 1.6, 0, -D / 2 + 1.6);
  g.add(wt);
  for (let i = 0; i < 2; i++) {
    const hv = box(1.6, 1.0, 1.2, mat(0xb8bcc2, { metal: 0.3, rough: 0.5 }), x1 - 2 - i * 2, 0, -D / 2 + 1.5);
    g.add(hv);
    const fan = cyl(0.45, 0.45, 0.05, mat(0x2b2b2b), x1 - 2 - i * 2, 1.0, -D / 2 + 1.5, 16);
    g.add(fan);
  }
  // The name in neon over the front edge.
  const neon = sign('TRACEGATE', 1.2, { bg: null, fg: '#ff9a3a', font: '800 72px "Helvetica Neue", Arial, sans-serif', glow: 1.6 });
  neon.position.set(mid, 2.6, D / 2 - 0.6);
  g.add(neon);
  for (const sx of [-1, 1]) g.add(box(0.08, 2.0, 0.08, METAL(), mid + sx * neon.userData.width * 0.35, 0, D / 2 - 0.7));
  const neonGlow = halo(0xff8a2a, neon.userData.width * 1.1, 0.25);
  neonGlow.position.set(mid, 2.6, D / 2 - 0.3);
  g.add(neonGlow);

  const masts = new THREE.Group();
  g.add(masts);
  let sig = '';
  let beacons = [];
  function update(snap) {
    const fleet = (snap.fleet || []).filter((f) => !f.archived);
    const s = JSON.stringify([fleet.map((f) => [f.slug, f.alerts?.total, f.actions?.map((a) => a.last?.conclusion)]), R.on]);
    if (s === sig) return;
    sig = s;
    for (const o of [...masts.children]) { ctx.unpick(o); masts.remove(o); }
    beacons = [];
    const n = fleet.length;
    // The antennas stand on the right half of the roof, staggered in two lines.
    const step = Math.min(1.6, (x1 - 1 - (mid + 0.8)) / Math.max(1, n - 1));
    fleet.forEach((f, i) => {
      const x = mid + 0.8 + i * step, z = -0.6 + (i % 2) * 1.5;
      const mast = new THREE.Group();
      const h = 3 + (hash(f.slug) % 3) * 0.6;
      mast.add(box(0.5, 0.2, 0.5, mat(0x4a4f57), 0, 0, 0));
      for (const s3 of [-1, 1]) { const leg = box(0.04, h, 0.04, METAL(), s3 * 0.08, 0.2, 0); mast.add(leg); }
      for (let y = 0.6; y < h; y += 0.5) mast.add(box(0.2, 0.025, 0.025, METAL(), 0, 0.2 + y, 0));
      const dish = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 8, 0, Math.PI * 2, 0, Math.PI / 3), mat(0xe9e6df, { side: THREE.DoubleSide, rough: 0.5 }));
      dish.position.set(0, 0.2 + h * 0.62, 0.15); dish.rotation.x = Math.PI / 2 - 0.5;
      mast.add(dish);
      const fail = (f.actions || []).some((a) => a.last?.conclusion === 'failure');
      const alerts = f.alerts?.total || 0;
      const color = alerts ? 0xff3b2f : fail ? 0xf5b324 : 0x3ccf6e;
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
      bulb.position.y = 0.3 + h;
      mast.add(bulb);
      const gl = halo(color, 1.1, 0.55); gl.position.y = 0.3 + h; mast.add(gl);
      mast.position.set(x, 0, z);
      masts.add(mast);
      const repo = snap.repos.find((r) => r.slug === f.slug);
      ctx.pick(mast, repo ? { type: 'repo', id: repo.id } : { type: 'feed', id: 'fleet' });
      masts.add(label(`${esc(R.repo(f.slug.split('/').pop()))}<small>${f.version ? `v${esc(f.version)}` : ''}${alerts ? ` · ${alerts} alert${alerts === 1 ? '' : 's'}` : ''}</small>`, 'tw-tag tw-mast', new THREE.Vector3(x, h + 0.9, z)));
      beacons.push({ bulb, gl, blink: !!alerts });
    });
  }
  function tick(dt, t) {
    if (STILL) return;
    for (const b of beacons) if (b.blink) { const on = Math.sin(t * 5) > 0; b.bulb.visible = on; b.gl.visible = on; }
  }
  function locate(target) {
    if (target.type === 'feed' && target.id === 'fleet') return { pos: new THREE.Vector3(mid, ctx.y + 1.5, 0), size: 20 };
    return null;
  }
  return { update, tick, locate };
}
