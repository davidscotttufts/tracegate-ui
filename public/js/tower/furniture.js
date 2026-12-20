// Furniture and props for the tower, modelled from primitives: desks, chairs, monitors, shelving,
// parcels, envelopes, plants, lamps. Builders return Groups with their feet at y = 0, facing +z.
import * as THREE from 'three';
import { mat, box, cyl, slab, glowMat, halo, rng } from './kit.js';

const WOOD = () => mat(0xb98a5a, { rough: 0.6 });
const WOOD_DARK = () => mat(0x6b4a2f, { rough: 0.65 });
const METAL = () => mat(0x9aa3ad, { metal: 0.5, rough: 0.35 });
const BLACK = () => mat(0x23262b, { rough: 0.5 });

/** An office chair: five-star base, gas lift, seat and back. */
export function chair(color = 0x2d3440) {
  const g = new THREE.Group();
  const c = mat(color, { rough: 0.8 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = box(0.04, 0.03, 0.3, BLACK(), Math.sin(a) * 0.15, 0.04, Math.cos(a) * 0.15);
    leg.rotation.y = a;
    g.add(leg);
  }
  g.add(cyl(0.025, 0.025, 0.36, METAL(), 0, 0.06, 0));
  const seat = slab(0.48, 0.08, 0.46, 0.08, c); seat.position.y = 0.42; g.add(seat);
  const back = slab(0.44, 0.5, 0.06, 0.06, c); back.position.set(0, 0.52, -0.24); back.rotation.x = -0.1; g.add(back);
  return g;
}

/** A desk 1.6 × 0.8, top at 0.74, with a monitor, keyboard and whatever sits on it. */
export function desk({ seed = 'd', screen = null, top = 0xd8c3a0, w = 1.6 } = {}) {
  const r = rng(seed);
  const g = new THREE.Group();
  const t = slab(w, 0.05, 0.8, 0.04, mat(top, { rough: 0.55 }));
  t.position.y = 0.7;
  g.add(t);
  for (const sx of [-1, 1]) {
    g.add(box(0.05, 0.7, 0.7, METAL(), sx * (w / 2 - 0.08), 0, 0));
  }
  g.add(box(w - 0.2, 0.35, 0.02, mat(0x9ea6ae, { metal: 0.3 }), 0, 0.3, 0.34)); // modesty panel (desk front faces +z, worker sits at -z)
  // Monitor on a stand, facing the worker (-z side).
  const mon = new THREE.Group();
  mon.add(box(0.2, 0.02, 0.14, BLACK(), 0, 0, 0));
  mon.add(box(0.04, 0.22, 0.03, BLACK(), 0, 0.02, 0.02));
  const bezel = box(0.66, 0.4, 0.035, BLACK(), 0, 0.2, 0);
  mon.add(bezel);
  const sMat = screen || glowMat(0x2a3140, 0.4);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.34), sMat);
  scr.position.set(0, 0.4, -0.019);
  scr.rotation.y = Math.PI;
  mon.add(scr);
  mon.position.set(0, 0.75, 0.18);
  g.add(mon);
  g.userData.screen = scr;
  // Keyboard and mouse.
  g.add(box(0.44, 0.02, 0.14, mat(0x2b2e33), 0, 0.75, -0.16));
  g.add(box(0.06, 0.02, 0.1, mat(0x2b2e33), 0.32, 0.75, -0.16));
  // Clutter: a plant, papers, a photo frame, a mug.
  if (r() < 0.45) g.add(plant(0.18, r).translateX(-w / 2 + 0.2).translateY(0.75).translateZ(0.2));
  if (r() < 0.6) { const p = box(0.22, 0.03, 0.3, mat(0xf4f1ea), w / 2 - 0.28, 0.75, -0.05); p.rotation.y = r() - 0.5; g.add(p); }
  if (r() < 0.35) { const f = box(0.12, 0.15, 0.02, mat(0x7a5a3a), -w / 2 + 0.45, 0.75, 0.25); f.rotation.x = -0.25; g.add(f); }
  if (r() < 0.5) g.add(cyl(0.04, 0.035, 0.09, mat([0xf4f1ea, 0xc0392b, 0x2e86c1][Math.floor(r() * 3)]), w / 2 - 0.5, 0.75, -0.25, 10));
  return g;
}

/**
 * A cubicle 2.2 × 2.4: a cream desk across its back on grey-teal drawer pedestals, partitions behind
 * and to the left, a monitor facing the worker (who sits at +z with their back to you), and a desk
 * lamp whose warm glow is the light of the floor at night. userData.screen is the monitor's face.
 */
