// Office workers: the openflow3d people (MakeHuman figures, CC0: public/assets/human-*.glb), each
// dressed from a seed (sex, skin, height, outfit, hair), so a session is the same person every time
// you look. Standing and walking play the figure's own Idle, Walk and Work clips; sitting, typing,
// thinking and sipping bend its bones on top of Idle. Until a figure has loaded (or if it can't),
// a blocky stand-in modelled here takes its place.
import * as THREE from 'three';
import { mat, rng, STILL } from './kit.js';
import { figure, dress, makePerson, loadPerson, HEIGHTS } from '../people.js';

const SKIN = [0xf3d2b8, 0xe8b996, 0xd29b74, 0xb97a55, 0x8d5a3b, 0x6a4029, 0xf0c8a6];
const HAIR = [0x1d1612, 0x3a2516, 0x6b4426, 0xa8733f, 0xd9b26a, 0x8c8c8c, 0x2b2b2b, 0x9a3d22];
// Suit jackets mostly, some shirtsleeves.
const SHIRT = [0x2b3446, 0x353a40, 0x24324a, 0x4a3f36, 0x3a4048, 0x2f3b4c, 0x5a6470, 0x7a5a3a, 0x3f6fb5, 0xd9dde4];
const PANTS = [0x2b3140, 0x3b3a36, 0x55606e, 0x1f2329, 0x6b5a45, 0x24344d];

// Blocky, like a voxel model: every part is a box.
const geo = {
  limb: new THREE.BoxGeometry(0.11, 0.42, 0.11).translate(0, -0.2, 0),
  fore: new THREE.BoxGeometry(0.1, 0.32, 0.1).translate(0, -0.15, 0),
  thigh: new THREE.BoxGeometry(0.14, 0.46, 0.15).translate(0, -0.22, 0),
  shin: new THREE.BoxGeometry(0.13, 0.44, 0.13).translate(0, -0.22, 0),
  torso: new THREE.BoxGeometry(0.38, 0.6, 0.24),
  head: new THREE.BoxGeometry(0.24, 0.26, 0.24),
  hand: new THREE.BoxGeometry(0.09, 0.09, 0.09),
  shoe: new THREE.BoxGeometry(0.13, 0.07, 0.22).translate(0, 0, 0.04),
  hairCap: new THREE.BoxGeometry(0.26, 0.09, 0.26),
  bun: new THREE.BoxGeometry(0.11, 0.1, 0.1),
  long: new THREE.BoxGeometry(0.26, 0.28, 0.06),
  lens: new THREE.BoxGeometry(0.07, 0.045, 0.012),
  nose: new THREE.BoxGeometry(0.04, 0.05, 0.03),
  eye: new THREE.BoxGeometry(0.035, 0.035, 0.012),
  collar: new THREE.BoxGeometry(0.16, 0.2, 0.02),
  mug: new THREE.CylinderGeometry(0.04, 0.035, 0.09, 12),
  clip: new THREE.BoxGeometry(0.2, 0.28, 0.015),
  band: new THREE.TorusGeometry(0.14, 0.012, 6, 20, Math.PI),
  mic: new THREE.CylinderGeometry(0.008, 0.008, 0.12, 6),
  tie: new THREE.BoxGeometry(0.05, 0.24, 0.02),
};
for (const g of Object.values(geo)) g.userData = { shared: true };

function joint(parent, x, y, z) { const j = new THREE.Group(); j.position.set(x, y, z); parent.add(j); return j; }
function part(parent, g, m, x = 0, y = 0, z = 0) { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; o.userData.sharedGeo = true; parent.add(o); return o; }

