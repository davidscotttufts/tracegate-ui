// A machine's floor: open-plan desks, one office worker per session. What they are doing is what the
// session is doing: typing (working), hand on chin (thinking), leaning back with a coffee (idle),
// reading the terminal (a shell). Subagents are temps standing at the desk with a clipboard. The
// release manager has the glass corner office, with a headset. A machine that is offline has its
// lights off and a CLOSED sign on the door.
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, board, glowMat, hash, sign, STILL } from './kit.js';
import { desk, cubicle, chair, plant, kitchenette, glassPanel, cabinet } from './furniture.js';
import { makeWorker } from './people.js';

// Cubicles: 2.2 × 2.4 m, desk at the back, partitions behind and to the left, the worker's back to
// you so you see their screen. Three rows: two back to back, an aisle, one at the front.
const CELL = { w: 2.2, rowZ: [-3.3, -0.9, 2.3] };
const OFFICE = { w: 3.4, z1: -1.8 }; // the release manager's glass office, back left
const STATE_POSE = { working: 'type', thinking: 'think', idle: 'lean', shell: 'sip' };
const STATE_DOT = { working: '#46e08a', thinking: '#f5b324', idle: '#8a93a3', shell: '#5aa1ff' };

/** How wide this machine's floor needs to be for n desks (plus the corner office and kitchen). */
export function machineNeed(n) {
  const officeCols = Math.ceil(OFFICE.w / CELL.w);
  const cols = Math.ceil((Math.max(1, n - 1) + 2 * officeCols) / 3);
  return cols * CELL.w + 1.2;
}

