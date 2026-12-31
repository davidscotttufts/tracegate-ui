// Synthetic factory for demos and recordings: same snapshot shape as the server's, with a pulse of
// fake activity every couple of seconds. Nothing here is real.
const REPOS = ['atlas-api', 'orbit-web', 'nebula-docs', 'quarry-ml', 'harbor-infra', 'lumen-mobile'];
const TOOLS = [
  ['Bash', 'operate', ['Run the unit tests', 'npm run typecheck', 'git rebase origin/main', 'Start the dev server', 'Run e2e smoke']],
  ['Edit', 'build', ['router.ts', 'schema.sql', 'Button.tsx', 'deploy.yml', 'README.md', 'billing.go']],
  ['Read', 'inspect', ['package.json', 'ADR-0142.md', 'auth.ts', 'CHANGELOG.md']],
  ['Grep', 'inspect', ['/TODO/', '/retryPolicy/', '/featureFlag/']],
  ['Agent', 'delegate', ['Review the migration', 'Fix the flaky test', 'Port the theme tokens']],
  ['WebSearch', 'research', ['three.js instanced shadows', 'RFC 9110 caching']],
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rid = () => Math.random().toString(36).slice(2, 8);

export function createDemo() {
  const now = Date.now();
  const host = 'Studio-Mac';
  const machines = [
    { id: host, name: 'Studio Mac', local: true, online: true, lastSeen: now, agents: [] },
    { id: 'Render-Box', name: 'Render Box', local: false, online: true, lastSeen: now, agents: [] },
    { id: 'cloud', name: 'Cloud', local: false, online: true, lastSeen: now, agents: [] },
  ];
  const repos = REPOS.map((name, i) => ({
    id: `acme/${name}`, name, slug: `acme/${name}`, path: `/dev/${name}`, defaultBranch: 'main',
    branchCount: 6 + i * 3, staleBranches: i, worktreeCount: 3 + (i % 4) * 2, commits24h: 4 + i * 3, lastCommitAt: now - i * 600e3,
    worktrees: Array.from({ length: 3 + (i % 4) * 2 }, (_, k) => ({
      path: `/dev/${name}${k ? `/.claude/worktrees/agent-${k}` : ''}`, name: k ? `agent-${k}` : `${name} (main)`, branch: k ? `feat/${name}-${k}` : 'main',
      head: rid(), main: !k, agent: !!k, touchedAt: now - k * 1800e3 * (i + 1), dirty: k % 3 === 1 ? k + 2 : 0, ahead: k, behind: 0,
    })),
    machine: host,
  }));
  const agents = [];
  const states = ['working', 'working', 'thinking', 'idle', 'working', 'idle', 'stalled'];
  REPOS.forEach((name, i) => {
    const n = 1 + (i % 3);
    for (let k = 0; k < n; k++) {
      const id = `s:${name}-${k}`;
      const [tn, verb, sums] = pick(TOOLS);
      agents.push({
        id, name: `${name.split('-')[0]}-${rid().slice(0, 2)}`, machine: host, repo: `acme/${name}`, remote: false, vendor: 'claude', kind: 'interactive',
        state: states[(i * 2 + k) % states.length], lastActivity: now - k * 60e3, startedAt: now - 86400e3 * (3 + i), title: `Working on ${name}`,
        lastTool: { at: now - 20e3, name: tn, verb, summary: pick(sums) }, recentTools: [], toolMix: { build: 4, operate: 6, inspect: 9 },
        subagents: k === 0 && i % 2 === 0 ? Array.from({ length: 2 + i }, (_, s) => ({ id: rid(), type: 'general-purpose', description: pick(TOOLS[4][2]), worktreePath: `/dev/${name}/.claude/worktrees/agent-${(s % 3) + 1}`, branch: `feat/${name}-${s}`, finished: false, lastAt: now, toolCount: 12, recentTools: [] })) : [],
        prLinks: [], cwd: `/dev/${name}`,
      });
    }
  });
  agents.push({ id: 'r:devin@Render-Box', name: 'devin', machine: 'Render-Box', vendor: 'devin', remote: true, state: 'working', lastActivity: now, seenVia: ['bus'], subagents: [], recentTools: [] });
  agents.push({ id: 'r:codex@Render-Box', name: 'codex', machine: 'Render-Box', vendor: 'codex', remote: true, state: 'idle', lastActivity: now - 900e3, seenVia: ['queue'], subagents: [], recentTools: [] });
  agents.push({ id: 'r:atlas-cloud@cloud', name: 'atlas-cloud', machine: 'cloud', vendor: 'claude', remote: true, state: 'working', lastActivity: now, seenVia: ['bus'], subagents: [], recentTools: [] });
  for (const a of agents) machines.find((m) => m.id === a.machine).agents.push(a.id);

  const prs = [];
  repos.forEach((r, i) => {
    for (let k = 0; k < 6 + i * 3; k++) {
      const n = 100 + i * 50 + k;
      const health = k % 11 === 3 ? 'lost' : k % 7 === 2 ? 'conflict' : k % 9 === 4 ? 'red' : 'ok';
      prs.push({ id: `${r.slug}#${n}`, repo: r.slug, number: n, title: `${pick(['feat', 'fix', 'chore', 'docs'])}: ${pick(['retry policy', 'dark mode', 'billing export', 'cache headers', 'onboarding copy', 'flaky e2e'])}`, branch: `feat/${r.name}-${k}`, author: 'acme-bot', createdAt: now - k * 86400e3, updatedAt: now - (health === 'lost' ? 6 : k * 0.2) * 86400e3, draft: k % 8 === 5, mergeable: health === 'conflict' ? 'CONFLICTING' : 'MERGEABLE', ci: health === 'red' ? 'fail' : k % 5 === 1 ? 'pending' : 'pass', checks: {}, health, idleH: health === 'lost' ? 144 : 2, owner: null, url: null });
    }
  });
  for (const p of prs) p.ready = p.health === 'ok' && !p.draft && p.ci === 'pass';
  // One repo has stopped shipping, so the demo shows what that looks like.
  const delivery = repos.map((r, i) => {
    const mine = prs.filter((p) => p.repo === r.slug), ready = mine.filter((p) => p.ready), drafts = mine.filter((p) => p.draft).length;
    return { slug: r.slug, state: !ready.length ? 'clear' : i === 1 ? 'stalled' : 'moving', ready: ready.length, drafts, blocked: mine.length - ready.length - drafts, open: mine.length, merged24h: i === 1 ? 0 : 3 + i,
      lastMergeAt: now - (i === 1 ? 9 * 3600e3 : 1200e3 * (i + 1)), oldestReadyAt: ready.length ? now - (i === 1 ? 11 : 1 + i / 2) * 3600e3 : null, stalledMs: 0, next: [],
      why: i === 1 ? 'No gate is running. The last one (#150 #151 on Render Box) went red on #150 9 h ago, after the shared gate machine turned it away: busy.' : null };
  }).sort((a, b) => (b.state === 'stalled') - (a.state === 'stalled') || b.ready - a.ready);
  const docs = [];
  const statuses = ['proposed', 'proposed', 'draft', 'active', 'blocked', 'accepted', 'implemented'];
  for (let k = 0; k < 34; k++) {
    const st = statuses[k % statuses.length];
    docs.push({ id: `${k % 4 ? 'adr' : 'rfc'}:${String(140 + k).padStart(4, '0')}`, kind: k % 4 ? 'adr' : 'rfc', number: String(140 + k).padStart(4, '0'), title: pick(['Event schema registry', 'Typed tables', 'Edge caching', 'Agent identity', 'Billing ledger', 'Release bus v2']), status: st, statusLine: st, lastTouched: now - (k % 5) * 9 * 86400e3, idleDays: (k % 5) * 9, open: true, stuck: st === 'blocked' || (k % 5) * 9 > 21, repos: [pick(repos).id] });
  }
  const slots = Array.from({ length: 12 }, (_, i) => ({ id: `q:${300 + i}`, num: String(300 + i), kind: pick(['train', 'deploy', 'certify']), owner: pick(agents).name, prs: `#${200 + i}`, status: i === 11 ? 'RUNNING full gate' : i === 7 ? 'RED: e2e checkout flaky' : 'DONE verified', state: i === 11 ? 'running' : i === 7 ? 'red' : 'done' }));
  const snap = {
    demo: true, generatedAt: now, host, machines, agents, repos, prs, docs, delivery,
    merged: Array.from({ length: 9 }, (_, i) => ({ id: `${repos[i % 6].slug}#${90 + i}`, repo: repos[i % 6].slug, number: 90 + i, title: 'chore: tidy', mergedAt: now - i * 1800e3 })),
    queue: { slots, active: [{ host: 'Render-Box', kind: 'gate', prs: ['#311'], startedAt: now - 600e3, stale: false }], production: { commit: 'a1b2c3d4e' }, coordinator: agents[0].name },
    events: [],
    feeds: { sessions: { ok: true, label: 'Claude sessions', at: now }, git: { ok: true, label: 'Git worktrees', at: now }, github: { ok: true, label: 'GitHub PRs', at: now }, bus: { ok: true, label: 'Release bus', at: now }, queue: { ok: true, label: 'Release queue', at: now }, docs: { ok: true, label: 'ADRs & RFCs', at: now } },
    alarms: [],
  };
  // A PR that went red in two gates: one "Clear red gate" card, its fix addressed to its owner.
  const redPr = prs.find((p) => p.health !== 'lost' && !p.draft) || prs[0];
  redPr.owner = agents.find((a) => !a.remote)?.id || null;
  const gateRun = (k, at) => ({ id: `run:demo-${k}`, kind: 'gate', host: 'Render-Box', startedAt: at, endedAt: at + 900e3, state: 'red', prs: [redPr.number], refs: [redPr.id], red: [redPr.number], redRefs: [redPr.id], merged: [], result: `RED #${redPr.number}: checkout.spec.ts timed out` });
  snap.queue.runs = [gateRun(1, now - 5 * 3600e3), gateRun(2, now - 1.5 * 3600e3)];
  const lost = prs.filter((p) => p.health === 'lost');
  snap.alarms = [
    { id: `red-gate:${redPr.id}`, severity: 'critical', kind: 'red-gate', title: `Gate RED for ${redPr.repo.split('/')[1]}#${redPr.number} on Render-Box · 2×`, detail: `RED #${redPr.number}: checkout.spec.ts timed out`, target: { type: 'red', id: redPr.id } },
    { id: 'demo-lost', severity: 'critical', kind: 'lost-pr', title: `${lost.length} lost PRs`, detail: 'No owner, no worktree, no mention for days', count: lost.length, target: { type: 'lost', id: '*' }, items: lost.map((p) => ({ title: `${p.repo.split('/')[1]}#${p.number}`, target: { type: 'pr', id: p.id } })) },
    ...docs.filter((d) => d.status === 'blocked').map((d) => ({ id: `demo-${d.id}`, severity: 'critical', kind: 'blocked-doc', title: `${d.kind.toUpperCase()} ${d.number} blocked`, detail: d.title, target: { type: 'doc', id: d.id } })),
    { id: 'demo-red', severity: 'critical', kind: 'red-slot', title: 'Release slot 307 RED', detail: 'e2e checkout flaky', target: { type: 'queue', id: 'q:307' } },
    { id: 'demo-stalled', severity: 'warn', kind: 'stalled', title: `${agents.find((a) => a.state === 'stalled').name} looks stuck`, detail: 'Busy, no transcript activity for 31 min', target: { type: 'agent', id: agents.find((a) => a.state === 'stalled').id } },
  ];

  function pulse() {
    const t = Date.now();
    snap.generatedAt = t;
    const local = agents.filter((a) => !a.remote);
    const a = pick(local);
    const [tn, verb, sums] = pick(TOOLS);
    a.lastTool = { at: t, name: tn, verb, summary: pick(sums) };
    a.recentTools = [...(a.recentTools || []), a.lastTool].slice(-12);
    if (a.state !== 'stalled' && Math.random() < 0.3) a.state = pick(['working', 'working', 'thinking', 'idle']);
    a.lastActivity = t;
    const r = Math.random();
    let e;
    if (r < 0.35) { const b = pick(local.filter((x) => x !== a)); e = { id: `d:${rid()}`, at: t, channel: 'peer', from: a.name, to: b.name, text: pick(['GO: your slot is free', 'READY: batch is green', 'Can you rebase on main?', 'Done, standing by', 'Review passed on the new head']) }; }
    else if (r < 0.55) { const rem = pick(agents.filter((x) => x.remote)); e = { id: `d:${rid()}`, at: t, channel: 'bus', from: rem.name, fromHost: rem.machine, to: a.name, toHost: host, text: pick(['gate GREEN on #311', 'taking the next train', 'lease renewed', 'deploy verified']) }; }
    else if (r < 0.8) { e = { id: `d:${rid()}`, at: t, channel: 'commit', repo: a.repo, text: pick(['fix: retry on 429', 'feat: export CSV', 'test: cover the edge case', 'refactor: split the router']) }; }
    else if (r < 0.9) { const p = pick(prs.filter((x) => x.health === 'ok' && x.repo === a.repo)) || pick(prs); e = { id: `d:${rid()}`, at: t, channel: 'merge', repo: p.repo, text: `#${p.number} ${p.title}`, pr: p.id }; prs.splice(prs.indexOf(p), 1); snap.merged.unshift({ ...p, mergedAt: t }); }
    else { e = { id: `d:${rid()}`, at: t, channel: 'queue', tone: pick(['good', 'good', 'bad', 'info']), text: pick(['Train 312 GREEN, merging 4 PRs', 'Slot 313 RED: e2e timeout on checkout', 'Deploy VERIFIED on prod', 'Queued #320 behind 312']), hosts: [pick(['Render-Box', host])] }; }
    snap.events = [...snap.events, e].slice(-300);
    snap.hash = rid();
    return snap;
  }
  // A synthetic day for replay: busy mornings and afternoons, a quiet night, a burst before a release.
  function history() {
    const until = Date.now(), since = until - 24 * 3600e3;
    const evs = [];
    const frames = [];
    const local = agents.filter((a) => !a.remote);
    for (let t = since; t < until; t += 60e3) {
      const hr = new Date(t).getHours();
      const rate = (hr >= 9 && hr <= 12) || (hr >= 14 && hr <= 18) ? 0.9 : hr >= 22 || hr <= 6 ? 0.12 : 0.45;
      const n = Math.floor(rate * 2 + Math.random() * rate * 2);
      for (let k = 0; k < n; k++) {
        const at = t + Math.random() * 60e3;
        const a = pick(local);
        const r = Math.random();
        if (r < 0.35) evs.push({ id: `h:${rid()}`, at, channel: 'commit', repo: a.repo, text: pick(['fix: retry on 429', 'feat: export CSV', 'test: cover the edge case']) });
        else if (r < 0.6) evs.push({ id: `h:${rid()}`, at, channel: 'peer', from: a.name, to: pick(local.filter((x) => x !== a)).name, text: pick(['GO: slot free', 'READY: green', 'rebase please']) });
        else if (r < 0.75) { const rem = pick(agents.filter((x) => x.remote)); evs.push({ id: `h:${rid()}`, at, channel: 'bus', from: rem.name, fromHost: rem.machine, to: a.name, toHost: host, text: pick(['gate GREEN', 'lease renewed', 'deploy verified']) }); }
        else if (r < 0.85) evs.push({ id: `h:${rid()}`, at, channel: 'merge', repo: a.repo, text: '#1 chore: tidy' });
        else evs.push({ id: `h:${rid()}`, at, channel: 'queue', tone: pick(['good', 'bad', 'info']), text: pick(['Train GREEN', 'Slot RED: e2e timeout', 'Deploy VERIFIED']), hosts: [host] });
      }
      if (t % (15 * 60e3) < 60e3) frames.push({ t, a: agents.map((x) => [x.id, x.name, Math.random() < rate ? pick(['working', 'working', 'thinking']) : 'idle', x.machine, x.repo || null]) });
    }
    return { since, until, events: evs.sort((a, b) => a.at - b.at), frames };
  }

  for (let i = 0; i < 25; i++) pulse();
  for (const e of snap.events) e.at -= 90e3; // history is already "old" so it doesn't replay all at once
  return { snapshot: snap, pulse, history };
}
