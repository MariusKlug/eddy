# Eddy

Eddy is Marius's WebGL fluid puzzle game: ink, water, drains, pumps, sorters. Work happens only on **Eddy Lab** (`lab/` on the site). The full game is parked: every dev push refreshes its dev page (`/game/dev/`), but don't release it unless asked. The site root is a website about Eddy (`site/`).

`CLAUDE-LOG.md` holds the history: every measurement, what was tried and dropped, and why things are the way they are. Look there before re-trying an idea. `docs/water.md` records the water solvers that were tried.

## Layout

- `src/v4.js`: the whole engine (sim, rendering, UI, tuning). `src/head.html`: page head, CSS and DOM.
- `src/ctrl/levels.js`: the Lab and game levels. `split.js` and `compose.js` turn it into `levels_lab.js` and `levels_game.js` during the build.
- `src/ctrl/de.js` and `src/lab/de.js`: German UI strings. `src/lab/i18n.js` does the translating.
- `src/build4.py`: builds everything. `src/VERSION` is the version shown in the game.
- `site/`: the website. `tools/`: build, publish, recording and headless-test helpers.

## Branches and pages

- `dev`: all source and all daily work. Experiments that may never ship get their own branch off `dev`, merged only if kept.
- `main`: the source of the newest release. Moves only on a release, forward to an earlier `dev` commit. Tags `lab-<version>` / `game-<version>`; `lab-0.5.92` is `d5162a1`.
- `gh-pages`: the built site, the only branch GitHub Pages serves, with `sw.js`, manifests and icons. Worktree at `../eddy-pages`.
  - `/eddy/lab/`: the live Lab, the only link players know. `/eddy/lab/dev/`: Lab dev page, Marius only.
  - `/eddy/game/dev/`: the game dev page. Before a first game release, fix its relative `sw.js`, manifest and icon paths in `build4.py` (they assume the root).
  - `/eddy/`: the website.
  - `sw.js` (root, from `site/sw.js`): registered by the Lab as `../sw.js`, so it controls the whole site. Network first except icons; videos bypass it. `release.sh` renames its cache, `pubsite.sh` keeps the name.
- Products are folders and build targets, not branches: they share the engine, so engine fixes reach all of them. Splitting the Lab and game shells out of `v4.js` waits until the game is unparked.
- One file per product serves its live and `dev/` folder. In `dev/` it saves under its own prefix (Lab `dev:` instead of `ctrl:`, game `gamedev:` instead of `game:`), drops the manifest and offline cache and adds "dev" to the title. A release ships the tested file byte for byte.

## Website (`site/`)

- Plain HTML; Marius may edit the text himself. Third person, never Marius's "I".
- Written for curious players, not as a changelog or paper: ideas and process, no version numbers, no dates outside the story timeline, no mechanics trivia, no "open problems" on the game page. Describe the Lab only generally so it stays true as the Lab changes. Game page = the concept (ring vs map mechanics, power as a budget, iterative design, AI-designed levels with bot testing); swirl modes and cost belong to the engine page. A level the bot cannot solve means the bot needs work, never that the level should change.
- Nav: Game, Engine, Story (`story.html`, titled "Made together").
- Iterations are previewed as the claude.ai artifact "Eddy website preview" (`scratchpad/artcopy.py` builds the copy) and committed only when Marius calls them final.
- Clips and stills come from `tools/rec.py` (frame-exact, virtual clock; run log in `tools/bot_out/rec_manifest.json`). The comparison boxes (`cmp.js`) build file names from `data-dir`, the variant ids and `data-stills`/`data-crops`, so a plain grep for a file name misses them. `pubsite.sh` copies all of `site/media`: delete unused files before committing, or they stay in `gh-pages` history.
- No sleep, medication or time-of-day remarks anywhere, in pages, comments or commits.

## Versions

