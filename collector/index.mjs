// Assembles every source into one snapshot of the factory, each on its own cadence, each failing
// on its own. The snapshot is what the 3D floor draws; alarms are derived here so the rules are
// testable without a GPU.
import { groupReds, stillRed } from '../public/js/reds.js';
import path from 'node:path';
import os from 'node:os';
import { hashId, HOUR, MIN, clip } from './util.mjs';
const DAY = 24 * HOUR;
import { collectSessions } from './sessions.mjs';
import { discoverRepos, collectRepo, repoRootOf } from './git.mjs';
import { collectDocs } from './docs.mjs';
import { collectGithub } from './github.mjs';
import { collectFleet } from './fleet.mjs';
import { collectTracegate, heavyFromBroker, slotsFromTrains } from './tracegate.mjs';
import { collectAttestations } from './attest.mjs';
import { collectBus, normalizeHost, localHostName, configureHosts } from './bus.mjs';
import { collectDeployTargets } from './deploytargets.mjs';
import { collectDeployPolicy } from './deploypolicy.mjs';
import { loadPlugins } from './plugins.mjs';
import { deliveryOf, isReady, span } from './delivery.mjs';
import { repoName, providerOf, authHint } from '../public/js/forge.js';

// Names that mean a non-Claude agent when they appear in a note. Common words ("cursor") are left out:
// they appear in ordinary feature titles.
const EXTERNAL_AGENTS = ['devin', 'codex', 'jules'];

/** The GitHub repos to ask about, each once: several clones of one repo share its PRs. */
export const githubSlugs = (repos) => [...new Set([...repos].filter((r) => providerOf(r) === 'github').map((r) => r?.slug).filter(Boolean))];

/**
 * Every forge's repos as one list, each tagged with its provider: GitHub's from the built-in feed
 * (data.github), the others from plugins (api.setForge). Each entry is { slug, provider, host?, open,
 * merged, lastMergedAt?, error? }, and each PR in it has the same shape as a GitHub one.
 */
export function forgeRepos(data) {
  const out = (data.github || []).map((g) => (g.provider ? g : { ...g, provider: 'github' }));
  for (const [provider, repos] of data.forges || []) for (const g of repos || []) out.push({ ...g, provider: g.provider || provider });
  return out;
}

/**
 * A local clone of a repo another forge serves (git.mjs leaves `slug` to GitHub) takes that forge's slug,
 * so its worktrees and branches meet its PRs. Matched on the remote's host and project path.
 */
export function adoptForgeSlugs(repos, forges) {
  const byRemote = new Map(forges.filter((g) => g.provider !== 'github').map((g) => [`${(g.host || '').toLowerCase().replace(/:\d+$/, '')}/${g.slug.toLowerCase()}`, g]));
  return repos.map((r) => {
    if (r.slug || !r.remote) return r;
    const g = byRemote.get(`${r.remote.host}/${r.remote.path.toLowerCase()}`);
    return g ? { ...r, id: g.slug, slug: g.slug, name: repoName(g.slug), owner: g.slug.split('/')[0], provider: g.provider, host: g.host } : r;
  });
}

// With no page open nobody is looking, so every feed runs this many times less often.
const UNWATCHED = 10;
// On a machine this far over its cores, the network feeds step back for the work that is really running.
const BUSY_LOAD = 4;
const BUSY = 4;
/** How long to leave between runs of a feed, and why it is longer than usual (null when it is not). */
export function pace(every, { watched = true, load = 0, cores = 1, name = '' } = {}) {
  if (!watched) return { every: every * UNWATCHED, why: null };
  if (name !== 'sessions' && load > BUSY_LOAD * cores) return { every: every * BUSY, why: `slowed: this machine is overloaded (load ${Math.round(load)})` };
  return { every, why: null };
}

