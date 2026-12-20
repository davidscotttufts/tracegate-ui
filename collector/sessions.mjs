// Live Claude Code sessions on this machine: who exists, what each is doing right now, which
// subagents it has running, and who it is messaging. Reads only the TAIL of each transcript, and
// only when the file changed: release-manager transcripts run to hundreds of MB.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readJson, readTail, statOrNull, pidAlive, clip, HOUR, MIN } from './util.mjs';

const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const SESSIONS_DIR = path.join(CLAUDE, 'sessions');
const PROJECTS_DIR = path.join(CLAUDE, 'projects');
const TAIL_BYTES = 1_200_000;
const SUB_TAIL_BYTES = 160_000;

const transcriptCache = new Map(); // file -> { mtimeMs, size, parsed }

/** Turn a tool_use block into a one-line, human summary. */
export function summarizeTool(name, input = {}) {
  const base = (p) => (p ? path.basename(String(p)) : '');
  switch (name) {
    case 'Bash': return clip(input.description || input.command, 90);
    case 'Read': return base(input.file_path);
    case 'Edit': case 'MultiEdit': case 'Write': case 'NotebookEdit': return base(input.file_path || input.notebook_path);
    case 'Grep': return clip(`/${input.pattern}/`, 60);
    case 'Glob': return clip(input.pattern, 60);
    case 'Agent': case 'Task': return clip(input.description || input.prompt, 80);
    case 'SendMessage': return clip(`→ ${input.to}: ${input.summary || input.message || ''}`, 100);
    case 'Skill': return clip(input.skill, 60);
    case 'WebSearch': return clip(input.query, 80);
    case 'WebFetch': return clip(input.url, 80);
    case 'TodoWrite': return 'updating plan';
    default:
      if (input.file_path) return base(input.file_path);
      if (input.title || input.description) return clip(input.title || input.description, 80);
      if (name.startsWith('mcp__')) return clip(name.split('__').slice(2).join(' '), 60);
      return clip(JSON.stringify(input), 60);
  }
}

/** Classify a tool into a factory "verb": what the robot is physically doing. */
export function toolVerb(name) {
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) return 'build';
  if (/^(Read|Grep|Glob)$/.test(name)) return 'inspect';
  if (name === 'Bash') return 'operate';
  if (name === 'Agent' || name === 'Task') return 'delegate';
  if (name === 'SendMessage') return 'talk';
  if (/^Web/.test(name)) return 'research';
  if (name.startsWith('mcp__')) return 'connect';
  return 'think';
}

function parseTranscript(text) {
  const tools = [];
  const messages = [];
  const prLinks = new Map();
  let title = null;
  let lastAt = null;
  let lastAssistantAt = null;
  let lastUserAt = null;
  let pendingBg = 0;
  let context = null;
  let branch = null;
  let releaseManager = false;
  for (const line of text.split('\n')) {
    if (!line || line[0] !== '{') continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    const at = e.timestamp ? Date.parse(e.timestamp) : null;
    if (at) lastAt = Math.max(lastAt || 0, at);
    if (e.type === 'ai-title' && e.aiTitle) title = e.aiTitle;
    if (e.type === 'custom-title' && e.customTitle) title = e.customTitle;
    if (e.type === 'pr-link' && e.prNumber) prLinks.set(`${e.prRepository}#${e.prNumber}`, { repo: e.prRepository, number: e.prNumber, url: e.prUrl, at });
    if (e.type === 'user' && at && !e.isSidechain) lastUserAt = at;
    if (e.gitBranch) branch = e.gitBranch;
    // A session that ran /release-manager (typed, or as a Skill call) is this machine's relay for bus notes.
    if (!releaseManager && line.includes('release-manager') && (/<command-name>\/?release-manager<\/command-name>/.test(line) || /"skill":"release-manager"/.test(line))) releaseManager = true;
    // A turn that ends with background agents still running is waiting on them, not stuck.
    if (e.type === 'system' && e.subtype === 'turn_duration') pendingBg = e.pendingBackgroundAgentCount || 0;
    if (e.type !== 'assistant' || !at) continue;
    const u = e.message?.usage;
    if (u && !e.isSidechain) context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    lastAssistantAt = at;
    const content = e.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b.type !== 'tool_use') continue;
      const name = b.name;
      tools.push({ at, name, verb: toolVerb(name), summary: summarizeTool(name, b.input) });
      if (name === 'SendMessage' && b.input?.to) {
        messages.push({ at, to: String(b.input.to), summary: clip(b.input.summary || b.input.message, 140) });
      }
    }
  }
  return { tools, messages, prLinks: [...prLinks.values()], title, lastAt, lastAssistantAt, lastUserAt, pendingBg, context, branch, releaseManager };
}

async function parseCached(file, bytes) {
  const st = await statOrNull(file);
  if (!st) return null;
  const hit = transcriptCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return { ...hit.parsed, mtimeMs: st.mtimeMs };
  const parsed = parseTranscript(await readTail(file, bytes));
  // Keep the title sticky: it can scroll out of the tail.
  if (!parsed.title && hit?.parsed.title) parsed.title = hit.parsed.title;
  if (hit?.parsed.releaseManager) parsed.releaseManager = true; // sticky too
  transcriptCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, parsed });
  return { ...parsed, mtimeMs: st.mtimeMs };
}

