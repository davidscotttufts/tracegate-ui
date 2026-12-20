// The archipelago's finish: a sky dome with a sun that follows your clock (and stars at night), surf that
// breathes round every island, glints on the water, real palm fronds, rocks on the shore, a wooden pier
// off each machine's island, gulls wheeling overhead and beach torches that light at dusk. views.js
// builds the islands themselves; this adds what makes them feel like a place.
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const glowTex = () => canvasTex(64, 64, (g) => {
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
});
const glintTex = () => canvasTex(256, 256, (g, w, h) => {
  g.clearRect(0, 0, w, h);
  const r = rng(31);
  for (let i = 0; i < 160; i++) {
    const x = r() * w, y = r() * h, l = 2 + r() * 7;
    g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.6})`;
    g.fillRect(x, y, l, 1);
  }
});

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * p;
  gl_Position.z = gl_Position.w; // always at the far plane
}`;
const SKY_FRAG = `
uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; uniform vec3 sunCol; uniform float night; uniform float storm;
varying vec3 vDir;
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  vec3 col = mix(horizon, top, smoothstep(0.0, 0.6, h));
  float s = max(dot(d, normalize(sunDir)), 0.0);
  float clear = 1.0 - storm;
  float above = smoothstep(-0.01, 0.06, h); // the sun and its halo only above the horizon
  col += sunCol * (pow(s, 900.0) * 4.0 + pow(s, 80.0) * 0.35 + pow(s, 10.0) * 0.08) * clear * above;
  // Stars after dark, above the haze.
  float st = step(0.9975, hash(floor(d * 380.0))) * night * clear * smoothstep(0.06, 0.35, h);
  col += vec3(st);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function buildIslandExtras({ S, g, Z, ticks, atmos }) {
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);
  const glow = glowTex();

  // ---- sky
  const U = {
    top: { value: new THREE.Color(0x2f7fcf) }, horizon: { value: new THREE.Color(0xa9d6ee) },
    sunDir: { value: V(0.4, 0.35, -0.85) }, sunCol: { value: new THREE.Color(0xfff0c8) },
    night: { value: 0 }, storm: { value: 0 },
  };
  const dome = new THREE.Mesh(new THREE.SphereGeometry(800, 48, 24), new THREE.ShaderMaterial({ uniforms: U, vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, fog: false }));
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  g.add(dome);
  ticks.push(() => dome.position.copy(S.camera.position));
  const c1 = new THREE.Color(), c2 = new THREE.Color();
  /** From views.js's atmosphere: the haze colour at the horizon, how dark, how stormy. */
  function setSky(horizonHex, day, storm) {
    const night = 1 - day;
    U.horizon.value.set(horizonHex);
    // Zenith: deep blue by day, near black at night, slate in a storm; sunset warms the low sky.
    U.top.value.copy(c1.set(0x2f7fcf).lerp(c2.set(0x030714), night * 0.95).lerp(c2.set(0x3a4250), storm * 0.7));
    U.night.value = night; U.storm.value = storm;
    // The sun follows the clock: high at noon, down at the horizon at dusk, below it at night. It sets
    // behind the port, so the long shadows fall toward you.
    const now = new Date();
    const hr = now.getHours() + now.getMinutes() / 60;
    const elev = Math.sin(((hr - 6) / 12) * Math.PI) * 0.9;
    const az = ((hr - 12) / 12) * Math.PI * 0.8;
    U.sunDir.value.set(Math.sin(az) * 0.8, Math.max(-0.2, elev), -Math.cos(az) * 0.8 - 0.2).normalize();
    const low = 1 - Math.min(1, Math.max(0, elev) * 3);
    U.sunCol.value.copy(c1.set(0xfff3d6).lerp(c2.set(0xff8a3d), low)).multiplyScalar(elev < -0.05 ? 0 : 1);
    torchM.opacity = Math.max(0, Math.min(1, (night - 0.35) * 2)) * 0.95;
    torchL.forEach((l) => { l.visible = torchM.opacity > 0.05; });
  }

  // ---- water glints, drifting the other way from the swell
  const glint = glintTex(); glint.repeat.set(70, 70);
  const glintM = new THREE.MeshBasicMaterial({ map: glint, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xdff4ff });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(700, 700), glintM);
  sea.rotation.x = -Math.PI / 2; sea.position.y = -0.57; sea.renderOrder = 1;
  g.add(sea);
  ticks.push((dt, t) => { glint.offset.x -= dt * 0.006; glint.offset.y += dt * 0.004; glintM.opacity = (0.18 + 0.17 * (0.5 + 0.5 * Math.sin(t * 0.7))) * (1 - U.storm.value * 0.6); });

  // ---- surf: a white rim round every island that swells and fades
  const foamM = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false });
  const foams = [];
  for (const z of Z) {
    const pad = z.kind === 'hall' ? 7 : 4;
    const w = z.w + pad * 2 + 2.2, d = z.d + pad * 2 + 2.2;
    let geo;
    if (z.round) geo = new THREE.CircleGeometry(1, 64).scale(w / 2, d / 2, 1).rotateX(-Math.PI / 2);
    else {
      const s = new THREE.Shape(); const x = -w / 2, y = -d / 2, rr = Math.min(w, d) * 0.3;
      s.moveTo(x + rr, y); s.lineTo(x + w - rr, y); s.quadraticCurveTo(x + w, y, x + w, y + rr); s.lineTo(x + w, y + d - rr); s.quadraticCurveTo(x + w, y + d, x + w - rr, y + d);
      s.lineTo(x + rr, y + d); s.quadraticCurveTo(x, y + d, x, y + d - rr); s.lineTo(x, y + rr); s.quadraticCurveTo(x, y, x + rr, y);
      geo = new THREE.ShapeGeometry(s, 24).rotateX(Math.PI / 2);
    }
    const f = new THREE.Mesh(geo, foamM);
    f.position.set(z.x, -0.545, z.z); f.renderOrder = 2;
    g.add(f);
    foams.push({ f, w, d });
  }
  ticks.push((dt, t) => {
    const k = 0.5 + 0.5 * Math.sin(t * 0.9);
    foamM.opacity = 0.25 + 0.4 * (1 - k);
    for (const { f, w, d } of foams) f.scale.set(1 + (k * 1.6) / w, 1, 1 + (k * 1.6) / d);
  });

  // ---- rocks on the shore, half in the water
  const rocks = [];
  const rr = rng(77);
  for (const z of Z) {
    const pad = z.kind === 'hall' ? 7 : 4;
    const w = z.w + pad * 2, d = z.d + pad * 2;
    const n = 3 + Math.floor(rr() * 4);
    for (let i = 0; i < n; i++) {
      const a = rr() * Math.PI * 2;
      rocks.push([z.x + Math.cos(a) * (w / 2 + 0.6), z.z + Math.sin(a) * (d / 2 + 0.6), 0.5 + rr() * 1.1, rr() * 6]);
    }
  }
  const rockI = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0x7d7a73, roughness: 0.95, flatShading: true }), rocks.length);
  rocks.forEach(([x, z, s, rot], i) => rockI.setMatrixAt(i, m4.compose(V(x, -0.55, z), q.setFromEuler(new THREE.Euler(rot, rot * 2, rot * 0.5)), V(s * 1.3, s * 0.7, s))));
  rockI.castShadow = true;
  g.add(rockI);

  // ---- a wooden pier off the near shore of every machine's island
  const plankM = new THREE.MeshStandardMaterial({ color: 0x9a7650, roughness: 0.9 });
  const postM = new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 0.9 });
  for (const z of Z.filter((q) => q.kind === 'hall')) {
    const x = z.x + z.w * 0.32, z0 = z.z + z.d / 2 + 6.5, len = 9;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.16, len), plankM);
    deck.position.set(x, 0.05, z0 + len / 2); deck.castShadow = true; deck.receiveShadow = true; g.add(deck);
    for (let k = 0; k <= 4; k++) for (const sx of [-0.85, 0.85]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.4, 6), postM);
      p.position.set(x + sx, -0.45, z0 + (k / 4) * len); g.add(p);
    }
    const head = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.16, 2.2), plankM);
    head.position.set(x, 0.05, z0 + len + 0.6); head.castShadow = true; g.add(head);
  }

  // ---- beach torches: dark by day, alight after dusk
  const torchM = new THREE.SpriteMaterial({ map: glow, color: 0xffa94d, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const torchL = [];
  const stickM = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 1 });
  const tr = rng(19);
  for (const z of Z) {
    const pad = z.kind === 'hall' ? 7 : 4;
    const w = z.w + pad * 2, d = z.d + pad * 2;
    const n = z.kind === 'hall' ? 8 : 4;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + tr() * 0.3;
      const x = z.x + Math.cos(a) * (w / 2) * 0.78, zz = z.z + Math.sin(a) * (d / 2) * 0.78;
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 1.8, 5), stickM);
      stick.position.set(x, 0.9, zz); g.add(stick);
      const s = new THREE.Sprite(torchM); s.position.set(x, 1.95, zz); s.scale.setScalar(2.2); g.add(s);
      torchL.push(s);
    }
  }
  ticks.push((dt, t) => { for (let i = 0; i < torchL.length; i++) torchL[i].scale.setScalar(2.0 + 0.25 * Math.sin(t * 9 + i * 1.7)); });

  // ---- gulls: a few V-wings wheeling over the archipelago, flapping now and then
  const gullM = new THREE.MeshBasicMaterial({ color: 0xf4f4f0, side: THREE.DoubleSide });
  const wingG = new THREE.BufferGeometry().setFromPoints([V(0, 0, 0), V(0.9, 0.12, -0.25), V(0, 0, -0.35)]);
  const gr = rng(55);
  for (let i = 0; i < 12; i++) {
    const home = Z[Math.floor(gr() * Z.length)];
    const gull = new THREE.Group();
    const L = new THREE.Mesh(wingG, gullM), R = new THREE.Mesh(wingG, gullM);
    R.scale.x = -1;
    gull.add(L, R);
    const rad = 8 + gr() * 14, h = 12 + gr() * 8, sp = (0.15 + gr() * 0.2) * (gr() < 0.5 ? -1 : 1), ph = gr() * 6, flapPh = gr() * 6;
    g.add(gull);
    ticks.push((dt, t) => {
      const a = t * sp + ph;
      gull.position.set(home.x + Math.cos(a) * rad, h + Math.sin(t * 0.5 + ph) * 1.2, home.z + Math.sin(a) * rad);
      gull.rotation.y = -a + (sp > 0 ? 0 : Math.PI);
      gull.rotation.z = Math.sin(a) * 0.15;
      const flap = Math.sin(t * 0.4 + flapPh) > 0.3 ? Math.sin(t * 11 + flapPh) * 0.5 : 0.08;
      L.rotation.z = flap; R.rotation.z = -flap;
    });
  }

  return { setSky };
}
