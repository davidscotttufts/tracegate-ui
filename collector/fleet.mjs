// The repos as GitHub sees them, in one batched GraphQL query per dozen repos (1 rate-limit point each):
// open issues, the latest release, recent deployments, open security alerts, the VERSION file (for the
// white-label family's version drift) and whether the repo has Actions workflows. Then, only for repos
// with workflows, the latest runs over REST. Uses the developer's gh login; stores no token.
import { runDetailed, clip, pmap } from './util.mjs';

const FRAG = `fragment F on Repository {
  nameWithOwner pushedAt isArchived
  issues(states:OPEN){ totalCount }
  stale: issues(states:OPEN, first:1, orderBy:{field:UPDATED_AT, direction:ASC}){ nodes { updatedAt } }
  releases(first:1, orderBy:{field:CREATED_AT, direction:DESC}){ nodes { tagName publishedAt url } }
  deployments(first:3, orderBy:{field:CREATED_AT, direction:DESC}){ nodes { environment createdAt latestStatus { state } } }
  vulnerabilityAlerts(states:OPEN, first:60){ totalCount nodes { securityVulnerability { severity } } }
  version: object(expression:"HEAD:VERSION"){ ... on Blob { text } }
  workflows: object(expression:"HEAD:.github/workflows"){ ... on Tree { entries { name } } }
}`;

async function graphql(query) {
  const r = await runDetailed('gh', ['api', 'graphql', '-f', `query=${query}`], { timeout: 45000 });
  // Partial errors (alerts disabled on a repo) still return data; keep what came back.
  let body = null;
  try { body = JSON.parse(r.out || 'null'); } catch { /* HTML error page */ }
  if (!body?.data) throw new Error(clip(r.err || body?.errors?.[0]?.message || 'GraphQL failed', 160));
  return body.data;
}

export function shapeRepo(r) {
  if (!r) return null;
  const sev = { CRITICAL: 0, HIGH: 0, MODERATE: 0, LOW: 0 };
  for (const n of r.vulnerabilityAlerts?.nodes || []) sev[n.securityVulnerability?.severity] = (sev[n.securityVulnerability?.severity] || 0) + 1;
  const dep = (r.deployments?.nodes || []).map((d) => ({ env: d.environment, at: Date.parse(d.createdAt), state: d.latestStatus?.state || 'PENDING' }));
  const rel = r.releases?.nodes?.[0];
  return {
    slug: r.nameWithOwner,
    pushedAt: Date.parse(r.pushedAt) || null,
    archived: !!r.isArchived,
    issues: r.issues?.totalCount ?? null,
    oldestIssueAt: Date.parse(r.stale?.nodes?.[0]?.updatedAt) || null,
    release: rel ? { tag: rel.tagName, at: Date.parse(rel.publishedAt), url: rel.url } : null,
    deploys: dep,
    alerts: r.vulnerabilityAlerts ? { total: r.vulnerabilityAlerts.totalCount, ...sev } : null,
    version: r.version?.text ? r.version.text.trim().slice(0, 40) : null,
    workflows: (r.workflows?.entries || []).map((e) => e.name).filter((n) => /\.ya?ml$/.test(n)),
  };
}

export function shapeRuns(runs) {
  // Latest run per workflow, plus how many of its recent runs in a row failed, and anything queued.
  const byWf = new Map();
  for (const r of runs) {
    const k = r.name || r.workflow_id;
    if (!byWf.has(k)) byWf.set(k, []);
    byWf.get(k).push(r);
  }
  const out = [];
  for (const [name, list] of byWf) {
    list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    const done = list.filter((r) => r.status === 'completed');
    let failStreak = 0;
    for (const r of done) { if (/failure|timed_out|startup_failure/.test(r.conclusion)) failStreak++; else if (r.conclusion !== 'cancelled' && r.conclusion !== 'skipped') break; }
    const queued = list.filter((r) => r.status === 'queued' || r.status === 'waiting' || r.status === 'pending');
    const last = done[0];
    out.push({
      name: clip(String(name), 60),
      last: last ? { conclusion: last.conclusion, at: Date.parse(last.updated_at), url: last.html_url, event: last.event } : null,
      failStreak,
      running: list.some((r) => r.status === 'in_progress'),
      queuedSince: queued.length ? Math.min(...queued.map((r) => Date.parse(r.created_at))) : null,
    });
  }
  return out;
}

export async function collectFleet(slugs) {
  const repos = [];
  const errors = [];
  for (let i = 0; i < slugs.length; i += 12) {
    const batch = slugs.slice(i, i + 12);
    const q = `query { ${batch.map((s, k) => { const [o, n] = s.split('/'); return `r${k}: repository(owner:${JSON.stringify(o)}, name:${JSON.stringify(n)}) { ...F }`; }).join('\n')} }\n${FRAG}`;
    try {
      const data = await graphql(q);
      for (const v of Object.values(data)) { const s = shapeRepo(v); if (s) repos.push(s); }
    } catch (e) { errors.push(e.message); }
  }
  // Actions: only where workflows exist; one REST call each.
  await pmap(repos.filter((r) => r.workflows.length && !r.archived), 3, async (r) => {
    const res = await runDetailed('gh', ['api', `repos/${r.slug}/actions/runs?per_page=30`], { timeout: 30000 });
    if (!res.ok) return;
    try { r.actions = shapeRuns(JSON.parse(res.out).workflow_runs || []); } catch { /* ignore */ }
  });
  return { ok: repos.length > 0 || !slugs.length, reason: errors.join('; ') || undefined, repos };
}
