// Which device deploys which project, at the control tower (the release bus inspector) and on the
// dashboard's release queue card. Pure HTML builders and the editor's state, so they are tested
// under Node: the inspector wires the clicks (hud.js) and the server checks and applies a change
// through `tracegate deploy-target set` (server.mjs, collector/deploytargets.mjs).
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (x) => String(x ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
const plain = { host: (s) => s, repo: (s) => s, on: false };

/** One line per project: what the target is, who holds the role now, and how it reads. */
export function projectRows(dt) {
  return (dt?.projects || []).map((p) => {
    const h = p.holder;
    const holder = !h ? { text: 'nobody holds it', tone: 'muted' }
      : !h.live ? { text: `${h.host} (expired)`, tone: 'muted', host: h.host }
        : !h.allowed ? { text: `${h.host}, no longer a target: it stops at its next check`, tone: 'warn', host: h.host }
          : { text: `${h.host}, epoch ${h.epoch}`, tone: 'good', host: h.host };
    const target = p.rule === 'unrestricted' ? 'not set: any device may deploy'
      : p.rule === 'any' ? `any deploy-capable device${p.devices.length ? ` (${p.devices.join(', ')})` : ''}` : p.devices.join(', ');
    return { project: p.project, label: p.project === '*' ? 'default (*)' : p.project, inherited: p.from === '*' && p.project !== '*', rule: p.rule, devices: p.devices, primary: p.primary, target, holder, here: p.here, reason: p.reason, updatedBy: p.updatedBy };
  });
}

/**
 * The editor's choices for one project, in order: the devices the target lists first (in its order),
 * then the other deploy-capable devices, unticked. `any` is ticked when the rule is "any".
 */
export function editorChoices(dt, project) {
  const p = (dt?.projects || []).find((x) => x.project === project);
  const listed = p?.rule === 'list' ? p.devices : [];
  const rest = (dt?.deployDevices || []).filter((d) => !listed.some((x) => x.toLowerCase() === d.toLowerCase()));
  return { project, any: p?.rule === 'any', devices: [...listed.map((name) => ({ name, on: true })), ...rest.map((name) => ({ name, on: false }))] };
}

/** Move one device up in the editor's order. */
export function moveUp(choices, name) {
  const i = choices.devices.findIndex((d) => d.name === name);
  if (i <= 0) return choices;
  const devices = [...choices.devices];
  [devices[i - 1], devices[i]] = [devices[i], devices[i - 1]];
  return { ...choices, devices };
}

/** The request body for /api/deploy-target, or { error } when nothing is chosen. */
export function changeBody(choices, reason = '') {
  const devices = choices.any ? ['any'] : choices.devices.filter((d) => d.on).map((d) => d.name);
  if (!devices.length) return { error: 'Tick at least one device, or "any deploy-capable device".' };
  return { project: choices.project, devices, reason: String(reason).trim().slice(0, 500) };
}

const TONE = { good: '#4ade80', warn: '#f5b324', muted: '#8b93a3' };
const dotc = (c) => `<span class="dot" style="background:${c}"></span>`;

/** The editor's form for one project. */
export function editorHtml(choices, { R = plain } = {}) {
  const p = esc(choices.project);
  return `<div class="dt-editor" data-dt-project="${p}">
    <label class="dt-any"><input type="checkbox" data-dt-any ${choices.any ? 'checked' : ''}> any deploy-capable device</label>
    <div class="mini-list dt-devices"${choices.any ? ' hidden' : ''}>${choices.devices.map((d, i) => `<div><label><input type="checkbox" data-dt-dev="${esc(d.name)}" ${d.on ? 'checked' : ''}> ${esc(R.host(d.name))}</label>${i ? ` <button class="chip act ghost" data-dt-up="${esc(d.name)}" title="Prefer it over the one above">▲</button>` : ' <span style="color:#8b93a3">first = preferred</span>'}</div>`).join('') || '<div style="color:#8b93a3">No deploy-capable devices in the pool (<code>tracegate pool join --capabilities gate,deploy</code> on each machine).</div>'}</div>
    <input class="dt-reason" data-dt-reason placeholder="Why (goes in the pool's audit trail)" maxlength="500">
    <div class="chips"><button class="chip act" data-dt-save="${p}">Save deploy target</button><button class="chip act ghost" data-dt-cancel="${p}">Cancel</button><span class="dt-why" style="color:#ffb4b4"></span></div>
  </div>`;
}

/** A project's policy, as the floor says it. `policy` is null when tracegate-ci cannot show one. */
export function policyText(dt, project) {
  if (!dt?.policy) return null;
  const e = dt.policy[project];
  if (!e || !e.mode) return { mode: 'off', text: 'off (no policy set: nothing deploys)', tone: 'muted' };
  const co = e.cosignedBy?.length ? `; co-signed by ${e.cosignedBy.join(', ')}` : '';
  const tone = e.mode === 'auto' ? 'good' : e.mode === 'ask' ? 'warn' : 'muted';
  const what = e.mode === 'auto' ? 'auto (a request deploys)' : e.mode === 'ask' ? 'ask (each commit needs an approval)' : 'off';
  return { mode: e.mode, text: `${what}${e.by ? `, signed by ${e.by}` : ''}${co}`, tone };
}

/** Approvals not yet used or expired, for one project. */
export const liveApprovals = (dt, project) => (dt?.approvals || []).filter((a) => a.project === project && a.live);

/** The devices a project may be deployed on (its list, else every deploy device). */
export function deployChoices(dt, project) {
  const p = (dt?.projects || []).find((x) => x.project === project);
  const all = dt?.deployDevices || [];
  return p?.rule === 'list' ? p.devices.filter((d) => all.some((x) => x.toLowerCase() === d.toLowerCase())) : all;
}

/**
 * The deploy buttons under one project, and the open form if any. `edit` and `sign` are the two
 * switches from /api/config; `act` is { project, kind: 'request'|'approve', tip?, error? }.
 */
export function actionsHtml(dt, project, { R = plain, edit = { enabled: false }, sign = { enabled: false }, act = null } = {}) {
  if (project === '*') return '';
  const p = esc(project);
  const out = [];
  const btn = [];
  if (edit.enabled) btn.push(`<button class="chip act" data-dp-open="request" data-dp-project="${p}">Deploy on…</button>`);
  if (sign.enabled && dt?.policy) {
    btn.push(`<button class="chip act" data-dp-open="approve" data-dp-project="${p}">Approve tip…</button>`);
    const cur = dt.policy[project]?.mode || 'off';
    for (const m of ['ask', 'auto', 'off']) if (m !== cur) btn.push(`<button class="chip act ghost" data-dp-policy="${m}" data-dp-project="${p}" title="Signs with your SSH key">Set ${m}</button>`);
    if (dt.policy[project]?.mode) btn.push(`<button class="chip act ghost" data-dp-cosign="${p}" title="Adds your signature to this policy, unchanged">Co-sign</button>`);
  }
  if (btn.length) out.push(`<div class="chips dp-actions">${btn.join('')}</div>`);
  if (act?.project === project && act.kind === 'request') {
    const devs = deployChoices(dt, project);
    out.push(`<div class="dp-form" data-dp-form="request">${devs.length ? `<select data-dp-device>${devs.map((d) => `<option value="${esc(d)}">${esc(R.host(d))}</option>`).join('')}</select>
      <button class="chip act" data-dp-send="${p}">Send request</button>` : '<span style="color:#8b93a3">No device may deploy it: change its deploy target first.</span>'}
      <button class="chip act ghost" data-dp-close>Cancel</button>
      <div>A request is never an approval: the device deploys only under its own signed policy.</div></div>`);
  }
  if (act?.project === project && act.kind === 'approve') {
    const tip = act.tip;
    out.push(`<div class="dp-form" data-dp-form="approve">${tip?.sha ? `Approve <code>${esc(tip.sha.slice(0, 12))}</code>${tip.subject ? ` ${esc(tip.subject)}` : ''}?
      <button class="chip act" data-dp-sign="${p}" data-dp-sha="${esc(tip.sha)}">Sign approval</button>` : `<input data-dp-sha-input placeholder="full commit (40 hex)" maxlength="40" size="42"> <button class="chip act" data-dp-sign="${p}">Sign approval</button>${tip?.error ? `<div>${esc(tip.error)}</div>` : ''}`}
      <button class="chip act ghost" data-dp-close>Cancel</button>
      <div>One deploy of this commit only. Signed with your SSH key, which must be loaded in ssh-agent.</div></div>`);
  }
  if (act?.project === project && act.error) out.push(`<div class="dp-why" style="color:#ffb4b4">${esc(act.error)}</div>`);
  return out.join('');
}

/**
 * The control tower's "Deploy targets" section. `edit` is { enabled, reason } from /api/config, and
 * `open` the project whose editor is open, with its choices.
 */
export function deployTargetsHtml(dt, { R = plain, feed = null, edit = { enabled: false }, sign = { enabled: false }, open = null, act = null } = {}) {
  if (!dt) return feed?.reason ? `<div style="color:#8b93a3">${esc(feed.reason)}</div>` : '<div style="color:#8b93a3">No pool yet.</div>';
  const rows = projectRows(dt);
  const gate = dt.gateDevices?.length ? dt.gateDevices.map((d) => esc(R.host(d))).join(', ') : 'none recorded';
  const out = [`<div class="chips"><span class="chip">${(dt.devices || []).length} devices</span><span class="chip">gates: ${gate}</span>${dt.host ? `<span class="chip">this device: ${esc(R.host(dt.host))}</span>` : ''}</div>`];
  const targetText = (r) => (r.rule === 'unrestricted' ? r.target : `${r.rule === 'any' ? 'any deploy-capable device: ' : ''}${r.devices.map((d) => R.host(d)).join(', ') || 'none yet'}`);
  out.push(`<div class="mini-list">${rows.map((r) => `<div>${dotc(TONE[r.holder.tone])}<span><b>${esc(R.repo(r.label))}</b>${r.inherited ? ' <span style="color:#8b93a3">(from *)</span>' : ''}<br>
      <span style="color:#8b93a3">may deploy:</span> ${esc(targetText(r))}${r.primary ? ` <span style="color:#8b93a3">· prefers ${esc(R.host(r.primary))}</span>` : ''}<br>
      <span style="color:#8b93a3">deploying now:</span> <span style="color:${TONE[r.holder.tone]}">${esc(r.holder.host ? r.holder.text.replace(r.holder.host, R.host(r.holder.host)) : r.holder.text)}</span>${r.here ? `<br><span style="color:#8b93a3">here: ${r.here.ok ? 'may deploy' : 'may not deploy'}</span>` : ''}${r.updatedBy ? `<br><span style="color:#8b93a3">set by ${esc(R.host(r.updatedBy))}${r.reason && !R.on ? `: ${esc(r.reason)}` : ''}</span>` : ''}
      ${(() => { const pt = policyText(dt, r.project); return pt && r.project !== '*' ? `<br><span style="color:#8b93a3">policy:</span> <span style="color:${TONE[pt.tone]}">${esc(pt.text)}</span>` : ''; })()}${liveApprovals(dt, r.project).map((a) => `<br><span style="color:#8b93a3">approved:</span> <code>${esc(a.sha.slice(0, 12))}</code>${a.by ? ` by ${esc(a.by)}` : ''}`).join('')}
      ${edit.enabled ? `<br><button class="chip act" data-dt-edit="${esc(r.project)}">Change…</button>` : ''}${actionsHtml(dt, r.project, { R, edit, sign, act })}</span></div>${open?.project === r.project ? editorHtml(open, { R }) : ''}`).join('') || '<div style="color:#8b93a3">No project has a deploy target yet.</div>'}</div>`);
  if (!edit.enabled && edit.reason) out.push(`<div style="color:#8b93a3">To change one here: ${esc(edit.reason)}</div>`);
  if (dt.policyReason) out.push(`<div style="color:#8b93a3">Deploy policies: ${esc(dt.policyReason)}</div>`);
  else if (dt.policy && !sign.enabled && sign.reason) out.push(`<div style="color:#8b93a3">To approve or set a policy here: ${esc(sign.reason)}</div>`);
  return out.join('');
}

/** The dashboard's compact rows (inside the Release queue card). */
export function deployTargetsRows(dt, { R = plain, row, dot } = {}) {
  return projectRows(dt).map((r) => row({ type: 'bus', id: 'hub' }, `${dot(TONE[r.holder.tone])}<b>${esc(R.repo(r.label))}</b><span class="db-muted">${esc(r.rule === 'unrestricted' ? 'any device' : `${r.rule === 'any' ? 'any: ' : ''}${r.devices.map((d) => R.host(d)).join(' → ')}`)}</span><span class="db-grow">${esc(r.holder.host ? R.host(r.holder.host) : '—')}</span>`)).join('');
}
