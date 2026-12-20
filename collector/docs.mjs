// Design records: ADRs (docs/adr) and RFCs (RFCS/, docs/rfcs). Reads only each file's header, and
// asks git once per repo when each record was last touched, so "stuck" can be measured in days.
import path from 'node:path';
import { readdir, realpath } from 'node:fs/promises';
import { readHead, run, clip, HOUR } from './util.mjs';

const DIRS = [
  { rel: 'docs/adr', kind: 'adr' }, { rel: 'docs/adrs', kind: 'adr' }, { rel: 'docs/decisions', kind: 'adr' },
  { rel: 'adr', kind: 'adr' }, { rel: 'RFCS', kind: 'rfc' }, { rel: 'rfcs', kind: 'rfc' }, { rel: 'docs/rfcs', kind: 'rfc' }, { rel: 'docs/rfc', kind: 'rfc' },
];
const DAY = 24 * HOUR;
// A Draft RFC has a 7-day comment window (a common governance rule); we allow twice that before calling it stuck.
const STUCK_DAYS = { rfc: 14, adr: 21 };
// Open stages and how long each may sit before it counts as stuck. RFC comment windows run 7 days (additive),
// 30 (breaking) or 90 (safety fix) in common RFC processes: an Active RFC is stuck only past the longest
// ordinary one. An ADR "in-progress" is being built; it is stuck when nobody has touched it in 45 days.
const STUCK_AFTER = { draft: (k) => STUCK_DAYS[k], proposed: (k) => STUCK_DAYS[k], active: () => 30, 'in-progress': () => 45 };

/** Normalise a free-text status line into a small vocabulary. */
export function normalizeStatus(raw) {
  // Status lines are often long prose ("implemented (all phases) — the blocked import was fixed…").
  // The leading words decide; the rest can only add "blocked" to a record that is still open.
  const lead = (raw || '').split(/[—–(;:,.]|\s-\s/)[0];
  const first = classify(lead);
  if (first !== 'other' && first !== 'unknown') {
    if ((first === 'proposed' || first === 'draft') && /\bblocked\b|on hold|parked|paused|waiting on/i.test(raw)) return 'blocked';
    return first;
  }
  return classify(raw);
}

function classify(raw) {
  const s = (raw || '').toLowerCase().trim();
  if (/block|on hold|hold\b|waiting|awaiting|paused|parked/.test(s)) return 'blocked';
  if (/supersed|replaced/.test(s)) return 'superseded';
  if (/reject|withdrawn|abandon|declined/.test(s)) return 'rejected';
  if (/\bin[- ]progress\b|\bpartially implemented\b|\bphase \d+ (?:implemented|shipped)/.test(s) && !/\ball phases\b/.test(s)) return 'in-progress';
  if (/implemented|done|shipped|complete/.test(s)) return 'implemented';
  if (/accepted|approved|adopted/.test(s)) return 'accepted';
  if (/active/.test(s)) return 'active';
  if (/propos|review|discussion|open/.test(s)) return 'proposed';
  if (/draft|wip|in progress/.test(s)) return 'draft';
  if (/deprecat/.test(s)) return 'superseded';
  return s ? 'other' : 'unknown';
}

function parseHeader(text) {
  const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() || null;
  // "Status: Accepted (P1 ...)" or "| **Status** | `Draft` |" or "**Status:** Proposed"
  const line = /^\s*\|\s*\*{0,2}status\*{0,2}\s*\|\s*([^|\n]+)\|/im.exec(text)?.[1]
    || /^\s*[-*]?\s*\*{0,2}status\*{0,2}\s*:\*{0,2}\s*(.+)$/im.exec(text)?.[1]
    || /^##\s*status\s*\n+\s*(.+)$/im.exec(text)?.[1]
    || '';
  return { title, statusLine: clip(line.replace(/[`*]/g, ''), 140) };
}

export async function collectDocs(root) {
  const records = [];
  const seen = new Set();
  for (const { rel, kind } of DIRS) {
    const dir = path.join(root, rel);
    // macOS is case-insensitive: RFCS/ and rfcs/ are one folder.
    const real = await realpath(dir).catch(() => null);
    if (!real || seen.has(real.toLowerCase())) continue;
    seen.add(real.toLowerCase());
    const files = (await readdir(dir).catch(() => [])).filter((f) => /^\d{3,5}.*\.md$/.test(f));
    if (!files.length) continue;
    // Last-touch time per file, from one git log call.
    const log = await run('git', ['-C', root, 'log', '--since=400.days', '--format=@%ct', '--name-only', '--', rel], { timeout: 20000, maxBuffer: 64 * 1024 * 1024 });
    const touched = new Map();
    let ts = 0;
    for (const l of (log || '').split('\n')) {
      if (l.startsWith('@')) ts = +l.slice(1) * 1000;
      else if (l && !touched.has(path.basename(l))) touched.set(path.basename(l), ts);
    }
    for (const f of files) {
      if (/^0000/.test(f)) continue; // templates
      const { title, statusLine } = parseHeader(await readHead(path.join(dir, f), 8000));
      const status = normalizeStatus(statusLine);
      const lastTouched = touched.get(f) || null;
      const idleDays = lastTouched ? (Date.now() - lastTouched) / DAY : 400;
      const open = ['draft', 'proposed', 'blocked', 'active', 'in-progress'].includes(status);
      const stuck = status === 'blocked' || (STUCK_AFTER[status] ? idleDays > STUCK_AFTER[status](kind) : false);
      records.push({
        id: `${kind}:${f.replace(/\.md$/, '')}`,
        kind,
        number: f.match(/^\d+/)[0],
        file: path.join(rel, f),
        title: clip(title, 110),
        status,
        statusLine,
        lastTouched,
        idleDays: Math.round(idleDays),
        open,
        stuck,
      });
    }
  }
  const counts = {};
  for (const r of records) {
    counts[r.kind] ??= {};
    counts[r.kind][r.status] = (counts[r.kind][r.status] || 0) + 1;
  }
  return {
    counts,
    total: records.length,
    // Only the records worth drawing: open, stuck, or touched this week.
    records: records.filter((r) => r.open || r.stuck || (r.lastTouched && Date.now() - r.lastTouched < 7 * DAY))
      .sort((a, b) => (b.stuck - a.stuck) || ((b.lastTouched || 0) - (a.lastTouched || 0))).slice(0, 80),
  };
}
