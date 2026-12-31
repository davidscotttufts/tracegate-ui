// "Fix it": for anything on the floor that needs a human, a task written the way you would brief a
// Claude Code session. The same text is copied for pasting, or sent as a bus note to a chosen agent.
// Notes ask; they never approve. Every prompt ends by asking the agent to say what it will do first.

import { groupReds, redBriefs, firstMove } from './reds.js';

const MAX_BUS = 1900;
// Room kept for the relay request a release manager gets on top of the brief (see relay-text.js).
const RELAY_ROOM = 440; // the header with long names (60-char agent, 40-char machine) is 431
const BRIEF_MAX = MAX_BUS - RELAY_ROOM;
const days = (h) => Math.max(1, Math.round(h / 24));
const prRef = (p) => `${p.repo}#${p.number}`;
const ASK = 'Tell me your plan before you merge, close, release or delete anything.';

function prLine(p) {
  const bits = [p.branch && `branch ${p.branch}`, `idle ${days(p.idleH)} d`, p.mergeable === 'CONFLICTING' && 'conflicts', p.ci === 'fail' && 'CI red'].filter(Boolean);
  return `- ${prRef(p)} ${p.title} (${bits.join(', ')})`;
}

function prTask(p) {
  const kind = p.readyWaiting ? 'ready' : p.health;
  const verb = { unattended: 'Review this dependency bump:', conflict: 'Resolve the merge conflicts on', red: 'Get CI green on', lost: 'Adopt this PR nobody owns:', ready: 'Merge this green PR, or say why not:' }[kind] || 'Take a look at';
  const how = {
    unattended: 'Read the changelog for breaking changes, run the tests against it, then put it through the normal release queue or close it with a one-line reason.',
    conflict: 'Check it out in a fresh worktree, rebase on the default branch, resolve the conflicts, run the gate, and post READY on the bus.',
    red: 'Find the first real failure in the checks (not the summary line), fix it on the branch, and re-run.',
    lost: 'Check it out in a fresh worktree, rebase on the default branch, and decide: finish it and queue it, or recommend closing it with a reason.',
    ready: `Its checks pass, it has no conflicts, and it has waited ${Math.round(p.idleH)} h. If it is yours to merge, take it through the normal merge path now (at its tested head); if not, tell whoever merges, or say what is holding it.`,
  }[kind] || 'Tell me what state it is in and what it needs.';
  return {
    re: prRef(p),
    title: `${verb} ${prRef(p)}`,
    text: [`${verb} ${prRef(p)} "${p.title}".`, prLine(p).slice(2) + (p.url ? ` ${p.url}` : ''), how, ASK].join('\n'),
    close: p.health === 'lost' || p.health === 'unattended' ? `gh pr close ${p.number} -R ${p.repo} --comment "Closing: no owner and idle ${days(p.idleH)} days. Reopen if still needed."` : null,
    repo: p.repo,
  };
}

function listTask({ re, head, items, line, tail, repo }) {
  const lines = items.map(line);
  let text = [head, ...lines, tail, ASK].join('\n');
  // The bus caps notes: keep the brief, cut the list, say how many were cut.
  let keep = lines.length;
  while (text.length > BRIEF_MAX && keep > 1) {
    keep--;
    text = [head, ...lines.slice(0, keep), `- …and ${lines.length - keep} more (Tracegate shows them all)`, tail, ASK].join('\n');
  }
  return { re, title: head, text, full: [head, ...lines, tail, ASK].join('\n'), repo };
}

/**
 * The ways to clear one red PR: its briefs, the first one picked on the evidence, a fix addressed to
 * the PR's own agent (the one whose worktree or branch it is), never the bus coordinator.
 */
