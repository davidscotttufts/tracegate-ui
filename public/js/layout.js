// Where everything stands. Deterministic: the same snapshot always gives the same floor plan, so
// things don't jump around between updates.
import * as THREE from 'three';

// The floor plan's spacing is configurable, per view: how big a workcell is, the walkway between
// cells, how many cells to a row, the space between halls, a dock's width at the port, and the gap
// between the campus's blocks (halls, bus, port). These are live bindings: configureSpace() sets them
// before a layout is computed, and every module that imports them reads the new values.
export let CELL_W = 14;
export let CELL_D = 12;
export let AISLE = 3;
export let DOCK_W = 7;
export let PORT_Z = -40;      // back wall of the GitHub port
export let DOCK_Z = -26;      // dock apron where PR totes wait
// A jet bridge: at (dock x, PORT_Z - 3), turned JB_YAW, its cab (2 wide) 7.1 out. A plane at the gate
// stands with its fuselage's left side against the cab, the front door 1.5 m behind the nose.
export const JB_YAW = 0.35;
const GATE_DX = -7.1 * Math.sin(JB_YAW) - 1.85, GATE_DZ = -3 - 7.1 * Math.cos(JB_YAW) - 3.5;
export let DOLLY_Z = -47;    // airside of the terminal: where each repo's dolly of merged bags stands
export let HALL_Z = 14;       // north edge of the halls
export const HUB = new THREE.Vector3(0, 0, -6);
export const GATE = new THREE.Vector3(-40, 0, -6);
export const OFFICE = new THREE.Vector3(40, 0, -6);
export let BELT_Y = 4.2;      // the conveyors' height: overhead in the factory, in the floor in the office
export let BELT_R = 0.22;
export let ZONE = 1;          // the bus, gate and design office's scale
export const TUBE_Y = 11;
let STRIDE_X = CELL_W + AISLE;
let STRIDE_Z = CELL_D + AISLE;

// Each view's defaults. The office is at office scale: a pod of desks, not a factory bay. The islands
// keep water between their islands and the city room for streets.
export const SPACE_FIELDS = [
  { key: 'cellW', label: 'Cell width', min: 6, max: 24, step: 0.5 },
  { key: 'cellD', label: 'Cell depth', min: 6, max: 22, step: 0.5 },
  { key: 'aisle', label: 'Walkway', min: 1, max: 10, step: 0.5 },
  { key: 'cols', label: 'Cells per row (0 = auto)', min: 0, max: 10, step: 1 },
  { key: 'hallGap', label: 'Between halls', min: 2, max: 30, step: 1 },
  { key: 'dockW', label: 'Dock width', min: 4, max: 12, step: 0.5 },
  { key: 'gap', label: 'Between blocks', min: 1, max: 30, step: 1 },
  { key: 'zone', label: 'Bus, gate & design office size', min: 0.5, max: 1.2, step: 0.05 },
];
export const SPACE_DEFAULTS = {
  islands: { cellW: 14, cellD: 12, aisle: 3, cols: 0, hallGap: 16, dockW: 7, gap: 12, zone: 1, beltY: 4.2, beltR: 0.22 },
  // The office: desk pods, the bus a reception, the gate a control room, conveyors brass strips in the floor.
  office: { cellW: 9, cellD: 8, aisle: 1.6, cols: 0, hallGap: 4, dockW: 5, gap: 2, zone: 0.6, beltY: 0.24, beltR: 0.07, seated: true },
};
let space = { ...SPACE_DEFAULTS.islands };

