// The tower's own kit: shared materials, canvas textures and small builders. Nothing here comes from
// the other views; everything is drawn or modelled from scratch, low-poly with a soft matte finish,
// like a painted architectural model.
import * as THREE from 'three';

export const STILL = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// Deterministic randomness, so the building looks the same on every load.
export function hash(str) { let h = 2166136261; for (const c of String(str)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }
export function rng(seed) { let s = (typeof seed === 'string' ? hash(seed) : seed) >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const mats = new Map();
/** A matte material by colour (cached). opts: rough, metal, emissive, ei, map, transparent, opacity, side. */
export function mat(color, opts = {}) {
  const key = `${color}|${JSON.stringify(opts, (k, v) => (v && v.isTexture ? v.uuid : v))}`;
  let m = mats.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color, roughness: opts.rough ?? 0.78, metalness: opts.metal ?? 0.02,
      emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.ei ?? 1,
      map: opts.map || null, transparent: !!opts.transparent, opacity: opts.opacity ?? 1,
      side: opts.side ?? THREE.FrontSide, depthWrite: opts.depthWrite ?? true,
    });
    mats.set(key, m);
  }
  return m;
}
export const glowMat = (color, i = 1.4) => mat(color, { emissive: color, ei: i, rough: 0.5 });

/** A box mesh, its base at y (not its centre). */
export function box(w, h, d, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
export function cyl(rTop, rBot, h, material, x = 0, y = 0, z = 0, seg = 16) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), material);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
/** A rounded slab: a box with bevelled edges, for desks, counters and cushions. */
export function slab(w, h, d, r, material) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -d / 2;
  r = Math.min(r, w / 2, d / 2);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r); s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d); s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 4 });
  g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, material);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
/** Make a whole group cast and receive shadows, and never block a pick unless it asks to. */
export function shadows(g, cast = true) { g.traverse((o) => { if (o.isMesh) { o.castShadow = cast; o.receiveShadow = true; } }); return g; }

// ---------------------------------------------------------------------------------- textures
function canvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
const texCache = new Map();
const cached = (k, f) => texCache.get(k) || (texCache.set(k, f()), texCache.get(k));