// Screens: one canvas per state, shared, scrolled by texture offset for "working".
const screens = {};
function screenFor(state) {
  if (screens[state]) return screens[state];
  const b = board(128, 80);
  b.redraw((g, w, h) => {
    g.fillStyle = state === 'idle' ? '#10243a' : '#0d1117'; g.fillRect(0, 0, w, h);
    if (state === 'working' || state === 'thinking') {
      const r = (i) => (Math.sin(i * 12.9898) * 43758.5453) % 1;
      for (let y = 4; y < h; y += 6) {
        let x = 6 + Math.abs(r(y)) * 16;
        const n = 2 + Math.floor(Math.abs(r(y + 1)) * 4);
        for (let k = 0; k < n; k++) { const len = 8 + Math.abs(r(y * k + 3)) * 26; g.fillStyle = ['#7ee787', '#79c0ff', '#ffa657', '#d2a8ff', '#c9d1d9'][Math.floor(Math.abs(r(y + k)) * 5)]; g.fillRect(x, y, len, 3); x += len + 4; }
      }
    } else if (state === 'shell') {
      g.fillStyle = '#7ee787'; g.font = '10px monospace';
      for (let i = 0; i < 5; i++) g.fillText(i === 4 ? '$ █' : '$ ' + '─'.repeat(4 + (i * 7) % 9), 6, 14 + i * 13);
    } else {
      const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#1c3d5a'); gr.addColorStop(1, '#3a1c5a');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
  });
  b.tex.wrapT = THREE.RepeatWrapping;
  // Screens light themselves: unlit, so they glow in a dark office.
  screens[state] = new THREE.MeshBasicMaterial({ map: b.tex, toneMapped: false });
  screens[state].userData.tex = b.tex;
  return screens[state];
}

export function buildMachineFloor(ctx, machine) {
  const { S, g, x0, x1, D, H, picks, label } = ctx;
  const parts = { desks: new Map(), sig: '' };
  // ---- fixed: the release manager's glass corner office, a water cooler, plants, the floor sign
  const ox = x0 + OFFICE.w / 2;
  const oz = (-D / 2 + 0.3 + OFFICE.z1) / 2;
  const gp1 = glassPanel(OFFICE.w, 2.4); gp1.position.set(ox, 0, OFFICE.z1); g.add(gp1);
  const gp2 = glassPanel(OFFICE.z1 + D / 2 - 0.3, 2.4); gp2.rotation.y = Math.PI / 2; gp2.position.set(x0 + OFFICE.w, 0, oz); g.add(gp2);
  g.add(box(OFFICE.w - 0.6, 0.02, 2.0, mat(0x7a4a3a, { rough: 0.95 }), ox, 0.01, oz));
  const rmDeskAt = new THREE.Vector3(ox, 0, oz + 0.2);
  g.add(cabinet(3).translateX(x0 + 0.4).translateZ(-D / 2 + 0.7));
  g.add(plant(1.1, () => 0.4).translateX(x0 + OFFICE.w - 0.45).translateZ(-D / 2 + 0.75));
  const cooler = kitchenette(); cooler.scale.setScalar(0.85); cooler.position.set(x1 - 1.9, 0, 0.35); g.add(cooler);
  for (const [px, pz] of [[x1 - 0.45, D / 2 - 0.6], [x0 + 0.45, 0.4]]) g.add(plant(1.0, () => (hash(`${machine.id}${px}${pz}`) % 100) / 100).translateX(px).translateZ(pz));
  const nm = sign(R.host(machine.name).toUpperCase(), 0.34, { bg: null, fg: '#5a4a3a', font: '800 64px "Helvetica Neue", Arial, sans-serif' });
  nm.position.set((x0 + x1) / 2 + 1.5, H - 0.28, -D / 2 + 0.32);
  g.add(nm);
  const closed = sign('CLOSED', 0.36, { bg: '#7a1f1f', fg: '#fff' });
  closed.position.set(ox, 1.8, OFFICE.z1 + 0.03);
  closed.visible = false;
  g.add(closed);
  ctx.floorPick({ type: 'machine', id: machine.id });

  const deskRoot = new THREE.Group();
  g.add(deskRoot);
  // The free cubicles, front row first (it is nearest you), left to right.
  const cells = [];
  {
    const cols = Math.floor((x1 - x0) / CELL.w);
    const officeCols = Math.ceil(OFFICE.w / CELL.w);
    for (const [r, z] of [[2, CELL.rowZ[2]], [1, CELL.rowZ[1]], [0, CELL.rowZ[0]]]) for (let c = 0; c < cols; c++) {
      if (r < 2 && c < officeCols) continue;
      const x = x0 + c * CELL.w + CELL.w / 2;
      if (r === 2 && x > x1 - 2.6 && x < x1) { /* the water cooler sits in the aisle, not in a cell */ }
      cells.push({ x, z, face: Math.PI });
    }
  }
  const placeDesk = (i) => cells[i] || { x: x1 - 1, z: CELL.rowZ[2] + (i - cells.length) * 0.3, face: Math.PI };

  function makeDesk(a, at, rm) {
    const grp = new THREE.Group();
    grp.position.set(at.x, 0, at.z);
    grp.rotation.y = 0;
    // A cubicle (the desk at its back, so the worker's back is to you), or the manager's desk.
    const d = rm ? desk({ seed: a.id, w: 1.8, top: 0x6b4a2f }) : cubicle({ seed: a.id });
    d.position.z = rm ? 0.35 : 0;
    grp.add(d);
    const c = chair(rm ? 0x1f1f1f : 0x2d3a40);
    c.position.z = rm ? -0.35 : 0.1;
    if (!rm) c.rotation.y = Math.PI;
    grp.add(c);
    const w = makeWorker(a.name || a.id, { headset: rm });
    w.position.z = rm ? -0.32 : 0.12;
    if (!rm) w.rotation.y = Math.PI;
    grp.add(w);
    const tag = label(`<span class="st"></span>${esc(R.agent(a.name))}<span class="tool"></span>`, 'tw-tag', new THREE.Vector3(0, 2.15, -0.3), { type: 'agent', id: a.id });
    grp.add(tag);
    // Pick: the whole desk, chair and person.
    ctx.pick(grp, { type: 'agent', id: a.id });
    deskRoot.add(grp);
    return { grp, desk: d, worker: w, tag, temps: [], state: null, toolAt: 0 };
  }

  function layout(snap) {
    const agents = snap.agents.filter((a) => (a.machine || a.host) === machine.id || (a.host === machine.id));
    const rm = new Set((snap.releaseManagers || []).filter((r) => r.machine === machine.id).map((r) => r.agentId));
    const sig = agents.map((a) => a.id).join(',') + '|' + [...rm].join(',');
    if (sig === parts.sig) return agents;
    parts.sig = sig;
    for (const d of parts.desks.values()) { ctx.unpick(d.grp); d.grp.parent?.remove(d.grp); }
    parts.desks.clear();
    let i = 0;
    const rmAgent = agents.find((a) => rm.has(a.id) || a.releaseManager);
    for (const a of agents) {
      if (a === rmAgent) { parts.desks.set(a.id, makeDesk(a, { x: rmDeskAt.x, z: rmDeskAt.z - 0.3, face: 0 }, true)); continue; }
      parts.desks.set(a.id, makeDesk(a, placeDesk(i++), false));
    }
    if (!rmAgent) {
      // An empty corner office: the release manager is elsewhere.
      const d = desk({ seed: 'rm', w: 1.9, top: 0x6b4a2f });
      d.position.set(rmDeskAt.x, 0, rmDeskAt.z + 0.05);
      deskRoot.add(d);
      const c = chair(0x1f1f1f); c.position.set(rmDeskAt.x, 0, rmDeskAt.z - 0.65); deskRoot.add(c);
      parts.desks.set('__rm', { grp: d, temps: [], isEmpty: true });
    }
    return agents;
  }

  function update(snap) {
    const m = snap.machines.find((v) => v.id === machine.id) || machine;
    const agents = layout(snap);
    const online = m.online !== false;
    closed.visible = !online;
    ctx.setLights(online ? (agents.length ? 1 : 0.55) : 0.18);
    for (const a of agents) {
      const d = parts.desks.get(a.id);
      if (!d) continue;
      if (d.desk.userData.lamp) d.desk.userData.lamp.glow.visible = online;
      const st = a.state in STATE_POSE ? a.state : 'idle';
      if (d.state !== st) {
        d.state = st;
        d.worker.userData.pose(STATE_POSE[st]);
        d.desk.userData.screen.material = screenFor(st);
      }
      const el = d.tag.element;
      el.querySelector('.st').style.background = STATE_DOT[st] || '#888';
      el.querySelector('.tool').textContent = a.lastTool ? `${a.lastTool.name} · ${R.text(a.lastTool.summary || '')}`.slice(0, 60) : st;
      // Subagents at work: temps beside the desk, up to three.
      const live = (a.subagents || []).filter((s) => !s.finished).slice(0, 3);
      const key = live.map((s) => s.id).join(',');
      if (key !== d.tempKey) {
        d.tempKey = key;
        for (const t of d.temps) { ctx.unpick(t); t.parent?.remove(t); }
        d.temps = live.map((s, k) => {
          const t = makeWorker(`${a.id}/${s.id}`, { clipboard: true, pose: 'clipboard' });
          t.scale.setScalar(0.92);
          // In the cubicle's open side, looking over the worker's shoulder.
          t.position.set(0.75 + k * 0.38, 0, 0.75 + k * 0.32);
          t.rotation.y = Math.PI + 0.5;
          d.grp.add(t);
          ctx.pick(t, { type: 'sub', id: `${a.id}/${s.id}` });
          return t;
        });
      }
    }
  }

  let scroll = 0;
  function tick(dt, t) {
    for (const d of parts.desks.values()) {
      if (d.isEmpty) continue;
      d.worker.userData.tick(dt, t);
      for (const tmp of d.temps) tmp.userData.tick(dt, t);
    }
    if (!STILL) { scroll += dt * 0.08; for (const k of ['working']) if (screens[k]) screens[k].userData.tex.offset.y = scroll; }
  }

  function locate(target) {
    if (target.type === 'agent') { const d = parts.desks.get(target.id); if (d) return { pos: d.grp.getWorldPosition(new THREE.Vector3()).setY(ctx.y + 1), size: 6 }; }
    if (target.type === 'sub') { const d = parts.desks.get(target.id.slice(0, target.id.lastIndexOf('/'))); if (d) return { pos: d.grp.getWorldPosition(new THREE.Vector3()).setY(ctx.y + 1), size: 6 }; }
    if (target.type === 'machine' && target.id === machine.id) return { pos: new THREE.Vector3((x0 + x1) / 2, ctx.y + 1, 0), size: 22 };
    return null;
  }

  /** A tool call: the worker's screen flashes and a sheet of paper flies off the printer. */
  function event(e) {
    for (const id of e.agents || []) {
      const d = parts.desks.get(id);
      if (!d || d.isEmpty) continue;
      ctx.pop(d.grp.getWorldPosition(new THREE.Vector3()).setY(ctx.y + 2.4));
    }
  }

  return { update, tick, locate, event, glow: glowMat };
}
