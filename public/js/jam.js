// Where's the jam: a heat overlay on the floor showing where work is stuck, and why. Each repo's cell
// glows from clear to amber to red by how much is waiting there: red PRs and red gates, conflicts,
// PRs nobody holds, PRs idle for days, sessions stalled, and jobs queued for the heavy slot.
// The scoring is in jam-score.js (pure, tested); this draws it.
import * as THREE from 'three';
import { scoreJams } from './jam-score.js';
import { CELL_W } from './layout.js';

export { scoreJams };

const COLD = new THREE.Color(0xf5b324);
const HOT = new THREE.Color(0xff3b2f);

export function createJamOverlay({ scene, world }) {
  const group = new THREE.Group();
  group.name = 'jam';
  group.visible = false;
  scene.add(group);
  // A soft radial glow (bright core, fading rim), tinted per cell from amber to red.
  const geo = new THREE.PlaneGeometry(2, 2);
  const tex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.55)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  })();
  let jams = [];
  const discs = new Map();
  function sync(snap) {
    jams = scoreJams(snap);
    const L = world.layout;
    const live = new Set();
    for (const j of jams) {
      const cell = L?.cells.get(j.id);
      if (!cell || j.heat < 0.08) continue;
      live.add(j.id);
      let d = discs.get(j.id);
      if (!d) {
        d = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        d.rotation.x = -Math.PI / 2;
        d.renderOrder = 2;
        group.add(d);
        discs.set(j.id, d);
      }
      d.position.set(cell.center.x, 0.26, cell.center.z); // just above the cell's own floor (0.215)
      d.userData.heat = j.heat;
      d.material.color.copy(COLD).lerp(HOT, j.heat);
    }
    for (const [id, d] of discs) if (!live.has(id)) { group.remove(d); d.material.dispose(); discs.delete(id); }
  }
  function tick(t) {
    if (!group.visible) return;
    for (const d of discs.values()) {
      const h = d.userData.heat;
      const pulse = 0.5 + 0.5 * Math.sin(t * (1.2 + 2.5 * h));
      d.scale.setScalar((7 + 4 * h + pulse * 1.5 * h) * Math.min(1, CELL_W / 16)); // no bigger than the cell
      d.material.opacity = 0.35 + 0.6 * h * (0.7 + 0.3 * pulse);
    }
  }
  return {
    sync,
    tick,
    set(on) { group.visible = on; },
    get on() { return group.visible; },
    get jams() { return jams; },
  };
}