export function cubicle({ seed = 'c' } = {}) {
  const r = rng(seed);
  const g = new THREE.Group();
  const wall = mat(0xe6e1d6, { rough: 0.9 });
  const trim = mat(0xb9b3a6, { rough: 0.7 });
  g.add(box(2.2, 1.15, 0.07, wall, 0, 0, -1.15));
  g.add(box(0.07, 1.15, 1.5, wall, -1.08, 0, -0.45));
  g.add(box(2.24, 0.05, 0.1, trim, 0, 1.15, -1.15));
  g.add(box(0.1, 0.05, 1.5, trim, -1.08, 1.15, -0.45));
  const top = slab(1.7, 0.05, 0.72, 0.03, mat(0xe9d8b4, { rough: 0.55 }));
  top.position.set(-0.15, 0.72, -0.74);
  g.add(top);
  const ped = mat(0x5d6f72, { rough: 0.6 });
  for (const px of [-0.82, 0.52]) {
    g.add(box(0.42, 0.7, 0.62, ped, px, 0.02, -0.74));
    for (let k = 0; k < 3; k++) g.add(box(0.14, 0.02, 0.02, mat(0xd8d2c4), px, 0.16 + k * 0.22, -0.42));
  }
  // Monitor, facing +z.
  const mon = new THREE.Group();
  mon.add(box(0.2, 0.02, 0.14, BLACK(), 0, 0, 0), box(0.04, 0.2, 0.03, BLACK(), 0, 0.02, -0.03));
  mon.add(box(0.6, 0.38, 0.04, mat(0x2a2d32, { rough: 0.4 }), 0, 0.18, -0.02));
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.32), glowMat(0x2a3140, 0.4));
  scr.position.set(0, 0.37, 0.002);
  mon.add(scr);
  mon.position.set(-0.1, 0.77, -0.92);
  g.add(mon);
  g.userData.screen = scr;
  g.add(box(0.42, 0.02, 0.14, mat(0x3b3f45), -0.1, 0.77, -0.55));
  // The lamp: a warm cube shade with a soft glow.
  const lamp = new THREE.Group();
  lamp.add(box(0.12, 0.03, 0.12, mat(0x3b3f45), 0, 0, 0), box(0.025, 0.2, 0.025, mat(0x3b3f45), 0, 0.03, 0));
  const shade = box(0.2, 0.18, 0.2, new THREE.MeshBasicMaterial({ color: 0xffd58a }), 0, 0.22, 0);
  shade.castShadow = false;
  lamp.add(shade);
  const glow = halo(0xffc46a, 1.1, 0.55);
  glow.position.y = 0.32;
  lamp.add(glow);
  lamp.position.set(0.55, 0.77, -0.95);
  g.add(lamp);
  g.userData.lamp = { shade, glow };
  // Something personal: a mug, a little plant or a stack of papers.
  const k = r();
  if (k < 0.33) g.add(cyl(0.04, 0.035, 0.09, mat([0xf4f1ea, 0xc0392b, 0x2e86c1][Math.floor(r() * 3)]), 0.3, 0.77, -0.55, 10));
  else if (k < 0.66) g.add(plant(0.22, r).translateX(-0.75).translateY(0.77).translateZ(-0.9));
  else g.add(box(0.22, 0.06, 0.3, mat(0xf4f1ea), -0.7, 0.77, -0.7));
  return g;
}

/** A potted plant of height h. */
export function plant(h = 1, r = Math.random) {
  const g = new THREE.Group();
  const pot = cyl(h * 0.22, h * 0.17, h * 0.3, mat([0xc96f4a, 0xe8e2d6, 0x3c4a5c][Math.floor(r() * 3)]), 0, 0, 0, 12);
  g.add(pot);
  const leaf = mat([0x4f8a4a, 0x3f7a52, 0x6a9a3c][Math.floor(r() * 3)], { rough: 0.9 });
  for (let i = 0; i < 5; i++) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(h * (0.2 + r() * 0.12), 0), leaf);
    s.position.set((r() - 0.5) * h * 0.3, h * (0.42 + r() * 0.4), (r() - 0.5) * h * 0.3);
    s.castShadow = true;
    g.add(s);
  }
  return g;
}

/** A tall floor lamp or a pendant: returns { group, light-bulb mesh }. */
export function pendant(color = 0xffe2b0, drop = 0.9) {
  const g = new THREE.Group();
  g.add(cyl(0.006, 0.006, drop, BLACK(), 0, -drop, 0, 4));
  const shade = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.2, 18, 1, true), mat(0x2d6a5a, { side: THREE.DoubleSide, rough: 0.5 }));
  shade.position.y = -drop - 0.05;
  g.add(shade);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), glowMat(color, 2));
  bulb.position.y = -drop - 0.12;
  g.add(bulb);
  const h = halo(color, 0.9, 0.45);
  h.position.y = -drop - 0.15;
  g.add(h);
  return g;
}

/** A bookcase of `levels` shelves, w wide: the books go in separately (instanced). */
export function bookcase(w, h, d, levels) {
  const g = new THREE.Group();
  const wood = WOOD_DARK();
  g.add(box(w, 0.06, d, wood, 0, 0, 0));
  g.add(box(w, 0.06, d, wood, 0, h - 0.06, 0));
  g.add(box(0.06, h, d, wood, -w / 2 + 0.03, 0, 0));
  g.add(box(0.06, h, d, wood, w / 2 - 0.03, 0, 0));
  g.add(box(w, h, 0.03, mat(0x4a3322), 0, 0, -d / 2 + 0.015));
  const step = (h - 0.12) / levels;
  for (let i = 1; i < levels; i++) g.add(box(w - 0.08, 0.04, d - 0.03, wood, 0, 0.06 + i * step - 0.02, 0.015));
  g.userData.shelfY = (i) => 0.06 + i * step + 0.02;
  g.userData.step = step;
  return g;
}