export function redTask(ref, snap) {
  const g = groupReds(snap.queue?.runs || []).find((x) => x.ref === ref);
  if (!g) return null;
  const p = (snap.prs || []).find((x) => x.id === g.ref || (!g.repo && g.number != null && +x.number === +g.number));
  const ownerA = p?.owner && (snap.agents || []).find((a) => a.id === p.owner);
  const owner = ownerA?.name || null;
  const rmRec = (snap.releaseManagers || []).find((x) => x.machine === g.hosts[0]);
  const rm = rmRec ? (rmRec.session || rmRec.name) : null;
  const b = redBriefs(p && !g.repo ? { ...g, repo: p.repo, number: p.number } : g, { owner, rm, where: g.hosts.join(' and ') });
  if (!owner) b.fix.suggest = undefined; // no owner seen: the picker ranks same-repo sessions first
  const first = firstMove(g);
  const options = [
    { key: 'regate', label: 'Re-gate it alone', task: b.regate },
    { key: 'flake', label: 'Is it flaky? (failing files at head and base)', task: b.flake },
    { key: 'fix', label: owner ? `Send fix to ${owner} (its owner)` : 'Send fix to the PR\'s owner', task: b.fix },
    { key: 'pull', label: 'Hold it out of the trains', task: b.pull },
  ].sort((a, c) => (a.key === first ? -1 : c.key === first ? 1 : 0));
  return { ...options[0].task, options, red: g, owner };
}