`major.minor.patch`. `roundNotice` reads the version stored in `<ns>eddy-ver`.
- patch: every dev push (`pubdev.sh` counts it up). Saves stay compatible. Returning players get "Eddy was updated" once per version and choose: start over or keep progress.
- minor: saves break. Returning players get one button, "Start the new version" (`freshStart`; their feedback is kept as an earlier round). Saves from 0.5.92 stored no version and count as older. Set it by hand in `src/VERSION` before the dev push, and rewrite the card's "New:" text.
- major: a new concept or a whole new part; 1.0 would be the full game's launch.
- The 0.6 card shows `maneuver.gif` (1.4 MB), referenced relatively: in `src/ctrl/` for local tests, in `lab/` and `lab/dev/` on `gh-pages`. Its website link is absolute because the card shows in both folders.

## Language

English by default. The Lab asks once, on a card after the start card (`eddy-lang`, unprefixed, so `freshStart` keeps it; "Reset everything" calls `freshStart(true)`, which clears it). "Deutsch" reloads in German and un-marks the cards that queue had marked. The menu's Settings row switches anytime.

## Settings page

Every setting shows all its choices at once, the current one lit (`seg()` in `openMenu`); tap-to-cycle confused players. Rows: Language, Controls, Hand, Sound, Recipes, Quality (Auto + slider), Frame rate (Auto, full, half), Show frame rate, Speed test, then Look. Choices update in place (rebuilding the menu jumped it to the top). A value next to a row label goes in `<em>`: `i18n.js` translates a span holding `<b>` as one sentence.

**One frame rate:** the water steps once per picture. `fullHz()` is the whole fraction of the screen rate nearest 60 (90 Hz → 45, 144 Hz → 72). `fpsPref` 0/1/2 (Auto, full, half) in `<ns>eddy-rate`. Auto is full unless Quality's last step halves it; `rateK(p)` makes the switcher's cost follow a pick. `tierSettings` sets `fpsCap` to one picture per step; `tune.fps`/`tune.steps` override.

## Build and publish

`bash tools/mk.sh` (Git Bash, needs `node`) builds into `src/`:
- `src/ctrl/index.html` (Lab, local), `src/ctrl/deploy.html` (Lab as deployed), `src/game/index.html`, `src/game/deploy.html`, and `src/ink_test.html` (Lab with test hooks).

**Report every push by page**, always three lines:
- Live Lab (players): unchanged, still <version> / now <version>
- Dev Lab: <version>
- Dev game: <version> / unchanged

Files no page uses yet go in a separate sentence that says so.

- **Dev push, `tools/pubdev.sh [lab]`:** needs a committed `dev`. Bumps the patch (unless `src/VERSION` was changed by hand) and commits it, builds, pushes `dev`, copies the deploy files to `lab/dev/` and `game/dev/` on `gh-pages` ("Dev build: <version>, dev <commit>"), pushes `gh-pages`.
- **Release, `tools/release.sh lab|game`:** copies the tested `dev/index.html` to the live folder, names the `sw.js` cache after the version, tags the dev commit, moves `main` there if forward, pushes `main`, the tag and `gh-pages`. Check the update card text first if the minor version went up.
- **Website, `tools/pubsite.sh`:** needs `site/` committed; copies it to the `gh-pages` root, pushes `gh-pages` and `dev`.
- Before publishing, load the page once headless with `--use-angle=d3d11 --enable-gpu` (see the D3D11 trap).

## Rules (from Marius)

- **Push only when Marius says "push"**; release only on "release"; publish the website only when he says so for the website specifically.
- **Test-only code is marked `/*TEST*/ … /*/TEST*/` in `v4.js`.** `build4.py` cuts it from both `deploy.html`; `ink_test.html` keeps it.
- **Every new UI string needs German in `src/ctrl/de.js`**, except developer tools (tuning hub and windows, curve panel, test box), whose containers carry `translate="no"`. Append before the first `\n});`, the previous entry ending with a comma. Check from `src/` with `node ../tools/dechk.js "key"`. A sentence with `<b>`/`<br>` is translated whole by its innerHTML; other text nodes are trimmed and translated alone.
- **Feedback from players:** summarize only, never quote it or name testers.
- **Writing:** prose, concise, no preamble. No "honest"/"honestly", no "good point" openers.
- **Concrete next steps:** do them instead of offering. On long work, short progress updates.
- **Fix causes, don't patch patches.** Keep everything identical except what was asked.
- **Test like a player:** real swipes and real tools, no injected velocities or switched-off sources. Look at the actual result before claiming anything works.
- **Changelog:** Marius keeps one as a claude.ai doc. Note changes for it.

