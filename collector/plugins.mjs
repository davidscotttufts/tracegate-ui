// Plugins: your own feeds, without forking. The config's "plugins" lists module paths (relative to
// the config file). Each module's default export is `setup(api)`, called once at start:
//
//   export default function setup(api) {
//     api.addFeed('builds', { every: 30000, label: 'Build farm' }, async () => {
//       api.data.queue = { log: [], slots: [] };   // fill a part of the collector's data
//       return { ok: true };                       // or { ok: false, reason } when offline
//     });
//     api.decorate((snap, { data, config, host }) => { snap.machines.push(...); });
//   }
//
// api: { host, data, config, repoRoots(), rootOf(dir), addFeed(name, { every, label }, fn), decorate(fn),
//        builtin(name), setSender(fn, { label }) }: builtin returns the built-in feed a plugin replaces, so it
//        can extend it; setSender replaces how the page's notes are sent (fn({ note, dryRun })).
// A feed named like a built-in one ("bus") replaces it. Plugins run with this program's rights on your
// machine: load only code you trust.
//
// A bare name ("gitlab") is a plugin that ships with Tracegate UI, in its plugins/ folder.
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const BUNDLED_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins');

/** Where a "plugins" entry points: a bundled plugin by bare name, else a path relative to the config. */
export function resolvePlugin(spec, baseDir = process.cwd()) {
  const s = String(spec);
  if (/^[a-z][a-z0-9-]*$/.test(s) && existsSync(path.join(BUNDLED_DIR, `${s}.mjs`))) return path.join(BUNDLED_DIR, `${s}.mjs`);
  return path.isAbsolute(s) ? s : path.resolve(baseDir, s);
}

export async function loadPlugins(list = [], baseDir = process.cwd()) {
  const out = [];
  for (const spec of list) {
    const name = path.basename(String(spec)).replace(/\.m?js$/, '');
    try {
      const file = resolvePlugin(spec, baseDir);
      const mod = await import(pathToFileURL(file).href);
      const setup = mod.default || mod.setup;
      if (typeof setup !== 'function') throw new Error('no default export setup(api)');
      out.push({ name, setup });
    } catch (e) {
      out.push({ name, error: String(e.message).slice(0, 160) });
    }
  }
  return out;
}
