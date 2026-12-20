// People from openflow3d: one MakeHuman figure per sex (CC0), with four skins, three heights, four
// outfits and four hairstyles as separate meshes (outfit_<n>, hair_<n>), and Idle, Walk and Work clips
// on one rig. "Your person" in walk mode is one of them, chosen in the person picker and kept here.
// The two figures (about 1.5 MB each) load only when someone first needs one.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

export const SEXES = [['male', 'Man'], ['female', 'Woman']];
export const SKINS = [['african', '#5b3a29'], ['medium', '#9c6b4a'], ['asian', '#d9b48f'], ['european', '#f0c9a8']];
/** Heights in metres: short, average, tall. */
export const HEIGHTS = { male: [1.68, 1.77, 1.86], female: [1.56, 1.64, 1.72] };
const MODELLED = { male: 1.7, female: 1.56 }; // soles to top of the hair, as built
export const OUTFITS = { male: ['Overalls', 'T-shirt', 'Denim shirt', 'Work jacket'], female: ['T-shirt', 'Overalls', 'White T-shirt', 'Denim shirt'] };
export const HAIRSTYLES = { male: ['Short', 'Crop', 'Side part', 'Afro'], female: ['Ponytail', 'Bob', 'Braid', 'Short'] };
export const HAIR = [0.22, 0.38, 0.7, 1.0];        // dark to light
export const CLOTHES = [[1, 1, 1], [0.82, 0.88, 0.95], [1, 0.93, 0.82]];

export const DEFAULT_PERSON = { sex: 'female', skin: 'medium', height: 1, outfit: 0, hairStyle: 0, hair: 0, clothes: 0 };
const KEY = 'tracegate-ui.person';
export function loadPerson() {
  try { return { ...DEFAULT_PERSON, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { ...DEFAULT_PERSON }; }
}
export function savePerson(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* private mode */ } }

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const figures = {};
/** The figure for a sex, loaded once. */
export function figure(sex) {
  figures[sex] ||= loader.loadAsync(`/assets/human-${sex}.glb`).catch((e) => { console.warn('person failed', sex, e); return null; });
  return figures[sex];
}

const skins = new Map();
function skinTexture(sex, skin) {
  const k = `${sex}-${skin}`;
  if (!skins.has(k)) {
    const t = new THREE.TextureLoader().load(`/assets/skin-${k}.webp`);
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false; // glTF texture convention
    skins.set(k, t);
  }
  return skins.get(k);
}

/** Dress a fresh clone of the figure as person `p`. */
export function dress(gltf, p) {
  const body = skeletonClone(gltf.scene);
  body.scale.setScalar(HEIGHTS[p.sex][p.height] / MODELLED[p.sex]);
  body.traverse((o) => {
    const part = /^(outfit|hair)_(\d)/.exec(o.name);
    if (part) o.visible = Number(part[2]) === (part[1] === 'outfit' ? p.outfit : p.hairStyle);
  });
  body.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = true;
    o.frustumCulled = false; // skinned: its bind-pose bounds don't follow the animation
    const m = o.material;
    if (m.name === 'skin') { o.material = m.clone(); o.material.map = skinTexture(p.sex, p.skin); }
    else if (m.name === 'hair' || m.name === 'brows') { o.material = m.clone(); o.material.color.setScalar(HAIR[p.hair] ?? HAIR[0]); }
    else if (m.name === 'clothes') { o.material = m.clone(); o.material.color.setRGB(...(CLOTHES[p.clothes] || CLOTHES[0])); }
  });
  return body;
}

/**
 * A person, facing +z on y = 0, for an avatar. Returns at once: until the figure has loaded it is an
 * empty group, and the dressed figure is put in when it arrives. userData.walk(t, moving) plays Walk
 * while you move and Idle while you stand.
 */
export function makePerson(p = loadPerson()) {
  const g = new THREE.Group();
  let mixer = null, actions = {}, current = null, last = null;
  const play = (name) => {
    const a = actions[name] || actions.Idle;
    if (!a || a === current) return;
    a.reset().fadeIn(0.25).play();
    current?.fadeOut(0.25);
    current = a;
  };
  figure(p.sex).then((gltf) => {
    if (!gltf) return;
    const body = dress(gltf, p);
    g.add(body);
    mixer = new THREE.AnimationMixer(body);
    for (const clip of gltf.animations) actions[clip.name] = mixer.clipAction(clip);
    play('Idle');
  });
  g.userData.walk = (t, moving) => {
    const dt = last == null ? 0 : Math.min(0.1, Math.max(0, t - last));
    last = t;
    if (!mixer) return;
    play(moving ? 'Walk' : 'Idle');
    mixer.update(dt);
  };
  g.userData.person = p;
  return g;
}