/** Floor finishes, each tiling 1 unit = 1 repeat, set repeat to the floor's size. */
export const floorTex = {
  oak: () => cached('oak', () => canvas(256, 256, (g) => {
    const r = rng(3);
    for (let y = 0; y < 256; y += 32) for (let x = -((y / 32) % 2) * 64; x < 256; x += 128) {
      const v = 150 + r() * 40;
      g.fillStyle = `rgb(${v + 30},${v - 5},${v - 55})`; g.fillRect(x, y, 128, 32);
      g.strokeStyle = 'rgba(60,35,15,0.35)'; g.strokeRect(x + 0.5, y + 0.5, 127, 31);
      for (let i = 0; i < 6; i++) { g.strokeStyle = `rgba(90,55,25,${0.08 + r() * 0.1})`; g.beginPath(); const yy = y + 4 + r() * 24; g.moveTo(x, yy); g.bezierCurveTo(x + 40, yy + r() * 4, x + 80, yy - r() * 4, x + 128, yy); g.stroke(); }
    }
  })),
  carpet: (hex = '#3d4a63') => cached(`carpet${hex}`, () => canvas(128, 128, (g) => {
    g.fillStyle = hex; g.fillRect(0, 0, 128, 128);
    const r = rng(9);
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '0,0,0'},${0.03 + r() * 0.05})`; g.fillRect(r() * 128, r() * 128, 1.5, 1.5); }
    g.strokeStyle = 'rgba(0,0,0,0.12)'; g.lineWidth = 2; g.strokeRect(0, 0, 128, 128);
  })),
  tile: (a = '#e9e4d8', b = '#c9c2b2') => cached(`tile${a}${b}`, () => canvas(128, 128, (g) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { g.fillStyle = (x + y) % 2 ? b : a; g.fillRect(x * 64, y * 64, 64, 64); }
    g.strokeStyle = 'rgba(0,0,0,0.12)'; g.strokeRect(0, 0, 64, 64); g.strokeRect(64, 64, 64, 64);
  })),
  concrete: () => cached('concrete', () => canvas(256, 256, (g) => {
    g.fillStyle = '#8b8a86'; g.fillRect(0, 0, 256, 256);
    const r = rng(21);
    for (let i = 0; i < 4000; i++) { g.fillStyle = `rgba(${r() > 0.5 ? '255,255,255' : '30,30,30'},${r() * 0.06})`; g.fillRect(r() * 256, r() * 256, 2, 2); }
    g.strokeStyle = 'rgba(40,40,40,0.25)'; g.lineWidth = 2; g.strokeRect(0, 0, 256, 256);
  })),
};
export function tiled(tex, rx, ry) { const t = tex.clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.needsUpdate = true; return t; }

export const brickTex = () => cached('brick', () => canvas(256, 256, (g) => {
  g.fillStyle = '#6f3a2c'; g.fillRect(0, 0, 256, 256);
  const r = rng(5);
  for (let row = 0; row < 16; row++) for (let i = -1; i < 5; i++) {
    const x = i * 64 + (row % 2) * 32, y = row * 16;
    const v = r();
    g.fillStyle = `rgb(${150 + v * 40},${70 + v * 25},${52 + v * 18})`;
    g.fillRect(x + 1, y + 1, 62, 14);
  }
}));

/** A text sign: canvas text, sized to its words. Returns { texture, aspect }. */
export function signTexture(text, { fg = '#f4efe2', bg = '#1d2a3a', font = '600 64px "Helvetica Neue", Arial, sans-serif', pad = 28, border = null } = {}) {
  const probe = document.createElement('canvas').getContext('2d');
  probe.font = font;
  const w = Math.ceil(probe.measureText(text).width + pad * 2), h = 96;
  const t = canvas(w, h, (g) => {
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    if (border) { g.strokeStyle = border; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6); }
    g.font = font; g.fillStyle = fg; g.textBaseline = 'middle'; g.fillText(text, pad, h / 2 + 3);
  });
  return { texture: t, aspect: w / h };
}
/** A flat sign mesh of a given height. */
export function sign(text, height, opts = {}) {
  const { texture, aspect } = signTexture(text, opts);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(height * aspect, height), new THREE.MeshStandardMaterial({ map: texture, roughness: 0.6, emissive: opts.glow ? 0xffffff : 0x000000, emissiveMap: opts.glow ? texture : null, emissiveIntensity: opts.glow ?? 0, transparent: opts.bg === null }));
  m.userData.width = height * aspect;
  return m;
}

/** A canvas you redraw (boards, screens): returns { tex, g, w, h, redraw(fn) }. */
export function board(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, g, w, h, redraw(fn) { fn(g, w, h); tex.needsUpdate = true; } };
}

let softT = null;
/** A soft round glow for lamps and halos. */
export function softGlow() {
  if (softT) return softT;
  softT = canvas(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.4, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  return softT;
}
export function halo(color, size, opacity = 0.7) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: softGlow(), color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  s.scale.setScalar(size);
  s.raycast = () => {};
  return s;
}

/** Pin a pick target on an object and register it; returns the object. */
export function pickable(S, list, obj, target) {
  obj.userData.pick = target;
  S.pickables.add(obj);
  list.push(obj);
  return obj;
}

/** Remove a group and free what it made (geometries; shared materials stay). */
export function dispose(g) {
  g.parent?.remove(g);
  g.traverse((o) => {
    if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
    if (o.isSprite && o.material && !o.userData.sharedMat) o.material.dispose();
    // A label's element lives in the page, not the scene: take it out too.
    if (o.isCSS2DObject) o.element.remove();
  });
}
