// Privacy mode for screen recordings: every repo, agent and machine gets a stable codename and free
// text (tool summaries, PR titles, notes) is masked. Toggle with P. The live data never leaves the
// machine either way; this is for the video, the screenshot, the LinkedIn post.
const ADJ = ['amber', 'brisk', 'cobalt', 'dusty', 'ember', 'frost', 'gilded', 'hollow', 'iron', 'jade', 'keen', 'lunar', 'mossy', 'nimble', 'onyx', 'polar', 'quiet', 'rusty', 'solar', 'tidal', 'umber', 'vivid', 'woven', 'zesty'];
const NOUN = ['anvil', 'beacon', 'crane', 'dynamo', 'engine', 'forge', 'gantry', 'hopper', 'ingot', 'jig', 'kiln', 'lathe', 'mill', 'nozzle', 'oven', 'piston', 'quarry', 'rivet', 'spindle', 'turbine', 'valve', 'winch'];

function h(s) { let x = 2166136261; for (const c of String(s)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; }
function code(s, kind) {
  const n = h(`${kind}:${s}`);
  return `${ADJ[n % ADJ.length]}-${NOUN[(n >>> 8) % NOUN.length]}`;
}

export const R = {
  on: false,
  host(s) { return R.on ? `Machine ${String.fromCharCode(65 + (h(s) % 26))}` : s; },
  repo(s) { return R.on ? code(s, 'repo') : s; },
  agent(s) {
    if (!R.on) return s;
    if (/^(devin|codex|jules)$/i.test(s)) return s; // vendors are fine to show
    const m = /-(\w{1,3})$/.exec(s);
    return `${code(s.replace(/-\w{1,3}$/, ''), 'repo')}${m ? '-' + m[1] : ''}`;
  },
  text(s) {
    if (!R.on || !s) return s || '';
    // Keep the shape (tool verbs, PR numbers) and drop the content.
    return String(s).replace(/[A-Za-z][\w./@:-]{2,}/g, (w) => (/^(Bash|Read|Edit|Write|Grep|Glob|Agent|SendMessage|Skill|WebSearch|WebFetch|merged|GREEN|RED|READY|DONE|VERIFIED|BLOCKED)$/.test(w) ? w : '•'.repeat(Math.min(6, w.length)))).slice(0, 90);
  },
};
