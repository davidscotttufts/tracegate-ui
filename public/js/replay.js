// Gource-style replay of the last day: a histogram of everything that happened, a playhead you can
// drag, and the floor re-living it at 60x to 1200x. Events fire through the same effects as live
// ones; robots take the states recorded in history frames.
import { CHANNEL_COLOR, hex, hhmm } from './palette.js';

const BUCKET = 10 * 60e3;
const SPEEDS = [60, 300, 1200];

export function createReplay({ world, fx, hud, sound, source }) {
  const strip = document.getElementById('timeline');
  const canvas = strip.querySelector('canvas');
  const btn = document.getElementById('btn-replay');
  const speedBtn = document.getElementById('btn-speed');
  const label = document.getElementById('replay-at');
  let hist = null;
  let active = false;
  let playing = false;
  let at = 0;
  let speedIx = 1;
  let cursor = 0;            // index of the next event to fire
  let firedThisSecond = 0;
  let secondMark = 0;
  let clock = 0;             // seconds of playback: the effects budget counts these, not the wall clock

  async function load() {
    const r = source ? source() : await fetch('/api/history?hours=24').then((x) => x.json()).catch(() => null);
    if (!r) return null;
    // Live snapshots may have events the history file hasn't flushed yet: merge them in.
    const ids = new Set(r.events.map((e) => e.id));
    for (const e of world.snapshot?.events || []) if (!ids.has(e.id) && e.at >= r.since) r.events.push(e);
    r.events.sort((a, b) => a.at - b.at);
    return r;
  }

  function draw() {
    if (!hist) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const g = canvas.getContext('2d');
    g.scale(dpr, dpr);
    g.clearRect(0, 0, w, h);
    const span = hist.until - hist.since;
    const n = Math.ceil(span / BUCKET);
    const buckets = Array.from({ length: n }, () => ({}));
    for (const e of hist.events) {
      const b = buckets[Math.min(n - 1, Math.floor((e.at - hist.since) / BUCKET))];
      if (b) b[e.channel] = (b[e.channel] || 0) + 1;
    }
    const max = Math.max(1, ...buckets.map((b) => Object.values(b).reduce((s, v) => s + v, 0)));
    const bw = w / n;
    const order = ['commit', 'merge', 'peer', 'bus', 'queue'];
    buckets.forEach((b, i) => {
      let y = h - 12;
      for (const ch of order) {
        const v = b[ch] || 0;
        if (!v) continue;
        const bh = (v / max) * (h - 16);
        g.fillStyle = hex(CHANNEL_COLOR[ch] || 0x888888);
        g.globalAlpha = active && hist.since + i * BUCKET > at ? 0.3 : 0.85;
        g.fillRect(i * bw + 0.5, y - bh, Math.max(1, bw - 1), bh);
        y -= bh;
      }
    });
    g.globalAlpha = 1;
    g.fillStyle = '#8b93a3';
    g.font = '10px ui-sans-serif, system-ui';
    for (let t = Math.ceil(hist.since / 3 / 3600e3) * 3 * 3600e3; t < hist.until; t += 3 * 3600e3) {
      const x = ((t - hist.since) / span) * w;
      g.fillText(hhmm(t), x + 2, h - 1);
      g.fillRect(x, h - 12, 1, 3);
    }
    if (active) {
      const x = ((at - hist.since) / span) * w;
      g.fillStyle = '#f5b324';
      g.fillRect(x - 1, 0, 2, h - 10);
      g.beginPath(); g.moveTo(x - 5, 0); g.lineTo(x + 5, 0); g.lineTo(x, 6); g.fill();
    }
  }

  function frameAt(t) {
    let f = null;
    for (const x of hist.frames) { if (x.t <= t) f = x; else break; }
    return f;
  }

  function applyFrame() {
    const f = frameAt(at);
    world.setOverride(f ? new Map(f.a.map(([id, , state]) => [id, state])) : null);
  }

  function seek(t, { fire = false } = {}) {
    at = Math.max(hist.since, Math.min(hist.until, t));
    cursor = hist.events.findIndex((e) => e.at > at);
    if (cursor < 0) cursor = hist.events.length;
    if (!fire) { applyFrame(); hud.replay(hist.events.slice(0, cursor), at); draw(); }
  }

  async function enter(fromT) {
    hist = await load();
    if (!hist || !hist.events.length) { hud.toast('No history yet: it builds up while Tracegate runs'); return; }
    active = true;
    playing = true;
    document.body.classList.add('replaying');
    btn.textContent = '● Live';
    seek(fromT ?? hist.since);
    hud.announce?.('Replay started');
    hud.toast(`Replaying the last ${Math.round((hist.until - hist.since) / 3600e3)} h: ${hist.events.length} events at ${SPEEDS[speedIx]}×`);
  }

  function exit() {
    active = false;
    playing = false;
    document.body.classList.remove('replaying');
    btn.textContent = '⏮ Replay day';
    world.setOverride(null);
    hud.replay(null);
    label.textContent = '';
    draw();
  }

  function tick(dt) {
    if (!active || !playing) return;
    const prev = at;
    at = Math.min(hist.until, at + dt * 1000 * SPEEDS[speedIx]);
    clock += dt;
    if (clock - secondMark > 1) { secondMark = clock; firedThisSecond = 0; }
    let fired = false;
    while (cursor < hist.events.length && hist.events[cursor].at <= at) {
      const e = hist.events[cursor++];
      // At 1200x a busy hour is hundreds of events: animate a few per second, list them all.
      if (firedThisSecond < 6) { fx.play(e); sound?.event(e); firedThisSecond++; }
      fired = true;
    }
    if (fired || Math.floor(prev / 60e3) !== Math.floor(at / 60e3)) { applyFrame(); hud.replay(hist.events.slice(0, cursor), at); }
    label.textContent = `${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })} · ${SPEEDS[speedIx]}×`;
    draw();
    if (at >= hist.until) { hud.toast('Caught up: back to live'); exit(); }
  }

  btn.addEventListener('click', () => (active ? exit() : enter()));
  speedBtn.addEventListener('click', () => { speedIx = (speedIx + 1) % SPEEDS.length; speedBtn.textContent = `${SPEEDS[speedIx]}×`; });
  let dragging = false;
  const toT = (e) => { const r = canvas.getBoundingClientRect(); return hist.since + ((e.clientX - r.left) / r.width) * (hist.until - hist.since); };
  canvas.addEventListener('pointerdown', async (e) => {
    if (!active) { await enter(); if (!active) return; }
    dragging = true; playing = false; canvas.setPointerCapture(e.pointerId); seek(toT(e));
  });
  canvas.addEventListener('pointermove', (e) => { if (dragging) seek(toT(e)); });
  canvas.addEventListener('pointerup', () => { dragging = false; playing = true; });
  window.addEventListener('resize', draw);

  // Show the live day's shape even before replaying.
  setTimeout(async () => { if (!active) { hist = await load(); draw(); } }, 3000);
  setInterval(async () => { if (!active) { hist = await load(); draw(); } }, 60000);

  return {
    tick, enter, exit,
    /** Playback speed, in simulated seconds per second (capture sets any value). */
    setSpeed(x) { const i = SPEEDS.indexOf(x); if (i >= 0) speedIx = i; else { SPEEDS.push(x); speedIx = SPEEDS.length - 1; } speedBtn.textContent = `${x}×`; },
    get span() { return hist ? { since: hist.since, until: hist.until, events: hist.events.length } : null; }, get active() { return active; }, togglePause: () => { if (active) playing = !playing; } };
}