/** A blocky stand-in, feet at y = 0, facing +z, with the same pose(name) and tick(dt, t). */
function makeBlocky(seed = 'x', opts = {}) {
  const r = rng(seed);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const skin = mat(pick(SKIN), { rough: 0.7 });
  const hairM = mat(pick(HAIR), { rough: 0.9 });
  const shirtC = opts.shirt ?? pick(SHIRT);
  const shirt = mat(shirtC, { rough: 0.85 });
  const pants = mat(pick(PANTS), { rough: 0.9 });
  const shoeM = mat(r() > 0.5 ? 0x1b1b1b : 0x5a3a22, { rough: 0.6 });
  const style = Math.floor(r() * 4); // 0 short, 1 bun, 2 long, 3 cropped
  const glasses = r() < 0.3;
  const tie = !glasses && r() < 0.18;

  const root = new THREE.Group();
  root.name = 'worker';
  const hips = joint(root, 0, 0.92, 0);
  const body = joint(hips, 0, 0, 0);
  part(body, geo.torso, shirt, 0, 0.3, 0);
  // A white shirt front and a tie under the jacket.
  const suit = r() < 0.75;
  if (suit) part(body, geo.collar, mat(0xf2efe8), 0, 0.47, 0.121);
  // Head and face.
  const neck = joint(body, 0, 0.6, 0);
  const head = part(neck, geo.head, skin, 0, 0.1, 0);
  part(head, geo.nose, skin, 0, -0.02, 0.13);
  for (const s of [-1, 1]) part(head, geo.eye, mat(0x1b1b1b), s * 0.055, 0.025, 0.121);
  part(head, geo.hairCap, hairM, 0, 0.13, -0.01);
  part(head, geo.long, hairM, 0, 0.02, -0.11).scale.set(1, style === 2 ? 1.2 : 0.55, 1);
  if (style === 1) part(head, geo.bun, hairM, 0, 0.16, -0.1);
  if (glasses) for (const s of [-1, 1]) part(head, geo.lens, mat(0x222222, { metal: 0.6, rough: 0.3 }), s * 0.055, 0.025, 0.125);
  if (suit || tie) part(body, geo.tie, mat([0x8a1f2a, 0x1f3a6a, 0x2a2a2a][Math.floor(r() * 3)]), 0, 0.42, 0.125);
  if (opts.headset) {
    const hb = part(head, geo.band, mat(0x222428, { rough: 0.4 }), 0, 0.06, 0);
    hb.rotation.z = 0; hb.rotation.y = Math.PI / 2;
    const mic = part(head, geo.mic, mat(0x222428), 0.11, -0.06, 0.06);
    mic.rotation.x = Math.PI / 2.4;
  }

  // Arms: shoulder → elbow → hand.
  const arm = (s) => {
    const sh = joint(body, s * 0.245, 0.56, 0);
    part(sh, geo.limb, shirt);
    const el = joint(sh, 0, -0.4, 0);
    part(el, geo.fore, shirt);
    part(el, geo.hand, skin, 0, -0.32, 0);
    return { sh, el };
  };
  const L = arm(-1), R = arm(1);
  // Legs: hip → knee → foot.
  const leg = (s) => {
    const hp = joint(hips, s * 0.095, 0, 0);
    part(hp, geo.thigh, pants);
    const kn = joint(hp, 0, -0.46, 0);
    part(kn, geo.shin, pants);
    part(kn, geo.shoe, shoeM, 0, -0.42, 0);
    return { hp, kn };
  };
  const LL = leg(-1), RL = leg(1);

  // Props held in the hands.
  const mug = part(R.el, geo.mug, mat(pick([0xf4f1ea, 0xc0392b, 0x2e86c1, 0x27ae60])), 0, -0.34, 0.04);
  mug.visible = false;
  const clip = part(L.el, geo.clip, mat(0x8b6a43), 0.02, -0.3, 0.08);
  clip.rotation.x = -0.5;
  clip.visible = !!opts.clipboard;

  let pose = 'stand';
  const phase = r() * 10;
  const setPose = (name) => {
    pose = name;
    const sit = name === 'type' || name === 'think' || name === 'sip' || name === 'lean' || name === 'sit';
    hips.position.y = sit ? 0.5 : 0.92;
    hips.position.z = sit ? -0.05 : 0;
    for (const l of [LL, RL]) { l.hp.rotation.set(sit ? -Math.PI / 2 : 0, 0, 0); l.kn.rotation.set(sit ? Math.PI / 2 : 0, 0, 0); }
    body.rotation.set(name === 'lean' ? -0.22 : name === 'type' ? 0.08 : 0, 0, 0);
    for (const [a, s] of [[L, -1], [R, 1]]) { a.sh.rotation.set(0, 0, s * 0.08); a.el.rotation.set(0, 0, 0); }
    mug.visible = name === 'sip' || name === 'lean';
    if (name === 'type') for (const a of [L, R]) { a.sh.rotation.x = -0.55; a.el.rotation.x = -1.05; }
    if (name === 'think') { L.sh.rotation.x = -0.4; L.el.rotation.x = -1.0; R.sh.rotation.set(-0.9, 0, 0.25); R.el.rotation.x = -2.2; }
    if (name === 'sip' || name === 'lean') { R.sh.rotation.x = -0.35; R.el.rotation.x = -1.2; L.sh.rotation.x = -0.2; L.el.rotation.x = -0.6; }
    if (name === 'clipboard') { L.sh.rotation.x = -0.5; L.el.rotation.x = -1.0; R.sh.rotation.x = -0.4; R.el.rotation.x = -1.2; }
    if (name === 'sort') for (const a of [L, R]) { a.sh.rotation.x = -0.8; a.el.rotation.x = -0.7; }
  };
  setPose(opts.pose || 'stand');

  root.userData.pose = setPose;
  root.userData.getPose = () => pose;
  root.userData.tick = (dt, t) => {
    if (STILL) return;
    const k = t + phase;
    if (pose === 'type') {
      L.el.rotation.x = -1.05 + Math.sin(k * 17) * 0.06;
      R.el.rotation.x = -1.05 + Math.sin(k * 15 + 1) * 0.06;
      neck.rotation.y = Math.sin(k * 0.6) * 0.08;
    } else if (pose === 'think') {
      neck.rotation.x = -0.12 + Math.sin(k * 0.8) * 0.04;
      neck.rotation.y = Math.sin(k * 0.3) * 0.25;
    } else if (pose === 'sip' || pose === 'lean') {
      // Now and then, a sip.
      const s = Math.max(0, Math.sin(k * 0.5)) ** 8;
      R.sh.rotation.x = -0.35 - s * 0.8;
      R.el.rotation.x = -1.2 - s * 0.9;
      neck.rotation.x = -s * 0.15;
    } else if (pose === 'walk') {
      const w = Math.sin(k * 7);
      LL.hp.rotation.x = w * 0.45; RL.hp.rotation.x = -w * 0.45;
      LL.kn.rotation.x = Math.max(0, -w) * 0.6; RL.kn.rotation.x = Math.max(0, w) * 0.6;
      L.sh.rotation.x = -w * 0.4; R.sh.rotation.x = w * 0.4;
      hips.position.y = 0.92 + Math.abs(Math.cos(k * 7)) * 0.025;
    } else if (pose === 'sort') {
      L.sh.rotation.x = -0.8 + Math.sin(k * 3) * 0.25;
      R.sh.rotation.x = -0.8 + Math.sin(k * 3 + 2) * 0.25;
      body.rotation.y = Math.sin(k * 0.9) * 0.2;
    } else {
      body.rotation.y = Math.sin(k * 0.4) * 0.05;
      neck.rotation.y = Math.sin(k * 0.27) * 0.2;
    }
  };
  return root;
}