export function taskFor(t, snap, alarm) {
  if (t?.type === 'red') return redTask(t.id, snap);
  if (!t || !snap) return null;
  const prs = snap.prs || [];
  if (t.type === 'pr') { const p = prs.find((x) => x.id === t.id); return p && prTask(p); }
  if (t.type === 'lost') {
    const lost = prs.filter((p) => p.health === 'lost' && (t.id === '*' || p.repo === t.id)).sort((a, b) => b.idleH - a.idleH);
    if (!lost.length) return null;
    return listTask({ re: `lost:${t.id === '*' ? 'all' : t.id}`, repo: t.id === '*' ? null : t.id, head: `Triage these ${lost.length} open PRs nobody owns (no session, no worktree, no bus or queue mention). For each: adopt it, close it with a one-line reason, or name who should take it.`, items: lost, line: prLine, tail: 'Propose the whole list first; then act on what I approve.' });
  }
  if (t.type === 'repo-prs' || t.type === 'repo') {
    const r = snap.repos.find((x) => x.id === t.id || x.slug === t.id);
    const slug = r?.slug || t.id;
    const kind = alarm?.kind;
    if (kind === 'delivery-stalled') {
      const d = (snap.delivery || []).find((x) => x.slug === slug);
      const waiting = prs.filter((p) => p.repo === slug && p.ready).sort((a, b) => a.updatedAt - b.updatedAt);
      if (!waiting.length) return null;
      return listTask({ re: `stalled:${slug}`, repo: slug, head: `Nothing has merged in ${slug} while ${waiting.length} finished PRs wait. ${d?.why || ''} Find what is holding the merge queue, clear it, and get these through one gate, longest wait first.`, items: waiting, line: prLine, tail: '' });
    }
    const pick = prs.filter((p) => p.repo === slug && (kind === 'bot-pr' ? p.health === 'unattended' : kind === 'conflict' ? p.health === 'conflict' : p.health !== 'ok'));
    const f = r?.fleet;
    if (kind === 'deploy-gh' && f) {
      const d = (f.deploys || []).find((x) => /FAIL|ERROR/.test(x.state));
      return { re: `deploy:${slug}`, repo: slug, title: `${r.name}: ${d?.env || ''} deploy failed`, text: `The latest ${d?.env || ''} deployment of ${slug} ended ${d?.state || 'FAILURE'} (${d ? new Date(d.at).toISOString().slice(0, 10) : '?'}). Find the deploy workflow run and its first real error, check what ${d?.env || 'production'} is serving now, and say whether to fix forward, roll back, or retire that environment.\n${ASK}` };
    }
    if ((kind === 'workflow-red' || kind === 'workflow-stuck') && f) {
      const bad = (f.actions || []).filter((w) => w.failStreak >= 3 || (w.queuedSince && Date.now() - w.queuedSince > 3600e3));
      return { re: `actions:${slug}`, repo: slug, title: `${r.name}: GitHub Actions`, text: [`GitHub Actions in ${slug} need attention:`, ...bad.map((w) => `- ${w.name}: ${w.failStreak >= 3 ? `failed ${w.failStreak} runs in a row` : ''}${w.queuedSince ? ` queued since ${new Date(w.queuedSince).toISOString().slice(0, 16)}Z (no runner picking it up)` : ''}${w.last?.url ? ` ${w.last.url}` : ''}`), 'For a failing workflow: read the first failing step of the latest run, say whether it is the code, the workflow or the environment, and fix it. For a stuck run: check runner labels and whether the workflow is still wanted; cancel it if not.', ASK].join('\n') };
    }
    if (kind === 'security' && f) return { re: `security:${slug}`, repo: slug, title: `${r.name}: security alerts`, text: `${slug} has ${f.alerts.total} open Dependabot security alerts (${f.alerts.CRITICAL} critical, ${f.alerts.HIGH} high, ${f.alerts.MODERATE} moderate, ${f.alerts.LOW} low). List them with \`gh api repos/${slug}/dependabot/alerts?state=open\`, group them by package, and propose the smallest set of upgrades that closes the high and critical ones; run the gate on them as one train.\n${ASK}` };
    if (kind === 'version-drift' && snap.family) {
      const behind = snap.family.members.filter((m) => m.behind);
      return { re: `drift:${snap.family.version}`, title: `Bring products to ${snap.family.version}`, text: [`${snap.family.upstream} is on ${snap.family.version}. These products are behind:`, ...behind.map((m) => `- ${m.slug} on ${m.version}`), 'For each, run the platform sync the way the last release did (check its RELEASING or sync docs), one product at a time, and open a PR per product. Stop at the first conflict you cannot resolve mechanically and tell me.', ASK].join('\n') };
    }
    if (kind === 'prunable' && r) return { re: `worktrees:${r.name}`, title: `Prune dead worktrees in ${r.name}`, text: `In ${r.path || r.name}, git lists worktrees whose folders are gone. Run \`git worktree prune -n\` to preview, then \`git worktree prune\`. Leave any worktree a live session is using.\n${ASK}`, repo: slug };
    if (!pick.length) return null;
    const head = kind === 'bot-pr' ? `Work through ${pick.length} unattended dependency bumps in ${slug}. Group the safe ones (patch/minor, tests green) into one train; flag majors with their breaking changes.`
      : kind === 'conflict' ? `${pick.length} PRs in ${slug} have merge conflicts. Rebase each on the default branch in its own worktree, oldest first, and post READY on the bus as each goes green.`
        : `These ${pick.length} PRs in ${slug} need attention.`;
    return listTask({ re: `${kind || 'prs'}:${slug}`, repo: slug, head, items: pick.sort((a, b) => b.idleH - a.idleH), line: prLine, tail: '' });
  }
  if (t.type === 'doc') {
    const d = snap.docs.find((x) => x.id === t.id);
    if (!d) return null;
    const label = `${d.kind === 'rfc' ? 'RFC' : 'ADR'} ${d.number}`;
    return {
      re: `${d.kind}-${d.number}`, title: `Unstick ${label}`, repo: d.repos?.[0],
      text: [`${label} "${d.title}" is ${d.status}${d.idleDays != null ? `, untouched for ${d.idleDays} days` : ''}. Status line: "${d.statusLine}". File: ${d.file}${d.repos?.length ? ` (in ${d.repos.join(', ')})` : ''}.`,
        d.status === 'blocked' ? 'Find exactly what it is blocked on, and whether that is now resolved. If it is, propose the status change; if not, tell me the one decision or action that would unblock it.'
          : 'Read it and the code it governs. Is it still the plan? Propose one of: accept it as written, revise it (say what), supersede it (by what), or withdraw it.',
        ASK].join('\n'),
    };
  }
  if (t.type === 'docs') {
    const stuck = snap.docs.filter((d) => d.stuck && (!t.id || t.id === '*' || d.kind === t.id)).sort((a, b) => (b.idleDays || 0) - (a.idleDays || 0));
    if (!stuck.length) return null;
    return listTask({ re: `stuck-${t.id || 'docs'}`, head: `${stuck.length} design records are stuck. For each, say in one line whether to accept, revise, supersede or withdraw it, and why.`, items: stuck, line: (d) => `- ${d.kind.toUpperCase()} ${d.number} ${d.title} (${d.status}, ${d.idleDays} d, ${d.file})`, tail: 'Start with the oldest. Propose before you change any status.' });
  }
  if (t.type === 'agent') {
    const a = snap.agents.find((x) => x.id === t.id);
    if (!a) return null;
    const quiet = Math.round((Date.now() - a.lastActivity) / 60e3);
    return { re: `status:${a.name}`, title: `Check on ${a.name}`, suggest: a.name,
      text: `Status check: you have been busy with no activity for ${quiet} min${a.title ? ` on "${a.title}"` : ''}. Are you waiting on something (a prompt, a gate, a lock, a reviewer)? Say what, and what would unblock you. If you are stuck in a loop, stop and summarise where you are.` };
  }
  if (t.type === 'queue' || t.type === 'slot' || t.type === 'lease' || t.type === 'machine') {
    const q = snap.queue || {};
    if (['red-slot', 'red-gate', 'deploy-failed', 'certify-failed', 'run-lost'].includes(alarm?.kind) || t.type === 'slot') {
      const s = (q.slots || []).find((x) => x.id === t.id) || (q.slots || []).filter((x) => x.state === 'red').pop();
      if (!s) return null;
      if (s.source === 'bus') {
        const coord = q.coordinator?.split('@')[0];
        const brief = {
          gate: `The ${s.kind} on ${s.owner} at ${s.num}Z went RED${s.red?.length ? ` for ${s.red.map((n) => `#${n}`).join(' ')}` : ''}${s.merged?.length ? ` (${s.merged.length} other PRs merged)` : ''}: ${s.status}.\nFor each red PR: find the first real failing step in the gate log on ${s.owner} (not the summary line), say whether it is the PR, a flake or the environment, fix it on the branch, and post READY on the bus for the next train.`,
          deploy: `The deploy on ${s.owner} at ${s.num}Z failed${s.commit ? ` (commit ${s.commit})` : ''}: ${s.status}.\nCheck what production is serving now, read the deploy log on ${s.owner}, and say whether to roll forward or back.`,
          certify: `Certify on ${s.owner} at ${s.num}Z FAILED${s.commit ? ` for commit ${s.commit}` : ''}: ${s.status}.\nFind which check failed and whether production is affected.`,
        }[s.kind] || `${s.kind} on ${s.owner}: ${s.status}`;
        return { re: `${s.kind}-${s.num}-${s.owner}`.replace(/\s+/g, '-'), title: `${s.kind} ${s.state === 'red' ? 'RED' : s.state} on ${s.owner}`, suggest: coord, text: `${brief}\n${ASK}` };
      }
      return { re: `slot-${s.num}`, title: `Slot ${s.num} went red`, suggest: s.owner?.trim().split(/[\s(]/)[0],
        text: `Release slot ${s.num} (${s.kind}, PRs ${s.prs}) went RED: ${s.status}.\nFind the first real failing step in the gate log, say whether it is the PR or the environment, fix it, and re-queue through the release manager.\n${ASK}` };
    }
    const host = t.type === 'machine' ? t.id : null;
    const stale = (q.active || []).filter((a) => a.stale && (!host || a.host === host));
    if (!stale.length) return null;
    return listTask({ re: `stale-leases${host ? `:${host}` : ''}`, suggest: q.coordinator,
      head: `${stale.length} release-bus leases are past their leaseUntil${host ? ` on ${host}` : ''}. A stale lease never blocks, but it hides what is really running.`,
      items: stale, line: (a) => `- ${a.kind}${a.id ? ` id ${a.id}` : ''} on ${a.host} for PRs ${a.prs.join(' ') || '-'}, lease ended ${Math.round((Date.now() - a.leaseUntil) / 60e3)} min ago`,
      tail: 'On the machine that owns them, check nothing is still running, then clear each with `node scripts/lib/release-bus.mjs release --id <id>`.' });
  }
  if (t.type === 'heavy') {
    const hv = snap.heavy || {};
    const s = hv.slot;
    const dead = s?.alive === false;
    const starving = (hv.waiting || []).filter((w) => Date.now() - w.since > 3600e3);
    const stale = (hv.trainLocks || []).filter((l) => l.alive === false);
    if (!dead && !starving.length && !stale.length) return null;
    return { re: 'heavy-slot', title: dead ? 'Heavy slot held by a dead process' : starving.length ? `${starving.length} jobs starving for the heavy slot` : 'Stale merge-train lock', local: false,
      text: [
        dead ? `The machine-wide heavy slot is held by ${s.owner}, pid ${s.pid}, which is no longer running.` : s ? `The heavy slot is held by ${s.owner} (pid ${s.pid}) for ${Math.round((Date.now() - s.startedAt) / 60e3)} min.` : '',
        starving.length ? `Waiting over an hour: ${starving.map((w) => `${w.label} (${Math.round((Date.now() - w.since) / 60e3)} min)`).join(', ')}.` : '',
        stale.length ? `Stale merge-train locks (owner pid gone): ${stale.map((l) => `${l.repo} #${l.prs} pid ${l.pid}`).join(', ')}.` : '',
        'Check the slot\'s status and ask whoever runs this machine\'s release queue. Never kill the holder by hand; if it is alive but stuck, say what it is doing.',
        ASK,
      ].filter(Boolean).join('\n') };
  }
  if (t.type === 'feed') {
    const f = snap.feeds?.[t.id] || {};
    return { re: `feed:${t.id}`, title: `${f.label || t.id} feed offline`, local: true, text: `Tracegate's ${f.label || t.id} feed is offline: ${f.reason || 'unavailable'}.${t.id === 'bus' ? ' Run `gcloud auth login` in a terminal.' : t.id === 'github' ? ' Run `gh auth status` and `gh auth login` if needed.' : ''}` };
  }
  if (alarm) return { re: alarm.kind, title: alarm.title, text: `${alarm.title}\n${alarm.detail || ''}\n${ASK}` };
  return null;
}

/** Who should get it: sessions on the same repo first, idle before busy, then everyone else. */
export function recipients(snap, task) {
  const repoId = task?.repo ? (snap.repos.find((r) => r.slug === task.repo || r.id === task.repo)?.id || task.repo) : null;
  const rank = (a) => (a.name === task?.suggest ? -10 : 0) + (repoId && a.repo === repoId ? -4 : 0) + ({ idle: -2, thinking: 0, working: 1, stalled: 3, offline: 5 }[a.state] ?? 0) + (a.remote ? 1 : 0);
  const host = (a) => (snap.machines || []).find((m) => m.id === a.machine) || { id: a.machine, name: a.machine };
  return [...snap.agents].sort((a, b) => rank(a) - rank(b)).map((a) => {
    const m = host(a);
    // Sessions don't read the bus: the note goes to the release manager on the agent's machine,
    // who relays it. An agent that is itself the release manager gets it straight.
    const rm = (snap.releaseManagers || []).find((x) => x.machine === a.machine) || null;
    // A listening release manager is addressed by role (release-manager@host); `session` names it.
    const isRM = !!rm && (rm.name === a.name || rm.session === a.name);
    const via = rm && !isRM ? rm : null;
    const ear = a.listening ? ' · listening' : '';
    return { name: a.name, machine: m.name || a.machine, machineId: a.machine, local: !!m.local || !a.remote, via, isRM, rmAddress: isRM ? rm.name : null, listening: !!a.listening, label: `${a.name}${repoId && a.repo === repoId ? ' · same repo' : ''}${isRM ? ' · release manager' : ''}${ear} · ${a.state}` };
  });
}

/**
 * <option>s for a recipient picker, grouped by the machine each agent runs on, best match first.
 * `host` and `agent` map real names for privacy mode; `esc` escapes HTML.
 */
export function recipientOptions(list, { esc, host, agent }) {
  const groups = new Map();
  for (const a of list) {
    const key = a.machine || '?';
    if (!groups.has(key)) groups.set(key, { local: a.local, items: [] });
    groups.get(key).items.push(a);
  }
  let html = '';
  for (const [m, g] of groups) {
    const where = `${host(m)}${g.local ? ' · this machine' : ''}`;
    html += `<optgroup label="${esc(where)}">${g.items.map((a) => `<option value="${esc(a.name)}">${esc(agent(a.name))}${esc(a.label.slice(a.name.length))} · on ${esc(host(m))}</option>`).join('')}</optgroup>`;
  }
  return html;
}

export { MAX_BUS, BRIEF_MAX };
export { relayHeader } from './relay-text.js';
