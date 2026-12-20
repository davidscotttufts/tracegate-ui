// Loads the openflow3d props (meshopt-compressed GLBs) once and hands out sized clones.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as skeletonClone } from 'three/addons/utils/SkeletonUtils.js';

const FILES = { robot: 'robot.glb', station: 'packing-station.glb' };

export async function loadAssets(onProgress) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const out = {};
  let done = 0;
  await Promise.all(Object.entries(FILES).map(async ([k, f]) => {
    try {
      out[k] = await loader.loadAsync(`/assets/${f}`);
      out[k].scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    } catch (e) {
      console.warn('asset failed', f, e);
      out[k] = null;
    }
    onProgress?.(++done / Object.keys(FILES).length, k);
  }));

  const tex = new THREE.TextureLoader();
  const loadTex = (f, srgb) => {
    const t = tex.load(`/assets/${f}`);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  out.concrete = { map: loadTex('concrete-color.webp', true), normalMap: loadTex('concrete-normal.webp'), roughnessMap: loadTex('concrete-rough.webp') };
  out.cladding = loadTex('cladding-normal.webp');
  return out;
}

/** Scale an object so its largest horizontal side is `size` (or its height is `height`), base on y=0. */
export function fit(obj, { size, height } = {}) {
  const box = new THREE.Box3().setFromObject(obj);
  const s = box.getSize(new THREE.Vector3());
  const k = height ? height / s.y : size / Math.max(s.x, s.z);
  obj.scale.multiplyScalar(k);
  const box2 = new THREE.Box3().setFromObject(obj);
  obj.position.y -= box2.min.y;
  return obj;
}

export function cloneStatic(gltf) {
  return gltf ? gltf.scene.clone(true) : new THREE.Group();
}

/**
 * A robot: a skinned clone with its own mixer and Idle/Walk/Work actions, and a coloured visor band
 * so you can tell Claude from Devin from Codex at a glance.
 */
export function makeRobot(assets, { height = 1.8, tint = 0xf5b324 } = {}) {
  const root = new THREE.Group();
  let mixer = null;
  const actions = {};
  if (assets.robot) {
    const body = skeletonClone(assets.robot.scene);
    body.traverse((o) => {
      if (o.isMesh) {
        o.material = o.material.clone();
        o.castShadow = true;
        if (o.material.emissive) { o.material.emissive = new THREE.Color(tint); o.material.emissiveIntensity = 0.0; }
      }
    });
    fit(body, { height });
    root.add(body);
    mixer = new THREE.AnimationMixer(body);
    for (const clip of assets.robot.animations) actions[clip.name] = mixer.clipAction(clip);
  } else {
    const m = new THREE.Mesh(new THREE.CapsuleGeometry(height * 0.18, height * 0.55, 4, 8), new THREE.MeshStandardMaterial({ color: 0xdfe4ec }));
    m.position.y = height / 2;
    root.add(m);
  }
  // Visor band + status ring: cheap meshes that bloom.
  const visor = new THREE.Mesh(new THREE.TorusGeometry(height * 0.105, height * 0.02, 8, 24), new THREE.MeshBasicMaterial({ color: tint }));
  visor.rotation.x = Math.PI / 2;
  visor.position.y = height * 0.93;
  root.add(visor);
  const ring = new THREE.Mesh(new THREE.RingGeometry(height * 0.32, height * 0.4, 40), new THREE.MeshBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  root.add(ring);

  let current = null;
  function play(name, fade = 0.35) {
    const a = actions[name] || actions.Idle;
    if (!a || a === current) return;
    a.reset().fadeIn(fade).play();
    current?.fadeOut(fade);
    current = a;
  }
  // Desynchronise: a floor of robots in lockstep looks fake.
  play('Idle', 0);
  if (mixer) mixer.update(Math.random() * 3);
  return { root, mixer, play, visor, ring, height };
}
