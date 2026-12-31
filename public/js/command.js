// ⌘K: one search for everything on the floor (bees, cells, PRs, ADRs, machines, alarms, feeds) and
// every action (views, walk, tour, replay, sound, privacy…). Enter goes there; Tab opens what you can
// do with it; a leading ">" lists actions only.
import { R } from './names.js';
import { repoName } from './forge.js';
import { esc, hex, STATE_COLOR, HEALTH_COLOR, DOC_COLOR, repoColor } from './palette.js';

const $ = (s) => document.querySelector(s);

export function createCommand({ snapshot, select, menu, actions }) {
  const root = document.createElement('div');
  root.id = 'cmd';
  root.className = 'modal';
  root.hidden = true;
  root.innerHTML = `<div class="cmd-card" role="dialog" aria-modal="true" aria-label="Find or run">
    <label class="cmd-input"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2"/></svg>
      <input id="cmd-q" type="text" autocomplete="off" spellcheck="false" placeholder="Find a session, repo, PR, ADR… or type > for actions" aria-controls="cmd-list" aria-autocomplete="list">
      <kbd>esc</kbd></label>
    <div id="cmd-list" role="listbox" aria-label="Results"></div>
    <div class="cmd-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> go there</span><span><kbd>⇥</kbd> what you can do</span><span class="sp"><kbd>&gt;</kbd> actions only</span></div>
  </div>`;
  document.body.appendChild(root);
  const q = root.querySelector('#cmd-q');
  const list = root.querySelector('#cmd-list');
  let rows = [];
  let sel = 0;
  let prevFocus = null;

  function index() {
    const s = snapshot();
    const out = [];
    if (!s) return out;
    const add = (group, label, sub, color, target, extra = '') => out.push({ group, label, sub, color, target, hay: `${label} ${sub} ${extra}`.toLowerCase() });
    for (const a of s.alarms) add('Needs you', R.text(a.title), R.text(a.detail || ''), a.severity === 'critical' ? '#ff5a4a' : a.severity === 'warn' ? '#f5b324' : '#5aa9ff', a.target, a.severity);
    for (const a of s.agents) add('Bees', R.agent(a.name), `${a.state} · ${R.host(a.machine)}${a.repo ? ` · ${R.repo(a.repo.split('/').pop())}` : ''}`, hex(STATE_COLOR[a.state] || 0x888888), { type: 'agent', id: a.id }, R.on ? '' : a.title || '');
    for (const a of s.agents) for (const x of (a.subagents || []).filter((v) => !v.finished)) add('Bees', R.text(x.description), `subagent of ${R.agent(a.name)}`, '#d8ccb4', { type: 'sub', id: `${a.id}/${x.id}` });
    for (const r of s.repos) add('Cells', R.repo(r.name), `${s.prs.filter((p) => p.repo === r.slug).length} open PRs${r.family ? ` · v${r.family.version}` : ''}`, hex(repoColor(r.id)), { type: 'repo', id: r.id }, r.slug || '');
    for (const m of s.machines) add('Hives', R.host(m.name), m.local ? 'this machine' : m.online ? 'via the bus' : 'quiet', m.online ? '#6ee08a' : '#6b7280', { type: 'machine', id: m.id });
    for (const p of s.prs) add('Pull requests', `${R.repo(repoName(p.repo))}#${p.number}`, R.text(p.title), hex(HEALTH_COLOR[p.health] || 0x4ade80), { type: 'pr', id: p.id }, `${p.health} ${R.on ? '' : p.branch || ''}`);
    for (const m of s.merged) add('Shipped today', `${R.repo(String(m.repo).split('/').pop())}#${m.number}`, R.text(m.title), '#c9861a', { type: 'merged', id: m.id });
    for (const d of s.docs) add('ADRs & RFCs', `${d.kind.toUpperCase()} ${d.number}`, `${R.text(d.title)} · ${d.status}`, hex(DOC_COLOR[d.status] || 0x7b8494), { type: 'doc', id: d.id });
    for (const [k, f] of Object.entries(s.feeds || {})) add('Feeds', f.label || k, f.ok ? 'live' : f.reason || 'offline', f.ok ? '#6ee08a' : '#ff5a4a', { type: 'feed', id: k });
    for (const [name, t] of [['Lost & found', { type: 'lost', id: '*' }], ['Release gate · deployment queue', { type: 'queue', id: '*' }], ['Release bus', { type: 'bus', id: 'hub' }], ['Design office', { type: 'docs', id: '*' }], ['Heavy slot', { type: 'heavy', id: 'slot' }], ['All open PRs', { type: 'prs', id: '*' }], ['All agents', { type: 'agents', id: '*' }]]) add('Places', name, '', '#f5b324', t);
    return out;
  }
  function score(r, words) {
    let s = 0;
    for (const w of words) {
      const i = r.hay.indexOf(w);
      if (i < 0) return -1;
      s += i === 0 ? 3 : r.hay[i - 1] === ' ' ? 2 : 1;
    }
    return s;
  }
  function render() {
    const text = q.value.trim().toLowerCase();
    const onlyActions = text.startsWith('>');
    const words = text.replace(/^>/, '').split(/\s+/).filter(Boolean);
    const acts = actions().map((a) => ({ group: 'Actions', label: a.label, sub: a.hint || '', key: a.key, run: a.run, color: '#f5b324', hay: `${a.label} ${a.hint || ''} ${a.words || ''}`.toLowerCase() }));
    let found;
    if (onlyActions) found = acts.filter((r) => score(r, words) >= 0);
    else if (!words.length) found = [...index().filter((r) => r.group === 'Needs you').slice(0, 5), ...acts.slice(0, 8)];
    else found = [...index(), ...acts].map((r) => ({ r, s: score(r, words) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 60).map((x) => x.r);
    // Keep groups together, in first-seen order.
    const order = [];
    for (const r of found) if (!order.includes(r.group)) order.push(r.group);
    rows = order.flatMap((g) => found.filter((r) => r.group === g));
    sel = Math.min(sel, Math.max(0, rows.length - 1));
    let html = '';
    let last = '';
    rows.forEach((r, i) => {
      if (r.group !== last) { html += `<div class="cmd-group" role="presentation">${esc(r.group)}</div>`; last = r.group; }
      html += `<div class="cmd-row${i === sel ? ' on' : ''}" role="option" id="cmd-r${i}" aria-selected="${i === sel}" data-i="${i}"><span class="dot" style="background:${r.color}"></span><span class="lb">${esc(r.label)}</span><span class="sb">${esc(r.sub)}</span>${r.key ? `<kbd>${esc(r.key)}</kbd>` : ''}</div>`;
    });
    list.innerHTML = html || `<div class="cmd-empty">Nothing matches “${esc(q.value)}”.</div>`;
    q.setAttribute('aria-activedescendant', rows.length ? `cmd-r${sel}` : '');
    list.querySelector('.cmd-row.on')?.scrollIntoView({ block: 'nearest' });
  }
  function run(i, { tab = false } = {}) {
    const r = rows[i];
    if (!r) return;
    if (tab) {
      if (!r.target) return;
      const el = list.querySelector(`#cmd-r${i}`)?.getBoundingClientRect();
      close();
      menu(r.target, el ? el.left + 40 : innerWidth / 2, el ? el.bottom : innerHeight / 3);
      return;
    }
    close();
    if (r.run) r.run();
    else if (r.target) select(r.target);
  }
  function open(prefix = '') {
    prevFocus = document.activeElement;
    root.hidden = false;
    q.value = prefix;
    sel = 0;
    render();
    q.focus();
  }
  function close() {
    root.hidden = true;
    if (prevFocus?.focus && document.contains(prevFocus)) prevFocus.focus();
  }
  q.addEventListener('input', () => { sel = 0; render(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(rows.length - 1, sel + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); run(sel); }
    else if (e.key === 'Tab') { e.preventDefault(); run(sel, { tab: true }); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  list.addEventListener('pointermove', (e) => { const el = e.target.closest('.cmd-row'); if (el && +el.dataset.i !== sel) { sel = +el.dataset.i; render(); } });
  list.addEventListener('click', (e) => { const el = e.target.closest('.cmd-row'); if (el) run(+el.dataset.i); });
  list.addEventListener('contextmenu', (e) => { const el = e.target.closest('.cmd-row'); if (el) { e.preventDefault(); e.stopPropagation(); sel = +el.dataset.i; run(sel, { tab: true }); } });
  root.addEventListener('click', (e) => { if (e.target === root) close(); });
  // ⌘K / Ctrl+K from anywhere, even inside a text field.
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); root.hidden ? open() : close(); }
  }, true);
  return { open, close, get isOpen() { return !root.hidden; } };
}
