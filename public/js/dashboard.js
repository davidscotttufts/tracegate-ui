// The dashboard view. First, Delivery: for each repo, is finished work getting out, and if not, why. Then the
// executive picture, drawn with brand-film's animated scenes
// (vendor/brand-film, played by motion.js): four headline figures, throughput and utilisation over
// the day, the delivery pipeline with its bottleneck, and the backlog by repo. Each plays once when
// it first shows and again when its figures change. Below it, the operating cards: what the 3D views show that the fixed panels do not, as cards. The panels stay
// on screen around it and are not repeated here: the tiles (counts), the explorer (machines, sessions
// and their state, repos), Needs you (every alarm), the ticker (every event) and the feeds in the top
// bar. Every row opens the same inspector (data-t targets).
//
//   At work         what each busy session is doing right now
//   Pull requests   open PRs by health, per repo
//   Release queue   what is gating or deploying now, the ledger's slots, production
//   Heavy slot      this machine's one-at-a-time heavy step and who waits for it
//   CI & fleet      each GitHub repo's version and Actions, green ones included
//   Tracegate       the tracegate-ci fleet: versions, lanes, misses, red runs, the broker
//   Design docs     ADRs and RFCs by status
//   Worktrees       per repo: how many, uncommitted work, what is stale
import { esc, hex, ago, hhmm, STATE_COLOR, HEALTH_COLOR, DOC_COLOR } from './palette.js';
import { R } from './names.js';
import { deployTargetsRows } from './deploytargets.js';
import { mountMotion } from './motion.js';
import statCounter from './vendor/brand-film/scenes/stat-counter.mjs';
import annotatedChart from './vendor/brand-film/scenes/dataviz/annotated-chart.mjs';
import isoProcess from './vendor/brand-film/scenes/iso/iso-process.mjs';
import physicsBars from './vendor/brand-film/scenes/physics/physics-bars.mjs';

const T = (t) => esc(JSON.stringify(t));
const dot = (c) => `<span class="db-dot" style="background:${typeof c === 'number' ? hex(c) : c}"></span>`;
const n = (x) => (x == null ? '—' : x);
const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
const BUSY = new Set(['working', 'thinking']);
const short = (slug) => String(slug || '').split('/').pop();

function card(id, title, sub, body, { wide = false, tone = '' } = {}) {
  return `<section class="db-card${wide ? ' wide' : ''}${tone ? ` ${tone}` : ''}" data-card="${id}"><header><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ''}</header><div class="db-body">${body}</div></section>`;
}
// A row that opens a target in the inspector.
const row = (t, html, cls = '') => `<button class="db-row${cls ? ` ${cls}` : ''}" data-t="${T(t)}">${html}</button>`;
// A bar split into coloured parts, for counts by kind.
function bar(parts) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  if (!total) return '<div class="db-bar empty"></div>';
  return `<div class="db-bar">${parts.filter((p) => p.n).map((p) => `<i style="flex:${p.n};background:${hex(p.c)}" title="${esc(p.label)}: ${p.n}"></i>`).join('')}</div>
    <div class="db-legend">${parts.filter((p) => p.n).map((p) => `<span>${dot(p.c)}${esc(p.label)} <b>${p.n}</b></span>`).join('')}</div>`;
}
const empty = (s) => `<p class="db-empty">${s}</p>`;

function atWork(s) {
  // The explorer lists every session and its state; this is what the busy ones are doing.
  const list = s.agents.filter((a) => BUSY.has(a.state)).sort((a, b) => (b.lastActivity || 0) - (a.lastActivity || 0));
  const body = list.length ? `<div class="db-list">${list.slice(0, 40).map((a) => {
    const subs = (a.subagents || []).filter((x) => !x.finished).length;
    const repo = s.repos.find((r) => r.id === a.repo);
    return row({ type: 'agent', id: a.id }, `${dot(STATE_COLOR[a.state] ?? STATE_COLOR.idle)}<b>${esc(R.agent(a.name))}</b><span class="db-muted">${esc(repo ? R.repo(repo.name) : a.remote ? R.host(a.machine || '') : '')}</span><span class="db-grow">${esc(R.text(a.lastTool ? `${a.lastTool.name} · ${a.lastTool.summary || ''}` : a.title || ''))}</span>${subs ? `<span class="db-pill">${subs} sub</span>` : ''}<time>${ago(a.lastActivity)}</time>`);
  }).join('')}</div>` : empty('Nobody is working right now.');
  return card('work', 'At work', `${list.length} busy`, body);
}