/** A cardboard parcel w × h × d with tape, optional stamp colour. */
export function parcel(w, h, d, stamp = null) {
  const g = new THREE.Group();
  g.add(box(w, h, d, mat(0xc79a62, { rough: 0.95 })));
  g.add(box(w + 0.005, 0.012, 0.07, mat(0xd9c39a, { rough: 0.6 }), 0, h - 0.006, 0));
  g.add(box(0.07, h + 0.004, d + 0.005, mat(0xd9c39a, { rough: 0.6 }), 0, 0, 0));
  if (stamp != null) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(w, h) * 0.5, Math.min(w, h) * 0.3), mat(stamp, { emissive: stamp, ei: 0.25 }));
    s.position.set(-w * 0.2, h * 0.55, d / 2 + 0.004);
    s.rotation.z = 0.15;
    g.add(s);
  }
  return g;
}

/** An envelope lying or standing: a thin slab with a flap line. */
export function envelope(color = 0xf2ead8, w = 0.24, h = 0.14) {
  const g = new THREE.Group();
  g.add(box(w, h, 0.012, mat(color, { rough: 0.9 })));
  const flap = new THREE.Mesh(new THREE.CircleGeometry(w * 0.5, 3), mat(0xe0d6bf, { rough: 0.9 }));
  flap.rotation.z = -Math.PI / 2; flap.scale.y = (h * 0.6) / (w * 0.5);
  flap.position.set(0, h * 0.72, 0.008);
  g.add(flap);
  return g;
}

/** A sofa, w wide. */
export function sofa(w = 2, color = 0x7a4b3a) {
  const g = new THREE.Group();
  const c = mat(color, { rough: 0.95 });
  const base = slab(w, 0.42, 0.85, 0.1, c); g.add(base);
  const back = slab(w, 0.45, 0.22, 0.08, c); back.position.set(0, 0.42, -0.31); g.add(back);
  for (const s of [-1, 1]) { const a = slab(0.2, 0.25, 0.85, 0.06, c); a.position.set(s * (w / 2 - 0.1), 0.42, 0); g.add(a); }
  for (let i = 0; i < Math.round(w / 0.8); i++) { const cu = slab(w / Math.round(w / 0.8) - 0.06, 0.1, 0.6, 0.08, mat(color, { rough: 0.9, emissive: 0xffffff, ei: 0.02 })); cu.position.set(-w / 2 + (i + 0.5) * (w / Math.round(w / 0.8)), 0.42, 0.06); g.add(cu); }
  return g;
}

/** A filing cabinet of n drawers. */
export function cabinet(n = 4, color = 0x7d8794) {
  const g = new THREE.Group();
  const h = n * 0.32;
  g.add(box(0.5, h, 0.6, mat(color, { metal: 0.3, rough: 0.5 })));
  for (let i = 0; i < n; i++) g.add(box(0.14, 0.025, 0.02, METAL(), 0, i * 0.32 + 0.22, 0.31));
  return g;
}

/** A water cooler and a coffee counter, for the kitchenettes. */
export function kitchenette() {
  const g = new THREE.Group();
  const counter = box(2.2, 0.9, 0.6, mat(0xe9e6df), 0, 0, 0);
  g.add(counter);
  g.add(box(2.24, 0.05, 0.64, mat(0x3b3f45, { rough: 0.35 }), 0, 0.9, 0));
  g.add(box(0.32, 0.42, 0.34, BLACK(), -0.6, 0.95, -0.05)); // coffee machine
  g.add(box(0.1, 0.06, 0.02, glowMat(0x46e08a, 1.2), -0.6, 1.25, 0.13));
  g.add(cyl(0.05, 0.05, 0.12, mat(0xf4f1ea), 0.2, 0.95, 0.05, 10));
  g.add(cyl(0.05, 0.05, 0.12, mat(0xc0392b), 0.34, 0.95, 0.02, 10));
  const cooler = new THREE.Group();
  cooler.add(box(0.34, 1.0, 0.34, mat(0xf0f0ee), 0, 0, 0));
  cooler.add(cyl(0.15, 0.15, 0.42, mat(0x8fc9ef, { transparent: true, opacity: 0.6, rough: 0.1 }), 0, 1.0, 0, 16));
  cooler.position.set(1.5, 0, 0);
  g.add(cooler);
  return g;
}

/** A glass partition panel (for the corner office). */
export function glassPanel(w, h) {
  const g = new THREE.Group();
  const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), mat(0xbfe3f2, { transparent: true, opacity: 0.22, rough: 0.05, metal: 0.1, depthWrite: false }));
  glass.position.y = h / 2;
  glass.raycast = () => {};
  g.add(glass);
  g.add(box(w, 0.05, 0.05, METAL(), 0, h - 0.05, 0));
  g.add(box(w, 0.05, 0.05, METAL(), 0, 0, 0));
  return g;
}

export { WOOD, WOOD_DARK, METAL, BLACK };
