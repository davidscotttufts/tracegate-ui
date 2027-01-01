// The page's per-boot token, kept current. The server makes a new token every time it starts, so a tab
// that was open across a restart holds a dead one: every Send, Refresh, deploy setting and diff came back
// "refused: bad token" until the tab was reloaded. postWithToken fetches the token again once and retries.
// No DOM here, so it is tested on its own (test/collector.test.mjs).

const STALE = /bad token/;

/**
 * POST `body` as JSON to `url` with the current token. On a 403 that says the token is stale, call
 * `reload()` (which fetches /api/config again) and try once more. Resolves the server's JSON, or
 * { ok: false, error } when the request or its answer fails.
 */
export async function postWithToken(url, body, { getToken, reload, fetchImpl = fetch }) {
  const once = async () => {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tracegate-ui-token': getToken() || '' },
      body: JSON.stringify(body ?? {}),
    });
    const json = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
    return { status: res.status, json };
  };
  try {
    let r = await once();
    if (r.status === 403 && STALE.test(r.json?.error || '')) {
      await reload();
      r = await once();
    }
    return r.json;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
