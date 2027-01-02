# Morituri: rules for agents

Read `docs/architecture.md` first, then what belongs to your package: `docs/rules.md`, `docs/style.md`.

## How something gets into `main`
One way for everybody, whichever account they use. GitHub refuses a push to `main`.
1. A short branch from the newest `origin/main`, one for each topic.
2. Push it and open a pull request. Its tests run by themselves, again after every push.
3. **Look that they are green.** GitHub does not check that before a merge.
4. Merge it yourself, nobody has to approve it: `gh pr merge <number> --merge --match-head-commit <full sha>`. Then nothing gets in that was not tested.

Every merge goes online by itself, see `deploy/README.md`. So `main` has to work at all times.

## Several agents at the same time
- **Each has a checkout and a branch of its own:** `git worktree add -b <branch> <folder> origin/main`, then `npm ci` there. Take the worktree away once the branch is merged.
- **Only your own folders** (table below), then branches do not get in each other's way. If you need something in a folder of somebody else, ask, or make the smallest possible change and say so in the commit message.
- Leave checkouts and branches of others alone. If you find changes in yours that you did not make, do not touch them and commit only your own files: `git add <paths>`, never `git add -A`.
- If `main` has moved on and there is a conflict: `git fetch`, `git merge origin/main`, solve it, test again.
- A dependency more or less changes `package.json` for all: a small pull request of its own, together with the lockfile. Only versions that are at least 7 days old, npm looks after that here.

| Issue | Folders |
|---|---|
| #1 Foundation | everything in the main folder, `src/main.ts`, `src/game.ts`, `src/lobby.ts`, `src/lab.ts`, `src/input/`, `.github/workflows/test.yml` |
| #2 Rules | `src/sim/` without `bot.ts` and `arenas/`, `docs/rules.md` |
| #3 Picture | `src/view/` without `fighter/`, `things/` and `arenas/` |
| #4 The gladiator | `art/fighter/`, `src/view/fighter/`, `public/models/` (own files) |
| #5 Weapons | `art/weapons/`, `src/view/things/`, `public/models/` (own files) |
| #6 Sounds | `src/sound/` |
| #7 Music | `src/music/` |
| #8 Menus, settings, lobby | `src/ui/`, after #1 is done also `src/game.ts`, `src/lobby.ts`, `src/input/` |
| #9 Publishing | `.github/workflows/publish.yml`, `Dockerfile`, `deploy/` |
| #10 Bots | `src/sim/bot.ts`, `tools/` |
| #11 Arenas | `src/sim/arenas/`, `src/view/arenas/` |

Tests lie in `tests/unit/<folder>/` and belong to whoever has the folder. `src/i18n/en.ts` and `de.ts` belong to all: one group of keys for each package (`lab`, `ui`, ...), add only to your own.
`src/sim/types.ts` is what all agree on. #2 may add to it. Whoever renames or takes away something changes every use and `docs/architecture.md` in the same commit.

## Code
- Everything on GitHub is in English, whatever language people write to their agents in: code, comments, docs, commit messages, issues.
- Visible text only in `src/i18n/`, in English and German from the start.
- No emojis and no symbol characters (arrows, check marks) in code or text. Own icons as SVG.
- Who may import what stands in `docs/architecture.md`, `tests/unit/imports.test.ts` checks it. From outside, `src/sim/` is only imported through `src/sim/index.ts`.
- `src/sim/` has no DOM, no engine, no clock, no `Math.random()`. Chance comes from `world.rng`. Sine, arc tangent, lengths and powers come from `src/sim/math.ts`, never from `Math`: browsers differ in the last digit, and online all need the same. The world is plain data without functions.
- Numbers of the rules only in `src/sim/weapons.ts` and `src/sim/numbers.ts`, the same as in `docs/rules.md`.
- Whoever reacts to something in the fight reads the events and does not compare states.
- No `else if` chains: tables, `switch` or early returns. A test looks for them.
- three.js is pinned exactly and is only imported from `three/webgpu`. Only `src/view/renderer.ts` creates a renderer. Only standard materials that the old `WebGLRenderer` (`?renderer=old`) can draw as well: no TSL, no `onBeforeCompile`.
- One Blender script for each model, see `docs/style.md`.
- No requests to other servers, no tracking. Whatever is not ours stands in `CREDITS.md` with origin and licence.
- No personal details, no addresses of machines at home, no secrets.

## Trying and testing
- `npm run dev`: http://localhost:5197. `npm run lobby`: the same in a test lobby, http://localhost:5198. Often one runs already, then use that. Stop what you have started.
- `npm run server`: the finished page with the server for playing online, http://localhost:8090. `npx couchgames-lobby http://localhost:8090 --mode own` lets everybody have their own device there.
- `npm run balance -- --rounds 2000`: bots play, tables of how long rounds take and which weapon wins (`--no-duels`, `--only-duels`, `--people 4`, `--grades hard`, `--arenas pit`, `--shape 4:3`). `--beginner`: how often somebody on their first evening (`tools/beginner.ts`) wins against three bots of each grade, easy is made for nearly every other round, middle for one in eight. `--feel`: whether it is fun against them: how often they back off, roll, strike and hit, how soon one gets at them, how long a round goes on without people. Whoever changes a number of the rules looks at it before and after.
- `npm run look`: plays recorded games without drawing them and says what looks wrong, `npm run same`: whether the rules still play them as on `origin/main`. `npm run rounds`: findings per minute of fight in 40 rounds nobody has chosen, by cause, in about a minute. See "What looks wrong" in `docs/architecture.md`.
- `#lab`: things one by one. `#play=bots&arena=sands&seed=1&speed=1`: a round of bots at once.
- **Before every commit:** `npm run check` (types and unit tests, a few seconds).
- `npm run test:browser` only for the spec you work on, for example `npm run test:browser -- walk`. All of them run on GitHub for every pull request and after every merge. It takes its own port, so several can run at once.
- Browser tests on GitHub have no graphics chip: few of them, and with `?draw=off` unless the picture is what is tested. They use `window.morituri` instead of the clock.
- The machine is shared: `nice` for long things, at most 4 workers.
