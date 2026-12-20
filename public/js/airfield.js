// The islands' airport. A PR is a suitcase; a repo's PRs ride its baggage carousel at the GitHub
// terminal; commits come down the conveyors from the workcells as bags. A release train is an
// airliner: trains waiting their turn board at the terminal's gates, the batch in the gate taxis out and
// holds short of the runway, and when a gate or a deploy goes through it rolls down the runway and climbs out east,
// leaving a contrail for the rest of the day. A red gate is towed to a remote stand by the hangar,
// the bag (PR) that broke it glowing red on its side. A lease past its time holds the hold point
// with its engines off and amber hazard lights. The release bus is the control tower.
//
// Everything here is built in world coordinates from layout.airfield.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { glowTexture, lightPools, steam } from './decor.js';

const TAIL = { gate: 0xf5b324, deploy: 0x2f6fd8, other: 0x8b93a3 };
const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.15, ...o });
const box = (w, h, d, m) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.castShadow = true; b.receiveShadow = true; return b; };
const prsOf = (s) => (Array.isArray(s.prs) ? s.prs : String(s.prs || '').match(/\d+/g)?.map(Number) || []);
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`; };
const sprite = (color, scale, opacity = 1) => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity }));
  s.scale.setScalar(scale); s.raycast = () => {};
  return s;
};
// Heading: the models' noses point +x; rotation.y = yaw turns +x toward -z.
const YAW = { east: 0, south: Math.PI / 2, west: Math.PI, north: -Math.PI / 2 };

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function canvasSign(w, h, pw, ph) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  return { canvas, tex, mesh, sig: '' };
}
/** Tint a geometry's vertices (for vertexColors), so one instanced mesh can have darker parts. */
function tint(geo, k) {
  const n = geo.attributes.position.count, c = new Float32Array(n * 3).fill(k);
  geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return geo;
}

// ------------------------------------------------------------------------------------- suitcase
/** A hard-shell roller suitcase, standing, base on y=0: shell, grooves, pull handle, wheels. */
export function suitcaseGeometry() {
  const parts = [];
  const add = (g, x, y, z, k) => { g.translate(x, y, z); parts.push(tint(g, k)); };
  add(new THREE.BoxGeometry(0.5, 0.64, 0.28), 0, 0.37, 0, 1);
  for (const x of [-0.13, 0, 0.13]) add(new THREE.BoxGeometry(0.035, 0.58, 0.3), x, 0.37, 0, 0.8);
  add(new THREE.BoxGeometry(0.52, 0.04, 0.3), 0, 0.37, 0, 0.55);                 // the zip line
  for (const x of [-0.11, 0.11]) add(new THREE.BoxGeometry(0.025, 0.2, 0.025), x, 0.79, -0.06, 0.25);
  add(new THREE.BoxGeometry(0.28, 0.045, 0.05), 0, 0.9, -0.06, 0.2);              // the grip
  add(new THREE.BoxGeometry(0.16, 0.035, 0.05), 0, 0.705, 0.08, 0.25);            // the carry handle
  for (const x of [-0.2, 0.2]) for (const z of [-0.1, 0.1]) add(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 10).rotateZ(Math.PI / 2), x, 0.04, z, 0.12);
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
  g.computeBoundingSphere();
  return g;
}
/** The same suitcase lying on its back, as bags lie when stacked: base on y=0, centred in x and z,
 *  its length along z (handle toward -z). About 0.5 wide, 0.3 high and 0.9 long. */
export function lyingSuitcaseGeometry() {
  const g = suitcaseGeometry().rotateX(-Math.PI / 2);
  g.computeBoundingBox(); const b = g.boundingBox;
  g.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  g.computeBoundingSphere(); g.userData.shared = true;
  return g;
}
export const suitcaseMaterial = (o = {}) => new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.38, metalness: 0.12, ...o });

// ------------------------------------------------------------------------------------- airliner
// The airliner's geometry is built once and shared by every plane (marked userData.shared so a
// relay or a finished flight never disposes it); paint and lights differ per plane.
const LEN = 10, R = 0.72;
// Fuselage radius and centre-line height along its length, x from the tail (0) to the nose (LEN).
function fusR(x) {
  if (x <= 0) return 0.05;
  if (x < 3.1) return 0.07 + (R - 0.07) * Math.pow(Math.sin((x / 3.1) * Math.PI / 2), 1.25);
  if (x < 8.15) return R;
  const t = Math.min(1, (x - 8.15) / (LEN - 8.15));
  return R * Math.pow(Math.max(0, 1 - Math.pow(t, 2.3)), 0.5);
}
function fusDy(x) {
  if (x < 3.1) return Math.pow((3.1 - x) / 3.1, 1.6) * 0.48;          // the tail cone sweeps up
  if (x > 8.15) return -Math.pow((x - 8.15) / (LEN - 8.15), 2) * 0.16; // the nose droops a little
  return 0;
}
let planeKit = null;
function kit() {
  if (planeKit) return planeKit;
  const shared = (g) => { g.userData.shared = true; return g; };
  // Fuselage: rings evenly spaced along x, so the texture's v runs with the length.
  const N = 96, S = 40, pos = [], uv = [], idx = [];
  for (let j = 0; j <= N; j++) {
    const x = (j / N) * LEN, r = j === N ? 0 : fusR(x), dy = fusDy(x);
    for (let i = 0; i <= S; i++) {
      const u = i / S, a = u * Math.PI * 2;
      pos.push(x - LEN / 2, dy + Math.sin(a) * r * 1.04, Math.cos(a) * r);
      uv.push(u, j / N);
    }
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < S; i++) { const a = j * (S + 1) + i, b = a + S + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); } // wound so the faces point outward
  const fus = new THREE.BufferGeometry();
  fus.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  fus.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  fus.setIndex(idx); fus.computeVertexNormals();
  // A tapered, swept wing with a rounded leading edge: thickness falls off toward the tip.
  const taper = (g, span, t0, t1) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const s = Math.min(1, Math.abs(p.getZ(i)) / span); p.setY(i, p.getY(i) * (t0 + (t1 - t0) * s)); }
    g.computeVertexNormals(); return g;
  };
  const wingS = new THREE.Shape(); wingS.moveTo(1.75, 0); wingS.lineTo(-1.05, 0); wingS.lineTo(-2.45, 5.0); wingS.lineTo(-1.6, 5.0); wingS.closePath();
  const wing = taper(new THREE.ExtrudeGeometry(wingS, { depth: 0.1, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.06, bevelSegments: 4, curveSegments: 4 }).rotateX(Math.PI / 2).translate(0, 0.05, 0), 5, 1, 0.35);
  const wlS = new THREE.Shape(); wlS.moveTo(0, 0); wlS.lineTo(0.85, 0); wlS.quadraticCurveTo(0.45, 0.35, 0.2, 0.95); wlS.lineTo(-0.05, 0.95); wlS.quadraticCurveTo(0.05, 0.4, 0, 0);
  const winglet = new THREE.ExtrudeGeometry(wlS, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2 });
  const tpS = new THREE.Shape(); tpS.moveTo(0.25, 0); tpS.lineTo(-1.05, 0); tpS.lineTo(-1.65, 2.05); tpS.lineTo(-1.1, 2.05); tpS.closePath();
  const tail = taper(new THREE.ExtrudeGeometry(tpS, { depth: 0.05, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3 }).rotateX(Math.PI / 2), 2.05, 1, 0.45);
  const finS = new THREE.Shape(); finS.moveTo(-2.7, 0); finS.quadraticCurveTo(-3.3, 0.18, -3.7, 0.55); finS.lineTo(-4.55, 2.45); finS.lineTo(-5.15, 2.45); finS.lineTo(-5.0, 0); finS.closePath();
  const fin = new THREE.ExtrudeGeometry(finS, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 3 }).translate(0, 0, -0.03);
  { const p = fin.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1 - 0.5 * Math.min(1, p.getY(i) / 2.45))); fin.computeVertexNormals(); }
  // High-bypass nacelle: a lip, a fat cowl, a tapering core with its exhaust cone, along +x.
  const nacProf = [[0.3, 0.95], [0.36, 0.9], [0.39, 0.75], [0.39, 0.2], [0.35, -0.35], [0.27, -0.55], [0.25, -0.6], [0.2, -0.75], [0.08, -0.98], [0, -1.0]].map(([r, y]) => new THREE.Vector2(r, y));
  const nacelle = new THREE.LatheGeometry(nacProf, 32).rotateZ(-Math.PI / 2);
  const inlet = new THREE.CylinderGeometry(0.3, 0.3, 0.12, 32, 1, true).rotateZ(Math.PI / 2).translate(0.85, 0, 0);
  const fanDisc = new THREE.CircleGeometry(0.3, 32).rotateY(Math.PI / 2).translate(0.8, 0, 0);
  const spinner = new THREE.ConeGeometry(0.1, 0.22, 20).rotateZ(-Math.PI / 2).translate(0.9, 0, 0);
  const blades = []; for (let k = 0; k < 18; k++) { const b = new THREE.BoxGeometry(0.012, 0.2, 0.05).translate(0, 0.17, 0); b.rotateY(0.5); b.rotateX((k / 18) * Math.PI * 2); b.translate(0.81, 0, 0); blades.push(b); }
  const fan = mergeGeometries(blades);
  const pylon = new THREE.ExtrudeGeometry((() => { const s = new THREE.Shape(); s.moveTo(-0.7, 0); s.lineTo(0.55, 0); s.lineTo(0.1, 0.42); s.lineTo(-0.95, 0.42); s.closePath(); return s; })(), { depth: 0.08, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.02, bevelSegments: 2 }).translate(0, 0, -0.04);
  // Wing-to-body fairing and the flap-track fairings under each wing.
  const fairing = new THREE.SphereGeometry(1, 28, 14).scale(2.1, 0.42, 0.82);
  const track = new THREE.CapsuleGeometry(0.06, 0.7, 4, 10).rotateZ(Math.PI / 2);
  // Gear: oleo legs, a two-wheel nose gear and four-wheel bogies.
  const tyre = new THREE.CylinderGeometry(0.2, 0.2, 0.13, 18).rotateX(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.11, 0.11, 0.14, 14).rotateX(Math.PI / 2);
  for (const g of [fus, wing, winglet, tail, fin, nacelle, inlet, fanDisc, spinner, fan, pylon, fairing, track, tyre, hub]) shared(g);
  planeKit = { fus, wing, winglet, tail, fin, nacelle, inlet, fanDisc, spinner, fan, pylon, fairing, track, tyre, hub, skins: new Map() };
  return planeKit;
}
// The fuselage's paint, one per batch colour: grey belly, a cheatline in the livery colour, windows,
// doors and the cockpit glazing. u runs round the body (0 starboard side, .25 top, .5 port, .75
// belly), v from the tail (0) to the nose (1). Its emissive twin lights the cabin windows.
function skin(kind, lit) {
  const k = kit(), key = `${kind}:${lit}`;
  if (k.skins.has(key)) return k.skins.get(key);
  const W = 1024, H = 2048, col = '#' + (TAIL[kind] || TAIL.other).toString(16).padStart(6, '0');
  const at = (v) => (1 - v) * H;                       // canvas row of a point v along the body
  const uOf = (s) => Math.asin(Math.max(-1, Math.min(1, s))) / (Math.PI * 2); // u of a height on the starboard side
  const band = (x, s0, s1, v0, v1, fill) => {          // a band between heights s0..s1 (of the radius), on both sides
    x.fillStyle = fill;
    for (const side of [0, 0.5]) {
      let a = uOf(s0), b = uOf(s1);
      if (side) { a = 0.5 - a; b = 0.5 - b; }
      const u0 = Math.min(a, b), u1 = Math.max(a, b);
      x.fillRect(((u0 + 1) % 1) * W, at(v1), (u1 - u0) * W, at(v0) - at(v1));
    }
  };
  const windows = (x, fill) => {
    for (let xx = 2.75; xx < 8.0; xx += 0.165) {
      if (Math.abs(xx - 5.45) < 0.25) continue; // the overwing exits
      band(x, 0.2, 0.36, xx / LEN, (xx + 0.085) / LEN, fill);
    }
  };
  const map = canvasTex(W, H, (x) => {
    x.fillStyle = '#f5f7f9'; x.fillRect(0, 0, W, H);
    // Belly: soft grey under the waterline.
    x.fillStyle = '#c9ced5'; x.fillRect(0.75 * W - 0.17 * W, 0, 0.34 * W, H);
    // The cheatline in the batch colour, and a thin pinstripe above it.
    band(x, -0.08, 0.1, 0.28, 0.86, col);
    band(x, 0.12, 0.15, 0.3, 0.84, col);
    windows(x, '#1c2633');
    // Doors: outlines fore and aft and over the wing.
    x.strokeStyle = 'rgba(60,70,82,0.7)'; x.lineWidth = 3;
    for (const [xa, xb] of [[8.0, 8.2], [2.85, 3.05]]) for (const side of [0, 0.5]) { const u0 = side ? 0.5 - uOf(0.55) : uOf(-0.35), u1 = side ? 0.5 - uOf(-0.35) : uOf(0.55); x.strokeRect(Math.min(u0, u1) * W, at(xb / LEN), Math.abs(u1 - u0) * W, at(xa / LEN) - at(xb / LEN)); }
    // Cockpit glazing, laid out as seen from the front, like a 737: a level band of two wide front
    // panes either side of a centre post, an angled side pane each side whose top slopes down and
    // bottom rises outward, and two small eyebrow windows above. Each corner is [degrees round from
    // the crown, height above the body's axis as a fraction of its radius]; noseAt solves where on
    // the curved nose that point lies, so the band stays level however the nose curves.
    const noseAt = (deg, h) => {
      const c = Math.cos(deg * Math.PI / 180) * 1.04, f = (xx) => fusR(xx) * c + fusDy(xx) - h * R;
      let lo = 8.15, hi = LEN;
      if (f(lo) < 0) return lo;
      for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
      return lo;
    };
    const PANES = [
      { pts: [[2, 0.5], [27, 0.5], [27, 0.69], [2, 0.69]], wiper: true },
      { pts: [[30, 0.5], [43, 0.52], [43, 0.63], [30, 0.69]] },
      { pts: [[9, 0.8], [21, 0.79], [21, 0.86], [9, 0.87]], small: true },
    ];
    const toXY = (deg, h, port) => [(0.25 + (port ? 1 : -1) * deg / 360) * W, at(noseAt(deg, h) / LEN)];
    // An edge between two corners, sampled so it follows the nose's curve.
    const edge = (a, b, port, out) => { for (let k = 0; k < 10; k++) { const t = k / 10; out.push(toXY(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, port)); } };
    for (const port of [false, true]) for (const pane of PANES) {
      const pts = [];
      pane.pts.forEach((c, k) => edge(c, pane.pts[(k + 1) % pane.pts.length], port, pts));
      const path = () => { x.beginPath(); pts.forEach(([px, py], k) => (k ? x.lineTo(px, py) : x.moveTo(px, py))); x.closePath(); };
      const ys = pts.map((q) => q[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
      path(); x.lineJoin = 'round'; x.strokeStyle = '#6b727c'; x.lineWidth = pane.small ? 3 : 5; x.stroke();
      // Glass: near black, lighter toward the sill (rows run nose-ward as the band drops).
      const gl = x.createLinearGradient(0, y0, 0, y1);
      gl.addColorStop(0, '#0a0e14'); gl.addColorStop(0.6, '#141e2a'); gl.addColorStop(1, '#25344a');
      path(); x.fillStyle = gl; x.fill();
      // A band of reflected sky across the glass.
      x.save(); path(); x.clip();
      const xs = pts.map((q) => q[0]), xa = Math.min(...xs), xb = Math.max(...xs);
      const sh = x.createLinearGradient(xa, y1, xb, y0);
      sh.addColorStop(0.3, 'rgba(190,220,255,0)'); sh.addColorStop(0.48, 'rgba(190,220,255,0.24)'); sh.addColorStop(0.62, 'rgba(190,220,255,0)');
      x.fillStyle = sh; x.fillRect(xa, y0, xb - xa, y1 - y0);
      x.restore();
      if (pane.wiper) { x.strokeStyle = '#30343b'; x.lineWidth = 3; x.beginPath(); x.moveTo(...toXY(6, 0.52, port)); x.lineTo(...toXY(22, 0.53, port)); x.stroke(); }
    }
    // The tail cone in the batch colour, swept back from the fin.
    x.fillStyle = col; x.fillRect(0, at(0.2), W, at(0) - at(0.2));
  });
  const glow = canvasTex(W, H, (x) => { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); if (lit) windows(x, '#ffcf8a'); });
  const s = { map, glow }; k.skins.set(key, s);
  return s;
}

/**
 * A twin-engine airliner, nose +x, wheels on y=0, about 10 long and 10 across. Its tail is the
 * batch's colour (amber a gate, blue a deploy); a row of roundels down each side is one per PR,
 * red if that PR broke the gate, green if it merged. Origin under the wing.
 */
export function makePlane({ prs = [], red = [], merged = [], kind = 'gate', lit = true, tag = (m) => m, pick }) {
  const K = kit(), sk = skin(kind, lit);
  const g = new THREE.Group();
  const body = new THREE.Group(); g.add(body); // pitches on take-off
  const tailC = TAIL[kind] || TAIL.other;
  const paint = new THREE.MeshPhysicalMaterial({ color: lit ? 0xffffff : 0xc4c8ce, map: sk.map, emissive: 0xffffff, emissiveMap: sk.glow, emissiveIntensity: lit ? 0.55 : 0, roughness: 0.28, metalness: 0.05, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const white = new THREE.MeshPhysicalMaterial({ color: lit ? 0xf2f4f6 : 0xbcc0c6, roughness: 0.3, metalness: 0.08, clearcoat: 0.6, clearcoatRoughness: 0.2 });
  const livery = new THREE.MeshPhysicalMaterial({ color: tailC, roughness: 0.3, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.15 });
  const metal = std(0xb7bec7, { metalness: 0.85, roughness: 0.28, side: THREE.DoubleSide });
  const dark = std(0x16191e, { roughness: 0.5, metalness: 0.4 });
  const tyreM = std(0x15171a, { roughness: 0.9 });
  const add = (geo, m, x = 0, y = 0, z = 0, o = {}) => { const me = new THREE.Mesh(geo, m); me.position.set(x, y, z); me.castShadow = o.shadow ?? true; body.add(me); return me; };
  const Y = 1.3; // the fuselage's axis above the ground
  tag(add(K.fus, paint, 0, Y, 0));
  tag(add(K.fairing, white, 0.15, Y - 0.42, 0));
  // Wings, a little dihedral, with blended winglets in the livery colour and flap-track fairings.
  for (const s of [-1, 1]) {
    const w = tag(add(K.wing, white, 0, Y - 0.42, 0)); w.scale.z = s; w.rotation.x = s * -0.08;
    const wl = add(K.winglet, livery, -2.35, Y - 0.42 + 0.42, s * 5.03); wl.rotation.x = s * -0.25; wl.scale.z = s;
    for (const zz of [1.2, 2.6, 3.7]) add(K.track, white, -1.25 - zz * 0.2, Y - 0.5 + zz * 0.035, s * zz);
    // Engine under the wing on its pylon: nacelle, inlet, fan, spinner.
    const ex = 1.05, ey = Y - 0.98, ez = s * 1.95;
    add(K.nacelle, metal, ex, ey, ez);
    add(K.inlet, dark, ex, ey, ez, { shadow: false });
    add(K.fanDisc, dark, ex, ey, ez, { shadow: false });
    add(K.fan, std(0x444b55, { metalness: 0.9, roughness: 0.3 }), ex, ey, ez, { shadow: false });
    add(K.spinner, std(0xdfe3e8, { metalness: 0.9, roughness: 0.2 }), ex, ey, ez, { shadow: false });
    add(K.pylon, white, ex - 0.1, ey + 0.28, ez);
  }
  // Tailplane, and the fin in the batch colour.
  for (const s of [-1, 1]) { const t = add(K.tail, white, -3.6, Y + 0.38, 0); t.scale.z = s; t.rotation.x = s * -0.1; }
  const finM = tag(add(K.fin, livery, 0, Y + 0.48, 0));
  void finM;
  // One roundel per PR down each side, above the windows.
  const n = Math.min(10, prs.length), redS = new Set(red), mergedS = new Set(merged);
  const roundels = [];
  for (let i = 0; i < n; i++) {
    const pr = prs[i];
    const col = redS.has(pr) ? 0xff3b2f : mergedS.has(pr) ? 0x3ccf6e : 0x55606e;
    const hot = redS.has(pr) || mergedS.has(pr);
    const m = std(col, { emissive: hot ? col : 0x000000, emissiveIntensity: hot ? 0.9 : 0, roughness: 0.4 });
    for (const s of [-1, 1]) {
      const r = new THREE.Mesh(new THREE.CircleGeometry(0.12, 18), m);
      r.position.set(-2.0 + i * 0.34, Y + 0.5 * R * 1.04 + 0.005, s * (0.866 * R + 0.012)); r.rotation.set(-s * Math.PI / 6, s > 0 ? 0 : Math.PI, 0); body.add(r);
    }
    if (redS.has(pr)) roundels.push(m);
  }
  // Landing gear (hidden once airborne): a twin-wheel nose leg and two four-wheel bogies.
  const gear = new THREE.Group(); body.add(gear);
  const strut = std(0xc9ced4, { metalness: 0.8, roughness: 0.3 });
  const leg = (x, z, h) => { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, h, 10), strut); l.position.set(x, 0.2 + h / 2, z); l.castShadow = true; gear.add(l); };
  const wheel = (x, z) => { for (const [geo, m] of [[K.tyre, tyreM], [K.hub, strut]]) { const w = new THREE.Mesh(geo, m); w.position.set(x, 0.2, z); w.castShadow = true; gear.add(w); } };
  leg(3.55, 0, Y - 0.55); for (const dz of [-0.09, 0.09]) wheel(3.55, dz);
  for (const s of [-1, 1]) {
    const z = s * 0.95; leg(-0.25, z, Y - 0.62);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.06, 0.06), strut); beam.position.set(-0.25, 0.22, z); gear.add(beam);
    for (const dx of [-0.26, 0.26]) for (const dz of [-0.11, 0.11]) wheel(-0.25 + dx, z + dz);
  }
  // Lights: red to port (left, -z), green to starboard, white strobes, a red beacon on the spine.
  const navR = sprite(0xff3b2f, 0.9), navG = sprite(0x3cff6e, 0.9), strobeL = sprite(0xffffff, 1.6, 0), strobeR = sprite(0xffffff, 1.6, 0), strobeT = sprite(0xffffff, 1.2, 0), beacon = sprite(0xff2a1a, 1.3, 0);
  navR.position.set(-2.45, Y - 0.2, -5.1); navG.position.set(-2.45, Y - 0.2, 5.1);
  strobeL.position.copy(navR.position); strobeR.position.copy(navG.position);
  strobeT.position.set(-4.95, Y + 0.5, 0); beacon.position.set(0.5, Y + 0.8, 0);
  const landing = sprite(0xfff4d8, 2.4, 0); landing.position.set(4.95, Y - 0.45, 0);
  body.add(navR, navG, strobeL, strobeR, strobeT, beacon, landing);
  const engines = [-1, 1].map((s) => { const e = sprite(0xffa860, 1.1, 0); e.position.set(0.0, Y - 0.98, s * 1.95); body.add(e); return e; });
  if (!lit) { navR.visible = navG.visible = false; }
  g.userData = { body, gear, roundels, strobes: [strobeL, strobeR, strobeT], beacon, landing, engines, pick, Y };
  return g;
}

// ------------------------------------------------------------------------------------- carousel
/** An oval ring of geometry with angular UVs (u runs round the ring), for a slat texture that moves. */
function ovalRing(a, b, w, yIn, yOut, segs = 96, rep = 24) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = (i / segs) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pos.push((a - w / 2) * c, yIn, (b - w / 2) * s, (a + w / 2) * c, yOut, (b + w / 2) * s);
    uv.push((i / segs) * rep, 0, (i / segs) * rep, 1);
    if (i < segs) { const k = i * 2; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
let slatTex = null;
const slats = () => slatTex ??= (() => {
  const t = canvasTex(64, 32, (x, w, h) => {
    const gr = x.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#2a2f37'); gr.addColorStop(0.85, '#3d444f'); gr.addColorStop(1, '#14171c');
    x.fillStyle = gr; x.fillRect(0, 0, w, h);
    x.fillStyle = 'rgba(255,255,255,0.08)'; x.fillRect(0, 0, w, 3);
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
})();
/**
 * A baggage-claim carousel at (x, z): a sloped ring of overlapping plates round a stainless island,
 * an outer kerb, and a hood over the chute where the conveyor drops bags on. Returns the group, the
 * oval the bags ride (a, b), and its plate texture to scroll.
 */
export function makeCarousel(x, z, a, b) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const tex = slats().clone(); tex.needsUpdate = true;
  const W = 1.05;
  const plates = new THREE.Mesh(ovalRing(a, b, W, 0.72, 0.5), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.55 }));
  plates.receiveShadow = true; g.add(plates);
  const kerb = new THREE.Mesh(ovalRing(a + W / 2 + 0.08, b + W / 2 + 0.08, 0.16, 0.56, 0.56), std(0xe4e8ec, { metalness: 0.3, roughness: 0.3 }));
  g.add(kerb);
  const skirt = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.5, 64, 1, true).scale(a + W / 2 + 0.12, 1, b + W / 2 + 0.12).translate(0, 0.25, 0), std(0x8d949e, { metalness: 0.3, roughness: 0.4, side: THREE.DoubleSide }));
  g.add(skirt);
  const island = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.82, 48).scale(a - W / 2, 1, b - W / 2).translate(0, 0.41, 0), std(0xd9dde2, { metalness: 0.3, roughness: 0.25 }));
  island.castShadow = true; island.receiveShadow = true; g.add(island);
  // The chute hood at the north end, where the conveyor comes down.
  const hood = box(1.5, 0.9, 1.2, std(0x39414d, { metalness: 0.5, roughness: 0.4 })); hood.position.set(0, 1.25, b + 0.15); g.add(hood);
  const flap = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.6), std(0x111316, { side: THREE.DoubleSide })); flap.position.set(0, 0.95, b - 0.46); g.add(flap);
  return { g, a, b, tex };
}

// ------------------------------------------------------------------------------------- control tower
/** The release bus as the airport's control tower: a tapering shaft, a flared glass cab, radar, mast. */
export function makeTower(H) {
  const g = new THREE.Group();
  const concrete = std(0xe2ddd2, { roughness: 0.85, metalness: 0 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.8, 1.2, 8), std(0x9aa1ab, { roughness: 0.6, metalness: 0.2 }));
  base.position.y = 0.6; base.castShadow = true; base.receiveShadow = true; g.add(base);
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 4.2, 3.2, 8), std(0x2b3542, { roughness: 0.3, metalness: 0.4 }));
  podium.position.y = 2.6; podium.castShadow = true; g.add(podium);
  const shaftH = H - 4.6;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.5, shaftH, 24), concrete);
  shaft.position.y = 1.2 + shaftH / 2; shaft.castShadow = true; g.add(shaft);
  // Fins up the shaft, so it reads as a tower from afar.
  for (let k = 0; k < 4; k++) { const f = box(0.18, shaftH * 0.85, 0.9, concrete); const a = (k / 4) * Math.PI * 2 + Math.PI / 4; f.position.set(Math.cos(a) * 1.25, 1.2 + shaftH * 0.45, Math.sin(a) * 1.25); f.rotation.y = -a; g.add(f); }
  const cabY = 1.2 + shaftH;
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 1.6, 1.4, 8), concrete); deck.position.y = cabY + 0.2; deck.castShadow = true; g.add(deck);
  const rail = new THREE.Mesh(new THREE.TorusGeometry(3.25, 0.06, 6, 8), std(0xc9ced5, { metalness: 0.8 })); rail.rotation.x = Math.PI / 2; rail.position.y = cabY + 1.35; g.add(rail);
  // The cab: outward-leaning glass, lit from inside (the bus's colour).
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(3.25, 2.75, 2.6, 8, 1, true), new THREE.MeshStandardMaterial({ color: 0x2ec4b6, emissive: 0x2ec4b6, emissiveIntensity: 0.55, transparent: true, opacity: 0.55, roughness: 0.05, metalness: 0.6, side: THREE.DoubleSide }));
  glass.position.y = cabY + 2.2; g.add(glass);
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + Math.PI / 8; const m = box(0.1, 2.7, 0.1, std(0x2a2f37, { metalness: 0.7 })); m.position.set(Math.cos(a) * 3.0, cabY + 2.2, Math.sin(a) * 3.0); m.rotation.z = Math.cos(a) * 0.09; m.rotation.x = -Math.sin(a) * 0.09; g.add(m); }
  const roof = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 3.5, 0.5, 8), std(0x39414d, { metalness: 0.5, roughness: 0.35 })); roof.position.y = cabY + 3.75; roof.castShadow = true; g.add(roof);
  // Radar: a curved antenna turning on its pedestal.
  const radar = new THREE.Group(); radar.position.set(0, cabY + 4.4, 0); g.add(radar);
  const ped = box(0.4, 0.6, 0.4, std(0x9aa3ad, { metalness: 0.7 })); ped.position.y = -0.1; radar.add(ped);
  const dish = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.7, 24, 1, true, -0.55, 1.1), std(0xe8ebef, { metalness: 0.6, roughness: 0.3, side: THREE.DoubleSide }));
  dish.position.set(-1.2, 0.45, 0); radar.add(dish);
  const mast = box(0.1, 3.2, 0.1, std(0xc9452e, { metalness: 0.5 })); mast.position.set(1.6, cabY + 5.4, 0.9); g.add(mast);
  const tip = sprite(0xff2a1a, 1.4); tip.position.set(1.6, cabY + 7.1, 0.9); g.add(tip);
  return { g, glass, radar, tip, shaft, base, cabTop: cabY + 4 };
}

// ------------------------------------------------------------------------------------- the airfield
function paint(x, w, h, fn) { const t = canvasTex(w, h, fn); return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 }); }

/** The static airfield: grass, runway and its markings and lights, taxiway, hold point, stands, hangar, board, production sign, fuel farm, windsock. */
export function buildAirfield({ g, A, addLabel, pickables, glow }) {
  const pick = (m, p = { type: 'queue', id: '*' }) => { m.userData.pick = p; pickables.add(m); return m; };
  const { x0, x1, len, twyZ, rwyZ, holdX } = A;
  const cx = (x0 + x1) / 2;
  const flat = (w, d, mat, x, z, y) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.receiveShadow = true; g.add(m); return m; };
  // Airside grass.
  { const zS = rwyZ - 10, zN = A.portZ + 12; flat(len + 6, zN - zS, std(0x6ea65a, { roughness: 1, metalness: 0 }), cx, (zS + zN) / 2, 0.015); }
  const asphalt = std(0x3a3d42, { roughness: 0.92, metalness: 0 });
  // The runway, 10 wide.
  const rwy = flat(len - 4, 10, asphalt, cx, rwyZ, 0.04); pick(rwy);
  const white = new THREE.MeshBasicMaterial({ color: 0xf1f1ea });
  const yellow = new THREE.MeshBasicMaterial({ color: 0xf5c518 });
  // Centreline dashes, edge lines, threshold piano keys, touchdown zone bars.
  const dash = new THREE.InstancedMesh(new THREE.PlaneGeometry(4, 0.28).rotateX(-Math.PI / 2), white, Math.ceil(len / 8));
  let n = 0; const m4 = new THREE.Matrix4();
  for (let x = x0 + 14; x < x1 - 14; x += 8) dash.setMatrixAt(n++, m4.makeTranslation(x, 0.055, rwyZ));
  dash.count = n; g.add(dash);
  for (const s of [-1, 1]) flat(len - 8, 0.18, white, cx, rwyZ + s * 4.6, 0.055);
  for (const [end, dir] of [[x0 + 2.5, 1], [x1 - 2.5, -1]]) {
    for (let k = -3; k <= 3; k++) if (k) flat(3, 0.6, white, end + dir * 1.5, rwyZ + k * 1.15, 0.055);
    for (const s of [-1, 1]) for (const d of [16, 26]) flat(3, 0.5, white, end + dir * d, rwyZ + s * 2.2, 0.055);
  }
  // Runway numbers: 09 read from the west, 27 from the east.
  for (const [num, x, yaw] of [['09', x0 + 9, -Math.PI / 2], ['27', x1 - 9, Math.PI / 2]]) {
    const grp = new THREE.Group(); grp.position.set(x, 0.056, rwyZ); grp.rotation.y = yaw; g.add(grp);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), paint(null, 256, 128, (c, w, h) => { c.fillStyle = '#f1f1ea'; c.font = '800 112px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(num, w / 2, h / 2 + 6); }));
    m.rotation.x = -Math.PI / 2; grp.add(m);
  }
  // Edge lights (white), and the approach lights beyond each end with a sequenced "rabbit".
  const lamp = new THREE.SphereGeometry(0.13, 8, 6);
  const edgeL = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial({ color: 0xfff6dc }), 2 * Math.ceil(len / 7) + 8);
  n = 0;
  for (let x = x0 + 2; x <= x1 - 2; x += 7) for (const s of [-1, 1]) edgeL.setMatrixAt(n++, m4.makeTranslation(x, 0.15, rwyZ + s * 5.3));
  edgeL.count = n; g.add(edgeL);
  const endL = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial({ color: 0x5cff8a }), 24);
  n = 0;
  for (const x of [x0 + 1.2, x1 - 1.2]) for (let k = -5; k <= 5; k++) endL.setMatrixAt(n++, m4.makeTranslation(x, 0.15, rwyZ + k * 0.95));
  endL.count = n; g.add(endL);
  const rabbit = [];
  for (const [x, dir] of [[x0, -1], [x1, 1]]) {
    for (let k = 1; k <= 10; k++) {
      const px = x + dir * k * 3.2;
      const bar = box(0.1, 0.35, 3.2, std(0x2a2e36)); bar.position.set(px, 0.17, rwyZ); g.add(bar);
      const s = sprite(0xffffff, 1.5, 0); s.position.set(px, 0.5, rwyZ); g.add(s);
      rabbit.push({ s, k, dir });
    }
  }
  // The apron between the terminal and the taxiway, with a yellow lead-in line and stop bar at each gate.
  const twyW = 7;
  {
    const zN = A.portZ - 2.5, zS = twyZ + twyW / 2;
    flat(A.termW + 10, zN - zS, std(0x8a8d92, { roughness: 0.95, metalness: 0 }), A.termCx, (zN + zS) / 2, 0.03);
    for (const p of A.gates || []) {
      flat(0.2, p.z + 5 - zS, yellow, p.x, (p.z + 5 + zS) / 2, 0.045);
      flat(2.4, 0.22, yellow, p.x, p.z + 5.6, 0.045);
    }
  }
  // The taxiway, its yellow centreline and blue edge lights; the connector to the hold point.
  flat(len - 24, twyW, asphalt, cx + 4, twyZ, 0.035);
  flat(len - 28, 0.2, yellow, cx + 4, twyZ, 0.05);
  flat(twyW, twyZ - rwyZ, asphalt, holdX, (twyZ + rwyZ) / 2, 0.034);
  flat(0.2, twyZ - rwyZ - 5, yellow, holdX, (twyZ + rwyZ) / 2 + 2.5, 0.05);
  // An east connector, where landing traffic would leave the runway.
  flat(twyW, twyZ - rwyZ, asphalt, x1 - 30, (twyZ + rwyZ) / 2, 0.034);
  // Hold-short markings: two solid, two dashed, across the connector.
  for (const [dz, solid] of [[6.2, true], [6.6, true], [7.0, false], [7.4, false]]) {
    if (solid) flat(twyW, 0.14, yellow, holdX, rwyZ + dz, 0.051);
    else for (let k = -3; k <= 3; k += 1.5) flat(0.8, 0.14, yellow, holdX + k, rwyZ + dz, 0.051);
  }
  const blue = new THREE.InstancedMesh(lamp, new THREE.MeshBasicMaterial({ color: 0x3a7bff }), 2 * Math.ceil(len / 9) + 20);
  n = 0;
  for (let x = x0 + 14; x <= x1 - 10; x += 9) for (const s of [-1, 1]) { if (Math.abs(x - holdX) < 4 && s < 0) continue; blue.setMatrixAt(n++, m4.makeTranslation(x, 0.15, twyZ + s * (twyW / 2 + 0.4))); }
  blue.count = n; g.add(blue);
  // Stop bar: red lights across the connector at the hold line (lit while a batch holds).
  const stop = [];
  for (let k = -3; k <= 3; k++) { const s = sprite(0xff2a1a, 0.9, 0.9); s.position.set(holdX + k, 0.25, rwyZ + 5.8); g.add(s); stop.push(s); }
  // Remote stands for scrubbed trains, and the maintenance hangar behind them.
  for (let i = 0; i < 3; i++) {
    const p = A.standAt(i);
    const st = flat(11, 11, std(0x4a4d52, { roughness: 0.9 }), p.x, p.z, 0.036); pick(st);
    flat(0.2, 9, yellow, p.x, p.z, 0.05);
    flat(10, 0.2, new THREE.MeshBasicMaterial({ color: 0xff4a3a }), p.x, p.z + 5.3, 0.05);
  }
  {
    const h = A.hangar;
    const hall = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 18, 32, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2), std(0xc7ccd3, { metalness: 0.6, roughness: 0.4, side: THREE.DoubleSide }));
    hall.scale.set(1, 0.75, 1); hall.position.set(h.x, 0, h.z); hall.castShadow = true; hall.receiveShadow = true; g.add(hall);
    const backWall = new THREE.Mesh(new THREE.CircleGeometry(9, 32, 0, Math.PI), std(0xa7adb5, { side: THREE.DoubleSide })); backWall.scale.y = 0.75; backWall.position.set(h.x, 0, h.z + 9); backWall.rotation.y = Math.PI; g.add(backWall);
    const apronH = flat(20, 8, std(0x55585e, { roughness: 0.9 }), h.x, h.z - 13, 0.036); pick(apronH);
  }
  // The departures board, beside the hold point.
  const board = canvasSign(1024, 640, 9.6, 6);
  {
    const b = A.board;
    for (const dx of [-4.2, 4.2]) { const leg = box(0.3, 4, 0.3, std(0x2a2e36, { metalness: 0.6 })); leg.position.set(b.x + dx, 2, b.z); g.add(leg); }
    const back = box(10, 6.4, 0.3, std(0x0c0e12)); back.position.set(b.x, 7, b.z - 0.12); g.add(back);
    board.mesh.position.set(b.x, 7, b.z + 0.06); pick(board.mesh); g.add(board.mesh);
  }
  // Production: a sign at the far end of the runway, where releases climb out to.
  const prod = canvasSign(512, 200, 5.6, 2.2);
  {
    const p = A.prod;
    const post = box(0.5, 6, 0.5, std(0x2a2e36, { metalness: 0.6 })); post.position.set(p.x, 3, p.z); g.add(post);
    prod.mesh.position.set(p.x, 7.2, p.z + 0.3); pick(prod.mesh); g.add(prod.mesh);
    const back = box(5.8, 2.4, 0.2, std(0x15171b)); back.position.set(p.x, 7.2, p.z + 0.15); g.add(back);
    const bcn = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.5, 16), glow(0x3ccf6e, 2.5)); bcn.position.set(p.x, 8.7, p.z + 0.15); g.add(bcn);
  }
  // A windsock by the runway.
  const sock = new THREE.Group();
  {
    const p = new THREE.Vector3(cx - 20, 0, rwyZ + 10);
    const pole = box(0.12, 4, 0.12, std(0xd7dbe0, { metalness: 0.6 })); pole.position.set(p.x, 2, p.z); g.add(pole);
    sock.position.set(p.x, 3.9, p.z); g.add(sock);
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.14, 2.2, 14, 5, true).rotateZ(Math.PI / 2).translate(1.1, 0, 0), new THREE.MeshStandardMaterial({
      map: canvasTex(64, 8, (c, w, h) => { for (let i = 0; i < 5; i++) { c.fillStyle = i % 2 ? '#f4f1ea' : '#ff6a1a'; c.fillRect((i * w) / 5, 0, w / 5 + 1, h); } }), side: THREE.DoubleSide, roughness: 0.8,
    }));
    sock.add(cone);
  }
  g.add(lightPools([[A.hold.x, A.hold.z, 7, 0xfff1d6, 0.3], [A.board.x, A.board.z + 2, 5, 0xdfe8ff, 0.2], ...[0, 1, 2].map((i) => { const p = A.standAt(i); return [p.x, p.z, 5, 0xff4a3a, 0.14]; })], 0.06));

  const standLabel = addLabel(g, 'Remote stands', 'lbl-sub', new THREE.Vector3(A.standAt(1).x, 1.2, A.standAt(1).z + 6.5), { pick: { type: 'queue', id: '*' } });
  const twyLabel = addLabel(g, 'Gates', 'lbl-sub', A.gates?.length ? new THREE.Vector3(A.gates[Math.min(1, A.gates.length - 1)].x, 1.2, twyZ + 5) : new THREE.Vector3(A.queueAt(2).x, 1.2, twyZ + 5), { pick: { type: 'queue', id: '*' } });
  const exhaustAt = [];
  const exhaust = steam(exhaustAt, { color: 0xeef2f6, rate: 26, rise: 0.15, size: 1.8, opacity: 0.22 });
  g.add(exhaust.group);
  const dyn = new THREE.Group(); g.add(dyn);
  return { g, A, dyn, board, prod, standLabel, twyLabel, rabbit, stop, sock, exhaust, exhaustAt, picks: [], live: [], onPad: null, flights: [], tugs: [], sig: '', prevPad: null, view: null, lastT: 0 };
}

/** Read the queue: what holds short, what waits on the taxiway, what departed and what was scrubbed. */
function read(snap) {
  const slots = (snap.queue?.slots || []).slice(-14);
  const active = snap.queue?.active || [];
  // The same lease taken twice (two processes, same batch) is one batch.
  const leases = [];
  const seen = new Map();
  active.forEach((a, i) => {
    const key = `${a.host}|${a.kind}|${prsOf(a).join(',')}|${!!a.stale}`;
    if (seen.has(key)) { seen.get(key).copies++; return; }
    const l = { id: a.id, kind: a.kind === 'deploy' ? 'deploy' : 'gate', prs: prsOf(a), red: [], merged: [], host: a.host, stale: !!a.stale, since: a.startedAt, end: a.expectedEndAt, copies: 1, pick: { type: 'lease', id: i } };
    seen.set(key, l); leases.push(l);
  });
  const asSlot = (s) => ({ id: s.id, kind: s.kind === 'deploy' ? 'deploy' : s.kind === 'gate' ? 'gate' : 'other', prs: prsOf(s), red: s.red || [], merged: s.merged || [], host: s.host, state: s.state, num: s.num, at: s.at, commit: s.commit, pick: { type: 'slot', id: s.id } });
  const running = [...slots.filter((s) => s.state === 'running').map(asSlot).reverse(), ...leases.filter((l) => !l.stale)];
  const stale = leases.filter((l) => l.stale);
  const queued = slots.filter((s) => s.state === 'queued').map(asSlot);
  const results = slots.filter((s) => s.state === 'done' || s.state === 'red').map(asSlot).reverse();
  const current = running[0] || null;
  const onPad = current || stale[0] || null;
  const waiting = [...running.slice(1), ...queued, ...stale.slice(current ? 0 : 1)];
  return { current, onPad, held: !current && !!onPad, waiting, results, launched: results.filter((r) => r.state === 'done'), scrubbed: results.filter((r) => r.state === 'red'), production: snap.queue?.production, slots };
}

export function syncPad(pad, snap, { pickables, R }) {
  const v = read(snap);
  // A batch that was holding short and is now through: it takes off before the scene is relaid.
  const prev = pad.prevPad;
  if (prev && pad.onPad && !pad.view?.held && prev.id && !(v.onPad && v.onPad.id === prev.id)) {
    const r = v.results.find((x) => x.id === prev.id);
    if (r?.state === 'done') takeoff(pad, pad.onPad);
  }
  pad.view = v;
  pad.prevPad = v.onPad ? { id: v.onPad.id } : null;
  const sig = JSON.stringify([v.onPad && [v.onPad.id, v.onPad.prs, v.onPad.stale], v.held, v.waiting.map((w) => [w.id, w.prs.length]), v.scrubbed.slice(0, 3).map((s) => s.id), v.launched.slice(0, 6).map((s) => s.id)]);
  if (sig !== pad.sig) { pad.sig = sig; relay(pad, v, pickables); }
  pad.twyLabel.element.innerHTML = `Gates${v.waiting.length ? ` · ${v.waiting.length} train${v.waiting.length === 1 ? '' : 's'} boarding` : ' · none boarding'}`;
  pad.standLabel.element.innerHTML = `Remote stands${v.scrubbed.length ? ` · <span style="color:#ff8a8a">${v.scrubbed.length}</span> scrubbed` : ' · empty'}`;
  pad.R = R;
  drawBoard(pad, v, R);
  drawProd(pad, v, R);
}

function place(plane, p, yaw) { plane.position.set(p.x, 0.05, p.z); plane.rotation.y = yaw; return plane; }

function relay(pad, v, pickables) {
  const A = pad.A;
  for (const m of pad.picks) pickables.delete(m);
  pad.picks = [];
  for (const o of [...pad.dyn.children]) { pad.dyn.remove(o); o.traverse((x) => { if (x.geometry !== bagGeo && !x.geometry?.userData.shared) x.geometry?.dispose?.(); }); }
  pad.live = [];
  pad.onPad = null;
  pad.tugs = [];
  const tagFor = (p) => (m) => { m.userData.pick = p; pickables.add(m); pad.picks.push(m); return m; };
  // Holding short: nose to the runway, engines running, strobes on (or held, dark and hazard-lit).
  if (v.onPad) {
    const pl = place(makePlane({ ...v.onPad, lit: !v.held, tag: tagFor(v.onPad.pick) }), A.hold, YAW.south);
    pad.dyn.add(pl);
    pad.onPad = pl;
    pad.live.push({ plane: pl, running: !v.held });
    for (const m of pl.userData.roundels) pad.live.push({ roundel: m });
    if (v.held) {
      for (let k = 0; k < 4; k++) {
        const s = sprite(0xf5b324, 1.2); const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
        s.position.set(A.hold.x + Math.cos(a) * 6, 0.4, A.hold.z + Math.sin(a) * 6); pad.dyn.add(s);
        pad.live.push({ hazard: s, phase: k * 0.5 });
      }
    }
  }
  // Waiting trains board at the gates, nose-in at a jet bridge, each with a belt loader still loading
  // its bags at the aft hold. More trains than gates queue on the taxiway, nose west.
  const gates = A.gates || [];
  const stands = new Map();
  v.waiting.slice(0, gates.length + 4).forEach((w, i) => {
    const atGate = i < gates.length;
    const p = atGate ? gates[i] : A.queueAt(i - gates.length);
    const pl = place(makePlane({ ...w, lit: !w.stale, tag: tagFor(w.pick) }), p, atGate ? YAW.north : YAW.west);
    pad.dyn.add(pl);
    pad.live.push({ plane: pl, running: false, taxi: true });
    if (atGate) stands.set(w.id, p.clone());
    // Belt loader at the aft hold on the plane's right, its belt running up to the hold door.
    const loader = new THREE.Group(); pad.dyn.add(loader);
    if (atGate) { loader.position.set(p.x - 3.2, 0, p.z - 3.4); loader.rotation.y = Math.PI / 2; }
    else loader.position.set(p.x + 3.4, 0, p.z - 3.2);
    const truck = box(0.9, 0.5, 2.2, std(0xf5b324)); truck.position.set(0, 0.35, -0.6); loader.add(truck);
    const ramp = box(0.6, 0.08, 2.9, std(0x2a2e36)); ramp.position.set(0, 1.0, 0.55); ramp.rotation.x = -0.3; loader.add(ramp);
    const bags = [];
    for (let k = 0; k < 3; k++) { const b = new THREE.Mesh(LYING(), BAGM(k)); b.scale.setScalar(0.8); b.rotation.x = -0.3; loader.add(b); bags.push(b); }
    pad.live.push({ loader: bags, k: i });
  });
  // The batch now holding short left a gate on the last relay: it pushes back and taxis out to the
  // hold point, after the batch ahead of it has lined up on the runway, instead of appearing there.
  if (pad.onPad && v.onPad && pad.prevStands?.has(v.onPad.id) && !v.held) {
    const from = pad.prevStands.get(v.onPad.id);
    pad.onPad.position.set(from.x, 0.05, from.z); pad.onPad.rotation.y = YAW.north;
    pad.taxi = { plane: pad.onPad, from, age: 0, phase: 'wait' };
  } else if (pad.onPad && !v.held && pad.flights.some((x) => x.phase === 'line-up')) {
    // Not from a gate we drew, but the hold point is still busy: wait on the taxiway instead.
    const from = new THREE.Vector3(A.holdX + 24, 0, A.twyZ);
    pad.onPad.position.set(from.x, 0.05, from.z); pad.onPad.rotation.y = YAW.west;
    pad.taxi = { plane: pad.onPad, from, age: 0, phase: 'wait', noPush: true };
  } else pad.taxi = null;
  pad.prevStands = stands;
  // Scrubbed: the three most recent reds on the remote stands, their breaking PRs lit red.
  v.scrubbed.slice(0, 3).forEach((s, i) => {
    const red = new Set(s.red);
    const prs = [...s.prs.filter((p) => red.has(p)), ...s.prs.filter((p) => !red.has(p))];
    const pl = place(makePlane({ ...s, prs, lit: false, tag: tagFor(s.pick) }), A.standAt(i), YAW.north);
    pad.dyn.add(pl);
    for (const m of pl.userData.roundels) pad.live.push({ roundel: m });
    const lamp = sprite(0xff3b2f, 1.6); lamp.position.set(A.standAt(i).x + 5, 0.6, A.standAt(i).z + 5); pad.dyn.add(lamp);
    pad.live.push({ hazard: lamp, phase: i });
  });
  // Today's departures: contrails climbing away east from the runway's end, newest brightest.
  v.launched.slice(0, 6).forEach((s, i) => {
    const start = new THREE.Vector3(A.x1 - 40, 6, A.rwyZ);
    const end = new THREE.Vector3(A.x1 + 60 + i * 18, 48 + i * 7, A.rwyZ - 30 - i * 22);
    const curve = new THREE.CatmullRomCurve3([start, new THREE.Vector3(A.x1 + 5, 18 + i * 2, A.rwyZ - 4 - i * 4), new THREE.Vector3(A.x1 + 35 + i * 10, 34 + i * 5, A.rwyZ - 16 - i * 12), end]);
    const trail = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.35, 8, false), new THREE.MeshBasicMaterial({ color: s.kind === 'deploy' ? 0xd6e6ff : 0xffffff, transparent: true, opacity: 0.4 * (1 - i * 0.12), depthWrite: false }));
    tagFor(s.pick)(trail);
    pad.dyn.add(trail);
    const glint = sprite(0xffffff, 2.2, 0.9 - i * 0.1); glint.position.copy(end); pad.dyn.add(glint);
  });
  // A tug with a dolly train shuttles bags from the terminal's west corner along the service road
  // (between the dollies and the jet bridges' legs) to the first boarding train's belt loader, and back.
  if (v.waiting.length && gates.length) {
    const g0 = gates[0], road = A.portZ - 7;
    const from = new THREE.Vector3(A.termCx - A.termW / 2 + 3, 0, road);
    const lx = g0.x - 7.2; // beyond the right wingtip (the plane faces north, so its right is -x)
    const path = new THREE.CatmullRomCurve3([from, new THREE.Vector3(lx + 1.5, 0, road), new THREE.Vector3(lx, 0, road - 3), new THREE.Vector3(lx, 0, g0.z - 2.5), new THREE.Vector3(g0.x - 4.6, 0, g0.z - 4.6), new THREE.Vector3(lx - 1.8, 0, g0.z - 4), new THREE.Vector3(lx - 1.8, 0, road - 1.2), new THREE.Vector3((from.x + lx) / 2, 0, road + 0.6)], true);
    const train = new THREE.Group(); pad.dyn.add(train);
    const tug = new THREE.Group();
    const tb = box(1.6, 0.6, 1.0, std(0xf5b324)); tb.position.y = 0.45; tug.add(tb);
    const cab = box(0.7, 0.6, 0.9, std(0x2a2e36, { roughness: 0.3 })); cab.position.set(-0.3, 1.0, 0); tug.add(cab);
    train.add(tug);
    const carts = [0, 1, 2].map((k) => {
      const c = new THREE.Group();
      const deck = box(1.8, 0.12, 1.2, std(0x5c6575, { metalness: 0.5 })); deck.position.y = 0.4; c.add(deck);
      for (let j = 0; j < 4; j++) { const b = new THREE.Mesh(LYING(), BAGM(k * 4 + j)); b.position.set(-0.42 + (j % 2) * 0.84, 0.46 + Math.floor(j / 2) * 0.26, Math.floor(j / 2) ? 0.12 : -0.15); b.rotation.y = Math.PI / 2; b.scale.setScalar(0.85); c.add(b); }
      train.add(c); return c;
    });
    pad.tugs.push({ path, tug, carts, u: 0 });
  }
}

let bagGeo = null; const BAG = () => bagGeo ??= suitcaseGeometry();
let lyingGeo = null; const LYING = () => lyingGeo ??= lyingSuitcaseGeometry();
const BAG_COLS = [0x2f6fd8, 0xe0453a, 0x2ec4b6, 0xf5b324, 0x7a5cff, 0x3a404c, 0xe46d2c, 0x3ccf6e];
const bagMats = new Map();
const BAGM = (k) => { const c = BAG_COLS[k % BAG_COLS.length]; if (!bagMats.has(c)) bagMats.set(c, suitcaseMaterial({ color: c })); return bagMats.get(c); };

/** Take-off: a copy of the airliner turns onto the runway, rolls, rotates and climbs out east. */
function takeoff(pad, plane) {
  const p = plane.clone();
  const strip = (o) => { o.userData = {}; o.raycast = () => {}; };
  p.traverse(strip);
  // Find the parts again (clone() copies userData as JSON).
  const body = p.children[0];
  const sprites = []; body.traverse((m) => { if (m.isSprite) { m.material = m.material.clone(); sprites.push(m); } });
  const gear = body.children.find((c) => c.isGroup);
  pad.g.add(p);
  pad.flights.push({ p, body, gear, sprites, age: 0, phase: 'line-up', x: 0, v: 0, y: 0.05 });
}

function drawBoard(pad, v, R) {
  const now = Date.now();
  const p = v.onPad;
  const status = !p ? 'RUNWAY CLEAR' : v.held ? 'HOLD · STALE LEASE' : p.kind === 'deploy' ? 'DEPLOYING · CLEARED' : 'HOLDING SHORT · IN THE GATE';
  const colour = !p ? '#8b93a3' : v.held ? '#f5b324' : p.kind === 'deploy' ? '#7fb0ff' : '#ffd23f';
  const since = p?.since || p?.at;
  const clock = !p ? '' : p.end && !v.held && p.end > now ? `T− ${mmss(p.end - now)}` : since ? `T+ ${mmss(now - since)}` : '';
  const prs = (x) => (x.prs.length ? x.prs.slice(0, 4).map((n) => '#' + n).join(' ') + (x.prs.length > 4 ? ` +${x.prs.length - 4}` : '') : x.commit ? '@' + String(x.commit).slice(0, 8) : '—');
  const rows = [
    ...(p ? [[p.num || 'NOW', prs(p), p.kind === 'deploy' ? 'DEPLOY' : 'GATE', v.held ? 'HOLD' : 'NEXT TO GO', v.held ? '#f5b324' : '#ffd23f']] : []),
    ...v.waiting.slice(0, 3).map((w) => [w.num || 'QUEUED', prs(w), w.kind === 'deploy' ? 'DEPLOY' : 'GATE', w.stale ? 'STALE' : 'BOARDING', w.stale ? '#f5b324' : '#c9ced5']),
    ...v.results.slice(0, 4).map((s) => [s.num || '', prs(s), s.kind === 'deploy' ? 'DEPLOY' : 'GATE', s.state === 'done' ? 'DEPARTED' : 'CANCELLED', s.state === 'done' ? '#3ccf6e' : '#ff5a4f']),
  ].slice(0, 7);
  const sig = [status, clock, rows.map((r) => r.join('/')).join('|')].join('|');
  if (sig === pad.board.sig) return;
  pad.board.sig = sig;
  const c = pad.board.canvas, x = c.getContext('2d');
  x.fillStyle = '#05070a'; x.fillRect(0, 0, c.width, c.height);
  x.textBaseline = 'middle';
  x.fillStyle = '#ffd23f'; x.font = '800 58px system-ui, sans-serif'; x.fillText('✈ DEPARTURES', 30, 52);
  x.fillStyle = '#ffffff'; x.font = '700 52px ui-monospace, Menlo, monospace';
  const cw = x.measureText(clock).width; x.fillText(clock, c.width - 30 - cw, 54);
  x.fillStyle = colour; x.font = '800 40px system-ui, sans-serif'; x.fillText(status, 30, 118);
  x.fillStyle = '#1d2026'; x.fillRect(20, 152, c.width - 40, 2);
  x.font = '600 26px ui-monospace, Menlo, monospace'; x.fillStyle = '#6f7787';
  for (const [t, xx] of [['FLIGHT', 30], ['PRS', 230], ['', 620], ['STATUS', 770]]) x.fillText(t, xx, 180);
  rows.forEach(([num, what, kind, st, col], i) => {
    const y = 226 + i * 58;
    x.fillStyle = i % 2 ? '#0b0e13' : '#080a0e'; x.fillRect(20, y - 26, c.width - 40, 54);
    x.font = '700 34px ui-monospace, Menlo, monospace';
    x.fillStyle = '#ffd23f'; x.fillText(R.text(String(num)).slice(0, 9), 30, y);
    x.fillStyle = '#f2f2ea'; x.fillText(R.text(what).slice(0, 20), 230, y);
    x.fillStyle = '#9aa3b2'; x.font = '600 28px ui-monospace, Menlo, monospace'; x.fillText(kind, 620, y);
    x.fillStyle = col; x.font = '800 32px ui-monospace, Menlo, monospace'; x.fillText(st, 770, y);
  });
  if (!rows.length) { x.fillStyle = '#6f7787'; x.font = '600 34px ui-monospace, Menlo, monospace'; x.fillText('No departures scheduled', 30, 240); }
  pad.board.tex.needsUpdate = true;
}

function drawProd(pad, v) {
  const p = v.production;
  const sig = `${p?.commit}|${v.launched.length}`;
  if (sig === pad.prod.sig) return;
  pad.prod.sig = sig;
  const c = pad.prod.canvas, x = c.getContext('2d');
  x.fillStyle = '#06120b'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#3ccf6e'; x.fillRect(0, 0, c.width, 10);
  x.textBaseline = 'middle';
  x.font = '800 50px system-ui, sans-serif'; x.fillText('✈ PRODUCTION', 24, 62);
  x.fillStyle = '#e9f5ec'; x.font = '700 44px ui-monospace, Menlo, monospace';
  x.fillText(p?.commit ? String(p.commit).slice(0, 12) : 'unknown', 24, 128);
  x.fillStyle = '#7fae8c'; x.font = '500 26px ui-monospace, Menlo, monospace';
  x.fillText(`${v.launched.length} departure${v.launched.length === 1 ? '' : 's'} recently`, 24, 174);
  pad.prod.tex.needsUpdate = true;
}

const tmpV = new THREE.Vector3();
/** Motion: lights, the rabbit, the windsock, belt loaders, the dolly train, and take-offs. */
export function tickPad(pad, t, still) {
  if (!pad) return;
  const dt = Math.min(0.1, Math.max(0, t - (pad.lastT || t)));
  pad.lastT = t;
  const A = pad.A;
  // Approach lights: a bright pulse running in toward each threshold twice a second.
  const step = still ? -1 : Math.floor((t * 20) % 14);
  for (const r of pad.rabbit) r.s.material.opacity = still ? 0.6 : (10 - r.k === step ? 1 : 0.08);
  pad.sock.rotation.y = -0.6 + Math.sin(t * 0.3) * 0.25;
  pad.sock.rotation.z = -0.15 + Math.sin(t * 1.7) * 0.05;
  const holding = !!pad.view?.onPad;
  for (const s of pad.stop) s.material.opacity = holding ? 0.95 : 0.12;
  const blink = (rate, ph = 0) => still || ((t * rate + ph) % 1) < 0.12;
  for (const l of pad.live) {
    if (l.plane) {
      const u = l.plane.userData;
      const on = l.running;
      for (const s of u.strobes) s.material.opacity = on && blink(1.1) ? 1 : 0;
      u.beacon.material.opacity = (on || l.taxi) && blink(0.8, 0.5) ? 1 : 0.05;
      u.landing.material.opacity = on ? 0.9 : 0;
      for (const e of u.engines) { e.material.opacity = on ? 0.5 + (still ? 0 : Math.random() * 0.25) : 0; }
    } else if (l.roundel) l.roundel.emissiveIntensity = still ? 0.9 : 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(t * 3.2));
    else if (l.hazard) l.hazard.visible = still || Math.sin(t * 5 + l.phase) > 0;
    else if (l.loader) l.loader.forEach((b, k) => { const u = still ? k / 3 : (t * 0.3 + k / 3) % 1; b.position.set(0, 0.62 + u * 0.82, -0.75 + u * 2.6); b.visible = u < 0.96; });
  }
  // The dolly train.
  for (const tg of pad.tugs) {
    if (!still) tg.u = (tg.u + dt * 0.012) % 1;
    const at = (u) => tg.path.getPointAt(((u % 1) + 1) % 1);
    const p0 = at(tg.u), p1 = at(tg.u + 0.002);
    tg.tug.position.copy(p0); tg.tug.rotation.y = Math.atan2(-(p1.z - p0.z), p1.x - p0.x);
    tg.carts.forEach((c, k) => { const q0 = at(tg.u - 0.012 * (k + 1)), q1 = at(tg.u - 0.012 * (k + 1) + 0.002); c.position.copy(q0); c.rotation.y = Math.atan2(-(q1.z - q0.z), q1.x - q0.x); });
  }
  // Take-offs: line up, roll, rotate, climb out east.
  pad.exhaustAt.length = 0;
  for (const f of pad.flights) {
    f.age += dt;
    const p = f.p;
    if (f.phase === 'line-up') {
      // From the hold point onto the centreline, turning from south to east.
      const k = Math.min(1, f.age / 4.5), e = k * k * (3 - 2 * k);
      const P0 = A.hold, P1 = new THREE.Vector3(A.holdX, 0, A.rwyZ), P2 = new THREE.Vector3(A.holdX + 10, 0, A.rwyZ);
      const q = (u) => tmpV.set((1 - u) ** 2 * P0.x + 2 * u * (1 - u) * P1.x + u * u * P2.x, 0, (1 - u) ** 2 * P0.z + 2 * u * (1 - u) * P1.z + u * u * P2.z).clone();
      const a = q(e), b = q(Math.min(1, e + 0.02));
      p.position.set(a.x, 0.05, a.z);
      if (b.distanceTo(a) > 1e-4) p.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
      if (k >= 1) { f.phase = 'roll'; f.x = P2.x; f.v = 0; f.t0 = f.age; }
    } else {
      const acc = f.phase === 'roll' ? 5.5 : 2.5;
      f.v += acc * dt;
      f.x += f.v * dt;
      if (f.phase === 'roll' && f.v > 26) { f.phase = 'climb'; f.lift = f.age; }
      let pitch = 0;
      if (f.phase === 'climb') {
        const since = f.age - f.lift;
        pitch = Math.min(0.2, since * 0.12);
        f.y += f.v * Math.sin(Math.min(0.17, since * 0.09)) * dt;
        if (since > 1.6 && f.gear) f.gear.visible = false;
      }
      p.position.set(f.x, 0.05 + f.y, A.rwyZ);
      p.rotation.y = 0;
      f.body.rotation.z = pitch;
      // Exhaust on the roll, a contrail once well up.
      if (f.phase === 'roll' || f.y > 8) for (const s of [-1, 1]) pad.exhaustAt.push(new THREE.Vector3(f.x - 0.5, 0.45 + f.y, A.rwyZ + s * 1.95));
    }
    for (const s of f.sprites) { if (s.scale.x > 1.5 && s.scale.x < 1.7) s.material.opacity = blink(1.1) ? 1 : 0; }
  }
  // The next batch taxiing out: it waits at its gate until the runway's hold point is clear (the batch
  // ahead has lined up), pushes back tail-first while turning nose west onto the taxiway, then taxis
  // west and turns south into the hold point.
  const tx = pad.taxi;
  if (tx && !still) {
    tx.age += dt;
    const pl = tx.plane, f = tx.from;
    if (tx.phase === 'wait') {
      if (!pad.flights.some((x) => x.phase === 'line-up')) { tx.phase = 'push'; tx.age = tx.noPush ? 6 : 0; if (tx.noPush) tx.from = new THREE.Vector3(f.x - 2, 0, A.twyZ); }
    } else if (tx.phase === 'push') {
      const f = tx.from;
      const k = Math.min(1, tx.age / 6), e = k * k * (3 - 2 * k);
      pl.position.set(f.x + 2 * Math.sin(e * Math.PI / 2), 0.05, f.z + (A.twyZ - f.z) * e);
      pl.rotation.y = YAW.north - e * Math.PI / 2; // north to west, through north-west
      if (k >= 1) {
        tx.phase = 'taxi'; tx.age = 0;
        const z = A.twyZ, h = A.hold;
        tx.path = new THREE.CatmullRomCurve3([new THREE.Vector3(f.x + 2, 0, z), new THREE.Vector3(A.holdX + 8, 0, z), new THREE.Vector3(A.holdX + 0.6, 0, z - 2.5), new THREE.Vector3(A.holdX, 0, z - 6), h.clone()]);
        tx.len = tx.path.getLength();
      }
    } else if (tx.phase === 'taxi') {
      const u = Math.min(1, (tx.age * 7) / tx.len);
      const a = tx.path.getPointAt(u), b = tx.path.getPointAt(Math.min(1, u + 0.01));
      pl.position.set(a.x, 0.05, a.z);
      if (b.distanceTo(a) > 1e-4) pl.rotation.y = Math.atan2(-(b.z - a.z), b.x - a.x);
      if (u >= 1) { pl.position.set(A.hold.x, 0.05, A.hold.z); pl.rotation.y = YAW.south; pad.taxi = null; }
    }
  } else if (tx && still) { tx.plane.position.set(A.hold.x, 0.05, A.hold.z); tx.plane.rotation.y = YAW.south; pad.taxi = null; }
  pad.exhaust.tick(dt);
  for (const f of pad.flights.filter((x) => x.age > 30)) { pad.g.remove(f.p); f.p.traverse((m) => { if (!m.geometry?.userData.shared) m.geometry?.dispose?.(); }); }
  pad.flights = pad.flights.filter((x) => x.age <= 30);
  if (pad.view && Math.floor(t) !== pad.clockT) { pad.clockT = Math.floor(t); drawBoard(pad, pad.view, pad.R || { text: (s) => s }); }
}

/** A take-off on demand (?launchtest): the airliner holding short, or a stand-in. */
export function testLaunch(pad) {
  const pl = pad.onPad || place(makePlane({ prs: [1, 2, 3], kind: 'deploy' }), pad.A.hold, YAW.south);
  takeoff(pad, pl);
}

// ------------------------------------------------------------------------------------- check-in
/**
 * An airline check-in desk, origin on the floor at its centre, facing +z (where the agents stand):
 * a counter with its front in the repo's colour, the agent's monitor and boarding-pass printer, a
 * bag-drop scale beside it with a suitcase on it, a lit CHECK-IN sign overhead naming the repo, and
 * queue stanchions with belt tape in front. About 3.4 wide.
 */
export function makeCheckIn({ colour = 0x2c4a7a, name = '', bagColour = 0xb23a3a } = {}) {
  const g = new THREE.Group();
  const counterTop = std(0xe9e6df, { roughness: 0.35 });
  const front = std(colour, { roughness: 0.4, metalness: 0.15 });
  const darkM = std(0x23272e, { roughness: 0.45, metalness: 0.3 });
  const steelM = std(0xc3c9d1, { metalness: 0.85, roughness: 0.3 });
  // The counter: a body, its coloured front with a pale kick plate, a top with a raised transaction ledge.
  const body = box(2.2, 1.0, 0.75, darkM); body.position.set(-0.45, 0.5, 0); g.add(body);
  const face = box(2.2, 0.82, 0.04, front); face.position.set(-0.45, 0.55, 0.39); g.add(face);
  const kick = box(2.2, 0.12, 0.05, std(0xd6d3cc)); kick.position.set(-0.45, 0.06, 0.39); g.add(kick);
  const top = box(2.3, 0.05, 0.82, counterTop); top.position.set(-0.45, 1.02, 0); g.add(top);
  const ledge = box(2.3, 0.18, 0.2, counterTop); ledge.position.set(-0.45, 1.12, 0.33); g.add(ledge);
  // The agent's side: a monitor on a stand and a boarding-pass printer.
  const mon = box(0.55, 0.36, 0.04, darkM); mon.position.set(-0.9, 1.38, -0.05); mon.rotation.y = Math.PI; g.add(mon);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.31), new THREE.MeshStandardMaterial({ color: 0x0f1d2c, emissive: 0x3a7bd5, emissiveIntensity: 0.45, roughness: 0.3 }));
  screen.position.set(-0.9, 1.38, -0.075); screen.rotation.y = Math.PI; g.add(screen);
  const stem = box(0.05, 0.25, 0.05, darkM); stem.position.set(-0.9, 1.15, -0.03); g.add(stem);
  const printer = box(0.32, 0.18, 0.28, std(0xdcdad4)); printer.position.set(-0.15, 1.14, -0.1); g.add(printer);
  const pass = box(0.2, 0.004, 0.08, std(0xffffff, { emissive: 0xffffff, emissiveIntensity: 0.1 })); pass.position.set(-0.15, 1.235, 0.06); g.add(pass);
  // Bag drop: a low scale with a dark belt, a steel lip, a weight readout, and a suitcase on it.
  const scale = box(0.95, 0.32, 0.95, darkM); scale.position.set(1.15, 0.16, 0.05); g.add(scale);
  const belt = box(0.85, 0.02, 0.88, std(0x15171a, { roughness: 0.9 })); belt.position.set(1.15, 0.33, 0.05); g.add(belt);
  for (const sx of [-1, 1]) { const lip = box(0.04, 0.12, 0.95, steelM); lip.position.set(1.15 + sx * 0.47, 0.38, 0.05); g.add(lip); }
  const readout = box(0.22, 0.12, 0.03, std(0x0d1218, { emissive: 0x3cff6e, emissiveIntensity: 0.5 })); readout.position.set(1.15, 0.55, 0.53); g.add(readout);
  const bag = new THREE.Mesh(suitcaseGeometry(), suitcaseMaterial({ color: bagColour })); bag.position.set(1.15, 0.34, 0.05); bag.rotation.y = 0.3; bag.scale.setScalar(1.1); bag.castShadow = true; g.add(bag);
  // The sign: two posts and a lit panel, CHECK-IN over the repo's name, a coloured band along the bottom.
  for (const sx of [-1.45, 1.55]) { const post = box(0.07, 2.6, 0.07, steelM); post.position.set(sx, 1.3, -0.45); g.add(post); }
  const sign = canvasSign(1024, 256, 3.1, 0.78);
  { const x = sign.canvas.getContext('2d'), hex = '#' + colour.toString(16).padStart(6, '0');
    x.fillStyle = '#1b2230'; x.fillRect(0, 0, 1024, 256);
    x.fillStyle = hex; x.fillRect(0, 220, 1024, 36);
    x.fillStyle = '#f5b324'; x.font = 'bold 64px system-ui, sans-serif'; x.textBaseline = 'middle'; x.fillText('✈ CHECK-IN', 40, 70);
    x.fillStyle = '#ffffff'; x.font = 'bold 88px system-ui, sans-serif';
    let t = name; while (t.length > 3 && x.measureText(t).width > 950) t = t.slice(0, -2) + '…';
    x.fillText(t, 40, 160);
    sign.tex.needsUpdate = true; }
  sign.mesh.material.color.setScalar(0.78); // lit, but under the bloom threshold
  sign.mesh.position.set(0.05, 2.25, -0.45); g.add(sign.mesh);
  const back = box(3.2, 0.86, 0.06, darkM); back.position.set(0.05, 2.25, -0.49); g.add(back);
  // Queue stanchions in front, with belt tape between them.
  const tapeM = std(colour, { roughness: 0.6 });
  const posts = [[-1.6, 1.5], [-0.3, 1.5], [1.0, 1.5], [1.0, 2.5], [-0.3, 2.5]];
  for (const [px, pz] of posts) {
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.04, 16), steelM); base.position.set(px, 0.02, pz); g.add(base);
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 10), steelM); p.position.set(px, 0.5, pz); p.castShadow = true; g.add(p);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 6), steelM); cap.position.set(px, 0.98, pz); g.add(cap);
  }
  for (let k = 0; k < posts.length - 1; k++) {
    const [ax, az] = posts[k], [bx, bz] = posts[k + 1], len = Math.hypot(bx - ax, bz - az);
    const tape = box(len, 0.05, 0.01, tapeM); tape.position.set((ax + bx) / 2, 0.9, (az + bz) / 2); tape.rotation.y = -Math.atan2(bz - az, bx - ax); tape.castShadow = false; g.add(tape);
  }
  return g;
}
