// Small helpers shared by the collectors. No dependencies beyond Node's standard library.
import { execFile } from 'node:child_process';
import { open, stat, readFile } from 'node:fs/promises';

// Network CLIs (gh, gcloud, tracegate) each cost a process and a login check. Without a shared limit, feeds
// that come due together started dozens at once on a machine already running gates.
const NETWORK_MAX = 3;
let active = 0;
const waiting = [];
/** Run `fn` when one of `NETWORK_MAX` places is free. Local commands (git, scutil) do not queue. */
export async function limited(cmd, fn) {
  if (cmd === 'git' || cmd === 'scutil') return fn();
  if (active >= NETWORK_MAX) await new Promise((r) => waiting.push(r)); else active++;
  try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else active--; }
}

/** Run a command; resolve stdout, or null on any failure. Never throws, never runs past `timeout`. */
export function run(cmd, args, { cwd, timeout = 15000, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return limited(cmd, () => new Promise((resolve) => {
    execFile(cmd, args, { cwd, timeout, maxBuffer, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GH_PROMPT_DISABLED: '1' } }, (err, stdout, stderr) => {
      if (err) return resolve(null);
      resolve(stdout);
    });
  }));
}

/** Like run, but resolves { ok, out, err } so callers can explain a failure. */
export function runDetailed(cmd, args, opts = {}) {
  return limited(cmd, () => new Promise((resolve) => {
    execFile(cmd, args, { timeout: 15000, maxBuffer: 32 * 1024 * 1024, ...opts, env: { ...process.env, ...(opts.env || {}), GIT_OPTIONAL_LOCKS: '0' } }, (err, stdout, stderr) => {
      resolve({ ok: !err, out: stdout || '', err: (stderr || (err && err.message) || '').trim() });
    });
  }));
}

/** Read the last `bytes` of a file as text (drops the first, partial line). */
export async function readTail(file, bytes) {
  let fh;
  try {
    fh = await open(file, 'r');
    const { size } = await fh.stat();
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    let text = buf.toString('utf8');
    if (start > 0) text = text.slice(text.indexOf('\n') + 1);
    return text;
  } catch {
    return '';
  } finally {
    await fh?.close();
  }
}

/** Read the first `bytes` of a file as text. */
export async function readHead(file, bytes) {
  let fh;
  try {
    fh = await open(file, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } catch {
    return '';
  } finally {
    await fh?.close();
  }
}

export async function statOrNull(p) {
  try { return await stat(p); } catch { return null; }
}

export async function readJson(p) {
  try { return JSON.parse(await readFile(p, 'utf8')); } catch { return null; }
}

export function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

/** Map with bounded concurrency. */
export async function pmap(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch { out[k] = null; }
    }
  });
  await Promise.all(workers);
  return out;
}

export const now = () => Date.now();
export const HOUR = 3600e3;
export const MIN = 60e3;

export function clip(s, n = 120) {
  if (s == null) return '';
  s = String(s).replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

/** Stable short hash for ids. */
export function hashId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