/**
 * The forward stroke, in the kayak's frame (+x your left, +z the bow, y up), at time t. `amp` eases
 * 0..1 as you start and stop. One full cycle is a stroke on each side (about a second each):
 *   - yaw: the shaft swings so the working blade goes in by your feet (the catch) and comes out by
 *     your hip (the exit); the torso turns with it, which is what drives a real stroke;
 *   - tilt: a high-angle stroke, so the working blade's end of the shaft drops into the water while the
 *     top hand rises to shoulder height and pushes across;
 *   - feather: the shaft turns about itself so each blade meets the water square.
 */
export function strokeAt(t, amp = 1) {
  const phi = t * Math.PI;                     // left stroke while sin(phi) > 0, right while < 0
  const yaw = -0.38 * Math.cos(phi) * amp;     // +x (left) blade forward at the left catch, aft at the exit
  const tilt = -0.64 * Math.sin(phi) * amp;   // the working side's end dips
  const feather = 0.26 * Math.sin(phi) * amp;
  return { phi, yaw, tilt, feather, side: Math.sin(phi) >= 0 ? 1 : -1 };
}

const FINGERS = ['index', 'middle', 'ring', 'pinky'];
const CURL = [0.75, 0.8, 0.55];   // knuckle, middle and end joints (they add up): a fist round a 32 mm shaft

/**
 * Your person sitting in a kayak cockpit (seat at y = `seat`), legs straight out under the deck, the
 * trunk turning with the stroke. userData.walk(t, moving, stroke) poses the trunk; then
 * userData.reach(grips, axis, poles) puts each palm on its grip on the shaft (two-bone IK, elbows toward
 * the poles) and closes the hand round the shaft into a fist. grips and poles are world positions and
 * directions [left, right]; axis is the shaft's world direction.
 */
