// Renderer, camera, lights, floor, bloom, picking and camera flights.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { createDeclutter } from './declutter.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

// Quality: ?quality=low|high, else low on small touch screens or devices with little memory (the
// pattern from openflow3d's autoQuality). Low drops antialiasing, shadows and bloom: a laptop already
// running a dozen agents should not also spend its GPU on glow.
export function pickQuality() {
  const q = new URLSearchParams(location.search).get('quality');
  if (q === 'low' || q === 'high') return q;
  const coarse = matchMedia('(pointer: coarse)').matches && window.innerWidth < 900;
  return coarse || (navigator.deviceMemory && navigator.deviceMemory < 4) ? 'low' : 'high';
}
export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches || new URLSearchParams(location.search).has('still');

export function createScene(container, labelContainer) {
  const quality = pickQuality();
  const low = quality === 'low';
  const renderer = new THREE.WebGLRenderer({ antialias: !low, powerPreference: low ? 'low-power' : 'high-performance' });
  renderer.setPixelRatio(low ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = !low;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const labels = new CSS2DRenderer({ element: labelContainer });
  const declutter = createDeclutter(labelContainer);
  labels.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0e14);
  scene.fog = new THREE.Fog(0x0b0e14, 140, 320);

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.5, 900);
  camera.position.set(0, 95, 120);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 6;
  controls.maxDistance = 320;
  controls.target.set(0, 0, 0);

  // Night shift: cool sky, warm work lights. Lighting follows openflow3d's "studio" preset idea:
  // a soft hemisphere plus one shadow-casting key light.
  scene.add(new THREE.HemisphereLight(0xb8c7ff, 0x1a1408, 0.55));
  const key = new THREE.DirectionalLight(0xfff1dc, 1.6);
  key.position.set(-60, 120, 80);
  key.castShadow = true;
  key.shadow.mapSize.set(low ? 1024 : 4096, low ? 1024 : 4096);
  const S = 150;
  Object.assign(key.shadow.camera, { left: -S, right: S, top: S, bottom: -S, near: 10, far: 400 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.04;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x6f8cff, 0.35);
  fill.position.set(80, 40, -60);
  scene.add(fill);

  // Bloom makes beacons, tubes and screens glow; the threshold keeps plain surfaces out of it.
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.75, 0.55, 0.82);
  bloom.enabled = !low;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setSize(window.innerWidth, window.innerHeight);
    labels.setSize(window.innerWidth, window.innerHeight);
  });

  // ----- walk mode ----------------------------------------------------------------------------
  // On foot at a robot's eye height: WASD or arrows to walk, Shift to run, drag to look, scroll to
  // step, double-click or the explorer to stroll over to something. No pointer lock, so a click
  // still inspects whatever is under the cursor.
  const EYE = 1.7;
  const walk = { on: false, yaw: 0, pitch: -0.05, keys: new Set(), goal: null, bounds: null, listeners: new Set(), fly: false, y: EYE,
    // Third person: the camera follows an avatar from behind. `body` is where you are; the camera
    // sits `dist` behind it. First person: the camera is the body.
    third: (() => { try { return localStorage.getItem('tracegate-ui.walk.third') !== '0'; } catch { return true; } })(),
    body: new THREE.Vector3(), dist: 6.5, avatar: null, moving: false,
    // A view with storeys (the office tower) says which floor a point is on; you walk on that floor.
    ground: 0, floorAt: null, step: null };
  const fwd = () => new THREE.Vector3(-Math.sin(walk.yaw), 0, -Math.cos(walk.yaw));
  function aim() {
    if (!walk.third || !walk.on) { camera.rotation.set(walk.pitch, walk.yaw, 0, 'YXZ'); return; }
    // Behind and above the avatar, looking past it the way it faces. Pitch tilts the boom.
    const f = fwd();
    const dist = walk.dist * (walk.fly ? 1.35 : 1);
    const lift = 0.28 - walk.pitch * 0.9;
    const back = Math.cos(Math.max(-1, Math.min(1.2, lift))) * dist;
    const up = Math.sin(Math.max(-1, Math.min(1.2, lift))) * dist;
    // Aim at the avatar's shoulders (on foot the body point is at eye height; in flight it is the bee).
    const chest = walk.fly ? walk.body.y - 0.1 : walk.body.y - EYE + 1.4;
    camera.position.copy(walk.body).addScaledVector(f, -back);
    camera.position.y = Math.max(walk.ground + 0.6, chest + up);
    if (walk.floorAt && !walk.fly) camera.position.y = Math.min(camera.position.y, walk.ground + 3.2); // under the ceiling
    const look = walk.body.clone().addScaledVector(f, 2.5);
    look.y = chest + 0.2 + walk.pitch * 3;
    camera.lookAt(look);
  }
  // Where "you" are: the body in third person, the camera in first.
  const here = () => (walk.third ? walk.body : camera.position);
  function placeAvatar(t) {
    const a = walk.avatar;
    if (!a) return;
    a.visible = walk.on && walk.third;
    if (!a.visible) return;
    a.position.copy(walk.body);
    a.position.y = a.userData.flying ? walk.body.y - 1.05 : walk.ground;
    a.rotation.y = walk.yaw + Math.PI; // avatars face +z; fwd() is -z at yaw 0
    a.userData.walk?.(t, walk.moving);
  }
  function setThird(on) {
    if (on === walk.third) return;
    if (walk.on) {
      if (on) walk.body.copy(camera.position);
      else camera.position.copy(walk.body);
    }
    walk.third = on;
    try { localStorage.setItem('tracegate-ui.walk.third', on ? '1' : '0'); } catch { /* private mode */ }
    if (walk.on) { aim(); placeAvatar(0); }
  }
  function setWalk(on) {
    if (on === walk.on) return walk.on;
    walk.on = on;
    walk.keys.clear();
    walk.goal = null;
    flight = null;
    if (on) {
      // Land where the orbit camera was looking, facing the same way.
      const d = controls.target.clone().sub(camera.position);
      d.y = 0;
      if (d.lengthSq() < 1e-6) d.set(0, 0, -1);
      walk.yaw = Math.atan2(-d.x, -d.z);
      walk.pitch = -0.05;
      walk.ground = walk.floorAt && !walk.fly ? walk.floorAt(controls.target) : 0;
      walk.y = walk.fly ? 3.2 : walk.ground + EYE;
      camera.position.copy(controls.target).addScaledVector(d.normalize(), -6).setY(walk.y);
      walk.body.copy(camera.position);
      controls.enabled = false;
      camera.near = 0.1; camera.updateProjectionMatrix();
      aim();
      placeAvatar(0);
    } else {
      if (walk.avatar) walk.avatar.visible = false;
      const me = walk.third ? walk.body.clone() : camera.position.clone();
      const look = me.clone().addScaledVector(fwd(), 12).setY(walk.ground);
      controls.target.copy(me).setY(walk.ground);
      controls.enabled = true;
      camera.near = 0.5; camera.updateProjectionMatrix();
      flyTo(look, { distance: 40, height: 0.6, azimuth: walk.yaw });
    }
    for (const f of walk.listeners) f(on);
    return on;
  }
  function setGround(y) {
    walk.ground = y;
    walk.y = y + EYE;
    here().y = walk.y;
    aim();
  }
  function walkTo(target, standOff) {
    // Another floor: take the lift there first.
    if (walk.floorAt && !walk.fly) { const gy = walk.floorAt(target); if (Math.abs(gy - walk.ground) > 0.01) setGround(gy); }
    const to = target.clone().setY(walk.y);
    const d = to.clone().sub(here()).setY(0);
    const len = d.length();
    if (len < 0.01) return;
    d.divideScalar(len);
    walk.goal = { pos: to.clone().addScaledVector(d, -Math.min(len, standOff)), yaw: Math.atan2(-d.x, -d.z) };
    if (reducedMotion()) { here().copy(walk.goal.pos); walk.yaw = walk.goal.yaw; walk.goal = null; aim(); }
  }
  function updateWalk(dt) {
    const k = walk.keys;
    const run = k.has('shift') ? 3 : 1;
    let mx = 0, mz = 0, turn = 0;
    if (k.has('w') || k.has('arrowup')) mz += 1;
    if (k.has('s') || k.has('arrowdown')) mz -= 1;
    if (k.has('a')) mx -= 1;
    if (k.has('d')) mx += 1;
    if (k.has('arrowleft') || k.has('q')) turn += 1;
    if (k.has('arrowright') || k.has('e')) turn -= 1;
    // Flying (the hive): Space climbs, C dives.
    if (walk.fly) walk.y = Math.max(0.8, Math.min(40, walk.y + ((k.has(' ') ? 1 : 0) - (k.has('c') ? 1 : 0)) * dt * 6 * run));
    if (mx || mz || turn) walk.goal = null;
    walk.yaw += turn * dt * 1.8;
    const f = fwd();
    const r = new THREE.Vector3(-f.z, 0, f.x);
    const step = new THREE.Vector3().addScaledVector(f, mz).addScaledVector(r, mx);
    const me = here();
    const was = me.clone();
    if (step.lengthSq()) me.addScaledVector(step.normalize(), dt * 6 * run);
    if (walk.goal) {
      const g = walk.goal;
      const to = g.pos.clone().sub(me);
      to.y = 0;
      const n = to.length();
      if (n < 0.05) walk.goal = null;
      else me.addScaledVector(to, Math.min(1, (dt * 9) / n));
      let dy = g.yaw - walk.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      walk.yaw += dy * Math.min(1, dt * 4);
    }
    // A stage can own where you may stand and how high (stairs, a lift): step(from, to, ground)
    // returns { x, z, ground }.
    const st = walk.step && !walk.fly ? walk.step(was, me, walk.ground) : null;
    if (st) {
      me.x = st.x; me.z = st.z;
      if (Math.abs(st.ground - walk.ground) > 1e-4) { walk.ground = st.ground; walk.y = st.ground + EYE; }
    }
    const b = st ? null : walk.bounds;
    if (b) {
      me.x = Math.max(b.minX, Math.min(b.maxX, me.x));
      me.z = Math.max(b.minZ, Math.min(b.maxZ, me.z));
    }
    me.y = walk.y;
    walk.moving = me.distanceToSquared(was) > 1e-6 || !!turn;
    aim();
    placeAvatar(performance.now() / 1000);
  }
  const WALK_KEYS = new Set(['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift']);
  window.addEventListener('keydown', (e) => {
    if (!walk.on || e.target.matches?.('input, textarea, select')) return;
    const key = e.key.toLowerCase();
    if (WALK_KEYS.has(key) || (walk.fly && (key === ' ' || key === 'c'))) { walk.keys.add(key); e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  window.addEventListener('keyup', (e) => walk.keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => walk.keys.clear());
  let look = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { if (walk.on) look = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', () => { look = null; });
  window.addEventListener('pointermove', (e) => {
    if (!walk.on || !look) return;
    walk.yaw -= (e.clientX - look.x) * 0.0045;
    walk.pitch = Math.max(-1.2, Math.min(1.2, walk.pitch - (e.clientY - look.y) * 0.0045));
    look = { x: e.clientX, y: e.clientY };
    walk.goal = null;
  });
  renderer.domElement.addEventListener('wheel', (e) => {
    if (!walk.on) return;
    e.preventDefault();
    walk.goal = null;
    if (walk.third) walk.dist = Math.max(2.5, Math.min(18, walk.dist + Math.sign(e.deltaY) * 0.8));
    else camera.position.addScaledVector(fwd(), -Math.sign(e.deltaY) * 1.5);
  }, { passive: false });

  // ----- camera flights -------------------------------------------------------------------------
  let flight = null;
  function flyTo(target, { distance = 28, height = 0.75, duration = 1.4, azimuth = null } = {}) {
    // height is a ratio (sine of the view angle); a bad target or ratio must never leave the camera at NaN.
    if (!target || ![target.x, target.y, target.z, distance].every(Number.isFinite)) return;
    // On foot, "fly to" becomes a stroll to a spot in front of the target.
    if (walk.on) { walkTo(target, distance ? Math.max(3, Math.min(14, distance * 0.35)) : 0); return; }
    height = Math.max(0.05, Math.min(0.98, height));
    if (reducedMotion()) duration = 0.001;
    const t = target.clone();
    const dir = camera.position.clone().sub(controls.target);
    dir.y = 0;
    if (azimuth != null) dir.set(Math.sin(azimuth), 0, Math.cos(azimuth));
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    const to = t.clone().add(dir.multiplyScalar(distance * Math.cos(Math.asin(height) * 0.9))).add(new THREE.Vector3(0, distance * height, 0));
    flight = { fromPos: camera.position.clone(), fromTarget: controls.target.clone(), toPos: to, toTarget: t, t: 0, duration };
  }
  function updateFlight(dt) {
    if (!flight) return;
    flight.t = Math.min(1, flight.t + dt / flight.duration);
    const k = flight.t < 0.5 ? 4 * flight.t ** 3 : 1 - (-2 * flight.t + 2) ** 3 / 2;
    camera.position.lerpVectors(flight.fromPos, flight.toPos, k);
    controls.target.lerpVectors(flight.fromTarget, flight.toTarget, k);
    if (flight.t >= 1) flight = null;
  }
  controls.addEventListener('start', () => { flight = null; });

  // ----- picking -------------------------------------------------------------------------------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const pickables = new Set();
  function pickAt(clientX, clientY) {
    pointer.set((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
    raycaster.setFromCamera(pointer, camera);
    // Only what is in the scene: a view that is put away keeps its pickables but is not hit.
    const inScene = (o) => { while (o.parent) o = o.parent; return o === scene; };
    const hits = raycaster.intersectObjects([...pickables].filter(inScene), true);
    // Not what is hidden, nor what a clipping plane has cut away (the tower's cutaway).
    const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
    const cut = (p) => renderer.clippingPlanes.some((pl) => pl.distanceToPoint(p) < 0);
    for (const h of hits) {
      if (!shown(h.object) || cut(h.point)) continue;
      let o = h.object;
      while (o && !o.userData.pick) o = o.parent;
      if (o?.userData.pick) {
        const pick = typeof o.userData.pick === 'function' ? o.userData.pick(h) : o.userData.pick;
        if (pick) return { ...pick, point: h.point, object: o };
      }
    }
    return null;
  }

  function label(html, className, { minor = false } = {}) {
    const el = document.createElement('div');
    el.className = `lbl ${className}${minor ? ' minor' : ''}`;
    el.innerHTML = html;
    return new CSS2DObject(el);
  }

  const clock = new THREE.Clock();
  const tickers = new Set();
  // One step of the world and one draw. The live loop feeds them the wall clock; capture (?capture)
  // feeds them simulated time, so every frame of a video is the same on any machine.
  // The lens shift: the picture's centre moved to the middle of the part of the screen the panels
  // leave free (in pixels from the window's centre), eased so opening a panel slides the view over.
  const lens = { x: 0, y: 0, tx: 0, ty: 0 };
  function updateLens(dt) {
    const k = reducedMotion() ? 1 : Math.min(1, dt * 6);
    const nx = lens.x + (lens.tx - lens.x) * k, ny = lens.y + (lens.ty - lens.y) * k;
    const settle = Math.abs(lens.tx - nx) < 0.5 && Math.abs(lens.ty - ny) < 0.5;
    const x = settle ? lens.tx : nx, y = settle ? lens.ty : ny;
    const w = window.innerWidth, h = window.innerHeight;
    if (x === lens.x && y === lens.y && (!camera.view || (camera.view.fullWidth === w && camera.view.fullHeight === h))) return;
    lens.x = x; lens.y = y;
    if (!x && !y) camera.clearViewOffset();
    else camera.setViewOffset(w, h, -x, -y, w, h);
  }
  function step(dt, t) {
    updateLens(dt);
    if (walk.on) updateWalk(dt); else updateFlight(dt);
    for (const f of tickers) f(dt, t);
    if (!walk.on) controls.update();
  }
  function draw() {
    composer.render();
    labels.render(scene, camera);
    declutter();
  }
  // Paused (the dashboard view): no frames are drawn, and nothing ticks, until a 3D view is back.
  let paused = false;
  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.1);
    if (paused) return;
    step(dt, clock.elapsedTime);
    draw();
  }

  renderer.domElement.setAttribute('role', 'application');
  renderer.domElement.setAttribute('aria-label', 'The factory floor in 3D. Use the explorer, the andon board and the ticker to navigate with the keyboard; press ? for keys.');
  return { quality, THREE, renderer, scene, camera, controls, composer, bloom, flyTo, pickAt, pickables, label, setLens: (x, y) => { lens.tx = x; lens.ty = y; }, setPaused: (on) => { paused = !!on; }, get paused() { return paused; }, onTick: (f) => (tickers.add(f), () => tickers.delete(f)), start: loop, step, draw, isFlying: () => !!flight || !!walk.goal,
    walk: { set: setWalk, toggle: () => setWalk(!walk.on), get on() { return walk.on; }, setBounds: (b) => { walk.bounds = b; }, setStep: (f) => { walk.step = f; }, onChange: (f) => walk.listeners.add(f),
      setFly: (on) => { walk.fly = !!on; if (!on) walk.y = EYE; }, get flying() { return walk.fly; },
      setThird, get third() { return walk.third; }, get position() { return here().clone(); },
      setFloorAt: (f) => { walk.floorAt = f; if (!f) walk.ground = 0; }, get ground() { return walk.ground; }, setGround,
      setAvatar: (obj) => { if (walk.avatar) scene.remove(walk.avatar); walk.avatar = obj; if (obj) { obj.visible = false; scene.add(obj); placeAvatar(0); } } } };
}
