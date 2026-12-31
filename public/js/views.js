// Views. Picking, walking, links, replay and the tour work the same in each 3D view.
//
//   islands  the floor plan dressed as an archipelago: each machine and zone on its own island in a
//            moving sea, palms
//   office   a STAGE, not a dressing: a cutaway diorama of an office tower (tower/tower.js). A stage
//            owns its whole scene: the shared floor plan is put away while it is up, and the stage
//            draws the snapshot its own way (a floor per machine, the mail room, the library…).
//            It answers locate(), floorAt() and home() so picking, walking and the tour still work.
//   dashboard  no 3D at all: the same snapshot as cards (dashboard.js). The scene is put away and
//            the renderer paused while it is up.
// (The hive, factory and city views were retired 2026-12-19; they are in git history before that.)
import * as THREE from 'three';
import { CELL_W, CELL_D, PORT_Z, HALL_Z, beltPath } from './layout.js';
import { repoColor } from './palette.js';
import { reducedMotion } from './scene.js';
const STILL_VIEWS = reducedMotion();
import { createTower } from './tower/tower.js';
import { buildIslandExtras } from './islands.js';

export const VIEWS = [
  { id: 'islands', icon: '🏝', label: 'Islands' },
  { id: 'office', icon: '🏢', label: 'Office' },
  { id: 'dashboard', icon: '▦', label: 'Dashboard', flat: true },
];

