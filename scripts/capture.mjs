// Render the floor to video, frame by frame, with sound. No dependencies: it drives an installed
// Chrome over the DevTools protocol (Node's own WebSocket) and pipes the frames to ffmpeg.
//
//   node scripts/capture.mjs out.mp4 [--speed 300] [--fps 30] [--seconds 60] [--width 1920 --height 1080]
//                                    [--tour] [--privacy] [--demo] [--no-sound] [--view islands (the default with --tour)] [--url http://127.0.0.1:4777]
//
// The page is opened with ?capture: it has no wall clock, and window.render(t) draws exactly video
// time t. So the video is the same however slowly a frame renders. It replays the last day of
// history at --speed (simulated seconds per video second). --seconds caps the length. --privacy turns
// on codenames and masked text, which is what you want before you post the video anywhere.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (k) => args.includes(`--${k}`);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const VALUED = new Set(['--speed', '--fps', '--seconds', '--width', '--height', '--view', '--url']);
const out = args.find((a, i) => !a.startsWith('--') && !VALUED.has(args[i - 1])) || 'tracegate-ui.mp4';
const fps = +opt('fps', 30);
const width = +opt('width', 1920);
const height = +opt('height', 1080);
const base = opt('url', 'http://127.0.0.1:4777');
const CHROME = process.env.CHROME_PATH || ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!CHROME) { console.error('No Chrome found: set CHROME_PATH'); process.exit(1); }

const q = new URLSearchParams({ capture: '', dryrun: '', speed: opt('speed', '300') });
if (flag('tour')) q.set('tour', '');
if (flag('privacy')) q.set('privacy', '');
if (flag('demo')) q.set('demo', '');
// A capture runs in a fresh browser profile, which opens on the dashboard: the tour is a 3D camera
// flight, so without --view it would film a static table. The tour defaults to the islands.
const view = opt('view', flag('tour') ? 'islands' : null);
if (view) q.set('view', view);
const url = `${base}/?${q.toString().replace(/=(&|$)/g, '$1')}`;

// ---- Chrome, headless, with its own throwaway profile
const profile = mkdtempSync(path.join(tmpdir(), 'tracegate-ui-capture-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio',
  `--window-size=${width},${height}`, '--hide-scrollbars', '--enable-gpu', '--ignore-gpu-blocklist', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill(); } catch { /* gone */ } try { rmSync(profile, { recursive: true, force: true }); } catch { /* fine */ } };
process.on('exit', cleanup);
let port = null;
for (let i = 0; i < 100 && !port; i++) {
  await new Promise((r) => setTimeout(r, 100));
  try { port = readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ }
}
if (!port) { console.error('Chrome did not start'); process.exit(1); }
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let id = 0;
const pending = new Map();
ws.onmessage = (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
  else if (msg.method === 'Runtime.exceptionThrown') console.error('page error:', msg.params.exceptionDetails?.exception?.description?.split('\n')[0]);
};
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
await send('Page.enable');
await send('Page.navigate', { url });
for (let i = 0; i < 300; i++) { if (await evaluate('typeof window.render === "function" && !!window.renderReady').catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
const duration = await evaluate('window.renderReady');
const seconds = Math.min(+opt('seconds', duration || 60), duration || 60);
const frames = Math.max(1, Math.round(seconds * fps));
console.log(`${url}\n${seconds.toFixed(1)} s of video, ${frames} frames at ${width}×${height}`);

// ---- frames → ffmpeg
const sound = !flag('no-sound');
const videoOut = sound ? path.join(profile, 'video.mp4') : out;
const ffmpeg = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', videoOut], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((res, rej) => ffmpeg.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exited with ${c}`)))));
const t0 = Date.now();
for (let f = 0; f < frames; f++) {
  await evaluate(`window.render(${(f / fps).toFixed(6)})`);
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  if (!ffmpeg.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => ffmpeg.stdin.once('drain', r));
  if (f % fps === 0) process.stdout.write(`\rframe ${f + 1}/${frames}  ${((Date.now() - t0) / (f + 1)).toFixed(0)} ms/frame`);
}
ffmpeg.stdin.end();
await done;

// ---- the soundtrack, rendered offline in the page, then muxed in
if (sound) {
  const chunks = await evaluate('window.soundtrack()');
  let b64 = '';
  for (let i = 0; i < chunks; i++) b64 += await evaluate(`window.soundChunk(${i})`);
  const wav = path.join(profile, 'sound.wav');
  writeFileSync(wav, Buffer.from(b64, 'base64'));
  await new Promise((res, rej) => spawn('ffmpeg', ['-y', '-loglevel', 'error', '-i', videoOut, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-shortest', out], { stdio: 'inherit' })
    .on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg mux exited with ${c}`)))));
}
ws.close();
console.log(`\n${out}: ${frames} frames (${(frames / fps).toFixed(1)} s) in ${((Date.now() - t0) / 1000).toFixed(0)} s${sound ? ', with sound' : ''}`);
process.exit(0);
