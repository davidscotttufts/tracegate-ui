// Small pieces of atmosphere the views share: light shafts under a lamp or through a canopy, soft pools
// of light on the floor, sparks and steam. Each is one draw call however many there are, built from
// canvas textures (no files), and honours reduced motion (still: shown, not moving).
import * as THREE from 'three';
import { reducedMotion } from './scene.js';

const STILL = reducedMotion();

let glowT = null;
/** A soft round glow: white core fading to nothing. */
export function glowTexture() {
  if (glowT) return glowT;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  glowT = new THREE.CanvasTexture(c);
  return glowT;
}

let shaftT = null;
function shaftTexture() {
  if (shaftT) return shaftT;
  // u runs round the cone, v from its foot (0) to its top (1): bright at the lamp, gone at the floor,
  // a little streaky so it reads as light through dust.
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const x = c.getContext('2d');
  for (let i = 0; i < 128; i++) {
    const a = 0.55 + 0.45 * Math.sin(i * 0.31) * Math.sin(i * 0.07 + 1);
    const g = x.createLinearGradient(0, 128, 0, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.55, `rgba(255,255,255,${0.25 * a})`);
    g.addColorStop(1, `rgba(255,255,255,${0.9 * a})`);
    x.fillStyle = g; x.fillRect(i, 0, 1, 128);
  }
  shaftT = new THREE.CanvasTexture(c);
  shaftT.wrapS = THREE.RepeatWrapping;
  return shaftT;
}

/** A cone of light from `top` down to the floor at `foot` (radius r at the foot). */
export function lightShaft(top, foot, r, color = 0xffb766, opacity = 0.14, rTop = 0.35) {
  const h = top.distanceTo(foot); // any direction: down from a lamp, or up from a searchlight
  const geo = new THREE.CylinderGeometry(rTop, r, h, 32, 1, true);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: shaftTexture(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: true }));
  // Lean the cylinder from top to foot.
  const mid = top.clone().add(foot).multiplyScalar(0.5);
  m.position.copy(mid);
  const dir = top.clone().sub(foot).normalize();
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  m.renderOrder = 4;
  m.raycast = () => {};
  return m;
}

/** Pools of light on the floor: [x, z, radius, colour, strength] each. */
export function lightPools(list, y = 0.24) {
  const m = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), Math.max(1, list.length));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  list.forEach(([x, z, r, col, k], i) => {
    m.setMatrixAt(i, m4.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(r, 1, r)));
    m.setColorAt(i, c.set(col).multiplyScalar(k));
  });
  m.count = list.length;
  m.renderOrder = 3;
  m.raycast = () => {};
  return m;
}

/**
 * Sparks: hot points flung up and out that fall and fade. emit(pos, n) adds a burst; tick(dt) moves them.
 */
export function sparks(max = 600) {
  const pos = new Float32Array(max * 3), col = new Float32Array(max * 3);
  const vel = new Float32Array(max * 3), life = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.38, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, map: glowTexture() }));
  pts.frustumCulled = false;
  pts.raycast = () => {};
  let next = 0;
  for (let i = 0; i < max; i++) pos[i * 3 + 1] = -100;
  return {
    points: pts,
    emit(p, n = 14) {
      for (let k = 0; k < n; k++) {
        const i = next; next = (next + 1) % max;
        pos.set([p.x, p.y, p.z], i * 3);
        const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 3.5;
        vel.set([Math.cos(a) * s, 2 + Math.random() * 4, Math.sin(a) * s], i * 3);
        life[i] = 0.5 + Math.random() * 0.7;
      }
    },
    tick(dt) {
      if (STILL) return;
      for (let i = 0; i < max; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        vel[i * 3 + 1] -= 9.8 * dt;
        for (let a = 0; a < 3; a++) pos[i * 3 + a] += vel[i * 3 + a] * dt;
        if (pos[i * 3 + 1] < 0.25) { pos[i * 3 + 1] = 0.25; vel[i * 3 + 1] *= -0.3; vel[i * 3] *= 0.6; vel[i * 3 + 2] *= 0.6; }
        const k = Math.max(0, life[i]);
        // White hot, then orange, then out.
        col.set([Math.min(1, k * 2.2), Math.min(1, k * 1.3), Math.min(1, k * k * 1.2)], i * 3);
        if (life[i] <= 0) pos[i * 3 + 1] = -100;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    },
  };
}

/** Steam or smoke: soft puffs that rise, swell, drift and fade from a few vents. */
export function steam(vents, { color = 0xdfe6ee, rate = 3, rise = 1.6, size = 1.2, opacity = 0.22 } = {}) {
  const N = Math.max(8, Math.ceil(vents.length * rate * 4));
  const mat = new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, depthWrite: false, opacity });
  const g = new THREE.Group();
  const puffs = [];
  for (let i = 0; i < N; i++) {
    const s = new THREE.Sprite(mat.clone());
    s.visible = false; s.raycast = () => {};
    g.add(s);
    puffs.push({ s, age: 0, life: 0, v: null });
  }
  let acc = 0, k = 0;
  return {
    group: g,
    tick(dt) {
      acc += dt * rate * vents.length;
      while (acc >= 1 && vents.length) {
        acc -= 1;
        const p = puffs[k]; k = (k + 1) % N;
        const v = vents[Math.floor(Math.random() * vents.length)];
        p.s.position.set(v.x + (Math.random() - 0.5) * 0.3, v.y, v.z + (Math.random() - 0.5) * 0.3);
        p.age = 0; p.life = 3 + Math.random() * 2; p.s.visible = true;
        p.drift = new THREE.Vector3(0.25 + Math.random() * 0.3, rise * (0.8 + Math.random() * 0.4), (Math.random() - 0.5) * 0.3);
      }
      for (const p of puffs) {
        if (!p.s.visible) continue;
        p.age += STILL ? 0 : dt;
        const t = p.age / p.life;
        if (t >= 1) { p.s.visible = false; continue; }
        p.s.position.addScaledVector(p.drift, STILL ? 0 : dt);
        p.s.scale.setScalar(size * (0.5 + t * 2.2));
        p.s.material.opacity = opacity * Math.sin(Math.PI * Math.min(1, t * 1.4)) * (1 - t);
      }
    },
  };
}