const lasted = (ms) => (ms >= 48 * HOUR ? `${Math.round(ms / (24 * HOUR))} days` : ms >= HOUR ? `${Math.round(ms / HOUR)} h` : `${Math.max(1, Math.round(ms / 60e3))} min`);
// Is finished work getting out? One line per repo that has any, worst first; the rest are only counted.
const DS = { stalled: ['Stalled', 'bad'], unknown: ['Unknown', 'warn'], moving: ['Moving', 'good'], clear: ['Clear', ''] };
export function deliverySection(s, now = Date.now()) {
  const all = s.delivery || [];
  if (!all.length) return '';
  const rows = all.filter((d) => d.ready || d.state === 'unknown');
  const quiet = all.length - rows.length;
  const stalled = rows.filter((d) => d.state === 'stalled');
  const ready = rows.reduce((a, d) => a + d.ready, 0);
  const slowed = Object.values(s.feeds || {}).find((f) => f.slowed)?.slowed;
  const headline = stalled.length
    ? `${stalled.map((d) => esc(R.repo(short(d.slug)))).join(', ')} ${stalled.length === 1 ? 'has' : 'have'} stopped shipping`
    : ready ? `${plural(ready, 'PR')} ready to merge, and work is moving` : 'Nothing is waiting to merge';
  return `<section class="db-delivery${stalled.length ? ' alert' : ''}" aria-label="Delivery">
    <h2>${headline}</h2>
    ${rows.length ? `<div class="db-scroll"><table class="db-table"><thead><tr><th>Repo</th><th>State</th><th title="proven by checks or a local review, no conflicts, not a draft">Ready</th><th>Longest wait</th><th>Last merge</th><th title="merged in the last 24 hours">24 h</th><th>Drafts</th><th title="failing, unproven or in conflict">Not ready</th></tr></thead><tbody>
    ${rows.map((d) => {
      const [label, tone] = DS[d.state] || DS.unknown;
      return `<tr data-t="${T({ type: 'prs', id: d.slug })}"><td><b>${esc(R.repo(short(d.slug)))}</b></td><td><em class="${tone}">${label}</em></td><td>${d.ready}</td><td>${d.oldestReadyAt ? lasted(now - d.oldestReadyAt) : '—'}</td><td>${d.lastMergeAt ? ago(d.lastMergeAt) : 'over a day ago'}</td><td>${d.merged24h}</td><td>${d.drafts}</td><td>${d.blocked}</td></tr>
      ${d.why && d.state === 'stalled' ? `<tr class="db-why"><td colspan="8">${esc(R.text(d.why))}</td></tr>` : ''}`;
    }).join('')}</tbody></table></div>` : ''}
    <p class="db-muted">${[quiet ? `${plural(quiet, 'other repo')} with nothing waiting` : '', slowed ? `Data may be older than usual: ${esc(slowed)}` : ''].filter(Boolean).join('. ')}</p></section>`;
}

function prs(s) {
  const H = ['ok', 'red', 'conflict', 'lost', 'unattended'];
  const counts = H.map((h) => ({ label: h, n: s.prs.filter((p) => p.health === h).length, c: HEALTH_COLOR[h] }));
  const byRepo = new Map();
  for (const p of s.prs) { const r = byRepo.get(p.repo) || { open: 0, red: 0, conflict: 0, lost: 0 }; r.open++; if (r[p.health] !== undefined) r[p.health]++; byRepo.set(p.repo, r); }
  const repos = [...byRepo].sort((a, b) => (b[1].red + b[1].conflict + b[1].lost) - (a[1].red + a[1].conflict + a[1].lost) || b[1].open - a[1].open);
  const body = `${bar(counts)}
    <table class="db-table"><thead><tr><th>Repo</th><th>Open</th><th>Red</th><th>Conflict</th><th>Lost</th></tr></thead><tbody>
    ${repos.slice(0, 14).map(([slug, r]) => `<tr data-t="${T({ type: 'repo-prs', id: slug })}"><td>${esc(R.repo(short(slug)))}</td><td>${r.open}</td><td class="${r.red ? 'bad' : ''}">${r.red}</td><td class="${r.conflict ? 'warn' : ''}">${r.conflict}</td><td class="${r.lost ? 'bad' : ''}">${r.lost}</td></tr>`).join('')}
    </tbody></table>`;
  return card('prs', 'Pull requests', `${s.prs.length} open`, body, { tone: counts[1].n + counts[3].n ? 'alert' : '' });
}