// ------------------------------------------------------------------ the openflow3d figures

/** A person's look from a seed: the same seed is always the same person. */
function personOf(seed) {
  const r = rng(`person:${seed}`);
  const sex = r() < 0.5 ? 'male' : 'female';
  const skin = ['african', 'medium', 'asian', 'european'][Math.floor(r() * 4)];
  const hairStyle = Math.floor(r() * (sex === 'male' && skin !== 'african' ? 3 : 4));
  return { sex, skin, height: Math.floor(r() * 3), outfit: Math.floor(r() * 4), hairStyle, hair: skin === 'european' ? Math.floor(r() * 4) : Math.floor(r() * 2), clothes: Math.floor(r() * 3) };
}

const SIT = new Set(['type', 'think', 'sip', 'lean', 'sit']);
const CLIP = { stand: 'Idle', walk: 'Walk', sort: 'Work', clipboard: 'Idle' };
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
// Bends for each pose: [bone, axis in the person's own frame (facing +z), angle], applied root to
// tips. A negative turn about X swings a hanging limb forward.
const BENDS = {
  sit: [['thigh_l', X, -1.5], ['thigh_r', X, -1.5], ['calf_l', X, 1.5], ['calf_r', X, 1.5]],
  type: [['upperarm_l', X, -0.55], ['upperarm_r', X, -0.55], ['lowerarm_l', X, -1.1], ['lowerarm_r', X, -1.1], ['upperarm_l', Z, -0.12], ['upperarm_r', Z, 0.12], ['spine_02', X, 0.1]],
  think: [['upperarm_r', X, -0.6], ['lowerarm_r', X, -2.2], ['upperarm_r', Z, -0.3], ['upperarm_l', X, -0.4], ['lowerarm_l', X, -1.2], ['spine_02', X, -0.06]],
  sip: [['upperarm_r', X, -0.4], ['lowerarm_r', X, -1.3], ['spine_02', X, -0.1]],
  lean: [['upperarm_r', X, -0.4], ['lowerarm_r', X, -1.3], ['spine_02', X, -0.22]],
  clipboard: [['upperarm_l', X, -0.5], ['lowerarm_l', X, -1.2], ['upperarm_r', X, -0.4], ['lowerarm_r', X, -1.3]],
};

