// Shared colours and small helpers.
export const C = {
  amber: 0xf5b324, teal: 0x2ec4b6, green: 0x4ade80, red: 0xff4d4f, purple: 0xb37cff, blue: 0x5aa9ff, grey: 0x6b7280,
  floor: 0x1a1f28, hall: 0x222833, line: 0x3a4352, white: 0xe7eaf0,
};
export const VENDOR = { claude: 0xf5b324, devin: 0x2ec4b6, codex: 0x4ade80, jules: 0xb37cff };
export const STATE_COLOR = { working: 0x4ade80, thinking: 0x5aa9ff, idle: 0x8a93a3, shell: 0x5b6270, stalled: 0xf5b324, remote: 0x2ec4b6, offline: 0x3a404c };
export const HEALTH_COLOR = { ok: 0x4ade80, red: 0xff4d4f, conflict: 0xb37cff, lost: 0xff4d4f, unattended: 0x8a6d3b, draft: 0x6b7280, pending: 0xf5b324 };
export const DOC_COLOR = { draft: 0x7b8494, proposed: 0x5aa9ff, active: 0x2ec4b6, 'in-progress': 0xb37cff, blocked: 0xff4d4f, accepted: 0x4ade80, implemented: 0x3fbf6f, superseded: 0x555b66, rejected: 0x555b66, other: 0x7b8494, unknown: 0x7b8494 };
export const CHANNEL_COLOR = { peer: 0xf5b324, bus: 0x2ec4b6, queue: 0xb37cff, commit: 0x5aa9ff, merge: 0x4ade80 };

const REPO_HUES = [0x5aa9ff, 0xf28c38, 0x4ade80, 0xe05bd0, 0x2ec4b6, 0xf5d142, 0x9b7bff, 0xff6b6b, 0x7dd3fc, 0xa3e635, 0xfb923c, 0xc084fc];
export function repoColor(id) {
  let h = 0;
  for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return REPO_HUES[h % REPO_HUES.length];
}
export const hex = (n) => `#${n.toString(16).padStart(6, '0')}`;

export function ago(ms) {
  if (!ms) return '—';
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return `${Math.round(s)}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
export const hhmm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