/** Set the spacing for a view: its defaults, then any overrides. Returns the spacing in force. */
export function configureSpace(view = 'islands', overrides = {}) {
  const base = SPACE_DEFAULTS[view] || SPACE_DEFAULTS.islands;
  const next = { ...base };
  for (const f of SPACE_FIELDS) {
    const v = Number(overrides[f.key]);
    if (overrides[f.key] != null && overrides[f.key] !== '' && Number.isFinite(v)) next[f.key] = Math.min(f.max, Math.max(f.min, v));
  }
  next.view = view;
  space = next;
  CELL_W = next.cellW; CELL_D = next.cellD; AISLE = next.aisle; DOCK_W = next.dockW;
  ZONE = next.zone; BELT_Y = next.beltY; BELT_R = next.beltR;
  STRIDE_X = CELL_W + AISLE; STRIDE_Z = CELL_D + AISLE;
  return { ...space };
}
export const currentSpace = () => ({ ...space });

// Fixed sizes of the campus's blocks, used to pack them: the port's depth, and the reach of the
// bus (its base, plus the office's reception desk round it), the gate and the design office.
const PORT_DEPTH = 24;   // PORT_Z (back wall) to the front of its floor
const HUB_R0 = 8.5;
const SIDE_HALF_W0 = 16; // half the width of the gate or the design office, at full size

// The hive's honeycomb: pointy-topped hexagons (vertices on the z axis), touching but for a seam.
export const HEX_R = 7.3;
const HEX_DX = Math.sqrt(3) * HEX_R;
const HEX_DZ = 1.5 * HEX_R;

/**
 * mode 'grid' (factory, city, islands, office): rows of cells with walkways between them.
 * mode 'hex' (the hive): one honeycomb, the busiest repo at its heart, the rest spiralling out.
 */