## Engine

### Water

One solver: the original collocated grid with 24 Jacobi pressure passes (`passesFor(cells)` = 24 × (cells/128)²), slightly compressible. Swirl boost (vorticity confinement) `CFG.CURL` 14, `CFG.VEL_DISS` 0.25. Drains and ring pulls swallow ink with the water, no local compensation.

### Carried ink (`P.flux`, the only ink)

- Ink moves across pixel edges with the edge flow `macT.F`: one 1D pass per axis (via `fluxT.A`), axes alternating which goes first. Conserves ink exactly. `P.flux` writes each edge's ink into `fluxT.E`, `P.fluxU` applies it, so each edge is traced once.
- Each pixel edge is traced back exactly through the edge flow (monotone, so ink stays ≥ 0), reach up to 64 px per step (swipes move water 17 to 44 px per step).
- **Trap:** anything that makes ink negative breaks `spread` (it divides by the ink around) into ±huge pairs that overflow the half floats.
- Rounding: `HALF_TR` (from `halfRounding()`) says whether half-float writes cut toward zero; `srOn` then turns on stochastic rounding (`SR`).
- **Smooth flow** (`ifs`, on): `V()` uses a profile across cell rows (`prof()`), `corr()` gives the other axis the cancelling flow inside each cell, fading out from .3 to .7 cells per step. `P.slope` precomputes each edge's flow and slopes once per step (`macT.S`), so a trace step reads 2 values instead of 12; the phone cost depends on it.
- **Walls:** `macF` writes each edge's wall flag into F's zw; `sl()` gives a wall edge no profile.
- **Even out cell pattern** (`iwc`, on): the first pass reads alpha as 1 (`uW`), so alpha is even water carried with the same error; `kscale` multiplies ink by the water's one-cell box mean. −0.002% ink per step. `kscale` skips wall cells (`cellT` g): otherwise ink resampled into a wall cell grows to the half-float limit.
- **Substeps** (`isub`, default 1): the axis passes run k times per step. 2 removes most of the axis-splitting hatch at rims and fast swirls, at ~1.45 ms per substep on the S24+ (too costly for default).
- **Swirls mix the ink** (`tmix`, default 1): trades ink one cell away and with the next pixel (shares capped .15 and .1, four sides ≤ 1, so ink stays ≥ 0). Higher values make a plateau with a darker ring.
- Known leftovers: streaks in very fast water right after a swipe (axis splitting); a faint pattern every water cell where pixel edges sit exactly on cell edges (cause in `cou()`/`V()` not found); swirl cores thin after swipes (real squeeze).

### The ink's edge flow (`macT.F`)