function queue(s) {
  const q = s.queue || {};
  const active = (q.active || []).filter((a) => !a.stale);
  const slots = q.slots || [];
  const SL = { done: 0x4ade80, red: 0xff4d4f, running: 0x5aa9ff, queued: 0x9aa1ad };
  const body = `<div class="db-kv">
      <span>Coordinator</span><b>${esc(R.agent(String(q.coordinator || '—')))}</b>
      <span>Production</span><b>${esc(q.production?.commit ? String(q.production.commit).slice(0, 9) : '—')}</b>
      <span>Running now</span><b>${active.length + slots.filter((x) => x.state === 'running').length}</b>
      <span>Waiting</span><b>${slots.filter((x) => x.state === 'queued').length}</b></div>
    ${active.length ? `<h4>On the bus</h4><div class="db-list">${active.map((a) => row({ type: 'queue', id: '*' }, `${dot(0x5aa9ff)}<b>${esc(a.kind || 'gate')}</b><span class="db-muted">${esc(R.host(a.host || ''))}</span><span class="db-grow">${esc((a.prs || []).join(' '))}</span><time>${ago(a.startedAt)}</time>`)).join('')}</div>` : ''}
    ${s.deployTargets?.projects?.length ? `<h4>Deploy targets</h4><div class="db-list">${deployTargetsRows(s.deployTargets, { R, row, dot })}</div>` : ''}
    <h4>Ledger</h4><div class="db-list">${[...slots].reverse().slice(0, 10).map((x) => row({ type: 'slot', id: x.id }, `${dot(SL[x.state] ?? 0x6b7280)}<b>${esc(x.num)}</b><span class="db-muted">${esc(x.kind)} · ${esc(R.agent(x.owner || ''))}</span><span class="db-grow">${esc(R.text(x.status))}</span>`)).join('') || empty('No slots in the ledger.')}</div>`;
  return card('queue', 'Release queue', `${slots.length} slots`, body, { tone: slots.some((x) => x.state === 'red') ? 'alert' : '' });
}

function heavy(s) {
  const h = s.heavy;
  if (!h) return '';
  const slot = h.slot;
  const body = `<div class="db-kv">
      <span>Holder</span><b>${slot?.owner ? `${esc(R.text(slot.owner))}${slot.alive === false ? ' <em class="bad">(dead)</em>' : ''}` : 'free'}</b>
      <span>Since</span><b>${slot?.startedAt ? ago(slot.startedAt) : '—'}</b>
      <span>Waiting</span><b>${(h.waiting || []).length}</b>${h.source === 'tracegate' ? `
      <span>Broker</span><b>${h.used ?? 0} / ${h.capacity ?? '?'} tokens${h.pressure && h.pressure !== 'ok' ? ` · ${esc(h.pressure)}` : ''}</b>` : ''}</div>
    ${(h.waiting || []).length ? `<div class="db-list">${h.waiting.slice(0, 8).map((w) => row({ type: 'heavy', id: 'slot' }, `${dot(0xf5b324)}<span class="db-grow">${esc(R.text(w.label || w.owner || ''))}</span><time>${ago(w.since)}</time>`)).join('')}</div>` : ''}
    ${(h.trainLocks || []).length ? `<h4>Merge-train locks</h4><div class="db-list">${h.trainLocks.map((l) => row({ type: 'heavy', id: 'slot' }, `${dot(l.alive === false ? 0xff4d4f : 0x4ade80)}<b>${esc(R.repo(short(l.repo)))}</b><span class="db-grow">${esc(R.text(String(l.prs || '')))}</span>`)).join('')}</div>` : ''}`;
  return card('heavy', 'Heavy slot', slot?.owner ? 'busy' : 'free', body, { tone: slot?.alive === false ? 'alert' : '' });
}

