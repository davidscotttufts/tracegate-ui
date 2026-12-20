// Send a note to an agent over tracegate-ci's release bus, on the user's click. Off unless the config
// says "allowSend": true. This program never writes to the bus itself: it hands the note to
// `tracegate bus note`, which refuses anything shaped like a secret and writes create-only.
// A note asks or tells; it never approves (approval comes from the user in the session that acts).
import { randomBytes } from 'node:crypto';
import { runDetailed } from './util.mjs';
import { tracegateCommand } from './tracegate.mjs';

export const MAX_NOTE = 1900;

/** Validate a send request. Returns { ok, error, note }. Pure, so it is tested. */
export function checkNote(body, { knownRecipients = [] } = {}) {
  const to = String(body?.to || '').trim();
  const re = String(body?.re || '').trim();
  const text = String(body?.text || '').trim();
  if (!to || !re || !text) return { ok: false, error: 'a note needs a recipient, a subject and a text' };
  if (!/^[\w.@*:-]{1,80}$/.test(to)) return { ok: false, error: 'recipient name has characters the bus does not use' };
  if (to !== '*' && knownRecipients.length && !knownRecipients.includes(to) && !knownRecipients.includes(to.split('@')[0])) return { ok: false, error: `no agent called ${to} is on the floor` };
  if (!/^[\w./#:@ -]{1,120}$/.test(re)) return { ok: false, error: 'subject has characters the bus does not use' };
  if (text.length > MAX_NOTE) return { ok: false, error: `the note is ${text.length} characters; the bus takes ${MAX_NOTE}. Link instead of pasting.` };
  return { ok: true, note: { to, re, text } };
}

/** Requests must come from the page itself: same host, same origin, JSON, and the per-boot token. */
export function createGuard(port) {
  const token = randomBytes(16).toString('hex');
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return {
    token,
    hostOk: (req) => hosts.has(req.headers.host || ''),
    allows(req) {
      if (!hosts.has(req.headers.host || '')) return 'wrong host';
      const origin = req.headers.origin;
      if (!origin || !hosts.has(origin.replace(/^https?:\/\//, ''))) return 'wrong origin';
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) return 'json only';
      if (req.headers['x-tracegate-ui-token'] !== token) return 'bad token';
      return null;
    },
  };
}

/** Post the note with `tracegate bus note`, from a project whose tracegate.config.json names the bus. */
export async function sendNote({ root, config = {}, note, dryRun = false }) {
  const [cmd, pre] = tracegateCommand(config);
  const text = `${note.re}: ${note.text}`;
  const args = [...pre, 'bus', 'note', '--to', note.to, '--text', text];
  if (dryRun) return { ok: true, dryRun: true, command: [cmd, ...args.slice(0, -1), '<text>'].join(' ') };
  if (!root) return { ok: false, message: 'no project with a bus configured' };
  const r = await runDetailed(cmd, args, { cwd: root, timeout: 30000 });
  const out = (r.out || '').trim().split('\n').pop() || (r.err || '').trim();
  return { ok: /note sent/.test(out), message: out || 'no answer from tracegate' };
}
