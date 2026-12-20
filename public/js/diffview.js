// The PR diff viewer: a modal with the PR's state and checks, its files (size bars), and the diff in
// unified or split form. Read-only. The server reads it with this machine's gh; nothing here writes.
import { R } from './names.js';
import { esc } from './palette.js';

const $ = (s, el = document) => el.querySelector(s);
const MODE_KEY = 'tracegate-ui.diff.mode';
const BIG_FILE = 400; // lines: render on demand
const CONTEXT_FOLD = 8; // unchanged lines kept around a change

export function createDiffView({ getToken, toast, onSendFix }) {
  const root = document.createElement('div');
  root.id = 'diff';
  root.className = 'modal';
  root.hidden = true;
  root.innerHTML = `<div class="diff-card" role="dialog" aria-modal="true" aria-labelledby="diff-h">
    <header class="diff-head">
      <div class="diff-title"><div class="insp-kind" id="diff-kind"></div><h2 id="diff-h"></h2><div class="chips" id="diff-chips"></div></div>
      <div class="diff-tools">
        <div class="seg" role="group" aria-label="Diff layout"><button data-mode="unified">Unified</button><button data-mode="split">Split</button></div>
        <a id="diff-gh" class="tl-btn" target="_blank" rel="noopener">Open on GitHub ↗</a>
        <button id="diff-fix" class="tl-btn">➤ Send fix…</button>
        <button id="diff-close" class="tl-btn" aria-label="Close">✕</button>
      </div>
    </header>
    <div class="diff-body"><nav id="diff-files" aria-label="Files"></nav><section id="diff-pane" tabindex="0"></section></div>
  </div>`;
  document.body.appendChild(root);
  let mode = localStorage.getItem(MODE_KEY) === 'split' ? 'split' : 'unified';
  let data = null;
  let current = null;
  let prevFocus = null;

  const lineNo = (x) => (x == null ? '' : x);
  function hunkRows(h) {
    // Fold long runs of unchanged lines, keeping CONTEXT_FOLD either side of a change.
    const out = [];
    const L = h.lines;
    for (let i = 0; i < L.length;) {
      if (L[i][0] !== ' ') { out.push(L[i]); i++; continue; }
      let j = i;
      while (j < L.length && L[j][0] === ' ') j++;
      const run = j - i;
      const keepHead = i === 0 ? 0 : CONTEXT_FOLD;
      const keepTail = j === L.length ? 0 : CONTEXT_FOLD;
      if (run > keepHead + keepTail + 3) {
        out.push(...L.slice(i, i + keepHead), ['fold', run - keepHead - keepTail, L.slice(i + keepHead, j - keepTail)], ...L.slice(j - keepTail, j));
      } else out.push(...L.slice(i, j));
      i = j;
    }
    return out;
  }
  const cls = { '+': 'add', '-': 'del', ' ': 'ctx', '\\': 'meta' };
  function unified(f) {
    return f.hunks.map((h) => `<tr class="hunk"><td colspan="3">${esc(h.head)}</td></tr>${hunkRows(h).map((l) => l[0] === 'fold'
      ? `<tr class="fold"><td colspan="3"><button data-unfold>⋯ ${l[1]} unchanged lines</button><template>${l[2].map((x) => `<tr class="ctx"><td class="n">${lineNo(x[1])}</td><td class="n">${lineNo(x[2])}</td><td class="c"><span class="s"> </span>${esc(x[3])}</td></tr>`).join('')}</template></td></tr>`
      : `<tr class="${cls[l[0]]}"><td class="n">${lineNo(l[1])}</td><td class="n">${lineNo(l[2])}</td><td class="c"><span class="s">${l[0] === '\\' ? '' : esc(l[0])}</span>${esc(l[3])}</td></tr>`).join('')}`).join('');
  }
  function split(f) {
    // Pair each run of deletions with the run of additions that follows it.
    return f.hunks.map((h) => {
      let rows = `<tr class="hunk"><td colspan="4">${esc(h.head)}</td></tr>`;
      const L = hunkRows(h);
      for (let i = 0; i < L.length;) {
        const l = L[i];
        if (l[0] === 'fold') { rows += `<tr class="fold"><td colspan="4"><button data-unfold>⋯ ${l[1]} unchanged lines</button><template>${l[2].map((x) => `<tr class="ctx"><td class="n">${lineNo(x[1])}</td><td class="c">${esc(x[3])}</td><td class="n">${lineNo(x[2])}</td><td class="c">${esc(x[3])}</td></tr>`).join('')}</template></td></tr>`; i++; continue; }
        if (l[0] === ' ' || l[0] === '\\') { rows += `<tr class="${cls[l[0]]}"><td class="n">${lineNo(l[1])}</td><td class="c">${esc(l[3])}</td><td class="n">${lineNo(l[2])}</td><td class="c">${esc(l[3])}</td></tr>`; i++; continue; }
        const del = [];
        const add = [];
        while (i < L.length && L[i][0] === '-') del.push(L[i++]);
        while (i < L.length && L[i][0] === '+') add.push(L[i++]);
        for (let k = 0; k < Math.max(del.length, add.length); k++) {
          const d = del[k];
          const a = add[k];
          rows += `<tr><td class="n">${d ? d[1] : ''}</td><td class="c ${d ? 'del' : 'empty'}">${d ? esc(d[3]) : ''}</td><td class="n">${a ? a[2] : ''}</td><td class="c ${a ? 'add' : 'empty'}">${a ? esc(a[3]) : ''}</td></tr>`;
        }
      }
      return rows;
    }).join('');
  }
  const lines = (f) => f.hunks.reduce((s, h) => s + h.lines.length, 0);
  function fileHtml(f, i, force = false) {
    const body = f.binary ? '<p class="diff-note">Binary file: open it on GitHub.</p>'
      : !f.hunks.length ? `<p class="diff-note">${f.status === 'renamed' ? 'Renamed, no changes.' : 'No text changes.'}</p>`
      : lines(f) > BIG_FILE && !force ? `<p class="diff-note">${lines(f)} lines. <button class="tl-btn" data-load="${i}">Show the diff</button></p>`
      : `<table class="diff-table ${mode}">${mode === 'split' ? '<colgroup><col class="cn"><col><col class="cn"><col></colgroup>' : '<colgroup><col class="cn"><col class="cn"><col></colgroup>'}${mode === 'split' ? split(f) : unified(f)}</table>`;
    return `<article class="diff-file" id="df-${i}" data-i="${i}"><h3><span class="st st-${f.status}">${f.status}</span>${f.oldPath && f.status === 'renamed' ? `${esc(R.text(f.oldPath))} → ` : ''}${esc(R.text(f.path))}<span class="n"><b class="a">+${f.add}</b> <b class="d">−${f.del}</b></span></h3>${body}</article>`;
  }
  function render() {
    if (!data) return;
    const p = data.pr;
    const files = data.files;
    const max = Math.max(1, ...files.map((f) => f.add + f.del));
    $('#diff-kind', root).textContent = `pull request · ${current.repo}`;
    $('#diff-h', root).textContent = `#${p.number} ${R.text(p.title)}`;
    const failing = p.checks.filter((c) => /fail|error|timed_out|cancel/.test(c.state)).length;
    const pending = p.checks.filter((c) => /pending|queued|in_progress|expected/.test(c.state)).length;
    $('#diff-chips', root).innerHTML = [
      `<span class="chip ${p.state === 'OPEN' ? 'info' : p.state === 'MERGED' ? 'good' : ''}">${esc(p.state.toLowerCase())}${p.draft ? ' · draft' : ''}</span>`,
      `<span class="chip">${esc(R.text(p.head))} → ${esc(p.base)}</span>`,
      p.checks.length ? `<span class="chip ${failing ? 'bad' : pending ? 'warn' : 'good'}">${failing ? `${failing} checks failing` : pending ? `${pending} checks pending` : 'checks green'}</span>` : '<span class="chip">no checks</span>',
      p.mergeable === 'CONFLICTING' ? '<span class="chip warn">conflicts</span>' : '',
      p.review ? `<span class="chip">${esc(p.review.toLowerCase().replace(/_/g, ' '))}</span>` : '',
      `<span class="chip">${p.changedFiles} files <b class="a">+${p.additions}</b> <b class="d">−${p.deletions}</b></span>`,
    ].join('');
    $('#diff-gh', root).href = /^https:\/\/github\.com\//.test(p.url) ? `${p.url}/files` : '#';
    root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('#diff-files', root).innerHTML = `<input id="diff-filter" type="search" placeholder="Filter files" aria-label="Filter files">${failing ? `<div class="diff-checks">${p.checks.filter((c) => /fail|error|timed_out|cancel/.test(c.state)).map((c) => `<a ${c.url && /^https:\/\//.test(c.url) ? `href="${esc(c.url)}" target="_blank" rel="noopener"` : ''} class="chk"><span class="dot" style="background:#ff4d4f"></span>${esc(c.name)}</a>`).join('')}</div>` : ''}<ol>${files.map((f, i) => `<li><button data-jump="${i}" title="${esc(R.text(f.path))}"><span class="fn">${esc(R.text(f.path.split('/').pop()))}</span><span class="dir">${esc(R.text(f.path.split('/').slice(0, -1).join('/')))}</span><span class="bar"><i class="a" style="width:${(f.add / max) * 100}%"></i><i class="d" style="width:${(f.del / max) * 100}%"></i></span><span class="n"><b class="a">+${f.add}</b> <b class="d">−${f.del}</b></span></button></li>`).join('')}</ol>`;
    $('#diff-pane', root).innerHTML = data.diffError ? `<p class="diff-note warn">${esc(data.diffError)}</p>` : files.map((f, i) => fileHtml(f, i)).join('') || '<p class="diff-note">No file changes.</p>';
  }

  async function open(target) {
    if (R.on) { toast('Privacy mode is on: turn it off (P) to read diffs', ''); return; }
    current = target;
    prevFocus = document.activeElement;
    data = null;
    root.hidden = false;
    $('#diff-kind', root).textContent = `pull request · ${target.repo}`;
    $('#diff-h', root).textContent = `#${target.number} …`;
    $('#diff-chips', root).innerHTML = '';
    $('#diff-files', root).innerHTML = '';
    $('#diff-pane', root).innerHTML = '<p class="diff-note">Reading the diff with gh…</p>';
    $('#diff-close', root).focus();
    const r = await fetch('/api/pr-diff', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tracegate-ui-token': getToken() || '' }, body: JSON.stringify({ repo: target.repo, number: target.number }) })
      .then((x) => x.json()).catch((e) => ({ ok: false, error: e.message }));
    if (current !== target || root.hidden) return;
    if (!r.ok) { $('#diff-pane', root).innerHTML = `<p class="diff-note warn">Couldn't read it: ${esc(r.error || 'unknown error')}</p>`; return; }
    data = r;
    render();
  }
  function close() {
    root.hidden = true;
    data = null;
    current = null;
    if (prevFocus?.focus && document.contains(prevFocus)) prevFocus.focus();
  }

  root.addEventListener('click', (e) => {
    if (e.target === root) return close();
    const t = e.target;
    if (t.closest('#diff-close')) return close();
    if (t.closest('#diff-fix')) { const c = current; close(); return onSendFix?.(c); }
    const m = t.closest('[data-mode]');
    if (m) { mode = m.dataset.mode; localStorage.setItem(MODE_KEY, mode); return render(); }
    const j = t.closest('[data-jump]');
    if (j) { const el = $(`#df-${j.dataset.jump}`, root); el?.scrollIntoView({ block: 'start' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 900); return; }
    const ld = t.closest('[data-load]');
    if (ld) { const i = +ld.dataset.load; $(`#df-${i}`, root).outerHTML = fileHtml(data.files[i], i, true); return; }
    const uf = t.closest('[data-unfold]');
    if (uf) { const row = uf.closest('tr'); const tpl = row.querySelector('template'); row.insertAdjacentHTML('afterend', tpl.innerHTML); row.remove(); }
  });
  root.addEventListener('input', (e) => {
    if (e.target.id !== 'diff-filter' || !data) return;
    const q = e.target.value.trim().toLowerCase();
    data.files.forEach((f, i) => {
      const hit = !q || f.path.toLowerCase().includes(q);
      $(`[data-jump="${i}"]`, root)?.closest('li')?.toggleAttribute('hidden', !hit);
      $(`#df-${i}`, root)?.toggleAttribute('hidden', !hit);
    });
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target.matches('input')) return;
    if (e.key === 'j' || e.key === 'k') {
      // Next / previous file, from the one at the top of the pane.
      const pane = $('#diff-pane', root);
      const arts = [...pane.querySelectorAll('.diff-file:not([hidden])')];
      const top = pane.getBoundingClientRect().top + 4;
      let i = arts.findIndex((a) => a.getBoundingClientRect().bottom > top);
      i = Math.max(0, Math.min(arts.length - 1, i + (e.key === 'j' ? 1 : -1)));
      arts[i]?.scrollIntoView({ block: 'start' });
    }
  });
  return { open, close, get isOpen() { return !root.hidden; } };
}