function fleet(s) {
  const list = [...s.repos.filter((r) => r.fleet).map((r) => ({ ...r.fleet, id: r.id })), ...(s.fleet || []).map((f) => ({ ...f, id: f.slug }))].filter((f) => !f.archived);
  if (!list.length) return '';
  const rows = list.map((f) => {
    const fail = (f.actions || []).filter((a) => /failure|timed_out|startup_failure/.test(a.last?.conclusion || ''));
    const streak = Math.max(0, ...(f.actions || []).map((a) => a.failStreak || 0));
    const deployBad = (f.deploys || []).some?.((d) => /failure|error/i.test(d.state || ''));
    const alerts = f.alerts?.total || 0;
    const tone = alerts || deployBad ? 'bad' : fail.length ? 'warn' : '';
    return { f, fail, streak, deployBad, alerts, tone };
  }).sort((a, b) => (b.tone === 'bad') - (a.tone === 'bad') || (b.tone === 'warn') - (a.tone === 'warn'));
  // Security alerts are rare: a pill by the repo's name when there are any, not a column of dashes.
  const body = `<table class="db-table fixed"><colgroup><col style="width:42%"><col style="width:18%"><col></colgroup><thead><tr><th>Repo</th><th>Version</th><th>Actions</th></tr></thead><tbody>
    ${rows.map(({ f, fail, streak, deployBad, alerts }) => {
      const ci = (f.actions || []).length ? (fail.length ? `${fail.length} failing${streak > 1 ? ` (${streak} in a row)` : ''}` : 'green') : '—';
      const full = `${ci}${deployBad ? ' · deploy failed' : ''}`;
      return `<tr data-t="${T({ type: 'repo', id: f.id })}"><td>${esc(R.repo(short(f.slug || f.id)))}${alerts ? ` <span class="db-pill bad" title="open Dependabot security alerts">${plural(alerts, 'alert')}</span>` : ''}</td><td>${esc(f.version || '—')}</td>
      <td class="${fail.length || deployBad ? 'warn' : ''}" title="${esc(full)}">${esc(full)}</td></tr>`;
    }).join('')}</tbody></table>`;
  return card('fleet', 'CI &amp; fleet', `${list.length} repos on GitHub`, body, { tone: rows.some((r) => r.tone === 'bad') ? 'alert' : '' });
}

function tracegate(s) {
  const t = s.tracegate;
  if (!t) return '';
  if (t.error) return card('tracegate', 'Tracegate', 'unavailable', empty(esc(t.error)));
  const crit = (t.alarms || []).filter((a) => a.severity === 'critical').length, warn = (t.alarms || []).filter((a) => a.severity === 'warn').length;
  const body = `<table class="db-table"><thead><tr><th>Project</th><th>Version</th><th>Lanes</th><th>Misses</th><th>Red</th></tr></thead><tbody>
    ${(t.projects || []).map((p) => {
      if (!p.ok) return `<tr><td>${esc(R.repo(p.name))}</td><td colspan="4" class="bad">${esc(p.error)}</td></tr>`;
      const v = p.versions || {};
      const ver = v.installed ? `${esc(v.installed)}${v.behind ? ` <em class="warn" title="behind ${esc(v.reference)}">↓</em>` : ''}` : v.vendored ? `<span title="a vendored copy">${esc(v.vendored.version || '?')} <em class="db-muted">vend.</em></span>` : v.declared ? `<span title="declared, not installed in this checkout">${esc(v.declared)} <em class="db-muted">decl.</em></span>` : '—';
      const lanes = (p.lanes || []).map((l) => `${esc(l.name)} <em class="${l.mode === 'enforce' ? 'good' : l.entryBar?.recentMiss ? 'bad' : ''}">${esc(l.mode)}</em>${l.savings?.projectedPct != null ? ` ${l.savings.projectedPct}%` : ''}`).join(', ') || '—';
      const misses = (p.lanes || []).reduce((a, l) => a + (l.misses?.untriaged || 0), 0);
      const repo = p.git?.remote ? s.repos.find((r) => r.slug === p.git.remote) : null;
      return `<tr${repo ? ` data-t="${T({ type: 'repo', id: repo.id })}"` : ''}><td>${esc(R.repo(p.name))}</td><td>${ver}</td><td>${lanes}</td><td class="${misses ? 'warn' : ''}">${misses ? `${misses} untriaged` : (p.lanes || []).length ? '0' : '—'}</td><td>${(p.red || []).length || '—'}</td></tr>`;
    }).join('')}</tbody></table>
    ${t.broker ? `<p class="db-muted">Broker ${t.broker.used}/${t.broker.capacity} tokens in use, ${t.broker.queued.length} queued.</p>` : '<p class="db-muted">The broker is not running on this machine.</p>'}
`;
  return card('tracegate', 'Tracegate', `${(t.projects || []).length} projects · v${esc(t.tool?.version || '?')}${crit ? ` · ${crit} critical` : warn ? ` · ${plural(warn, 'warning')}` : ''}`, body, { wide: true, tone: crit ? 'alert' : '' });
}