export function makePaddler(p = loadPerson(), { seat = 0.3 } = {}) {
  const g = new THREE.Group();
  let live = null, last = null;
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
  const _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _a = new THREE.Vector3(), inv = new THREE.Quaternion();
  const bend = (b, axis, angle) => {
    if (!b) return;
    b.parent.getWorldQuaternion(_p); _p.premultiply(inv).invert();
    _a.copy(axis).applyQuaternion(_p);
    b.quaternion.premultiply(_q.setFromAxisAngle(_a, angle));
    b.updateMatrixWorld(true);
  };
  // World-space helpers for the IK.
  const wp = (b, out = new THREE.Vector3()) => b.getWorldPosition(out);
  const qW = new THREE.Quaternion(), qP = new THREE.Quaternion(), qR = new THREE.Quaternion();
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();
  // Turn bone b in world space by rotation r about its own origin.
  const turn = (b, r) => {
    b.getWorldQuaternion(qW); b.parent.getWorldQuaternion(qP);
    b.quaternion.copy(qP.invert().multiply(r.clone().multiply(qW)));
    b.updateMatrixWorld(true);
  };
  // Swing bone b (about its origin) so that the point `from` lands on the line toward `to`.
  const aim = (b, from, to) => {
    const o = wp(b, v3);
    v1.copy(from).sub(o).normalize(); v2.copy(to).sub(o).normalize();
    if (v1.lengthSq() < 1e-8 || v2.lengthSq() < 1e-8) return;
    turn(b, qR.setFromUnitVectors(v1, v2));
  };
  const palm = (h, out) => { wp(h, out); return out.lerp(wp(h.userData.knuckle, v4), 0.55); };
  // Two-bone IK: shoulder S (upperarm), elbow E (lowerarm), wrist W (hand); bring the palm to T.
  const reachArm = (up, low, hand, T, pole) => {
    const target = T.clone();
    for (let k = 0; k < 3; k++) {             // the palm sits past the wrist: correct the wrist target twice
      const S = wp(up), E = wp(low), W = wp(hand);
      const a = S.distanceTo(E), b = E.distanceTo(W);
      const d = target.clone().sub(S); const c = Math.min(a + b - 1e-3, Math.max(Math.abs(a - b) + 1e-3, d.length()));
      d.normalize();
      const cosA = (a * a + c * c - b * b) / (2 * a * c), sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
      const perp = pole.clone().sub(d.clone().multiplyScalar(pole.dot(d))).normalize();
      const Ew = S.clone().add(d.clone().multiplyScalar(a * cosA)).add(perp.multiplyScalar(a * sinA));
      aim(up, E, Ew);
      aim(low, wp(hand), target);
      const err = T.clone().sub(palm(hand, new THREE.Vector3()));
      if (err.length() < 0.004) break;
      target.add(err);
    }
  };
  // Lay the hand across the shaft (fingers square to it), then close the fingers and thumb round it.
  const toLine = (q, P, axis) => { const d = q.clone().sub(P); return d.sub(axis.clone().multiplyScalar(d.dot(axis))).length(); };
  const grip = (hand, s, axis, P) => {
    const H = wp(hand), K = wp(hand.userData.knuckle);
    const f = K.clone().sub(H);
    const across = f.clone().sub(axis.clone().multiplyScalar(f.dot(axis)));
    if (across.lengthSq() > 1e-8) aim(hand, K, H.clone().add(across));
    const B = live.bones;
    for (const name of [...FINGERS, 'thumb']) {
      const chain = [1, 2, 3].map((n) => B[`${name}_0${n}_${s}`]).filter(Boolean);
      if (chain.length < 2) continue;
      const end = chain[chain.length - 1];
      const w = name === 'thumb' ? 0.6 : 1;
      // Each joint curls about the shaft's direction, whichever way takes the fingertip round toward the
      // shaft's centre line (the rig's finger axes differ between the hands; this needs none of them).
      chain.forEach((b, k) => {
        const before = toLine(wp(end), P, axis);
        turn(b, qR.setFromAxisAngle(axis, CURL[k] * w));
        if (toLine(wp(end), P, axis) > before) turn(b, qR.setFromAxisAngle(axis, -2 * CURL[k] * w));
      });
    }
  };
  figure(p.sex).then((gltf) => {
    if (!gltf) return;
    const body = dress(gltf, p);
    const bones = {};
    body.traverse((o) => { if (o.isBone) bones[o.name] = o; });
    const rest = new Map(Object.values(bones).map((b) => [b, b.quaternion.clone()]));
    g.add(body);
    body.updateMatrixWorld(true);
    const pelvis = new THREE.Vector3(); bones.pelvis?.getWorldPosition(pelvis);
    const base = body.getWorldPosition(new THREE.Vector3()).y;
    body.position.y = -(pelvis.y - base - seat);
    body.position.z = -0.1;
    const mixer = new THREE.AnimationMixer(body);
    const idle = gltf.animations.find((c) => c.name === 'Idle');
    if (idle) mixer.clipAction(idle).play();
    live = { body, bones, rest, mixer };
    for (const s of ['l', 'r']) if (bones[`hand_${s}`]) bones[`hand_${s}`].userData.knuckle = bones[`middle_01_${s}`];
    g.userData.hands = [bones.hand_l, bones.hand_r];
  });
  g.userData.walk = (t, moving, stroke = strokeAt(t, moving ? 1 : 0)) => {
    const dt = last == null ? 0 : Math.min(0.1, Math.max(0, t - last));
    last = t;
    if (!live) return;
    const { body, bones: B, rest, mixer } = live;
    for (const [b, q] of rest) b.quaternion.copy(q);
    mixer.update(dt);
    body.updateMatrixWorld(true);
    body.getWorldQuaternion(inv).invert();
    // Seated, legs out straight, sitting up; the trunk winds with the paddle (the stroke comes from it).
    bend(B.thigh_l, X, -1.5); bend(B.thigh_r, X, -1.5);
    bend(B.spine_01, Y, stroke.yaw * 0.35); bend(B.spine_02, Y, stroke.yaw * 0.4); bend(B.spine_02, X, 0.12);
    bend(B.neck_01, Y, -stroke.yaw * 0.5); // eyes stay on the bow
  };
  g.userData.reach = (grips, axis, poles) => {
    if (!live) return;
    const B = live.bones;
    reachArm(B.upperarm_l, B.lowerarm_l, B.hand_l, grips[0], poles[0]);
    reachArm(B.upperarm_r, B.lowerarm_r, B.hand_r, grips[1], poles[1]);
    grip(B.hand_l, 'l', axis, grips[0]); grip(B.hand_r, 'r', axis, grips[1]);
  };
  g.userData.person = p;
  return g;
}
