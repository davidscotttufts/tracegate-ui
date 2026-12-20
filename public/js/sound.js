// Sound design for the floor, synthesised with WebAudio (no sample files): a soft blip for a peer
// message, an airy whoosh for the bus, a muffled clunk for a commit on the conveyor, a two-note
// chime for a merge, and a low two-tone horn for a new critical alarm, over an ambient bed for the
// current view. Off by default; S toggles.
export function createSound({ offline = null } = {}) {
  let ctx = null;
  let master = null;
  let on = false;
  let last = -1;
  let base = 0;      // offline: when (in seconds of the soundtrack) the next sound starts
  let record = null; // capture: the events heard, with their time, for the soundtrack
  let clock = () => performance.now() / 1000;

  function ensure() {
    if (ctx) return;
    ctx = offline || new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.35;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
  }

  function tone(freq, { dur = 0.15, type = 'sine', gain = 0.3, attack = 0.005, glide = null, delay = 0 } = {}) {
    const t = ctx.currentTime + base + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (glide) o.frequency.exponentialRampToValueAtTime(glide, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  function noise({ dur = 0.5, gain = 0.15, from = 400, to = 2400, delay = 0 } = {}) {
    const t = ctx.currentTime + base + delay;
    const buf = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(from, t);
    f.frequency.exponentialRampToValueAtTime(to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + dur * 0.3);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t);
  }

  const play = {
    peer: () => { tone(880, { dur: 0.09, gain: 0.18 }); tone(1320, { dur: 0.12, gain: 0.12, delay: 0.07 }); },
    bus: () => noise({ dur: 0.7, gain: 0.12, from: 300, to: 3000 }),
    queue: () => tone(523, { dur: 0.25, type: 'triangle', gain: 0.12 }),
    commit: () => { tone(140, { dur: 0.12, type: 'square', gain: 0.06, glide: 90 }); noise({ dur: 0.08, gain: 0.05, from: 800, to: 400 }); },
    merge: () => { tone(659, { dur: 0.35, type: 'triangle', gain: 0.18 }); tone(988, { dur: 0.5, type: 'triangle', gain: 0.16, delay: 0.12 }); },
    alarm: () => { tone(330, { dur: 0.35, type: 'sawtooth', gain: 0.08 }); tone(247, { dur: 0.45, type: 'sawtooth', gain: 0.08, delay: 0.38 }); },
  };

  // ---- ambient beds: one per view, louder as more agents work; alarms still cut through ----
  //   islands  surf: noise rolling in and out
  //   office   air conditioning, barely there
  //   (the dashboard has no bed)
  let view = 'islands';
  let level = 0.5;
  let bed = null;
  let noiseBuf = null;
  function loopNoise() {
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      let b = 0;
      // Slightly brown: smoother than white noise, so the beds stay soft.
      for (let i = 0; i < d.length; i++) { b = (b + 0.04 * (Math.random() * 2 - 1)) / 1.04; d[i] = b * 3.5 + (Math.random() * 2 - 1) * 0.15; }
    }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    return src;
  }
  function lfo(freq, depth, target) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = freq; g.gain.value = depth;
    o.connect(g).connect(target);
    o.start();
    return o;
  }
  function filter(type, freq, q = 0.7) { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  const BEDS = {
    islands: (out) => {
      const n = loopNoise(); const g = ctx.createGain(); g.gain.value = 0.55; lfo(0.09, 0.45, g.gain);
      const f = filter('lowpass', 900); lfo(0.09, 500, f.frequency);
      n.connect(f).connect(g).connect(out); n.start(); return { nodes: [n], gain: 0.26 };
    },
    office: (out) => { const n = loopNoise(); n.connect(filter('highpass', 1200)).connect(filter('lowpass', 5000)).connect(out); n.start(); return { nodes: [n], gain: 0.05 }; },
  };
  function startBed() {
    stopBed();
    if (!on || !ctx || !BEDS[view]) return;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(master);
    const b = BEDS[view](out);
    bed = { out, nodes: b.nodes, base: b.gain };
    out.gain.linearRampToValueAtTime(b.gain * (0.4 + level * 0.6), ctx.currentTime + 1.5);
  }
  function stopBed() {
    if (!bed) return;
    const b = bed;
    bed = null;
    const t = ctx.currentTime;
    b.out.gain.cancelScheduledValues(t);
    b.out.gain.setValueAtTime(b.out.gain.value, t);
    b.out.gain.linearRampToValueAtTime(0, t + 0.6);
    setTimeout(() => { for (const n of b.nodes) { try { n.stop(); } catch { /* already stopped */ } } b.out.disconnect(); }, 800);
  }

  return {
    get on() { return on; },
    toggle() { on = !on; if (on) { ensure(); ctx.resume(); play.merge(); startBed(); } else stopBed(); return on; },
    /** The view whose bed to play. */
    view(id) { if (id === view) return; view = id; if (on) startBed(); },
    /** 0..1: how busy the floor is. */
    activity(x) {
      level = Math.max(0, Math.min(1, x));
      if (bed && ctx) bed.out.gain.linearRampToValueAtTime(bed.base * (0.4 + level * 0.6), ctx.currentTime + 2);
    },
    event(e) {
      const now = clock();
      if (record && play[e.channel]) record.push([now, e.channel]);
      if (!on || !ctx) return;
      if (last >= 0 && now - last < 0.09) return; // never a machine-gun
      last = now;
      play[e.channel]?.();
    },
    alarm() { if (record) record.push([clock(), 'alarm']); if (on && ctx) play.alarm(); },
    /** Capture: remember every sound with the time `now()` gives, to render the soundtrack after. */
    record(now) { record = []; clock = now; return record; },
    /** Offline: lay the bed for `viewId` and every recorded sound at its time. */
    score(cues, viewId = 'islands') {
      on = true; ensure(); view = viewId; startBed();
      let prev = -1;
      for (const [t, ch] of cues) { if (t - prev < 0.09) continue; prev = t; base = t; play[ch]?.(); }
      base = 0;
    },
  };
}

/** The soundtrack for a captured video: the view's bed plus every cue at its time, as a mono 16-bit WAV. */
export async function renderSoundtrack(cues, seconds, view = 'islands', rate = 44100) {
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * rate), rate);
  createSound({ offline: ctx }).score(cues, view);
  const pcm = (await ctx.startRendering()).getChannelData(0);
  // Normalise: the live mix is set for a laptop speaker beside you; a video needs a full level.
  // Peak to -1 dBFS, at most 8× louder, so a quiet day is not turned into hiss.
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const gain = peak > 0 ? Math.min(8, 0.89 / peak) : 1;
  for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
  const out = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const str = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); out.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 0x7fff, true);
  return new Uint8Array(out.buffer);
}