function docs(s) {
  // Blocked and stuck records are alarms in Needs you; this is the whole pipeline by status.
  const d = s.docs || [];
  const S = ['draft', 'proposed', 'active', 'in-progress', 'blocked', 'accepted', 'implemented'];
  const counts = S.map((k) => ({ label: k, n: d.filter((x) => x.status === k).length, c: DOC_COLOR[k] }));
  return card('docs', 'Design docs', `${d.length} ADRs and RFCs`, bar(counts));
}

function worktrees(s) {
  const list = s.repos.filter((r) => r.worktrees?.length).map((r) => {
    const w = r.worktrees;
    const dirty = w.filter((x) => x.dirty).length;
    const stale = w.filter((x) => !x.main && Date.now() - (x.touchedAt || 0) > 3 * 86400e3).length;
    return { r, count: w.length, dirty, stale };
  }).sort((a, b) => b.count - a.count);
  if (!list.length) return '';
  const body = `<table class="db-table"><thead><tr><th>Repo</th><th title="worktrees">Trees</th><th title="with uncommitted work">Dirty</th><th title="untouched for 3 days">Stale</th><th title="commits in the last 24 hours">24 h</th></tr></thead><tbody>
    ${list.map(({ r, count, dirty, stale }) => `<tr data-t="${T({ type: 'repo', id: r.id })}"><td>${esc(R.repo(r.name))}</td><td>${count}</td><td class="${dirty ? 'warn' : ''}">${dirty || '—'}</td><td class="${stale ? 'warn' : ''}">${stale || '—'}</td><td>${n(r.commits24h)}</td></tr>`).join('')}</tbody></table>`;
  return card('worktrees', 'Worktrees', `${list.reduce((a, x) => a + x.count, 0)} across ${plural(list.length, 'repo')}`, body);
}