- **Unsqueeze** (`MAC_N` 8): edges get the average of their two cells, then 8 weighted Jacobi passes (0.8, `uKeep` .2; the water's own pass sets 0) from zero each step remove close-range squeeze, with drains and springs as sources. Fixes the "worm" pattern in calm water. More passes fill swirl cores further.
- **Walls:** the ink's walls are the water's cells (`sol()` samples the mask at the cell centre, like the water's `S()`). Mask R is exact (water, `solidAt`); G holds the walls grown by .71 × (px per cell − 1) + 2.5 ink px, for the display and dots; B is the near-obstacle ramp. Tank corners are rounded to 1 world unit.

### Step structure

- `cellT` (cells-sized RGBA8): r solid, g wall, b swirl boost wall reach (`bakeCell`, once per mask); a moving shapes and finger sticks (`P.cellDyn`, once per step). Cell passes and `sol()` read it.
- `uPs` scales the old pressure in the first Jacobi pass (.8 water, 0 unsqueeze).
- Splats and forces are queued (`dyeQ`, `velQ`, 16 per pass) and drawn by `flushDye`/`flushVel`; `paddle()` flushes the water first.
- `tune.inv` (off): `invalidateFramebuffer` per pass; slower on the desktop and the S24+.
- `tune.blur` (off): `backdrop-filter` on buttons; off sets `noblur` on `<html>` and gives buttons a solid dark background.
- **Cost model** (S24+, fit on Marius's measures): ms per frame ≈ .83 + .33 × cells × passes (1 = standard tank at 128) + 5.1 per ink megapixel + .16 per screen megapixel. Ink pixels dominate. Reads of small cached textures are nearly free; the cost is in ink-sized reads and passes.
- **Checks:** `eq` runs (240 scripted steps, ink and water read back) against a saved build; bit-exact = max diff 0. SwiftShader shows pass and read-count savings but not cache effects (it put pumps at +23% carry; the S24+ showed nothing).

### Look

- Defaults are constants `inkDef`, `fadeDef` (15%/s in both swirl modes), `spanDef` (curve stretch 3), `mixDef`. In the Lab `setPal` multiplies the stretch by the ink setting. The stored curve carries version flags (`v9`, `v10`); bump one to push new defaults onto saved curves.
- Curve panel: whiteness caps (`wc`, `gc`, 1 = off; a low cap makes dense ink darker), peak `pk`, water tint `wt`, Lines `ln` (default 20%), Relief `rl` (default 50%, height `log(1+ink)` × 10), near-obstacle fade `rw` (mask B ramp, `NEAR_REACH` .6). No slope shading: a flat `c*=.8`.
- Lines and Relief slopes are per ink pixel × `pxK()`.
- Testing a look change on a paused frame: `__eddyPause` stops the picture too, so call `inkTest.draw()` after a slider change.

### Swirls (Look panel, `swirlMagic`, `<ns>eddy-swirl`)

Magical (default) or Realistic (`'real'`). Magical = skip cell wiggles (`vcs`) + no boost near walls at .75 (`cwall`) + swirl boost 12 (`curlNow()`) + a constant extra strength on every tool: `pushOff()` .07 pump p on sources and pumps, `pullOff()` .18 on drains (`drainP()`, also the portal exhaust); gameplay sliders `pushx`, `pullx`. Realistic through tuning (bot `EDDY_TUNE`): `{"vcs":false,"cwall":0,"curl":14,"pushx":0,"pullx":0}`. Boost and wiggle stencil scale with cells/128; `vsz` blurs the spin first (`P.cblur`, `curlB`). The lesson "Your swirls" (`c-swirl`) asks the player; the choice goes into the feedback.

### Power meter (tool levels)

The number left of the star bar is the score (average power while ink fills the ring, "–" before). The power right now is a hook (`#pwnow`, 16 px wide) in the colour of the zone it would score, without a number. Swipe levels are unchanged.

### Quick controls (pumps)

Dragging a pump's dot sets aim and strength (`t.p` .3 to 2 in 5% steps). Tapping the body toggles the strength lock (`t.lock`); tapping the dot (< 8 px, < 300 ms) toggles the aim lock (`t.alock`); they exclude each other. A long press (850 ms) removes the tool.

## Quality and performance

- **Ink px per water cell** is a whole number (`simDims`), so the cell pattern lines up the same on every grid. `pxK()` = `dye.w / vel.w` / 5 scales what is measured in ink pixels (colour mixing distance, `tmix` next-pixel share, Lines/Relief slopes).
- **Screen** (`screenDpr()`): 2 screen px per ink px at the level's usual zoom (`fitCss`), at least 1, at most native; the `scr` row sets a share of native instead. `resize()` reruns once when the ratio no longer fits; `resizeDyeKeep()` calls it.
- **Quality** (`PHYS`, one list for menu and auto): 5 px, 5 · mid water, 4, 4 · mid, 3, 3 · mid, 2, 2 · mid, 2 · low water, and last 2 · low · 30 fps. Water 128/120/112 cells across the standard tank (12/11.2/10.5 cells per world unit; passes 24/21/18). A coarse grid looks slimy (Marius), so ink px go first. Menu shows 10/10 to 1/10 (`qLevel()`), slider applies on release. Stored in `<ns>eddy-qm`, budget in `<ns>eddy-qb`. Tuning rows `grid`, `ipc`, `scr` override their part.
- **Auto** keeps one ink budget for all levels (`inkBudget`, ink MP × rate): each level starts at the cheapest step not below it (`pickPhys()`), capped by `INK_TOP` .78 (`topPhys()`). Step down after 2 bad 2.5 s windows (water behind, < 85% of min(cap, 60) fps, or > 8% hitches over 1.4 intervals); the first 2 s of a level don't count, the window after any switch is skipped (`skipW`). Step up: one try per level visit (`probed`) after 30 s good (`goodT`); one bad window sends it back; two failed tries per tank size (`failN`) stop tries for the session. A step down for slow frames alone is a probe (`fpsProbe`); if fps don't rise 10%, fps stop counting (`fpsBlind`). Steps giving the same ink, cells and rate are skipped (`next()`). Paused while the menu element is open (a test must close it) and while measuring (`measBusy`). Every auto change is kept per level (`wq`) and goes into the feedback.
- **Graphics tiers** (`TIERS`) set only the glow buffer (`BLOOM_F`) and dots; players can't pick them, only the gfx tuning row.
- **Measure** (performance window): `measureCost()` times each part alone (`measPart`), the picture and the whole step, 20 times each over 20 rounds, each round warmed with the fixed test drawing (`P.mref`, its % = clock against the fastest row), and `clean()` restores ink, water, pressure, dots and sources between rounds (a part run alone ~1000 times wrecks the board). "scale to 100%" (`measScale`). `inkTest.setMeas(list)` fakes results for layout checks. Compare runs by the water solver first: a hot phone slows every part.
- **Speed test at level start** (`measureCost(true)`, asked once, `<ns>eddy-speed`): under the start card, stirs a plume first, then up to 3 rounds (~.25 s on desktop, max ~1 s); "tap to start" stays hidden meanwhile. Stored in `S.qm`, exported. It only records: Quality is not picked from it (Marius). Runs at a lower clock than a manual measure; compare tests with each other. Lessons have no start card and no test; `bot.py` turns it off.
- **Live perf lines** use `EXT_disjoint_timer_query_webgl2`; shown only while busy ≤ 100% (some drivers count waiting).

## Tuning UI

- Wrench (three taps to unlock) opens a hub: performance, gameplay, water, swipe, ink & curve, all auto. Each topic is a movable window (`SMALL`, `renderSmall`; rows with a 5th element show only when it returns true), resizable (`<ns>eddy-<id>-size`). Sliders go through `setTune`; only performance rows call `applyTune`. A row's label function may return a number (`val()` wraps it in `String`). A stored value missing from the row's list sits at the next step up.
- Ink & curve window (`curveT.box`) is built separately because of the graph; hangs from the right edge.
- Performance (`PERF_ROWS`): fps, steps, quality, water cells, passes, ink px per cell, screen, gfx, glow, dots, discard, blur, measure, overlay. "all auto" (`allAuto()`) also forgets step-downs.
- Gameplay (`GAME_ROWS`): ink per source, fade, source push (`srcv`), drain pull (`drn`, not the shown power), pump push (`pmp`), extra push/pull, solved ring keeps (`rmin` 100%).
- Swipe (`SWIPE_ROWS`): paddle (default; stick disc of radius `prad` .5 in `updateDyn`, invisible by default since touch arrives frames late, `pshow`), line paddle, or classic (`swm` 'classic'). Two fingers start a pinch.
- Water (`WATER_ROWS`): unsqueeze, substeps, swirls mix, colour mixing (`spread` 6 px), swirl boost, skip cell wiggles, wiggle size, no boost near walls, slows down, thick, pressure memory, grid overlay.
- All tuning lives in `<ns>eddy-tune`. The Lab's ns is `ctrl:`.

## Levels

- **Ink amount is a cliff:** a plan works at its own ink and above, almost never below; levels tuned at one ink amount can become unsolvable at a lower one. Bot results and level checks so far were made at fade 7% with classic swipes; Magical vs Realistic changes fill times a lot (balance chosen at 1.2× tools; see the log).
- **A ring fills only above `FILL_MIN` 0.015.** Everything's portal delivers 0.001 to 0.005 to goal 2, which is why the bot never solves it; Marius solved it by hand.
- A ring in fog gets no fill until its lamp is lit (`fogged(g)`); lamps stay lit once ink touches them.
- `force()` relaxes velocity inside a disc toward the target, so sideways currents and pumps can form a lid over rising ink.
- Hand solutions (bot search misses narrow ones): Sorter (pump 5, 6 up at p 1.6, gates 2 s behind the colour change), Seesaw (pumps 3.4, 5 at the divider tip and 5.6, 8.6 up-right), Longway (pumps 4, 18.5 right; 1.5, 10 down-right; 8.7, 6 toward the ring), Around (3 s swipes out right then up the disc's flank), River and Honey (Marius by hand). Ring moves by Marius: River x 7.5, Honey (8.3, 18.3).
- Neither a 0/120 search nor failed hand plans prove a level unsolvable; ask Marius before changing a level.

## Testing

- Headless Chromium via Playwright. SwiftShader (`--use-gl=swiftshader`) is slow (3 to 10 steps/s); on Marius's PC use the real GPU.
- `tools/shot6.py <abs html> <next-clicks> <seconds> <out.png> '<tune json>' ['<js>']`: screenshot after n seconds. Level 0 is "Swiping 1".
- `tools/diag.py`: reads water speed, edge flow and squeeze back (needs `ink_test.html`). `tools/panel2.py`: opens and drags the water window. `tools/streaks.py`: close-ups for ink streaks.
- `tools/bot.py` (real swipes and tool placement, 4 browsers, output in `tools/bot_out/`, git-excluded):
  - `search <levels> <evals> [tier] [ink]`, `replay <levels> <runs> <tiers> [inks] [plan ink]`, `try <level> '<plans>' <runs> [ink]`, `log <feedback text> <level> [attempt] [runs]` (replays a recorded attempt).
  - `EDDY_PRE` edits the level before loading, `EDDY_TUNE` adds tuning, `EDDY_DPR` (default 2) sets the pixel ratio.
  - Plans in world coordinates, y up: `{tools: [{type, x, y, a, p}], swipes: [{t, x0, y0, x1, y1, d}], moves: [{t, k, x, y, a, p}]}`. `a` in radians, `p` 1 shows as 50%. Search never generates moves. Fitness counts only correctly mixed ink, so mix goals give no gradient.
- Don't rebuild `src/` while a bot run uses `src/ink_test.html`; experiment in a worktree. `bot.py` loads the `ink_test.html` next to itself.
- `src/ink_test.html` has `window.inkTest` (`cfg`, `readTex('vel'|'F'|'D')`, region sums, `draw()`, `setMeas()`); `window.__eddyPause = true` pauses.
- **Feedback export:** action log (`eddy-actlog`, last 12 attempts per level: tool sets, gates, swipe paths) after `=== Action log (JSON) ===`. Send splits exports over 25,000 characters into parts (`[part k/n <time>]`): Google Forms silently drops large answers and `no-cors` hides it. `battStr()` adds battery level and charging where Chrome offers it.
- **Data choices** (GDPR): three ticks in `<ns>eddy-share` (`p` how you played, `s` swipes and tool moves, `d` phone and performance). `exportRound` marks pieces with `sh(c, text)`; `buildExport` runs `shareFilter` over all rounds. Rounds archived before 0.6.42 go only while all three are ticked. Answers, ratings and comments always go.

## Rec (recording page, branch `rec`)

- Plan `docs/rec-plan.md`, session files `docs/rec-session.md`. `src/rec/*.js` are pasted into `v4.js`'s scope by `build4.py` in its list order (`demo.js` before `session.js`); output `src/rec/index.html` and `deploy.html`. Saves under `rec:` (`recdev:` on dev).
- `tools/pubrec.sh` publishes to `/eddy/rec/dev/`; `?demo` there (or `EDDY_SIM=1` in tests) uses the simulated H10 and Muse.
- The chapter "Rec" (`src/rec/levels.js`, landscape 32 × 20) exists only on the Rec page. `bot.py` loads `ink_test.html`, which lacks it: test a Rec level by swapping it into a Lab level with `EDDY_PRE`; `EDDY_TMAX` raises the 120 s run limit.
- Tests: `tools/rec/test_session.py` (whole session against the simulator's true R waves), `tools/rec/test_ble.py <s>` (simulated devices, all derived streams, screenshots of every live-view tab), `node tools/rec/test_heart.js` (detector, predictor, breathing, alternation, strap motion), `node tools/rec/test_eog.js` (lowpass, wavelets, eye cleaning against a brain-only run; `EOG_P` overrides settings).
- **No German in Rec or research:** nothing Rec goes into `de.js`; the Rec page has no i18n.
- **Settings:** `REC.params(id, defs, change)` keeps a view's settings (`<ns>recp-<id>`), logs each change as a `params` event and all of them at `rec_start`; `REC.view(..., pp)` adds a Settings tab. Windows, bands, EMG and eye-cleaning settings live there.
- Heart (`heart.js`): four predictors of the next two intervals, each in the Beats stream: nv (last interval), ar (ridge on the last `art` 4 intervals: odd/even alternation, carrying on the last change, any mix), rsa (ridge on the last two plus a breathing sinusoid fitted to the last `rsaw` intervals, so it survives motion), acc (ridge on the last two plus the strap's breathing level and slope). All refit every beat on the last `hist` 80 intervals. The glow follows whichever beat the last interval most over the last `cmp` beats. Strap breathing stops counting while the strap moves (`moving`). Real ECG has ~30 ms beat-to-beat jitter that no breathing model explains: curves through the last 3 to 10 beats, with or without an odd/even term, lose to nv (47 to 80 vs 40 ms); on Marius's deep-breathing recording nv 41.1, ar 40.2, rsa 40.1, acc 41.3, and an in-sample best 12-interval filter 35.7 is the ceiling. The simulator's default beat noise is 3 ms and flatters every model; `jit` .03 is real-like. An interval is an artefact beyond ×1.6 or ÷1.6 of both the last interval and the median of the last 9 **measured** intervals (real sudden slowing reached ×1.8 of the median but ≤ ×1.46 of the last one) (`h.R`); the history `h.I` gets that median instead, so its own median must never judge (it locked to an old rate and flagged 67 real beats). Chest EMG: `emode` gate (leave R −`pre`..+`post` out), interp (a line through the raw ECG) or none; mean over `ew` s.
- Brain (`brain.js`, `eog.js`): one .5 Hz highpass and a 65-tap linear-phase lowpass (`fc` 40: −0.3 dB at 35, −62 at 50, 125 ms). EEGClean carries filtered, frontal regression (also removes correlated alpha), camera regression (blink score and gaze from FACE.hist, NaN without a face) and db4 wavelet versions plus the eye flag (|VEOG| or |HEOG| > 60 µV), 1.125 s behind and stamped with the raw times. EEGRatios follow the IXR suite at their defaults (raw, Welch 1.5 s, bins summed, gamma 30–60 without 48–52), without its 1–59 Hz bandpass, re-referencing or bad-channel test; source, bands, window and skipping flagged segments are settings.
- Simulator: intervals follow breathing (RSA) plus optional alternation (`alt`, between `alt0` and `alt1` s), beat noise `jit`; strap motion bouts; Muse with alpha, blinks (.2 to .35 s, 100 to 200 µV frontal), saccades, head bouts (`SIM.blinks` for tests).
- The glow fires from a prediction when the beat's ECG packet arrives after the pulse is due (intended). ECG comes in 73-sample packets (.56 s): on real data the beat is found 407 ms after R (median, p95 672), so 79% of in-sync pulses come from predictions; at delay 0 nearly all would. A target found up to `late_ms` (100) past fires at once (InkPulse column `late`); further past it is skipped. `HEART.marks` = [onset, from, beat time aimed at].
- Live view: windows (`REC.view`) move by their tab bar and resize by the bottom-right corner, kept per view in `<ns>recv-<id>`. Detector shows 10 s of the five Pan-Tompkins steps (raw, bandpass, slope `dv`, squared, integral with threshold `th` and peaks `pk`); R dots coloured by what timed their glow, ticks where it aimed (glow off: the predictions). Muscles: raw (interp line in yellow), highpass, |x| (`ab`), mean over 30 s. HRV: tachogram, successive differences, Poincaré, spectrum (`hrv()` returns `f`, `psd`; segment `seg` 120 s capped at the data, evaluated 4× finer than 1/segment). Breathing and HRV over 30 s (`tw` 30). LF/HF is recomputed every second over the last `fw` s (default 120); `pr.beats` keeps at least `max(fw, tw, xd, xp, xb)` s (beyond 400 beats). Every time plot ends at now (`REC.tax`, labelled "−N s" to "now"), so packets join smoothly at the right; data ends short of now by its delay (EEG 1.13 s, muscles .5 s plus the packet). The Trends tab plots heart rate (hr10 and the strap's), RMSSD with SDNN (window `tw`) and LF/HF (window `fw`) from a 1 Hz ring `tr` (an hour), with medians over the view. Spans are settings under "Live view: time shown": Heart `xd` `xp` `xb` `xh` `xm` `xe`, Brain `xs` `xr` `xm`, each capped by its buffer (detector and EMG rings 8192, breathing view ring `bv` apart from the breather's own 30 s). `REC.yax` prints a plot's range left of it. Settings stored before a default change keep the old value until "Defaults".
- Offline replay of a real XDF: `.venv/Scripts/python.exe -I tools/rec/replay_prep.py <xdf> <json>` (ECG and ACC regrouped into their BLE packets), then `node tools/rec/replay.js <json>` (detector, predictor and glow timing as on the page; lists beats without a glow; `OLD=1` runs the committed `heart.js`). See CLAUDE-LOG 15 Dec 2026.
- Live replay on the page: the panel's "Replay a recording" picks a Rec XDF; `XDF.read` takes its PolarRaw and MuseRaw, `SIM.replay` sends them again at their recorded spacing through a fake `navigator.bluetooth`; connecting the devices starts it and logs a `replay` event. Only files this recorder wrote (every sample stamped).
- **Build trap:** `mk.sh` runs the Store `python3`, which reads sources as cp1252; bytes it does not define (0x81 in "⁻¹", 0x8D, 0x8F, 0x90, 0x9D) crash the build. Keep such characters out of `src/`.

## Local setup (Windows)

- Python: `d:\projects\eddy\.venv\Scripts\python.exe` (Playwright, numpy, Pillow, Chromium); `.venv/` is in `.git/info/exclude`. `python3` is the Microsoft Store 3.10: don't use it.
- Build under Git Bash: `bash tools/mk.sh`; needs `node` (`C:\Program Files\nodejs`).
- Test tools were written on Linux: pass `/D:/projects/eddy/src/ink_test.html` (they load `'file://'+path`); `diag.py` and `panel2.py` write to `/tmp/` = `D:\tmp\`; they force SwiftShader, which hides D3D11-only failures.

## Windows D3D11 trap

ANGLE translates every shader to HLSL, and some valid GLSL crashes the D3D compiler: a link failure with an empty info log and a GPU process crash (`exit_code=-1073741819`). Phones and SwiftShader are unaffected. Example: a ternary in `vAt()` inside `vBox()` blacked out the dev Lab in Chrome and Firefox; fixed with the branch-free `vSt()`. To bisect, capture the failing shader pair and relink edited copies, each in a fresh browser (the crash takes the context down).

## Open items

- Unsqueeze with drains untested by hand.
- Decision pending: whether thick and pressure memory stay in the water window.
- The swirl boost amplifies rounding asymmetries: symmetric scenes tip to one side within ~10 s.
- Speed test results vs auto step-downs: compare once feedback arrives.