export function createCollector(config) {
  configureHosts(config.hosts);
  const host = normalizeHost(config.host || localHostName() || os.hostname());
  const feeds = {
    sessions: { every: 3000, label: 'Claude sessions' },
    git: { every: 30000, label: 'Git worktrees' },
    github: { every: 120000, label: 'GitHub PRs' },
    bus: { every: 60000, label: 'Release bus' },
    deploy: { every: 60000, label: 'Deploy targets' },
    docs: { every: 600000, label: 'ADRs & RFCs' },
    fleet: { every: 600000, label: 'GitHub fleet' },
    tracegate: { every: 120000, label: 'Tracegate fleet' },
    attest: { every: 600000, label: 'Attestations' },
  };
  const data = { sessions: [], messages: [], repos: new Map(), docs: new Map(), github: [], bus: { events: [], queue: null }, queue: { log: [], slots: [] }, machine: null, fleet: [], tracegate: null, attest: new Map(), deploy: null, deployRoot: null, forges: new Map() };
  const status = Object.fromEntries(Object.keys(feeds).map((k) => [k, { ok: null, at: null, ms: null, reason: null, label: feeds[k].label }]));
  const rootCache = new Map();
  let repoRoots = [];
  let version = 0;
  const listeners = new Set();
  let watched = true;

  async function timed(name, fn) {
    const t0 = Date.now();
    try {
      const r = await fn();
      status[name] = { ...status[name], ok: r?.ok !== false, at: Date.now(), ms: Date.now() - t0, reason: r?.reason || null, cachedAt: r?.cachedAt || null };
    } catch (e) {
      status[name] = { ...status[name], ok: false, at: Date.now(), ms: Date.now() - t0, reason: clip(e.message, 160) };
    }
    version++;
    for (const l of listeners) l();
  }

  async function rootOf(dir) {
    if (!rootCache.has(dir)) rootCache.set(dir, await repoRootOf(dir));
    return rootCache.get(dir);
  }

  const tasks = {
    sessions: async () => {
      const r = await collectSessions({ host });
      for (const s of r.sessions) {
        s.repoPath = await rootOf(s.cwd);
        for (const a of s.subagents) a.repoPath = a.worktreePath ? await rootOf(a.worktreePath).catch(() => null) : s.repoPath;
      }
      data.sessions = r.sessions;
      data.messages = r.messages;
      return r;
    },
    git: async () => {
      const discovered = await discoverRepos(config.devRoot, { sinceMs: (config.repoActiveDays || 3) * 24 * HOUR });
      const fromSessions = data.sessions.map((s) => s.repoPath).filter(Boolean);
      const extra = [];
      for (const r of config.extraRepos || []) extra.push(path.resolve(config.devRoot, r));
      // Always include repos that keep RFCs: design records are part of the picture.
      for (const name of config.rfcRepos || []) extra.push(path.resolve(config.devRoot, name));
      repoRoots = [...new Set([...fromSessions, ...discovered, ...extra])].slice(0, config.maxRepos || 16);
      const repos = await Promise.all(repoRoots.map((r) => collectRepo(r).catch(() => null)));
      data.repos = new Map(repos.filter(Boolean).map((r) => [r.path, r]));
      return { ok: true };
    },
    github: async () => {
      const slugs = githubSlugs(data.repos.values());
      if (!slugs.length) return { ok: false, reason: 'no GitHub remotes yet' };
      const r = await collectGithub(slugs, { openLimit: config.github?.openLimit, mergedLimit: config.github?.mergedLimit, prev: data.github });
      data.github = r.repos;
      return r;
    },
    bus: async () => {
      const r = await collectBus({ repoRoots, config });
      // No bus configured is not an outage: one machine needs none.
      if (!r.ok && /no bus configured/.test(r.reason)) { data.bus = { events: [], queue: null }; return { ok: true, reason: r.reason }; }
      if (r.ok) data.bus = { events: r.events || [], queue: r.queue || null };
      return r;
    },
    deploy: async () => {
      const r = await collectDeployTargets({ repoRoots, config });
      // No role store is not an outage: a single machine needs no pool.
      if (r.none) { data.deploy = null; data.deployRoot = null; return { ok: true, reason: r.reason }; }
      if (r.ok) {
        // Policies and approvals ride along; an older tracegate-ci without them says why.
        const p = await collectDeployPolicy({ root: r.root, config });
        data.deploy = { ...r.targets, policy: p.ok ? p.policy : null, approvals: p.ok ? p.approvals : [], policyReason: p.ok ? null : p.reason };
        data.deployRoot = r.root;
      }
      return r;
    },
    fleet: async () => {
      const slugs = [...new Set([...[...data.repos.values()].map((r) => r?.slug).filter(Boolean), ...(config.fleetRepos || [])])];
      if (!slugs.length) return { ok: false, reason: 'no GitHub remotes yet' };
      const r = await collectFleet(slugs);
      if (r.repos.length) data.fleet = r.repos;
      return r;
    },
    tracegate: async () => {
      const r = await collectTracegate(config);
      // Not installed is not an outage: the dashboard simply has no Tracegate card.
      if (r.missing) { data.tracegate = null; return { ok: true, reason: r.reason }; }
      if (r.ok) data.tracegate = r.fleet;
      return r;
    },
    attest: async () => {
      const r = await collectAttestations([...data.repos.values()], config);
      data.attest = r.byPath;
      return { ok: true };
    },
    docs: async () => {
      const out = new Map();
      for (const root of repoRoots) out.set(root, await collectDocs(root).catch(() => null));
      data.docs = out;
      return { ok: true };
    },
  };

  const timers = [];
  let running = new Set();
  function schedule(name) {
    const tick = async () => {
      if (running.has(name)) return;
      running.add(name);
      await timed(name, tasks[name]);
      running.delete(name);
    };
    timers.push(setInterval(() => {
      const p = pace(feeds[name].every, { watched, load: os.loadavg()[0], cores: os.cpus().length, name });
      status[name].slowed = p.why;
      // Half a period of slack: timers drift, and a feed must not skip a turn by a few milliseconds.
      if (Date.now() - (status[name].at || 0) >= p.every - feeds[name].every / 2) tick();
    }, feeds[name].every));
    return tick;
  }

  // Plugins (config "plugins": module paths) add feeds of their own or replace a built-in one, and
  // may decorate each snapshot. A plugin that fails to load is reported as an offline feed.
  const decorators = [];
  const builtins = { ...tasks };
  const api = {
    host, data, config,
    repoRoots: () => repoRoots,
    rootOf,
    addFeed(name, { every = 60000, label = name } = {}, fn) {
      if (!/^[a-z]{2,12}$/.test(name) || typeof fn !== 'function') throw new Error(`plugin feed "${name}": a short lowercase name and a function`);
      feeds[name] = { every, label };
      tasks[name] = fn;
      status[name] = { ok: null, at: null, ms: null, reason: null, label };
    },
    decorate(fn) { decorators.push(fn); },
    // The built-in feed a plugin is replacing, so it can extend it rather than lose it: call it, then
    // read what it put in api.data.
    builtin(name) { const fn = builtins[name]; return fn ? () => fn() : null; },
    // How notes are sent, when not with `tracegate bus note`: fn({ note: { to, re, text }, dryRun })
    // resolves to { ok, dryRun, command?, message? }. The page's guard and checkNote still run first.
    setSender(fn, { label = 'plugin' } = {}) {
      if (typeof fn !== 'function') throw new Error('setSender: a function');
      sender = { fn, label };
    },
    // Pull requests from a forge other than GitHub (GitLab, Gitea, ...): replaces this provider's repos.
    // repos: [{ slug, host?, open: [pr], merged: [merged], lastMergedAt?, error? }], each pr shaped like a
    // GitHub one (see collector/github.mjs) with `number`, `branch`, `ci`, `mergeable` and `url`.
    setForge(provider, repos) {
      if (!/^[a-z][a-z0-9-]{1,19}$/.test(provider) || provider === 'github') throw new Error(`setForge: a provider name other than "github", not "${provider}"`);
      if (!Array.isArray(repos)) throw new Error('setForge: an array of repos');
      data.forges.set(provider, repos.map((g) => ({ ...g, provider })));
    },
  };
  let sender = null;
  let pluginsDone = false;

  let ticks = {};
  return {
    host,
    status,
    repoRoots: () => repoRoots,
    get sender() { return sender; },
    // The project the pool was read from: where `tracegate deploy-target set` runs.
    get deployRoot() { return data.deployRoot; },
    refresh(name) { return ticks[name]?.(); },
    /** Whether any page is open. Opening one catches up every feed that fell behind while none was. */
    setWatched(on) {
      if (on === watched) return;
      watched = on;
      if (on) for (const [k, f] of Object.entries(feeds)) if (status[k].at && Date.now() - status[k].at > f.every) ticks[k]?.();
    },
    get version() { return version; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async setupPlugins() {
      if (pluginsDone) return;
      pluginsDone = true;
      for (const p of await loadPlugins(config.plugins || [], config.configDir)) {
        if (p.error) { status[`plugin:${p.name}`] = { ok: false, at: Date.now(), ms: 0, reason: p.error, label: `Plugin ${p.name}` }; continue; }
        try { await p.setup(api); } catch (e) { status[`plugin:${p.name}`] = { ok: false, at: Date.now(), ms: 0, reason: clip(e.message, 160), label: `Plugin ${p.name}` }; }
      }
    },
    async start() {
      await this.setupPlugins();
      // Order matters on first run: sessions tell git which repos matter; git tells GitHub and docs.
      ticks = Object.fromEntries(Object.keys(feeds).map((k) => [k, schedule(k)]));
      await ticks.sessions();
      await ticks.git();
      await Promise.all(Object.keys(feeds).filter((k) => k !== 'sessions' && k !== 'git').map((k) => ticks[k]()));
    },
    stop() { timers.forEach(clearInterval); },
    snapshot: () => {
      const snap = buildSnapshot({ host, data, status, config });
      for (const d of decorators) { try { d(snap, { data, config, host }); } catch (e) { console.error('plugin decorate failed:', e.message); } }
      return snap;
    },
  };
}

// ---------------------------------------------------------------------------------------------

/**
 * Several clones of one repo are one repo on the floor: one entry with every clone's worktrees. The clone
 * whose folder carries the repo's own name speaks for it. Returns the repos and which one each path means.
 */
export function mergeClones(list) {
  const groups = new Map();
  for (const r of list) { const k = r.slug || r.path; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  const repos = [], byPath = new Map();
  for (const [slug, g] of groups) {
    const lead = g.find((r) => path.basename(r.path) === slug.split('/').pop()) || g[0];
    let one = lead;
    if (g.length > 1) {
      const commits = new Map(g.flatMap((r) => r.commits || []).map((c) => [c.sha, c]));
      one = { ...lead, clones: g.map((r) => r.path), worktrees: [lead, ...g.filter((r) => r !== lead)].flatMap((r) => r.worktrees || []), commits: [...commits.values()].sort((a, b) => b.at - a.at) };
    }
    repos.push(one);
    for (const r of g) byPath.set(r.path, one);
  }
  return { repos, byPath };
}

export function buildSnapshot({ host, data, status, config }) {
  const now = Date.now();
  const forges = forgeRepos(data);
  const { repos, byPath: repoByPath } = mergeClones(adoptForgeSlugs([...data.repos.values()], forges));
  const repoBySlug = new Map(repos.filter((r) => r.slug).map((r) => [r.slug, r]));

  // ----- machines and agents ------------------------------------------------------------------
  const machines = new Map();
  const machine = (id) => {
    if (!id) return null;
    if (!machines.has(id)) machines.set(id, { id, name: prettyHost(id), local: id === host, lastSeen: null, agents: [] });
    return machines.get(id);
  };
  machine(host).lastSeen = now;

  const agents = [];
  for (const s of data.sessions) {
    const repo = repoByPath.get(s.repoPath);
    agents.push({ ...s, id: `s:${s.id}`, sessionId: s.id, machine: host, repo: repo?.id || null, remote: false });
    machine(host).agents.push(`s:${s.id}`);
  }
  const localNames = new Set(data.sessions.map((s) => s.name));
  const localIds = new Set(data.sessions.flatMap((s) => [s.id, s.id.slice(0, 8)]));

  // Remote agents: bus authors on other machines, and external agents the queue log names.
  const remote = new Map();
  const seeRemote = (rawName, h, at, how) => {
    if (!rawName || !h || h === host) return;
    // Machine daemons write as the host itself, and heartbeats are not agents.
    if (normalizeHost(rawName) === h || /^(heartbeat|daemon|cron|drain)$/i.test(rawName)) return;
    // A bare session UUID is a session that never set a name (or one of ours, writing as its id).
    if (localIds.has(rawName) || localIds.has(String(rawName).slice(0, 8))) return;
    const name = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(rawName) ? `session-${rawName.slice(0, 6)}` : rawName;
    if (localNames.has(name)) return;
    const key = `${name}@${h}`;
    const cur = remote.get(key) || { id: `r:${key}`, name, machine: h, vendor: vendorOf(name), lastActivity: 0, state: 'remote', remote: true, recentTools: [], subagents: [], seenVia: new Set() };
    cur.lastActivity = Math.max(cur.lastActivity, at || 0);
    cur.seenVia.add(how);
    remote.set(key, cur);
    const m = machine(h);
    m.lastSeen = Math.max(m.lastSeen || 0, at || 0);
  };
  for (const e of data.bus.events || []) {
    if (e.fromHost) seeRemote(e.from, e.fromHost, e.at, 'bus');
    if (e.toHost && e.to) seeRemote(e.to, e.toHost, e.at, 'bus');
    if (e.host) machine(e.host).lastSeen = Math.max(machine(e.host).lastSeen || 0, e.at);
  }
  for (const a of data.bus.queue?.active || []) if (a.host) machine(a.host);
  for (const l of data.queue.log || []) {
    for (const h of l.hosts) machine(h).lastSeen = Math.max(machine(h).lastSeen || 0, l.at);
    const remoteHost = l.hosts.find((h) => h !== host && h !== 'cloud');
    for (const a of l.agents) if (EXTERNAL_AGENTS.includes(a)) seeRemote(a, remoteHost || config.hosts?.defaultRemote || 'remote', l.at, 'queue');
  }
  for (const r of remote.values()) {
    const quietMin = (now - r.lastActivity) / MIN;
    r.state = quietMin < 20 ? 'working' : quietMin < 180 ? 'idle' : 'offline';
    r.seenVia = [...r.seenVia];
    agents.push(r);
    machine(r.machine).agents.push(r.id);
  }

  // ----- PR ownership -----------------------------------------------------------------------
  const branchOwner = new Map(); // `${slug}:${branch}` -> agent id
  for (const a of agents) {
    if (a.remote) continue;
    const repo = repoByPath.get(a.repoPath);
    for (const sub of a.subagents || []) {
      const r = repoByPath.get(sub.repoPath) || repo;
      if (r?.slug && sub.branch) branchOwner.set(`${r.slug}:${sub.branch}`, a.id);
    }
  }
  for (const r of repos) {
    for (const w of r.worktrees) {
      if (!w.branch || !r.slug) continue;
      const owner = agents.find((a) => !a.remote && (a.cwd === w.path || (a.subagents || []).some((s) => s.worktreePath === w.path)));
      w.owner = owner?.id || null;
      if (owner && !branchOwner.has(`${r.slug}:${w.branch}`)) branchOwner.set(`${r.slug}:${w.branch}`, owner.id);
    }
  }
  const prLinkOwner = new Map();
  for (const a of agents) for (const l of a.prLinks || []) prLinkOwner.set(`${l.repo}#${l.number}`, a.id);
  // One bus serves every repo, so "#1250" alone does not say whose PR it is. Mentions are keyed by
  // slug: "app#1250" and "App #1250" resolve by name; a bare number counts only when exactly one repo
  // has an open PR with it.
  const resolver = prResolver(forges, config.repoAliases);
  const mentioned = new Map(); // "owner/repo#123" -> latest mention
  const mention = (refs, at) => { for (const k of refs) mentioned.set(k, Math.max(mentioned.get(k) || 0, at || 0)); };
  for (const l of data.queue.log || []) mention(resolver(l.text), l.at);
  for (const e of data.bus.events || []) mention(resolver(`${e.re || ''} ${e.text || ''}`, prList(e.prs)), e.at);
  for (const a of data.bus.queue?.active || []) mention(resolver('', prList(a.prs)), a.startedAt);
  const runs = deriveRuns(data.bus.events || [], resolver);

  const prs = [];
  const merged = [];
  for (const g of forges) {
    for (const p0 of g.open || []) {
      const p = { ...p0, provider: g.provider, ...(g.host ? { host: g.host } : {}) };
      const repo = repoBySlug.get(p.repo);
      const wt = repo?.worktrees.find((w) => w.branch === p.branch) || null;
      // Branch prefixes name their session ("api-3f/status", "web-7d/hero").
      const prefixOwner = agents.find((a) => p.branch?.startsWith(`${a.name}/`));
      const owner = branchOwner.get(`${p.repo}:${p.branch}`) || prLinkOwner.get(p.id) || prefixOwner?.id || null;
      const lastMention = mentioned.get(p.id) || null;
      const idleH = (now - Math.max(p.updatedAt, lastMention || 0)) / HOUR;
      const tracked = !!(owner || wt || (lastMention && now - lastMention < 24 * HOUR));
      let health = 'ok';
      if (p.ci === 'fail') health = 'red';
      if (p.mergeable === 'CONFLICTING') health = 'conflict';
      const bot = /dependabot|renovate|\[bot\]|^app\//i.test(p.author || '');
      // A bot's PR was never anyone's work to lose: it is an unattended dependency bump.
      if (!p.draft && idleH > (config.lostAfterHours || 72) && !tracked) health = bot ? 'unattended' : 'lost';
      const ownerHint = owner ? null : /^claude\//.test(p.branch) ? 'a Claude cloud session (claude/ branch)' : /^codex\//.test(p.branch) ? 'Codex (codex/ branch)' : /^rescue\//.test(p.branch) ? 'a rescue runbook (rescue/ branch)' : /^dependabot\//.test(p.branch) ? 'Dependabot' : null;
      // Green, mergeable, not a draft, and nobody has touched it for hours: it is waiting on whoever merges.
      const ready = health === 'ok' && isReady(p);
      const readyWaiting = ready && p.mergeable === 'MERGEABLE' && idleH >= (config.readyWaitHours ?? 4);
      prs.push({ ...p, worktree: wt?.path || null, owner, ownerHint, lastMention, idleH: Math.round(idleH * 10) / 10, tracked, health, ready, readyWaiting });
    }
    merged.push(...(g.merged || []).map((m) => ({ ...m, provider: g.provider, ...(g.host ? { host: g.host } : {}) })));
  }

  // ----- is finished work getting out? --------------------------------------------------------
  const delivery = deliveryOf({ prs, github: forges, runs, now, stallHours: config.stallHours ?? 3, busOk: status.bus?.ok !== false, nameOf: prettyHost });

  // ----- design records ---------------------------------------------------------------------
  // ADRs travel with forks: the same decision file lives in a platform repo and every product built
  // on it. Merge them into one record that knows every repo it lives in.
  const docMap = new Map();
  const docCounts = {};
  for (const [root, d] of data.docs) {
    if (!d) continue;
    const repo = repoByPath.get(root);
    const rid = repo?.id || path.basename(root);
    docCounts[rid] = d.counts;
    for (const rec of d.records) {
      const key = rec.id; // "adr:1203-typed-tables"
      const cur = docMap.get(key);
      if (!cur) { docMap.set(key, { ...rec, id: key, repo: rid, repos: [rid] }); continue; }
      cur.repos.push(rid);
      // The freshest copy speaks for the record.
      if ((rec.lastTouched || 0) > (cur.lastTouched || 0)) Object.assign(cur, { ...rec, id: key, repo: rid, repos: cur.repos });
    }
  }
  const docs = [...docMap.values()];

  // ----- the event stream -------------------------------------------------------------------
  // Bus authors are often a CLAUDE_CODE_SESSION_ID: name the local ones, shorten the rest.
  const bySession = new Map();
  for (const s of data.sessions) { bySession.set(s.id, s.name); bySession.set(s.id.slice(0, 8), s.name); }
  const who = (n) => {
    if (!n) return n;
    const s = String(n);
    if (bySession.has(s)) return bySession.get(s);
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(s)) return bySession.get(s.slice(0, 8)) || `session-${s.slice(0, 6)}`;
    return s;
  };
  const events = [];
  for (const m of data.messages) events.push({ id: m.id, at: m.at, channel: 'peer', from: m.from, to: m.to, text: m.summary, fromHost: host, toHost: host });
  for (const e of data.bus.events || []) events.push({ id: `bus:${e.id}`, at: e.at, channel: 'bus', kind: e.kind, from: who(e.from), to: who(e.to), fromHost: e.fromHost || e.host, toHost: e.toHost, text: e.re ? `${e.re}: ${e.text}` : e.text });
  for (const l of data.queue.log || []) { const refs = resolver(l.text); events.push({ id: l.id, at: l.at, channel: 'queue', tone: l.tone, text: l.text, prs: l.prs, refs, hosts: l.hosts, agents: l.agents, repo: refs[0]?.split('#')[0] || l.repo }); }
  for (const r of repos) for (const c of r.commits) events.push({ id: `c:${r.id}:${c.sha}`, at: c.at, channel: 'commit', repo: r.id, text: c.subject, author: c.author, sha: c.sha });
  for (const m of merged) events.push({ id: `m:${m.id}`, at: m.mergedAt, channel: 'merge', repo: repoBySlug.get(m.repo)?.id || m.repo, text: `#${m.number} ${m.title}`, pr: m.id, url: m.url });
  events.sort((a, b) => a.at - b.at);

  // ----- alarms -----------------------------------------------------------------------------
  const alarms = deriveAlarms({ now, host, agents, prs, docs, repos, status, data, forges, machines, runs, delivery, family: familyOf(config.family, new Map((data.fleet || []).map((f) => [f.slug, f]))) });

  // Shape repos for drawing: keep worktrees bounded.
  const repoOut = repos.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, path: r.path, defaultBranch: r.defaultBranch,
    branchCount: r.branchCount, staleBranches: r.staleBranches,
    worktrees: r.worktrees.slice(0, 40).map((w) => ({ path: w.path, name: w.name, branch: w.branch || null, head: w.head, main: w.main, agent: w.agent, touchedAt: w.touchedAt, dirty: w.dirty, ahead: w.ahead, behind: w.behind, prunable: !!w.prunable, branchGone: w.branchGone, owner: w.owner || null })),
    worktreeCount: r.worktrees.length,
    commits24h: r.commits.length,
    lastCommitAt: r.commits[0]?.at || null,
    docCounts: docCounts[r.id] || null,
    attestation: data.attest?.get?.(r.path) || null,
    machine: host,
    provider: r.slug ? providerOf(r) : null,
    ...(r.host ? { host: r.host } : {}),
    openPrs: prs.filter((p) => p.repo === r.slug).length,
  }));
  // Repos that appear only on a forge (no checkout here) still deserve a rack in the warehouse.
  for (const g of forges) if (!repoBySlug.has(g.slug)) repoOut.push({ id: g.slug, name: repoName(g.slug), slug: g.slug, provider: g.provider, ...(g.host ? { host: g.host } : {}), worktrees: [], remoteOnly: true });
  // GitHub's own view of each repo, and the white-label family (products that carry a platform's
  // VERSION: copies, not forks, so GitHub's fork graph does not know them).
  const fleetBySlug = new Map((data.fleet || []).map((f) => [f.slug, f]));
  for (const r of repoOut) if (r.slug && fleetBySlug.has(r.slug)) r.fleet = fleetBySlug.get(r.slug);
  const family = familyOf(config.family, fleetBySlug);
  for (const r of repoOut) { const m = family?.members.find((x) => x.slug === r.slug); if (m) r.family = { upstream: family.upstream, behind: m.behind, version: m.version, upstreamVersion: family.version }; }
  // Each session's own status file, when it keeps one.
  const statusByName = new Map((data.machine?.status || []).map((s) => [s.name, s]));
  for (const a of agents) if (statusByName.has(a.name)) a.statusFile = statusByName.get(a.name);

  const snap = {
    generatedAt: now,
    host,
    deployTargets: data.deploy || null,
    feeds: status,
    machines: [...machines.values()].map((m) => ({ ...m, online: m.local || (m.lastSeen && now - m.lastSeen < 6 * HOUR) })),
    agents,
    repos: repoOut,
    family,
    fleet: (data.fleet || []).filter((f) => !repoOut.some((r) => r.slug === f.slug)),
    tracegate: data.tracegate,
    heavy: data.machine ? { source: 'plugin', slot: data.machine.heavy, waiting: data.machine.waiting, recent: data.machine.recent, trainLocks: data.machine.trainLocks } : heavyFromBroker(data.tracegate?.broker, now),
    prs,
    delivery,
    merged,
    docs,
    queue: { slots: [...(data.queue.slots || []), ...slotsFromTrains(data.tracegate?.projects, now), ...runs.map((r) => ({
      id: r.id, num: new Date(r.startedAt).toISOString().slice(11, 16), kind: r.kind, owner: prettyHost(r.host), host: r.host, at: r.startedAt,
      prs: (r.refs.length ? r.refs.map((x) => x.split('/').pop()) : r.prs.map((n) => `#${n}`)).join(' '),
      status: r.state === 'running' ? `running ${Math.round((Date.now() - r.startedAt) / MIN)} min` : r.state === 'lost' ? 'no result reported' : [r.result, r.red?.length ? `red ${r.red.map((n) => `#${n}`).join(' ')}` : '', r.merged?.length ? `merged ${r.merged.length}` : '', r.revision].filter(Boolean).join(' · '),
      state: r.state === 'lost' ? 'other' : r.state, red: r.red, merged: r.merged, commit: r.commit, source: 'bus',
    }))].slice(-16), runs, active: data.bus.queue?.active || [], production: data.bus.queue?.production || null, productions: data.bus.queue?.productions || null, coordinator: data.bus.queue?.coordinator || null },
    events: events.slice(-400),
    alarms,
  };
  // Who relays bus notes to which session is a plugin's business (decorate): the core knows none.
  snap.relays = [];
  snap.releaseManagers = [];
  // The full stream (not just the last 400) feeds the replay history; it is not sent with the snapshot.
  Object.defineProperty(snap, 'allEvents', { value: events, enumerable: false });
  snap.hash = hashId(JSON.stringify([agents.map((a) => [a.id, a.state, a.lastTool?.at, (a.subagents || []).length]), prs.map((p) => [p.id, p.ci, p.health, p.updatedAt]), events.length && events.at(-1).id, alarms.length, delivery.map((d) => [d.slug, d.state, d.ready, d.lastMergeAt, d.why]), Object.values(status).map((s) => s.at)]));
  return snap;
}