const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _a = new THREE.Vector3();
/** Turn `bone` by `angle` about `axis`, given in the frame of `frame` (the dressed body's root). */
function bend(bone, axis, angle, frameInv) {
  bone.parent.getWorldQuaternion(_p);
  _p.premultiply(frameInv).invert();
  _a.copy(axis).applyQuaternion(_p);
  bone.quaternion.premultiply(_q.setFromAxisAngle(_a, angle));
  bone.updateMatrixWorld(true);
}

/** A small prop that keeps its own size when it hangs on a scaled bone. */
function attach(bone, obj, x = 0, y = 0, z = 0) {
  const s = new THREE.Vector3(); bone.getWorldScale(s);
  obj.scale.divide(s);
  obj.position.set(x / s.x, y / s.y, z / s.z);
  bone.add(obj);
  return obj;
}

/**
 * A person, feet at y = 0, facing +z. opts: shirt (unused by the figures), headset, clipboard, pose.
 * Returns a Group with userData.pose(name), getPose() and tick(dt, t), at once: a blocky stand-in
 * shows until the figure has loaded.
 */
export function makeWorker(seed = 'x', opts = {}) {
  const g = new THREE.Group();
  g.name = 'worker';
  const stand = makeBlocky(seed, opts);
  g.add(stand);
  let pose = opts.pose || 'stand';
  let live = null; // { body, mixer, actions, current, bones, rest, frameInv, drop, mug, clip }
  const apply = () => {
    if (!live) return stand.userData.pose(pose);
    const name = CLIP[pose] || 'Idle';
    const a = live.actions[name] || live.actions.Idle;
    if (a && a !== live.current) { a.reset().fadeIn(live.current ? 0.3 : 0).play(); live.current?.fadeOut(0.3); live.current = a; }
    live.mug.visible = pose === 'sip' || pose === 'lean';
    live.clip.visible = !!opts.clipboard || pose === 'clipboard';
    live.body.position.y = SIT.has(pose) ? -live.drop : 0;
    live.body.position.z = SIT.has(pose) ? -0.12 : 0;
  };
  const p = personOf(seed);
  figure(p.sex).then((gltf) => {
    if (!gltf) return;
    const body = dress(gltf, p);
    body.traverse((o) => { o.userData.sharedGeo = true; });
    const bones = {};
    body.traverse((o) => { if (o.isBone) bones[o.name] = o; });
    const rest = new Map(Object.values(bones).map((b) => [b, b.quaternion.clone()]));
    body.updateMatrixWorld(true);
    // How far the pelvis must drop for the person to sit on a 0.48 m seat.
    const pelvis = new THREE.Vector3(); bones.pelvis?.getWorldPosition(pelvis);
    const drop = Math.max(0, pelvis.y - body.getWorldPosition(new THREE.Vector3()).y - 0.5);
    const mixer = new THREE.AnimationMixer(body);
    const actions = {};
    for (const c of gltf.animations) actions[c.name] = mixer.clipAction(c);
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 12), mat([0xf4f1ea, 0xc0392b, 0x2e86c1][Math.floor(rng(seed)() * 3)]));
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.3, 0.015), mat(0x8b6a43));
    if (bones.hand_r) attach(bones.hand_r, mug, 0, 0.08, 0.03);
    if (bones.hand_l) attach(bones.hand_l, clip, 0, 0.1, 0.05);
    if (opts.headset && bones.head) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.01, 6, 20, Math.PI), mat(0x222428, { rough: 0.4 }));
      band.rotation.y = Math.PI / 2;
      attach(bones.head, band, 0, 0.1, 0);
    }
    live = { body, mixer, actions, current: null, bones, rest, drop, mug, clip, frameInv: new THREE.Quaternion() };
    g.remove(stand);
    g.add(body);
    apply();
    tickLive(0);
  });
  function tickLive(dt, t = 0) {
    const L = live;
    for (const [b, q] of L.rest) b.quaternion.copy(q);
    L.mixer.update(dt);
    const sit = SIT.has(pose);
    const list = [...(sit ? BENDS.sit : []), ...(BENDS[pose] || [])];
    if (!list.length) return;
    L.body.updateMatrixWorld(true);
    L.body.getWorldQuaternion(L.frameInv).invert();
    for (const [name, axis, angle] of list) {
      const b = L.bones[name];
      if (!b) continue;
      let k = angle;
      // A little life on top of the pose: typing fingers, a sip now and then, a turn of the head.
      if (pose === 'type' && name.startsWith('lowerarm')) k += Math.sin(t * 16 + (name.endsWith('l') ? 0 : 1.3)) * 0.05;
      if ((pose === 'sip' || pose === 'lean') && name === 'lowerarm_r') k -= Math.max(0, Math.sin(t * 0.5)) ** 8 * 0.9;
      bend(b, axis, k, L.frameInv);
    }
    if (pose === 'think' && L.bones.head) bend(L.bones.head, Y, Math.sin(t * 0.3) * 0.25, L.frameInv);
  }
  g.userData.pose = (name) => { pose = name; apply(); };
  g.userData.getPose = () => pose;
  g.userData.tick = (dt, t) => {
    if (!live) return stand.userData.tick(dt, t);
    tickLive(STILL ? 0 : dt, t);
  };
  g.userData.person = p;
  return g;
}

/** You, when walking the tower: the person you chose in the person picker. */
export function makeVisitor(person) {
  const g = makePerson(loadPerson());
  g.userData.pose = () => {};
  g.userData.tick = (dt, t) => g.userData.walk(t, false);
  g.userData.name = person?.name;
  g.traverse((o) => { o.raycast = () => {}; });
  return g;
}

export { HEIGHTS };
