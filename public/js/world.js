// Builds the factory from a snapshot and keeps it in sync: static structures are rebuilt only when
// the floor plan changes; actors, totes, crates and lights update in place.
import * as THREE from 'three';
import { makeRobot, fit, cloneStatic } from './assets.js';
import { computeLayout, configureSpace, seatAt, beltPath, tubePath, HEX_R, CELL_W, CELL_D, PORT_Z, DOCK_Z, DOLLY_Z, DOCK_W, HALL_Z, BELT_Y, BELT_R, TUBE_Y, ZONE, JB_YAW } from './layout.js';
import { C, VENDOR, STATE_COLOR, HEALTH_COLOR, DOC_COLOR, repoColor, esc } from './palette.js';
import { R } from './names.js';
import { buildAirfield, syncPad, tickPad, testLaunch, makeCarousel, makeTower, makeCheckIn, suitcaseGeometry, suitcaseMaterial } from './airfield.js';
import { reducedMotion } from './scene.js';
const STILL = reducedMotion();

const box = (w, h, d, color, opts = {}) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.75, metalness: 0.1, ...opts }));
  m.castShadow = !opts.noShadow; m.receiveShadow = true;
  return m;
};
const glow = (color, intensity = 1) => new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: intensity, roughness: 0.4 });

/** One mesh of a GLB as an instancing template, normalised to a 1-unit footprint on y=0. */
function instTemplate(gltf, fallback) {
  if (!gltf) return { geometry: fallback, material: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }), base: new THREE.Matrix4(), size: new THREE.Vector3(1, 1, 1) };
  gltf.scene.updateMatrixWorld(true);
  let mesh = null;
  gltf.scene.traverse((o) => { if (o.isMesh && !mesh) mesh = o; });
  const bb = new THREE.Box3().setFromObject(mesh);
  const size = bb.getSize(new THREE.Vector3());
  const k = 1 / Math.max(size.x, size.z);
  const base = new THREE.Matrix4().makeScale(k, k, k)
    .multiply(new THREE.Matrix4().makeTranslation(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2))
    .multiply(mesh.matrixWorld);
  const material = mesh.material.clone();
  material.color = new THREE.Color(0xffffff);
  return { geometry: mesh.geometry, material, base, size: size.multiplyScalar(k) };
}