function deriveAlarms({ now, host, agents, prs, docs, repos, status, data, forges = forgeRepos(data), machines, runs = [], delivery = [], family = null }) {
  const alarms = [];
  const add = (severity, kind, title, detail, target, group) => alarms.push({ id: `${kind}:${target?.id || title}`, severity, kind, title, detail, target, at: now, ...group });

  for (const [k, s] of Object.entries(status)) {
    // A forge feed (GitHub's, or a plugin's that called setForge) going dark hides PRs: that is a warning.
    if (s.ok === false) add(k === 'bus' || k === 'github' || data.forges?.has?.(k) ? 'warn' : 'info', 'feed', `${s.label} feed offline`, [s.reason || 'unavailable', data.forges?.has?.(k) ? authHint(k) : ''].filter(Boolean).join(' · '), { type: 'feed', id: k });
  }
  for (const a of agents) {
    if (a.state === 'stalled') add('warn', 'stalled', `${a.name} looks stuck`, `Busy, but no transcript activity for ${Math.round((now - a.lastActivity) / MIN)} min`, { type: 'agent', id: a.id });
  }
  // The one that matters most: finished work is piling up and nothing is landing. One light per repo, with
  // the reason, in place of a light for each PR it holds up.
  const stalled = new Set();
  for (const d of delivery) {
    if (d.state !== 'stalled') continue;
    stalled.add(d.slug);
    add(d.ready >= 5 || d.stalledMs >= 12 * HOUR ? 'critical' : 'warn', 'delivery-stalled', `${repoName(d.slug)}: nothing merged for ${span(now - (d.lastMergeAt || d.oldestReadyAt))}, ${d.ready} PR${d.ready === 1 ? '' : 's'} ready`, d.why, { type: 'repo-prs', id: d.slug });
  }
  for (const p of prs) {
    const rname = repoName(p.repo);
    if (p.health === 'lost') add('critical', 'lost-pr', `Lost PR ${rname}#${p.number}`, `No owner, no worktree, no bus/queue mention; idle ${Math.round(p.idleH / 24)} d: ${p.title}`, { type: 'pr', id: p.id },
      { group: `lost:${p.repo}`, groupTitle: `{n} lost PRs in ${rname}`, groupTarget: { type: 'lost', id: p.repo } });
    else if (p.health === 'unattended') add('warn', 'bot-pr', `Bot PR ${rname}#${p.number} unattended`, `${p.author}: ${p.title} · idle ${Math.round(p.idleH / 24)} d`, { type: 'pr', id: p.id },
      { group: `bot:${p.repo}`, groupTitle: `{n} dependency bumps unattended in ${rname}`, groupTarget: { type: 'repo-prs', id: p.repo } });
    else if (p.health === 'conflict' && p.idleH > 6) add('warn', 'conflict', `${rname}#${p.number} has conflicts`, `${p.title} · idle ${Math.round(p.idleH)} h`, { type: 'pr', id: p.id },
      { group: `conflict:${p.repo}`, groupTitle: `{n} PRs with merge conflicts in ${rname}`, groupTarget: { type: 'repo-prs', id: p.repo } });
    else if (p.health === 'red' && p.idleH > 6) add('warn', 'red-ci', `PR #${p.number} red for ${Math.round(p.idleH)} h`, p.title, { type: 'pr', id: p.id });
    else if (p.readyWaiting && !stalled.has(p.repo)) add('warn', 'ready-wait', `${rname}#${p.number} green, waiting ${Math.round(p.idleH)} h to merge`, `${p.title} · checks pass, no conflicts, nobody has moved it`, { type: 'pr', id: p.id },
      { group: `ready:${p.repo}`, groupTitle: `{n} green PRs waiting to merge in ${rname}`, groupTarget: { type: 'repo-prs', id: p.repo } });
  }
  for (const d of docs) {
    if (!d.stuck) continue;
    const label = d.kind.toUpperCase();
    if (d.status === 'blocked') add('critical', 'blocked-doc', `${label} ${d.number} blocked`, `${d.title} · ${d.statusLine}`, { type: 'doc', id: d.id });
    else add('warn', 'stuck-doc', `${label} ${d.number} ${d.status} ${d.idleDays} d`, d.title, { type: 'doc', id: d.id },
      { group: `stuck:${d.kind}`, groupTitle: `{n} ${label}s stuck in ${d.status === 'draft' ? 'Draft' : 'Proposed'}`, groupTarget: { type: 'docs', id: d.kind } });
  }
  for (const a of data.bus.queue?.active || []) {
    if (a.stale) add('critical', 'stale-lease', `Stale ${a.kind} lease on ${prettyHost(a.host)}`, `Lease expired ${Math.round((now - a.leaseUntil) / MIN)} min ago; PRs ${a.prs.join(' ')}`, { type: 'machine', id: a.host },
      { group: `stale:${a.host}`, groupTitle: `{n} stale gate leases on ${prettyHost(a.host)}`, groupTarget: { type: 'queue', id: '*' } });
  }
  // Gates, deploys and certifies from the bus. A red gate stays an alarm until a later gate merges its PRs.
  // One card per red PR (not per run: a PR that went red twice is one problem, said twice), until a
  // later gate merges it or GitHub shows it merged or closed some other way.
  const recent = runs.filter((x) => now - (x.endedAt || x.startedAt) < 12 * HOUR);
  // Every forge whose PRs are open here must be current before a red can be called fixed by its absence.
  const githubCurrent = (status.github?.ok === true && (data.github || []).length > 0) || !githubSlugs(data.repos.values()).length;
  const githubOk = githubCurrent && [...(data.forges || new Map()).keys()].every((k) => status[k]?.ok === true) && forges.length > 0;
  for (const g of stillRed(groupReds(recent, now).filter((x) => x.kind === 'gate'), { open: prs, githubOk })) {
    const where = g.hosts.map(prettyHost).join(' and ');
    const label = g.repo ? `${repoName(g.repo)}#${g.number}` : g.number != null ? `#${g.number}` : g.lastRun.result || 'a gate';
    add('critical', 'red-gate', `Gate RED for ${label} on ${where}${g.count > 1 ? ` · ${g.count}×` : ''}`,
      `${g.results.slice(-2).join(' · ') || 'no result text'}${g.regating ? ' · re-gating now' : ''}`, { type: 'red', id: g.ref });
  }
  for (const r of recent) {
    const where = prettyHost(r.host);
    if (r.kind === 'deploy' && r.state === 'red') add('critical', 'deploy-failed', `Deploy ${r.rollback ? 'rolled back' : 'failed'} on ${where}`, `${r.result || ''} ${r.commit ? `commit ${r.commit}` : ''}`.trim(), { type: 'slot', id: r.id });
    if (r.kind === 'certify' && r.state === 'red') add('critical', 'certify-failed', `Certify FAILED on ${where}`, `${r.result || ''} ${r.commit ? `commit ${r.commit}` : ''}`.trim(), { type: 'slot', id: r.id });
    if (r.state === 'lost') add('warn', 'run-lost', `${r.kind} on ${where} never reported back`, `Started ${Math.round((now - r.startedAt) / HOUR)} h ago with no result on the bus`, { type: 'slot', id: r.id });
  }
  // GitHub: deploys, Actions, security alerts.
  for (const f of data.fleet || []) {
    const name = f.slug.split('/')[1];
    const lastByEnv = new Map();
    for (const d of f.deploys || []) if (!lastByEnv.has(d.env)) lastByEnv.set(d.env, d);
    for (const d of lastByEnv.values()) {
      if (/FAILURE|ERROR/.test(d.state)) add(now - d.at < 7 * DAY ? 'critical' : 'warn', 'deploy-gh', `${name} ${d.env} deploy ${d.state.toLowerCase()}`, `Latest ${d.env} deployment ${Math.round((now - d.at) / DAY)} d ago ended ${d.state}`, { type: 'repo', id: f.slug });
    }
    for (const w of f.actions || []) {
      if (w.failStreak >= 3) add('warn', 'workflow-red', `${name}: ${w.name} failed ${w.failStreak} in a row`, `Last run ${w.last ? Math.round((now - w.last.at) / HOUR) + ' h ago' : '?'}`, { type: 'repo', id: f.slug }, { group: `wf:${f.slug}`, groupTitle: `{n} workflows failing in ${name}`, groupTarget: { type: 'repo', id: f.slug } });
      if (w.queuedSince && now - w.queuedSince > HOUR) add('warn', 'workflow-stuck', `${name}: ${w.name} queued ${Math.round((now - w.queuedSince) / HOUR)} h`, 'A run is waiting for a runner that never picks it up', { type: 'repo', id: f.slug });
    }
    const high = (f.alerts?.CRITICAL || 0) + (f.alerts?.HIGH || 0);
    if (high) add('warn', 'security', `${name}: ${high} high/critical security alert${high > 1 ? 's' : ''}`, `${f.alerts.total} open Dependabot alerts`, { type: 'repo', id: f.slug });
  }
  for (const m of family?.members || []) {
    if (m.behind) add('info', 'version-drift', `${m.slug.split('/')[1]} on ${m.version}, upstream ${family.version}`, `Behind ${family.upstream.split('/')[1]} by a release`, { type: 'repo', id: m.slug }, { group: 'drift', groupTitle: `{n} products behind ${family.upstream.split('/')[1]} ${family.version}`, groupTarget: { type: 'repo', id: family.upstream } });
  }
  // The tracegate-ci fleet: a suspended lane, a project behind the newest tracegate-ci here, misses
  // nobody triaged, a seam that keeps failing. Its info alarms (not installed, vendored) stay in its card.
  for (const a of data.tracegate?.alarms || []) {
    if (a.severity === 'info') continue;
    const remote = data.tracegate.projects.find((p) => p.name === a.project)?.git?.remote;
    const repo = remote && repos.find((r) => r.slug === remote);
    add(a.severity === 'critical' ? 'critical' : 'warn', `tracegate-${a.kind}`, `Tracegate: ${a.project ? `${a.project} ` : ''}${a.kind.replace(/-/g, ' ')}`, a.text, repo ? { type: 'repo', id: repo.id } : { type: 'feed', id: 'tracegate' },
      { group: `tracegate-${a.kind}`, groupTitle: `Tracegate: {n} projects ${a.kind.replace(/-/g, ' ')}`, groupTarget: { type: 'feed', id: 'tracegate' } });
  }
  // This machine: the heavy slot and merge-train locks.
  const hb = data.machine ? null : heavyFromBroker(data.tracegate?.broker, now);
  const hv = data.machine || (hb && { heavy: hb.slot, waiting: hb.waiting, trainLocks: [] });
  if (hv?.heavy && hv.heavy.alive === false) add('critical', 'heavy-dead', `Heavy slot held by a dead process`, `${hv.heavy.owner} (pid ${hv.heavy.pid}) is gone but still owns the slot; ${hv.waiting.length} waiting`, { type: 'heavy', id: 'slot' });
  for (const w of hv?.waiting || []) {
    if (now - w.since > HOUR) add('warn', 'heavy-starving', `${w.label} waiting ${Math.round((now - w.since) / MIN)} min for the heavy slot`, `Held by ${hv.heavy?.owner || '?'} for ${hv.heavy?.startedAt ? Math.round((now - hv.heavy.startedAt) / MIN) : '?'} min`, { type: 'heavy', id: 'slot' }, { group: 'heavy-wait', groupTitle: '{n} jobs waiting over an hour for the heavy slot', groupTarget: { type: 'heavy', id: 'slot' } });
  }
  for (const l of hv?.trainLocks || []) if (l.alive === false) add('warn', 'train-lock', `Stale merge-train lock in ${l.repo}`, `pid ${l.pid} is gone; lock for ${l.prs} since ${l.startedAt ? new Date(l.startedAt).toISOString().slice(11, 16) + 'Z' : '?'}`, { type: 'heavy', id: 'slot' });
  for (const s of (data.queue.slots || []).slice(-12)) {
    if (s.state === 'red') add('critical', 'red-slot', `Release slot ${s.num} RED`, `${s.owner.trim()}: ${s.status}`, { type: 'queue', id: s.id });
  }
  // Ledger lines are prose and mix good and bad news; red gates now come from the bus itself, so only a
  // line that is plainly about something stopped (and not also about something shipped) is an alarm.
  for (const l of (data.queue.log || []).filter((l) => l.tone === 'bad' && now - l.at < 3 * HOUR && /BLOCKED|INTERRUPTED|STALE|overdue|starv/i.test(l.text) && !/VERIFIED|GREEN|merged|DONE|YES\b/i.test(l.text)).slice(-4)) {
    add('warn', 'queue-trouble', clip(l.text, 70), l.text, { type: 'event', id: l.id });
  }
  for (const r of repos) {
    const prunable = r.worktrees.filter((w) => w.prunable).length;
    if (prunable > 3) add('info', 'prunable', `${prunable} dead worktrees in ${r.name}`, 'Worktree folders are gone but git still lists them (git worktree prune)', { type: 'repo', id: r.id });
  }
  // Deploy targets: a device still holding a project's deployer role after the target dropped it.
  for (const p of data.deploy?.projects || []) {
    if (p.holder?.live && !p.holder.allowed) add('warn', 'deploy-target-dropped', `${p.holder.host} holds ${p.role} but is no longer a target`, `Its next role check fails, so it stops before its traffic shift; a listed device (${p.devices.join(', ') || 'any'}) can claim it now`, { type: 'bus', id: 'hub' });
  }
  for (const m of machines.values()) {
    if (!m.local && m.lastSeen && now - m.lastSeen > 6 * HOUR) add('info', 'machine-quiet', `${prettyHost(m.id)} quiet`, `Nothing on the bus or queue for ${Math.round((now - m.lastSeen) / HOUR)} h`, { type: 'machine', id: m.id });
  }
  const rank = { critical: 0, warn: 1, info: 2 };
  const first = (a) => (a.kind === 'delivery-stalled' ? 0 : 1);
  return groupAlarms(alarms).sort((a, b) => rank[a.severity] - rank[b.severity] || first(a) - first(b) || (b.count || 1) - (a.count || 1));
}