let projectDirs = null;
async function findTranscript(cwd, sessionId) {
  const slug = cwd.replace(/[^A-Za-z0-9]/g, '-');
  const direct = path.join(PROJECTS_DIR, slug, `${sessionId}.jsonl`);
  if (await statOrNull(direct)) return direct;
  projectDirs ??= await readdir(PROJECTS_DIR).catch(() => []);
  for (const d of projectDirs) {
    const p = path.join(PROJECTS_DIR, d, `${sessionId}.jsonl`);
    if (await statOrNull(p)) return p;
  }
  return null;
}

async function collectSubagents(transcript, parentName) {
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  const names = await readdir(dir).catch(() => []);
  const metas = names.filter((n) => n.endsWith('.meta.json'));
  const out = [];
  const cutoff = Date.now() - 6 * HOUR;
  for (const m of metas) {
    const id = m.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
    const jsonl = path.join(dir, `agent-${id}.jsonl`);
    const st = await statOrNull(jsonl);
    if (!st || st.mtimeMs < cutoff) continue;
    const meta = await readJson(path.join(dir, m));
    if (!meta) continue;
    const tail = await parseCached(jsonl, SUB_TAIL_BYTES);
    const last = tail?.tools.at(-1) || null;
    const quietMin = (Date.now() - st.mtimeMs) / MIN;
    out.push({
      id,
      parent: parentName,
      type: meta.agentType || 'agent',
      description: clip(meta.description, 100),
      worktreePath: meta.worktreePath || null,
      branch: meta.worktreeBranch || null,
      background: meta.requestShape === 'background',
      finished: !!meta.finished || quietMin > 30,
      lastAt: st.mtimeMs,
      toolCount: tail?.tools.length || 0,
      lastTool: last,
      recentTools: (tail?.tools || []).slice(-6),
    });
  }
  return out.sort((a, b) => b.lastAt - a.lastAt).slice(0, 24);
}

/**
 * @returns {Promise<{ sessions: object[], messages: object[], ok: boolean, reason?: string }>}
 */
export async function collectSessions({ host }) {
  const files = (await readdir(SESSIONS_DIR).catch(() => null));
  if (!files) return { ok: false, reason: `no ${SESSIONS_DIR}`, sessions: [], messages: [] };
  const sessions = [];
  const messages = [];
  for (const f of files.filter((f) => f.endsWith('.json'))) {
    const s = await readJson(path.join(SESSIONS_DIR, f));
    if (!s?.pid || !s.sessionId) continue;
    const alive = pidAlive(s.pid);
    if (!alive) continue;
    const name = s.name || `session-${String(s.sessionId).slice(0, 6)}`;
    const transcript = await findTranscript(s.cwd, s.sessionId);
    const t = transcript ? await parseCached(transcript, TAIL_BYTES) : null;
    const subagents = transcript ? await collectSubagents(transcript, name) : [];
    const lastActivity = t?.mtimeMs || s.updatedAt || s.startedAt;
    const recentTools = (t?.tools || []).slice(-12);
    const toolMix = {};
    for (const x of (t?.tools || []).filter((x) => x.at > Date.now() - HOUR)) toolMix[x.verb] = (toolMix[x.verb] || 0) + 1;
    const quietMin = (Date.now() - lastActivity) / MIN;
    let state = s.status === 'busy' ? (quietMin < 3 ? 'working' : 'thinking') : s.status === 'shell' ? 'shell' : 'idle';
    const runningSubs = subagents.filter((x) => !x.finished).length;
    const waitingOnBg = (t?.pendingBg || 0) > 0 || runningSubs > 0;
    if (s.status === 'busy' && quietMin > 25) state = waitingOnBg && quietMin < 120 ? 'thinking' : 'stalled';
    sessions.push({
      id: s.sessionId,
      name,
      pid: s.pid,
      host,
      kind: s.kind || 'interactive',
      vendor: 'claude',
      status: s.status || 'unknown',
      state,
      cwd: s.cwd,
      title: t?.title || null,
      releaseManager: !!t?.releaseManager,
      version: s.version || null,
      startedAt: s.startedAt || null,
      lastActivity,
      lastTool: recentTools.at(-1) || null,
      recentTools,
      toolMix,
      subagents,
      prLinks: (t?.prLinks || []).slice(-12),
      pendingBg: t?.pendingBg || 0,
      context: t?.context || null,
      branch: t?.branch || null,
    });
    for (const m of t?.messages || []) {
      if (m.at < Date.now() - 12 * HOUR) continue;
      messages.push({ id: `${s.sessionId}:${m.at}:${m.to}`, at: m.at, from: name, to: m.to, summary: m.summary, channel: 'peer', host });
    }
  }
  // Peer messages are often addressed to a socket ("uds:/tmp/cc-socks/3247.sock"): name it.
  const byPid = new Map(sessions.map((x) => [String(x.pid), x.name]));
  for (const m of messages) {
    const sock = /cc-socks\/(\d+)\.sock/.exec(m.to);
    if (sock) m.to = byPid.get(sock[1]) || `pid ${sock[1]}`;
    m.to = m.to.replace(/^name:/, '');
  }
  sessions.sort((a, b) => a.name.localeCompare(b.name));
  messages.sort((a, b) => a.at - b.at);
  return { ok: true, sessions, messages };
}
