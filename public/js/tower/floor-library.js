// The library: every GitHub repo is a bookcase, every open PR a book on it.
//   spine colour    the PR's health: leather tones when fine, red when its checks fail, orange with a
//                   bookmark sticking out when it conflicts, grey and leaning when nobody is on it
//   paperbacks      drafts: shorter and paler
//   returns cart    PRs merged today, waiting to be shelved
//   card catalogue  ADRs and RFCs: a drawer each; pulled out with a red card when stuck
//   lost PRs are not here: they are downstairs in the lost & found
import * as THREE from 'three';
import { R } from '../names.js';
import { esc } from '../palette.js';
import { mat, box, hash, glowMat, sign } from './kit.js';
import { bookcase, plant, pendant, chair, WOOD } from './furniture.js';
import { makeWorker } from './people.js';

const CASE = { w: 2.4, h: 2.5, d: 0.42, levels: 5, gap: 0.3 };
// Two rows of stacks: one against the back wall, one free-standing in front of it.
const ROWS = 2;
const LEATHER = [0x3a2a6b, 0x1f4d3a, 0x6b1f2a, 0x5a3a1f, 0x1f3a5a, 0x4a4a2a, 0x2a4a4a];
const BOOK_W = 0.085;
const PER_LEVEL = Math.floor((CASE.w - 0.16) / BOOK_W);

/** How wide the library needs to be for its repos. */
export function libraryNeed(nRepos) { return Math.ceil(nRepos / ROWS) * (CASE.w + CASE.gap) + 1.6; }