// ------------------------------------------------------------------ the executive picture
const HOUR = 3600e3;
let history = null, historyAt = 0, historyLoading = false;
async function loadHistory(onLoad) {
  if (historyLoading || Date.now() - historyAt < 5 * 60e3) return;
  historyLoading = true;
  try { history = await fetch('/api/history?hours=24').then((r) => r.json()); historyAt = Date.now(); onLoad?.(); } catch { /* keep the last */ }
  historyLoading = false;
}
// Twelve two-hour buckets ending with the current hour, oldest first.
function buckets(now = Date.now()) {
  const end = Math.ceil(now / HOUR) * HOUR;
  return Array.from({ length: 12 }, (_, i) => { const from = end - (12 - i) * 2 * HOUR; return { from, to: from + 2 * HOUR, label: `${String(new Date(from).getHours()).padStart(2, '0')}:00` }; });
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

function figures(s) {
  const slots = s.queue?.slots || [];
  const done = slots.filter((x) => x.state === 'done').length, red = slots.filter((x) => x.state === 'red').length;
  const atRisk = s.prs.filter((p) => ['red', 'conflict', 'lost'].includes(p.health)).length;
  let util = null;
  const frames = (history?.frames || []).filter((f) => f.t > Date.now() - 24 * HOUR);
  if (frames.length) {
    let busy = 0, all = 0;
    for (const f of frames) for (const [, , st, m] of f.a) { if (m !== s.host || st === 'offline') continue; all++; if (st === 'working' || st === 'thinking') busy++; }
    util = pct(busy, all);
  }
  return [
    { t: { type: 'merged-list', id: '*' }, counter: { to: s.merged.length, easing: 'ease-out-expo' }, label: 'PRs merged today, per GitHub' },
    { t: { type: 'agents', id: '*' }, counter: { to: util ?? 0, suffix: '%', easing: 'ease-out-expo' }, label: util == null ? 'Agent utilisation: gathering the day' : 'Of session time spent working, 24 h' },
    { t: { type: 'queue', id: '*' }, counter: { to: pct(done, done + red), suffix: '%', easing: 'ease-out-expo' }, label: `Gates and deploys green (${done} of ${done + red})` },
    { t: { type: 'prs', id: '*' }, counter: { to: atRisk, easing: 'ease-out-expo' }, label: 'PRs at risk: failing, in conflict or lost' },
  ];
}

function throughput() {
  const ev = history?.events || [];
  const rows = buckets().map((b) => ({ label: b.label, value: ev.filter((e) => e.channel === 'merge' && e.at >= b.from && e.at < b.to).length }));
  const commits = ev.filter((e) => e.channel === 'commit').length;
  const peak = rows.reduce((a, r, i) => (r.value > rows[a].value ? i : a), 0);
  const total = rows.reduce((a, r) => a + r.value, 0);
  return {
    seed: 5, kicker: 'Throughput · 24 h', title: 'Shipped, by hour',
    chart: { kind: 'bar', units: 'PRs merged', source: 'GitHub merges seen by Tracegate', axisMin: 0, axisMax: Math.max(4, Math.ceil(rows[peak].value * 1.25)), rows },
    highlight: total ? { row: peak, note: `Peak: ${rows[peak].value} merged` } : undefined,
    caption: `${total} merges and ${commits} commits seen on the floor in the last 24 hours.`,
    ramp: 'sequential', pencilStyle: 'classic',
  };
}

function utilisation(s) {
  const frames = history?.frames || [];
  const local = (f) => f.a.filter(([, , st, m]) => m === s.host && st !== 'offline');
  const rows = buckets().map((b) => {
    const fs = frames.filter((f) => f.t >= b.from && f.t < b.to);
    const avg = fs.length ? fs.reduce((a, f) => a + local(f).filter(([, , st]) => st === 'working' || st === 'thinking').length, 0) / fs.length : 0;
    return { label: b.label, value: Math.round(avg * 10) / 10 };
  });
  const seats = Math.max(1, ...frames.map((f) => local(f).length));
  const low = rows.reduce((a, r, i) => (r.value < rows[a].value ? i : a), 0);
  return {
    seed: 9, kicker: 'Utilisation · 24 h', title: 'Agents at work',
    chart: { kind: 'line', units: 'Sessions busy', source: 'Session states, sampled every 20 s', axisMin: 0, axisMax: seats, rows },
    highlight: frames.length ? { row: low, note: `Quietest: ${rows[low].value} of ${seats}` } : undefined,
    caption: `Sessions working or thinking on this machine, averaged over each two hours, of ${seats} at most.`,
    format: { decimals: 1 }, pencilStyle: 'classic',
  };
}

function pipeline(s) {
  const open = s.prs.filter((p) => !p.draft);
  // The collector's rule: proven by checks or a local gate, no conflicts.
  const ready = open.filter((p) => p.ready).length;
  const slots = s.queue?.slots || [];
  const inTrain = slots.filter((x) => x.state === 'running' || x.state === 'queued').length + (s.queue?.active || []).filter((a) => !a.stale).length;
  const since = Date.now() - 24 * HOUR;
  const shipped = slots.filter((x) => x.kind === 'deploy' && x.state === 'done' && (x.at || 0) > since).length;
  const steps = [
    { label: 'Open', figure: String(open.length), unit: 'PRs', shape: 'block', icon: 'box' },
    { label: 'Ready to merge', figure: String(ready), unit: 'mergeable', shape: 'house', icon: 'box' },
    { label: 'In the train', figure: String(inTrain), unit: 'running', shape: 'tower', icon: 'sack' },
    { label: 'Merged', figure: String(s.merged.length), unit: 'in 24 h', shape: 'silo', icon: 'sack' },
    { label: 'In production', figure: String(shipped), unit: 'deploys', shape: 'spark', icon: 'sun' },
  ];
  const counts = [open.length, ready, inTrain, s.merged.length, shipped];
  steps.forEach((st, i) => { st.count = Math.min(24, Math.max(0, counts[i])); });
  // The bottleneck: the step where the most work stops moving on.
  let worst = 0, gap = -1;
  for (let i = 0; i < counts.length - 1; i++) { const g = counts[i] - counts[i + 1]; if (g > gap) { gap = g; worst = i; } }
  return {
    seed: 3, title: 'Delivery pipeline', subtitle: 'Where the work is now, from open PR to production',
    steps, inset: { step: worst, caption: gap > 0 ? `Bottleneck: ${gap} stop here` : 'Flowing' },
  };
}

function backlog(s) {
  const by = new Map();
  for (const p of s.prs) if (!p.draft) by.set(p.repo, (by.get(p.repo) || 0) + 1);
  const bars = [...by].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([slug, v]) => ({ label: R.repo(short(slug)).slice(0, 24), value: v }));
  return { title: 'Open PRs by repo: where to put agents next', bars: bars.length ? bars : [{ label: 'none', value: 0 }] };
}

