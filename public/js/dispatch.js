// Copy a task, or send it as a bus note after the user reads it. Sending only happens from the
// dialog's own Send button: the recipient, subject and exact text are on screen and editable first.
import { R } from './names.js';
import { MAX_BUS, recipientOptions, relayHeader } from './fixit.js';
import { postWithToken } from './token.js';
const escAttr = (x) => String(x).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (s) => document.querySelector(s);

export function createDispatch({ toast }) {
  let cfg = { send: { enabled: false, reason: 'loading…' } };
  let mode = 'live';
  const dlg = $('#send-dialog');
  const to = $('#send-to'), re = $('#send-re'), text = $('#send-text'), count = $('#send-count'), go = $('#send-go'), why = $('#send-why');

  async function configure(m) {
    mode = m;
    if (m === 'demo') { cfg = { send: { enabled: false, reason: 'demo floor: these agents are not real' } }; return; }
    cfg = await fetch('/api/config').then((r) => r.json()).catch(() => ({ send: { enabled: false, reason: 'no tracegate-ui server' } }));
  }

  // Every call that needs the token goes through here: a server restarted since this tab loaded
  // has a new token, so a stale one is fetched again once instead of failing until a reload.
  const post = (url, body) => postWithToken(url, body, { getToken: () => cfg.token, reload: () => configure(mode) });

  function blocked() {
    if (!cfg.send?.enabled) return cfg.send?.reason || 'sending is unavailable';
    if (R.on) return 'privacy mode is on: turn it off (P) to send';
    return null;
  }

  async function copy(value, what) {
    try { await navigator.clipboard.writeText(value); toast(`Copied ${what}`, 'good'); return true; }
    catch {
      // Clipboard API needs focus/permission; fall back to a hidden textarea.
      const ta = Object.assign(document.createElement('textarea'), { value });
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy'); ta.remove();
      toast(ok ? `Copied ${what}` : 'The browser blocked the clipboard', ok ? 'good' : '');
      return ok;
    }
  }

  // Where the note really goes: straight to the agent, or via its machine's release manager.
  let people = [];
  function route() {
    const a = people.find((x) => x.name === to.value);
    if (!a || to.value === '*') return { to: to.value, header: '', html: to.value === '*' ? 'To everyone on the bus.' : '' };
    if (a.isRM) return { to: a.rmAddress || a.name, header: '', html: a.listening ? `Straight to <b>${escAttr(R.agent(a.name))}</b>, the release manager on ${escAttr(R.host(a.machine))}. <span class="ok">● Listening</span>: the note wakes it within seconds.` : `Straight to <b>${escAttr(R.agent(a.name))}</b>: it is the release manager on ${escAttr(R.host(a.machine))}. It isn't listening, so it reads the note when it next checks the bus.` };
    if (a.listening) return { to: a.name, header: '', html: `Straight to <b>${escAttr(R.agent(a.name))}</b>. <span class="ok">● Listening</span> on the bus itself: the note wakes it within seconds.` };
    if (!a.via) return { to: a.name, header: '', warn: true, html: `Straight to <b>${escAttr(R.agent(a.name))}</b> on the bus. A session reads the bus only if something there watches it for notes, so <b>Copy instead</b> and paste it into that session if it is urgent.` };
    return { to: a.via.name, header: relayHeader({ agent: a.name, machine: a.machine, from: cfg.send?.from || 'tracegate-ui' }),
      warn: !a.via.listening,
      html: a.via.listening
        ? `Via the release manager on ${escAttr(R.host(a.machine))} (${escAttr(a.via.how)}). <span class="ok">● Listening</span>: it wakes on the note and relays it to <b>${escAttr(R.agent(a.name))}</b> by SendMessage, which wakes that session.`
        : `Via <b>${escAttr(R.agent(a.via.name))}</b>, the release manager on ${escAttr(R.host(a.machine))} (${escAttr(a.via.how)}). <b>It isn't listening</b>, so the relay waits until it checks the bus. <b>Copy instead</b> if it's urgent.` };
  }
  function update() {
    const r = route();
    $('#send-route').innerHTML = r.html;
    $('#send-route').classList.toggle('warn', !!r.warn);
    const room = MAX_BUS - r.header.length;
    const n = text.value.trim().length;
    count.textContent = `${n} / ${room}`;
    count.classList.toggle('over', n > room);
    const b = blocked();
    why.textContent = b || '';
    go.disabled = !!b || !to.value || !re.value.trim() || !n || n > room;
  }

  function open(task, list, preferred) {
    people = list;
    to.innerHTML = `${recipientOptions(list, { esc: escAttr, host: (h) => R.host(h), agent: (n) => R.agent(n) })}<option value="*">* everyone on the bus (every machine)</option>`;
    to.value = preferred && list.some((a) => a.name === preferred) ? preferred : list[0]?.name || '*';
    re.value = task.re;
    text.value = R.on ? R.text(task.text) : task.text;
    $('#send-from').textContent = cfg.send?.from || 'tracegate-ui';
    dlg.hidden = false;
    update();
    text.focus();
  }
  const close = () => { dlg.hidden = true; };
  function sendBody() {
    const r = route();
    const subject = re.value.trim();
    return {
      to: r.to,
      re: r.header ? `relay ${to.value}: ${subject}`.slice(0, 120) : subject,
      text: r.header + text.value.trim(),
      dryRun: new URLSearchParams(location.search).has('dryrun'),
    };
  }

  [to, re, text].forEach((el) => el.addEventListener('input', update));
  $('#send-cancel').addEventListener('click', close);
  $('#send-copy').addEventListener('click', () => copy(text.value, 'the note'));
  dlg.addEventListener('click', (e) => { if (e.target === dlg) close(); });
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } });
  go.addEventListener('click', async () => {
    if (blocked()) return update();
    go.disabled = true;
    go.textContent = 'Sending…';
    const r = await post('/api/send', sendBody());
    go.textContent = 'Send on the bus';
    if (r.ok) {
      close();
      const via = route();
      toast(r.dryRun ? `Dry run: ${r.command}` : via.header ? `Sent to ${R.agent(via.to)}, the release manager, to relay to ${R.agent(to.value)}.` : `Sent to ${R.agent(to.value)} on the bus.`, 'good');
    }
    else { why.textContent = r.error || r.message || 'not sent'; go.disabled = false; }
  });

  // Ask the server to re-run one feed now. Same per-boot token as sending.
  async function refresh(feed) {
    if (mode === 'demo') return { ok: false, error: 'demo floor' };
    return post(`/api/refresh?feed=${encodeURIComponent(feed)}`, {});
  }

  // Pool settings (which device deploys which project). Same token; its own switch on the server.
  function settings() {
    if (mode === 'demo') return { enabled: false, reason: 'demo floor: this pool is not real' };
    if (R.on) return { enabled: false, reason: 'privacy mode is on: turn it off (P) to change settings' };
    return cfg.settings || { enabled: false, reason: 'this tracegate-ui server has no settings endpoint' };
  }
  async function deployTarget(body) {
    if (!settings().enabled) return { ok: false, error: settings().reason };
    return post('/api/deploy-target', body);
  }

  // Signing approvals and policies: its own switch, off unless the server's config turns it on.
  function signing() {
    if (mode === 'demo') return { enabled: false, reason: 'demo floor: this pool is not real' };
    if (R.on) return { enabled: false, reason: 'privacy mode is on: turn it off (P) to sign' };
    return cfg.signing || { enabled: false, reason: 'this tracegate-ui server cannot sign' };
  }
  async function deployAction(body) {
    const st = ['approve', 'policy', 'cosign'].includes(body.kind) ? signing() : settings();
    if (!st.enabled) return { ok: false, error: st.reason };
    return post('/api/deploy-action', body);
  }
  const deployTip = (project) => post('/api/deploy-tip', { project });

  return { configure, copy, open, blocked, refresh, settings, signing, deployTarget, deployAction, deployTip, post, get mode() { return mode; }, get token() { return cfg.token || ''; } };
}