export function buildLibraryFloor(ctx) {
  const { g, x0, x1, D, label } = ctx;
  const mid = (x0 + x1) / 2;
  ctx.floorPick({ type: 'prs', id: '*' });
  // Reading tables with green lamps, the librarian's desk, a returns cart and the card catalogue.
  const desk = new THREE.Group();
  desk.add(box(2.4, 0.9, 0.8, mat(0x5a3d26, { rough: 0.55 }), 0, 0, 0));
  desk.add(box(2.5, 0.05, 0.9, mat(0x3b2818, { rough: 0.4 }), 0, 0.9, 0));
  desk.position.set(x1 - 2.4, 0, 2.6);
  desk.rotation.y = -0.3;
  g.add(desk);
  const librarian = makeWorker('librarian', { pose: 'stand', shirt: 0x6b1f2a });
  librarian.position.set(x1 - 2.2, 0, 1.75);
  librarian.rotation.y = -0.3;
  g.add(librarian);
  for (let i = 0; i < 2; i++) {
    const tx = mid - 2.6 + i * 3.2, tz = 2.4;
    g.add(box(2.4, 0.06, 1.1, WOOD(), tx, 0.74, tz));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.07, 0.74, 0.07, mat(0x6b4a2f), tx + sx * 1.05, 0, tz + sz * 0.45));
    for (const sx of [-1, 1]) {
      g.add(box(0.05, 0.3, 0.05, mat(0xb08d3a, { metal: 0.6, rough: 0.3 }), tx + sx * 0.6, 0.8, tz));
      g.add(box(0.36, 0.1, 0.16, glowMat(0x2f8a4a, 0.5), tx + sx * 0.6, 1.1, tz));
    }
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) { const c = chair(0x5a3d26); c.position.set(tx + sx * 0.6, 0, tz + sz * 0.9); c.rotation.y = sz > 0 ? Math.PI : 0; g.add(c); }
    const p = pendant(0xffe2b0, 0.9); p.position.set(tx, ctx.H, tz); g.add(p);
  }
  // A reader at the first table.
  const reader = makeWorker('reader', { pose: 'think' });
  reader.position.set(mid - 2.6 - 0.6, 0, 2.4 - 0.9 - 0.05);
  g.add(reader);
  g.add(plant(1.4, () => 0.7).translateX(x0 + 2.0).translateZ(D / 2 - 1));

  // Card catalogue: a cabinet of small drawers, front left.
  const CAT = { x: x0 + 1.0, z: 1.6, cols: 10, rows: 9, dw: 0.16, dh: 0.13 };
  {
    const cab = box(CAT.cols * CAT.dw + 0.08, CAT.rows * CAT.dh + 0.5, 0.5, mat(0x6b4a2f, { rough: 0.6 }), 0, 0, 0);
    cab.position.set(CAT.x + (CAT.cols * CAT.dw) / 2, 0, CAT.z);
    cab.position.y = (CAT.rows * CAT.dh + 0.5) / 2;
    g.add(cab);
    g.add(label('Card catalogue · ADRs & RFCs', 'tw-area', new THREE.Vector3(CAT.x + 0.8, 2.0, CAT.z)));
  }
  const drawerGeo = new THREE.BoxGeometry(CAT.dw - 0.02, CAT.dh - 0.02, 0.4);
  const drawers = new THREE.InstancedMesh(drawerGeo, mat(0xffffff, { rough: 0.55 }), CAT.cols * CAT.rows);
  drawers.castShadow = true;
  g.add(drawers);
  ctx.pick(drawers, (h) => (h.instanceId != null && drawers.userData.ids?.[h.instanceId] ? { type: 'doc', id: drawers.userData.ids[h.instanceId] } : { type: 'docs', id: '*' }));

  // Bookcases along the back wall, plus a cart for today's merges.
  const cases = new THREE.Group();
  g.add(cases);
  const cart = new THREE.Group();
  cart.add(box(1.6, 0.06, 0.6, mat(0x8a6a4a), 0, 0.35, 0), box(1.6, 0.06, 0.6, mat(0x8a6a4a), 0, 0.85, 0));
  for (const sx of [-1, 1]) cart.add(box(0.05, 1.0, 0.6, mat(0x5a3d26), sx * 0.78, 0, 0));
  cart.position.set(x1 - 4.8, 0, 3.6);
  g.add(cart);
  g.add(label('Returns · merged today', 'tw-area', new THREE.Vector3(x1 - 4.8, 1.6, 3.6)));

  const bookGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  let books = null, cartBooks = null, sig = '';
  const shelfOf = new Map(); // repo slug → { x, label }
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _c = new THREE.Color();

  function update(snap) {
    const repos = [...snap.repos].sort((a, b) => (b.openPrs || 0) - (a.openPrs || 0) || a.name.localeCompare(b.name));
    const prs = snap.prs.filter((p) => p.health !== 'lost');
    const merged = (snap.merged || []).filter((m) => Date.now() - m.mergedAt < 24 * 3600e3);
    const s = JSON.stringify([repos.map((r) => r.slug), prs.map((p) => p.id + p.health + (p.draft ? 'd' : '')), merged.map((m) => m.id), snap.docs.map((d) => d.id + d.stuck + d.open), R.on]);
    if (s === sig) return;
    sig = s;
    for (const o of [...cases.children]) { ctx.unpick(o); cases.remove(o); }
    shelfOf.clear();
    if (books) { ctx.unpick(books); g.remove(books); books.dispose(); }
    if (cartBooks) { ctx.unpick(cartBooks); g.remove(cartBooks); cartBooks.dispose(); }
    const total = prs.length + 4;
    books = new THREE.InstancedMesh(bookGeo, mat(0xffffff, { rough: 0.7 }), Math.max(1, total));
    books.castShadow = true;
    books.userData.ids = [];
    let n = 0;
    const perRow = Math.max(1, Math.ceil(repos.length / ROWS));
    const rowZ = [-D / 2 + 0.55, -1.7];
    repos.forEach((repo, ri) => {
      const row = Math.floor(ri / perRow), inRow = Math.min(perRow, repos.length - row * perRow);
      const span = inRow * (CASE.w + CASE.gap) - CASE.gap;
      const cx = (x0 + x1) / 2 - span / 2 + CASE.w / 2 + (ri % perRow) * (CASE.w + CASE.gap);
      const cz = rowZ[row] ?? rowZ[1];
      const bc = bookcase(CASE.w, CASE.h, CASE.d, CASE.levels);
      bc.position.set(cx, 0, cz);
      cases.add(bc);
      ctx.pick(bc, { type: 'repo-prs', id: repo.slug });
      // The repo's name on a brass plate over its case.
      const mine = prs.filter((p) => p.repo === repo.slug).sort((a, b) => a.number - b.number);
      // The repo's name on a brass plate across the top of its case.
      const plate = sign(`${R.repo(repo.name)} · ${mine.length}`, 0.24, { bg: '#c9a24a', fg: '#2a1d10', font: '700 60px Georgia, serif', pad: 22 });
      plate.scale.setScalar(Math.min(1, (CASE.w - 0.2) / plate.userData.width));
      plate.position.set(cx, CASE.h - 0.16, cz + CASE.d / 2 + 0.01);
      cases.add(plate);
      shelfOf.set(repo.slug, { x: cx, z: cz });
      const step = bc.userData.step;
      mine.forEach((p, i) => {
        const level = CASE.levels - 1 - Math.floor(i / PER_LEVEL);
        const slot = i % PER_LEVEL;
        const r = hash(p.id);
        const hgt = (p.draft ? 0.2 : 0.26) + ((r % 100) / 100) * 0.08;
        const dep = p.draft ? 0.2 : 0.28;
        const tilt = p.health === 'unattended' ? -0.18 : 0;
        if (level < 0) {
          // Overflow: stacked flat on top of the case.
          const k = i - CASE.levels * PER_LEVEL;
          _m.compose(new THREE.Vector3(cx - 1 + (k % 6) * 0.38, CASE.h + 0.02 + Math.floor(k / 6) * 0.06, cz), _q.setFromEuler(_e.set(0, 0, Math.PI / 2)), new THREE.Vector3(0.055, 0.34, dep));
        } else {
          const y = bc.userData.shelfY(level);
          _m.compose(new THREE.Vector3(cx - CASE.w / 2 + 0.1 + slot * BOOK_W + BOOK_W / 2, y, cz + 0.02), _q.setFromEuler(_e.set(0, 0, tilt)), new THREE.Vector3(BOOK_W * 0.92, Math.min(hgt, step - 0.06), dep));
        }
        books.setMatrixAt(n, _m);
        const col = p.health === 'red' ? 0xd62b20 : p.health === 'conflict' ? 0xe07a1f : p.health === 'unattended' ? 0x8c8a84 : p.draft ? 0xd9cfae : LEATHER[r % LEATHER.length];
        books.setColorAt(n, _c.set(col));
        books.userData.ids[n] = p.id;
        n++;
      });
    });
    books.count = n;
    books.instanceMatrix.needsUpdate = true;
    if (books.instanceColor) books.instanceColor.needsUpdate = true;
    g.add(books);
    ctx.pick(books, (h) => (h.instanceId != null ? { type: 'pr', id: books.userData.ids[h.instanceId] } : null));
    // Today's merges on the returns cart, lying flat.
    cartBooks = new THREE.InstancedMesh(bookGeo, mat(0xffffff, { rough: 0.7 }), Math.max(1, merged.length));
    cartBooks.userData.ids = [];
    merged.slice(0, 30).forEach((m, i) => {
      const r = hash(m.id);
      const shelf = i < 15 ? 0.41 : 0.91;
      const k = i % 15;
      _m.compose(new THREE.Vector3(x1 - 4.8 - 0.65 + (k % 5) * 0.32, shelf + Math.floor(k / 5) * 0.06, 3.6 + ((r % 3) - 1) * 0.1), _q.setFromEuler(_e.set(0, (r % 10) / 30, Math.PI / 2)), new THREE.Vector3(0.055, 0.28, 0.2));
      cartBooks.setMatrixAt(i, _m);
      cartBooks.setColorAt(i, _c.set(LEATHER[(r >> 3) % LEATHER.length]));
      cartBooks.userData.ids[i] = m.id;
    });
    cartBooks.count = Math.min(30, merged.length);
    if (cartBooks.instanceColor) cartBooks.instanceColor.needsUpdate = true;
    g.add(cartBooks);
    ctx.pick(cartBooks, (h) => (h.instanceId != null ? { type: 'merged', id: cartBooks.userData.ids[h.instanceId] } : null));

    // Card catalogue drawers: one per doc; open ones pulled out a little, stuck ones out with a red card.
    const docs = [...snap.docs].sort((a, b) => String(a.number).localeCompare(String(b.number)));
    drawers.userData.ids = [];
    for (let i = 0; i < CAT.cols * CAT.rows; i++) {
      const d = docs[i];
      const c = i % CAT.cols, r = CAT.rows - 1 - Math.floor(i / CAT.cols);
      const out = d ? (d.stuck ? 0.22 : d.open ? 0.07 : 0) : 0;
      _m.compose(new THREE.Vector3(CAT.x + c * CAT.dw + CAT.dw / 2, 0.25 + r * CAT.dh + CAT.dh / 2, CAT.z + 0.06 + out), _q.identity(), new THREE.Vector3(1, 1, 1));
      drawers.setMatrixAt(i, _m);
      drawers.setColorAt(i, _c.set(!d ? 0x6b4a2f : d.stuck ? 0xc0392b : d.open ? 0xb08d5a : 0x8a6a48));
      drawers.userData.ids[i] = d?.id;
    }
    drawers.instanceMatrix.needsUpdate = true;
    if (drawers.instanceColor) drawers.instanceColor.needsUpdate = true;
  }

  function tick(dt, t) { librarian.userData.tick(dt, t); reader.userData.tick(dt, t); }

  function locate(target) {
    if (target.type === 'repo-prs' || target.type === 'repo' || target.type === 'prs') {
      const slug = target.type === 'prs' ? String(target.id).split('~')[0] : target.id;
      const s = shelfOf.get(slug);
      if (s) return { pos: new THREE.Vector3(s.x, ctx.y + 1.2, s.z + 1), size: 6 };
      if (target.type === 'prs' || target.type === 'merged-list') return { pos: new THREE.Vector3(mid, ctx.y + 1.2, 0), size: x1 - x0 };
    }
    if (target.type === 'pr') {
      const p = ctx.snap()?.prs.find((v) => v.id === target.id);
      const s = p && shelfOf.get(p.repo);
      if (s) return { pos: new THREE.Vector3(s.x, ctx.y + 1.2, s.z + 1), size: 5 };
    }
    if (target.type === 'docs' || target.type === 'doc') return { pos: new THREE.Vector3(CAT.x + 0.8, ctx.y + 1, CAT.z), size: 6 };
    if (target.type === 'merged' || target.type === 'merged-list') return { pos: new THREE.Vector3(x1 - 4.8, ctx.y + 1, 3.6), size: 6 };
    return null;
  }
  function event(e) {
    if (e.channel === 'merge' && e.repo) { const s = shelfOf.get(e.repo); if (s) ctx.pop(new THREE.Vector3(s.x, ctx.y + CASE.h + 0.3, s.z + 0.3), 0x3ccf6e); }
  }
  return { update, tick, locate, event };
}
