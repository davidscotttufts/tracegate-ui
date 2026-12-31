// Is finished work getting out? Per repo: what is ready to merge, how long it has waited, when something
// last merged, and the likeliest reason nothing is moving. Pure, so the rules are tested without GitHub.
import { HOUR, MIN } from './util.mjs';

/**
 * Finished and only waiting for whoever merges. A repo's proof can be its CI checks or its own local gates
 * (`local/review` and the like): many repos run no hosted CI at all, and counting only CI hid all their
 * ready work. Something must have passed, and nothing may have failed or still be running.
 */
export function isReady(p) {
  if (p.draft || p.mergeable === 'CONFLICTING') return false;
  const gates = Object.values(p.gates || {});
  if (p.ci === 'fail' || p.ci === 'pending' || gates.some((g) => g !== 'pass')) return false;
  return p.ci === 'pass' || gates.length > 0;
}

const span = (ms) => (ms >= 48 * HOUR ? `${Math.round(ms / (24 * HOUR))} days` : ms >= 2 * HOUR ? `${Math.round(ms / HOUR)} h` : `${Math.max(1, Math.round(ms / MIN))} min`);
const nums = (list) => list.slice(0, 4).map((n) => `#${n}`).join(' ') + (list.length > 4 ? ` +${list.length - 4}` : '');

/** Why nothing is merging, from the gate runs that carried this repo's PRs: the newest facts, plainly. */
function whyStuck(runs, now, nameOf) {
  const running = runs.filter((r) => r.state === 'running').at(-1);
  if (running) {
    const fell = running.fallback ? ` (the shared gate machine turned it away: ${running.fallback})` : '';
    return `A gate for ${nums(running.prs)} has been running on ${running.remote ? `the shared gate machine (sent from ${nameOf(running.host)})` : nameOf(running.host)} for ${span(now - running.startedAt)}${fell}.`;
  }
  const last = runs.at(-1);
  if (!last) return 'No gate or merge train for this repo has been seen on the release bus.';
  const when = `${span(now - (last.endedAt || last.startedAt))} ago`;
  const what = last.state === 'red' ? `went red${last.red?.length ? ` on ${nums(last.red)}` : ''}` : last.state === 'stopped' ? 'was stopped' : last.state === 'lost' ? 'never reported a result' : 'finished';
  return `No gate is running. The last one (${nums(last.prs)} on ${nameOf(last.host)}) ${what} ${when}${last.fallback ? `, after the shared gate machine turned it away: ${last.fallback}` : ''}.`;
}

/**
 * One row per repo with open or recently merged PRs, worst first.
 *   stalled  finished PRs have waited `stallHours` and nothing has merged in that time
 *   moving   something merged recently, or the finished work is still fresh
 *   clear    nothing is waiting to merge
 */
export function deliveryOf({ prs = [], github = [], runs = [], now = Date.now(), stallHours = 3, busOk = true, nameOf = (h) => h || '?' }) {
  const rows = [];
  for (const g of github) {
    const mine = prs.filter((p) => p.repo === g.slug);
    const ready = mine.filter((p) => p.ready).sort((a, b) => a.updatedAt - b.updatedAt);
    const drafts = mine.filter((p) => p.draft).length;
    const blocked = mine.length - ready.length - drafts;
    const lastMergeAt = Math.max(g.lastMergedAt || 0, ...(g.merged || []).map((m) => m.mergedAt || 0)) || null;
    if (!mine.length && !lastMergeAt) continue;
    const waitMs = ready.length ? now - ready[0].updatedAt : 0;
    // Both must be old: a repo that rarely merges is not stalled the minute one PR turns green.
    const stalledMs = Math.min(waitMs, lastMergeAt ? now - lastMergeAt : waitMs);
    const stalled = ready.length > 0 && !g.error && stalledMs >= stallHours * HOUR;
    const mineRuns = runs.filter((r) => r.kind === 'gate' && (r.refs || []).some((x) => x.startsWith(`${g.slug}#`)));
    rows.push({
      slug: g.slug, state: g.error ? 'unknown' : stalled ? 'stalled' : ready.length ? 'moving' : 'clear',
      ready: ready.length, drafts, blocked, open: mine.length,
      merged24h: (g.merged || []).filter((m) => now - m.mergedAt < 24 * HOUR).length,
      lastMergeAt, oldestReadyAt: ready[0]?.updatedAt || null, stalledMs: stalled ? stalledMs : 0,
      next: ready.slice(0, 5).map((p) => p.id),
      // An unreadable bus is not a quiet one: do not say "no gate" when the gates cannot be seen.
      why: !ready.length ? null : busOk || mineRuns.length ? whyStuck(mineRuns, now, nameOf) : 'The release bus could not be read, so what the gates are doing is not known.',
    });
  }
  const rank = { stalled: 0, unknown: 1, moving: 2, clear: 3 };
  return rows.sort((a, b) => rank[a.state] - rank[b.state] || b.ready - a.ready || b.open - a.open);
}

export { span };
