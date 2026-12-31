// Where a pull request lives: GitHub (the built-in feed) or another forge a plugin reads, such as GitLab.
// Every PR and repo in the snapshot carries `provider` ('github' when absent) and, off github.com, `host`.
// The page and the collector share this file, so a brief, a command and a link always name the right tool.

export const providerOf = (x) => x?.provider || 'github';
export const isGitlab = (x) => providerOf(x) === 'gitlab';

/** "GitHub", "GitLab": for "Open on …" links and feed hints. */
export function forgeName(x) {
  const p = providerOf(x);
  return p === 'github' ? 'GitHub' : p === 'gitlab' ? 'GitLab' : p.charAt(0).toUpperCase() + p.slice(1);
}

/** A repo's short name. GitLab projects can sit in nested groups ("group/sub/project"): the last part. */
export const repoName = (slug) => String(slug || '').split('/').filter(Boolean).pop() || '';

// What `glab -R` takes: the project path on gitlab.com, the full URL on a self-hosted server.
const glabRepo = (x) => (x.host && x.host !== 'gitlab.com' ? `https://${x.host}/${x.repo || x.slug}` : x.repo || x.slug);
const q = (s) => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;

/** The command that checks a PR out locally, with the CLI its forge uses. */
export function checkoutCmd(p) {
  if (!p) return null;
  if (isGitlab(p)) return `glab mr checkout ${p.number} -R ${glabRepo(p)}`;
  return providerOf(p) === 'github' ? `gh pr checkout ${p.number} -R ${p.repo}` : null;
}

/** The command that closes a PR with a comment saying why. `glab mr close` takes no comment, so note first. */
export function closeCmd(p, comment) {
  if (!p) return null;
  if (isGitlab(p)) return `glab mr note ${p.number} -R ${glabRepo(p)} -m ${q(comment)} && glab mr close ${p.number} -R ${glabRepo(p)}`;
  return providerOf(p) === 'github' ? `gh pr close ${p.number} -R ${p.repo} --comment ${q(comment)}` : null;
}

/** The repo's own page. Only for a slug that looks like one, never anything a feed made up. */
export function repoUrl(r) {
  const slug = r?.slug;
  if (!slug || !/^[\w.-]+(\/[\w.-]+)+$/.test(slug)) return null;
  if (isGitlab(r)) return /^[\w.-]+(:\d{1,5})?$/.test(r.host || 'gitlab.com') ? `https://${r.host || 'gitlab.com'}/${slug}` : null;
  return providerOf(r) === 'github' && slug.split('/').length === 2 ? `https://github.com/${slug}` : null;
}

/** How to get a forge's feed back when it is offline. */
export function authHint(provider) {
  if (provider === 'github') return 'Run `gh auth status` and `gh auth login` if needed.';
  if (provider === 'gitlab') return 'Run `glab auth status` (or set GITLAB_TOKEN in the environment Tracegate UI starts from).';
  return '';
}