/** An andon board shows one light per problem class per line, not 44 identical lights. */
function groupAlarms(alarms) {
  const groups = new Map();
  for (const a of alarms) {
    const key = a.group || a.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  const out = [];
  for (const [key, list] of groups) {
    if (list.length < 3 || !list[0].group) { out.push(...list); continue; }
    const g = list[0].groupTitle;
    out.push({ id: `group:${key}`, severity: list[0].severity, kind: list[0].kind, title: g.replace('{n}', list.length), detail: list.slice(0, 6).map((a) => a.title).join(' · ') + (list.length > 6 ? ` · +${list.length - 6} more` : ''),
      target: list[0].groupTarget || list[0].target, count: list.length, items: list.map((a) => ({ title: a.title, detail: a.detail, target: a.target })), at: list[0].at });
  }
  return out;
}

// Names people use for repos in notes, mapped to repo names (config "repoAliases": { "web": "web-app" }).
export function prResolver(github, aliases = {}) {
  const byName = new Map();
  const byNumber = new Map();
  for (const g of github) {
    const name = repoName(g.slug).toLowerCase();
    byName.set(name, g.slug);
    byName.set(g.slug.toLowerCase(), g.slug);
    for (const p of g.open || []) byNumber.set(p.number, byNumber.has(p.number) ? null : g.slug);
  }
  for (const [alias, name] of Object.entries(aliases || {})) if (!byName.has(alias) && byName.has(name)) byName.set(alias, byName.get(name));
  return (text, bare = []) => {
    const out = new Set();
    const named = new Set();
    for (const m of String(text || '').matchAll(/([A-Za-z][\w.-]*(?:\/[\w.-]+)?)\s?#(\d{2,5})\b/g)) {
      const slug = byName.get(m[1].toLowerCase());
      if (slug) { out.add(`${slug}#${+m[2]}`); named.add(+m[2]); }
    }
    const nums = [...String(text || '').matchAll(/(?:^|[^\w/])#(\d{2,5})\b/g)].map((m) => +m[1]).concat(bare.map((n) => +String(n).replace(/^#/, '')));
    for (const n of nums) {
      if (!n || named.has(n)) continue;
      const slug = byNumber.get(n);
      if (slug) out.add(`${slug}#${n}`);
    }
    return [...out];
  };
}

// The live release gate, from the bus itself: every gate, deploy and certify posts a start and a
// result. A start with no result is running; a result with exit != 0 (or red PRs) is red.
export function deriveRuns(events, resolve = () => []) {
  const runs = [];
  const open = new Map(); // host:kind -> run
  for (const e of [...events].filter((x) => ['gate', 'deploy', 'certify'].includes(x.kind)).sort((a, b) => a.at - b.at)) {
    const key = `${e.host}:${e.kind}`;
    const prs = prList(e.prs).map(Number).filter(Boolean);
    if (e.phase === 'start') {
      const run = { id: `run:${e.id}`, kind: e.kind, host: e.host, startedAt: e.at, prs, refs: resolve('', prs), commit: e.commit, targets: e.targets, state: 'running', steps: [] };
      runs.push(run);
      open.set(key, run);
      continue;
    }
    let run = open.get(key);
    // Many phases are remarks about a PR or a train, not a run: only a result, or work sent straight to a
    // shared gate machine, stands for a run whose start was not seen.
    if (!run && !['result', 'end', 'rollback', 'remote-start', 'remote-end'].includes(e.phase)) continue;
    if (!run) { run = { id: `run:${e.id}`, kind: e.kind, host: e.host, startedAt: e.at, prs, refs: resolve('', prs), commit: e.commit, targets: e.targets, state: 'running', steps: [], direct: /^remote-/.test(e.phase) }; runs.push(run); open.set(key, run); }
    run.steps.push({ at: e.at, phase: e.phase });
    // A train may try a shared gate machine first. When that turns it away, the run goes on where it is, and
    // the reason explains why it is slow.
    if (e.phase === 'remote-start') run.remote = true;
    if (e.phase === 'remote-end') { run.remote = false; if (/fallback/i.test(e.result || '')) run.fallback = e.reason || 'no reason given'; }
    if (e.phase === 'result' || e.phase === 'end' || e.phase === 'rollback' || (e.phase === 'remote-end' && run.direct)) {
      const red = prList(e.red).map(Number).filter(Boolean);
      // Stopped on purpose (the release manager killed the batch: SIGTERM 143, Ctrl-C 130, or a result
      // that says STOPPED/CANCELLED) is not a failure, and no PR in it went red. SIGKILL (137) can be the
      // memory killer, so it still counts as red.
      const stopped = !red.length && e.phase !== 'rollback' && (!!run.fallback && run.direct || ['143', '130'].includes(String(e.exit ?? '')) || /^\s*(STOPPED|CANCEL+ED|ABORTED)\b|\brc=(143|130)\b/i.test(e.result || ''));
      const failed = !stopped && (e.phase === 'rollback' || (e.exit != null && e.exit !== '0') || red.length > 0 || /FAIL|RED/i.test(e.result || ''));
      Object.assign(run, { endedAt: e.at, state: stopped ? 'stopped' : failed ? 'red' : 'done', red, redRefs: resolve('', red), merged: prList(e.merged).map(Number).filter(Boolean), result: e.result || (e.exit === '0' ? 'ok' : e.exit ? `exit ${e.exit}` : null), revision: e.revision || run.revision, rollback: e.phase === 'rollback' });
      open.delete(key);
    }
  }
  // A run that never reported back after 3 h is not running: it is unknown.
  for (const r of runs) if (r.state === 'running' && Date.now() - r.startedAt > 3 * HOUR) r.state = 'lost';
  return runs.slice(-24);
}

// The white-label family: products that carry the platform's VERSION. Configured, because GitHub's
// fork graph does not know them (they are copies, not forks).
const semver = (v) => String(v || '').split(/[.-]/).slice(0, 3).map((x) => +x || 0);
const older = (a, b) => { const x = semver(a), y = semver(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i]; return false; };
export function familyOf(cfg, fleetBySlug) {
  if (!cfg?.upstream) return null;
  const up = fleetBySlug.get(cfg.upstream);
  if (!up?.version) return null;
  const members = (cfg.members || []).map((slug) => { const f = fleetBySlug.get(slug); return f?.version ? { slug, version: f.version, behind: older(f.version, up.version) } : null; }).filter(Boolean);
  return { upstream: cfg.upstream, version: up.version, members };
}

/** PR lists arrive as arrays, numbers or "#6709 #6756" strings depending on who wrote the event. */
export function prList(v) {
  if (v == null) return [];
  if (Array.isArray(v)) return v.flatMap(prList);
  return String(v).match(/\d{2,6}/g) || [];
}

function vendorOf(name) {
  const n = String(name).toLowerCase();
  for (const v of EXTERNAL_AGENTS) if (n.includes(v)) return v;
  return 'claude';
}

export function prettyHost(h) {
  if (!h) return '?';
  if (/MacBook-Air/i.test(h)) return 'MacBook Air';
  const pro = /MacBook-Pro-(\d+)/i.exec(h);
  if (pro) return `MacBook Pro ${pro[1]}`;
  if (h === 'cloud') return 'Cloud';
  return h.replace(/-/g, ' ');
}