export function computeLayout(snap, mode = 'grid') {
  const L = { mode, space: { ...space }, halls: new Map(), cells: new Map(), docks: new Map(), lost: null, hub: HUB, gate: GATE, office: OFFICE };
  const sp = space;
  const HUB_R = HUB_R0 * ZONE, SIDE_HALF_W = SIDE_HALF_W0 * ZONE;
  const k = Math.max(0.6, Math.min(1.2, CELL_W / 14)); // how big other things are, relative to a factory cell

  // ---- halls: the local machine in the middle, others alternating left and right ----
  const machines = [...snap.machines].sort((a, b) => (b.local - a.local) || a.id.localeCompare(b.id));
  const repoOrder = (snap.repos || []).filter((r) => !r.remoteOnly);
  const placed = [];
  machines.forEach((m, i) => {
    const repos = m.local ? orderRepos(repoOrder, snap) : [];
    const remoteAgents = snap.agents.filter((a) => a.machine === m.id && a.remote);
    let w, d, slots = [];
    if (m.local && mode === 'hex') {
      slots = hexSpiral(repos.length).map(([q, r]) => [HEX_DX * (q + r / 2), HEX_DZ * r]);
      const xs = slots.map((p) => p[0]), zs = slots.map((p) => p[1]);
      const minX = Math.min(0, ...xs), maxX = Math.max(0, ...xs), minZ = Math.min(0, ...zs), maxZ = Math.max(0, ...zs);
      w = maxX - minX + HEX_DX + 8;
      d = maxZ - minZ + 2 * HEX_R + 8;
      slots = slots.map(([x, z]) => [x - (minX + maxX) / 2, z - (minZ + maxZ) / 2]);
    } else if (m.local) {
      const cols = sp.cols > 0 ? Math.min(sp.cols, Math.max(1, repos.length)) : Math.min(4, Math.max(2, Math.ceil(Math.sqrt(repos.length * 1.3))));
      const rows = Math.max(1, Math.ceil(repos.length / cols));
      w = cols * STRIDE_X + AISLE;
      d = rows * STRIDE_Z + AISLE + 2;
      slots = repos.map((_, k) => [-w / 2 + AISLE / 2 + STRIDE_X / 2 + (k % cols) * STRIDE_X, -d / 2 + AISLE / 2 + 1 + STRIDE_Z / 2 + Math.floor(k / cols) * STRIDE_Z]);
    } else {
      w = Math.round(30 * k);
      d = Math.round((14 + Math.max(1, Math.ceil(Math.max(1, remoteAgents.length) / 4)) * 4) * k);
    }
    placed.push({ m, w, d, repos, slots, i });
  });
  // Pack the campus from the bus outwards. North of it, the conveyors' lanes and then the halls;
  // south, the port. Both a block's gap away.
  // The halls are laid at z 0 first, then moved north once the lanes are counted.
  // The bus (the control tower) and the design office stand on the airport island now, east of the
  // terminal, so the halls come right up to the terminal across one channel of water.
  HALL_Z = 0;
  PORT_Z = -sp.gap - PORT_DEPTH;
  DOCK_Z = PORT_Z + 14;
  DOLLY_Z = PORT_Z - 4.6; // just clear of the hall's airside columns, under the jet bridges' tubes
  const hg = sp.hallGap;
  let left = -(placed[0]?.w || 0) / 2 - hg;
  let right = (placed[0]?.w || 0) / 2 + hg;
  placed.forEach((p, idx) => {
    let cx;
    if (idx === 0) cx = 0;
    else if (idx % 2 === 1) { cx = right + p.w / 2; right += p.w + hg; }
    else { cx = left - p.w / 2; left -= p.w + hg; }
    const center = new THREE.Vector3(cx, 0, HALL_Z + p.d / 2);
    const hall = { id: p.m.id, machine: p.m, center, w: p.w, d: p.d, local: p.m.local, index: idx, roof: new THREE.Vector3(cx, (TUBE_Y - 1) * ZONE, HALL_Z + p.d / 2) };
    L.halls.set(p.m.id, hall);
    if (p.m.local) {
      p.repos.forEach((r, k) => {
        const [ox, oz] = p.slots[k];
        const x = cx + ox, z = center.z + oz;
        // Commits leave by the walkway east of the cell (grid) or straight up out of the comb (hex).
        const exit = mode === 'hex' ? new THREE.Vector3(x + 2.5, 0, z - 2) : new THREE.Vector3(x + STRIDE_X / 2 - 0.6, 0, z);
        const cell = { id: r.id, repo: r, center: new THREE.Vector3(x, 0, z), hall: p.m.id, exit };
        if (mode !== 'hex') cell.table = tableFor(x, z);
        L.cells.set(r.id, cell);
      });
    } else {
      hall.bench = new THREE.Vector3(cx, 0, center.z);
    }
  });

  // ---- GitHub port: one dock per repo, in the same left-to-right order as the cells ----
  // Matching the order keeps every conveyor short and stops them crossing each other.
  const portRepos = (snap.repos || []).filter((r) => r.slug);
  const cellX = (r) => L.cells.get(r.id)?.exit.x;
  const sorted = [...portRepos].sort((a, b) => {
    const ax = cellX(a), bx = cellX(b);
    if (ax != null && bx != null) return ax - bx || a.id.localeCompare(b.id);
    if (ax != null) return -1;
    if (bx != null) return 1;
    return ((b.openPrs || 0) - (a.openPrs || 0)) || a.id.localeCompare(b.id);
  });
  const portW = sorted.length * DOCK_W;
  sorted.forEach((r, k) => {
    const x = -portW / 2 + DOCK_W / 2 + k * DOCK_W;
    L.docks.set(r.slug, { id: r.slug, repo: r, x, door: new THREE.Vector3(x, 0, PORT_Z + 10), apron: new THREE.Vector3(x, 0, DOCK_Z), belt: new THREE.Vector3(x, BELT_Y, PORT_Z + 11) });
  });
  L.portW = portW;

  // ---- conveyor lanes: where each belt turns toward its dock ----
  // Belts heading left turn in order from the leftmost exit, belts heading right from the rightmost,
  // so no horizontal run crosses another belt's vertical run.
  const runs = [...L.cells.values()].map((c) => ({ c, dock: c.repo.slug && L.docks.get(c.repo.slug) })).filter((x) => x.dock);
  const lefts = runs.filter((x) => x.dock.x < x.c.exit.x).sort((a, b) => a.c.exit.x - b.c.exit.x);
  const rights = runs.filter((x) => x.dock.x >= x.c.exit.x).sort((a, b) => b.c.exit.x - a.c.exit.x);
  lefts.forEach((x, i) => { x.c.laneZ = HALL_Z - 2.5 - i * 0.9; });
  rights.forEach((x, i) => { x.c.laneZ = HALL_Z - 2.5 - i * 0.9 - 0.45; });
  const nLanes = Math.max(1, lefts.length, rights.length + 0.5);
  const north = 2.5 + nLanes * 0.9;
  HALL_Z = north;
  for (const h of L.halls.values()) { h.center.z += north; h.roof.z += north; if (h.bench) h.bench.z += north; }
  for (const c of L.cells.values()) { c.center.z += north; c.exit.z += north; if (c.table) c.table.z += north; if (c.laneZ != null) c.laneZ += north; }

  // The control tower stands against the terminal's east end, the design office beyond it, both on the
  // airport island; the conveyors all land at carousels west of them, so none crosses either.
  const termEast = 9 + (portW + 26) / 2;
  HUB.set(termEast + 7 * ZONE, 0, PORT_Z + 12);
  OFFICE.set(HUB.x + 6 * ZONE + SIDE_HALF_W - 2, 0, PORT_Z + 12);
  // ---- the airfield, airside of the PR terminal (south of it) ----
  // A long east-west runway, a parallel taxiway between it and the terminal, and a connector at the
  // west end with the hold-short line. The release gate is that hold point: the batch in the gate is
  // the airliner holding short, waiting trains queue on the taxiway behind it, and a release that goes
  // live rolls down the runway and climbs out east. Reds are towed to the remote stands by the hangar.
  {
    const termW = portW + 26, termCx = 9;
    const len = Math.max(termW + 110, 220);
    const x0 = termCx - len / 2, x1 = termCx + len / 2;
    // The apron between the terminal and the taxiway is deep enough for an airliner nosed in at a
    // jet bridge with its tail clear of a plane taxiing past.
    const twyZ = PORT_Z - 26, rwyZ = PORT_Z - 48;
    const holdX = x0 + 30;
    // Gate stands: one at every jet bridge (world.js puts a bridge at every other dock), the airliner
    // nose-in to the north with its front door at the bridge's cab, westmost (nearest the runway's hold) first.
    const gates = [...L.docks.values()].filter((_, k) => k % 2 === 0).map((d) => d.x).sort((a, b) => a - b)
      .map((bx) => new THREE.Vector3(bx + GATE_DX, 0, PORT_Z + GATE_DZ));
    L.airfield = {
      termW, termCx, len, x0, x1, twyZ, rwyZ, holdX, gates,
      hold: new THREE.Vector3(holdX, 0, rwyZ + 12),       // the airliner holding short, nose to the runway
      queueAt: (i) => new THREE.Vector3(holdX + 13 + i * 12, 0, twyZ), // trains beyond the gates, nose west
      standAt: (i) => new THREE.Vector3(x0 + 12 + i * 13, 0, twyZ + 14), // scrubbed: remote stands
      hangar: new THREE.Vector3(x0 + 25, 0, twyZ + 36), portZ: PORT_Z,
      board: new THREE.Vector3(holdX - 12, 0, rwyZ + 13),
      prod: new THREE.Vector3(x1 - 14, 0, rwyZ + 13),
      fuel: new THREE.Vector3(x0 + 9, 0, rwyZ + 12),
      // The island under it all: terminal, apron, taxiway, runway and their margins.
      zone: { x: termCx, z: (rwyZ - 12 + PORT_Z + 27) / 2, w: len + 8, d: PORT_Z + 27 - (rwyZ - 12) },
    };
    GATE.set(holdX + 8, 0, (twyZ + rwyZ) / 2);
  }
  L.gate = GATE.clone();
  L.office = OFFICE.clone();
  L.lost = { center: new THREE.Vector3(portW / 2 + 9, 0, DOCK_Z - 2) };
  L.bounds = bounds(L);
  return L;
}

