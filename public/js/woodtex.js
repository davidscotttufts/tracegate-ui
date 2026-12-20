// A timber plank texture (the islands' pale teak decks). Canvas-drawn, no files.
import * as THREE from 'three';

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function canvasTex(w, h, draw, { repeat = [1, 1], srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Timber floor: long planks of warm oak with grain (or any base colour: the islands use pale teak).
export const woodTex = (base = [120, 82, 52]) => canvasTex(512, 512, (g, w, h) => {
  const r = rng(9);
  const rows = 16, ph = h / rows;
  for (let i = 0; i < rows; i++) {
    let x = -r() * 200;
    while (x < w) {
      const len = 140 + r() * 220;
      const tone = 0.82 + r() * 0.3;
      g.fillStyle = `rgb(${Math.round(base[0] * tone)},${Math.round(base[1] * tone)},${Math.round(base[2] * tone)})`;
      g.fillRect(x, i * ph, len, ph);
      for (let k = 0; k < 6; k++) {
        g.strokeStyle = `rgba(60,36,18,${0.12 + r() * 0.18})`; g.lineWidth = 1;
        const y = i * ph + 2 + r() * (ph - 4);
        g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + len * 0.3, y + (r() - 0.5) * 4, x + len * 0.6, y + (r() - 0.5) * 4, x + len, y); g.stroke();
      }
      g.fillStyle = 'rgba(25,15,8,0.7)'; g.fillRect(x + len - 1, i * ph, 2, ph);
      x += len;
    }
    g.fillStyle = 'rgba(25,15,8,0.6)'; g.fillRect(0, i * ph, w, 1.5);
  }
});
