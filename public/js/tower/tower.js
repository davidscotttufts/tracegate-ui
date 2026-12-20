// The office tower: a cutaway diorama of an office building, its front wall taken off so you can see
// into every floor. It is a "stage": a view that owns its whole scene instead of dressing the shared
// floor plan. A stage gets the snapshot and draws it its own way; picking, the detail panel, the
// explorer, the tour, walking and the camera work exactly as in the other views, through the stage's
// locate(), pickables and floorAt().
//
// Floors, bottom to top:
//   B   lost & found     lost PRs, dirty worktrees left behind, stale branches
//   G   lobby            alarms (fire panel), events (departures board), the release bus (tube
//                        station), the building directory
//   1   mail room        the release queue: what we ship goes out as parcels and envelopes
//   2   library          a bookcase per repo, a book per open PR, the card catalogue of ADRs/RFCs
//   3…  one per machine  a desk and an office worker per Claude Code session
//   R   roof             the fleet: an antenna per shipped repo
//
// Between them: a glass elevator that runs to whatever you look at, and the pneumatic tube that
// carries notes between machines (the release bus).
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, cyl, floorTex, tiled, halo, rng, dispose, STILL } from './kit.js';
import { plant } from './furniture.js';
import { makeVisitor, makeWorker } from './people.js';
import { buildMachineFloor, machineNeed } from './floor-machine.js';
import { buildMailFloor } from './floor-mail.js';
import { buildLibraryFloor, libraryNeed } from './floor-library.js';
import { buildLostFloor } from './floor-lost.js';
import { buildLobbyFloor } from './floor-lobby.js';
import { buildRoof } from './floor-roof.js';

const D = 10;            // building depth (z), front open at +z: slim, so a raised view sees to the back wall
const STOREY = 3.6;      // floor to floor
const SLAB = 0.45;       // chunky slabs, like a model's
const H = STOREY - SLAB; // clear height inside
const WALL = 0.3;
const MIN_W = 16;        // building width (x); grows only when a floor needs more
// The lift: a glass shaft outside the right wall, a doorway into it on every floor.
const EZ = -0.5, DOOR_H = 2.4;
// The stairs: a stair tower outside the left wall. Two flights a storey (switchback): from the front
// landing (floor level, the door) up the inner lane to the back landing (half a storey up), then up
// the outer lane to the next floor's front landing.
const ST = { w: 2.6, zF: D / 2 - 0.3, land: 1.2, run: 2.8, rise: STOREY / 2, steps: 10 };
ST.zA = ST.zF - ST.land; ST.zB = ST.zA - ST.run; ST.zBack = ST.zB - ST.land;
// The palette of a painted model: slate-teal outside, warm cream inside, dark teal cut edges.
const SLATE = 0x4b6a73, TRIM = 0x35505a, CUT = 0x2f4750, CREAM = 0xeee4d0, FRAME = 0xf2efe8, LIT = 0xffdca0;

const FLOOR_LOOK = {
  lost: { floor: () => tiled(floorTex.concrete(), 2, 1), wall: 0x7a7872 },
  lobby: { floor: () => tiled(floorTex.tile('#e9e2d4', '#44545c'), 8, 5), wall: CREAM },
  mail: { floor: () => tiled(floorTex.tile('#d8d1c2', '#c4bcaa'), 8, 5), wall: 0xdfe4e0 },
  library: { floor: () => tiled(floorTex.oak(), 4, 2.5), wall: 0x56705f },
  machine: { floor: (k) => tiled(floorTex.carpet(['#6d7a7a', '#707a86', '#7a7a70', '#6a7a72'][k % 4]), 6, 4), wall: CREAM },
  roof: { wall: SLATE },
};

