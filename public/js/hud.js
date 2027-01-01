// Everything that is HTML: top bar, explorer, andon board, inspector, ticker, tooltips, toasts.
import { ago, hhmm, esc, hex, STATE_COLOR, HEALTH_COLOR, DOC_COLOR, repoColor } from './palette.js';
import { R } from './names.js';
import { deployTargetsHtml, editorChoices, moveUp, changeBody } from './deploytargets.js';
import { taskFor, recipients, recipientOptions } from './fixit.js';
import { createMenu } from './menu.js';
import { createDiffView } from './diffview.js';
import { groupReds, loadAcks, saveAck, clearAck, isAcked, redBriefs } from './reds.js';
import { forgeName, repoName as slugName, checkoutCmd, repoUrl, isGitlab } from './forge.js';

const $ = (s) => document.querySelector(s);

export function createHud({ onFocus, onSelect, onCritical, dispatch, onWalk, onPoint, isWalking, onAck }) {
  let dtOpen = null; // the deploy-target editor open in the control tower's inspector
  let dpAct = null; // the deploy request or approval form open there: { project, kind, tip?, error? }
  let snap = null;
  let tickerFocus = null; // { t, label }: show only the events about one agent, repo or machine
  const menu = createMenu();
  // The PR diff modal. "Send fix…" in it opens the usual dialog with the PR's own fix prompt.
  const diff = createDiffView({
    post: (url, body) => (dispatch ? dispatch.post(url, body) : Promise.resolve({ ok: false, error: 'no server connection' })),
    toast: (...a) => toast(...a),
    onSendFix: ({ repo, number }) => {
      const p = snap?.prs.find((x) => x.repo === repo && x.number === number);
      const t = p ? { type: 'pr', id: p.id } : null;
      const task = (t && taskFor(t, snap, snap.alarms.find((a) => a.target?.type === 'pr' && a.target?.id === p.id)))
        || { re: `${repo}#${number}`, title: `${repo}#${number}`, repo, text: `Look at ${repo}#${number} (https://github.com/${repo}/pull/${number}) and tell me what it needs to merge. Tell me your plan before you merge, close, release or delete anything.` };
      fixAction(dispatch?.blocked() ? 'copy' : 'send', task);
    },
  });
  const openDiff = (repo, number) => (dispatch?.mode === 'demo' ? toast('Demo floor: these PRs are not real', '') : diff.open({ repo, number: Number(number) }));

  // ---------------------------------------------------------------- links
  // Any name on screen that stands for something on the floor is a link to it.
  const T = (t) => esc(JSON.stringify(t));
  const lk = (t, html) => (t ? `<span class="lk" data-t="${T(t)}">${html}</span>` : html);
  const agentT = (name) => { const a = name && snap?.agents.find((x) => x.name === name || x.id === `s:${name}`); return a ? { type: 'agent', id: a.id } : null; };
  const agentName = (name) => snap?.agents.find((x) => x.id === `s:${name}`)?.name || name;
  const repoOf = (repo) => { if (!repo || !snap) return null; const tail = String(repo).split('/').pop(); return snap.repos.find((r) => r.slug === repo || r.id === repo || r.name === tail) || null; };
  const repoT = (repo) => { const r = repoOf(repo); return r ? { type: 'repo', id: r.id } : null; };
  const hostT = (host) => { const m = host && snap?.machines.find((x) => x.id === host || x.name === host); return m ? { type: 'machine', id: m.id } : null; };
  const prOf = (num, repo) => {
    const n = +num;
    const r = repoOf(repo);
    const open = snap.prs.filter((p) => p.number === n);
    const merged = snap.merged.filter((m) => m.number === n);
    const p = (r && open.find((x) => x.repo === r.slug)) || (open.length === 1 ? open[0] : null);
    if (p) return { type: 'pr', id: p.id };
    const m = (r && merged.find((x) => x.repo === r.slug)) || (merged.length === 1 ? merged[0] : null);
    return m ? { type: 'merged', id: m.id } : null;
  };
  // Escape first, then link #1234 references that resolve to exactly one PR.
  const linkText = (text, repo) => esc(R.text(text)).replace(/(^|[^\w&])#(\d{2,5})\b/g, (all, pre, n) => { const t = R.on ? null : prOf(n, repo); return t ? `${pre}${lk(t, `#${n}`)}` : all; });
  const chipT = (t, text, cls = '') => (t ? `<span class="chip lk ${cls}" data-t="${T(t)}">${esc(text)}</span>` : `<span class="chip ${cls}">${esc(text)}</span>`);
  let replayEvents = null; // when replaying: the events up to the playhead
  let selected = null;
  const filters = { peer: true, bus: true, queue: true, commit: true, merge: true };
  const seenEvents = new Set();

  // ---------------------------------------------------------------- top bar
  function renderTop() {
    const agents = snap.agents;
    const local = agents.filter((a) => !a.remote);
    const busy = agents.filter((a) => a.state === 'working' || a.state === 'thinking').length;
    const subs = local.reduce((n, a) => n + (a.subagents || []).filter((s) => !s.finished).length, 0);
    const lost = snap.prs.filter((p) => p.health === 'lost').length;
    const crit = snap.alarms.filter((a) => a.severity === 'critical').length;
    const warn = snap.alarms.filter((a) => a.severity === 'warn').length;
    const k = (v, l, t, cls = '', tip = '') => `<button class="kpi ${cls}" data-t="${T(t)}" title="${esc(tip || `Show ${l}`)}"><b>${v}</b><span>${l}</span></button>`;
    $('#kpis').innerHTML = [
      k(snap.machines.length, 'machines', { type: 'machines', id: '*' }, '', snap.machines.map((m) => R.host(m.name)).join(', ')),
      k(`${busy}<small style="font-size:11px;color:#8b93a3">/${agents.length}</small>`, 'busy', { type: 'agents', id: '*' }, '', 'Agents working or thinking, of all agents'),
      k(subs, 'subagents', { type: 'subs', id: '*' }),
      k(snap.prs.length, 'open PRs', { type: 'prs', id: '*' }),
      k(lost, 'lost PRs', { type: 'lost', id: '*' }, lost ? 'bad' : ''),
      k(snap.merged.length, 'merged', { type: 'merged-list', id: '*' }, '', 'PRs merged today'),
      k(snap.repos.length, 'repos', { type: 'repos', id: '*' }, '', 'Repos on this machine'),
      k(snap.docs.filter((d) => d.stuck).length, 'stuck docs', { type: 'docs', id: '*' }, snap.docs.some((d) => d.status === 'blocked') ? 'bad' : snap.docs.some((d) => d.stuck) ? 'warn' : '', 'ADRs and RFCs stuck or blocked'),
    ].join('');
    $('#feeds').innerHTML = Object.entries(snap.feeds || {}).map(([key, f]) => `<button data-t="${T({ type: 'feed', id: key })}" class="feed ${f.ok ? 'ok' : f.ok === false ? (f.cachedAt ? 'cached' : 'bad') : ''}" title="${esc(`${f.label}: ${f.ok ? 'live' : f.reason || 'waiting'}${f.at ? ` · updated ${ago(f.at)}` : ''}${f.ms != null ? ` · ${f.ms} ms` : ''}`)}">${esc({ sessions: 'Sessions', git: 'Git', github: 'GitHub', bus: 'Bus', queue: 'Queue', docs: 'ADR/RFC' }[key] || f.label)}</button>`).join('');
    $('#alarm-count').innerHTML = crit ? `<b>${crit} need${crit === 1 ? 's' : ''} you</b>${warn ? `<span class="hp-sub"> · ${warn} watching</span>` : ''}` : warn ? `<b>All calm</b><span class="hp-sub"> · ${warn} watching</span>` : '<b>All calm</b>';
    $('#btn-alarms').classList.toggle('hot', crit > 0);
    $('#btn-alarms').classList.toggle('warm', !crit && warn > 0);
    const fs = Object.values(snap.feeds || {});
    const live = fs.filter((f) => f.ok).length;
    $('#feeds-sum').textContent = `${live}/${fs.length} live`;
    $('#btn-feeds .hp-dot').className = `hp-dot ${live === fs.length ? 'ok' : fs.some((f) => f.ok === false && !f.cachedAt) ? 'bad' : 'warm'}`;
  }

  // ---------------------------------------------------------------- explorer
  // Busy sessions first; each machine's idle ones fold into one "N idle" row. Machines and the repo
  // list fold too, remembered in this browser. A filter opens everything it matches.
  const FOLD_KEY = 'tracegate-ui.tree.v2';
  const folds = (() => { try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')); } catch { return new Set(); } })();
  const toggleFold = (k) => { folds.has(k) ? folds.delete(k) : folds.add(k); try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folds])); } catch { /* private mode */ } renderTree(); };
  const ORDER = { working: 0, thinking: 1, stalled: 2, shell: 3, idle: 4 };
  const QUIET = new Set(['idle', 'shell', 'offline']);
  function renderTree() {
    const q = $('#search').value.trim().toLowerCase();
    const match = (...xs) => !q || xs.some((x) => String(x || '').toLowerCase().includes(q));
    const dot = (c) => `<span class="dot" style="background:${hex(c)}"></span>`;
    const item = (target, html, cls = '') => `<div class="ti ${cls} ${selected && selected.type === target.type && selected.id === target.id ? 'sel' : ''}" data-t="${esc(JSON.stringify(target))}">${html}</div>`;
    const chev = (open) => `<span class="chev${open ? ' open' : ''}" aria-hidden="true">›</span>`;
    const head = (key, label, meta) => { const open = q || !folds.has(key); return `<button class="tg-head" data-fold="${esc(key)}" aria-expanded="${!!open}">${chev(open)}<span>${label}</span><span class="tg-meta">${meta}</span></button>`; };
    const repoName = (id) => { const r = snap.repos.find((x) => x.id === id); return r ? R.repo(r.name) : ''; };
    const agentRow = (a) => {
      const subs = (a.subagents || []).filter((s) => !s.finished);
      const busy = !QUIET.has(a.state);
      // The dot is the state; the row keeps its width for the name. Repo and state are in the tooltip.
      const meta = `${subs.length ? `<span class="sub" title="${subs.length} subagent${subs.length === 1 ? '' : 's'} running">+${subs.length}</span>` : ''}${a.state === 'stalled' ? '<span class="warn">stuck</span>' : ''}`;
      const tip = [R.agent(a.name), a.state, repoName(a.repo)].filter(Boolean).join(' · ');
      let out = item({ type: 'agent', id: a.id }, `${dot(STATE_COLOR[a.state] || 0x888888)}<span class="nm${busy ? '' : ' quiet'}" title="${esc(tip)}">${esc(R.agent(a.name))}</span><span class="meta">${meta}</span>`, 'indent');
      if (q || (selected?.type === 'agent' && selected.id === a.id)) for (const s of subs) out += item({ type: 'sub', id: `${a.id}/${s.id}` }, `${dot(0x8b93a3)}<span class="nm">${esc(R.text(s.description))}</span>`, 'indent2');
      return out;
    };
    let out = '';
    const busyAll = snap.agents.filter((a) => !QUIET.has(a.state)).length;
    out += `<div class="tree-group">${head('machines', 'Machines &amp; agents', `${busyAll} busy · ${snap.agents.length}`)}`;
    if (q || !folds.has('machines')) {
      for (const m of [...snap.machines].sort((a, b) => b.local - a.local || b.agents.length - a.agents.length)) {
        const agents = snap.agents.filter((a) => a.machine === m.id && match(a.name, a.title, a.repo, a.lastTool?.summary, ...(a.subagents || []).map((s) => s.description)))
          .sort((a, b) => (ORDER[a.state] ?? 5) - (ORDER[b.state] ?? 5) || (b.lastActivity || 0) - (a.lastActivity || 0));
        if (q && !agents.length && !match(m.name)) continue;
        const busy = agents.filter((a) => !QUIET.has(a.state));
        const quiet = agents.filter((a) => QUIET.has(a.state));
        const mk = `m:${m.id}`, open = q || !folds.has(mk);
        out += `<div class="ti machine ${selected?.type === 'machine' && selected.id === m.id ? 'sel' : ''}" data-t="${esc(JSON.stringify({ type: 'machine', id: m.id }))}"><button class="fold" data-fold="${esc(mk)}" aria-expanded="${!!open}" aria-label="${open ? 'Fold' : 'Unfold'} ${esc(R.host(m.name))}">${chev(open)}</button>${dot(m.online ? 0x4ade80 : 0x6b7280)}<span class="nm"><b>${esc(R.host(m.name))}</b></span><span class="meta">${busy.length ? `<span class="busy">${busy.length} busy</span> · ` : ''}${agents.length}</span></div>`;
        if (!open) continue;
        for (const a of busy) out += agentRow(a);
        if (quiet.length) {
          const qk = `q:${m.id}`, showQuiet = q || folds.has(qk); // idle rows start folded: the key records an unfold
          if (showQuiet) for (const a of quiet) out += agentRow(a);
          if (!q) out += `<button class="ti indent more" data-fold="${esc(qk)}">${showQuiet ? 'Hide' : `${quiet.length}`} idle${showQuiet ? '' : ` session${quiet.length === 1 ? '' : 's'}`}</button>`;
        }
      }
    }
    out += '</div>';
    const repoRows = snap.repos.filter((r) => match(r.name, r.slug)).map((r) => {
      const prs = snap.prs.filter((p) => p.repo === r.slug);
      const n = (h) => prs.filter((p) => p.health === h).length;
      return { r, prs, lost: n('lost'), red: n('red'), conflict: n('conflict') };
    }).sort((a, b) => (b.lost + b.red + b.conflict) - (a.lost + a.red + a.conflict) || b.prs.length - a.prs.length || a.r.name.localeCompare(b.r.name));
    const trouble = repoRows.filter((x) => x.lost + x.red + x.conflict).length;
    out += `<div class="tree-group">${head('repos', 'Repos', `${trouble ? `<span class="warn">${trouble} need a look</span> · ` : ''}${snap.repos.length}`)}`;
    if (q || !folds.has('repos')) {
      for (const { r, prs, lost, red, conflict } of repoRows) {
        const flags = [lost && `<span class="bad" title="lost PRs">${lost} lost</span>`, red && `<span class="bad" title="failing CI">${red} red</span>`, conflict && `<span class="warn" title="merge conflicts">${conflict} ⨯</span>`].filter(Boolean).join(' ');
        out += item({ type: 'repo', id: r.id }, `${dot(repoColor(r.id))}<span class="nm">${esc(R.repo(r.name))}</span><span class="meta">${flags ? `${flags} · ` : ''}${prs.length} PR${prs.length === 1 ? '' : 's'}</span>`);
      }
    }
    out += '</div>';
    if (q) {
      const prs = snap.prs.filter((p) => match(p.title, `#${p.number}`, p.branch, p.author)).slice(0, 30);
      if (prs.length) {
        out += `<div class="tree-group"><div class="tg-head static"><span>Pull requests</span><span class="tg-meta">${prs.length}</span></div>`;
        for (const p of prs) out += item({ type: 'pr', id: p.id }, `${dot(HEALTH_COLOR[p.health] || 0x4ade80)}<span class="nm">#${p.number} ${esc(R.text(p.title))}</span>`);
        out += '</div>';
      }
      const docs = snap.docs.filter((d) => match(d.title, d.number, d.kind)).slice(0, 30);
      if (docs.length) {
        out += `<div class="tree-group"><div class="tg-head static"><span>ADRs &amp; RFCs</span><span class="tg-meta">${docs.length}</span></div>`;
        for (const d of docs) out += item({ type: 'doc', id: d.id }, `${dot(DOC_COLOR[d.status] || 0x7b8494)}<span class="nm">${d.kind.toUpperCase()} ${d.number} ${esc(R.text(d.title))}</span>`);
        out += '</div>';
      }
      if (!out.includes('class="ti')) out += '<p class="tree-empty">Nothing matches.</p>';
    }
    const keep = $('#tree').scrollTop;
    $('#tree').innerHTML = out;
    $('#tree').scrollTop = keep;
  }
  $('#tree').addEventListener('click', (e) => {
    const f = e.target.closest('[data-fold]');
    if (f) { e.stopPropagation(); toggleFold(f.dataset.fold); return; }
    const el = e.target.closest('.ti[data-t]'); if (el) select(JSON.parse(el.dataset.t), true);
  });
  $('#search').addEventListener('input', () => renderTree());
  $('#search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = $('#tree .ti[data-t]:not(.sel)') || $('#tree .ti[data-t]'); if (first) select(JSON.parse(first.dataset.t), true); }
    if (e.key === 'Escape') { e.target.value = ''; renderTree(); e.target.blur(); }
  });

  // ---------------------------------------------------------------- andon
  // "Needs you": what a person should act on, first. Critical alarms are cards with the fix one click
  // away; everything else is a quieter "Watching" list. Every alarm keeps its copy and send actions.
  let menuFor = null; // the alarm whose "Clear red gate" menu is open: it stays open across re-renders
  function renderAndon() {
    const list = snap.alarms.map((a, i) => ({ a, i }));
    const urgent = list.filter(({ a }) => a.severity === 'critical');
    const watch = list.filter(({ a }) => a.severity !== 'critical');
    const card = ({ a, i }, big) => {
      const task = taskFor(a.target, snap, a);
      const to = task && !task.local ? recipients(snap, task)[0] : null;
      return `<div class="alarm ${a.severity} ${big ? 'card' : 'row'}${a.id === menuFor ? ' menu-open' : ''}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(R.text(a.title))}">
        <span class="lamp" aria-hidden="true"></span>
        <div class="al-body">${a.count ? `<span class="count">${a.count}</span>` : ''}<b>${esc(R.text(a.title))}</b><p>${esc(R.text(a.detail))}</p>
        ${task?.options ? `<div class="alarm-acts"><button data-act="clear" class="primary" aria-haspopup="menu" aria-expanded="${a.id === menuFor}" title="Pick how to clear it; each choice writes a brief you can send or copy">Clear red gate ▾</button><button data-act="copy" title="Copy the first suggestion as a prompt">⧉ Copy prompt</button></div>
        <div class="clear-menu" role="menu">${task.options.map((o, k) => `<button role="menuitem" data-opt="${k}">${k === 0 ? '<b>' : ''}${esc(R.text(o.label))}${k === 0 ? '</b> <span class="sugg">suggested</span>' : ''}</button>`).join('')}<button role="menuitem" data-dismiss="${esc(a.target.id)}" title="Hide it in this browser until it goes red again">Dismiss until it goes red again</button></div>`
        : task ? `<div class="alarm-acts">${task.local ? '' : `<button data-act="send" class="${big ? 'primary' : ''}" title="Send it to an agent over the release bus">➤ ${big && to ? `Send fix to ${esc(R.agent(to.name))}${to.local ? '' : ` on ${esc(R.host(to.machine))}`}` : 'Send fix'}</button>`}<button data-act="copy" title="Copy a prompt to paste into a Claude Code session">⧉ Copy prompt</button>${a.items ? `<button data-act="more" aria-expanded="false">${a.items.length} items</button>` : ''}</div>` : a.items ? `<div class="alarm-acts"><button data-act="more" aria-expanded="false">${a.items.length} items</button></div>` : ''}
        ${a.items ? `<div class="alarm-items">${a.items.slice(0, 40).map((it, k) => `<div data-k="${k}" tabindex="0">${esc(R.text(it.title))}</div>`).join('')}</div>` : ''}</div>
      </div>`;
    };
    $('#alarm-list').innerHTML = `
      <div class="ny-head"><h2>Needs you</h2><span>${urgent.length ? `${urgent.length} urgent` : 'nothing urgent'}${watch.length ? ` · ${watch.length} watching` : ''}</span></div>
      ${urgent.length ? urgent.map((x) => card(x, true)).join('') : `<div class="ny-calm"><svg viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><path d="M16 2l12 7v14l-12 7-12-7V9z" fill="none" stroke="#6ee08a" stroke-width="2"/><path d="M11 16l4 4 7-8" fill="none" stroke="#6ee08a" stroke-width="2.4"/></svg><div><b>Nothing urgent</b><span>Every cell is calm. ${watch.length ? 'A few things to keep an eye on below.' : ''}</span></div></div>`}
      ${watch.length ? `<div class="ny-sec">Watching</div>${watch.map((x) => card(x, false)).join('')}` : ''}`;
  }
  $('#alarm-list').addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.alarm, [data-k]')) { e.preventDefault(); e.target.click(); }
  });
  $('#alarm-list').addEventListener('click', (e) => {
    const el = e.target.closest('.alarm');
    if (!el) return;
    const a = snap.alarms[+el.dataset.i];
    const act = e.target.closest('[data-act]');
    if (act?.dataset.act === 'more') { e.stopPropagation(); const open = el.classList.toggle('open'); act.setAttribute('aria-expanded', String(open)); return; }
    if (act?.dataset.act === 'clear') { e.stopPropagation(); const open = el.classList.toggle('menu-open'); menuFor = open ? a.id : null; act.setAttribute('aria-expanded', String(open)); return; }
    const opt = e.target.closest('[data-opt]');
    if (opt) { e.stopPropagation(); el.classList.remove('menu-open'); menuFor = null; return fixAction('send', taskFor(a.target, snap, a).options[+opt.dataset.opt].task); }
    const dis = e.target.closest('[data-dismiss]');
    if (dis) { e.stopPropagation(); menuFor = null; saveAck(dis.dataset.dismiss); toast('Dismissed: hidden here until it goes red again', 'good'); onAck?.(); return; }
    if (act) { e.stopPropagation(); return fixAction(act.dataset.act, taskFor(a.target, snap, a)); }
    const sub = e.target.closest('[data-k]');
    if (sub) { const it = a.items[+sub.dataset.k]; select(it.target, true); return; }
    if (a.items) el.classList.toggle('open');
    select(a.target, true);
  });

  // ---------------------------------------------------------------- inspector
  const kv = (rows) => `<dl class="kv">${rows.filter(([, v]) => v != null && v !== '').map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
  const chip = (t, cls = '') => `<span class="chip ${cls}">${esc(t)}</span>`;
  // A chip that opens a forge in a new tab. Only github.com URLs, or ones on a GitLab host a repo on the floor
  // names, never anything a feed made up.
  const GH = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\/[\w./?=&%#:-]*)?$/;
  const FORGE = /^https:\/\/([\w.-]+(?::\d{1,5})?)\/[\w.-]+(\/[\w.-]+)+(\/[\w./?=&%#:-]*)?$/;
  const forgeHosts = () => new Set((snap?.repos || []).filter((r) => isGitlab(r)).map((r) => r.host || 'gitlab.com'));
  const okUrl = (url) => !!url && (GH.test(url) || (FORGE.test(url) && forgeHosts().has(FORGE.exec(url)[1])));
  const ghUrl = (slug, path = '') => (slug && /^[\w.-]+\/[\w.-]+$/.test(slug) ? `https://github.com/${slug}${path}` : null);
  const ext = (url, text, cls = '', title = 'Open on GitHub') => (okUrl(url) ? `<a class="chip lk ext ${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">${esc(text)}<i aria-hidden="true">↗</i></a>` : chip(text, cls));
  // Briefs for buttons in the inspector: data-brief="k" opens the send dialog with briefs.get(k).
  const briefs = new Map();
  const briefBtn = (task, label = '➤ Ask an agent') => { const k = `b${briefs.size}`; briefs.set(k, task); return `<button class="chip act" data-brief="${k}" title="Write it up for a Claude Code session: send it over the bus, or copy it">${esc(label)}</button>`; };
  const ASK_PLAN = 'Tell me your plan before you merge, close, release or delete anything.';
  const link = (url, text) => url ? `<a class="insp-link" href="${esc(url)}" target="_blank" rel="noopener">${esc(text)}</a>` : '';
  const verbColor = { build: '#f5b324', inspect: '#5aa9ff', operate: '#4ade80', delegate: '#b37cff', talk: '#ffd98a', research: '#2ec4b6', connect: '#7dd3fc', think: '#8b93a3' };

  // The deployment queue (queue.json on the bus): who is running, who is waiting, and the last runs.
  const prLinks = (prs, repo) => (prs || []).map((n) => { const x = String(n).replace(/^#/, ''); const tt = /^\d+$/.test(x) ? prOf(x, repo) : null; return lk(tt, `#${esc(x)}`); }).join(' ');
  // Notes the UI sent through a release manager, and whether each got through.
  const RELAY_LOOK = { relayed: ['#6ee08a', '✓ relayed'], failed: ['#ff8a80', '✗ not relayed'], late: ['#f5b324', 'no answer yet'], waiting: ['#9aa1ad', 'waiting'] };
  const relayRow = (r) => { const [c, label] = RELAY_LOOK[r.status] || RELAY_LOOK.waiting; const a = agentT(r.agent);
    return `<div><span class="dot" style="background:${c}"></span><span>${lk(a, esc(R.agent(r.agent)))} <span style="color:${c}">${label}</span> <span style="color:#8b93a3">· sent ${ago(r.at)}${r.answeredAt ? ` · answered by ${esc(R.agent(r.by || '?'))} ${ago(r.answeredAt)}` : r.status === 'late' ? (r.listening ? ' · its release manager is listening, so this is odd' : ' · its release manager is not listening, so it waits for its next look at the bus') : ''}</span>${r.reason ? `<br><span style="color:#ffb4b4">${esc(R.text(r.reason))}</span>` : ''}${R.on ? '' : `<br><span style="color:#8b93a3">${esc(R.text(r.subject))}</span>`}</span></div>`; };
  function queueHtml({ brief = false } = {}) {
    const q = snap.queue || {};
    const active = q.active || [];
    const running = active.filter((a) => a.state !== 'waiting');
    const waiting = active.filter((a) => a.state === 'waiting').sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
    const runs = [...(q.runs || [])].reverse().slice(0, brief ? 5 : 16);
    const row = (a, i) => `<div><span class="dot" style="background:${a.stale ? '#f5b324' : a.state === 'waiting' ? '#9aa1ad' : '#5aa9ff'}"></span><span>${i != null ? `<b>${i + 1}.</b> ` : ''}${esc(a.kind || 'job')} on ${lk(hostT(a.host), esc(R.host(a.host)))}${(a.targets || []).length ? ` → ${esc(a.targets.join(', '))}` : ''} · ${prLinks(a.prs)}${a.session && agentT(a.session) ? ` · ${lk(agentT(a.session), esc(R.agent(agentName(a.session))))}` : ''} <span style="color:#8b93a3">· ${a.state === 'waiting' ? `waiting ${a.queuedAt ? ago(a.queuedAt) : ''}` : 'running'}${a.stale ? ' · STALE lease' : ''}</span></span></div>`;
    const runRow = (r) => `<div><span class="dot" style="background:${{ done: '#4ade80', red: '#ff4d4f', running: '#5aa9ff', lost: '#f5b324', stopped: '#9aa1ad' }[r.state] || '#6b7280'}"></span><span><b>${esc(r.kind)}</b> ${esc(r.state)} · ${lk(hostT(r.host), esc(R.host(r.host || r.owner || '')))}${(r.prs || []).length ? ` · ${prLinks(r.prs, String(r.refs?.[0] || '').split('#')[0])}` : ''} <span style="color:#8b93a3">· ${r.startedAt ? ago(r.startedAt) : ''}${r.result ? ` · ${esc(R.text(String(r.result)))}` : ''}</span></span></div>`;
    const reds = groupReds(q.runs || []);
    const acks = loadAcks();
    const open = reds.filter((g) => !isAcked(g, acks));
    const acked = reds.filter((g) => isAcked(g, acks));
    const redHtml = (g) => {
      const p = snap.prs.find((x) => x.id === g.ref);
      const ownerA = p?.owner && snap.agents.find((a) => a.id === p.owner);
      const owner = ownerA?.name || p?.ownerHint || null;
      const rmRec = (snap.releaseManagers || []).find((x) => x.machine === g.hosts[0]);
      const rm = rmRec ? (rmRec.session || rmRec.name) : null;
      const b = redBriefs(g, { owner, rm, where: g.hosts.map((h) => R.host(h)).join(' and ') });
      const prT = g.repo ? prOf(String(g.number), g.repo) : null;
      return `<div class="red-card${g.count >= 3 ? ' hot' : ''}">
        <div class="red-top"><span class="dot" style="background:#ff4d4f"></span><b>${prT ? lk(prT, esc(`${R.repo(slugName(g.repo))}#${g.number}`)) : esc(R.text(g.ref))}</b>
          <span class="red-meta">${esc(g.kind)} red ${g.count === 1 ? 'once' : `<b>${g.count}×</b>`} · ${g.hosts.map((h) => lk(hostT(h), esc(R.host(h)))).join(', ')} · last ${ago(g.last)}${g.regating ? ' · <span style="color:#5aa9ff">re-gating now</span>' : ''}</span></div>
        <div class="red-why">${esc(R.text(g.results.slice(-2).join(' · ') || 'no result text'))}${owner ? ` · owner ${prT && ownerA ? lk({ type: 'agent', id: ownerA.id }, esc(R.agent(owner))) : esc(R.agent(owner))}` : ' · <span style="color:#ffb27a">no owner seen</span>'}</div>
        <div class="chips">${g.repo && !R.on ? `<button class="chip act" data-diff="${esc(g.repo)}#${g.number}">± Diff</button>` : ''}${briefBtn(b.fix, owner ? `➤ Ask ${R.agent(owner)} to fix` : '➤ Ask an agent to fix')}${g.count >= 2 ? briefBtn(b.flake, '➤ Flaky or real?') : ''}${briefBtn(b.regate, rm ? `➤ Re-gate alone (${R.agent(rm)})` : '➤ Re-gate alone')}${g.count >= 2 ? briefBtn(b.pull, '➤ Hold out of trains') : ''}${g.repo && !R.on ? ext(`https://github.com/${g.repo}/pull/${g.number}/checks`, 'Checks') : ''}<button class="chip act ghost" data-ack="${esc(g.ref)}" title="Hide it here until it goes red again (this browser only)">✓ Acknowledge</button></div>
      </div>`;
    };
    const redSec = brief ? (open.length ? `<div class="chips"><button class="chip act bad" data-t="${T({ type: 'queue', id: '*' })}">${open.length} red to deal with →</button></div>` : '')
      : open.length || acked.length ? `<div class="insp-sec">Reds to deal with${open.length ? ` · ${open.length}` : ''}</div>${open.map(redHtml).join('') || '<div style="color:#8b93a3">Nothing open.</div>'}${acked.length ? `<details class="red-acked"><summary>${acked.length} acknowledged</summary>${acked.map((g) => `<div class="mini-list"><div><span class="dot" style="background:#8b93a3"></span><span>${esc(R.text(g.ref))} <span style="color:#8b93a3">· red ${g.count}× · last ${ago(g.last)}</span> <button class="chip act ghost" data-unack="${esc(g.ref)}">Undo</button></span></div></div>`).join('')}</details>` : ''}` : '';
    return `${redSec}<div class="chips">${chip(`${running.filter((x) => !x.stale).length} running`, running.some((x) => !x.stale) ? 'info' : '')}${running.some((x) => x.stale) ? chip(`${running.filter((x) => x.stale).length} stale leases`, 'warn') : ''}${chip(`${waiting.length} waiting`, waiting.length ? 'warn' : '')}${q.coordinator ? chipT(agentT(q.coordinator), `coordinator ${R.agent(q.coordinator)}`) : ''}${q.production?.commit ? chip(`prod ${String(q.production.commit).slice(0, 8)}`, 'good') : ''}</div>
      ${running.length ? `<div class="insp-sec">Running now</div><div class="mini-list">${running.map((a) => row(a)).join('')}</div>` : ''}
      <div class="insp-sec">Waiting in line</div><div class="mini-list">${waiting.map((a, i) => row(a, i)).join('') || '<div style="color:#8b93a3">Nobody is waiting.</div>'}</div>
      ${runs.length ? `<div class="insp-sec">Recent gates, deploys &amp; certifies</div><div class="mini-list">${runs.map(runRow).join('')}</div>` : ''}`;
  }

  function inspect(t) {
    briefs.clear();
    if (!t || !snap) { $('#inspector').hidden = true; document.body.classList.remove('inspecting'); return; }
    let html = '';
    if (t.type === 'agent') {
      const a = snap.agents.find((x) => x.id === t.id);
      if (!a) return inspect(null);
      const subs = (a.subagents || []);
      html = `<div class="insp-kind">${a.remote ? `remote agent · ${esc(a.vendor)}` : `Claude Code session · ${esc(a.kind)}`}</div>
        <div class="insp-title">${esc(R.agent(a.name))}</div>
        <div class="insp-sub">${esc(R.text(a.title || ''))}</div>
        <div class="chips">${chip(a.state, a.state === 'working' ? 'good' : a.state === 'stalled' ? 'warn' : 'info')}${a.repo ? chipT(repoT(a.repo), R.repo(a.repo.split('/').pop())) : ''}${chipT(hostT(a.machine), R.host(a.machine))}${subs.filter((s) => !s.finished).length ? chip(`${subs.filter((s) => !s.finished).length} subagents`, 'info') : ''}</div>
        ${(() => { const rs = (snap.relays || []).filter((r) => r.agent === a.name).slice(-3).reverse(); return rs.length ? `<div class="insp-sec">Your notes to it</div><div class="mini-list">${rs.map(relayRow).join('')}</div>` : ''; })()}
        ${kv([['bus', a.listening ? `<span style="color:#6ee08a">● listening</span> for ${esc(a.listening.names.map((n) => R.agent(n)).join(', '))}` : '<span style="color:#8b93a3">not listening (a note reaches it through the release manager)</span>'], ['last active', ago(a.lastActivity)], ['pid', a.pid], ['cwd', esc(R.text(a.cwd))], ['started', a.startedAt ? ago(a.startedAt) : null], ['version', a.version], ['seen via', a.seenVia?.join(', ')]])}
        ${a.context ? `<div class="insp-sec">Context</div><div class="gauge" title="${a.context.toLocaleString()} tokens in the last turn"><i style="width:${Math.min(100, a.context / 10000)}%;background:${a.context > 800000 ? '#ff4d4f' : a.context > 500000 ? '#f5b324' : '#4ade80'}"></i><span>${Math.round(a.context / 1000)}k tokens${a.pendingBg ? ` · waiting on ${a.pendingBg} background agent${a.pendingBg > 1 ? 's' : ''}` : ''}</span></div>` : ''}
        ${a.statusFile ? `<div class="insp-sec">Status file · ${ago(a.statusFile.updatedAt)}${a.statusFile.host ? ` on ${esc(R.host(a.statusFile.host))}` : ''}</div>${kv([['status', esc(R.text(a.statusFile.status || ''))], ['waiting on', esc(R.text(a.statusFile.waitingOn || ''))], ['uncommitted', a.statusFile.uncommitted ? `<span style="color:#f5b324">${esc(R.text(a.statusFile.uncommitted))}</span>` : ''], ['unpushed', a.statusFile.unpushed ? `<span style="color:#f5b324">${esc(R.text(a.statusFile.unpushed))}</span>` : ''], ['running', esc(R.text(a.statusFile.running || ''))]])}` : ''}
        ${a.toolMix && Object.keys(a.toolMix).length ? `<div class="insp-sec">Last hour</div><div class="chips">${Object.entries(a.toolMix).sort((x, y) => y[1] - x[1]).map(([v, n]) => `<span class="chip" style="color:${verbColor[v]}">${v} ${n}</span>`).join('')}</div>` : ''}
        ${a.recentTools?.length ? `<div class="insp-sec">Recent actions</div><ul class="tl">${[...a.recentTools].reverse().map((x) => `<li><time>${hhmm(x.at)}</time><span class="v" style="color:${verbColor[x.verb]}">${x.name.replace(/^mcp__.*__/, '')}</span><span class="s" title="${esc(R.text(x.summary))}">${esc(R.text(x.summary))}</span></li>`).join('')}</ul>` : ''}
        ${subs.length ? `<div class="insp-sec">Subagents (6 h)</div><div class="mini-list">${subs.map((s) => `<div data-t='${esc(JSON.stringify({ type: 'sub', id: `${a.id}/${s.id}` }))}'><span class="dot" style="background:${s.finished ? '#3a404c' : '#4ade80'}"></span><span>${esc(R.text(s.description))} <span style="color:#8b93a3">· ${esc(s.type)}${s.branch ? ` · ${esc(R.text(s.branch))}` : ''} · ${ago(s.lastAt)}</span></span></div>`).join('')}</div>` : ''}
        ${a.prLinks?.length ? `<div class="insp-sec">PRs it opened</div><div class="mini-list">${a.prLinks.map((l) => `<div data-t='${esc(JSON.stringify({ type: 'pr', id: `${l.repo}#${l.number}` }))}'><span class="dot" style="background:#5aa9ff"></span>${esc(R.repo(String(l.repo).split('/').pop()))}#${l.number}</div>`).join('')}</div>` : ''}
        ${talk(a.name)}`;
    } else if (t.type === 'sub') {
      const [aid, sid] = [t.id.slice(0, t.id.lastIndexOf('/')), t.id.slice(t.id.lastIndexOf('/') + 1)];
      const a = snap.agents.find((x) => x.id === aid);
      const s = a?.subagents?.find((x) => x.id === sid);
      if (!s) return inspect(null);
      html = `<div class="insp-kind">subagent · ${esc(s.type)}</div><div class="insp-title">${esc(R.text(s.description))}</div>
        <div class="chips">${chip(s.finished ? 'finished' : 'running', s.finished ? '' : 'good')}${s.background ? chip('background') : ''}${chipT({ type: 'agent', id: a.id }, `parent ${R.agent(a.name)}`)}</div>
        ${kv([['worktree', esc(R.text(s.worktreePath))], ['branch', esc(R.text(s.branch))], ['tools used', s.toolCount], ['last active', ago(s.lastAt)]])}
        ${s.recentTools?.length ? `<div class="insp-sec">Recent actions</div><ul class="tl">${[...s.recentTools].reverse().map((x) => `<li><time>${hhmm(x.at)}</time><span class="v" style="color:${verbColor[x.verb]}">${x.name}</span><span class="s">${esc(R.text(x.summary))}</span></li>`).join('')}</ul>` : ''}`;
    } else if (t.type === 'pr') {
      const p = snap.prs.find((x) => x.id === t.id);
      if (!p) return inspect(null);
      const owner = p.owner && snap.agents.find((a) => a.id === p.owner);
      html = `<div class="insp-kind">pull request · ${lk(repoT(p.repo), esc(R.repo(slugName(p.repo))))}</div><div class="insp-title">#${p.number} ${esc(R.text(p.title))}</div>
        <div class="chips">${chip(p.health, p.health === 'ok' ? 'good' : p.health === 'lost' || p.health === 'red' ? 'bad' : 'warn')}${p.draft ? chip('draft') : ''}${chip(`CI ${p.ci}`, p.ci === 'pass' ? 'good' : p.ci === 'fail' ? 'bad' : '')}${p.mergeable === 'CONFLICTING' ? chip('conflicts', 'warn') : ''}${p.review ? chip(p.review.toLowerCase().replace('_', ' ')) : ''}${Object.entries(p.gates || {}).map(([g, s]) => chip(`${g} ${s}`, s === 'pass' ? 'good' : s === 'fail' ? 'bad' : 'warn')).join('')}</div>
        ${kv([['branch', esc(R.text(p.branch))], ['author', esc(R.agent(p.author || ''))], ['owner', owner ? lk({ type: 'agent', id: owner.id }, esc(R.agent(owner.name))) : p.ownerHint ? `<span style="color:#f5b324">probably ${esc(p.ownerHint)}</span>` : '<span style="color:#ff8a8a">nobody</span>'], ['worktree', esc(R.text(p.worktree))], ['updated', ago(p.updatedAt)], ['last mention', p.lastMention ? ago(p.lastMention) : 'never'], ['opened', ago(p.createdAt)]])}
        ${p.health === 'lost' ? `<p style="color:#ffb4b4">Nobody is holding this: no live session or subagent has its branch, no worktree on this machine checks it out, and neither the bus nor the release queue has mentioned it in a day.</p>` : ''}
        <div class="chips">${R.on || isGitlab(p) ? '' : `<button class="chip act" data-diff="${esc(p.repo)}#${p.number}" title="Read the diff here">± View diff</button>`}${R.on ? '' : ext(p.url, `Open on ${forgeName(p)}`, '', `Open on ${forgeName(p)}`)}</div>`;
    } else if (t.type === 'repo' || t.type === 'repo-prs') {
      const r = snap.repos.find((x) => x.id === t.id || x.slug === t.id);
      if (!r) return inspect(null);
      const prs = snap.prs.filter((p) => p.repo === r.slug);
      const agents = snap.agents.filter((a) => a.repo === r.id);
      const by = (h) => prs.filter((p) => p.health === h).length;
      html = `<div class="insp-kind">repository</div><div class="insp-title">${esc(R.repo(r.name))}</div><div class="insp-sub">${esc(R.text(r.slug || r.path || ''))}</div>
        <div class="chips">${agents.length ? `<button class="chip lk" data-scroll="agents" title="Jump to the agents here">${agents.length} agent${agents.length === 1 ? '' : 's'}</button>` : chip('no agents')}${prs.length ? chipT({ type: 'prs', id: r.slug }, `${prs.length} open PRs`) : chip('no open PRs')}${by('lost') ? chipT({ type: 'lost', id: r.slug }, `${by('lost')} lost`, 'bad') : ''}${by('conflict') ? chipT({ type: 'prs', id: `${r.slug}~conflict` }, `${by('conflict')} conflict${by('conflict') === 1 ? '' : 's'}`, 'warn') : ''}${by('red') ? chipT({ type: 'prs', id: `${r.slug}~red` }, `${by('red')} red`, 'bad') : ''}${r.worktreeCount != null ? (r.worktrees?.length ? `<button class="chip lk" data-scroll="worktrees" title="Jump to the worktrees">${r.worktreeCount} worktrees</button>` : chip(`${r.worktreeCount} worktrees`)) : ''}${r.branchCount != null ? ext(ghUrl(r.slug, '/branches'), `${r.branchCount} branches`) : ''}${r.slug ? ext(ghUrl(r.slug), 'GitHub') : ''}</div>
        ${r.attestation ? `<p style="color:${r.attestation.verified ? '#3ccf6e' : '#8b93a3'}">${r.attestation.verified ? `Tracegate attested ${esc(r.defaultBranch || 'main')} at ${esc(r.attestation.commit || '')} (${r.attestation.signature === 'none' ? 'unsigned' : esc(r.attestation.signature)})${r.attestation.lanes.length ? ': ' + r.attestation.lanes.map((l) => `${esc(l.lane)} ${esc(l.mode)}, ${l.ran} of ${l.files} files ran`).join('; ') : ''}` : `No Tracegate attestation on ${esc(r.defaultBranch || 'main')} here${r.attestation.why[0] ? ': ' + esc(r.attestation.why.at(-1)) : ''}`}</p>` : ''}
        ${by('conflict') + by('red') + by('lost') ? `<div class="chips">${by('conflict') ? briefBtn({ re: `repo-conflicts:${r.slug}`, title: `${by('conflict')} PR${by('conflict') === 1 ? '' : 's'} in conflict in ${r.slug}`, repo: r.slug, text: `${by('conflict') === 1 ? 'An open PR' : `${by('conflict')} open PRs`} in ${r.slug} ${by('conflict') === 1 ? 'has' : 'have'} merge conflicts: ${prs.filter((p) => p.health === 'conflict').slice(0, 12).map((p) => `#${p.number}`).join(', ')}. Rebase each on ${r.defaultBranch || 'main'} in its own worktree, resolve the conflicts and push. ${ASK_PLAN}` }, '➤ Ask an agent to rebase the conflicts') : ''}${by('red') ? briefBtn({ re: `repo-red:${r.slug}`, title: `${by('red')} red PR${by('red') === 1 ? '' : 's'} in ${r.slug}`, repo: r.slug, text: `${by('red') === 1 ? 'An open PR' : `${by('red')} open PRs`} in ${r.slug} ${by('red') === 1 ? 'has' : 'have'} failing checks: ${prs.filter((p) => p.health === 'red').slice(0, 12).map((p) => `#${p.number}`).join(', ')}. Find out why each is red and fix the ones that are real failures. ${ASK_PLAN}` }, '➤ Ask an agent to fix the red PRs') : ''}</div>` : ''}
        ${fleetHtml(r)}
        ${kv([['default', r.slug ? `<a class="lk" href="${esc(ghUrl(r.slug, `/tree/${encodeURIComponent(r.defaultBranch || 'main')}`))}" target="_blank" rel="noopener noreferrer">${esc(r.defaultBranch)} ↗</a>` : esc(r.defaultBranch)], ['commits 24h', r.slug && r.commits24h ? `<a class="lk" href="${esc(ghUrl(r.slug, `/commits/${encodeURIComponent(r.defaultBranch || 'main')}`))}" target="_blank" rel="noopener noreferrer">${r.commits24h} ↗</a>` : r.commits24h], ['last commit', r.lastCommitAt ? ago(r.lastCommitAt) : null], ['stale branches', r.slug && r.staleBranches ? `<a class="lk" href="${esc(ghUrl(r.slug, '/branches/stale'))}" target="_blank" rel="noopener noreferrer">${r.staleBranches} ↗</a>` : r.staleBranches], ['path', r.path ? `<button class="lk plain" data-copy="${esc(r.path)}" title="Copy the path">${esc(R.text(r.path))} ⧉</button>` : null]])}
        ${agents.length ? `<div class="insp-sec" data-sec="agents">Agents here</div><div class="mini-list">${agents.map((a) => `<div data-t='${esc(JSON.stringify({ type: 'agent', id: a.id }))}'><span class="dot" style="background:${hex(STATE_COLOR[a.state] || 0x888888)}"></span>${esc(R.agent(a.name))} <span style="color:#8b93a3">· ${a.state}</span></div>`).join('')}</div>` : ''}
        ${r.worktrees?.length ? `<div class="insp-sec" data-sec="worktrees">Worktrees</div><div class="mini-list">${r.worktrees.slice(0, 16).map((w) => `<div data-t='${esc(JSON.stringify({ type: 'worktree', id: w.path }))}'><span class="dot" style="background:${w.dirty ? '#f5b324' : w.agent ? '#2ec4b6' : '#5aa9ff'}"></span><span>${esc(R.text(w.name))} <span style="color:#8b93a3">· ${esc(R.text(w.branch || 'detached'))} · ${ago(w.touchedAt)}${w.dirty ? ` · ${w.dirty} changed` : ''}</span></span></div>`).join('')}</div>` : ''}
        ${prs.length ? `<div class="insp-sec">Pull requests</div><div class="mini-list">${prs.sort((a, b) => (a.health === 'ok') - (b.health === 'ok')).slice(0, 30).map((p) => `<div data-t='${esc(JSON.stringify({ type: 'pr', id: p.id }))}'><span class="dot" style="background:${hex(HEALTH_COLOR[p.health] || 0x4ade80)}"></span>#${p.number} ${esc(R.text(p.title))}</div>`).join('')}</div>` : ''}`;
    } else if (t.type === 'doc') {
      const d = snap.docs.find((x) => x.id === t.id);
      if (!d) return inspect(null);
      html = `<div class="insp-kind">${d.kind === 'rfc' ? 'RFC' : 'ADR'} ${esc(d.number)}</div><div class="insp-title">${esc(R.text(d.title))}</div>
        <div class="chips">${chip(d.status, d.status === 'blocked' ? 'bad' : d.stuck ? 'warn' : 'info')}${d.stuck ? chip(`stuck ${d.idleDays} d`, 'warn') : ''}${(d.repos || []).map((r) => chipT(repoT(r), R.repo(r.split('/').pop()))).join('')}</div>
        ${kv([['status line', esc(R.text(d.statusLine))], ['file', esc(d.file)], ['last touched', d.lastTouched ? ago(d.lastTouched) : 'over a year']])}
        ${(d.repos || []).length > 1 ? `<p style="color:#8b93a3">This record lives in ${d.repos.length} repos: ADRs travel with every fork of the platform.</p>` : ''}`;
    } else if (t.type === 'machine') {
      const m = snap.machines.find((x) => x.id === t.id);
      if (!m) return inspect(null);
      const agents = snap.agents.filter((a) => a.machine === m.id);
      html = `<div class="insp-kind">machine</div><div class="insp-title">${esc(R.host(m.name))}</div>
        <div class="chips">${chip(m.local ? 'this machine' : 'remote', m.local ? 'good' : 'info')}${chip(m.online ? 'online' : 'quiet', m.online ? 'good' : '')}${chip(`${agents.length} agents`)}</div>
        ${kv([['host', esc(R.host(m.id))], ['last seen', ago(m.lastSeen)], ['release manager', (() => { const rm = (snap.releaseManagers || []).find((x) => x.machine === m.id); return rm ? `${lk(rm.agentId ? { type: 'agent', id: rm.agentId } : null, esc(R.agent(rm.session || rm.name)))} <span style="color:#8b93a3">· ${esc(rm.how)} · relays bus notes to the sessions here</span> ${rm.listening ? '<span style="color:#6ee08a">● listening: notes wake it</span>' : '<span style="color:#ffb27a">○ not listening: notes wait until it checks</span>'}` : '<span style="color:#ffb27a">none seen: notes to sessions here go straight to them and may not be read. Set one in tracegate-ui.config.json "releaseManagers".</span>'; })()]])}
        <div class="insp-sec">Agents</div><div class="mini-list">${agents.map((a) => `<div data-t='${esc(JSON.stringify({ type: 'agent', id: a.id }))}'><span class="dot" style="background:${hex(STATE_COLOR[a.state] || 0x888888)}"></span>${esc(R.agent(a.name))} <span style="color:#8b93a3">· ${a.state}</span></div>`).join('')}</div>`;
    } else if (t.type === 'lost') {
      const lost = snap.prs.filter((p) => p.health === 'lost' && (t.id === '*' || p.repo === t.id)).sort((a, b) => b.idleH - a.idleH);
      html = `<div class="insp-kind">lost &amp; found</div><div class="insp-title">${lost.length} PRs nobody owns${t.id !== '*' ? ` in ${esc(R.repo(slugName(t.id)))}` : ''}</div>
        <p style="color:#8b93a3">Open, not drafts, no session or subagent on the branch, no worktree, and no bus or queue mention in 24 h. Close them, adopt them, or hand them to a session.</p>
        <div class="mini-list">${lost.map((p) => `<div data-t='${esc(JSON.stringify({ type: 'pr', id: p.id }))}'><span class="dot" style="background:#ff4d4f"></span><span>${esc(R.repo(slugName(p.repo)))}#${p.number} ${esc(R.text(p.title))} <span style="color:#8b93a3">· ${Math.round(p.idleH / 24)} d</span></span></div>`).join('')}</div>`;
    } else if (t.type === 'docs') {
      const stuck = snap.docs.filter((d) => d.stuck);
      html = `<div class="insp-kind">design office</div><div class="insp-title">${stuck.length} stuck design records</div>
        <div class="mini-list">${stuck.map((d) => `<div data-t='${esc(JSON.stringify({ type: 'doc', id: d.id }))}'><span class="dot" style="background:${hex(DOC_COLOR[d.status])}"></span>${d.kind.toUpperCase()} ${esc(d.number)} ${esc(R.text(d.title))} <span style="color:#8b93a3">· ${d.idleDays} d</span></div>`).join('')}</div>`;
    } else if (t.type === 'queue' || t.type === 'slot' || t.type === 'lease') {
      const slots = snap.queue?.slots || [];
      html = `<div class="insp-kind">release gate</div><div class="insp-title">Deployment queue</div>
        ${queueHtml()}
        <div class="insp-sec">Ledger slots</div><div class="mini-list">${[...slots].reverse().map((s) => `<div class="${t.id === s.id ? 'sel' : ''}"><span class="dot" style="background:${{ done: '#4ade80', red: '#ff4d4f', running: '#5aa9ff', queued: '#9aa1ad' }[s.state] || '#6b7280'}"></span><span><b>${esc(s.num)}</b> ${esc(s.kind)} · ${esc(R.agent(s.owner))}<br><span style="color:#8b93a3">${esc(R.text(s.status))}</span></span></div>`).join('')}</div>`;
    } else if (t.type === 'bus') {
      const ev = snap.events.filter((e) => e.channel === 'bus').slice(-30).reverse();
      const f = snap.feeds?.bus || {};
      html = `<div class="insp-kind">release bus</div><div class="insp-title">Notes between machines</div>
        <div class="insp-sec">Deployment queue</div>${queueHtml({ brief: true })}
        ${snap.deployTargets || snap.feeds?.deploy?.reason ? `<div class="insp-sec" data-sec="deploy-targets">Deploy targets · which device deploys which project</div><div data-dt-host>${deployTargetsHtml(snap.deployTargets, { R, feed: snap.feeds?.deploy, edit: dispatch?.settings?.() || { enabled: false }, sign: dispatch?.signing?.() || { enabled: false }, open: dtOpen, act: dpAct })}</div>` : ''}
        <div class="row"><button class="insp-link" data-t="${T({ type: 'queue', id: '*' })}">Open the full queue at the release gate →</button></div>
        ${(snap.relays || []).length ? `<div class="insp-sec">Your notes through a release manager</div><div class="mini-list">${[...snap.relays].reverse().slice(0, 8).map(relayRow).join('')}</div>` : ''}
        <div class="insp-sec">Latest notes</div>
        <div class="chips">${chip(f.ok ? 'live' : 'offline', f.ok ? 'good' : 'bad')}${chip(`${snap.machines.length} machines`)}</div>
        ${f.ok ? '' : `<p style="color:#ffb4b4">${esc(f.reason || '')}</p><p style="color:#8b93a3">Run <code>gcloud auth login</code> in a terminal and the tubes light up within a minute.</p>`}
        <div class="mini-list">${ev.map((e) => `<div><span class="dot" style="background:#2ec4b6"></span><span><b>${lk(agentT(e.from), esc(R.agent(e.from || '?')))}</b> → ${lk(agentT(e.to), esc(R.agent(e.to || 'all')))} <span style="color:#8b93a3">${hhmm(e.at)}</span><br>${linkText(e.text, e.repo)}</span></div>`).join('') || '<div style="color:#8b93a3">No notes in view.</div>'}</div>`;
    } else if (t.type === 'worktree') {
      const r = snap.repos.find((x) => x.worktrees?.some((w) => w.path === t.id));
      const w = r?.worktrees.find((x) => x.path === t.id);
      if (!w) return inspect(null);
      const owner = w.owner && snap.agents.find((a) => a.id === w.owner);
      html = `<div class="insp-kind">worktree · ${lk({ type: 'repo', id: r.id }, esc(R.repo(r.name)))}</div><div class="insp-title">${esc(R.text(w.name))}</div>
        <div class="chips">${w.main ? chip('main checkout', 'info') : ''}${w.agent ? chip('agent worktree', 'info') : ''}${w.dirty ? chip(`${w.dirty} uncommitted`, 'warn') : w.dirty === 0 ? chip('clean', 'good') : ''}${w.ahead ? chip(`${w.ahead} ahead`) : ''}${w.behind ? chip(`${w.behind} behind`) : ''}${w.branchGone ? chip('upstream gone', 'warn') : ''}</div>
        ${kv([['branch', esc(R.text(w.branch || 'detached'))], ['head', esc(w.head)], ['owner', owner ? lk({ type: 'agent', id: owner.id }, esc(R.agent(owner.name))) : '—'], ['touched', ago(w.touchedAt)], ['path', esc(R.text(w.path))]])}`;
    } else if (t.type === 'merged') {
      const m = snap.merged.find((x) => x.id === t.id);
      if (!m) return inspect(null);
      html = `<div class="insp-kind">shipped today</div><div class="insp-title">#${m.number} ${esc(R.text(m.title))}</div>${kv([['merged', ago(m.mergedAt)], ['author', esc(R.agent(m.author || ''))], ['branch', esc(R.text(m.branch))]])}${R.on ? '' : link(m.url, `Open on ${forgeName(m)} ↗`)}`;
    } else if (t.type === 'heavy') {
      const hv = snap.heavy || {};
      const s = hv.slot;
      const mins = (x) => `${Math.round((Date.now() - x) / 60e3)} min`;
      html = `<div class="insp-kind">this machine</div><div class="insp-title">Heavy slot</div>
        <p style="color:#8b93a3">${hv.source === 'tracegate' ? `tracegate-ci's broker: ${hv.used ?? 0} of ${hv.capacity ?? '?'} tokens in use${hv.pressure && hv.pressure !== 'ok' ? `, memory ${esc(hv.pressure)}` : ''}${(hv.others || []).length ? `, ${hv.others.length} more job${hv.others.length === 1 ? '' : 's'} running` : ''}.` : 'One heavy build or gate at a time on this machine (reported by a plugin).'}</p>
        <div class="chips">${s ? chip(s.alive === false ? 'holder gone' : 'held', s.alive === false ? 'bad' : 'warn') : chip('free', 'good')}${chip(`${(hv.waiting || []).length} waiting`)}</div>
        ${s ? kv([['held by', esc(R.text(s.owner))], ['for', s.startedAt ? mins(s.startedAt) : ''], ...(s.pid ? [['pid', `${s.pid}${s.alive === false ? ' (gone)' : ''}`]] : []), ...(s.tokens ? [['tokens', s.tokens]] : []), ['command', esc(R.text(s.command || ''))]]) : ''}
        ${(hv.waiting || []).length ? `<div class="insp-sec">Waiting line</div><div class="mini-list">${hv.waiting.map((w) => `<div><span class="dot" style="background:${Date.now() - w.since > 3600e3 ? '#f5b324' : '#8b93a3'}"></span>${esc(R.text(w.label))} <span style="color:#8b93a3">· ${mins(w.since)}</span></div>`).join('')}</div>` : ''}
        ${(hv.trainLocks || []).length ? `<div class="insp-sec">Merge-train locks</div><div class="mini-list">${hv.trainLocks.map((l) => `<div><span class="dot" style="background:${l.alive === false ? '#ff4d4f' : '#5aa9ff'}"></span>${esc(R.repo(l.repo))} · #${esc(l.prs)} <span style="color:#8b93a3">· ${l.startedAt ? mins(l.startedAt) : ''}${l.alive === false ? ' · stale' : ''}</span></div>`).join('')}</div>` : ''}
        ${(hv.recent || []).length ? `<div class="insp-sec">Recent heavy jobs</div><ul class="tl">${[...hv.recent].reverse().slice(0, 10).map((j) => `<li><time>${hhmm(j.endedAt)}</time><span class="v" style="color:${j.exit === '0' ? '#4ade80' : '#ff8a8a'}">${j.exit === '0' ? 'ok' : `exit ${esc(j.exit)}`}</span><span class="s">${esc(R.text(j.owner))} · held ${Math.round(j.heldS / 60)}m · waited ${Math.round(j.waitedS / 60)}m</span></li>`).join('')}</ul>` : ''}`;
    } else if (t.type === 'feed') {
      const f = snap.feeds?.[t.id] || {};
      html = `<div class="insp-kind">data feed</div><div class="insp-title">${esc(f.label || t.id)}</div><div class="chips">${chip(f.ok ? 'live' : 'offline', f.ok ? 'good' : 'bad')}</div>${kv([['reason', esc(f.reason || '')], ['updated', ago(f.at)], ['took', f.ms != null ? `${f.ms} ms` : '']])}
        <div class="row"><button class="insp-link" data-refresh="${esc(t.id)}">↻ Refresh now</button><button class="insp-link" data-refresh="*">↻ Refresh every feed</button></div>`;
    } else if (t.type === 'machines') {
      html = `<div class="insp-kind">the plant</div><div class="insp-title">${snap.machines.length} machines</div>
        <div class="mini-list">${[...snap.machines].sort((a, b) => b.local - a.local).map((m) => `<div data-t="${T({ type: 'machine', id: m.id })}"><span class="dot" style="background:${m.online ? '#4ade80' : '#6b7280'}"></span>${esc(R.host(m.name))} <span style="color:#8b93a3">· ${m.local ? 'this machine' : m.online ? 'via the bus' : 'quiet'} · ${snap.agents.filter((a) => a.machine === m.id).length} agents</span></div>`).join('')}</div>`;
    } else if (t.type === 'repos') {
      const rows = snap.repos.map((r) => ({ r, prs: snap.prs.filter((p) => p.repo === r.slug) })).sort((a, b) => b.prs.length - a.prs.length || a.r.name.localeCompare(b.r.name));
      html = `<div class="insp-kind">repositories</div><div class="insp-title">${snap.repos.length} repos</div>
        <div class="mini-list">${rows.map(({ r, prs }) => `<div data-t="${T({ type: 'repo', id: r.id })}"><span class="dot" style="background:${hex(repoColor(r.id))}"></span>${esc(R.repo(r.name))} <span style="color:#8b93a3">· ${prs.length} PR${prs.length === 1 ? '' : 's'} · ${r.worktreeCount ?? r.worktrees?.length ?? 0} worktrees · ${r.commits24h ?? 0} commits today</span></div>`).join('')}</div>`;
    } else if (t.type === 'agents') {
      const order = ['stalled', 'working', 'thinking', 'idle', 'offline'];
      const groups = order.map((st) => [st, snap.agents.filter((a) => a.state === st)]).concat([['other', snap.agents.filter((a) => !order.includes(a.state))]]).filter(([, l]) => l.length);
      html = `<div class="insp-kind">agents</div><div class="insp-title">${snap.agents.length} agents</div>
        ${groups.map(([st, l]) => `<div class="insp-sec">${st} · ${l.length}</div><div class="mini-list">${l.map((a) => `<div data-t="${T({ type: 'agent', id: a.id })}"><span class="dot" style="background:${hex(STATE_COLOR[a.state] || 0x888888)}"></span>${esc(R.agent(a.name))} <span style="color:#8b93a3">· ${esc(R.host(a.machine))}${a.repo ? ` · ${esc(R.repo(a.repo.split('/').pop()))}` : ''} · ${ago(a.lastActivity)}</span></div>`).join('')}</div>`).join('')}`;
    } else if (t.type === 'subs') {
      const list = snap.agents.flatMap((a) => (a.subagents || []).filter((x) => !x.finished).map((x) => ({ a, x })));
      html = `<div class="insp-kind">subagents</div><div class="insp-title">${list.length} running</div>
        <div class="mini-list">${list.map(({ a, x }) => `<div data-t="${T({ type: 'sub', id: `${a.id}/${x.id}` })}"><span class="dot" style="background:#4ade80"></span><span>${esc(R.text(x.description))} <span style="color:#8b93a3">· ${esc(R.agent(a.name))} · ${esc(x.type)} · ${ago(x.lastAt)}</span></span></div>`).join('') || '<div style="color:#8b93a3">None right now.</div>'}</div>`;
    } else if (t.type === 'prs') {
      // id: '*' for every PR, 'owner/repo' for one repo, 'owner/repo~health' for one kind in one repo.
      const [slug, only] = t.id === '*' ? [null, null] : String(t.id).split('~');
      const all = snap.prs.filter((p) => (!slug || p.repo === slug) && (!only || p.health === only));
      const order = ['lost', 'red', 'conflict', 'bot', 'draft', 'ok'];
      const groups = order.map((h) => [h, all.filter((p) => p.health === h)]).concat([['other', all.filter((p) => !order.includes(p.health))]]).filter(([, l]) => l.length);
      const rr = slug && repoOf(slug);
      html = `<div class="insp-kind">${slug ? `${lk(rr ? { type: 'repo', id: rr.id } : null, esc(R.repo(slugName(slug))))} · pull requests` : 'GitHub port'}</div><div class="insp-title">${all.length} ${only ? `${{ conflict: 'in conflict', red: 'red', lost: 'lost', draft: 'draft', bot: 'bot' }[only] ? '' : `${only} `}` : 'open '}PR${all.length === 1 ? '' : 's'}${only ? ` ${{ conflict: 'in conflict', red: 'with failing checks', lost: 'nobody holds', draft: 'in draft', bot: 'from bots' }[only] || ''}` : ''}</div>
        ${slug ? `<div class="chips">${only ? chipT({ type: 'prs', id: slug }, 'show all of them') : ''}${ext(ghUrl(slug, '/pulls'), 'Open on GitHub')}${chipT({ type: 'repo-prs', id: slug }, 'Go to its dock')}</div>` : ''}
        <div class="chips">${groups.map(([h, l]) => chip(`${l.length} ${h}`, h === 'ok' ? 'good' : h === 'lost' || h === 'red' ? 'bad' : h === 'conflict' ? 'warn' : '')).join('')}</div>
        ${groups.map(([h, l]) => `<div class="insp-sec">${h} · ${l.length}</div><div class="mini-list">${l.slice(0, 40).map((p) => `<div data-t="${T({ type: 'pr', id: p.id })}"><span class="dot" style="background:${hex(HEALTH_COLOR[p.health] || 0x4ade80)}"></span><span>${esc(R.repo(slugName(p.repo)))}#${p.number} ${esc(R.text(p.title))} <span style="color:#8b93a3">· ${ago(p.updatedAt)}</span></span></div>`).join('')}</div>`).join('')}`;
    } else if (t.type === 'merged-list') {
      const list = [...snap.merged].sort((a, b) => b.mergedAt - a.mergedAt);
      html = `<div class="insp-kind">shipped today</div><div class="insp-title">${list.length} merged</div>
        <div class="mini-list">${list.map((m) => `<div data-t="${T({ type: 'merged', id: m.id })}"><span class="dot" style="background:#4ade80"></span><span>${esc(R.repo(String(m.repo).split('/').pop()))}#${m.number} ${esc(R.text(m.title))} <span style="color:#8b93a3">· ${ago(m.mergedAt)}</span></span></div>`).join('') || '<div style="color:#8b93a3">Nothing merged yet today.</div>'}</div>`;
    } else {
      return inspect(null);
    }
    $('#inspector-body').innerHTML = html + fixPanel(t);
    $('#inspector').hidden = false;
    document.body.classList.add('inspecting');
  }

  function fleetHtml(r) {
    const f = r.fleet;
    if (!f && !r.family) return '';
    const lastDeploys = new Map();
    for (const d of f?.deploys || []) if (!lastDeploys.has(d.env)) lastDeploys.set(d.env, d);
    const al = f?.alerts;
    return `<div class="insp-sec">On GitHub</div><div class="chips">
      ${r.family ? ext(r.family.behind && r.family.upstream ? ghUrl(r.family.upstream, '/releases') : ghUrl(r.slug, '/releases'), `v${r.family.version}${r.family.behind ? ` · upstream ${r.family.upstreamVersion}` : ''}`, r.family.behind ? 'warn' : 'good', r.family.behind ? 'See what changed upstream' : 'Releases') : f?.version ? ext(ghUrl(r.slug, '/releases'), `v${f.version}`) : ''}
      ${f?.issues != null ? ext(ghUrl(r.slug, '/issues'), `${f.issues} open issue${f.issues === 1 ? '' : 's'}`) : ''}
      ${f?.release ? ext(f.release.url, `release ${f.release.tag} · ${ago(f.release.at)}`) : ''}
      ${[...lastDeploys.values()].map((d) => ext(ghUrl(r.slug, `/deployments/${encodeURIComponent(d.env)}`), `${d.env} ${d.state.toLowerCase()} · ${ago(d.at)}`, /SUCCESS/.test(d.state) ? 'good' : /FAIL|ERROR/.test(d.state) ? 'bad' : '', `${d.env} deployments`)).join('')}
      ${al?.total ? ext(ghUrl(r.slug, '/security/dependabot'), `${al.total} security alerts${al.CRITICAL + al.HIGH ? ` (${al.CRITICAL + al.HIGH} high)` : ''}`, al.CRITICAL + al.HIGH ? 'bad' : 'warn', 'Dependabot alerts') : ''}</div>
      ${r.family?.behind ? `<div class="chips">${briefBtn({ re: `upgrade:${r.slug}`, title: `Upgrade ${r.slug} to ${r.family.upstreamVersion}`, repo: r.slug, text: `${r.slug} is on v${r.family.version}; the platform (${r.family.upstream}) is at ${r.family.upstreamVersion}. Prepare the upgrade in a fresh worktree on a branch, run the tests, and open a PR. ${ASK_PLAN}` }, `➤ Ask an agent to upgrade to ${r.family.upstreamVersion}`)}${[...lastDeploys.values()].some((d) => /FAIL|ERROR/.test(d.state)) ? '' : ''}</div>` : ''}
      ${[...lastDeploys.values()].filter((d) => /FAIL|ERROR/.test(d.state)).map((d) => `<div class="chips">${briefBtn({ re: `deploy-red:${r.slug}:${d.env}`, title: `${d.env} deploy failing in ${r.slug}`, repo: r.slug, text: `The last ${d.env} deployment of ${r.slug} failed ${ago(d.at)} ago (${ghUrl(r.slug, `/deployments/${encodeURIComponent(d.env)}`)}). Find out why from the deployment and workflow logs and propose a fix. Do not deploy. ${ASK_PLAN}` }, `➤ Ask an agent why ${d.env} failed`)}</div>`).join('')}
      ${(f?.actions || []).length ? `<div class="mini-list">${f.actions.map((w) => `<div class="wf"${w.last?.url && GH.test(w.last.url) ? ` data-href="${esc(w.last.url)}" title="Open the last run on GitHub"` : ''}><span class="dot" style="background:${w.queuedSince && Date.now() - w.queuedSince > 3600e3 ? '#f5b324' : w.running ? '#5aa9ff' : w.last?.conclusion === 'success' ? '#4ade80' : w.last ? '#ff4d4f' : '#6b7280'}"></span><span>${esc(w.name)} <span style="color:#8b93a3">· ${w.last ? `${w.last.conclusion} ${ago(w.last.at)}` : 'no runs'}${w.failStreak >= 2 ? ` · ${w.failStreak} red in a row` : ''}${w.queuedSince ? ` · queued ${ago(w.queuedSince)}` : ''}</span>${w.last?.url && GH.test(w.last.url) ? ' <i class="go" aria-hidden="true">↗</i>' : ''}</span>${w.failStreak >= 2 || (w.queuedSince && Date.now() - w.queuedSince > 3600e3) ? briefBtn({ re: `workflow:${r.slug}:${w.name}`, title: `${w.name} ${w.failStreak >= 2 ? `failing ${w.failStreak} in a row` : 'stuck in the queue'} in ${r.slug}`, repo: r.slug, text: w.failStreak >= 2 ? `The "${w.name}" workflow in ${r.slug} has failed ${w.failStreak} runs in a row; the last ${ago(w.last?.at)} ago: ${w.last?.url || ghUrl(r.slug, '/actions')}. Read the logs, find the cause and fix it on a branch with a PR (or tell me if the workflow should be retired). ${ASK_PLAN}` : `A "${w.name}" run in ${r.slug} has been queued for ${ago(w.queuedSince)} without a runner picking it up: ${ghUrl(r.slug, '/actions')}. Find out why (runner labels, billing, concurrency) and tell me. ${ASK_PLAN}` }, '➤ Ask an agent') : ''}</div>`).join('')}</div><div class="chips">${ext(ghUrl(r.slug, '/actions'), 'All workflow runs')}</div>` : ''}`;
  }

  // ---------------------------------------------------------------- fix it
  // Anything that needs a human gets a brief you can paste into a session, or send over the bus.
  let currentTask = null;
  function fixPanel(t) {
    const alarm = snap.alarms.find((a) => a.target?.type === t.type && a.target?.id === t.id);
    const task = taskFor(t, snap, alarm);
    currentTask = task;
    if (!task) return '';
    const list = recipients(snap, task);
    const blocked = dispatch?.blocked();
    return `<div class="handoff fixit"><p><b>Fix it</b>: ${esc(R.text(task.title))}</p>
      ${task.local ? '' : `<select id="fix-to" aria-label="Agent">${recipientOptions(list, { esc, host: (h) => R.host(h), agent: (n) => R.agent(n) })}</select>`}
      <div class="row"><button class="insp-link" data-fix="copy">⧉ Copy prompt</button>
      ${task.local ? '' : `<button class="insp-link" data-fix="send" ${blocked ? `title="${esc(blocked)}"` : ''}>➤ Send on the bus…</button>`}
      ${task.close ? '<button class="insp-link" data-fix="close">Copy close command</button>' : ''}</div>
      <details><summary>Preview</summary><pre>${esc(R.text(task.text))}</pre></details></div>`;
  }

  function fixAction(kind, task, to) {
    if (!task) return;
    if (kind === 'copy') return dispatch.copy(task.full || task.text, `a prompt: paste it into a Claude Code session`);
    if (kind === 'close') return dispatch.copy(task.close, 'the close command');
    if (kind === 'send') return dispatch.open(task, recipients(snap, task), to);
  }

  // Deploy targets at the control tower: open the editor, reorder, save through the server.
  const redrawDeploy = () => { const el = $('#inspector-body [data-dt-host]'); if (el) el.innerHTML = deployTargetsHtml(snap.deployTargets, { R, feed: snap.feeds?.deploy, edit: dispatch?.settings?.() || { enabled: false }, sign: dispatch?.signing?.() || { enabled: false }, open: dtOpen, act: dpAct }); };
  const readEditor = () => {
    const box = $('#inspector-body .dt-editor');
    if (!box || !dtOpen) return dtOpen;
    const on = new Set([...box.querySelectorAll('[data-dt-dev]')].filter((c) => c.checked).map((c) => c.dataset.dtDev));
    return { ...dtOpen, any: !!box.querySelector('[data-dt-any]')?.checked, devices: dtOpen.devices.map((d) => ({ ...d, on: on.has(d.name) })) };
  };
  async function deployClick(e) {
    const ed = e.target.closest('[data-dt-edit]');
    if (ed) { dtOpen = editorChoices(snap.deployTargets, ed.dataset.dtEdit); redrawDeploy(); return true; }
    if (e.target.closest('[data-dt-cancel]')) { dtOpen = null; redrawDeploy(); return true; }
    if (e.target.closest('[data-dt-any]')) { dtOpen = readEditor(); $('#inspector-body .dt-devices')?.toggleAttribute('hidden', dtOpen.any); return 'native'; }
    if (e.target.closest('[data-dt-dev]')) return 'native';
    const up = e.target.closest('[data-dt-up]');
    if (up) { const reason = $('#inspector-body [data-dt-reason]')?.value || ''; dtOpen = moveUp(readEditor(), up.dataset.dtUp); redrawDeploy(); const r = $('#inspector-body [data-dt-reason]'); if (r) r.value = reason; return true; }
    const sv = e.target.closest('[data-dt-save]');
    if (!sv) return false;
    const body = changeBody(readEditor(), $('#inspector-body [data-dt-reason]')?.value || '');
    const why = $('#inspector-body .dt-why');
    if (body.error) { if (why) why.textContent = body.error; return true; }
    sv.disabled = true; sv.textContent = 'Saving…';
    const r = await dispatch.deployTarget(body);
    if (r.ok) { dtOpen = null; toast(`${body.project}: deploy target is now ${body.devices.join(', ')}`, 'good'); redrawDeploy(); }
    else { sv.disabled = false; sv.textContent = 'Save deploy target'; if (why) why.textContent = r.error || r.message || 'not changed'; }
    return true;
  }

  // Deploy requests, approvals and policies (deploypolicy.mjs on the server). Signing buttons are
  // there only when the server's config allows signing; each one is a click by the person here.
  async function actClick(e) {
    const op = e.target.closest('[data-dp-open]');
    if (op) {
      dpAct = { project: op.dataset.dpProject, kind: op.dataset.dpOpen };
      redrawDeploy();
      if (dpAct.kind === 'approve') { const project = dpAct.project; const tip = await dispatch.deployTip(project); if (dpAct?.project === project) { dpAct = { ...dpAct, tip }; redrawDeploy(); } }
      return;
    }
    if (e.target.closest('[data-dp-close]')) { dpAct = null; redrawDeploy(); return; }
    if (e.target.closest('[data-dp-device],[data-dp-sha-input]')) return;
    const run = async (el, body, done) => {
      el.disabled = true;
      const r = await dispatch.deployAction(body);
      if (r.ok) { dpAct = null; toast(done, 'good'); } else dpAct = { ...(dpAct || { project: body.project }), error: r.error || r.message || 'not done' };
      redrawDeploy();
    };
    const sd = e.target.closest('[data-dp-send]');
    if (sd) { const device = $('#inspector-body [data-dp-device]')?.value; return run(sd, { kind: 'request', project: sd.dataset.dpSend, device }, `${sd.dataset.dpSend}: asked ${device} to deploy its tip`); }
    const sg = e.target.closest('[data-dp-sign]');
    if (sg) { const sha = sg.dataset.dpSha || $('#inspector-body [data-dp-sha-input]')?.value?.trim(); return run(sg, { kind: 'approve', project: sg.dataset.dpSign, sha }, `${sg.dataset.dpSign}: approved ${String(sha).slice(0, 12)}`); }
    const pl = e.target.closest('[data-dp-policy]');
    if (pl) return run(pl, { kind: 'policy', project: pl.dataset.dpProject, mode: pl.dataset.dpPolicy }, `${pl.dataset.dpProject}: policy is now ${pl.dataset.dpPolicy} (signed)`);
    const cs = e.target.closest('[data-dp-cosign]');
    if (cs) return run(cs, { kind: 'cosign', project: cs.dataset.dpCosign }, `${cs.dataset.dpCosign}: co-signed its policy`);
  }

  $('#inspector-body').addEventListener('click', async (e) => {
    if (e.target.closest('[data-dp-open],[data-dp-close],[data-dp-send],[data-dp-sign],[data-dp-policy],[data-dp-cosign],[data-dp-device],[data-dp-sha-input]')) { e.stopPropagation(); await actClick(e); return; }
    if (!e.target.closest('[data-dt-edit],[data-dt-cancel],[data-dt-any],[data-dt-dev],[data-dt-up],[data-dt-save]')) return;
    e.stopPropagation();
    await deployClick(e);
  }, true);

  $('#inspector-body').addEventListener('click', (e) => {
    const df = e.target.closest('[data-diff]');
    if (df) { e.stopPropagation(); const [repo, n] = df.dataset.diff.split('#'); openDiff(repo, n); return; }
    const ak = e.target.closest('[data-ack],[data-unack]');
    if (ak) { e.stopPropagation(); if (ak.dataset.ack) { saveAck(ak.dataset.ack); toast(`Acknowledged ${ak.dataset.ack}: hidden until it goes red again`, 'good'); } else clearAck(ak.dataset.unack); onAck?.(); return; }
    const br = e.target.closest('[data-brief]');
    if (br) { e.stopPropagation(); const task = briefs.get(br.dataset.brief); if (task) fixAction(dispatch?.blocked() ? 'copy' : 'send', task); return; }
    const sc = e.target.closest('[data-scroll]');
    if (sc) { e.stopPropagation(); const to = $(`#inspector-body [data-sec="${sc.dataset.scroll}"]`); to?.scrollIntoView({ behavior: 'smooth', block: 'start' }); to?.classList.add('flash'); setTimeout(() => to?.classList.remove('flash'), 1200); return; }
    if (e.target.closest('a.ext, a.lk')) { e.stopPropagation(); return; } // let the browser open it
    const cp = e.target.closest('[data-copy]');
    if (cp) { e.stopPropagation(); dispatch.copy(cp.dataset.copy, 'the path'); return; }
    const wf = e.target.closest('[data-href]');
    if (wf && GH.test(wf.dataset.href)) { e.stopPropagation(); window.open(wf.dataset.href, '_blank', 'noopener,noreferrer'); return; }
    const b = e.target.closest('[data-fix]');
    if (!b) return;
    e.stopPropagation();
    fixAction(b.dataset.fix, currentTask, $('#fix-to')?.value);
  }, true);

  function talk(name) {
    const ev = snap.events.filter((e) => (e.channel === 'peer' || e.channel === 'bus') && (e.from === name || e.to === name)).slice(-12).reverse();
    if (!ev.length) return '';
    return `<div class="insp-sec">Conversation</div><ul class="tl">${ev.map((e) => `<li><time>${hhmm(e.at)}</time><span class="v" style="color:${e.channel === 'bus' ? '#8ff0e6' : '#ffd98a'}">${e.from === name ? `→ ${esc(R.agent(e.to || 'all')).slice(0, 10)}` : `← ${esc(R.agent(e.from)).slice(0, 10)}`}</span><span class="s" title="${esc(R.text(e.text))}">${esc(R.text(e.text))}</span></li>`).join('')}</ul>`;
  }

  $('#inspector-body').addEventListener('click', async (e) => {
    const rb = e.target.closest('[data-refresh]');
    if (rb) {
      const feeds = rb.dataset.refresh === '*' ? Object.keys(snap.feeds || {}) : [rb.dataset.refresh];
      rb.disabled = true;
      toast(`Refreshing ${feeds.length === 1 ? feeds[0] : 'every feed'}…`);
      const rs = await Promise.all(feeds.map((f) => dispatch.refresh(f)));
      rb.disabled = false;
      const bad = rs.find((r) => !r.ok);
      toast(bad ? `Refresh refused: ${bad.error}` : 'Refreshed', bad ? '' : 'good');
      return;
    }
    const el = e.target.closest('[data-t]');
    if (el) select(JSON.parse(el.dataset.t), true);
  });
  // Top bar tiles, feed chips and the labels floating over the floor are links too.
  for (const id of ['#kpis', '#feeds', '#labels', '#ticker-list', '#alarm-list']) {
    $(id).addEventListener('click', (e) => {
      const el = e.target.closest('[data-t]');
      if (!el || !$(id).contains(el)) return;
      e.stopPropagation();
      select(JSON.parse(el.dataset.t), true);
    }, id === '#ticker-list' || id === '#alarm-list');
  }
  $('#inspector-close').addEventListener('click', () => select(null));

  // ---------------------------------------------------------------- ticker
  $('#filters').innerHTML = Object.keys(filters).map((k) => `<button class="on" data-f="${k}">${k}</button>`).join('');
  $('#filters').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; filters[b.dataset.f] = !filters[b.dataset.f]; b.classList.toggle('on'); renderTicker(); });
  function evText(e) {
    const ag = (n, fb) => `<b>${lk(agentT(n), esc(R.agent(n || fb)))}</b>`;
    const rp = (r) => `<b>${lk(repoT(r), esc(R.repo(String(r).split('/').pop())))}</b>`;
    if (e.channel === 'peer') return `${ag(e.from)} → ${ag(e.to)} ${linkText(e.text, e.repo)}`;
    if (e.channel === 'bus') return `${ag(e.from, '?')}${e.fromHost ? `@${lk(hostT(e.fromHost), esc(R.host(e.fromHost)))}` : ''} → ${ag(e.to, 'all')} ${linkText(e.text, e.repo)}`;
    if (e.channel === 'commit') return `${rp(e.repo)} ${linkText(e.text, e.repo)}`;
    if (e.channel === 'merge') return `${rp(e.repo)} merged ${linkText(e.text, e.repo)}`;
    return linkText(e.text, e.repo);
  }
  // Does an event concern the focused agent, repo or machine?
  function about(e, t) {
    if (t.type === 'agent') { const a = snap.agents.find((x) => x.id === t.id); return !!a && (e.from === a.name || e.to === a.name || (e.repo && repoOf(e.repo)?.id === a.repo)); }
    if (t.type === 'repo' || t.type === 'repo-prs') { const r = repoOf(t.id); return !!r && (repoOf(e.repo)?.id === r.id || (e.refs || []).some((x) => String(x).includes(r.name))); }
    if (t.type === 'machine') return e.fromHost === t.id || e.host === t.id || snap.agents.some((a) => a.machine === t.id && (a.name === e.from || a.name === e.to));
    return true;
  }
  function focusTicker(t, label) {
    tickerFocus = t ? { t, label } : null;
    $('#ticker-focus').hidden = !t;
    if (t) $('#ticker-focus').innerHTML = `Only <b>${esc(label)}</b> <span aria-hidden="true">×</span>`;
    renderTicker();
  }
  $('#ticker-focus').addEventListener('click', () => focusTicker(null));
  function renderTicker() {
    const list = (replayEvents || snap.events).filter((e) => filters[e.channel] && (!tickerFocus || about(e, tickerFocus.t))).slice(-120).reverse();
    $('#ticker-list').innerHTML = list.map((e) => `<div class="ev ${e.tone === 'bad' ? 'bad' : ''} ${seenEvents.has(e.id) ? '' : 'fresh'}" data-id="${esc(e.id)}"><time>${hhmm(e.at)}</time><span class="ch ${e.channel}">${e.channel}</span><span class="tx">${evText(e)}</span></div>`).join('');
    for (const e of list) seenEvents.add(e.id);
  }
  $('#ticker-list').addEventListener('click', (e) => {
    const el = e.target.closest('.ev');
    if (!el) return;
    const ev = (replayEvents || snap.events).find((x) => x.id === el.dataset.id);
    if (!ev) return;
    const t = eventTarget(ev);
    if (t) select(t, true);
    onSelect?.(null, ev);
  });
  // The best single thing an event row stands for.
  function eventTarget(ev) {
    const agent = snap.agents.find((a) => a.name === ev.from || a.name === ev.to);
    if (ev.channel === 'peer' && agent) return { type: 'agent', id: agent.id };
    if (ev.channel === 'bus') return agentT(ev.from) || { type: 'bus', id: 'hub' };
    if (ev.channel === 'queue') return { type: 'queue', id: '*' };
    if (ev.channel === 'merge' && ev.pr) return { type: 'merged', id: ev.pr };
    if (ev.repo) return repoT(ev.repo) || { type: 'repo', id: ev.repo };
    return null;
  }
  setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString(); }, 1000);

  // ---------------------------------------------------------------- tooltip + toasts
  const tip = $('#tooltip');
  function tooltip(pick, x, y) {
    if (!pick || !snap) { tip.hidden = true; return; }
    let html = '';
    const t = pick;
    if (t.type === 'agent') { const a = snap.agents.find((v) => v.id === t.id); if (a) html = `<b>${esc(R.agent(a.name))}</b><span>${a.state}${a.lastTool ? ` · ${esc(a.lastTool.name)} ${ago(a.lastTool.at)}` : ''}</span>`; }
    else if (t.type === 'sub') { const [aid, sid] = [t.id.slice(0, t.id.lastIndexOf('/')), t.id.slice(t.id.lastIndexOf('/') + 1)]; const s = snap.agents.find((a) => a.id === aid)?.subagents?.find((v) => v.id === sid); if (s) html = `<b>${esc(R.text(s.description))}</b><span>subagent · ${esc(s.type)}</span>`; }
    else if (t.type === 'pr') { const p = snap.prs.find((v) => v.id === t.id); if (p) html = `<b>#${p.number} ${esc(R.text(p.title))}</b><span>${p.health}${p.draft ? ' · draft' : ''} · updated ${ago(p.updatedAt)}</span>`; }
    else if (t.type === 'doc') { const d = snap.docs.find((v) => v.id === t.id); if (d) html = `<b>${d.kind.toUpperCase()} ${esc(d.number)} ${esc(R.text(d.title))}</b><span>${d.status}${d.stuck ? ` · stuck ${d.idleDays} d` : ''}</span>`; }
    else if (t.type === 'worktree') { const r = snap.repos.find((v) => v.worktrees?.some((w) => w.path === t.id)); const w = r?.worktrees.find((v) => v.path === t.id); if (w) html = `<b>${esc(R.text(w.name))}</b><span>${esc(R.text(w.branch || 'detached'))} · ${ago(w.touchedAt)}${w.dirty ? ` · ${w.dirty} uncommitted` : ''}</span>`; }
    else if (t.type === 'repo' || t.type === 'repo-prs') { const r = snap.repos.find((v) => v.id === t.id || v.slug === t.id); if (r) html = `<b>${esc(R.repo(r.name))}</b><span>${t.type === 'repo-prs' ? 'GitHub dock' : 'workcell'}</span>`; }
    else if (t.type === 'machine') { const m = snap.machines.find((v) => v.id === t.id); if (m) html = `<b>${esc(R.host(m.name))}</b><span>${m.local ? 'this machine' : 'remote'}</span>`; }
    else if (t.type === 'slot') { const s = snap.queue?.slots?.find((v) => v.id === t.id); if (s) html = `<b>Slot ${esc(s.num)} · ${esc(s.kind)}</b><span>${esc(R.text(s.status))}</span>`; }
    else if (t.type === 'merged') { const m = snap.merged.find((v) => v.id === t.id); if (m) html = `<b>#${m.number} ${esc(R.text(m.title))}</b><span>merged ${ago(m.mergedAt)}</span>`; }
    else html = `<b>${{ lost: 'Lost & found', bus: 'Release bus', queue: 'Release gate', docs: 'Design office', lease: 'Running gate', heavy: snap.heavy?.slot ? `Heavy slot: ${R.text(snap.heavy.slot.owner)}` : 'Heavy slot: free' }[t.type] || t.type}</b>`;
    if (!html) { tip.hidden = true; return; }
    tip.innerHTML = html;
    tip.hidden = false;
    tip.style.left = `${Math.min(window.innerWidth - 330, x + 14)}px`;
    tip.style.top = `${y + 14}px`;
  }
  // Screen readers hear what sighted users see pop up (cleared first so a repeat is announced again).
  function announce(text) {
    const a = $('#announce');
    if (!a) return;
    a.textContent = '';
    queueMicrotask(() => { a.textContent = text; });
  }
  function toast(text, cls = '', target) {
    announce(text);
    const el = document.createElement('div');
    el.className = `toast ${cls}`;
    el.textContent = text;
    if (target) el.addEventListener('click', () => select(target, true));
    $('#toast-zone').appendChild(el);
    setTimeout(() => el.remove(), 5200);
  }

  // ---------------------------------------------------------------- right-click menu
  const NAMES = { lost: 'Lost & found', bus: 'Release bus', queue: 'Release gate', docs: 'Design office', heavy: 'Heavy slot', prs: 'Open PRs', machines: 'Machines', agents: 'Agents', subs: 'Subagents', 'merged-list': 'Merged today' };
  function describe(t) {
    if (!snap || !t) return null;
    const out = { name: NAMES[t.type] || t.type };
    if (t.type === 'agent') { const a = snap.agents.find((x) => x.id === t.id); if (a) Object.assign(out, { name: R.agent(a.name), copy: a.name, path: a.cwd, ticker: true, noteTo: a.remote ? null : a }); }
    else if (t.type === 'sub') { const a = snap.agents.find((x) => t.id.startsWith(`${x.id}/`)); const sb = a?.subagents?.find((x) => `${a.id}/${x.id}` === t.id); if (sb) Object.assign(out, { name: R.text(sb.description), branch: sb.branch, path: sb.worktreePath, parent: { type: 'agent', id: a.id } }); }
    else if (t.type === 'pr') { const pr = snap.prs.find((x) => x.id === t.id); if (pr) Object.assign(out, { name: `${R.repo(slugName(pr.repo))}#${pr.number}`, copy: `${pr.repo}#${pr.number}`, url: pr.url, forge: forgeName(pr), branch: pr.branch, checkout: checkoutCmd(pr), repo: repoT(pr.repo), diff: isGitlab(pr) ? null : { repo: pr.repo, number: pr.number } }); }
    else if (t.type === 'merged') { const m = snap.merged.find((x) => x.id === t.id); if (m) Object.assign(out, { name: `#${m.number} ${R.text(m.title)}`, url: m.url, forge: forgeName(m), branch: m.branch }); }
    else if (t.type === 'repo' || t.type === 'repo-prs') { const r = repoOf(t.id); if (r) Object.assign(out, { name: R.repo(r.name), copy: r.slug || r.name, url: repoUrl(r), forge: forgeName(r), path: r.path, ticker: true, other: t.type === 'repo' ? (r.slug ? { type: 'repo-prs', id: r.slug, label: `Go to its ${forgeName(r)} dock` } : null) : { type: 'repo', id: r.id, label: 'Go to its workcell' } }); }
    else if (t.type === 'machine') { const m = snap.machines.find((x) => x.id === t.id); if (m) Object.assign(out, { name: R.host(m.name), copy: m.id, ticker: true }); }
    else if (t.type === 'worktree') { const r = snap.repos.find((x) => x.worktrees?.some((w) => w.path === t.id)); const w = r?.worktrees.find((x) => x.path === t.id); if (w) Object.assign(out, { name: R.text(w.name), branch: w.branch, path: w.path, repo: { type: 'repo', id: r.id } }); }
    else if (t.type === 'doc') { const d = snap.docs.find((x) => x.id === t.id); if (d) Object.assign(out, { name: `${d.kind.toUpperCase()} ${d.number}`, copy: `${d.kind.toUpperCase()} ${d.number} ${d.title}`, path: d.file }); }
    else if (t.type === 'feed') Object.assign(out, { name: snap.feeds?.[t.id]?.label || t.id, refresh: t.id });
    else if (t.type === 'bus') Object.assign(out, { name: 'Release bus', other: { type: 'queue', id: '*', label: 'Open the deployment queue' }, refresh: 'bus' });
    else if (t.type === 'queue' || t.type === 'slot' || t.type === 'lease') Object.assign(out, { name: 'Release gate', other: { type: 'bus', id: 'hub', label: 'Go to the release bus' }, refresh: 'bus' });
    return out;
  }
  const place = new Set(['agent', 'sub', 'pr', 'merged', 'repo', 'repo-prs', 'machine', 'worktree', 'doc', 'lost', 'bus', 'queue', 'docs', 'heavy', 'slot', 'lease', 'prs', 'merged-list']);
  function openMenu(t, x, y, { alarm, point } = {}) {
    if (!t && point) {
      return menu.open([
        { icon: '🚶', label: isWalking?.() ? 'Walk here' : 'Walk from here', run: () => onPoint?.(point, 'walk') },
        !isWalking?.() && { icon: '✈', label: 'Fly here', run: () => onPoint?.(point, 'fly') },
      ], x, y, 'The floor');
    }
    const d = describe(t);
    if (!d) return;
    const task = snap && taskFor(t, snap, alarm || snap.alarms.find((a) => a.target?.type === t.type && a.target?.id === t.id));
    const sendBlock = dispatch?.blocked();
    const walking = isWalking?.();
    const copy = (v, what) => dispatch.copy(v, what);
    const items = [
      { icon: '🔍', label: 'Inspect', run: () => select(t, false) },
      place.has(t.type) && { icon: walking ? '🚶' : '✈', label: walking ? 'Walk over' : 'Fly to', run: () => select(t, true) },
      place.has(t.type) && !walking && { icon: '🚶', label: 'Walk over', run: () => { select(t, false); onWalk?.(t); } },
      d.other && { icon: '↪', label: d.other.label, run: () => select({ type: d.other.type, id: d.other.id }, true) },
      d.parent && { icon: '↑', label: 'Its parent session', run: () => select(d.parent, true) },
      d.repo && { icon: '▦', label: 'Its repo', run: () => select(d.repo, true) },
      d.ticker && { icon: '≡', label: 'Show only its events', run: () => focusTicker(t, d.name) },
      d.refresh && { icon: '↻', label: 'Refresh this feed', run: async () => { const r = await dispatch.refresh(d.refresh); toast(r.ok ? 'Refreshed' : `Refresh refused: ${r.error}`, r.ok ? 'good' : ''); } },
      (task || d.noteTo) && '-',
      task && { icon: '⧉', label: 'Copy fix prompt', run: () => fixAction('copy', task) },
      task && !task.local && { icon: '➤', label: 'Send fix to an agent…', disabled: sendBlock, run: () => fixAction('send', task) },
      task?.close && { icon: '✕', label: 'Copy close command', run: () => fixAction('close', task) },
      d.noteTo && { icon: '✉', label: `Write to ${R.agent(d.noteTo.name)}…`, disabled: sendBlock, run: () => dispatch.open({ re: `hello:${d.noteTo.name}`, title: `Note to ${d.noteTo.name}`, text: '', suggest: d.noteTo.name, repo: d.noteTo.repo }, recipients(snap, { suggest: d.noteTo.name, repo: d.noteTo.repo }), d.noteTo.name) },
      (d.url || d.copy || d.branch || d.path || d.checkout) && '-',
      d.diff && !R.on && { icon: '±', label: 'View diff', run: () => openDiff(d.diff.repo, d.diff.number) },
      d.url && !R.on && { icon: '↗', label: `Open on ${d.forge || 'GitHub'}`, run: () => window.open(d.url, '_blank', 'noopener') },
      d.copy && { icon: '⎘', label: 'Copy name', run: () => copy(R.on ? d.name : d.copy, 'the name') },
      d.branch && !R.on && { icon: '⎇', label: 'Copy branch', run: () => copy(d.branch, 'the branch') },
      d.checkout && !R.on && { icon: '⌥', label: 'Copy checkout command', run: () => copy(d.checkout, 'the checkout command') },
      d.path && !R.on && { icon: '📁', label: 'Copy path', run: () => copy(d.path, 'the path') },
    ];
    // Drop separators at the ends or doubled up.
    const clean = items.filter(Boolean).filter((it, i, a) => it !== '-' || (i > 0 && i < a.length - 1 && a[i - 1] !== '-'));
    menu.open(clean, x, y, esc(d.name));
  }
  // Right-click anything with a target in the panels, the top bar, the ticker or the floating labels.
  document.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input, textarea, select, #send-dialog, #ctx-menu')) return;
    const alarmEl = e.target.closest('.alarm');
    const ev = e.target.closest('.ev');
    const el = e.target.closest('[data-t]');
    let t = null, alarm = null;
    if (el) t = JSON.parse(el.dataset.t);
    else if (alarmEl) { alarm = snap.alarms[+alarmEl.dataset.i]; t = alarm?.target; }
    else if (ev) { const x = (replayEvents || snap.events).find((v) => v.id === ev.dataset.id); t = x && eventTarget(x); }
    if (alarmEl && !alarm) alarm = snap.alarms[+alarmEl.dataset.i];
    if (!t) return;
    e.preventDefault();
    openMenu(t, e.clientX, e.clientY, { alarm });
  });

  function select(t, focus = false) {
    selected = t;
    inspect(t);
    renderTree();
    onSelect?.(t);
    if (focus && t) onFocus?.(t);
  }

  return {
    update(s) {
      const prevAlarms = new Set((snap?.alarms || []).map((a) => a.id));
      snap = s;
      renderTop(); renderTree(); renderAndon(); renderTicker();
      if (selected) inspect(selected);
      if (prevAlarms.size || snap.alarms.length) for (const a of snap.alarms) if (!prevAlarms.has(a.id) && a.severity === 'critical' && prevAlarms.size) { toast(`⚠ ${R.text(a.title)}`, 'critical', a.target); onCritical?.(a); }
    },
    replay(events, at) {
      replayEvents = events;
      if (events) $('#live-badge').textContent = `Replay · ${new Date(at).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })}`;
      else $('#live-badge').textContent = 'Live';
      if (snap) renderTicker();
    },
    rerender() { if (snap) { renderTop(); renderTree(); renderAndon(); renderTicker(); if (selected) inspect(selected); } },
    select, tooltip, toast, announce, openMenu, focusTicker,
    openViewMenu: (items, x, y) => menu.open(items, x, y, 'View'),
    get selected() { return selected; },
    markSeen(ids) { for (const id of ids) seenEvents.add(id); },
  };
}