// A seat for each session round a table, in the cell's open floor west of its rack.
function tableFor(x, z) {
  const rackX = x + CELL_W / 2 - 2.4;
  const west = x - CELL_W / 2 + 0.5, east = rackX - 1.0;
  const r = Math.max(0.9, Math.min(1.75, (east - west) / 2 - 1.0, CELL_D / 2 - 1.6));
  return { x: (west + east) / 2, z: z + 0.5, r };
}
/** Where session i of n sits at a cell's table: on a ring, facing it (a second ring stands behind). */
export function seatAt(table, i) {
  const ring = Math.floor(i / 6), k = i % 6;
  const a = 0.3 + (k / 6) * Math.PI * 2 + ring * 0.5;
  const rad = table.r + 0.75 + ring * 0.9;
  return { x: table.x + Math.cos(a) * rad, z: table.z + Math.sin(a) * rad, a };
}

function bounds(L) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const add = (x, z, w, d) => { minX = Math.min(minX, x - w / 2); maxX = Math.max(maxX, x + w / 2); minZ = Math.min(minZ, z - d / 2); maxZ = Math.max(maxZ, z + d / 2); };
  for (const h of L.halls.values()) add(h.center.x, h.center.z, h.w, h.d);
  add(9, PORT_Z + 11, L.portW + 26, 26);
  if (L.airfield) { const z = L.airfield.zone; add(z.x, z.z, z.w, z.d); }
  add(L.office.x, L.office.z, 2 * SIDE_HALF_W0 * ZONE, 18 * ZONE);
  return { minX, maxX, minZ, maxZ, center: new THREE.Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2), size: Math.max(maxX - minX, maxZ - minZ) };
}

