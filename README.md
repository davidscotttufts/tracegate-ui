# Tracegate UI

**A live floor for your AI coding agents and their CI.** Walk-around 3D or a dashboard, of every agent you
run and every gate it waits on: Claude Code sessions and their subagents, the worktrees and branches they
build in, the PRs waiting on GitHub with their Actions checks, [tracegate-ci](https://github.com/davidscotttufts/tracegate-ci)
gates, its merge trains and release bus across your machines, the ADRs and RFCs being decided, and andon
lights for everything that needs a human.

Part of Tracegate: [tracegate-ci](https://github.com/davidscotttufts/tracegate-ci) runs the gates; this
is where you watch them.

![Tracegate UI in demo mode: machines as islands, the release gate as an airfield, PRs as bags](docs/media/demo.jpg)

[![The 45-second demo film: every agent, every gate](docs/media/demo-poster.jpg)](docs/media/demo.mp4)

The 45-second demo film (captioned; recorded in demo mode with synthetic data and codenames).

## Run it

```sh
npx tracegate-ui          # http://localhost:4777
# or from a checkout:
node server.mjs
```

No dependencies, no build. Node 20+ and `git`. Optional: `gh` (signed in) for PRs and GitHub Actions, and
`tracegate` (`npm i -g tracegate-ci`) for gates, the release bus and attestations. With none of them it
still shows your sessions and worktrees; `?demo` shows everything with a synthetic fleet.

- `http://localhost:4777/?demo`: a synthetic fleet, for a first look, demos and recordings.
- `?privacy`: codenames for every repo, agent and machine, and masked free text, for screen recordings.
- `?tour`: start the cinematic tour after load (good for a wall screen).
- `?replay`: start replaying the last day after load.
- `?walk`: start on foot.
- `?quality=low|high`: low drops antialiasing, shadows and bloom (automatic on small touch screens and low-memory devices).
- `?still`: no camera flights, orbits or strobes (also follows the OS *reduce motion* setting).

## Configuration

Everything has a default, so no config file is fine. When you want one, it is the first of
`$TRACEGATE_UI_CONFIG`, `./tracegate-ui.config.json` and `~/.config/tracegate-ui/config.json`
([example](tracegate-ui.config.example.json)):

| Key | Default | What it does |
|---|---|---|
| `devRoot` | `~/dev` | where your repositories live; the recently active ones (`repoActiveDays`) are found by themselves |
| `extraRepos`, `rfcRepos` | `[]` | repos (relative to `devRoot`) to include even when quiet |
| `maxRepos` | 16 | the most repos on the floor |
| `lostAfterHours` | 72 | when an untracked PR counts as lost |
| `readyWaitHours` | 4 | when a green, mergeable PR nobody has moved raises a "waiting to merge" alarm |
| `stallHours` | 3 | when a repo counts as stalled: finished PRs have waited this long and nothing has merged in that time |
| `fleetRepos` | `[]` | GitHub repos (`owner/name`) to watch without a checkout here |
| `family` | `null` | `{ "upstream": "org/platform", "members": ["org/product"] }`: products that carry a platform's `VERSION` |
| `repoAliases` | `{}` | what people call a repo in bus notes, to its name: `{ "web": "web-app" }` |
| `hosts.aliases` | `{}` | what bus notes call a machine, to its hostname. A network domain (`name.lan`) is dropped first; on macOS this machine's own name is its LocalHostName |
| `github.openLimit`, `github.mergedLimit` | 1000, 1000 | the most open PRs, and PRs merged in the last day, read per repo. A repo that reaches one is named in the GitHub feed's status |
| `tracegate` | `tracegate` | the tracegate CLI, or a path to its `cli.mjs` |
| `allowSend` | `false` | let the page post notes to agents on the release bus (below) |
| `allowSettings` | same as `allowSend` | let the page change pool settings: which device deploys which project (below) |
| `allowSigning` | `false` | let the page sign deploy approvals and policies with this machine's SSH key (below). Never implied by the other switches |
| `signingKey` | tracegate-ci's default | the private key file to sign with, e.g. `~/.ssh/id_ed25519`. Load it into ssh-agent first |
| `plugins` | `[]` | your own feeds (below), or a bundled one by name: `["gitlab"]` |
| `providers.gitlab` | none | GitLab merge requests, with the bundled `gitlab` plugin: `{ "host", "projects", "openLimit", "mergedLimit", "detailLimit" }` ([GitLab](#gitlab)) |
| `port` | 4777 | also `PORT` |

## Is work getting out?

The dashboard opens with **Delivery**: for each repo, how many PRs are ready to merge, how long the oldest has
waited, when something last merged, and whether it has **stalled**. A stalled repo raises one critical alarm that
says why, from what the release bus last saw: a gate still running, a gate that went red, or no gate at all,
including when a shared gate machine turned the train away.

A PR is **ready** when it is not a draft, has no conflicts, and its CI checks or its local gates (commit statuses
named `local/...`, such as `local/review`) have passed with none failing or still running. A PR that nothing has
checked is not ready.

## Where the data comes from

Local first, read-only, and the server binds to `127.0.0.1` only (the snapshot holds transcript excerpts
and repo names). Nothing is sent anywhere except the GitHub and tracegate calls listed here, made with your
own `gh` login and tracegate config. No telemetry.

| Feed | Source | Cadence |
|---|---|---|
| Sessions | `~/.claude/sessions/*.json` + the **tail** of each transcript (`~/.claude/projects/**.jsonl`), subagent `meta.json` | 3 s |
| Git | `git worktree list`, `for-each-ref`, `log --since=24.hours`; dirty checks only for worktrees touched today | 30 s |
| GitHub PRs | one small GraphQL question per 12 repos: has anything changed? Then `gh pr list` (open + merged today, with the CI check rollup and mergeability), only for repos that changed, and for each repo at least every 10 min | 2 min |
| GitHub fleet | one batched GraphQL query per 12 repos: issues, releases, deployments, security alerts, `VERSION`, workflows; then GitHub Actions runs (failure streaks, runs stuck in the queue) | 10 min |
| Release bus | `tracegate bus status --json` in each project whose `tracegate.config.json` names a `bus` (`gs://…` or a shared directory) | 1 min |
| Tracegate fleet | `tracegate fleet status --json` (schema `tracegate.fleet/v1`): each project's lanes, misses, red runs, merge train (shown at the release gate) and the broker's tokens (shown as the heavy slot) | 2 min |
| Attestations | `tracegate verify origin/<default> --json`, and `git ls-remote origin refs/notes/tracegate` | 10 min |
| ADRs/RFCs | `docs/adr`, `RFCS/`, `docs/rfcs`: the `Status` line, plus one `git log` for last-touched | 10 min |

Each feed degrades on its own; the top bar shows which are live, cached or offline.

It keeps out of the way of the work it is watching. With no page open, every feed runs ten times less often, and
opening one catches up. When the machine's load passes four times its cores, every feed but the sessions runs four
times less often, and the dashboard says so. At most three network commands (`gh`, `tracegate`) run at once.

## Local and remote CI

- **Local gates.** tracegate-ci's gates, trains and broker on this machine come from `tracegate fleet status`.
- **Other machines.** Every machine that shares a tracegate bus shows up as its own island, with its leases
  (what it is gating, training or deploying) and its notes. The bus is tracegate-ci's own: advisory leases
  and create-only events in a bucket or a shared directory. Nothing here needs a cloud SDK: tracegate reads it.
- **GitHub Actions.** Each PR's check rollup, each repo's workflow failure streaks and runs stuck in the queue,
  deployments and security alerts, through `gh` (your login; no token is stored).
- **Attestations.** tracegate-ci can sign each gate result as a git note (`tracegate attest`) that travels with
  `git push`, so any CI can publish one. A repo's card says whether its default branch's head is attested,
  by which lanes, and signed or not.

- **GitLab.** Merge requests, their pipelines and approvals, from gitlab.com or your own GitLab, with the
  bundled `gitlab` plugin ([below](#gitlab)).

Other forges and CI providers come in as plugins: the GitLab one is the example to copy. Contributions welcome.

## GitLab

```json
"plugins": ["gitlab"],
"providers": { "gitlab": { "host": "gitlab.example.com", "projects": ["platform/backend/api"] } }
```

Each open merge request is a PR on the floor, beside GitHub's: its pipeline's jobs are its checks (a job
allowed to fail, and a manual job nobody has to press, count as neutral), a conflict is a conflict, its
approvals are its review, and its clone's worktrees and branches are matched to it. It raises the same
alarms (lost, red, conflicts, waiting to merge, nothing merging) and writes the same briefs, with `glab`
commands in place of `gh` ones.

| Key | Default | |
|---|---|---|
| `host` | `gitlab.com` | the GitLab server |
| `projects` | `[]` | project paths, nested groups and all. Clones under `devRoot` whose origin is on `host` are read too, so this can stay empty |
| `openLimit`, `mergedLimit` | 1000, 1000 | open MRs, and MRs merged in the last day, read per project |
| `detailLimit` | 100 | open MRs per project whose pipeline and approvals are read, newest first (three calls each; an unchanged MR is re-read every 10 minutes) |

Sign-in is never stored in the config (the plugin refuses a `token` there). With the `glab` CLI on `PATH`,
its own login is used (`glab auth login`, or `GITLAB_TOKEN`). Without it, Tracegate UI asks GitLab's REST
API directly with `GITLAB_TOKEN` from its environment (a `read_api` token is enough), or anonymously, which
sees only public projects.

Not there yet: the diff view (GitLab MRs open on GitLab), commit statuses posted by local gates, and a
mention of a nested project by its full path in bus notes (use its last part: `api#12`). The plugin is
tested against handwritten fixtures shaped from GitLab's API documentation
([`test/fixtures/gitlab`](test/fixtures/gitlab)), **not yet against a live GitLab server**: reports welcome.

## Plugins

A plugin is a module that adds a feed or replaces a built-in one, and may decorate each snapshot. For
another forge, start from [`plugins/gitlab.mjs`](plugins/gitlab.mjs): it reads the forge, shapes each merge
request like a GitHub PR record, and hands them to `api.setForge`.

```js
// my-builds.mjs, listed in the config as "plugins": ["./my-builds.mjs"]
export default function setup(api) {
  api.addFeed('builds', { every: 30000, label: 'Build farm' }, async () => {
    api.data.queue = { log: [], slots: [/* { id, num, kind, state, prs, ... } */] };
    return { ok: true };                    // or { ok: false, reason } when it is offline
  });
  api.decorate((snap) => { /* add machines, agents, alarms */ });
}
```

`api` gives:

| | |
|---|---|
| `host`, `data`, `config` | this machine, the collector's data (fill `data.queue`, `data.machine`, `data.bus`), and the whole config file, so a plugin's own settings live beside the core's |
| `repoRoots()`, `rootOf(dir)` | the repositories on the floor |
| `addFeed(name, { every, label }, fn)` | a feed of your own; a built-in name (`bus`, `git`, …) replaces that feed |
| `builtin(name)` | the built-in feed you are replacing, to call first and extend: a plugin can add a second bus without losing tracegate's |
| `decorate(fn)` | change each snapshot: agents that listen, who relays notes, extra machines or alarms |
| `setSender(fn, { label })` | how the page's notes are sent, when not with `tracegate bus note`: `fn({ note, dryRun })` |
| `setForge(provider, repos)` | pull requests from a forge other than GitHub: `repos` is `[{ slug, host, open, merged, lastMergedAt }]`, each PR shaped like GitHub's (`number`, `title`, `branch`, `base`, `author`, `createdAt`, `updatedAt`, `draft`, `mergeable`, `review`, `ci`, `checks`, `url`). Name your feed after the provider, so an offline feed is a warning with its sign-in hint, and a red gate is not called fixed while that forge cannot be read |

A plugin that fails to load shows as an offline feed, never stops the server. Plugins run with the
server's rights: load only code you trust.

What the floor shows from plugin data, when there is some: `data.queue` (`{ log, slots, coordinator }`)
fills the release gate and its ledger; `data.machine` (`{ heavy, waiting, recent, trainLocks, status }`)
replaces the broker as the heavy slot and adds each session's status file; `snap.releaseManagers` and
`snap.relays` (from `decorate`) route and track notes passed on by a machine's coordinator.

## Sending to agents

Off by default. With `"allowSend": true` and a project whose `tracegate.config.json` names a bus, the
**Send fix** and **Clear red gate** buttons post a note with `tracegate bus note`, which refuses anything
shaped like a secret. A note asks or tells; it never approves anything. Without sending, the same buttons
**copy** the brief so you can paste it into the session yourself.

The send endpoint takes only same-origin JSON with a per-boot token, and checks the `Host` header against
DNS rebinding.

## Which device deploys which project

Click the **control tower** (or open the release bus inspector): under **Deploy targets** each project
shows the devices allowed to deploy it, in order of preference, the device holding its `deployer:<project>`
role right now (and its epoch), and whether this machine may deploy it; the chips list the devices that run
gates. The same rows sit in the dashboard's Release queue card. It is read with `tracegate deploy-target
show --json` from the first project whose `tracegate.config.json` names a role store (`"roles": {"store":
…}`), and needs a tracegate-ci with the `deploy-target` command.

**Change…** opens an editor: tick the devices that may deploy (the first is preferred; ▲ moves one up) or
*any deploy-capable device*, give a reason, and save. The page sends it to `tracegate deploy-target set`,
which checks the devices against the pool, writes by compare-and-swap and records this machine and the
reason in the pool's audit trail. Any machine that can write the role store may change it; on this page
it needs `"allowSettings": true` (or `"allowSend": true`), the same-origin token, and privacy mode off.
A change never stops a running deploy: a device dropped from the list fails its next `role check`, so it
stops before its traffic shift, and a listed device can claim the role. Changing it is not an approval to
deploy. A device that still holds a role its target no longer allows shows as an alarm.

**Deploying from here.** Each project row also shows its deploy policy (`off`, `ask` or `auto`), who signed
it and who co-signed it, and any approvals not yet used (`tracegate deploy policy show --json` and
`tracegate deploy approvals --json`, tracegate-ci 0.18 or later).

- **Deploy on…** sends a deploy request to one of the devices the project's target allows (`tracegate
  deploy request <project> --to <device>`). It needs `allowSettings`. A request is never an approval: the
  device fetches the project's tip itself and deploys only under its own signed policy.
- **Approve tip…** shows the commit `git ls-remote origin HEAD` gives in the local checkout named like the
  project (or asks you to paste one), then signs an approval for that one commit (`tracegate deploy
  approve`).
- **Set ask / auto / off** signs a new policy for the project, and **Co-sign** adds your signature to the
  current one (`tracegate deploy policy set|cosign`).

Signing needs `"allowSigning": true`, the same token, and privacy mode off. It uses your SSH key through
ssh-agent, because no terminal is attached: on a Mac, `ssh-add --apple-use-keychain ~/.ssh/id_ed25519`
once. Each deploy device checks every signature against its own signer lists, so this page grants nothing
by itself, and the tracegate-ci hook keeps agents from signing.

## Privacy and security

- Binds to `127.0.0.1` only. Put it behind your own authenticated proxy if you must reach it from elsewhere.
- Reads transcripts' **tails** only, to name what each session is doing; nothing is stored but a week of
  local replay history in `~/.cache/tracegate-ui`.
- `?privacy` codenames everything before you share a screen or a video.
- Report a vulnerability privately through GitHub's security advisories on this repository.

## Contributing

`npm test` runs the collector and UI logic tests (no browser needed). Before you push, run
`node scripts/check-leaks.mjs`, or install the hook once with `git config core.hooksPath scripts/hooks`:
it refuses a commit that would publish a home-directory path, an email address, a token or a key, and
any word from your own list in `~/.config/tracegate-ui/leak-patterns.txt` (never committed).

## License

Apache-2.0 (see [LICENSE](LICENSE)). Bundled third-party content keeps its own license: see [NOTICE](NOTICE).

## What you see

| On the floor | What it is |
|---|---|
| **Halls** | One per computer, each a concourse island with a terrazzo floor. This machine is the big one; others appear when they speak on the bus. |
| **Workcells** | One per repo, with a check-in desk (its front, queue tape and sign in the repo's colour, a bag on the scale), a worktree rack, an andon stack light and a baggage conveyor to the GitHub terminal. |
| **Robots** | Claude Code sessions. *Work* animation = running tools; standing = idle; amber blinking ring = stuck. Visor colour = vendor (Claude amber, Devin teal, Codex green). |
| **Small robots** | Subagents, walking between their parent's bench and the worktree they were given. |
| **Rack suitcases** | Worktrees, a suitcase lying in each bay of the rack (fuller when there is uncommitted work). Amber = uncommitted work; teal = an agent's worktree touched this hour; white = the main checkout. |
| **Orange arcs** | Peer messages between local sessions (`SendMessage`), with the summary in a speech bubble. |
| **Control tower** | The release bus, standing against the terminal's east end with the design office beside it: every machine's teal tube comes in at its glass cab, which glows teal while the bus is up; capsules ride the tubes with notes, gates and deploys between machines. The radar turns. Click it for the deployment queue and the **deploy targets**: which device deploys each project now, which devices may, and the gate devices (see [Which device deploys which project](#which-device-deploys-which-project)). |
| **Baggage conveyors** | Slatted belts on steel trestles from each workcell over the water to its repo's carousel. A commit is a suitcase riding down the chute. |
| **GitHub International** | The terminal: a glass hall under a wave roof. Landside, one baggage carousel per repo, where its open PRs ride round as suitcases (green ok, purple conflict, red failing, grey draft, brown unattended bot bump). Airside, jet bridges over a concrete apron, and each repo's dolly loaded with the bags that merged today, lying flat and stacked; a tug pulls a dolly train along the service road to the first train boarding at a gate. A merge lifts a bag over the roof onto its dolly. |
| **Lost & found** | (The lost luggage office on the islands, at the terminal's east end: their bags on its shelves.) PRs nobody holds: no session or subagent on the branch, no worktree, no bus or queue mention in a day. |
| **Release gate** | Runway 09. A release train is an airliner, its tail amber for a gate and blue for a deploy, with a roundel down each side per PR (red if it broke the gate, green if it merged). The batch in the gate **holds short** of the runway at the red stop bar, engines running, strobes and landing light on; a stale lease holds it there dark, with amber hazard lights. Waiting trains board at the terminal's **gates**, nose-in at a jet bridge, a belt loader still putting bags in each (more trains than gates queue on the taxiway). When a gate or deploy goes through, the airliner lines up, rolls down the runway, rotates and climbs out east, and once it is on the runway the next train pushes back from its gate and taxis out to the hold point; today's departures leave contrails in the sky toward the **production** sign at the runway's end, which shows the live commit. Red trains are towed to the **remote stands** by the hangar, the roundel of each PR that broke it glowing red. The **departures board** lists what is next to go, boarding, departed and cancelled. Approach lights run in toward each threshold; the windsock turns. Click any of it for the **deployment queue**. `?launchtest` sends one down the runway to see it. |
| **Heavy slot** | tracegate-ci's broker (or a plugin's own lock): the fuel farm by the runway, the longest-running job holding capacity, its tank glowing while held, with its waiting line; red if the holder died. Merge-train locks alongside. |
| **Family pipes** | Pipes from the platform repo to each product carrying its `VERSION`: teal when current, amber when a release behind. |
| **Design office** | Open ADRs and RFCs on a blueprint wall by status; stuck cards dim, blocked cards flash. |
| **Timeline** | The last 24 hours as a histogram under the ticker. `R` or click it to replay the day at 60–1200×: effects fire, robots take their recorded states, the ticker follows the playhead. |
| **Fix it** | Every alarm and every inspector (lost PRs, lost & found, conflicts, bot bumps, blocked or stuck ADRs/RFCs, stalled sessions, stale leases, red slots) has a brief written for a Claude Code session. **⧉ Copy** it to paste into any session, or **➤ Send** it to a chosen agent as a release-bus note. |
| **Views** | `V` or the switch in the top bar: the **Dashboard** (below), where a first visit opens, **Islands** (each machine and zone on its own island in a moving sea, palms round each beach that keep clear of runways, buildings and belts, boats), or the **Office**. The Office is which is not a dressing of the floor plan but a *stage* of its own: a cutaway diorama of an office tower with its front wall off. Floors from the basement up: **lost & found** (lost PRs in their repo's bin, coats for dirty worktrees left three days, keys for stale branches), the **lobby** (a fire panel lamp per alarm, a departures board of events, the building directory, the tube station of the release bus), the **mail room** (the release queue: gates and deploys being wrapped on the sorting table, envelopes waiting in the pigeonholes, shipped sacks, red parcels returned to sender, stale leases held unclaimed, the heavy slot on the freight scale, the last shipment), the **library** (a bookcase per repo, a book per open PR coloured by health, paperback drafts, today's merges on the returns cart, a card catalogue drawer per ADR/RFC, pulled out red when stuck), then **one floor per machine** (an office worker at a desk per session, typing, thinking, leaning back or at the shell; subagents as temps with clipboards; the release manager in the glass corner office with a headset), and the **roof** (an antenna per fleet repo, its beacon green, amber or blinking red). The people are the openflow3d figures (CC0), each dressed from their session's name, sitting at cubicles. A glass lift on the right runs to whatever you look at, and notes ride a pneumatic tube between floors. On foot, walk through the right-hand doorway (the car comes to your floor) and `Page Up`/`Page Down` ride it; or take the **stairs**, the stair tower on the left, from the basement to the roof. Anywhere else `Page Up`/`Page Down` jump a floor. A **floor picker** beside the explorer lists every floor, top down, with what is on it and a red or amber dot when it needs you; pick one and the floors above lift off like the top of a dollhouse, so you look down into the room (clicking anything does the same for its floor, and `H` or *Whole building* puts the lid back). From the whole building only the floor callouts show; a floor's own labels appear when you are on it. The picture centres itself in the space the panels leave free. Walls see through: a wall (with its windows) between the camera and you, or what you are looking at, or one the camera comes close to, fades to glass until you move on. The islands use a grid with walkways between cells. Picking, the panels, the tour and walking work the same in both 3D views. `?view=islands`, `?view=office` or `?view=dashboard` to start in one; the choice is remembered. |
| **Walk mode** | `F` or 🚶 Walk: you appear as yourself (paddling a kayak, as yourself, on the islands' water, a visitor in the tower, walking the floor you landed on), seen from behind; scroll to zoom the camera, `G` to see through your own eyes instead (remembered). `WASD` or arrows to move, `Q`/`E` to turn, `Shift` to run, drag to look, scroll to step, double-click the floor (or anything) to stroll there. Picking anything in the panels walks you over instead of flying. `F` or `Esc` to stand back up. |
| **Inspectors that go somewhere** | In a repo: agents and worktrees jump to their lists; open, red and conflicting PRs open filtered lists (and fly to the dock); branches, issues, releases, deployments, security alerts, the default branch, recent commits, stale branches and each workflow's last run open on GitHub; anything broken (conflicts, red PRs, a failing deploy, a red or stuck workflow, a release behind) has **➤ Ask an agent**, a written brief to send or copy. |
| **Everything is a link** | Top-bar counts open lists (all agents by state, all PRs by health, subagents, merged today, machines); feed chips open the feed with **↻ Refresh now**; floating labels, agent and repo names, hosts and `#1234` PR references in the ticker and inspector all select their thing. |
| **Right-click menu** | On anything (floor, labels, panels, ticker rows, alarms): inspect, fly or walk over, jump to its repo, dock or parent, show only its events in the ticker, copy or send its fix, write a note to an agent, open on GitHub, copy name, branch, path or `gh pr checkout`. Right-click the bare floor to walk or fly there. |
| **Weather & time** | The sky follows your clock (night falls on the islands, the office windows lift by day), and the weather follows the floor's health: rain and lightning outdoors, a red haze indoors, when critical alarms pile up. ⋯ → Weather turns it off. |
| **Sound** | `S`: event sounds over an ambient bed per view (surf on the islands, air conditioning in the office; the dashboard is quiet) that grows with how many agents are working. |
| **Needs you** | The right-hand panel (and the pill in the top bar): urgent problems as cards with the fix one click away (**➤ Send fix to** the likely owner (the picker groups agents by the machine they run on), **⧉ Copy prompt**, the items), then the watch list. Grouped one card per problem per line. A red gate is **one card per red PR**, saying how many times it went red, and it clears itself when a later gate merges the PR or GitHub shows it merged or closed. Its **Clear red gate ▾** menu puts the move the evidence suggests first (re-gate it alone after one red; *is it flaky?*, which runs only the failing files at the PR's head and its base, after more), then sending the fix to the PR's own agent (the one whose worktree or branch it is), holding it out of the trains, and dismissing it in this browser until it goes red again. Each choice writes a brief to send or copy; every brief asks for a plan first, so nothing merges, closes or releases without you. Click to fly there. |
| **⌘K** | Find anything (bees, cells, PRs, merged today, ADRs/RFCs, machines, feeds, places, alarms) or run any action; `Enter` goes there, `Tab` opens its right-click menu, a leading `>` lists actions only. |

Keys: drag to orbit, right-drag to pan, scroll to zoom, click to inspect, double-click to fly, `⌘K` find or run anything, `/` filter the explorer,
`T` cinematic tour, `V` view, `F` walk, right-click for actions, `R` replay the day, `space` pause replay, `S` sound, `A` needs you, `L` labels, `P` privacy mode, `1`–`9` machines, `H` home, `?` legend.

## The dashboard

**Dashboard** in the view switch (or `?view=dashboard`) lays the same snapshot out as cards, with no 3D at
all: the scene is put away and stops rendering until you go back to Islands or the Office. The cards:
**Machines** (each computer and its sessions, coloured by state), **Pull requests** (open PRs by health,
per repo, and the ones that need a hand), **Release queue** (the coordinator, production, what is on the
bus and the ledger's slots), **Tracegate** (the tracegate-ci fleet, when it is installed), **Sessions**,
**CI & fleet** (each GitHub repo's Actions, version and security alerts), the **Heavy slot** (the broker's grants and queue) and who waits
for it, **Design docs** (ADRs and RFCs by status, the blocked and stuck ones), **Merged today**,
**Worktrees** and **Feeds**. Every row opens the same inspector as the 3D views, and the explorer, the
"Needs you" panel, ⌘K and the ticker stay where they are. Walking and the tour are 3D only.

(The Hive, Factory and City views were retired on 2026-12-19; they are in the git history before that.)

## You, on foot

Walk mode (F) shows you from behind as a person: openflow3d's MakeHuman figures (CC0). **Your person…**
in the ⋯ menu (or `U`) picks a man or a woman, skin, height, outfit, hairstyle, hair and clothes
shade, with a turning preview; the choice is kept in this browser. On the islands you take to a kayak at the water's edge. `?simple-avatar` brings back the older stand-ins.

**Fit** (the ⛶ button in the top bar, or `H`) frames the whole floor in the space between the panels.

## Reading a PR, dealing with a red

**± View diff** (on any PR's inspector, its right-click menu, or a red card) opens the PR in a modal:
state, branch, checks (failing ones link to their logs), size, and every file with a size bar, then the
diff in unified or split form. Unchanged runs fold, files over 400 lines load on demand, `j`/`k` step
through files, and the layout you pick is remembered. The server reads it with this machine's `gh`
(`gh pr view`, `gh pr diff`), read-only, behind the same origin check and per-boot token as sending,
and only for repos already on the floor. Privacy mode hides it.

**Reds to deal with** (top of the release gate panel) groups every red gate, deploy and certify on the
bus by the PR that went red, worst first: how many times, on which machines, the last results, the
owner, and whether it is being re-gated now. A PR that a later run passed or merged drops out. Each
card offers:
- **± Diff** and **Checks** on GitHub;
- **➤ Ask <owner> to fix**: reproduce the failing step on the PR head and push a fix;
- **➤ Flaky or real?** (red twice or more): run only the failing files alone at head and base;
- **➤ Re-gate alone**, to whoever runs that machine's gates, outside any batch;
- **➤ Hold out of trains** (red twice or more): leave it out of batches until its owner pushes;
- **✓ Acknowledge**: hides it here, and its alarms from the floor and the storm, in this browser only,
  until it goes red again (or 24 h). Undo is under "acknowledged".

Every ➤ opens the usual send dialog (or copies), and every brief asks for a plan before anything is
merged, closed, released or deleted.

## Where's the jam

`J` (or "Where's the jam" in the ⋯ menu or ⌘K) lights each repo's cell by how much work is stuck there,
amber to red, pulsing faster the hotter it is, and lists the five worst with their reasons:
red PRs and red gates (a PR red 3× at the gate counts heavily), PRs in conflict, PRs nobody holds,
PRs idle for over a day, stalled sessions, and jobs queued for the heavy slot. Click a row to fly
there. The choice is remembered. Each row also shows the last 24 hours as a sparkline, with ▲ getting
worse, ▼ easing or ▬ steady. The collector samples the jam every 10 minutes (`/api/jams`).

## Layout

```
server.mjs              http + SSE, schedules the collectors (nice 10)
collector/              sessions, git, github, remote (bus + queue), docs, index (snapshot + alarms)
public/js/              scene, assets, layout, world, fx, hud, views, dashboard, command (⌘K), menu, demo, names (privacy)
public/vendor/three     three.js r187 (MIT), vendored as ES modules
public/assets           robots, racks and textures reused from openflow3d (CC0 / CC BY 4.0, see NOTICE)
test/                   node --test
JOURNAL.md              how this was built, as it happened
```

## Spacing: the floor plan's grid

Every view has its own spacing, set in **Layout…** (the ⋯ menu, or `Y`): cell width and depth, the
walkway between cells, cells per row (0 picks a near-square grid), the space between halls, a dock's
width at the port, and the gap between the campus's blocks. Changes rebuild the floor at once and are
kept per view; **Reset** goes back to the view's defaults. The campus is packed from the release bus
outwards (the conveyors' lanes and the halls north of it, the port south, the gate and design office at
its sides), so a smaller gap gives a smaller world. `?space=cellW:9,aisle:2,cols:5` sets it in the address
for the view you open.

The office is at office scale: 9 × 8 m pods, 1.6 m walkways. Each repo gets a round table with a seat for
every session; the sessions sit in theirs (the empty places get chairs). The islands use
14 × 12 m bays and keep water between their islands. In the office the release bus, the gate and the design office are
built at 60% (**Bus, gate & design office size** in the panel), and the conveyors are thin brass strips
set in the floor rather than overhead pipes.

## Making the video

```
node scripts/capture.mjs tracegate.mp4 --tour --privacy --seconds 90
```

renders the last day of history to video, frame by frame, with its soundtrack. It drives your installed
Chrome over the DevTools protocol (no packages to install) and needs ffmpeg. The page runs with
`?capture`: there is no wall clock, and `window.render(t)` draws exactly second `t` of the video, so a
slow machine makes the same video, just more slowly (about 0.4 s a frame at 720p on an M-series Mac).
The sound is rendered offline in the page (the view's ambient bed plus every blip, whoosh, clunk and
chime at its time) and muxed in. Options: `--speed` (simulated seconds per video second, default 300),
`--fps`, `--width`/`--height` (default 1920×1080), `--view`, `--demo`, `--no-sound`. Use `--privacy`
before you post a video anywhere: it turns on codenames and masked text.

## Cloud and Remote Control sessions

Not shown, by decision. Claude Code documents no way for another program to list cloud sessions or
Remote Control sessions: the in-session agent list is not exposed, and reading the claude.ai list would
mean using its private endpoints with your login token. Tracegate UI will not do that. Local sessions are
covered: the session files it reads are what `claude agents --json` reports. Sessions on your
other machines appear through the release bus, when they post or run a listener.

## Credits

3D props from [openflow3d](https://github.com/davidscotttufts/openflow3d), including its CC0 humanoid robot with
Idle, Walk and Work clips. Third-party models under CC BY 4.0 are credited in [NOTICE](NOTICE). Inspired by
Pixel Agents, Claude Office, Agent Flow, Mindwalk, Gource and the GitHub-city projects (see JOURNAL.md).