export function createTower(S) {
  const root = new THREE.Group();
  root.name = 'stage:tower';
  const picks = new Set();
  let floors = [];
  let W = 34;
  let planSig = '';
  let snap = null;
  let fxList = [];
  let onSelect = () => {};

  // ------------------------------------------------------------------ the static diorama base
  const base = new THREE.Group();
  root.add(base);

  function pick(obj, target) { obj.userData.pick = target; S.pickables.add(obj); picks.add(obj); return obj; }
  function unpick(obj) { obj.traverse((o) => { if (picks.has(o)) { S.pickables.delete(o); picks.delete(o); } }); }
  function label(html, cls, pos, target) {
    const l = S.label(html, cls);
    l.position.copy(pos);
    if (target) {
      l.element.style.pointerEvents = 'auto';
      l.element.style.cursor = 'pointer';
      l.element.addEventListener('click', (e) => { e.stopPropagation(); onSelect(target); });
    }
    return l;
  }

  function plan(s) {
    const machines = [...s.machines].sort((a, b) => b.local - a.local || a.name.localeCompare(b.name));
    const count = (m) => s.agents.filter((a) => (a.machine || a.host) === m.id).length;
    const list = [
      { kind: 'lost', level: 'B', name: 'Lost & found' },
      { kind: 'lobby', level: 'G', name: 'Lobby · reception' },
      { kind: 'mail', level: '1', name: 'Mail room' },
      { kind: 'library', level: '2', name: 'Library' },
      ...machines.map((m, i) => ({ kind: 'machine', level: String(3 + i), name: R.host(m.name), machine: m })),
      { kind: 'roof', level: 'R', name: 'Roof · the fleet' },
    ];
    const width = Math.ceil(Math.max(MIN_W, libraryNeed(s.repos.length), ...machines.map((m) => machineNeed(count(m)))));
    const sig = JSON.stringify([list.map((f) => f.kind + (f.machine?.id || '')), width, R.on]);
    return { list, width, sig };
  }

  // ------------------------------------------------------------------ building the floors
  function shell(f, i) {
    const g = f.g;
    const look = FLOOR_LOOK[f.kind];
    // The slab under this floor: its cut front edge dark teal, its underside the ceiling below.
    const cut = mat(CUT, { rough: 0.85 });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, SLAB, D + 0.3), [cut, cut, mat(0x8a8f8c), mat(0xe9e1d0, { rough: 0.95 }), cut, cut]);
    slab.position.set(0, -SLAB / 2, 0.15);
    slab.receiveShadow = true; slab.castShadow = true;
    g.add(slab);
    if (f.kind === 'roof') return;
    const fin = new THREE.Mesh(new THREE.PlaneGeometry(W - 2 * WALL, D - WALL).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: look.floor(i), roughness: f.kind === 'lobby' ? 0.45 : 0.9 }));
    fin.position.set(0, 0.005, WALL / 2);
    fin.receiveShadow = true;
    g.add(fin);
    f.finish = fin;
    // Walls: back, left, right. Outside slate with framed, lit windows; inside the floor's colour.
    const inner = mat(look.wall, { rough: 0.95 });
    const outer = mat(f.kind === 'lost' ? 0x3f4a4e : SLATE, { rough: 0.9 });
    const back = new THREE.Mesh(new THREE.BoxGeometry(W, H, WALL), [cut, cut, cut, cut, inner, outer]);
    back.position.set(0, H / 2, -D / 2 + WALL / 2);
    back.receiveShadow = true; back.castShadow = true;
    g.add(back);
    const units = { back: [back], [-1]: [], [1]: [] };
    // Side walls, each with a doorway: to the stairs on the left, to the lift on the right.
    for (const sx of [-1, 1]) {
      const [d0, d1] = doorZ(sx);
      const faces = sx < 0 ? [inner, outer, cut, cut, cut, inner] : [outer, inner, cut, cut, cut, inner];
      for (const [z0, z1, y0, y1] of [[-D / 2, d0, 0, H], [d1, D / 2, 0, H], [d0, d1, DOOR_H, H]]) {
        const side = new THREE.Mesh(new THREE.BoxGeometry(WALL, y1 - y0, z1 - z0), faces);
        side.position.set(sx * (W / 2 - WALL / 2), (y0 + y1) / 2, (z0 + z1) / 2);
        side.receiveShadow = true; side.castShadow = true;
        g.add(side);
        units[sx].push(side);
      }
      // A brass frame round the doorway.
      const brass = mat(0xb08d3a, { metal: 0.7, rough: 0.35 });
      for (const z of [d0, d1]) g.add(box(WALL + 0.08, DOOR_H, 0.08, brass, sx * (W / 2 - WALL / 2), 0, z));
      g.add(box(WALL + 0.08, 0.08, d1 - d0 + 0.08, brass, sx * (W / 2 - WALL / 2), DOOR_H, (d0 + d1) / 2));
    }
    // A cornice at every floor line, outside (not on the left, where the stairs stand).
    g.add(box(W + 0.5, 0.18, 0.5, mat(TRIM), 0, -0.1, -D / 2 - 0.1));
    g.add(box(0.5, 0.18, D + 0.3, mat(TRIM), W / 2 + 0.1, -0.1, 0.15));
    f.windows = [];
    if (f.kind !== 'lost') {
      // Back wall: tall windows, bright from inside like daylight through glass. Floors that hang
      // boards and shelves on their back wall keep it plain inside.
      for (let x = -W / 2 + 2; x <= W / 2 - 2; x += 3) {
        if (f.kind === 'machine') f.windows.push(windowAt(g, x, -D / 2 + WALL + 0.01, 0, 1.6, 1.8, false));
        if (f.windows.at(-1)) units.back.push(f.windows.at(-1));
        units.back.push(windowAt(g, x, -D / 2 - 0.01, Math.PI, 1.6, 1.8, true, f));
      }
      // Side walls: framed windows seen from outside, lit by the floor.
      for (let z = -D / 2 + 1.8; z <= D / 2 - 1.2; z += 2.6) for (const sx of [-1, 1]) {
        const [d0, d1] = doorZ(sx);
        if (z + 0.85 > d0 && z - 0.85 < d1) continue;
        units[sx].push(windowAt(g, sx * (W / 2 + 0.01), z, sx * Math.PI / 2, 1.5, 1.8, true, f));
        units[sx].push(windowAt(g, sx * (W / 2 - WALL - 0.01), z, -sx * Math.PI / 2, 1.5, 1.8, false));
      }
    }
    // Each wall, with its windows, fades to glass when it stands between you and the camera.
    fadeUnit(units.back, [back]);
    for (const sx of [-1, 1]) fadeUnit(units[sx], units[sx].filter((o) => o.isMesh));
    // Light: even (no falloff) and warm, cut off at the walls; ceiling panels to see when walking.
    const panelM = new THREE.MeshBasicMaterial({ color: 0xe8dcc4 });
    if (f.kind !== 'lost') for (let x = -W / 2 + 2.5; x < W / 2 - 1; x += 4) for (const z of [-D / 4, D / 5]) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5).rotateX(Math.PI / 2), panelM);
      p.position.set(x, H - 0.01, z);
      g.add(p);
    }
    const light = new THREE.PointLight(f.kind === 'lost' ? 0xffc27a : 0xffecd0, 0, Math.max(W, D) * 0.8, 0);
    light.position.set(0, H - 0.5, 1.5);
    g.add(light);
    f.setLights = (k) => {
      f.lightK = k;
      light.intensity = (f.kind === 'lost' ? 0.5 : 0.34) * k;
      panelM.color.set(f.kind === 'lost' ? 0x222222 : 0xe8dcc4).multiplyScalar(0.3 + 0.7 * k);
      // Panes have their own (fadeable) materials once their wall is set up: change the colour.
      for (const w of f.litPanes || []) (w.material === litMat ? (w.material = w.material.clone()) : w.material).color.set(k > 0.4 ? LIT : 0x2b3a44);
    };
    f.setLights(1);
  }
  /** The doorway in a side wall: the stairs' on the left, the lift's on the right. */
  function doorZ(sx) { return sx < 0 ? [ST.zA + 0.1, ST.zF - 0.1] : [EZ - 0.7, EZ + 0.7]; }

  // A window: a frame with a cross mullion and a pane (lit from inside, or bright daylight inside).
  const litMat = new THREE.MeshBasicMaterial({ color: LIT });
  const dayMat = new THREE.MeshBasicMaterial({ color: 0xf6ecd8 });
  function windowAt(g, x, z, rotY, w, h, outside, f) {
    const win = new THREE.Group();
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(w, h), outside ? litMat : dayMat);
    win.add(pane);
    const fm = mat(FRAME, { rough: 0.6 });
    const t = 0.09;
    for (const [bw, bh, bx, by] of [[w + t * 2, t, 0, h / 2], [w + t * 2, t * 1.6, 0, -h / 2], [t, h, -w / 2, 0], [t, h, w / 2, 0], [t * 0.7, h, 0, 0], [w, t * 0.7, 0, h * 0.12]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, 0.08), fm);
      b.position.set(bx, by, 0.03);
      win.add(b);
    }
    win.position.set(x, H * 0.52, z);
    win.rotation.y = rotY;
    g.add(win);
    if (outside && f) (f.litPanes ||= []).push(pane);
    return win;
  }

  // A sky for the windows: a gradient you can see out of.
  const skyB = (() => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
    return { c, t };
  })();
  const skyMat = new THREE.MeshBasicMaterial({ map: skyB.t, toneMapped: false });
  function paintSky(day) {
    const g = skyB.c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 64);
    gr.addColorStop(0, day > 0.5 ? '#7fb2e5' : '#0d1a33'); gr.addColorStop(1, day > 0.5 ? '#d9ecf7' : '#2b3f66');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const r = rng(4);
    // Distant towers' lit windows.
    for (let i = 0; i < 40; i++) { g.fillStyle = day > 0.5 ? 'rgba(80,100,130,0.5)' : `rgba(255,${200 + r() * 40},120,${0.4 + r() * 0.5})`; g.fillRect(r() * 64, 30 + r() * 34, 2, 2); }
    skyB.t.needsUpdate = true;
  }
  paintSky(0);

  function buildBase(bottom) {
    dispose(base); root.add(base);
    for (const o of [...base.children]) base.remove(o);
    // A plinth just bigger than the building: slate on top, the ground cut away at the front so the
    // basement shows, and a dark display board under it.
    const X0 = -W / 2 - ST.w - 2, X1 = W / 2 + 4.5, Z0 = -D / 2 - 2.5, Z1 = D / 2 + 0.6;
    const SX = -W / 2 - ST.w - 0.2, zS = ST.zBack - 0.35; // the stair tower's hole in the ground
    const soil = mat(0x4a3a30, { rough: 1 });
    const soilCut = mat(0xffffff, { map: soilTex(), rough: 1 });
    const top = mat(0x5d7a80, { rough: 0.95 });
    const mk = (x0, x1, y0, y1, z0, z1) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), [soil, soil, top, soil, soilCut, soil]);
      m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      m.receiveShadow = true;
      base.add(m);
    };
    mk(X0, SX, bottom, 0, Z0, Z1);
    mk(SX, -W / 2, bottom, 0, Z0, zS);
    mk(SX, -W / 2, bottom, floors[0].y - SLAB, zS, Z1);
    mk(W / 2, X1, bottom, 0, Z0, Z1);
    mk(-W / 2, W / 2, bottom, 0, Z0, -D / 2);
    mk(-W / 2, W / 2, bottom, -STOREY - SLAB, -D / 2, Z1);
    base.add(box(X1 - X0 + 0.8, 0.4, Z1 - Z0 + 0.8, mat(0x1f2b30, { rough: 0.6 }), (X0 + X1) / 2, bottom - 0.4, (Z0 + Z1) / 2));
    const r = rng(7);
    for (const [x, z] of [[SX - 0.8, D / 2 - 0.4], [W / 2 + 3.4, D / 2 - 0.4]]) base.add(plant(0.9, r).translateX(x).translateZ(z));
  }
  function soilTex() {
    const c = document.createElement('canvas'); c.width = 64; c.height = 256;
    const g = c.getContext('2d');
    const bands = [['#5d7a80', 0.03], ['#6b5242', 0.22], ['#7a604a', 0.25], ['#5a4636', 0.25], ['#4a3a30', 0.25]];
    let y = 0;
    for (const [col, k] of bands) { g.fillStyle = col; g.fillRect(0, y, 64, k * 256); y += k * 256; }
    const r = rng(12);
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '180,160,130' : '40,30,20'},${0.3 + r() * 0.4})`; g.fillRect(Math.floor(r() * 60), 12 + Math.floor(r() * 240), 3, 3); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(4, 1);
    return t;
  }

  // The elevator and the pneumatic tube, through every floor.
  const shaft = new THREE.Group();
  root.add(shaft);
  let car = null, carTo = 0, carNext = 0;
  const TUBE_X = () => W / 2 - WALL - 0.35, TUBE_Z = -D / 2 + WALL + 0.35;
  let capsule = null, rides = [];

  function buildShaft() {
    for (const o of [...shaft.children]) shaft.remove(o);
    const yB = floors[0].y, yT = floors[floors.length - 1].y;
    // A glass lift on the right-hand outside wall, its car running to whatever you look at.
    const ex = W / 2 + 1.4, ez = -0.5;
    const frame = mat(TRIM, { metal: 0.3 });
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) shaft.add(box(0.12, yT - yB + 1.5, 0.12, frame, ex + dx * 1.05, yB - SLAB, ez + dz * 1.05));
    const glass = new THREE.Mesh(new THREE.BoxGeometry(2.1, yT - yB + 1.5, 2.1), mat(0xbfe3f2, { transparent: true, opacity: 0.16, rough: 0.05, depthWrite: false }));
    glass.position.set(ex, (yB + yT + 1.5) / 2 - SLAB, ez);
    glass.raycast = () => {};
    shaft.add(glass);
    car = new THREE.Group();
    car.add(box(1.8, 0.1, 1.8, mat(TRIM), 0, 0, 0), box(1.8, 0.1, 1.8, mat(TRIM), 0, 2.4, 0));
    car.add(box(1.8, 2.4, 0.05, mat(0xb08d3a, { metal: 0.7, rough: 0.35 }), 0, 0.1, -0.88));
    const lamp = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.5).rotateX(Math.PI / 2), litMat);
    lamp.position.y = 2.38; car.add(lamp);
    const rider = makeWorker('elevator rider');
    rider.userData.pose('stand'); rider.position.set(0.5, 0, -0.4); car.add(rider);
    car.userData.rider = rider;
    car.position.set(ex, floors[1].y, ez);
    shaft.add(car);
    carTo = floors[1].y;
    // The pneumatic tube in the back right corner, a brass collar at every floor.
    const tx = TUBE_X();
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, yT - yB + H), mat(0xbfe3f2, { transparent: true, opacity: 0.35, rough: 0.05, depthWrite: false }));
    tube.position.set(tx, (yB + yT + H) / 2 - SLAB, TUBE_Z);
    shaft.add(tube);
    pick(tube, { type: 'bus', id: 'hub' });
    for (const f of floors) if (f.kind !== 'roof') shaft.add(cyl(0.2, 0.2, 0.12, mat(0xb08d3a, { metal: 0.8, rough: 0.3 }), tx, f.y + 1.2, TUBE_Z, 14));
    capsule = new THREE.Group();
    capsule.add(cyl(0.1, 0.1, 0.36, mat(0xb08d3a, { metal: 0.85, rough: 0.25 }), 0, -0.18, 0, 12));
    capsule.add(halo(0x9fd8ff, 0.8, 0.8));
    capsule.position.set(tx, yB + 1.2, TUBE_Z);
    capsule.visible = false;
    shaft.add(capsule);
  }

  // ------------------------------------------------------------------ the stair tower
  const stairs = new THREE.Group();
  root.add(stairs);
  const SX0 = () => -W / 2 - ST.w;        // the stair tower's outer edge
  const XM = () => -W / 2 - ST.w / 2;     // the spine between its two lanes
  let levelLabels = [];
  function buildStairs() {
    levelLabels = [];
    dispose(stairs); root.add(stairs);
    for (const o of [...stairs.children]) stairs.remove(o);
    const ys = floors.map((f) => f.y), yB = ys[0], yT = ys[ys.length - 1];
    const sx0 = SX0(), xm = XM(), xi = -W / 2;
    const concrete = mat(0xd9d2c3, { rough: 0.9 }), nose = mat(0xb08d3a, { metal: 0.5, rough: 0.4 });
    const wallM = mat(SLATE, { rough: 0.9 }), cut = mat(CUT, { rough: 0.85 }), innerM = mat(CREAM, { rough: 0.95 });
    // The steps, all of them in one instanced mesh: each a block down to the flight's soffit.
    const per = ys.length - 1;
    const stepGeo = new THREE.BoxGeometry(1, 1, 1);
    const steps = new THREE.InstancedMesh(stepGeo, concrete, per * ST.steps * 2);
    const m = new THREE.Matrix4();
    const tread = ST.run / ST.steps, riser = ST.rise / ST.steps;
    let n = 0;
    for (let i = 0; i < per; i++) for (let k = 0; k < ST.steps; k++) {
      // Inner lane: up from the front landing towards the back. Outer lane: up from the back towards the front.
      const top1 = ys[i] + (k + 1) * riser, z1 = ST.zA - (k + 0.5) * tread;
      const top2 = ys[i] + ST.rise + (k + 1) * riser, z2 = ST.zB + (k + 0.5) * tread;
      for (const [top, z, x0, x1] of [[top1, z1, xm + 0.06, xi], [top2, z2, sx0 + 0.2, xm - 0.06]]) {
        const hgt = 0.35 + riser;
        m.compose(new THREE.Vector3((x0 + x1) / 2, top - hgt / 2, z), new THREE.Quaternion(), new THREE.Vector3(x1 - x0, hgt, tread + 0.01));
        steps.setMatrixAt(n++, m);
      }
    }
    steps.castShadow = true; steps.receiveShadow = true;
    stairs.add(steps);
    // Landings: the front one at every floor (and the roof), the back one half a storey up.
    for (let i = 0; i < ys.length; i++) {
      stairs.add(box(xi - sx0 - 0.2, SLAB, ST.land + 0.3, concrete, (sx0 + 0.2 + xi) / 2, ys[i] - SLAB, ST.zA + ST.land / 2 + 0.15));
      stairs.add(box(xi - sx0 - 0.2, 0.04, 0.06, nose, (sx0 + 0.2 + xi) / 2, ys[i] - 0.02, ST.zA));
      // A rail along the open front edge.
      const rail = mat(0x2b3a40, { metal: 0.4 });
      stairs.add(box(xi - sx0 - 0.2, 0.05, 0.05, rail, (sx0 + 0.2 + xi) / 2, ys[i] + 1.0, ST.zF + 0.1));
      for (const x of [sx0 + 0.3, xm, xi - 0.1]) stairs.add(box(0.04, 1.0, 0.04, rail, x, ys[i], ST.zF + 0.1));
      if (i < ys.length - 1) stairs.add(box(xi - sx0 - 0.2, SLAB, ST.land, concrete, (sx0 + 0.2 + xi) / 2, ys[i] + ST.rise - SLAB, ST.zBack + ST.land / 2));
      // The floor's level on the wall by the door.
      if (i < ys.length) {
        const lv = label(`<b>${esc(floors[i].level)}</b>`, 'tw-level', new THREE.Vector3(sx0 + 0.25, ys[i] + 2.2, ST.zA + ST.land / 2));
        stairs.add(lv);
        levelLabels.push({ lv, y: ys[i] });
      }
    }
    // The spine between the lanes, the outer wall (with a window a storey), the back wall, and on
    // the roof a stair house with a flat cap.
    const top = yT + 2.8, bot = yB - SLAB;
    const spine = box(0.12, top - bot, ST.run, innerM, xm, bot, (ST.zA + ST.zB) / 2);
    stairs.add(spine);
    const outerW = new THREE.Mesh(new THREE.BoxGeometry(0.2, top - bot, ST.zF - ST.zBack + 0.35), [wallM, innerM, cut, cut, cut, cut]);
    outerW.position.set(sx0 + 0.1, (top + bot) / 2, (ST.zF + ST.zBack) / 2 - 0.05);
    outerW.castShadow = true; outerW.receiveShadow = true;
    stairs.add(outerW);
    const stairWins = [];
    const backW = new THREE.Mesh(new THREE.BoxGeometry(xi - sx0, top - bot, 0.2), [cut, cut, cut, cut, innerM, wallM]);
    backW.position.set((sx0 + xi) / 2, (top + bot) / 2, ST.zBack - 0.1);
    stairs.add(backW);
    stairs.add(box(xi - sx0 + 0.4, 0.3, ST.zF - ST.zBack + 0.6, mat(TRIM), (sx0 + xi) / 2, top, (ST.zF + ST.zBack) / 2 + 0.05));
    // On the roof the stair house has a side wall to the building too (the parapet's gap is its door).
    for (const f of floors) if (f.kind !== 'lost' && f.kind !== 'roof') stairWins.push(windowAt(f.g, sx0 - 0.01, (ST.zB + ST.zBack) / 2 + 0.2, -Math.PI / 2, 1.1, 1.5, true, f));
    fadeUnit([outerW, ...stairWins], [outerW]);
    fadeUnit([backW], [backW]);
    fadeUnit([spine], [spine]);
    fadeUnit([steps], [steps]);
    stairs.position.y = 0;
  }

  // ------------------------------------------------------------------ walking: floors, stairs, lift
  let riding = false;
  let walker = null; // last position given to walkStep
  const nearFloor = (g) => floors.reduce((b, f) => (Math.abs(f.y - g) < Math.abs(b.y - g) ? f : b), floors[0]);
  const carAt = (g) => car && Math.abs(car.position.y - g) < 0.04;
  const inCar = (x, z) => x > W / 2 + 0.55 && x < W / 2 + 2.25 && Math.abs(z - EZ) < 0.75;
  /** The ground at (x, z) for someone now at height g, or null if they can't stand there. */
  function groundAt(x, z, g) {
    const fl = nearFloor(g);
    const onFloor = fl && Math.abs(fl.y - g) < 0.35;
    // Inside the building.
    if (x >= -W / 2 + 0.45 && x <= W / 2 - 0.45 && z >= -D / 2 + 0.6 && z <= D / 2 - 0.25) return onFloor ? fl.y : null;
    // Through the stairs' doorway.
    if (x > -W / 2 - 0.2 && x < -W / 2 + 0.6 && z > ST.zA + 0.25 && z < ST.zF - 0.25) return onFloor ? fl.y : null;
    // The stair tower.
    if (x > SX0() + 0.35 && x < -W / 2 + 0.05 && z > ST.zBack + 0.15 && z < ST.zF) {
      const ys = floors.map((f) => f.y);
      const c = [];
      if (z >= ST.zA) for (const y of ys) c.push(y);
      else if (z <= ST.zB) for (const y of ys.slice(0, -1)) c.push(y + ST.rise);
      else if (x > XM()) { if (x < XM() + 0.25) return null; for (const y of ys.slice(0, -1)) c.push(y + ST.rise * (ST.zA - z) / ST.run); }
      else { if (x > XM() - 0.25) return null; for (const y of ys.slice(0, -1)) c.push(y + ST.rise + ST.rise * (z - ST.zB) / ST.run); }
      let best = null;
      for (const h of c) if (Math.abs(h - g) < 0.45 && (best == null || Math.abs(h - g) < Math.abs(best - g))) best = h;
      return best;
    }
    // Through the lift's doorway, and into the car: only when the car is at your floor.
    if (x > W / 2 - 0.6 && x < W / 2 + 0.7 && Math.abs(z - EZ) < 0.55) {
      if (!onFloor) return null;
      if (!carAt(fl.y)) { aim = fl.y; return null; } // call it
      return fl.y;
    }
    if (inCar(x, z)) return onFloor && carAt(fl.y) ? fl.y : null;
    return null;
  }
  /** One walking step from `from` to `to`, at height g: slides along walls, climbs stairs, rides the lift. */
  function walkStep(from, to, g) {
    if (!floors.length) return null;
    if (riding) {
      const x = Math.max(W / 2 + 0.6, Math.min(W / 2 + 2.2, to.x)), z = Math.max(EZ - 0.7, Math.min(EZ + 0.7, to.z));
      walker = { x, z };
      return { x, z, ground: car.position.y };
    }
    // Walking near the lift's door calls the car to your floor.
    if (to.x > W / 2 - 3 && Math.abs(to.z - EZ) < 2.5 && Math.abs(nearFloor(g).y - g) < 0.35) aim = nearFloor(g).y;
    let r = null;
    for (const [x, z] of [[to.x, to.z], [to.x, from.z], [from.x, to.z]]) {
      const h = groundAt(x, z, g);
      if (h != null) { r = { x, z, ground: h }; break; }
    }
    if (!r) {
      // Not somewhere you can stand (just arrived in walk mode, say): step onto the nearest floor.
      if (groundAt(from.x, from.z, g) != null) r = { x: from.x, z: from.z, ground: g };
      else { const fl = nearFloor(g); r = { x: Math.max(-W / 2 + 0.5, Math.min(W / 2 - 0.5, to.x)), z: Math.max(-D / 2 + 0.7, Math.min(D / 2 - 0.3, to.z)), ground: fl.y }; }
    }
    walker = r;
    return r;
  }
  /** Page Up / Down while standing in the car: ride to the next floor. Returns the floor's name. */
  function liftRide(dir) {
    if (!walker || !inCar(walker.x, walker.z) || !car) return null;
    const i = floors.findIndex((f) => Math.abs(f.y - car.position.y) < 0.5);
    const f = floors[Math.max(0, Math.min(floors.length - 1, (i < 0 ? 1 : i) + dir))];
    if (!f || Math.abs(f.y - car.position.y) < 0.01) return null;
    aim = f.y;
    riding = true;
    return `${f.level} · ${f.name}`;
  }

  // ------------------------------------------------------------------ see-through walls
  // A wall between the camera and what it looks at (you, on foot), or one the camera comes close to,
  // fades to glass, and comes back when you move on. A unit is a wall (in pieces) and its windows;
  // its pieces get their own materials so one wall can fade alone.
  let fades = [];
  function fadeUnit(objs, hits) {
    const u = { mats: [], hits, k: 1, box: new THREE.Box3() };
    for (const o of objs) o.traverse((m) => {
      if (!m.isMesh) return;
      const own = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => x.clone());
      m.material = Array.isArray(m.material) ? own : own[0];
      for (const x of own) u.mats.push({ m: x, base: x.transparent ? x.opacity : 1 });
    });
    fades.push(u);
  }
  const ray = new THREE.Raycaster();
  const _eye = new THREE.Vector3(), _focus = new THREE.Vector3(), _dir = new THREE.Vector3();
  function seeThrough(dt) {
    if (!fades.length) return;
    _eye.copy(S.camera.position);
    const walking = S.walk.on;
    if (walking) { _focus.copy(S.walk.position); _focus.y = S.walk.ground + 1.3; } else _focus.copy(S.controls.target);
    _dir.subVectors(_eye, _focus);
    const len = _dir.length();
    const hit = new Set();
    if (len > 0.3 && !(walking && !S.walk.third)) {
      ray.set(_focus, _dir.normalize());
      ray.far = len;
      const meshes = fades.flatMap((u) => u.hits);
      for (const h of ray.intersectObjects(meshes, false)) hit.add(h.object);
    }
    for (const u of fades) {
      let near = u.hits.some((m) => hit.has(m));
      // Close to the camera (within a step or two), when looking at something nearby.
      if (!near && len < 40) for (const m of u.hits) { u.box.setFromObject(m); if (u.box.distanceToPoint(_eye) < 1.2) { near = true; break; } }
      const want = near ? 0.14 : 1;
      if (Math.abs(u.k - want) < 0.002) { if (u.k !== want) u.k = want; else continue; }
      u.k += (want - u.k) * (STILL ? 1 : Math.min(1, dt * 8));
      for (const { m, base } of u.mats) {
        const see = u.k < 0.995;
        const op = base * u.k;
        if (m.transparent !== (see || base < 1)) { m.transparent = see || base < 1; m.needsUpdate = true; }
        m.opacity = op;
        m.depthWrite = !see && base >= 1;
      }
    }
  }

  function rebuild(p) {
    fades = [];
    cutKey = '-';
    for (const f of floors) { unpick(f.g); dispose(f.g); }
    floors = [];
    W = p.width;
    const usable = { x0: -W / 2 + WALL + 0.2, x1: W / 2 - WALL - 0.2 };
    p.list.forEach((spec, i) => {
      const y = (i - 1) * STOREY;
      const g = new THREE.Group();
      g.position.y = y;
      g.name = `floor:${spec.level}`;
      root.add(g);
      const f = { ...spec, g, y, index: i };
      floors.push(f);
      shell(f, i);
      const ctx = {
        S, g, y, W, D, H, ...usable, tubeX: TUBE_X(), tubeZ: TUBE_Z,
        pick, unpick, label, snap: () => snap,
        floorPick: (t) => { if (f.finish) pick(f.finish, t); },
        setLights: (k) => f.setLights?.(k),
        pop: (pos, color) => pop(pos, color),
      };
      f.mod = spec.kind === 'machine' ? buildMachineFloor(ctx, spec.machine)
        : spec.kind === 'mail' ? buildMailFloor(ctx)
          : spec.kind === 'library' ? buildLibraryFloor(ctx)
            : spec.kind === 'lost' ? buildLostFloor(ctx)
              : spec.kind === 'lobby' ? buildLobbyFloor(ctx, { directory: () => [...floors].reverse().map((x) => ({ level: x.level, name: x.name })) })
                : buildRoof(ctx);
      // A callout outside the building, past the lift on the right: what this floor is.
      f.callout = label('', 'tw-floor', new THREE.Vector3(W / 2 + 4.2, H * 0.5, D / 2), spec.machine ? { type: 'machine', id: spec.machine.id } : { lost: { type: 'lost', id: '*' }, lobby: { type: 'bus', id: 'hub' }, mail: { type: 'queue', id: '*' }, library: { type: 'prs', id: '*' }, roof: { type: 'feed', id: 'fleet' } }[spec.kind]);
      f.callout.element.dataset.keep = '1'; // a column of their own: never faded for touching each other
      g.add(f.callout);
    });
    buildBase(floors[0].y - SLAB - 0.8);
    buildShaft();
    buildStairs();
  }

  /** What a floor is and how it is doing, for its callout and the floor picker. tone: bad, warn or ''. */
  function floorInfo(f, s) {
    const info = (name, sub, tone = '') => ({ y: f.y, level: f.level, name, sub, tone });
    if (f.kind === 'machine') {
      const ag = s.agents.filter((a) => (a.machine || a.host) === f.machine.id);
      const busy = ag.filter((a) => a.state === 'working' || a.state === 'thinking').length;
      const m = s.machines.find((v) => v.id === f.machine.id);
      return info(f.name, `${m?.online === false ? 'offline · ' : ''}${ag.length} at their desks · ${busy} busy`, m?.online === false ? 'warn' : '');
    }
    if (f.kind === 'library') return info('Library', `${s.prs.filter((p) => p.health !== 'lost').length} books on ${s.repos.length} shelves`);
    if (f.kind === 'mail') { const q = s.queue || {}; const run = (q.active || []).filter((a) => !a.stale).length + (q.slots || []).filter((x) => x.state === 'running').length; return info('Mail room', `${run} at the table · ${(q.slots || []).filter((x) => x.state === 'queued').length} waiting`); }
    if (f.kind === 'lobby') { const c = (s.alarms || []).filter((a) => a.severity === 'critical').length; return info('Lobby', `${c ? `${c} critical alarm${c === 1 ? '' : 's'} · ` : ''}${(s.alarms || []).length} on the fire panel`, c ? 'bad' : ''); }
    if (f.kind === 'lost') { const n = s.prs.filter((p) => p.health === 'lost').length; return info('Lost & found', `${n} unclaimed PR${n === 1 ? '' : 's'}`, n ? 'warn' : ''); }
    const al = (s.fleet || []).filter((x) => !x.archived && x.alerts?.total).length;
    return info('Roof', `${(s.fleet || []).filter((x) => !x.archived).length} antennas · the fleet${al ? ` · ${al} with alerts` : ''}`, al ? 'warn' : '');
  }
  const calloutHtml = (i) => `<b>${esc(i.level)}</b> ${esc(i.name)}<small>${esc(i.sub)}</small>`;

  // ------------------------------------------------------------------ live
  function update(s) {
    if (!s) return;
    snap = s;
    const p = plan(s);
    if (p.sig !== planSig) { planSig = p.sig; rebuild(p); }
    labelKey = ''; // new labels may have come: re-apply the walking filter
    for (const f of floors) {
      f.mod.update(s);
      f.info = floorInfo(f, s);
      f.callout.element.innerHTML = calloutHtml(f.info);
      f.callout.element.classList.toggle('bad', f.info.tone === 'bad');
    }
  }

  // Effects: a glow that rises and fades (a screen flash, a bell), and capsules in the tube.
  function pop(pos, color = 0x9fd8ff) {
    if (fxList.length > 40) return;
    const s = halo(color, 0.9, 0.9);
    s.position.copy(pos);
    root.add(s);
    fxList.push({ s, t: 0 });
  }
  const floorOfHost = (h) => floors.find((f) => f.machine && (f.machine.id === h || f.machine.name === h));
  function event(e) {
    if (e.channel === 'bus' && capsule) {
      const fromF = floorOfHost(e.fromHost) || floors[1];
      const toAgent = e.to && snap?.agents.find((a) => a.name === e.to || String(e.to).startsWith(`${a.name}@`));
      const toF = floorOfHost(e.toHost) || (toAgent && floorOfHost(toAgent.machine || toAgent.host)) || floors[1];
      rides.push({ from: fromF.y + 1.2, to: toF.y + 1.2, t: 0 });
    }
    for (const f of floors) f.mod.event?.(e);
  }

  // Labels inside a floor show only for the floor you are on or looking at: from the whole building
  // the callouts (and the floor picker) say what each floor is, and the rest would be noise.
  let labelKey = '';
  function labelsFor(ground) {
    const key = ground == null ? 'none' : ground.toFixed(1);
    if (key === labelKey) return;
    labelKey = key;
    for (const f of floors) {
      const on = ground != null && Math.abs(f.y - ground) < 0.5;
      f.g.traverse((o) => { if (o.isCSS2DObject && o !== f.callout) { o.visible = on; o.element.style.display = on ? '' : 'none'; } });
    }
    for (const { lv, y } of levelLabels) { const on = S.walk.on && Math.abs(y - ground) < 0.5; lv.visible = on; lv.element.style.display = on ? '' : 'none'; }
  }
  // The floor callouts stand in one column: each is anchored past the lift, but perspective puts the
  // anchors at different distances across the screen, so every callout is pushed right to line up
  // with the one farthest right, left edges in a line.
  const _p = new THREE.Vector3();
  function alignCallouts() {
    const xs = [];
    let max = -Infinity;
    for (const f of floors) {
      if (!f.callout || !f.callout.visible) { xs.push(null); continue; }
      f.callout.getWorldPosition(_p).project(S.camera);
      const x = (_p.x + 1) / 2 * innerWidth;
      xs.push(x);
      if (x > max) max = x;
    }
    floors.forEach((f, i) => {
      if (xs[i] == null) return;
      // The label renderer centres a label on its anchor: half its width more puts its left edge there.
      const m = `${Math.round(max - xs[i] + f.callout.element.offsetWidth / 2)}px`;
      if (f.callout.element.style.marginLeft !== m) f.callout.element.style.marginLeft = m;
    });
  }

  // The cutaway: looking at one floor, everything above it is lifted off, like the top of a dollhouse,
  // so you see down into the room. The floors above are hidden (their lights stay, so no shader
  // rebuilds) and a clipping plane trims the shared stair tower and lift shaft at the same height.
  // It follows the floor you are looking at until you go home; on foot, seen from behind, it follows you.
  let section = false;
  let cutKey = '';
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 0);
  function cutAt() {
    if (!floors.length) return null;
    if (S.walk.on) return S.walk.third ? floorFor({ y: S.walk.ground + 0.3 }) : null;
    return section ? floorFor(S.controls.target) : null;
  }
  function applyCut() {
    const f = cutAt();
    const top = f && f !== floors[floors.length - 1] ? f : null;
    const key = top ? top.level : '';
    if (key === cutKey) return;
    cutKey = key;
    for (const x of floors) {
      const on = !top || x.y <= top.y + 0.5;
      for (const c of x.g.children) if (!c.isLight) c.visible = on;
    }
    clip.constant = top ? top.y + H - 0.02 : 0;
    S.renderer.clippingPlanes = top ? [clip] : [];
    for (const fn of cutListeners) fn(top ? top.y : null);
  }
  const cutListeners = new Set();
  function tick(dt, t) {
    applyCut();
    alignCallouts();
    { const f = S.walk.on ? floorFor({ y: S.walk.ground + 0.3 }) : section ? floorFor(S.controls.target) : null; labelsFor(f ? f.y : null); }
    seeThrough(dt);
    for (const f of floors) f.mod.tick?.(dt, t);
    // The elevator: runs to where you look, otherwise wanders between floors.
    if (car) {
      if (t > carNext && floors.length) { carNext = t + 9; if (aim == null && !S.walk.on) carTo = floors[1 + Math.floor(Math.random() * (floors.length - 2))].y; }
      if (aim != null) carTo = aim;
      const dy = carTo - car.position.y;
      car.position.y += STILL ? dy : Math.sign(dy) * Math.min(Math.abs(dy), dt * 2.4);
      if (riding && Math.abs(carTo - car.position.y) < 1e-4) riding = false;
      if (car.userData.rider) car.userData.rider.visible = !(S.walk.on && walker && inCar(walker.x, walker.z));
    }
    // Tube capsules.
    if (capsule) {
      const r = rides[0];
      capsule.visible = !!r;
      if (r) {
        r.t += dt / Math.max(0.6, Math.abs(r.to - r.from) / 9);
        const k = Math.min(1, r.t);
        capsule.position.y = r.from + (r.to - r.from) * (k * k * (3 - 2 * k));
        if (k >= 1) { rides.shift(); pop(capsule.position.clone().add(new THREE.Vector3(0, 0.3, 0.3)), 0x9fd8ff); }
      }
    }
    for (const fx of fxList) { fx.t += dt; fx.s.position.y += dt * 0.8; fx.s.material.opacity = Math.max(0, 0.9 * (1 - fx.t / 1.6)); }
    fxList = fxList.filter((fx) => { if (fx.t < 1.6) return true; root.remove(fx.s); fx.s.material.dispose(); return false; });
  }

  // ------------------------------------------------------------------ the stage contract
  let aim = null;
  function floorFor(pos) {
    let best = floors[1];
    for (const f of floors) if (pos.y >= f.y - 0.5) best = f;
    return best;
  }
  function locate(target) {
    if (!target) return null;
    let t = target;
    if (t.type === 'agents' || t.type === 'subs' || t.type === 'machines') t = { type: 'machine', id: snap?.host };
    if (t.type === 'machine') { const f = floors.find((x) => x.machine?.id === t.id) || floors.find((x) => x.kind === 'machine'); if (f) return { pos: new THREE.Vector3(0, f.y + 1.2, 0), size: W * 0.75, floorY: f.y }; }
    for (const f of floors) {
      const loc = f.mod.locate?.(t);
      if (loc) return { ...loc, floorY: f.y };
    }
    return null;
  }

  const env = { bg: 0x24343c, fog: 0x24343c, near: 200, far: 600, exposure: 1.05,
    hemi: { sky: 0xe8eef0, ground: 0x4a4038, i: 1.25 }, key: { c: 0xfff0dc, i: 1.1 }, fill: { c: 0x9ab8c8, i: 0.4 } };

  return {
    root, env,
    get floors() { return floors; },
    set onSelect(f) { onSelect = f; },
    update, tick, event, locate,
    attach() { S.scene.add(root); for (const o of picks) S.pickables.add(o); },
    detach() {
      S.renderer.clippingPlanes = []; cutKey = '';
      // Labels are page elements: the label renderer stops visiting them once the tower leaves the
      // scene, so hide them here or they stay on screen over the next view.
      root.traverse((o) => { if (o.isCSS2DObject) o.element.style.display = 'none'; });
      S.scene.remove(root); for (const o of picks) S.pickables.delete(o); },
    /** Called when the camera is sent somewhere: the elevator goes to that floor. */
    focus(target) { const l = locate(target); aim = l ? l.floorY : null; if (l) section = true; },
    /** The cutaway: on (from the floor you look at) or off (the whole building). */
    setSection(on) { section = !!on; },
    get section() { return section; },
    /** The floor the camera is looking at, or null for the whole building. */
    current() { const f = section && !S.walk.on ? floorFor(S.controls.target) : S.walk.on ? floorFor({ y: S.walk.ground + 0.3 }) : null; return f ? f.y : null; },
    /** The floors, top down, for the floor picker. */
    directory() { return [...floors].reverse().map((f) => f.info || { y: f.y, level: f.level, name: f.name, sub: '', tone: '' }); },
    onCut(fn) { cutListeners.add(fn); return () => cutListeners.delete(fn); },
    /** The box to frame: the building and its callouts. */
    bounds() { const top = floors.length ? floors[floors.length - 1].y + 4.5 : 20, bottom = floors.length ? floors[0].y - 1.5 : -4; return new THREE.Box3(new THREE.Vector3(-W / 2 - ST.w - 1, bottom, -D / 2), new THREE.Vector3(W / 2 + 9, top, D / 2)); },
    floorBounds(y) { return new THREE.Box3(new THREE.Vector3(-W / 2 + 0.3, y, -D / 2 + 0.5), new THREE.Vector3(W / 2 - 0.3, y + 2.2, D / 2)); },
    setDay(day) { paintSky(day); },
    /** Where walking starts and which floor a point is on (for the walk camera). */
    floorAt(pos) { return floorFor(pos).y; },
    floorStep(y, dir) {
      section = true;
      const i = floors.findIndex((f) => Math.abs(f.y - y) < 0.5);
      const f = floors[Math.max(0, Math.min(floors.length - 1, (i < 0 ? 1 : i) + dir))];
      aim = f.y;
      return f.y;
    },
    floorName(y) { const f = floors.find((x) => Math.abs(x.y - y) < 0.5); return f ? `${f.level} · ${f.name}` : ''; },
    walkStep, liftRide,
    walkBounds() { return { minX: -W / 2 + 0.5, maxX: W / 2 - 0.5, minZ: -D / 2 + 0.6, maxZ: D / 2 + 1.5 }; },
    /** Home: the whole building, from the front and a little to the left, the way a diorama is shown. */
    home() {
      const top = floors.length ? floors[floors.length - 1].y + 3 : 20;
      const bottom = floors.length ? floors[0].y - 1 : -4;
      const h = top - bottom;
      // From the front-right corner and a little above, like the model on a shelf.
      return { target: new THREE.Vector3(1, bottom + h * 0.5, 0), size: Math.max(W * 1.1, h * 1.1), azimuth: 0.45, height: 0.32 };
    },
    avatar: (person) => makeVisitor(person),
    dispose() {
      this.detach();
      for (const f of floors) { unpick(f.g); dispose(f.g); }
      floors = []; planSig = '';
    },
  };
}