let execMounts = null;
function renderExec(el, s) {
  if (!execMounts) {
    el.innerHTML = `
      <div class="db-kpis">${[0, 1, 2, 3].map((i) => `<button class="db-kpi" data-k="${i}"><span class="db-kpi-label"></span></button>`).join('')}</div>
      <div class="db-charts">
        <button class="db-chart" data-c="tput" data-t="${T({ type: 'merged-list', id: '*' })}" aria-label="Shipped, by hour"></button>
        <button class="db-chart" data-c="util" data-t="${T({ type: 'agents', id: '*' })}" aria-label="Agents at work"></button>
        <button class="db-chart" data-c="pipe" data-t="${T({ type: 'queue', id: '*' })}" aria-label="Delivery pipeline"></button>
        <button class="db-chart" data-c="back" data-t="${T({ type: 'prs', id: '*' })}" aria-label="Open PRs by repo"></button>
      </div>`;
    const q = (sel) => el.querySelector(sel);
    execMounts = {
      kpis: [0, 1, 2, 3].map((i) => mountMotion(q(`[data-k="${i}"]`), statCounter, { seconds: 1.6 })),
      tput: mountMotion(q('[data-c="tput"]'), annotatedChart, { seconds: 7.2, ground: 'card' }),
      util: mountMotion(q('[data-c="util"]'), annotatedChart, { seconds: 7.2, ground: 'card' }),
      pipe: mountMotion(q('[data-c="pipe"]'), isoProcess, { seconds: 7, ground: 'card' }),
      back: mountMotion(q('[data-c="back"]'), physicsBars, { seconds: 3.5, ground: 'card' }),
    };
  }
  figures(s).forEach((f, i) => {
    // The figure counts up on the canvas; its label is page text, so it stays legible at tile size.
    const tile = el.querySelector(`[data-k="${i}"]`);
    tile.dataset.t = JSON.stringify(f.t);
    tile.querySelector('.db-kpi-label').textContent = f.label;
    tile.setAttribute('aria-label', `${f.counter.to}${f.counter.suffix || ''}: ${f.label}`);
    execMounts.kpis[i].set({ counter: f.counter, label: ' ' }, `${f.counter.to}`);
  });
  // A chart plays again only when what it shows changes.
  const keyed = (m, params) => m.set(params, JSON.stringify(params));
  if (history) { keyed(execMounts.tput, throughput()); keyed(execMounts.util, utilisation(s)); }
  keyed(execMounts.pipe, pipeline(s));
  keyed(execMounts.back, backlog(s));
}

/** Draw the dashboard into `el` from a snapshot. Cheap enough to run on every snapshot. */
export function renderDashboard(el, s) {
  if (!el || !s) return;
  if (!el.querySelector('.db-exec')) { el.innerHTML = '<div class="db-first"></div><section class="db-exec" aria-label="The executive picture"></section><h2 class="db-h">Operations</h2><div class="db-ops"></div>'; execMounts = null; }
  const keep = el.scrollTop;
  el.querySelector('.db-first').innerHTML = deliverySection(s);
  renderExec(el.querySelector('.db-exec'), s);
  loadHistory(() => renderExec(el.querySelector('.db-exec'), s));
  el.querySelector('.db-ops').innerHTML = `<div class="db-grid">${[atWork(s), queue(s), prs(s), fleet(s), tracegate(s), heavy(s), worktrees(s), docs(s)].filter(Boolean).join('')}</div>`;
  el.scrollTop = keep;
}

/** Clicks on a row open its target; `open(target)` is the app's inspector. */
export function wireDashboard(el, open) {
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    try { open(JSON.parse(b.dataset.t)); } catch { /* not a target */ }
  });
}