/** Axial hex coordinates in a spiral: the centre, then ring after ring. */
function hexSpiral(n) {
  const out = [[0, 0]];
  const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  for (let ring = 1; out.length < n; ring++) {
    let q = -ring, r = ring; // start at the south-west corner of the ring
    for (const [dq, dr] of dirs) for (let k = 0; k < ring && out.length < n; k++) { out.push([q, r]); q += dq; r += dr; }
  }
  return out.slice(0, n);
}

function orderRepos(repos, snap) {
  // Busiest first: in the hive that is the heart of the comb, in the grid the front row.
  const count = (r) => snap.agents.filter((a) => a.repo === r.id && !a.remote).length;
  return [...repos].sort((a, b) => count(b) - count(a) || (b.commits24h || 0) - (a.commits24h || 0) || a.id.localeCompare(b.id));
}

/** Baggage conveyor from a workcell to its carousel at the terminal: up, across, and down a chute. */
export function beltPath(cell, dock) {
  const y = BELT_Y;
  const lo = Math.min(1.1, y); // overhead belts drop to the floor at each end; floor belts stay down
  const zStreet = cell.laneZ ?? HALL_Z - 2.5;
  const pts = [
    new THREE.Vector3(cell.exit.x, lo, cell.exit.z),
    new THREE.Vector3(cell.exit.x, y, cell.exit.z - 1.5),
    new THREE.Vector3(cell.exit.x, y, zStreet),
    new THREE.Vector3(dock.x, y, zStreet),
    new THREE.Vector3(dock.x, y, DOCK_Z + 6.5),
    new THREE.Vector3(dock.x, Math.min(1.35, y), DOCK_Z + 3.7),
  ];
  return new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.05);
}

/** Bus tube from a hall roof up to the hub crown. */
export function tubePath(hall) {
  const a = hall.roof.clone();
  const b = HUB.clone().setY((TUBE_Y + 6) * ZONE);
  const mid = a.clone().lerp(b, 0.5).setY(Math.max(a.y, b.y) + 3);
  return new THREE.CatmullRomCurve3([a, a.clone().setY(TUBE_Y + 3), mid, b], false, 'catmullrom', 0.3);
}