// Deterministic "random" so a view looks the same every time.
function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function hash(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

function waterTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2b7fae'; g.fillRect(0, 0, 256, 256);
  const r = rng(11);
  for (let i = 0; i < 420; i++) {
    g.strokeStyle = `rgba(${r() > 0.5 ? '190,235,255' : '20,70,110'},${0.08 + r() * 0.18})`;
    g.lineWidth = 1 + r() * 2;
    const x = r() * 256, y = r() * 256, w = 8 + r() * 26;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 3, x + w, y); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(40, 40);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A box whose side UVs repeat with its size, so window grids keep their scale. */
function roundedRect(w, d, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  r = Math.min(r, w / 2, d / 2);
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function createViews({ S, world }) {
  const { scene, renderer } = S;
  let current = 'islands';
  let stage = null; // the office tower and any other stage view, while it is up
  let decor = null;
  let ticks = [];
  const listeners = new Set();

  // What the factory looks like, to put back.
  const lights = { hemi: null, key: null, fill: null };
  scene.traverse((o) => {
    if (o.isHemisphereLight) lights.hemi = o;
    else if (o.isDirectionalLight && o.castShadow) lights.key = o;
    else if (o.isDirectionalLight) lights.fill = o;
  });
  const base = {
    bg: scene.background.clone(), fog: scene.fog.color.clone(), near: scene.fog.near, far: scene.fog.far,
    exposure: renderer.toneMappingExposure,
    hemi: lights.hemi && { sky: lights.hemi.color.clone(), ground: lights.hemi.groundColor.clone(), i: lights.hemi.intensity },
    key: lights.key && { c: lights.key.color.clone(), i: lights.key.intensity },
    fill: lights.fill && { c: lights.fill.color.clone(), i: lights.fill.intensity },
    groundMat: world.env.ground.material, groundY: world.env.ground.position.y,
  };
  let waterMat = null;
  let isle = null; // the islands' sky and extras, while that view is up

  // ---- atmosphere: the view's own look, then your clock and the floor's health on top ----
  // day: 0 at night, 1 at midday, from this computer's clock. storm: 0 calm … 1 several critical
  // alarms. The outdoor view (islands) gets the sky and rain; indoor ones get a red haze.
  const OUTDOOR = new Set(['islands']);
  const atmos = { day: 1, storm: 0, on: true };
  let viewEnv = {};
  const col = new THREE.Color();
  const mix = (a, b, t) => col.set(a).lerp(new THREE.Color(b), Math.max(0, Math.min(1, t))).getHex();
  function setEnv(e) { viewEnv = e || {}; applyAtmos(); }
  function weatherOf(snap) {
    const crit = (snap?.alarms || []).filter((a) => a.severity === 'critical').length;
    const warn = (snap?.alarms || []).filter((a) => a.severity === 'warn').length;
    return crit ? 0.45 + 0.55 * Math.min(1, (crit - 1) / 10) : warn ? 0.2 : 0;
  }
  function dayOf(d = new Date()) {
    const h = d.getHours() + d.getMinutes() / 60;
    return Math.max(0, Math.min(1, Math.sin(((h - 6) / 12) * Math.PI) * 1.5 + 0.1));
  }
  function applyAtmos() {
    const e = { ...viewEnv, hemi: viewEnv.hemi && { ...viewEnv.hemi }, key: viewEnv.key && { ...viewEnv.key } };
    const day = atmos.on ? atmos.day : 1, storm = atmos.on ? atmos.storm : 0;
    if (current === 'islands') {
      // Night falls on the archipelago; the sea and sky go deep blue.
      const night = 1 - day;
      e.bg = mix(e.bg ?? base.bg, 0x0b1630, night * 0.85);
      e.fog = mix(e.fog ?? e.bg, 0x0d1a36, night * 0.85);
      e.exposure = (e.exposure ?? 1) * (1 - night * 0.3);
      if (e.hemi) e.hemi.i *= 1 - night * 0.6;
      if (e.key) { e.key.i *= 1 - night * 0.75; e.key.c = mix(e.key.c, 0xa8c0ff, night); }
    } else if (current === 'office') {
      // The windows lift from deep night to dusk blue by day.
      e.bg = mix(e.bg ?? base.bg, 0x2a3c5c, day * 0.6);
    }
    if (storm > 0) {
      if (OUTDOOR.has(current)) {
        // Grey skies and rain, but the floor stays readable: alarms are for the panel to shout about.
        e.bg = mix(e.bg ?? base.bg, 0x2b3038, storm * 0.4);
        e.fog = mix(e.fog ?? e.bg, 0x30353d, storm * 0.35);
        e.near = (e.near ?? base.near) * (1 - storm * 0.12);
        e.far = (e.far ?? base.far) * (1 - storm * 0.1);
        if (e.key) e.key.i *= 1 - storm * 0.25;
      } else {
        // Indoors a critical alarm hazes the air red, never enough to hide anything.
        e.fog = mix(e.fog ?? e.bg ?? base.fog, 0x4a1008, storm * 0.14);
      }
    }
    rawEnv(e);
    stage?.setDay?.(day);
    if (current === 'islands' && isle) isle.setSky(scene.fog.color.getHex(), day, storm);
    rain.visible = OUTDOOR.has(current) && storm >= 0.3;
    rainMat.opacity = 0.25 + storm * 0.35;
  }
  // Rain: a box of streaks that follows the camera's target, so it is always where you look.
  const RAIN = 2400;
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(RAIN * 3);
  { const r = rng(5); for (let i = 0; i < RAIN; i++) { rainPos[i * 3] = (r() - 0.5) * 180; rainPos[i * 3 + 1] = r() * 60; rainPos[i * 3 + 2] = (r() - 0.5) * 180; } }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.PointsMaterial({ color: 0xb8c8dc, size: 0.22, transparent: true, opacity: 0.4, depthWrite: false });
  const rain = new THREE.Points(rainGeo, rainMat);
  rain.frustumCulled = false;
  rain.visible = false;
  scene.add(rain);
  let nextBolt = 8, bolt = 0;
  S.onTick((dt, t) => {
    if (!rain.visible) return;
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const c = S.controls.target;
    rain.position.set(c.x, 0, c.z);
    if (!still) {
      for (let i = 0; i < RAIN; i++) { let y = rainPos[i * 3 + 1] - dt * 38; if (y < 0) y += 60; rainPos[i * 3 + 1] = y; }
      rainGeo.attributes.position.needsUpdate = true;
    }
    // Lightning in a real storm: a short, bright flash of the sky light.
    if (atmos.storm >= 0.7 && !still && lights.hemi) {
      if (bolt > 0) { bolt -= dt; lights.hemi.intensity = (viewEnv.hemi?.i ?? base.hemi.i) * (bolt > 0 ? 3.2 : 1); }
      else if (t > nextBolt) { bolt = 0.12; nextBolt = t + 7 + Math.random() * 12; }
    }
  });
  function refreshAtmos() {
    const day = dayOf(), storm = weatherOf(world.snapshot);
    if (Math.abs(day - atmos.day) > 0.01 || storm !== atmos.storm) { atmos.day = day; atmos.storm = storm; applyAtmos(); }
  }
  setInterval(refreshAtmos, 5000);

  function rawEnv({ bg, fog, near, far, exposure, hemi, key, fill }) {
    scene.background.set(bg ?? base.bg);
    scene.fog.color.set(fog ?? bg ?? base.fog);
    scene.fog.near = near ?? base.near;
    scene.fog.far = far ?? base.far;
    renderer.toneMappingExposure = exposure ?? base.exposure;
    if (lights.hemi) {
      lights.hemi.color.set(hemi?.sky ?? base.hemi.sky);
      lights.hemi.groundColor.set(hemi?.ground ?? base.hemi.ground);
      lights.hemi.intensity = hemi?.i ?? base.hemi.i;
    }
    if (lights.key) { lights.key.color.set(key?.c ?? base.key.c); lights.key.intensity = key?.i ?? base.key.i; }
    if (lights.fill) { lights.fill.color.set(fill?.c ?? base.fill.c); lights.fill.intensity = fill?.i ?? base.fill.i; }
  }
  // A view may re-skin parts of the floor (racks, belts); clear() puts every original back.
  const skinned = [];
  const hidden = [];
  function reskin(fn) {
    world.statics.traverse((o) => {
      if (!o.isMesh) return;
      const m = fn(o);
      if (m === false) { hidden.push(o); o.visible = false; } // false: hide it while this view is up
      else if (m) { skinned.push([o, o.material]); o.material = m; }
    });
  }
  function showFrames(on) { world.statics.traverse((o) => { if (o.userData.skin === 'frame') o.visible = on; }); }

  function clear() {
    isle = null;
    if (decor) {
      // Picks from the outgoing view's props must not outlive them.
      decor.traverse((o) => S.pickables.delete(o));
      scene.remove(decor);
      decor.traverse((o) => { o.geometry?.dispose?.(); });
      decor = null;
    }
    ticks = [];
    for (const [o, m] of skinned) o.material = m;
    skinned.length = 0;
    for (const o of hidden) o.visible = true;
    hidden.length = 0;
    world.env.ground.material = base.groundMat;
    world.env.ground.position.y = base.groundY;
    world.env.grid.visible = true;
    showFrames(true);
    setEnv({});
  }

  // Zones every view dresses: halls, the GitHub port, hub, gate and office.
  function zones(L) {
    const out = [];
    for (const h of L.halls.values()) out.push({ kind: 'hall', x: h.center.x, z: h.center.z, w: h.w, d: h.d, local: h.local });
    // The airport: the PR terminal, its apron, taxiway and runway, on one long island.
    if (L.airfield) { const a = L.airfield.zone; out.push({ kind: 'airport', x: a.x, z: a.z, w: a.w, d: a.d }); }
    else out.push({ kind: 'port', x: 9, z: PORT_Z + 12, w: L.portW + 32, d: 30 });
    const k = L.space?.zone || 1;
    // The control tower and the design office stand on the airport island; without one they get their own.
    if (!L.airfield) {
      out.push({ kind: 'hub', x: L.hub.x, z: L.hub.z, w: 16 * k, d: 16 * k, round: true });
      out.push({ kind: 'office', x: L.office.x, z: L.office.z, w: 32 * k, d: 18 * k });
    }
    return out;
  }

  /** The point a fraction u of the way round a rounded rectangle's outline (centre cx,cz, half sizes hw,hd, corner radius rr). */
  function onRoundedRect(cx, cz, hw, hd, rr, u) {
    rr = Math.min(rr, hw, hd);
    const sx = 2 * (hw - rr), sz = 2 * (hd - rr), arc = (Math.PI / 2) * rr;
    const segs = [sx, arc, sz, arc, sx, arc, sz, arc];
    let t = (((u % 1) + 1) % 1) * segs.reduce((a, b) => a + b, 0);
    let k = 0; while (k < 7 && t > segs[k]) { t -= segs[k]; k++; }
    // Clockwise from the top edge's west end; each corner's angle runs down from its start.
    const corner = (ox, oz, a0) => { const a = a0 - (rr ? t / rr : 0); return [cx + ox + Math.cos(a) * rr, cz + oz + Math.sin(a) * rr]; };
    switch (k) {
      case 0: return [cx - hw + rr + t, cz + hd];
      case 1: return corner(hw - rr, hd - rr, Math.PI / 2);
      case 2: return [cx + hw, cz + hd - rr - t];
      case 3: return corner(hw - rr, -(hd - rr), 0);
      case 4: return [cx + hw - rr - t, cz - hd];
      case 5: return corner(-(hw - rr), -(hd - rr), -Math.PI / 2);
      case 6: return [cx - hw, cz - hd + rr + t];
      default: return corner(-(hw - rr), hd - rr, Math.PI);
    }
  }
  /** Is (x, z) within 2.5 of a baggage belt's run from a workcell to its carousel? (Sampled once per layout.) */
  let beltPts = null, beltFor = null;
  function nearBelt(L, x, z) {
    if (beltFor !== L) {
      beltFor = L; beltPts = [];
      for (const c of L.cells.values()) {
        const dock = c.repo?.slug && L.docks.get(c.repo.slug);
        if (dock && c.exit) beltPts.push(...beltPath(c, dock).getSpacedPoints(80));
      }
    }
    return beltPts.some((p) => Math.hypot(p.x - x, p.z - z) < 2.5);
  }

  function islands(L, snap, g) {
    setEnv({ bg: 0x8cc4e6, fog: 0xa9d6ee, near: 260, far: 700, exposure: 1.1,
      hemi: { sky: 0xd7ecff, ground: 0xc9a86b, i: 1.15 }, key: { c: 0xfff1d6, i: 2.3 }, fill: { c: 0x9ad0ff, i: 0.5 } });
    showFrames(false);
    world.env.grid.visible = false;
    if (!waterMat) waterMat = new THREE.MeshStandardMaterial({ map: waterTexture(), color: 0xffffff, roughness: 0.55, metalness: 0.05 }); // rough enough that a low sun glints instead of flaring
    world.env.ground.material = waterMat;
    world.env.ground.position.y = -0.6;
    ticks.push((dt) => { waterMat.map.offset.x += dt * 0.004; waterMat.map.offset.y += dt * 0.0025; });
    const sand = new THREE.MeshStandardMaterial({ color: 0xe3cf98, roughness: 1 });
    const grass = new THREE.MeshStandardMaterial({ color: 0x6fa857, roughness: 1 });
    const shallow = new THREE.MeshBasicMaterial({ color: 0x67d3d9, transparent: true, opacity: 0.55, depthWrite: false });
    const palms = [];
    const zs = zones(L);
    // A palm stands on the beach: never on an island's built-up core (any island's), never on a belt.
    const clear = (x, zz) => zs.every((o) => Math.abs(x - o.x) > o.w / 2 + 1.2 || Math.abs(zz - o.z) > o.d / 2 + 1.2) && !nearBelt(L, x, zz);
    for (const z of zs) {
      const pad = z.kind === 'hall' ? 7 : 4;
      const w = z.w + pad * 2, d = z.d + pad * 2;
      const shape = z.round ? null : roundedRect(w, d, Math.min(w, d) * 0.3);
      const mk = (sw, sd, y, mat, depth) => {
        let geo;
        if (z.round) geo = new THREE.CylinderGeometry(1, 1.06, depth, 48).scale(sw / 2, 1, sd / 2).translate(0, -depth / 2, 0);
        else geo = new THREE.ExtrudeGeometry(roundedRect(sw, sd, Math.min(sw, sd) * 0.3), { depth, bevelEnabled: false }).rotateX(Math.PI / 2);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(z.x, y, z.z);
        mesh.receiveShadow = true;
        return mesh;
      };
      g.add(mk(w + 9, d + 9, -0.55, shallow, 0.02));
      g.add(mk(w, d, 0.0, sand, 0.9));
      if (z.kind === 'hall') g.add(mk(z.w + 3, z.d + 3, 0.02, grass, 0.05));
      void shape;
      // Palms round the beach.
      const r = rng(hash(`${z.kind}${z.x}`));
      const per = 2 * (w + d);
      const n = Math.max(3, Math.round(per / (z.kind === 'hall' ? 11 : 9)));
      // Round the middle of the beach: the sand's outline, pulled in by half the beach's width.
      const inset = pad * (0.4 + r() * 0.1);
      for (let i = 0; i < n; i++) {
        const u = (i + r() * 0.3) / n;
        const [px, pz] = z.round
          ? [z.x + Math.cos(u * Math.PI * 2) * (w / 2 - inset), z.z + Math.sin(u * Math.PI * 2) * (d / 2 - inset)]
          : onRoundedRect(z.x, z.z, w / 2 - inset, d / 2 - inset, Math.max(0, Math.min(w, d) * 0.3 - inset), u);
        if (!clear(px, pz)) continue;
        palms.push({ x: px, z: pz, h: 3.5 + r() * 2.5, lean: (r() - 0.5) * 0.5, rot: r() * Math.PI * 2 });
      }
    }
    const trunkI = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.26, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 1 }), palms.length);
    // Fronds: a tapered blade, arched and drooping, seven to a palm.
    const FR = 7;
    const frondG = new THREE.PlaneGeometry(2.6, 0.7, 6, 1).translate(1.3, 0, 0).rotateX(-Math.PI / 2);
    { const p = frondG.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i); p.setY(i, 0.55 * x - 0.22 * x * x); p.setZ(i, p.getZ(i) * (1 - x / 2.9)); } frondG.computeVertexNormals(); }
    const leafI = new THREE.InstancedMesh(frondG, new THREE.MeshStandardMaterial({ color: 0x3f9a4a, roughness: 0.85, side: THREE.DoubleSide }), palms.length * FR);
    const nutI = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshStandardMaterial({ color: 0x5a3d22, roughness: 0.8 }), palms.length * 3);
    trunkI.castShadow = leafI.castShadow = true;
    const m = new THREE.Matrix4();
    palms.forEach((p, i) => {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.lean, p.rot, 0));
      trunkI.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0.0, p.z), q, new THREE.Vector3(1, p.h, 1)));
      const top = new THREE.Vector3(0, p.h, 0).applyQuaternion(q).add(new THREE.Vector3(p.x, 0, p.z));
      for (let k = 0; k < FR; k++) {
        const fq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.rot + (k / FR) * Math.PI * 2, (k % 2 ? -0.05 : 0.08), 'YXZ'));
        const s = 0.85 + ((k * 37) % 10) / 30;
        leafI.setMatrixAt(i * FR + k, m.compose(top, fq, new THREE.Vector3(s, s, s)));
        leafI.setColorAt(i * FR + k, new THREE.Color(k % 3 ? 0x4aa356 : 0x3a8a44));
      }
      for (let k = 0; k < 3; k++) nutI.setMatrixAt(i * 3 + k, m.makeTranslation(top.x + Math.cos(k * 2.1) * 0.2, top.y - 0.2, top.z + Math.sin(k * 2.1) * 0.2));
    });
    g.add(trunkI, leafI, nutI);

    // Sailboats on two courses round the whole archipelago, outside every beach and shallow, so no
    // boat ever crosses land however the islands are laid out.
    {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const z of zones(L)) {
        const ext = (z.kind === 'hall' ? 7 : 4) + 6; // the beach pad, the shallow ring, a little sea
        x0 = Math.min(x0, z.x - z.w / 2 - ext); x1 = Math.max(x1, z.x + z.w / 2 + ext);
        z0 = Math.min(z0, z.z - z.d / 2 - ext); z1 = Math.max(z1, z.z + z.d / 2 + ext);
      }
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      // A squircle (|x/a|⁴ + |z/b|⁴ = 1) hugs a box far closer than an ellipse: it holds the box's corners
      // at 2^¼ ≈ 1.19 × the half sizes (an ellipse needs √2), so the boats sail near the beaches.
      const K = 1.2;
      const courses = [{ a: ((x1 - x0) / 2) * K + 3, b: ((z1 - z0) / 2) * K + 3, dir: 1 }, { a: ((x1 - x0) / 2) * K + 11, b: ((z1 - z0) / 2) * K + 11, dir: -1 }];
      const sq = (u, c) => { const cu = Math.cos(u), su = Math.sin(u); return [cx + c.a * Math.sign(cu) * Math.sqrt(Math.abs(cu)), cz + c.b * Math.sign(su) * Math.sqrt(Math.abs(su))]; };
      // The hull: a pointed plan extruded down, a teak deck, a stripe; a mast, a mainsail on a boom, a jib.
      const plan = new THREE.Shape();
      plan.moveTo(-1.3, -0.5); plan.lineTo(0.5, -0.5); plan.quadraticCurveTo(1.4, -0.4, 1.8, 0); plan.quadraticCurveTo(1.4, 0.4, 0.5, 0.5); plan.lineTo(-1.3, 0.5); plan.quadraticCurveTo(-1.45, 0, -1.3, -0.5);
      const hullG = new THREE.ExtrudeGeometry(plan, { depth: 0.55, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 2 }).rotateX(Math.PI / 2).translate(0, 0.3, 0);
      const deckG = new THREE.ShapeGeometry(plan).rotateX(-Math.PI / 2).scale(0.92, 1, 0.86).translate(0.02, 0.32, 0);
      const tri = (pts) => { const g2 = new THREE.BufferGeometry(); g2.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3)); g2.computeVertexNormals(); return g2; };
      // Sails bellied a little: a middle vertex pushed to leeward.
      const mainG = tri([[0.2, 0.55, 0], [0.2, 3.6, 0], [-1.15, 0.7, 0.18], [0.2, 0.55, 0], [-1.15, 0.7, 0.18], [-0.45, 1.6, 0.32], [0.2, 3.6, 0], [-0.45, 1.6, 0.32], [-1.15, 0.7, 0.18]]);
      const jibG = tri([[0.3, 3.2, 0], [1.65, 0.45, 0], [0.32, 0.6, 0.12], [0.3, 3.2, 0], [0.32, 0.6, 0.12], [0.85, 1.4, 0.22]]);
      const sailM = new THREE.MeshStandardMaterial({ color: 0xfbfaf5, roughness: 0.8, side: THREE.DoubleSide });
      const deckM = new THREE.MeshStandardMaterial({ color: 0xb8875a, roughness: 0.85 });
      const sparM = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, metalness: 0.7, roughness: 0.3 });
      const r = rng(5);
      const HULLS = [0xf4f1ea, 0x1f3b5a, 0xf4f1ea, 0xb8352c, 0xf4f1ea, 0x2d6e5a, 0xf4f1ea];
      const STRIPE = [0x2f6fd8, 0xf4f1ea, 0xd23c3c, 0xf4f1ea, 0x1f3b5a, 0xf4f1ea, 0xf5b324];
      for (let i = 0; i < 7; i++) {
        const course = courses[i % 2];
        const boat = new THREE.Group();
        const heel = new THREE.Group(); boat.add(heel);
        const hullMesh = new THREE.Mesh(hullG, new THREE.MeshStandardMaterial({ color: HULLS[i], roughness: 0.45, metalness: 0.1 })); hullMesh.castShadow = true; heel.add(hullMesh);
        const stripe = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.08, bevelEnabled: false }).rotateX(Math.PI / 2).scale(1.04, 1, 1.12).translate(-0.02, 0.18, 0), new THREE.MeshStandardMaterial({ color: STRIPE[i], roughness: 0.5 }));
        heel.add(stripe);
        heel.add(new THREE.Mesh(deckG, deckM));
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 3.3, 8), sparM); mast.position.set(0.2, 2.0, 0); mast.castShadow = true; heel.add(mast);
        const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.45, 6).rotateZ(Math.PI / 2), sparM); boom.position.set(-0.5, 0.62, 0.1); heel.add(boom);
        const main = new THREE.Mesh(mainG, sailM); main.castShadow = true; heel.add(main);
        const jib = new THREE.Mesh(jibG, sailM); heel.add(jib);
        const s0 = r() * Math.PI * 2, sp = (0.012 + r() * 0.01) * course.dir, roll = r() * 6;
        boat.scale.setScalar(1.15);
        g.add(boat);
        const place = (t) => {
          const u = s0 + t * sp;
          const [x, z] = sq(u, course);
          // Heading along the course; the bow (+x) points the way the boat is going.
          const [nx, nz] = sq(u + 0.01 * Math.sign(sp), course);
          const dx = nx - x, dz = nz - z;
          boat.position.set(x, -0.42, z);
          boat.rotation.y = Math.atan2(-dz, dx);
          heel.rotation.x = 0.12 * Math.sign(sp) + Math.sin(t * 1.1 + roll) * 0.04; // heeled to leeward, rocking
          heel.rotation.z = Math.sin(t * 0.8 + roll) * 0.03;
          boat.position.y = -0.42 + Math.sin(t * 1.4 + roll) * 0.06;
        };
        place(0);
        ticks.push((dt, t) => place(STILL_VIEWS ? 0 : t));
      }
    }
    // The machine islands are the airport's concourses: polished terrazzo floors, and the worktree
    // racks in brushed steel and airport blue, like a baggage hall's.
    const terrazzo = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const x = c.getContext('2d');
      x.fillStyle = '#e4e2dc'; x.fillRect(0, 0, 256, 256);
      const r = rng(23);
      for (let i = 0; i < 1400; i++) { const v = r(); x.fillStyle = v < 0.5 ? `rgba(120,118,110,${0.2 + r() * 0.3})` : v < 0.8 ? `rgba(255,255,255,${0.4 + r() * 0.4})` : `rgba(70,110,150,${0.25 + r() * 0.3})`; x.fillRect(r() * 256, r() * 256, 1 + r() * 3, 1 + r() * 3); }
      x.fillStyle = 'rgba(60,70,80,0.18)'; for (let i = 0; i < 256; i += 64) { x.fillRect(i, 0, 1, 256); x.fillRect(0, i, 256, 1); }
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    const steel = new THREE.MeshStandardMaterial({ color: 0xc3c9d1, metalness: 0.8, roughness: 0.3 });
    const airBlue = new THREE.MeshStandardMaterial({ color: 0x1f5fb8, metalness: 0.4, roughness: 0.4 });
    reskin((o) => {
      if (o.userData.skin === 'rack-up') return steel;
      if (o.userData.skin === 'rack-beam') return airBlue;
      if (o.userData.skin !== 'deck') return null;
      const t = terrazzo.clone(); t.needsUpdate = true;
      const [w, d] = o.userData.size || [20, 20];
      t.repeat.set(w / 12, d / 12);
      // Honed rather than mirror-polished: a glossier floor turns the hall's work light into a glare.
      return new THREE.MeshStandardMaterial({ map: t, color: 0xeeeeee, roughness: 0.6, metalness: 0 });
    });
    isle = buildIslandExtras({ S, g, Z: zones(L), ticks, atmos });
    applyAtmos();
  }

  // ------------------------------------------------------------------------------------- stages
  // A stage replaces the floor plan instead of dressing it. While one is up, the world's root,
  // ground and grid are put away (their labels go with them), and the stage gets every snapshot.
  const STAGES = { office: createTower };
  const worldRoot = world.statics.parent;
  function showWorld(on) {
    if (on) { if (!worldRoot.parent) scene.add(worldRoot); }
    else scene.remove(worldRoot);
    world.env.ground.visible = on;
    if (!on) world.env.grid.visible = false;
  }
  function stageUp() {
    if (!stage) {
      stage = STAGES[current](S);
      stage.onSelect = (t) => selectHook(t);
    }
    showWorld(false);
    stage.attach();
    if (world.snapshot) stage.update(world.snapshot);
    stage.setDay?.(atmos.on ? atmos.day : 1);
    setEnv(stage.env);
    S.walk.setFloorAt?.((p) => stage.floorAt(p));
    // A diorama is looked into level: let the orbit come down to the horizon.
    S.controls.maxPolarAngle = Math.PI * 0.5;
  }
  function stageDown() {
    if (!stage) return;
    stage.dispose();
    stage = null;
    S.walk.setFloorAt?.(null);
    S.controls.maxPolarAngle = Math.PI * 0.47;
    showWorld(true);
  }
  let selectHook = () => {};

  const BUILD = { islands };
  function apply() {
    clear();
    if (STAGES[current]) { stageUp(); S.setPaused?.(false); return; }
    stageDown();
    // The dashboard draws no scene: put the floor plan away and stop rendering until a 3D view is back.
    const flat = VIEWS.find((v) => v.id === current)?.flat;
    showWorld(!flat);
    S.setPaused?.(!!flat);
    if (flat) return;
    const L = world.layout;
    if (!L) return;
    decor = new THREE.Group();
    decor.name = `view:${current}`;
    BUILD[current](L, world.snapshot, decor);
    scene.add(decor);
    if (morph && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      // Towers rise, islands surface, combs and desks grow out of the floor.
      morph = false;
      const g = decor;
      const t0 = performance.now();
      let k = 0;
      g.scale.y = 0.001;
      ticks.push(() => {
        if (k >= 1) return;
        k = Math.min(1, (performance.now() - t0) / 1100);
        const e = 1 - Math.pow(1 - k, 3);
        g.scale.y = Math.max(0.001, e * (1 + Math.sin(e * Math.PI) * 0.08));
      });
    }
    morph = false;
  }
  let morph = false;
  // Towers and desks hang on the layout: rebuild them whenever the floor plan does.
  world.onRebuild(() => apply());
  S.onTick((dt, t) => { for (const f of ticks) f(dt, t); });

  // A short dip to the sky colour between views, so a switch reads as a scene change, not a glitch.
  const fade = document.getElementById('view-fade');
  let first = true;
  function set(id) {
    if (!VIEWS.some((v) => v.id === id)) id = 'islands';
    const go = (animate) => {
      current = id;
      try { localStorage.setItem('tracegate-ui.view.v3', id); } catch { /* private mode */ }
      // A floor-plan change rebuilds the world, whose hook re-applies this view's decor.
      morph = animate;
      relayout(animate);
      refreshAtmos();
      applyAtmos();
      S.walk?.setFly?.(false);
      for (const f of listeners) f(id);
    };
    if (first || !fade || matchMedia('(prefers-reduced-motion: reduce)').matches) { const anim = !first; first = false; go(anim); return id; }
    fade.classList.add('on');
    setTimeout(() => { go(true); requestAnimationFrame(() => fade.classList.remove('on')); }, 220);
    return id;
  }
  // Each view's spacing: its defaults, then what was set in the Layout panel (kept per view), then
  // ?space=cellW:9,aisle:2 in the address for the first view shown.
  const urlSpace = (() => {
    const q = new URLSearchParams(location.search).get('space');
    if (!q) return null;
    return Object.fromEntries(q.split(',').map((kv) => kv.split(':')).filter((p) => p.length === 2));
  })();
  function spaceFor(id) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(`tracegate-ui.space.${id}`) || '{}'); } catch { /* private mode */ }
    return { ...saved, ...(urlSpace && id === (new URLSearchParams(location.search).get('view') || id) ? urlSpace : {}) };
  }
  function relayout(animate = false) {
    morph = animate;
    const rebuilt = world.setMode?.('grid', current, spaceFor(current));
    // A rebuild re-dresses the view through its hook.
    if (!rebuilt) apply();
  }
  /** Change the current view's spacing (null resets it to the view's defaults). */
  function setSpace(overrides) {
    try {
      if (overrides) localStorage.setItem(`tracegate-ui.space.${current}`, JSON.stringify(overrides));
      else localStorage.removeItem(`tracegate-ui.space.${current}`);
    } catch { /* private mode */ }
    relayout(false);
    refreshAtmos();
    applyAtmos();
  }
  const cycle = () => set(VIEWS[(VIEWS.findIndex((v) => v.id === current) + 1) % VIEWS.length].id);
  const saved = (() => { try { return localStorage.getItem('tracegate-ui.view.v3'); } catch { return null; } })();
  // Islands: is this spot on land (an island, with its beach) or out on the water?
  function isLand(x, z) {
    const L = world.layout;
    if (!L) return true;
    return zones(L).some((q) => {
      const pad = (q.kind === 'hall' ? 7 : 4) + 2;
      if (q.round) return Math.hypot(x - q.x, z - q.z) < Math.max(q.w, q.d) / 2 + pad;
      return Math.abs(x - q.x) < q.w / 2 + pad && Math.abs(z - q.z) < q.d / 2 + pad;
    });
  }
  return { set, cycle, isLand, setSpace, spaceFor: () => spaceFor(current), get current() { return current; }, atmosphere: { get day() { return atmos.day; }, get storm() { return atmos.storm; }, get on() { return atmos.on; }, set on(v) { atmos.on = !!v; applyAtmos(); } }, event: (e) => { stage?.event(e); }, get stage() { return stage; }, update: (snap) => { stage?.update(snap); if (stage) refreshAtmos(); }, onSelect: (f) => { selectHook = f; }, initial: new URLSearchParams(location.search).get('view') || saved || 'dashboard', onChange: (f) => listeners.add(f) };
}

export { HALL_Z };