export function createWorld(S, assets) {
  const { scene, label, pickables } = S;
  const root = new THREE.Group();
  const statics = new THREE.Group();
  const dynamic = new THREE.Group();
  root.add(statics, dynamic);
  scene.add(root);

  const index = new Map();       // "type:id" -> { pos, obj }
  const robots = new Map();      // agent id -> robot record
  const subs = new Map();        // subagent key -> record
  const beacons = new Map();     // key -> beacon
  const belts = new Map();       // repo id -> curve
  const tubes = new Map();       // machine id -> curve
  const cellParts = new Map();   // repo id -> { crates, andon, label }
  let layout = null;
  let layoutSig = '';
  let snapshot = null;
  let override = null; // replay: agent id -> state from a history frame

  // A PR is a suitcase (airfield.js); one geometry for every bag on the floor.
  const toteT = { geometry: suitcaseGeometry(), material: suitcaseMaterial(), base: new THREE.Matrix4() };
  // A suitcase lying on its back, centred on the origin, about the size of a rack bay's old crate
  // (0.8 wide, 0.53 high, 0.96 long), its handle toward -z: a worktree on the rack.
  const lyingCase = (() => {
    const geo = toteT.geometry.clone().rotateX(-Math.PI / 2).scale(1.6, 1.9, 1.5);
    geo.computeBoundingBox(); const cc = geo.boundingBox.getCenter(new THREE.Vector3());
    return geo.translate(-cc.x, -cc.y, -cc.z);
  })();
  // The same tote lying on its back, as stacked bags lie: base on y=0, length along z. 0.3 high.
  const toteLying = (() => {
    const R = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    const g = toteT.geometry.clone().applyMatrix4(R); g.computeBoundingBox(); const b = g.boundingBox; g.dispose();
    return { base: new THREE.Matrix4().makeTranslation(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2).multiply(R) };
  })();
  const CASE_COLOURS = [0x2c4a7a, 0xb23a3a, 0x2f8f83, 0x3b3f47, 0xc98a2b, 0x6a4c93];
  const carousels = new Map(); // dock slug -> carousel
  const matStrip = glow(0xffd9a0, 1.6);

  // ---------------------------------------------------------------------------------- ground
  const env = {};
  const rebuildHooks = new Set();
  {
    const tex = assets.concrete;
    for (const t of [tex.map, tex.normalMap, tex.roughnessMap]) t.repeat.set(70, 70);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), new THREE.MeshStandardMaterial({ ...tex, color: 0x30343c, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new THREE.GridHelper(700, 140, 0x252a33, 0x1b1f27);
    grid.position.y = 0.01;
    grid.material.transparent = true; grid.material.opacity = 0.5;
    scene.add(grid);
    Object.assign(env, { ground, grid });
  }

  // ---------------------------------------------------------------------------------- beacons
  function makeBeacon(key, pos, { height = 3, scale = 1 } = {}) {
    const g = new THREE.Group();
    g.position.copy(pos);
    const pole = box(0.12 * scale, height, 0.12 * scale, 0x30353f);
    pole.position.y = height / 2;
    g.add(pole);
    const lamps = [C.red, C.amber, C.green].map((c, i) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.2 * scale, 0.2 * scale, 0.32 * scale, 16), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, roughness: 0.3, transparent: true, opacity: 0.95 }));
      m.position.y = height + 0.2 * scale + (2 - i) * 0.34 * scale;
      g.add(m);
      return m;
    });
    // A rotating light cone for critical alarms: visible from across the floor.
    const cone = new THREE.Mesh(new THREE.ConeGeometry(1.4 * scale, 4 * scale, 24, 1, true), new THREE.MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
    cone.rotation.z = Math.PI / 2;
    cone.position.set(2 * scale, 0, 0);
    const spinner = new THREE.Group();
    spinner.position.y = lamps[0].position.y;
    spinner.add(cone);
    g.add(spinner);
    statics.add(g);
    const b = { g, lamps, spinner, cone, mode: 'ok' };
    b.set = (mode) => { b.mode = mode; };
    beacons.set(key, b);
    return b;
  }

  // ---------------------------------------------------------------------------------- rebuild
  function clearStatics() {
    for (const o of [...statics.children]) { statics.remove(o); o.traverse?.((x) => { x.geometry?.dispose?.(); if (x.isCSS2DObject) x.element.remove(); }); }
    for (const p of [...pickables]) if (!p.userData.dynamic) pickables.delete(p);
    beacons.clear(); belts.clear(); tubes.clear(); cellParts.clear();
    for (const [k, v] of index) if (!v.dynamic) index.delete(k);
    // CSS2D labels leave their element in the DOM when removed from the scene: take it out too.
  }

  // A label can carry a pick target: clicking (or right-clicking) it then acts on that thing.
  function tagLabel(l, pick) {
    if (!pick) return l;
    l.element.dataset.t = JSON.stringify(pick);
    l.element.classList.add('clickable');
    return l;
  }
  function addLabel(parent, html, cls, pos, opts) {
    const l = tagLabel(label(html, cls, opts), opts?.pick);
    l.position.copy(pos);
    parent.add(l);
    return l;
  }

  function buildHall(h) {
    const g = new THREE.Group();
    const { center: c, w, d } = h;
    const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 0.2, d), new THREE.MeshStandardMaterial({ ...assets.concrete, color: h.local ? 0x9aa0aa : 0x7d838d, roughness: 0.95 }));
    for (const t of [assets.concrete.map]) t.repeat.set(70, 70);
    slab.position.set(c.x, 0.1, c.z);
    slab.receiveShadow = true;
    slab.userData.skin = 'deck';
    slab.userData.size = [w, d];
    slab.userData.pick = { type: 'machine', id: h.id };
    pickables.add(slab);
    g.add(slab);
    // Safety-yellow floor border.
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w - 0.6, 0.01, d - 0.6)), new THREE.LineBasicMaterial({ color: 0xf5b324 }));
    edge.position.set(c.x, 0.22, c.z);
    g.add(edge);
    // Low walls and a steel frame: reads as a building from above without hiding the floor.
    const wallM = new THREE.MeshStandardMaterial({ color: 0x4a5261, roughness: 0.6, metalness: 0.3, normalMap: assets.cladding });
    for (const [x, z, ww, dd] of [[c.x, c.z - d / 2, w, 0.3], [c.x, c.z + d / 2, w, 0.3], [c.x - w / 2, c.z, 0.3, d], [c.x + w / 2, c.z, 0.3, d]]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(ww, 1.1, dd), wallM);
      wall.position.set(x, 0.55, z); wall.castShadow = true; wall.receiveShadow = true;
      wall.userData.skin = 'frame';
      g.add(wall);
    }
    const H = 9;
    const nx = Math.max(2, Math.round(w / 12)), nz = Math.max(2, Math.round(d / 12));
    const colM = new THREE.MeshStandardMaterial({ color: 0x5c6575, metalness: 0.5, roughness: 0.4 });
    for (let i = 0; i <= nx; i++) for (const z of [c.z - d / 2, c.z + d / 2]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, H, 0.35), colM);
      p.position.set(c.x - w / 2 + (i * w) / nx, H / 2, z); p.castShadow = true; p.userData.skin = 'frame'; g.add(p);
    }
    for (let i = 1; i < nz; i++) for (const x of [c.x - w / 2, c.x + w / 2]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.35, H, 0.35), colM);
      p.position.set(x, H / 2, c.z - d / 2 + (i * d) / nz); p.castShadow = true; p.userData.skin = 'frame'; g.add(p);
    }
    for (const [x, z, ww, dd] of [[c.x, c.z - d / 2, w, 0.3], [c.x, c.z + d / 2, w, 0.3], [c.x - w / 2, c.z, 0.3, d], [c.x + w / 2, c.z, 0.3, d]]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.4, dd), colM);
      beam.position.set(x, H, z); beam.userData.skin = 'frame'; g.add(beam);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.08, ww - 0.6), 0.06, Math.max(0.08, dd - 0.6)), matStrip);
      strip.position.set(x, H - 0.25, z); strip.userData.skin = 'frame'; g.add(strip);
    }
    // Work lights: a few warm point lights so halls glow at night.
    if (h.local) {
      // Physical falloff (decay 2) from the roof: a soft wash, not a hotspot that the floor and bloom blow out.
      const lamp = new THREE.PointLight(0xffd7a0, 40, Math.max(w, d) * 0.9, 2);
      lamp.position.set(c.x, H - 1, c.z);
      g.add(lamp);
    }
    const m = h.machine;
    addLabel(g, `${esc(R.host(m.name))}<small>${m.local ? 'this machine' : m.online ? 'via the bus' : 'quiet'}</small>`, 'lbl-hall', new THREE.Vector3(c.x, H + 2.2, c.z - d / 2), { pick: { type: 'machine', id: h.id } });
    index.set(`machine:${h.id}`, { pos: new THREE.Vector3(c.x, 0, c.z), size: Math.max(w, d) });
    if (!h.local) {
      const st = fit(cloneStatic(assets.station), { size: 3.2 });
      st.position.add(new THREE.Vector3(c.x, 0.2, c.z - 2.5));
      g.add(st);
      makeBeacon(`machine:${h.id}`, new THREE.Vector3(c.x - w / 2 + 1.2, 0.2, c.z - d / 2 + 1.2));
    }
    statics.add(g);
  }

  function buildCell(cell) {
    const g = new THREE.Group();
    const { center: c, repo } = cell;
    const col = repoColor(repo.id);
    const hexMode = layout.mode === 'hex';
    // A hexagon with a vertex north and south, matching the comb; the rectangle elsewhere.
    const shape = () => hexMode ? new THREE.CircleGeometry(HEX_R - 0.6, 6).rotateZ(Math.PI / 2) : new THREE.PlaneGeometry(CELL_W - 1.4, CELL_D - 1.4);
    const zone = new THREE.Mesh(shape(), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.1, depthWrite: false }));
    zone.rotation.x = -Math.PI / 2;
    zone.position.set(c.x, 0.215, c.z);
    zone.userData.pick = { type: 'repo', id: repo.id };
    pickables.add(zone);
    g.add(zone);
    const border = new THREE.LineSegments(new THREE.EdgesGeometry(shape()), new THREE.LineBasicMaterial({ color: col }));
    border.rotation.x = -Math.PI / 2;
    border.position.set(c.x, 0.23, c.z);
    g.add(border);
    // The check-in desk everyone gathers at (a packing station before the airport): its front and
    // its queue tape in the repo's colour, its sign naming the repo, a bag on the scale.
    {
      const seed = [...repo.id].reduce((a, ch) => a + ch.charCodeAt(0), 0);
      const desk = makeCheckIn({ colour: col, name: R.repo(repo.name || repo.id), bagColour: CASE_COLOURS[seed % CASE_COLOURS.length] });
      desk.position.set(c.x - 1, 0.2, hexMode ? c.z - 3.6 : c.z - Math.min(3.6, CELL_D / 2 - 1.9));
      desk.traverse((o) => { o.userData.skin = 'station'; });
      g.add(desk);
    }
    // Worktree rack: orange uprights, blue beams, 3 levels of bays along the east side, as many bays
    // as the cell is deep.
    const bayD = hexMode ? 1.1 : 1.25, levels = 3, levelH = 1.0;
    const bays = hexMode ? 6 : Math.max(3, Math.min(8, Math.floor((CELL_D - 2.6) / bayD)));
    const rx = hexMode ? c.x + 3.7 : c.x + CELL_W / 2 - 2.4;
    const rz0 = hexMode ? c.z - (bays * bayD) / 2 : c.z - CELL_D / 2 + 1.6;
    const upM = new THREE.MeshStandardMaterial({ color: 0xe46d2c, roughness: 0.5, metalness: 0.4 });
    const beamM = new THREE.MeshStandardMaterial({ color: 0x2b5aa8, roughness: 0.5, metalness: 0.4 });
    for (let i = 0; i <= bays; i++) for (const dx of [-0.55, 0.55]) {
      const u = new THREE.Mesh(new THREE.BoxGeometry(0.08, levels * levelH + 0.3, 0.08), upM);
      u.position.set(rx + dx, (levels * levelH + 0.3) / 2 + 0.2, rz0 + i * bayD); u.castShadow = true; u.userData.skin = 'rack-up'; g.add(u);
    }
    for (let j = 0; j < levels; j++) for (const dx of [-0.55, 0.55]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, bays * bayD), beamM);
      b.position.set(rx + dx, 0.2 + 0.15 + j * levelH, rz0 + (bays * bayD) / 2); b.userData.skin = 'rack-beam'; g.add(b);
    }
    // Worktrees: a suitcase lying in each bay, coloured by its state (instance colour over the case's shading).
    const crates = new THREE.InstancedMesh(lyingCase, suitcaseMaterial({ emissive: 0xffffff, emissiveIntensity: 0.0 }), bays * levels);
    crates.castShadow = true;
    crates.count = 0;
    crates.userData.dynamic = false;
    crates.userData.slots = [];
    crates.userData.pick = (hit) => { const w = crates.userData.slots[hit.instanceId]; return w ? { type: 'worktree', id: w.path, repo: repo.id } : null; };
    pickables.add(crates);
    g.add(crates);
    const slotPos = (k) => new THREE.Vector3(rx, 0.2 + 0.2 + Math.floor(k / bays) * levelH + 0.31, rz0 + bayD / 2 + (k % bays) * bayD);
    // Andon stack light.
    const andon = makeBeacon(`repo:${repo.id}`, hexMode ? new THREE.Vector3(c.x - 3.6, 0.2, c.z - 3) : new THREE.Vector3(c.x - CELL_W / 2 + 1.3, 0.2, c.z - CELL_D / 2 + 1.3), { height: 2.6, scale: 0.9 });
    const lbl = addLabel(g, '', 'lbl-cell', hexMode ? new THREE.Vector3(c.x, 2.9, c.z - 3.4) : new THREE.Vector3(c.x - 1, 3.4, c.z - CELL_D / 2 + 0.4), { pick: { type: 'repo', id: repo.id } });
    lbl.element.style.setProperty('--c', `#${col.toString(16).padStart(6, '0')}`);
    cellParts.set(repo.id, { crates, slotPos, andon, label: lbl, cell });
    index.set(`repo:${repo.id}`, { pos: new THREE.Vector3(c.x, 0, c.z), size: CELL_W });
    statics.add(g);
  }

  function buildPort(L, snap) {
    // The PR terminal. Landside (north, toward the halls) the conveyors come down onto one
    // baggage carousel per repo, where its open PRs ride round as suitcases. The terminal itself is
    // a glass hall under a wave roof; airside (south) jet bridges reach toward the apron, where each
    // repo's dolly holds what merged today, loaded for the flight.
    const g = new THREE.Group();
    const W = L.portW + 26;
    const cx = 9;
    carousels.clear();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(W, 0.2, 29), new THREE.MeshStandardMaterial({ color: 0xd9dade, roughness: 0.35, metalness: 0.05 }));
    floor.position.set(cx, 0.1, PORT_Z + 9.5);
    floor.receiveShadow = true;
    g.add(floor);
    // The hall: glass walls, lit warm from inside, slim columns, a wave roof that overhangs both sides.
    // The hall stands airside of the carousels and the lost luggage office (which starts at PORT_Z + 8),
    // so its landside wall clears them both.
    const Z0 = PORT_Z - 2.5, Z1 = PORT_Z + 6.5, HH = 6.2;
    const mull = (() => {
      const c = document.createElement('canvas'); c.width = 128; c.height = 64;
      const x = c.getContext('2d');
      x.fillStyle = 'rgba(120,180,220,0.35)'; x.fillRect(0, 0, 128, 64);
      x.fillStyle = 'rgba(40,50,62,0.9)'; for (let i = 0; i < 128; i += 32) x.fillRect(i, 0, 3, 64); x.fillRect(0, 30, 128, 3);
      const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    mull.repeat.set(W / 4, 2);
    const glassM = new THREE.MeshStandardMaterial({ map: mull, transparent: true, roughness: 0.08, metalness: 0.5, emissive: 0xffd9a0, emissiveIntensity: 0.08, side: THREE.DoubleSide, depthWrite: false });
    for (const z of [Z0, Z1]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(W - 1, HH), glassM); w.position.set(cx, HH / 2 + 0.2, z); g.add(w); }
    const endM = new THREE.MeshStandardMaterial({ color: 0xc9ced5, metalness: 0.5, roughness: 0.35 });
    for (const sx of [cx - W / 2 + 0.5, cx + W / 2 - 0.5]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.5, HH, Z1 - Z0), endM); e.position.set(sx, HH / 2 + 0.2, (Z0 + Z1) / 2); e.castShadow = true; g.add(e); }
    const inner = new THREE.Mesh(new THREE.PlaneGeometry(W - 1.5, Z1 - Z0 - 0.4), new THREE.MeshStandardMaterial({ color: 0xf1efe9, emissive: 0xffe2b0, emissiveIntensity: 0.25, roughness: 0.3 }));
    inner.rotation.x = -Math.PI / 2; inner.position.set(cx, 0.22, (Z0 + Z1) / 2); g.add(inner);
    const roofG = new THREE.PlaneGeometry(W + 4, 12, Math.ceil(W / 1.5), 10).rotateX(-Math.PI / 2);
    { const p = roofG.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, HH + 0.9 + 0.75 * Math.sin((x / (W + 4)) * Math.PI * 6) * Math.cos((z / 12) * Math.PI * 0.5) - 0.02 * z * z); } roofG.computeVertexNormals(); }
    const roof = new THREE.Mesh(roofG, new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide }));
    roof.position.set(cx, 0.2, (Z0 + Z1) / 2); roof.castShadow = true; roof.receiveShadow = true; g.add(roof);
    const colM = new THREE.MeshStandardMaterial({ color: 0xe9ebee, metalness: 0.6, roughness: 0.3 });
    for (let x = cx - W / 2 + 3; x <= cx + W / 2 - 3; x += 9) for (const z of [Z0 - 0.8, Z1 + 0.8]) {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, HH + 0.4, 10), colM); c.position.set(x, (HH + 0.4) / 2 + 0.2, z); c.castShadow = true; g.add(c);
    }
    // The name on the landside facade, in big letters.
    {
      const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
      const x = c.getContext('2d');
      x.fillStyle = '#ffffff'; x.font = '800 92px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillText('TRACEGATE  INTERNATIONAL', 512, 68);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(26, 3.25), new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false }));
      sign.position.set(cx, HH - 0.6, Z1 + 0.05); g.add(sign);
    }
    addLabel(g, `Tracegate International<small>${(snap.repos || []).filter((r) => r.slug).length} carousels · ${snap.prs.length} bags (open PRs) · ${snap.merged.length} flown today</small>`, 'lbl-zone', new THREE.Vector3(cx, 11.2, PORT_Z + 4), { pick: { type: 'prs', id: '*' } });
    let k = 0;
    for (const dock of L.docks.values()) {
      const x = dock.x;
      const col = repoColor(dock.repo.id);
      // The carousel, its repo's colour on the kerb stripe.
      const car = makeCarousel(x, DOCK_Z - 0.5, (DOCK_W - 1.4) / 2 - 0.55, 3.1);
      g.add(car.g);
      carousels.set(dock.id, car);
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(DOCK_W - 1.2, 0.3), new THREE.MeshBasicMaterial({ color: col }));
      stripe.rotation.x = -Math.PI / 2; stripe.position.set(x, 0.22, DOCK_Z + 3.9); g.add(stripe);
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(DOCK_W - 1.2, 8.4), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.05, depthWrite: false }));
      apron.rotation.x = -Math.PI / 2; apron.position.set(x, 0.23, DOCK_Z - 0.5); apron.userData.pick = { type: 'repo-prs', id: dock.id }; pickables.add(apron); g.add(apron);
      for (const m of [car.g.children[0], car.g.children[3]]) { m.userData.pick = { type: 'repo-prs', id: dock.id }; pickables.add(m); }
      dock.label = addLabel(g, '', 'lbl-cell', new THREE.Vector3(x, 3.1, DOCK_Z + 3.4), { pick: { type: 'repo-prs', id: dock.id } });
      dock.label.element.style.setProperty('--c', `#${col.toString(16).padStart(6, '0')}`);
      index.set(`repo-prs:${dock.id}`, { pos: new THREE.Vector3(x, 0, DOCK_Z + 1), size: 12 });
      if (!L.cells.has(dock.repo.id)) index.set(`repo:${dock.repo.id}`, { pos: new THREE.Vector3(x, 0, DOCK_Z + 1), size: 12 });
      // Airside: a jet bridge from every other gate, and this repo's baggage dolly.
      if (k++ % 2 === 0) {
        const jb = new THREE.Group(); jb.position.set(x, 0, PORT_Z - 3); jb.rotation.y = JB_YAW; g.add(jb);
        const tube = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.5, 6.5), new THREE.MeshStandardMaterial({ color: 0xc9ced5, metalness: 0.55, roughness: 0.35 }));
        tube.position.set(0, 3, -3.4); tube.castShadow = true; jb.add(tube);
        const cab = new THREE.Mesh(new THREE.BoxGeometry(2, 1.9, 1.6), new THREE.MeshStandardMaterial({ color: 0x8e96a1, metalness: 0.5, roughness: 0.4 })); cab.position.set(0, 3, -7.1); jb.add(cab);
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 2.3, 0.3), colM); leg.position.set(0, 1.15, -6.2); jb.add(leg);
        for (const dx of [-0.4, 0.4]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.25, 12).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x15171a })); w.position.set(dx, 0.25, -6.2); jb.add(w); }
      }
      const dolly = new THREE.Group(); dolly.position.set(x, 0, DOLLY_Z); g.add(dolly);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(DOCK_W - 1.6, 0.14, 1.9), new THREE.MeshStandardMaterial({ color: 0x5c6575, metalness: 0.5, roughness: 0.45 })); deck.position.y = 0.42; deck.castShadow = true; dolly.add(deck);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.12, 12).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x15171a })); w.position.set(sx * (DOCK_W / 2 - 1.2), 0.17, sz * 0.95); dolly.add(w); }
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.2), colM); bar.position.set(-(DOCK_W / 2 - 0.6), 0.3, 0); bar.rotation.y = Math.PI / 2; dolly.add(bar);
    }
    // Lost luggage office: an open-fronted room off the terminal, its shelves of unclaimed bags behind a
    // counter, under a lit sign. The bags go on the shelves (lostSlots), the overflow on the floor.
    const lc = L.lost.center;
    const cage = new THREE.Group();
    const cw = 9, cd = 8, ch = 3.2, F = 0.2;
    const wallM = new THREE.MeshStandardMaterial({ color: 0xe9e4da, roughness: 0.85 });
    const trimM = new THREE.MeshStandardMaterial({ color: 0x2b3442, roughness: 0.5, metalness: 0.3 });
    const shelfM = new THREE.MeshStandardMaterial({ color: 0x8a96a6, roughness: 0.4, metalness: 0.6 });
    const lfloor = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.06, cd), new THREE.MeshStandardMaterial({ color: 0x6d5f50, roughness: 0.9 }));
    lfloor.position.y = F; lfloor.receiveShadow = true; lfloor.userData.pick = { type: 'lost', id: '*' }; pickables.add(lfloor); cage.add(lfloor);
    for (const [x, z, w, d] of [[0, -cd / 2, cw, 0.25], [-cw / 2, 0, 0.25, cd], [cw / 2, 0, 0.25, cd]]) {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(w, ch, d), wallM); wall.position.set(x, F + ch / 2, z); wall.castShadow = wall.receiveShadow = true; cage.add(wall);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.12, d + 0.1), trimM); cap.position.set(x, F + ch, z); cage.add(cap);
    }
    // Shelving: three tiers along the back wall and down each side.
    const TIERS = [F + 0.05, F + 0.95, F + 1.85];
    const shelf = (x, z, w, d) => {
      for (const y of TIERS) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), shelfM); b.position.set(x, y + 0.03, z); b.castShadow = true; cage.add(b); }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const u = new THREE.Mesh(new THREE.BoxGeometry(0.06, TIERS[2] + 0.75 - F, 0.06), shelfM); u.position.set(x + sx * (w / 2 - 0.03), F + (TIERS[2] + 0.75 - F) / 2, z + sz * (d / 2 - 0.03)); cage.add(u); }
    };
    shelf(0, -cd / 2 + 0.6, cw - 1.2, 0.8);
    shelf(-cw / 2 + 0.6, -0.6, 0.8, 4.4);
    shelf(cw / 2 - 0.6, -0.6, 0.8, 4.4);
    // The counter, with its bell and a claim-ticket stand.
    const counter = new THREE.Mesh(new THREE.BoxGeometry(5.2, 1.05, 0.7), new THREE.MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.45, metalness: 0.2 }));
    counter.position.set(0, F + 0.53, cd / 2 - 1.1); counter.castShadow = true; cage.add(counter);
    const top = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.07, 0.85), new THREE.MeshStandardMaterial({ color: 0xd9d4c7, roughness: 0.3 }));
    top.position.set(0, F + 1.09, cd / 2 - 1.1); cage.add(top);
    const bell = new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd8b25a, metalness: 0.9, roughness: 0.2 }));
    bell.position.set(1.6, F + 1.13, cd / 2 - 1.1); cage.add(bell);
    // The sign: a lit fascia across the open front on two posts.
    const sc = document.createElement('canvas'); sc.width = 1024; sc.height = 160;
    { const x = sc.getContext('2d'); x.fillStyle = '#1d2533'; x.fillRect(0, 0, 1024, 160); x.fillStyle = '#f5b324'; x.fillRect(0, 0, 1024, 10); x.fillRect(0, 150, 1024, 10);
      x.fillStyle = '#f5b324'; x.beginPath(); x.arc(92, 80, 50, 0, Math.PI * 2); x.fill(); x.fillStyle = '#1d2533'; x.font = 'bold 76px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('?', 92, 84);
      x.fillStyle = '#ffffff'; x.font = 'bold 82px system-ui, sans-serif'; x.textAlign = 'left'; x.fillText('LOST LUGGAGE', 170, 86); }
    const signTex = new THREE.CanvasTexture(sc); signTex.colorSpace = THREE.SRGBColorSpace; signTex.anisotropy = 4;
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(cw + 0.3, 1.0, 0.3), [trimM, trimM, trimM, trimM, new THREE.MeshBasicMaterial({ map: signTex }), trimM]);
    fascia.position.set(0, F + ch + 0.05, cd / 2); fascia.userData.pick = { type: 'lost', id: '*' }; pickables.add(fascia); cage.add(fascia);
    for (const sx of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, ch, 0.25), trimM); post.position.set(sx * cw / 2, F + ch / 2, cd / 2); cage.add(post); }
    const glowL = new THREE.PointLight(0xffd9a0, 6, 9, 2); glowL.position.set(0, F + ch - 0.4, 0); cage.add(glowL);
    cage.position.copy(lc);
    g.add(cage);
    // Where the bags go: the shelves first (back wall, then the sides), then the floor between them.
    const slots = [];
    for (const y of TIERS) for (let k = 0; k < 8; k++) slots.push([lc.x - 3.15 + k * 0.9, y + 0.06, lc.z - cd / 2 + 0.6, 0]);
    for (const sx of [-1, 1]) for (const y of TIERS) for (let k = 0; k < 4; k++) slots.push([lc.x + sx * (cw / 2 - 0.6), y + 0.06, lc.z - 2.35 + k * 1.1, Math.PI / 2]);
    L.lost.slots = slots;
    L.lost.label = addLabel(g, '', 'lbl-zone', new THREE.Vector3(lc.x, 5.4, lc.z), { pick: { type: 'lost', id: '*' } });
    makeBeacon('lost', new THREE.Vector3(lc.x + cw / 2 + 0.5, 0.2, lc.z + cd / 2 - 0.4), { height: 3.6, scale: 1.3 });
    index.set('lost:*', { pos: lc.clone(), size: 12 });
    statics.add(g);
  }

  // The bus, the gate and the design office are built at full size round their own origin, then
  // placed and scaled as one (the office's are smaller). W() takes a point of theirs to the floor's.
  function zoneGroup(c) { const g = new THREE.Group(); g.position.set(c.x, 0, c.z); g.scale.setScalar(ZONE); return g; }
  const W = (c, x, y, z) => new THREE.Vector3(c.x + x * ZONE, y * ZONE, c.z + z * ZONE);

  function buildHub(L) {
    // The release bus is the airport's control tower: every machine's tube comes in at its cab, and
    // the cab glows the bus's colour (teal when it is up).
    const c = L.hub;
    const g = zoneGroup(c);
    const tw = makeTower(TUBE_Y + 6);
    g.add(tw.g);
    for (const m of [tw.shaft, tw.base, tw.glass]) { m.userData.pick = { type: 'bus', id: 'hub' }; pickables.add(m); }
    // A glazed link from the terminal's east end to the tower's podium: the tower is part of the terminal.
    if (L.portW != null) {
      const termEast = 9 + (L.portW + 26) / 2, len = c.x - 3.4 - termEast;
      if (len > 0.5) {
        const link = new THREE.Mesh(new THREE.BoxGeometry(len + 0.6, 3.0, 4.4), new THREE.MeshStandardMaterial({ color: 0x9fc4dc, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.6 }));
        link.position.set(-(c.x - termEast) + len / 2 + 0.3, 1.7, 0); link.castShadow = true; g.add(link);
        const roofL = new THREE.Mesh(new THREE.BoxGeometry(len + 1, 0.25, 5), new THREE.MeshStandardMaterial({ color: 0xdfe3e8, roughness: 0.4 }));
        roofL.position.set(link.position.x, 3.3, 0); roofL.castShadow = true; g.add(roofL);
      }
    }
    L.hubParts = { radar: tw.radar, glass: tw.glass, tip: tw.tip, column: tw.shaft };
    L.hubLabel = addLabel(g, '', 'lbl-zone', new THREE.Vector3(0, TUBE_Y + 12, 0), { pick: { type: 'bus', id: 'hub' } });
    makeBeacon('hub', W(c, 6.2, 1.2, 2.4), { height: 2.2 * ZONE, scale: ZONE });
    index.set('bus:hub', { pos: c.clone().setY(6 * ZONE), size: 26 * ZONE });
    index.set('feed:bus', index.get('bus:hub'));
    statics.add(g);
  }

  function buildTubes(L) {
    for (const h of L.halls.values()) {
      const curve = tubePath(h);
      tubes.set(h.id, curve);
      const t = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, 0.32 * ZONE, 10, false), new THREE.MeshStandardMaterial({ color: 0x2ec4b6, emissive: 0x2ec4b6, emissiveIntensity: 0.5, transparent: true, opacity: 0.45, depthWrite: false }));
      t.userData.pick = { type: 'bus', id: h.id };
      pickables.add(t);
      statics.add(t);
      // A mast from the hall roof frame to where the tube starts.
      if (h.roof.y > 9.5) { const mast = box(0.3, h.roof.y - 9, 0.3, 0x5c6575); mast.position.set(h.roof.x, 9 + (h.roof.y - 9) / 2, h.roof.z); mast.userData.skin = 'frame'; statics.add(mast); }
    }
  }

  const beltTex = (() => {
    // Black rubber with a lighter slat every so often, so the movement shows.
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 8;
    const x = cv.getContext('2d');
    x.fillStyle = '#1b1e23'; x.fillRect(0, 0, 64, 8);
    x.fillStyle = '#3a404a'; for (let i = 0; i < 64; i += 8) x.fillRect(i, 0, 2, 8);
    x.fillStyle = '#5aa9ff'; x.fillRect(30, 0, 3, 8);
    const t = new THREE.CanvasTexture(cv); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  /** A flat strip `w` wide along a curve (u runs along it), lifted `dy` and pushed `dx` sideways. */
  function strip(curve, n, w, dy = 0, dx = 0, h = 0) {
    const pos = [], uv = [], idx = [], up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0), len = curve.getLength();
    for (let i = 0; i <= n; i++) {
      const u = i / n, p = curve.getPointAt(u), T = curve.getTangentAt(u);
      const sd = new THREE.Vector3().crossVectors(T, up); if (sd.lengthSq() > 1e-4) side.copy(sd.normalize());
      const c = p.clone().addScaledVector(side, dx).add(new THREE.Vector3(0, dy, 0));
      if (h) pos.push(c.x, c.y, c.z, c.x, c.y + h, c.z);
      else { const a = c.clone().addScaledVector(side, -w / 2), b = c.clone().addScaledVector(side, w / 2); pos.push(a.x, a.y, a.z, b.x, b.y, b.z); }
      uv.push(u * len / 2, 0, u * len / 2, 1);
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  function buildBelts(L) {
    // Baggage conveyors: a slatted belt between stainless side guards, on steel trestles, from each
    // workcell up over the water and down a chute onto its repo's carousel at the terminal.
    const guardM = new THREE.MeshStandardMaterial({ color: 0xcfd4da, metalness: 0.85, roughness: 0.25, side: THREE.DoubleSide });
    const legM = new THREE.MeshStandardMaterial({ color: 0x4f5866, metalness: 0.6, roughness: 0.4 });
    for (const cell of L.cells.values()) {
      const dock = cell.repo.slug && L.docks.get(cell.repo.slug);
      if (!dock) continue;
      const curve = beltPath(cell, dock);
      belts.set(cell.repo.id, curve);
      const len = curve.getLength(), n = Math.ceil(len * 1.5);
      const tex = beltTex.clone(); tex.needsUpdate = true; tex.repeat.set(1, 1);
      const m = new THREE.Mesh(strip(curve, n, 0.9), new THREE.MeshStandardMaterial({ map: tex, emissive: 0x5aa9ff, emissiveMap: tex, emissiveIntensity: 0.35, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide }));
      m.receiveShadow = true;
      m.userData.pick = { type: 'repo', id: cell.repo.id };
      m.userData.beltTex = tex;
      pickables.add(m);
      statics.add(m);
      // Side guards, and a pan under the belt so it reads as a solid conveyor from below.
      for (const sx of [-0.5, 0.5]) { const gd = new THREE.Mesh(strip(curve, n, 0, -0.08, sx, 0.32), guardM); gd.castShadow = true; statics.add(gd); }
      const pan = new THREE.Mesh(strip(curve, n, 1.0, -0.14), new THREE.MeshStandardMaterial({ color: 0x3a414c, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide })); statics.add(pan);
      for (let sAt = 0.1; sAt < 0.93; sAt += 0.07) {
        const p = curve.getPointAt(sAt), T = curve.getTangentAt(sAt);
        if (BELT_Y < 1 || p.y < 1.6) continue;
        const sd = new THREE.Vector3(-T.z, 0, T.x).normalize();
        for (const s of [-0.55, 0.55]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, p.y - 0.15, 0.14), legM); leg.position.set(p.x + sd.x * s, (p.y - 0.15) / 2, p.z + sd.z * s); leg.castShadow = true; statics.add(leg); }
        const cross = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.14), legM); cross.scale.set(1, 1, 1); cross.position.set(p.x, p.y - 0.2, p.z);
        cross.geometry = new THREE.BoxGeometry(Math.abs(sd.x) * 1.24 + 0.14, 0.12, Math.abs(sd.z) * 1.24 + 0.14); statics.add(cross);
      }
    }
  }

  function buildGate(L) {
    // The airfield (airfield.js): the batch in the gate holds short of the runway; trains queue on
    // the taxiway; a release that goes live takes off. Built in world coordinates.
    const A = L.airfield;
    const g = new THREE.Group();
    L.pad = buildAirfield({ g, A, addLabel, pickables, glow });
    if (new URLSearchParams(location.search).has('launchtest')) setTimeout(() => testLaunch(L.pad), 4000);
    L.gateLabel = addLabel(g, '', 'lbl-zone', new THREE.Vector3(A.hold.x, 11, A.hold.z), { pick: { type: 'queue', id: '*' } });
    makeBeacon('gate', new THREE.Vector3(A.hold.x + 7, 0.2, A.hold.z + 4), { height: 2.6, scale: 1 });
    index.set('queue:*', { pos: new THREE.Vector3(A.hold.x + 14, 0, (A.twyZ + A.rwyZ) / 2), size: 46 });
    // The heavy slot: one heavy build or gate at a time on this machine. The airport's fuel farm,
    // its tank glowing while the slot is held, the waiting jobs parked beside it as bowsers.
    const fz = A.fuel;
    const shell = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, 2.6, 24, 1, true), new THREE.MeshStandardMaterial({ color: 0xe9ebee, metalness: 0.6, roughness: 0.3, side: THREE.DoubleSide }));
    shell.position.set(fz.x, 1.3, fz.z); g.add(shell);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 2.5, 24), glow(0xff7a1a, 0.2));
    core.position.set(fz.x, 1.25, fz.z); g.add(core);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(1.8, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xe9ebee, metalness: 0.6, roughness: 0.3 }));
    cap.scale.y = 0.35; cap.position.set(fz.x, 2.6, fz.z); g.add(cap);
    for (const m of [shell, core]) { m.userData.pick = { type: 'heavy', id: 'slot' }; pickables.add(m); }
    L.furnace = { pos: fz.clone(), core, label: addLabel(g, '', 'lbl-sub', new THREE.Vector3(fz.x, 4.4, fz.z), { pick: { type: 'heavy', id: 'slot' } }) };
    index.set('heavy:slot', { pos: L.furnace.pos.clone(), size: 12 });
    statics.add(g);
  }

  // The white-label family: a pipe from the platform's workcell to each product that carries its
  // VERSION. Teal when the product is on the platform's release; amber when it is behind.
  function buildFamily(L, snap) {
    const fam = snap.family;
    if (!fam) return;
    const up = L.cells.get(fam.upstream);
    if (!up) return;
    const g = new THREE.Group();
    for (const m of fam.members) {
      const cell = L.cells.get(m.slug);
      if (!cell) continue;
      const a = up.center.clone().setY(6.5), b = cell.center.clone().setY(6.5);
      const mid = a.clone().add(b).multiplyScalar(0.5).setY(6.5 + a.distanceTo(b) * 0.25);
      const col = m.behind ? C.amber : C.teal;
      const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 40, 0.14, 8, false), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: m.behind ? 0.9 : 0.4, transparent: true, opacity: 0.75 }));
      tube.userData.pick = { type: 'repo', id: m.slug };
      pickables.add(tube);
      g.add(tube);
    }
    statics.add(g);
  }

  function buildOffice(L) {
    const c = L.office;
    const g = zoneGroup(c);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(26, 0.2, 12), new THREE.MeshStandardMaterial({ ...assets.concrete, color: 0x8a909a }));
    floor.position.set(0, 0.1, 0); floor.receiveShadow = true; g.add(floor);
    const wall = new THREE.Mesh(new THREE.BoxGeometry(24, 8, 0.4), new THREE.MeshStandardMaterial({ color: 0x173a6b, roughness: 0.8 }));
    wall.position.set(0, 4.2, -4); wall.castShadow = true; g.add(wall);
    // Blueprint grid lines on the wall.
    const grid = new THREE.GridHelper(24, 24, 0x6ea8ff, 0x2f5f9e);
    grid.rotation.x = Math.PI / 2; grid.scale.set(1, 1, 8 / 24); grid.position.set(0, 4.2, -3.78);
    grid.material.transparent = true; grid.material.opacity = 0.35; g.add(grid);
    const cols = ['draft', 'proposed', 'active', 'blocked', 'fresh'];
    const titles = { draft: 'Draft', proposed: 'Proposed', active: 'Active', blocked: 'Blocked', fresh: 'Decided this week' };
    L.officeCols = cols.map((k, i) => {
      const x = -12 + 2.4 + i * 4.8;
      addLabel(g, `${titles[k]}`, 'lbl-cell minor', new THREE.Vector3(x, 8.6, -3.7), { pick: { type: 'docs', id: '*' } });
      return { key: k, x };
    });
    const cardGeom = new THREE.PlaneGeometry(1.0, 0.62);
    const cards = new THREE.InstancedMesh(cardGeom, new THREE.MeshStandardMaterial({ roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.12 }), 200);
    cards.count = 0;
    cards.userData.ids = [];
    cards.userData.pick = (hit) => { const id = cards.userData.ids[hit.instanceId]; return id ? { type: 'doc', id } : null; };
    pickables.add(cards);
    g.add(cards);
    const blocked = new THREE.InstancedMesh(cardGeom, new THREE.MeshStandardMaterial({ color: 0xff4d4f, emissive: 0xff4d4f, emissiveIntensity: 1.2 }), 60);
    blocked.count = 0;
    blocked.userData.ids = [];
    blocked.userData.pick = (hit) => { const id = blocked.userData.ids[hit.instanceId]; return id ? { type: 'doc', id } : null; };
    pickables.add(blocked);
    g.add(blocked);
    L.officeCards = { cards, blocked };
    L.officeLabel = addLabel(g, '', 'lbl-zone', new THREE.Vector3(0, 10.4, -4), { pick: { type: 'docs', id: '*' } });
    makeBeacon('office', W(c, 12.2, 0.2, -3.2), { height: 2.8 * ZONE, scale: ZONE });
    index.set('docs:*', { pos: W(c, 0, 3, -2), size: 26 * ZONE });
    index.set('docs:adr', index.get('docs:*'));
    index.set('docs:rfc', index.get('docs:*'));
    statics.add(g);
  }

  let mode = 'grid';
  let spaceSig = '';
  configureSpace('islands');
  // The floor plan for a view: its shape (grid or honeycomb) and its spacing. Rebuilds if either changed.
  function setMode(m, view = 'islands', overrides = {}) {
    const sig = JSON.stringify([view, overrides]);
    if (m === mode && sig === spaceSig) return false;
    mode = m;
    spaceSig = sig;
    configureSpace(view, overrides);
    if (snapshot) { layoutSig = signature(snapshot); rebuild(snapshot); syncRobots(snapshot); syncTotes(snapshot); syncCells(snapshot); syncBeacons(snapshot); }
    return !!snapshot;
  }
  function rebuild(snap) {
    clearStatics();
    layout = computeLayout(snap, mode);
    for (const h of layout.halls.values()) buildHall(h);
    for (const c of layout.cells.values()) buildCell(c);
    buildPort(layout, snap);
    buildHub(layout);
    buildTubes(layout);
    buildBelts(layout);
    buildGate(layout);
    buildOffice(layout);
    buildFamily(layout, snap);
    // Port totes are dynamic but tied to layout: rebuild their instanced meshes.
    buildTotes(snap);
    // A new floor plan: everyone is at their new place at once, rather than walking across the campus.
    for (const r of robots.values()) r.placed = false;
    for (const r of robots.values()) placeRobotHome(r);
    for (const f of rebuildHooks) f(layout, snap);
  }

  // ---------------------------------------------------------------------------------- totes (PRs)
  let totes = null;
  let lostTotes = null;
  let merged = null;
  function buildTotes() {
    for (const m of [totes, lostTotes, merged]) if (m) { m.parent?.remove(m); pickables.delete(m); }
    totes = new THREE.InstancedMesh(toteT.geometry, toteT.material.clone(), 1200);
    lostTotes = new THREE.InstancedMesh(toteT.geometry, toteT.material.clone(), 300);
    for (const t of [totes, lostTotes]) {
      t.castShadow = true; t.count = 0; t.userData.ids = []; t.userData.dynamic = true;
      t.userData.pick = (hit) => { const id = t.userData.ids[hit.instanceId]; return id ? { type: 'pr', id } : null; };
      pickables.add(t); dynamic.add(t);
    }
    lostTotes.material.emissive = new THREE.Color(0xff2020); lostTotes.material.emissiveIntensity = 0.25;
    merged = new THREE.InstancedMesh(toteT.geometry, toteT.material.clone(), 600);
    merged.count = 0; merged.castShadow = true; merged.userData.ids = []; merged.userData.dynamic = true;
    merged.userData.pick = (hit) => { const id = merged.userData.ids[hit.instanceId]; return id ? { type: 'merged', id } : null; };
    pickables.add(merged); dynamic.add(merged);
  }

  const M4 = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const V = new THREE.Vector3();
  const TOTE = 0.6;
  function placeInst(mesh, i, pos, scale = TOTE, yaw = 0, template = toteT) {
    Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    M4.compose(pos, Q, new THREE.Vector3(scale, scale, scale));
    if (template) M4.multiply(template.base);
    mesh.setMatrixAt(i, M4);
  }

  const CAROUSEL_W = 0.16; // radians a second round the carousel
  /** Where a bag on a carousel is at time t: round its oval (into V), facing along it. */
  function rideAt(r, t) {
    if (r.fixed) { V.set(r.x, r.y, r.z); r.yaw = 0; return; }
    const a = r.ang + (STILL ? 0 : t * CAROUSEL_W);
    V.set(r.cx + Math.cos(a) * r.a, 0.6, r.cz + Math.sin(a) * r.b);
    r.yaw = -Math.atan2(Math.cos(a) * r.b, -Math.sin(a) * r.a);
  }
  function syncTotes(snap) {
    if (!totes || !layout) return;
    let n = 0, ln = 0;
    totes.userData.ids = []; lostTotes.userData.ids = []; totes.userData.ride = [];
    const byRepo = new Map();
    for (const p of snap.prs) { if (!byRepo.has(p.repo)) byRepo.set(p.repo, []); byRepo.get(p.repo).push(p); }
    const col = new THREE.Color();
    const lostAll = [];
    for (const [slug, list] of byRepo) {
      const dock = layout.docks.get(slug);
      if (!dock) continue;
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      const car = carousels.get(slug);
      const live = list.filter((p) => p.health !== 'lost');
      // As many bags ride the ring as fit; the rest wait on the carousel's island.
      const per = Math.max(1, Math.floor((Math.PI * 2 * Math.sqrt(((car?.a || 2) ** 2 + (car?.b || 3) ** 2) / 2)) / 0.78));
      let k = 0;
      for (const p of list) {
        if (p.health === 'lost') { lostAll.push(p); continue; }
        let ride = null;
        if (car && k < per) ride = { cx: dock.x, cz: DOCK_Z - 0.5, a: car.a, b: car.b, ang: (k / Math.min(per, live.length)) * Math.PI * 2 };
        else if (car) { const j = k - per; ride = { fixed: true, lying: true, x: dock.x - 0.48 + (j % 2) * 0.96, z: DOCK_Z - 0.5 - 1.2 + Math.floor(j / 2) % 5 * 0.6, y: 0.62 + Math.floor(j / 10) * 0.31 }; }
        totes.userData.ride[n] = ride;
        if (ride) { rideAt(ride, performance.now() / 1000); placeInst(totes, n, V, 1, ride.lying ? Math.PI / 2 : ride.yaw, ride.lying ? toteLying : toteT); }
        else { V.set(dock.x, 0.2, DOCK_Z); placeInst(totes, n, V, 1); }
        col.setHex(p.draft ? HEALTH_COLOR.draft : HEALTH_COLOR[p.health] || HEALTH_COLOR.ok);
        if (p.ci === 'pending' && p.health === 'ok') col.setHex(HEALTH_COLOR.pending);
        totes.setColorAt(n, col);
        totes.userData.ids[n] = p.id;
        n++; k++;
      }
      dock.prCount = list.length;
      dock.lostCount = list.filter((p) => p.health === 'lost').length;
    }
    // Lost bags sit on the office's shelves, the longest-unclaimed first; the rest wait on the floor,
    // a little askew: they were dropped there.
    const lc = layout.lost.center, slots = layout.lost.slots || [];
    lostAll.sort((a, b) => b.idleH - a.idleH).forEach((p, i) => {
      let yaw;
      if (i < slots.length) { const [x, y, z, a] = slots[i]; V.set(x, y, z); yaw = a; }
      else {
        const k = i - slots.length, per = 6, layer = Math.floor(k / (per * 4)), rem = k % (per * 4);
        V.set(lc.x - 2.5 + (rem % per) * 1.0, 0.23 + layer * 0.31, lc.z - 2.2 + Math.floor(rem / per) * 0.9);
        yaw = Math.PI / 2 + ((i * 37) % 30 - 15) * 0.03;
      }
      placeInst(lostTotes, ln, V, 1, yaw, i < slots.length ? toteT : toteLying);
      lostTotes.setColorAt(ln, col.setHex(0xff5a5a));
      lostTotes.userData.ids[ln] = p.id;
      ln++;
    });
    totes.count = n; lostTotes.count = ln;
    totes.instanceMatrix.needsUpdate = true; lostTotes.instanceMatrix.needsUpdate = true;
    if (totes.instanceColor) totes.instanceColor.needsUpdate = true;
    if (lostTotes.instanceColor) lostTotes.instanceColor.needsUpdate = true;
    totes.computeBoundingSphere(); lostTotes.computeBoundingSphere();
    for (const p of snap.prs) {
      const dock = layout.docks.get(p.repo);
      if (dock) index.set(`pr:${p.id}`, { pos: p.health === 'lost' ? lc.clone() : dock.apron.clone(), size: 8, dynamic: true });
    }
    // Flown today: the merged PRs' bags on each repo's dolly, airside of the terminal.
    let mn = 0;
    merged.userData.ids = [];
    const mByRepo = new Map();
    for (const m of snap.merged) { if (!mByRepo.has(m.repo)) mByRepo.set(m.repo, []); mByRepo.get(m.repo).push(m); }
    for (const [slug, list] of mByRepo) {
      const dock = layout.docks.get(slug);
      if (!dock) continue;
      // Lying on their backs, lengthwise along the dolly, two rows deep, stacked in layers.
      const per = Math.max(2, Math.floor((DOCK_W - 1.8) / 0.96));
      list.slice(0, per * 2 * 5).forEach((m, i) => {
        const layer = Math.floor(i / (per * 2)), rem = i % (per * 2);
        V.set(dock.x - ((per - 1) * 0.96) / 2 + (rem % per) * 0.96, 0.49 + layer * 0.31, DOLLY_Z - 0.3 + Math.floor(rem / per) * 0.6);
        placeInst(merged, mn, V, 1, Math.PI / 2, toteLying);
        merged.setColorAt(mn, new THREE.Color(repoColor(dock.repo.id)));
        merged.userData.ids[mn] = m.id;
        mn++;
      });
    }
    merged.count = mn; merged.instanceMatrix.needsUpdate = true; if (merged.instanceColor) merged.instanceColor.needsUpdate = true; merged.computeBoundingSphere();
    for (const dock of layout.docks.values()) {
      if (!dock.label) continue;
      const lost = dock.lostCount || 0;
      dock.label.element.innerHTML = `${esc(R.repo(dock.repo.name))}<small>${dock.prCount || 0} bag${dock.prCount === 1 ? '' : 's'} (open PRs)${lost ? ` · <span style="color:#ff8a8a">${lost} lost</span>` : ''}</small>`;
    }
    if (layout.lost.label) layout.lost.label.element.innerHTML = `Lost luggage<small>${ln} PR${ln === 1 ? '' : 's'} nobody has claimed</small>`;
  }

  // ---------------------------------------------------------------------------------- robots
  function homeFor(agent, slot, count) {
    if (!layout) return { pos: new THREE.Vector3(), face: new THREE.Vector3(0, 0, -1) };
    if (!agent.remote) {
      const cell = layout.cells.get(agent.repo);
      if (cell && layout.space.seated && cell.table) {
        // The office: everyone has a seat at their repo's table, facing it.
        const s = seatAt(cell.table, slot);
        return { pos: new THREE.Vector3(s.x, 0.2, s.z), face: new THREE.Vector3(cell.table.x, 0.2, cell.table.z) };
      }
      if (cell) {
        const perRow = 4;
        const row = Math.floor(slot / perRow);
        const inRow = Math.min(perRow, count - row * perRow);
        const x = cell.center.x - 1 + (slot % perRow - (inRow - 1) / 2) * 1.8;
        const z = cell.center.z - 1.6 + row * 1.9;
        return { pos: new THREE.Vector3(x, 0.2, z), face: new THREE.Vector3(cell.center.x - 1, 0.2, cell.center.z - 3.6) };
      }
      // A session in a repo with no workcell (outside the dev root): stand by the hall door.
      const hall = layout.halls.get(agent.machine);
      const c = hall ? hall.center : new THREE.Vector3();
      return { pos: new THREE.Vector3(c.x - hall.w / 2 + 2 + slot * 1.6, 0.2, c.z + hall.d / 2 - 2), face: new THREE.Vector3(c.x, 0.2, c.z) };
    }
    const hall = layout.halls.get(agent.machine);
    const b = hall?.bench || new THREE.Vector3();
    const a = (slot / Math.max(1, count)) * Math.PI - Math.PI;
    return { pos: new THREE.Vector3(b.x + Math.cos(a) * 3.2, 0.2, b.z - 2.5 - Math.sin(a) * 2.6), face: new THREE.Vector3(b.x, 0.2, b.z - 2.5) };
  }

  function makeAgentLabel(r) {
    const a = r.agent;
    const tool = a.lastTool && Date.now() - a.lastTool.at < 15 * 60e3 ? `${a.lastTool.name} · ${R.text(a.lastTool.summary)}` : (a.remote ? `seen via ${a.seenVia?.join(' + ') || 'bus'}` : '');
    r.labelEl.innerHTML = `<span class="st" style="background:#${(STATE_COLOR[a.state] || 0x888888).toString(16).padStart(6, '0')}"></span>${esc(R.agent(a.name))}${a.subagents?.filter((s) => !s.finished).length ? ` <span style="color:#8b93a3">+${a.subagents.filter((s) => !s.finished).length}</span>` : ''}${tool ? `<span class="tool">${esc(tool)}</span>` : ''}`;
  }

  function placeRobotHome(r) {
    const peers = [...robots.values()].filter((x) => (x.agent.remote ? x.agent.machine === r.agent.machine && x.agent.remote : !x.agent.remote && x.agent.repo === r.agent.repo && x.agent.machine === r.agent.machine)).sort((a, b) => a.agent.name.localeCompare(b.agent.name));
    peers.forEach((p, i) => {
      const h = homeFor(p.agent, i, peers.length);
      p.home = h.pos; p.face = h.face;
      if (!p.placed) { p.robot.root.position.copy(h.pos); p.placed = true; }
    });
  }

  function syncRobots(snap) {
    const seen = new Set();
    for (const a of snap.agents) {
      seen.add(a.id);
      let r = robots.get(a.id);
      if (!r) {
        const robot = makeRobot(assets, { height: 1.8, tint: VENDOR[a.vendor] || C.amber });
        robot.root.userData.pick = { type: 'agent', id: a.id };
        robot.root.userData.dynamic = true;
        pickables.add(robot.root);
        dynamic.add(robot.root);
        const l = tagLabel(label('', 'lbl-agent'), { type: 'agent', id: a.id });
        l.position.set(0, 2.35, 0);
        robot.root.add(l);
        r = { robot, agent: a, labelEl: l.element, placed: false, home: new THREE.Vector3(), face: new THREE.Vector3(), walkTo: null };
        robots.set(a.id, r);
        r.agent = a;
        placeRobotHome(r);
      }
      const moved = r.agent.repo !== a.repo || r.agent.machine !== a.machine;
      r.agent = a;
      if (moved) placeRobotHome(r);
      makeAgentLabel(r);
      index.set(`agent:${a.id}`, { obj: r.robot.root, size: 6, dynamic: true });
      syncSubagents(r);
    }
    for (const [id, r] of robots) {
      if (seen.has(id)) continue;
      dynamic.remove(r.robot.root);
      pickables.delete(r.robot.root);
      for (const [k, s] of subs) if (s.parent === r) { dynamic.remove(s.robot.root); pickables.delete(s.robot.root); subs.delete(k); }
      robots.delete(id);
      index.delete(`agent:${id}`);
    }
    // Re-seat everyone once the set is known (first snapshot).
    for (const r of robots.values()) placeRobotHome(r);
  }

  function syncSubagents(r) {
    const live = (r.agent.subagents || []).filter((s) => !s.finished).slice(0, 10);
    const keep = new Set();
    live.forEach((s, i) => {
      const key = `${r.agent.id}/${s.id}`;
      keep.add(key);
      let rec = subs.get(key);
      if (!rec) {
        const robot = makeRobot(assets, { height: 1.1, tint: VENDOR[r.agent.vendor] || C.amber });
        robot.root.userData.pick = { type: 'sub', id: key };
        robot.root.userData.dynamic = true;
        pickables.add(robot.root);
        dynamic.add(robot.root);
        const l = tagLabel(label('', 'lbl-sub', { minor: true }), { type: 'sub', id: key });
        l.position.set(0, 1.45, 0);
        robot.root.add(l);
        robot.root.position.copy(r.robot.root.position);
        robot.root.scale.setScalar(0.01);
        rec = { robot, parent: r, data: s, labelEl: l.element, phase: 'walk-out', t: Math.random() * 2, born: performance.now() };
        subs.set(key, rec);
      }
      rec.data = s;
      rec.slot = i;
      rec.labelEl.textContent = R.text(s.lastTool ? `${s.lastTool.name} · ${s.lastTool.summary}` : s.description).slice(0, 48);
      index.set(`sub:${key}`, { obj: rec.robot.root, size: 4, dynamic: true });
    });
    for (const [k, rec] of subs) {
      if (rec.parent !== r || keep.has(k)) continue;
      rec.leaving = true; // shrink away in tick
    }
  }

  /** Where a subagent goes to work: its worktree's crate if we can see it, else a spot near its parent. */
  function subTarget(rec) {
    const r = rec.parent;
    const parts = cellParts.get(r.agent.repo);
    if (parts && rec.data.worktreePath) {
      const k = parts.crates.userData.slots.findIndex((w) => w.path === rec.data.worktreePath);
      if (k >= 0) { const p = parts.slotPos(k); return new THREE.Vector3(p.x - 1.1, 0.2, p.z); }
    }
    const a = (rec.slot / 10) * Math.PI * 2;
    return r.home.clone().add(new THREE.Vector3(Math.cos(a) * 2.6, 0, 2.2 + Math.sin(a) * 1.4));
  }

  // ---------------------------------------------------------------------------------- cells
  function syncCells(snap) {
    const col = new THREE.Color();
    for (const [rid, parts] of cellParts) {
      const repo = snap.repos.find((r) => r.id === rid);
      if (!repo) continue;
      // No more than the rack holds: drawing more instances than the buffer has draws none at all.
      const wts = repo.worktrees.filter((w) => !w.prunable).slice(0, Math.min(24, parts.crates.instanceMatrix.count));
      parts.crates.userData.slots = wts;
      wts.forEach((w, k) => {
        const p = parts.slotPos(k);
        const fresh = w.touchedAt && Date.now() - w.touchedAt < 3600e3;
        const today = w.touchedAt && Date.now() - w.touchedAt < 24 * 3600e3;
        M4.compose(p, Q.identity(), new THREE.Vector3(1, w.dirty ? 1 : 0.6, 1));
        parts.crates.setMatrixAt(k, M4);
        col.setHex(w.main ? 0xe7eaf0 : w.dirty ? C.amber : fresh ? (w.agent ? C.teal : C.blue) : today ? 0x3f6fae : 0x3a404c);
        parts.crates.setColorAt(k, col);
      });
      parts.crates.count = wts.length;
      parts.crates.instanceMatrix.needsUpdate = true;
      if (parts.crates.instanceColor) parts.crates.instanceColor.needsUpdate = true;
      parts.crates.computeBoundingSphere();
      for (const w of repo.worktrees) index.set(`worktree:${w.path}`, { pos: parts.slotPos(Math.max(0, wts.indexOf(w))), size: 6, dynamic: true });
      const agents = snap.agents.filter((a) => a.repo === rid && !a.remote);
      const busy = agents.filter((a) => a.state === 'working' || a.state === 'thinking').length;
      const ver = repo.family ? ` <span style="color:${repo.family.behind ? '#f5b324' : '#8ff0e6'}">v${esc(repo.family.version)}${repo.family.behind ? ` → ${esc(repo.family.upstreamVersion)}` : ''}</span>` : repo.id === snap.family?.upstream ? ` <span style="color:#8ff0e6">v${esc(snap.family.version)} upstream</span>` : '';
      parts.label.element.innerHTML = `${esc(R.repo(repo.name))}${ver}${layout.mode === 'hex'
        ? `<small>${agents.length ? `${agents.length} bee${agents.length === 1 ? '' : 's'}${busy ? ` · ${busy} busy` : ''}` : 'quiet'} · ${repo.commits24h} commits</small>`
        : `<small>${agents.length} agent${agents.length === 1 ? '' : 's'}${busy ? ` · ${busy} busy` : ''} · ${repo.worktreeCount} worktrees · ${repo.commits24h} commits/24h</small>`}`;
    }
  }

  // ---------------------------------------------------------------------------------- office + gate + hub
  function syncOffice(snap) {
    if (!layout?.officeCards) return;
    const { cards, blocked } = layout.officeCards;
    const col = new THREE.Color();
    const buckets = { draft: [], proposed: [], active: [], blocked: [], fresh: [] };
    for (const d of snap.docs) {
      if (d.status === 'blocked') buckets.blocked.push(d);
      else if (d.status === 'draft') buckets.draft.push(d);
      else if (d.status === 'proposed') buckets.proposed.push(d);
      else if (d.status === 'active') buckets.active.push(d);
      else if (d.lastTouched && Date.now() - d.lastTouched < 7 * 86400e3) buckets.fresh.push(d);
    }
    let n = 0, bn = 0;
    cards.userData.ids = []; blocked.userData.ids = [];
    const c = layout.office;
    for (const colDef of layout.officeCols) {
      const list = buckets[colDef.key].sort((a, b) => (b.stuck - a.stuck) || (b.idleDays - a.idleDays)).slice(0, 40);
      list.forEach((d, i) => {
        const x = colDef.x - 1.65 + (i % 4) * 1.1;
        const y = 7.4 - Math.floor(i / 4) * 0.72;
        V.set(x, y, -3.75); // in the design office's own frame (it is scaled with the zone)
        M4.compose(V, Q.identity(), new THREE.Vector3(1, 1, 1));
        if (d.status === 'blocked') { blocked.setMatrixAt(bn, M4); blocked.userData.ids[bn++] = d.id; }
        else {
          cards.setMatrixAt(n, M4);
          col.setHex(DOC_COLOR[d.status] || 0x7b8494);
          if (d.stuck) col.lerp(new THREE.Color(0x3a1f22), 0.55);
          cards.setColorAt(n, col);
          cards.userData.ids[n++] = d.id;
        }
        index.set(`doc:${d.id}`, { pos: W(c, x, y, -2), size: 8 * ZONE, dynamic: true });
      });
    }
    cards.count = n; blocked.count = bn;
    cards.instanceMatrix.needsUpdate = true; blocked.instanceMatrix.needsUpdate = true;
    if (cards.instanceColor) cards.instanceColor.needsUpdate = true;
    cards.computeBoundingSphere(); blocked.computeBoundingSphere();
    const stuck = snap.docs.filter((d) => d.stuck).length;
    const adrs = snap.docs.filter((d) => d.kind === 'adr').length, rfcs = snap.docs.filter((d) => d.kind === 'rfc').length;
    layout.officeLabel.element.innerHTML = `Design office<small>${adrs} ADRs · ${rfcs} RFCs in play · <span style="color:${stuck ? '#ff8a8a' : '#8b93a3'}">${stuck} stuck</span></small>`;
  }

  const carts = [];
  function syncGate(snap) {
    if (!layout?.pad) return;
    for (const c of carts) { dynamic.remove(c); pickables.delete(c); }
    carts.length = 0;
    syncPad(layout.pad, snap, { pickables, R });
    const slots = [...(snap.queue?.slots || []).slice(-14)];
    const active = snap.queue?.active || [];
    const hv = snap.heavy;
    if (layout.furnace) {
      const f = layout.furnace;
      const held = !!hv?.slot;
      const dead = hv?.slot?.alive === false;
      f.core.material.color.setHex(dead ? C.red : held ? 0xff7a1a : 0x3a404c);
      f.core.material.emissive.setHex(dead ? C.red : held ? 0xff7a1a : 0x000000);
      f.state = dead ? 'dead' : held ? 'held' : 'idle';
      const waiting = hv?.waiting || [];
      waiting.slice(0, 10).forEach((w, i) => {
        const starving = Date.now() - w.since > 3600e3;
        const crate = box(0.8 * ZONE, 0.8 * ZONE, 0.8 * ZONE, starving ? C.amber : 0x8b93a3, starving ? { emissive: C.amber, emissiveIntensity: 0.6 } : {});
        crate.position.set(f.pos.x - (2.4 + (i % 5) * 0.9) * ZONE, 0.45 * ZONE, f.pos.z + (Math.floor(i / 5) * 0.9 - 0.45) * ZONE);
        crate.userData.pick = { type: 'heavy', id: 'slot' };
        crate.userData.dynamic = true;
        pickables.add(crate); dynamic.add(crate); carts.push(crate);
      });
      const mins = hv?.slot?.startedAt ? Math.round((Date.now() - hv.slot.startedAt) / 60e3) : null;
      f.label.element.innerHTML = held ? `Heavy slot · <small>${esc(R.text(hv.slot.owner))} · ${mins} min${waiting.length ? ` · ${waiting.length} waiting` : ''}${dead ? ' · <span style="color:#ff8a8a">holder gone</span>' : ''}</small>` : `Heavy slot · <small>free${waiting.length ? ` · ${waiting.length} waiting` : ''}</small>`;
    }
    const running = slots.filter((s) => s.state === 'running').length + active.length;
    const red = slots.filter((s) => s.state === 'red').length;
    layout.gateLabel.element.innerHTML = `Release gate<small>${slots.length} recent slots · ${running} running · <span style="color:${red ? '#ff8a8a' : '#8b93a3'}">${red} red</span>${snap.queue?.production?.commit ? ` · prod ${esc(String(snap.queue.production.commit).slice(0, 9))}` : ''}</small>`;
  }

  function syncHub(snap) {
    if (!layout?.hubLabel) return;
    const f = snap.feeds?.bus || {};
    const busEvents = snap.events.filter((e) => e.channel === 'bus').length;
    layout.hubLabel.element.innerHTML = `Release bus · control tower<small>${f.ok ? `${busEvents} notes in view` : `<span style="color:#ffb4b4">offline${f.cachedAt ? ' · cached' : ''}</span>`} · ${snap.machines.length} machines</small>`;
    const col = f.ok ? 0x2ec4b6 : 0x7a4b4b;
    const gl = layout.hubParts.glass.material; gl.color.setHex(col); gl.emissive.setHex(col);
  }

  // ---------------------------------------------------------------------------------- alarms -> lights
  function syncBeacons(snap) {
    for (const b of beacons.values()) b.set('ok');
    const sev = { critical: 2, warn: 1, info: 0 };
    const raise = (key, s) => { const b = beacons.get(key); if (b && (sev[s] > sev[b.mode] || b.mode === 'ok')) b.set(s === 'info' ? 'ok' : s); };
    const prRepo = new Map(snap.prs.map((p) => [p.id, p.repo]));
    const slugToId = new Map(snap.repos.filter((r) => r.slug).map((r) => [r.slug, r.id]));
    for (const a of snap.alarms) {
      const t = a.target || {};
      const items = a.items?.length ? a.items.map((i) => i.target) : [t];
      for (const tt of items) {
        if (!tt) continue;
        if (tt.type === 'pr') { const slug = prRepo.get(tt.id); if (slug) raise(`repo:${slugToId.get(slug)}`, a.severity === 'critical' ? 'warn' : a.severity); if (a.kind === 'lost-pr') raise('lost', 'critical'); }
        if (tt.type === 'lost') raise('lost', 'critical');
        if (tt.type === 'doc' || tt.type === 'docs') raise('office', a.severity);
        if (tt.type === 'queue' || tt.type === 'event' || tt.type === 'slot' || tt.type === 'heavy') raise('gate', a.severity);
        if (tt.type === 'machine') raise(`machine:${tt.id}`, a.severity);
        if (tt.type === 'feed') raise('hub', a.severity);
        if (tt.type === 'repo' || tt.type === 'repo-prs') raise(`repo:${slugToId.get(tt.id) || tt.id}`, a.severity);
        if (tt.type === 'agent') { const r = robots.get(tt.id); if (r) raise(`repo:${r.agent.repo}`, a.severity); }
      }
    }
  }

  // ---------------------------------------------------------------------------------- update + tick
  function signature(snap) {
    return JSON.stringify([snap.machines.map((m) => m.id).sort(), (snap.repos || []).map((r) => `${r.id}:${!!r.remoteOnly}`).sort(), snap.agents.filter((a) => !a.remote).map((a) => a.repo).sort().join(',').length]);
  }

  function update(snap) {
    snapshot = snap;
    const sig = signature(snap);
    if (sig !== layoutSig) { layoutSig = sig; rebuild(snap); }
    syncRobots(snap);
    syncTotes(snap);
    syncCells(snap);
    syncOffice(snap);
    syncGate(snap);
    syncHub(snap);
    syncBeacons(snap);
  }

  const tmp = new THREE.Vector3();
  function stepWalker(root, target, dt, speed) {
    tmp.copy(target).sub(root.position); tmp.y = 0;
    const d = tmp.length();
    if (d < 0.05) return true;
    const step = Math.min(d, speed * dt);
    root.position.addScaledVector(tmp.normalize(), step);
    root.rotation.y = Math.atan2(tmp.x, tmp.z);
    return false;
  }
  function faceToward(root, p, dt) {
    const want = Math.atan2(p.x - root.position.x, p.z - root.position.z);
    let d = want - root.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    root.rotation.y += d * Math.min(1, dt * 4);
  }

  const camPos = new THREE.Vector3();
  function lod(el, d, near, far) {
    // Fade labels in as the camera comes close: names up close, zones from afar.
    const o = d < near ? 1 : d > far ? 0 : 1 - (d - near) / (far - near);
    el.style.opacity = o.toFixed(2);
    el.style.visibility = o < 0.02 ? 'hidden' : 'visible';
  }
  function tick(dt, t) {
    S.camera.getWorldPosition(camPos);
    if (layout?.furnace) { const f = layout.furnace; f.core.material.emissiveIntensity = f.state === 'held' ? 1.2 + Math.sin(t * 2.2) * 0.5 : f.state === 'dead' ? (STILL || Math.sin(t * 6) > 0 ? 1.6 : 0.2) : 0.1; if (STILL && f.state === 'held') f.core.material.emissiveIntensity = 1.2; }
    for (const r of robots.values()) {
      const { robot } = r;
      const agent = override?.has(r.agent.id) ? { ...r.agent, state: override.get(r.agent.id) } : override ? { ...r.agent, state: r.agent.remote ? 'offline' : 'idle' } : r.agent;
      robot.mixer?.update(dt);
      const arrived = stepWalker(robot.root, r.walkTo || r.home, dt, 1.6);
      if (!arrived) robot.play('Walk');
      else {
        if (r.walkTo) { r.walkTo = null; }
        faceToward(robot.root, r.face, dt);
        robot.play(agent.state === 'working' || (agent.remote && agent.state === 'working') ? 'Work' : 'Idle');
      }
      const col = STATE_COLOR[agent.state] || 0x888888;
      robot.ring.material.color.setHex(col);
      robot.ring.material.opacity = agent.state === 'stalled' && !STILL ? (Math.sin(t * 6) > 0 ? 1 : 0.15)
        : agent.state === 'working' ? 0.65 + 0.35 * Math.sin(t * 4)
        : agent.state === 'thinking' ? 0.5 + 0.3 * Math.sin(t * 2) : agent.state === 'offline' ? 0.15 : 0.35;
      robot.ring.scale.setScalar(agent.state === 'working' ? 1 + 0.06 * Math.sin(t * 4) : 1);
      robot.visor.material.color.setHex(agent.state === 'offline' ? 0x444a55 : VENDOR[agent.vendor] || C.amber);
      lod(r.labelEl, camPos.distanceTo(robot.root.position), 38, 62);
    }
    for (const [k, rec] of subs) {
      const root = rec.robot.root;
      rec.robot.mixer?.update(dt);
      const target = rec.leaving ? rec.parent.robot.root.position : subTarget(rec);
      const s = root.scale.x;
      if (rec.leaving) {
        root.scale.setScalar(Math.max(0.01, s - dt * 1.2));
        stepWalker(root, target, dt, 1.4);
        if (root.scale.x <= 0.02) { dynamic.remove(root); pickables.delete(root); subs.delete(k); index.delete(`sub:${k}`); }
        continue;
      }
      if (s < 1) root.scale.setScalar(Math.min(1, s + dt * 1.5));
      lod(rec.labelEl, camPos.distanceTo(root.position), 16, 26);
      // Shuttle between the worktree and the parent's bench: fetch, work, report back.
      rec.t -= dt;
      if (rec.phase === 'walk-out') {
        if (stepWalker(root, target, dt, 1.3)) { rec.phase = 'work'; rec.t = 4 + Math.random() * 5; }
        else rec.robot.play('Walk');
      } else if (rec.phase === 'work') {
        rec.robot.play('Work');
        faceToward(root, target.clone().add(new THREE.Vector3(1.2, 0, 0)), dt);
        if (rec.t <= 0) rec.phase = 'walk-back';
      } else if (rec.phase === 'walk-back') {
        const home = rec.parent.robot.root.position.clone().add(new THREE.Vector3(((rec.slot % 5) - 2) * 0.7, 0, 1.3 + Math.floor(rec.slot / 5) * 0.8));
        if (stepWalker(root, home, dt, 1.3)) { rec.phase = 'report'; rec.t = 2 + Math.random() * 2; }
        else rec.robot.play('Walk');
      } else if (rec.phase === 'report') {
        rec.robot.play('Idle');
        faceToward(root, rec.parent.robot.root.position, dt);
        if (rec.t <= 0) rec.phase = 'walk-out';
      }
    }
    for (const b of beacons.values()) {
      const [red, amber, green] = b.lamps;
      const blink = STILL || Math.sin(t * 7) > 0;
      red.material.emissiveIntensity = b.mode === 'critical' ? (blink ? 3 : 0.3) : 0.05;
      amber.material.emissiveIntensity = b.mode === 'warn' ? 2.2 : 0.05;
      green.material.emissiveIntensity = b.mode === 'ok' ? 1.1 : 0.05;
      b.cone.material.opacity = b.mode === 'critical' ? 0.22 : 0;
      if (!STILL) b.spinner.rotation.y = t * 4;
    }
    for (const p of cellParts.values()) lod(p.label.element, camPos.distanceTo(p.cell.center), 90, 140);
    if (layout) for (const d of layout.docks.values()) if (d.label) lod(d.label.element, camPos.distanceTo(d.apron), 70, 120);
    for (const o of statics.children) if (o.userData.beltTex) o.userData.beltTex.offset.x -= dt * 0.6;
    if (layout?.hubParts) {
      if (!STILL) layout.hubParts.radar.rotation.y = t * 1.3;
      layout.hubParts.tip.visible = STILL || (t % 1.4) < 0.7;
    }
    // Bags ride the carousels round; the plates move with them.
    if (totes?.userData.ride && !STILL) {
      const rides = totes.userData.ride;
      for (let i = 0; i < rides.length; i++) { const r = rides[i]; if (!r || r.fixed) continue; rideAt(r, t); placeInst(totes, i, V, 1, r.yaw); }
      totes.instanceMatrix.needsUpdate = true;
      for (const c of carousels.values()) c.tex.offset.x = -(t * CAROUSEL_W) / (Math.PI * 2) * 24;
    }
    if (layout?.officeCards) layout.officeCards.blocked.material.emissiveIntensity = STILL ? 1 : 0.6 + 0.6 * (Math.sin(t * 5) > 0 ? 1 : 0);
    for (const c of carts) if (c.userData.state === 'running') c.material.emissiveIntensity = 0.5 + 0.5 * Math.sin(t * 5);
    tickPad(layout?.pad, t, STILL);
  }

  /** World position of any target the HUD knows about. */
  function locate(target) {
    if (!target) return null;
    const e = index.get(`${target.type}:${target.id}`);
    if (e) return { pos: e.obj ? e.obj.position.clone() : e.pos.clone(), size: e.size || 10 };
    if (target.type === 'repo-prs' || target.type === 'repo') {
      const id = snapshot?.repos.find((r) => r.slug === target.id || r.id === target.id);
      const e2 = id && (index.get(`repo:${id.id}`) || index.get(`repo-prs:${id.slug}`));
      if (e2) return { pos: e2.pos.clone(), size: e2.size };
    }
    if (target.type === 'feed') return locate({ type: 'bus', id: 'hub' });
    if (target.type === 'prs' && target.id && target.id !== '*') {
      // One repo's PRs: its dock.
      const e3 = index.get(`repo-prs:${String(target.id).split('~')[0]}`);
      if (e3) return { pos: e3.pos.clone(), size: e3.size };
    }
    if (target.type === 'prs' || target.type === 'merged-list') {
      // The middle of the GitHub port.
      const docks = [...index].filter(([k]) => k.startsWith('repo-prs:')).map(([, v]) => v.pos);
      if (!docks.length) return null;
      const c = docks.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(docks.length);
      return { pos: c, size: 60 };
    }
    if (target.type === 'agents' || target.type === 'subs' || target.type === 'machines') return snapshot ? locate({ type: 'machine', id: snapshot.host }) : null;
    if (target.type === 'lost') return locate({ type: 'lost', id: '*' });
    if (target.type === 'docs') return locate({ type: 'docs', id: '*' });
    if (target.type === 'queue' || target.type === 'slot' || target.type === 'lease') return target.id === '*' ? null : locate({ type: 'queue', id: '*' });
    if (target.type === 'event') return locate({ type: 'queue', id: '*' });
    return null;
  }

  return { assets, env, statics, onRebuild: (f) => rebuildHooks.add(f), setOverride(m) { override = m; }, update, tick, locate, robots, subs, belts, tubes, get layout() { return layout; }, setMode, get mode() { return mode; }, get snapshot() { return snapshot; }, dynamic };
}
