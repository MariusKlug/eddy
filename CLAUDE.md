# Eddy

Eddy is Marius's WebGL fluid puzzle game: ink, water, drains, pumps, sorters. Right now work happens only on **Eddy Lab** (`lab/` on the site). The full game (root `index.html`) is parked: every dev push refreshes its dev page, but don't release it unless asked.

## Layout

- `src/v4.js`: the whole engine (sim, rendering, UI, tuning). `src/head.html`: page head, CSS and DOM.
- `src/ctrl/levels.js`: the Lab and game levels. `split.js` and `compose.js` turn it into `levels_lab.js` and `levels_game.js` during the build.
- `src/ctrl/de.js` and `src/lab/de.js`: German UI strings. `src/lab/i18n.js` does the translating.
- `src/build4.py`: builds everything. `src/VERSION` is the version shown in the game.
- `tools/`: build and headless-test helpers (see Testing).

## Branches and site (set up 6 Dec, Marius)

- `dev`: all source and all daily work. Experiments that may never ship get their own branch off `dev` and are merged into it only if kept: a merge takes everything up to that commit.
- `main`: the source of the newest release, nothing else. It moves only on a release, always forward to an earlier `dev` commit. Releases are tagged `lab-<version>` or `game-<version>`; `lab-0.5.92` is `d5162a1`, the Lab before the source was in git.
- `gh-pages`: the built site, the only branch GitHub Pages serves, also holding `sw.js`, the manifests and the icons. Worktree at `../eddy-pages`.
  - `/eddy/lab/`: the live Lab, the only link players know.
  - `/eddy/lab/dev/`: the Lab dev page, Marius only.
  - `/eddy/`: the parked game (still 5.92). `/eddy/dev/`: the game dev page.
- Products are folders and build targets, not branches: they share the engine, so engine fixes must reach all of them. Separating the Lab and game shells (texts, windows, levels) out of `v4.js` waits until the game is unparked.
- One file per product serves its live and its `dev/` folder: in a `dev/` folder it saves under its own prefix (Lab `dev:` instead of `ctrl:`, game `gamedev:` instead of `game:`), so it never touches the live page's progress or tuning, drops the manifest and offline cache, and adds "dev" to the title. So a release ships the tested file byte for byte.

## Versions

`major.minor.patch` (6 Dec, Marius; the old 5.92 and 6.12 are 0.5.92 and 0.6.12):
Changed 6 Dec (Marius, like his Skyrim mod versions): `roundNotice` reads the version stored in `<ns>eddy-ver`.
- patch: every dev push (`pubdev.sh` counts it up). Saves stay compatible. Returning players get "Eddy was updated" once per new version and choose: start over, or keep their progress. On the dev page that means every dev push.
- minor: saves break. Returning players get the card with one button, "Start the new version", which resets them (`freshStart`; their feedback is kept as an earlier round). Saves from 0.5.92 stored no version and count as older. Set it by hand in `src/VERSION` (`0.7.0`) before the dev push, and rewrite the card's "New:" text for that round.
- major: a new concept or a whole new part; 1.0 would be the full game's launch.

## Build

`tools/mk.sh` builds into `src/`. It also writes `src/ink_test.html`, the Lab with the test hooks on.

Outputs:
- `src/ctrl/index.html`: the Lab, for local testing.
- `src/ctrl/deploy.html`: the Lab as deployed, at `/lab/` and `/lab/dev/`.
- `src/game/index.html`: the full game, for local testing.
- `src/game/deploy.html`: the game as deployed, at `/` and `/dev/`.

## Publishing (pushes: only when Marius says "push" or "release")

- **Dev push, `tools/pubdev.sh`:** needs a committed `dev`. Bumps the patch number (unless `src/VERSION` was changed by hand since the last dev push) and commits it, builds, pushes `dev`, copies the Lab's `deploy.html` to `lab/dev/index.html` and the game's to `dev/index.html` (`pubdev.sh lab` skips the game) on `gh-pages` with the message "Dev build: <version>, dev <commit>", and pushes `gh-pages`.
- **Release, `tools/release.sh lab|game`:** copies the tested `lab/dev/index.html` to `lab/index.html` (or `dev/index.html` to `index.html`), names the `sw.js` cache after the version (installed copies then fetch the new file), tags the dev commit it was built from `lab-<version>` or `game-<version>`, moves `main` there if that is forward, and pushes `main`, the tag and `gh-pages`. Check the "Eddy was updated" text first if the minor version went up.

## Rules (from Marius)

- **Push to GitHub only when Marius says "push".**
- **Test-only code is marked `/*TEST*/ … /*/TEST*/` in `v4.js`.** `build4.py` cuts it out of both `deploy.html` files; `ink_test.html` keeps it for the bot and the test scripts. Mark new test-only code the same way.
- **Every new UI string needs German in `src/ctrl/de.js`**, except in the developer tools (tuning hub and windows, curve panel, test box), which stay English (Marius, 6 Dec: German there is awkward, only players need it). Their containers carry `translate="no"`, which `i18n.js` skips; give any new dev-tool container the same.
  - Append before the first `\n});`, and make sure the previous entry ends with a comma.
  - Check from `src/` with `node ../tools/dechk.js "key"`.
- **Writing:** prose, concise, no preamble. Don't use "honest" or "honestly". No "good point" openers.
- **Concrete next steps:** do them yourself instead of offering. On long work, send short progress updates.
- **Fix causes, don't patch patches.** Don't mix unrelated changes: keep everything identical except what was asked.
- **Test like a player would:** real swipes and real tools, no injected velocities or switched-off sources. Look at the actual result (screenshots, numbers) before claiming anything works.

## Engine state (Dec 2026)

### Water

One solver (5 Dec): the original collocated grid with 24 Jacobi pressure passes. Everything else that was tried (multigrid, staggered, layers, deep, 3D, ink keeper, inkfix) is gone; `docs/water.md` records what was tried and why it went, and commit `0c9d134` is the last one with all of it. Pushed and copied ink went in 6.01; `f24a8da` is the last commit with them. The pressure solve is incomplete, so the water is slightly compressible. The swirl boost (vorticity confinement) is `CFG.CURL` 14, and the water slows down by `CFG.VEL_DISS` 0.25.

Drains and ring pulls behave like the original: no local compensation, and they swallow ink along with the water.

### Carried ink (`P.flux`, the ink block in `step()`, the only ink since 6.01)

- The ink moves across pixel edges with the flow through each edge taken from the edge flow `macT.F`: one 1D pass per axis (through `fluxT.A`), the axes alternating which goes first. Conserves ink exactly; even ink changes only by the edge flow's real squeeze.
- Each pixel edge is traced back exactly through the edge flow (linear inside a water cell, so exponential motion there). Straight-line traces let neighbouring edges overtake each other in swipes and made ink negative (down to −130); the exact trace is monotone, so ink stays ≥ 0. Lin-Rood (the first version) went negative too.
- Reach up to 64 pixels per step. Swipes move the water 17 to 44 pixels per step (measured 5 Dec); the old cap of 8 held the ink back ("lags behind", Marius).
- It replaced pushed ink (a point scatter) because the scatter itself makes fine streaks along cell edges in slow water (`docs/water.md`, "Fine streaks"); pushed ink also piled single pixels at walls into bright dots.
- Anything that makes ink negative breaks `spread`: it divides by the ink around, so near zero it blows up into ±huge channel pairs that overflow the half floats (seen 5 Dec, `94720f9`).
- Rounding: `HALF_TR` (measured once in `halfRounding()`) says whether half-float writes cut towards zero; `srOn` then turns on stochastic rounding (`SR`) per pass.
- **Substeps** (`isub`, water window "Ink: substeps", 1 to 4, default 1, 6.07): the two axis passes run that many times per step at a fraction of the time. Splitting into axes errs by how far the water moves per step. On even ink at 32 unsqueeze passes (c-look, 1 s), 1 substep gave dark stars with axis spokes in fast swirl cores and vertical stripes (Marius saw them above 8 passes). 2 substeps: x-phase pattern 0.51% → 0.12%, stars nearly gone; 4 barely better. Cost on the desktop 0.22 → 0.32 ms per water step. An Easter-style correction (a uniform tracer in alpha, rescaled to the pixel's own squeeze) made every swirl core dark: at several cells per step the pixel's own squeeze is the wrong reference.
- Leaves a faint pattern that repeats every water cell where pixel edges sit exactly on cell edges (5 px per cell exactly, on every grid since 0.6.14): uniform ink got ±8% in the outer pixel columns of cells within 2 s, depending on flow direction. Cause in `cou()`/`V()` not found.
- **Swirls mix the ink** (`tmix`) trades ink one water cell away, which never touches a pattern repeating every cell, so in mixed eddies that pattern was all the detail left (Marius: grid inside eddy rings). It now also trades with the next pixel (shares capped .15 and .1, four sides add up to at most 1, so ink stays ≥ 0). Worst 80 px tile, cell pattern: tmix 1 2.2% → 0.8% (off 0.7%), tmix 4 1.3% → 0.2%. Water window row, 0 to 4, default 1. Marius: higher values make a plateau in the middle of a swirl with a darker ring around it rather than mixing.

### The ink's edge flow (`macT.F`)

- **Unsqueeze** (`MAC_N`, default 8 passes, water window row "Ink: unsqueeze"):
  - The ink moves with its own flow on the edges between water cells. Each edge gets the average of its two cells. Then 8 Jacobi passes, starting from zero each step, remove close-range squeezing, with drains and springs included as sources.
  - This fixed the "worm" grid pattern in calm water. Cause: the ink read speeds blended between two cells, so it felt a squeeze across one cell that the pressure step, which measures across two cells, never corrects. The swirl boost keeps feeding that cell-scale noise.
  - Measured in calm water: the squeeze the ink sees went from 1.88 to 0.10 rms.
  - Weighted Jacobi (0.8, `uKeep` .2 in `P.pressure`; the water's own pass sets 0): plain Jacobi never removes a checkerboard squeeze, which is why passes beyond 4 did nothing (5 Dec).
  - Carried ink shows exactly the squeeze that is left.
  - Not yet tested with drains.
  - Each pass reaches about one cell farther, so a few passes remove cell-sized squeeze and more remove it across whole swirls. The swirl boost is not free of squeeze and the water's 24 passes leave its wide part, so water leaks out of swirl cores and the ink there thins. Measured 5 Dec (Swiping 2, two stir circles, Marius's settings), squeeze left in the cores (top 5% spin), with skip cell wiggles: 0 passes 2.3, 2 1.6, 8 0.68, 32 0.19; without skip cell wiggles 0.67 at 0 passes and 0.19 at 32. That is why Marius sees no change above 2 passes without skip cell wiggles, and fuller swirls up to 32 with it.
- **Corners:** the tank's corners are rounded to 1 world unit (was .35) in `buildMask`, so less ink gets stuck (Marius, 5 Dec).

### Look defaults

Constants `inkDef`, `fadeDef`, `spanDef`, `mixDef` (Marius, 4 Dec): 1× ink, curve stretch 3, swirl mixing on; 15%/s fade since 6.11 (was 7%, Marius 6 Dec), 13%/s with Magical swirls since 0.6.23 (`fadeNow()`; Magical's ink wandered off before reaching the ring at 15%, Marius 7 Dec). Adjustable by hand. All bot results and level checks below were made at fade 7% with classic swipes. In the Lab, `setPal` multiplies the stretch by the ink setting, so more ink fills faster but looks the same (Marius, 5 Dec). The stored curve carries a `v9` flag; bump it to push a new default stretch onto saved curves.

Whiteness cap (curve panel, "ink gets white" `wc` and "glow gets white" `gc`, both default 1 = off, uniform `wcap`): the strongest channel stays on the curve, the others may rise toward white only by that fraction. Display picks between the two by how much of the pixel is glow. `curveNow` follows it, so the ink balance and the swatches see the capped colour. Pure saturated blue has ~7% of white's luminance, so a low cap is dimmer overall, and dense ink ends up darker than the paler ink around it (Marius: "looks really bad" below 100%).

Peak (curve panel "peak", `pk`, 30 to 100%, default 100%, 6.02): scales the curve's height, so the whole picture including the glow (which goes through the same curve) is dimmed by that factor. Hand-drawn points stay in unscaled units. At 60% the dense core comes out greyish cream: the per-channel curve has already made it nearly white, and scaling only darkens that white.

Water tint (curve panel "water tint", `wt`, 0 to 100%, default 0, 6.04): the water gets a dark navy (`(.1,.17,.24)` at 100%) instead of black, fading out under bright ink so cores stay white. Walls keep their own colour, so at high tint they look darker than the water. Prompted by Marius's reference renders of glowing plants: saturated colour reads as glowing against a tinted dark, with white only in thin veins and cores.

Lines (curve panel "lines", `ln`, 0 to 100%, default 20% since 0.6.13, was 0, 6.05): blends toward the Lines style. Lines sets each pixel's brightness from how steeply the ink changes to its neighbours: the body keeps 20% of its colour (capped at 1), the steepest fronts get up to 3×, and the glow weight goes from the glow setting to .45. The Look panel's "Lines" style still forces 100%. At 100% the faint pattern repeating every water cell shows as stripes, since a pattern is exactly a steep change.

No slope shading (6.10): the display used to darken ink by its slope, `clamp(n.z+.7,.7,1)`, with the normal built against a one-pixel scale. Real ink slopes are ~20× that (median 0.036 per pixel vs 0.0018), so nearly every pixel sat at .72 to .8 and only flat spots reached 1. Each eddy's still centre lit up as a bright eye (Marius, 6 Dec), ridge tops as glints, and the faint pattern repeating every water cell as hatching. Now a flat `c*=.8`, its old average: all 27 Lab levels in both styles stay within ±0.003 of the old mean brightness.

Relief (curve panel "Relief" `rl` 0 to 100%, default 50% since 0.6.13, 6.12): lights the ink as a surface from the top left. Height is `log(1+ink)` times 10, so thick cores don't swamp the slopes; flat ink keeps its brightness. The height was a slider (`rh`) until 0.6.13: at 8 Marius barely saw anything, at 20 the faint pattern repeating every water cell shows as ripples in the plumes, so it is fixed at 10. The stored curve's `v10` flag pushed lines 20% and relief 50% onto older saves. Asked for after the slope shading went (Marius, 6 Dec: "something a little more 3D").

Testing a look change on a paused frame: `__eddyPause` stops the picture too, so call `inkTest.draw()` after changing a slider.

### Tuning UI

- **Tuning panel (wrench, three taps to unlock):** only a hub since 6.06 (Marius, 6 Dec): buttons performance, gameplay, water, swipe, ink & curve tools, all auto. Each topic is a small movable window (`SMALL`: rows, hub button id, name, first place; `renderSmall`; rows with a 5th element show only when it returns true). The hub stays open (6.08). The corner grip resizes a window (stored as `<ns>eddy-<id>-size`; a short window scrolls). Labels wrap and sliders keep at least 80 px: with the label column at its full width, long German labels on Marius's PC squeezed the sliders to nothing. All sliders go through `setTune`; only the performance rows call `applyTune`, the rest is read live. A row's label function may return a number; `val()` wraps it in `String` (until 6.11, "no boost near walls" set to a number made `.replace` throw, which froze the labels and then kept the water window from drawing at all). A stored value missing from its row's list sits at the next step up and the label shows the real value.
- **Ink & curve window** (`curveT.box`, built on load): older than `renderSmall` and built separately because of the graph, but styled the same since 6.10 (grid rows, yellow sliders, changed values yellow, "defaults"). It hangs from the right edge, so its resize grip sits bottom left; size in `<ns>eddy-cv-p-size`.
- **"performance" button:** `PERF_ROWS`: fps, steps, grid, passes, gfx, and since 0.6.17 glow buffer (`glow`), dots (`dots`) and pixel ratio cap (`dpr`), each overriding its part of the graphics tier in `tierSettings` (null follows the tier); plus
  - Cell size (`grid`, 64 to 192 cells in steps of 8, then 16) sets the passes as `passesFor(cells)` = 24 × (cells/128)² unless passes are set by hand: a Jacobi pass reaches one cell, so the same physical reach costs that many (the water quality tiers too). The cells are counted on the standard 10-wide tank; wider levels get the same cells per world unit, so measure labels show more (Everything, 20 × 30: 1× is 248 cells across, 2.9× the cells of Drains).
  - The ink is a whole number of px per water cell (`simDims`, Marius, 6 Dec), so the cell pattern lines up the same on every grid and a coarser grid only blurs. The water quality tier sets it; "Ink px per cell" (`ipc`, 3 to 6, 6 Dec) overrides it. `pxK()` reads the real ratio `dye.w / vel.w`. A fraction would let the cell pattern beat against the pixels. What is measured in ink pixels keeps its world size through `pxK()` = px/5: colour mixing's sampling distance × pxK (sampled between pixels, so fractions are fine); swirls mix's next-pixel trade (a trade spreads by share × distance²) share × pxK², its cap .1 × min(1, pxK²) so the four sides still add up to at most 1; Lines and Relief slopes × pxK. The one-cell trade (R = px per cell), ring fill and glow are already in world units. Drains, 15 s, nothing touched, tank brightness at 3/4/5/6 px: plain .0909 everywhere; Lines .0693/.0709/.0716/.0734 scaled, .0852/.0780/.0716/.0677 unscaled; Relief within ±.0002 scaled. Colour mixing and swirls mix scaling unmeasured.
  - **Water quality** (menu "Water detail", `PHYS`, Marius, 6 Dec, 0.6.21): Monster 160 cells / 6 px, Very high 144/6, High 128/5, Mid 112/4, Low 96/3, Potato 80/3, passes `passesFor(cells)`. Stored in `<ns>eddy-water`; the menu cycles Auto, Potato up to Monster, Auto. Auto starts at High, steps down only to Low (an 80-cell grid once smeared ink too thin for pools to count it: Bubbles, Wedge never filled), and keeps its step per tank size (`autoBySize`, key `VWxH`, `<ns>eddy-water-auto`), one step back up per new level (`autoLvl`; a restart keeps the step). A first step down from a tier on a tank size is retried after 10 s of play (`autoRetry`); a second one is not retried this session (`autoTried`), Marius 6 Dec: test, retest. A drop takes ~8 s: the level's first 2 s don't count, then 2 windows of 2.5 s with the water behind (3 with only slow frames). The switcher pauses while the menu element is open, which holds the level menu at startup and each level's help card, so a test must close it. Frames count as slow below 85% of min(frame cap, 60) (Pixel 7a at 90 Hz: cap 45). A step down for slow frames alone is a probe (`fpsProbe`, 0.6.22): the second 2.5 s window after it must show 10% more fps, otherwise it steps back and fps stop counting this session (`fpsBlind`; battery savers, capped screens). Until 0.6.21 the live frame interval (`rafIv`) set the target, so frames that were slow every time passed for a slower screen and never stepped down. Swirl boost cost per water step (desktop, Drains, ms): realistic / skip wiggles / + wall fade 1 / + wall fade 2: 96 cells .159/.166/.169/.171, 128 .205/.215/.224/.227, 160 .297/.314/.337/.348. It grows with the cell count; the wall fade's 64 mask reads cost the same at any distance, 2 only reads farther apart. On auto, `inkPx()` caps the px per cell at the screen px per cell at the level's usual zoom (`cam.fit`, at least 3), so zoomed-out levels lose ink detail first: Everything on a 384-wide phone at pixel ratio 2 gets 3 px (744x1104 ink instead of 1240x1840), Drains keeps 5. Marius's S24+ findings (0.6.20): a coarser grid makes the water slimy, creamy and loses its frizz, so it is the last resort; fewer ink px only blur, clearly from 5 to 3 on normal levels, barely on Everything (1.33× with 3 px there looked like the default). The hair-like frizzles inside eddies (seen with swirls mix and unsqueeze off) are gone at 3 px and nearly at 4.
  - Graphics tiers (`TIERS`) set only the glow buffer (`BLOOM_F` .3/.25/.2/.2), dots (off from Low), the screen pixel ratio cap (2/1.75/1.5/1.25) and, on Lowest picked by hand, a frame cap. Until 0.6.14 they also set the ink size (`DYE_PIX`, 820k/450k/250k/200k pixels). The glow's blur reaches a fixed world distance (as High at 128 cells), so a smaller glow buffer only blurs it; before, its reach was in buffer pixels and Low's glow was wider. Lines and Relief still measure slopes per ink pixel: measured on the Drains plume, neither per pixel nor a world-fixed distance kept them steady across 64/128/192 cells (each off by up to ~40 to 70% somewhere), so it stayed per pixel.
  - Also "measure" and the performance overlay toggle. "measure" opens its own window (`measp`, `showMeas`): the last 16 results, oldest first, one compact row each: a label of only the settings that differ between rows (`m.set`; passes and ink size are hidden when the cells differ, since they follow them), a bar of one frame (parts × steps per frame, plus the picture) on one scale with the budget marked where a frame reaches it, ms per frame ± its spread over the rounds, and a × that removes the row. Below: the newest parts in ms per step. Made for sweeping a slider one measure per step (Marius, 6 Dec). Parts (`MEAS_SEG`): sources & tools, water solver, unsqueeze, ink carry (edge flow and all substeps), drains/rings/fading (with colour filters), swirls mix, colour mixing, dots, picture. A part that is switched off shows "off".
- **"gameplay" button:** `GAME_ROWS`: ink per source, fade (1 to 20%/s in whole steps), source push (`srcv`, multiplies `CFG.SRC_SPEED` 2.8 for sources only, not exhausts), solved ring rows ("keeps" `rmin` default 100% since 0.6.23, was 20%: Marius, "just looks nicer").
- **"swipe" button:** `SWIPE_ROWS`. Paddle is the default since 6.11 (`swm` null; a stored 'paddle' from before is deleted on load). Classic (`swm` 'classic'): fastest push `swipe`, strength `swf`, radius `swr`, full push from `swfull`, slow drag `swmin`. Paddle:
  - Stick (default shape): every swiping finger is a moving disc of radius `prad` (default .4, steps .1 to 1, Marius 6 Dec) in `updateDyn`, the same machinery as the levels' moving shapes (at most 8 together), with the finger's speed (0 after 60 ms without a pointer event). Water flows around it and leaves a wake; the water inside moves with the disc, so ink under it is carried along, not lost. Invisible by default since 6.03 (`pshow` shows it): touch input arrives frames late, so a drawn stick trails the finger, which Marius found jarring. The particles still die inside it. Marius found the earlier stick (water dragged toward the finger speed) "like blowing wind over it", not a stick.
  - Line (`pshape` 'line', `pwid`, `pthk`, `paddle(q)` every sim step): a blade across the motion, swept from the last step's position; water relaxes toward the finger velocity with `pgrip` per 1/60 s, capped at `pmax`. Marius did not like it (5 Dec).
  - Two fingers still start a pinch, so in practice it is one stick.
- **"water" button:** `WATER_ROWS`:
  - Ink rows first (Marius, 6 Dec): ink: unsqueeze (`macn`), ink: substeps (`isub`), swirls mix the ink (`tmix`), colour mixing (`spread`, default 6 px since 0.6.13, was 4)
  - swirl boost (`curl`) and boost skips cell wiggles (`vcs`). Both are scaled by cells/128 since 0.6.15 (Marius, 6 Dec: same swirls on every grid, only blurrier): the push, which is in cells/s², and the wiggle stencil, which now spans the same world size as at 128 cells. Before, swirl size followed the grid. Measure with the Drains plume (one source, nothing touched, 20 to 40 s) and the velocity spectrum in world wavelength bands: the spin's autocorrelation length only shows the finest scale the grid holds (~0.75 cells without wiggles, ~1.45 with), whatever the boost does.
  - wiggle size (`vsz`, 1 to 6×, shown only with skip cell wiggles, 0.6.16): how small a swirl the boost ignores. Above 1× the spin is blurred first (`P.cblur`, two passes into `curlB`, Gaussian σ .707 × size × cells/128, the width of the 1-2-1 stencil times the size) and the boost's direction is taken over ±size cells; spreading the 3×3 stencil wider would skip the wiggles between its samples. Drains plume at 128 cells, 20 to 40 s: energy peak .5-1 world units at 1× to 1-2 at 4× and 6×, speed 1.16 → 0.82 world/s; 3× at 96/192 cells peaks at the same bands.
  - **Swirls** in the Look panel (`swirlMagic`, `<ns>eddy-swirl`, Marius, 6 Dec): Magical (default since 0.6.23, Marius 7 Dec: "It's amazing") or Realistic (stored as 'real'). Magical is skip cell wiggles plus no boost near walls at 2 and swirl boost 12 instead of 14 (`curlNow()`, 0.6.22) (without the wall fade the bigger swirls act up at walls). The Lab lesson "Your swirls" (`c-swirl`, before "Your look") is the Drains plume without the drain, the whole tank a swipe zone: a card, then the look window with only the swirls row (`lookOnly`); the choice goes into the feedback as "Preferred swirls". `vcsOn()`/`cwallW()` read it; the `vcs` and `cwall` rows override it (null follows it).
  - no boost near walls (`cwall`, 0.25 to 2 world units, off by default): `wallFade()` in the vorticity shader scales the boost from 0 at a wall or level shape to full at that distance. Walls are found by sampling the mask 16 ways at 4 distances, level shapes by `dynSd`; finger sticks are left out (`nObs`), so their wake keeps its boost. At 2 the plume beside a wall comes out smoother, with fewer small curls.
  - Removed 6 Dec (Marius: "doesn't feel right"): swirl boost on 2, 4, 8, 16 cells (`curl2`…`curl16`, the boost on mipmaps of `curlT`). 14 on any one size gave similar speeds to the plain boost; all four at 20 ran wild.
  - slows down (`vdiss`), thick (`visc`), pressure memory (`pmem`, default .8)
  - water grid overlay (`wgrid`)
- All tuning values live in `localStorage` under `<ns>eddy-tune`. The Lab's ns is `ctrl:`.

## Levels (bot findings, 5 Dec)

- **Ink amount is a cliff.** Paint, tier 2, time to fill: 0.75× never, 1× 86.6 s, 1.25× 46.2 s, 1.5× 30.1 s, 2× 25.8 s. Levels tuned at one ink amount can become unsolvable at a lower one.
- **Ink sweep** (search 120 runs per level at 1, 1.25, 1.5; best plans replayed 8× at 0.75–2; results in `tools/bot_out/replay_plan*.txt`):
  - A plan works at its own ink and above, almost never below. 0.75 breaks nearly everything.
  - Plans found at 1 solve at 1.25 too (46 → 48 of 120 replays); plans found at 1.5 fail at 1 (2 of 120). More ink lets cruder plans through: random Longway placements solve 0/120 at 1 and 1.25, 26/120 at 1.5.
  - Hand solutions: Sorter 0/3 at 0.75, 2/3 at 1 (73–105 s), 3/3 from 1.25 (57 s). Around, Seesaw, Longway solve at every ink, only faster.
  - Graphics tiers 0/2/3 at 1.25 give the same results within replay noise (Paddle 6/8/7, Hidden 6/8/5 of 8).
- **Currents and pumps can form a lid.** `force()` relaxes the velocity inside the disc toward the target, which also kills the speed across it, so sideways currents hold back rising ink.
- **River's ring** moved from x 5 to 7.5 (Marius, 5 Dec): his solution is a drain right of where the ink crosses the river, so the ink swooshes up the right wall.
- **Honey's ring** moved from (8, 16) into the top-right corner (8.3, 18.3) (Marius, 7 Dec: "very difficult" with Magical, "put the goal closer to the top, like to the right"). Unverified: the bot never gets Honey's ink above y 13 (fade 13%, with or without upward swipes).
- **River and Honey are solvable** (Marius, by hand, at ink 1 and 1.25, fade 7%), although 360 bot runs each never got ink into the ring and hand plans for Honey failed. Bot changes to both (`4c82626`, `3622029`) were reverted.
- **Sorter** is solvable unchanged: pump (5, 6) up at `p` 1.6, gates alternating 2 s behind the colour change. At `p` 1 the blue never reaches the left ring.
- **Seesaw** is solvable unchanged: pump (3.4, 5) aimed at the divider tip (`a` 1.26, `p` .7) plus (5.6, 8.6) up-right (`a` 1.4, `p` .5), 16 s at ink 1 and 1.25. The plume alone dies out at y 9, and two jets side by side merge and feed only one ring.
- **Everything** (finale): solved by Marius at ink 1 (332.8 s; Hands and Tools 476.6 s and 234.9 s, action log of 5 Dec), not by the bot. A ring in fog gets no fill until its lamp is lit (`fogged(g)`), and lamps stay lit once ink touches them. Found: blue up (pump 3, 8 up), pink across (pump 16.8, 10, `a` 2.7, `p` 1.6, plus a relay 9, 13.2 pointing left) puts a valid blue/pink mix into goal 2's chamber through the portal; a pump at (4, 20) aimed right (`a` .3) lights the lamp. That is four jobs for three pumps; lighting the lamp first and then moving that pump to the relay works (bot `moves`). The blocker: the ink reaching goal 2 through the portal averages 0.001–0.005 in the ring, and a ring only fills above `FILL_MIN` 0.015. Ink 2 or fade 3% did not change that. Goal 1, close to the sources, gets 0.07.
- **Longway** is solvable unchanged: pumps at (4, 18.5) pushing right (mixes in the upper blue layer), (1.5, 10) down-right, (8.7, 6) toward the ring.
- **Around** is solvable unchanged at ink 1 and 1.25 (2/2 each, ~15 s, 8–10 strokes), though search only found it at 1.5: every 3 s swipe from the source out right (5, 3 → 8.5, 6), then up toward the disc's flank (8.5, 5 → 6.8, 9.8). Straight upward strokes beside the disc fail.
- **Hands and Tools** (`p-everything2`) is the Everything board with one pump and swipes; its fogged ring is fed only by the portal, so the bot hits the same blocker.

## Testing

- **Setup:** headless Chromium through Playwright with `--use-gl=swiftshader`. It is slow (3–10 sim steps per second), so on Marius's own machine use the real GPU instead.
- **`tools/shot6.py <abs path to html> <next-clicks> <seconds> <out.png> '<tune json>' ['<js after load>']`:** a screenshot after the given number of seconds, with the source left alone. Level 0 is "Swiping 1".
- **`tools/diag.py`:** reads the water speed, edge-flow and squeeze textures back for analysis (needs `ink_test.html`).
- **`tools/panel2.py`:** opens the water window and drags it.
- **`tools/bot.py`** (playtest bot, real swipes and real tool placement, 4 browsers on the GPU, output in `tools/bot_out/`, which is excluded from git):
  - `search <levels> <evals> [tier] [ink]`: random search over plans per level, keeps the best in `bot_out/best.json`.
  - `replay <levels> <runs> <tiers> [inks] [plan ink]`: replays the best plans across tiers and ink amounts.
  - `try <level> '<json list of plans>' <runs> [ink]`: hand plans; screenshot of each plan's first run. `EDDY_PRE='L.zones[0].h = 13'` edits the level before loading, no rebuild. `EDDY_TUNE='{"macn":2}'` adds tuning.
  - Plans are world coordinates, y up: `{tools: [{type, x, y, a, p}], swipes: [{t, x0, y0, x1, y1, d}], moves: [{t, k, x, y, a, p}]}`. A move changes placed tool `k` at time `t`, as a player dragging it would; search never generates moves. Pump angle `a` is radians, `p` 1 shows as 50%.
  - Random search misses narrow solutions (Sorter, Seesaw, Longway, River, Honey all solve by hand but rarely or never by search). Neither a 0/120 search nor failed hand plans prove a level unsolvable; ask Marius before changing it.
  - Fitness only counts correctly mixed ink, so on mix goals (Longway) a plan that delivers the wrong mix scores 0 and the search gets no gradient.
- **Action log** (`eddy-actlog` in localStorage, last 12 attempts per level): each attempt is `{at, ink, fade, solved?, ev}`. `ev` holds the tool set and open gates whenever they change with no finger down (`{t, tools, gates}`, gates as `L.obs` indices), and every swipe as a path `{t, s: [[x, y, t], ...]}` in world units and level time. It is appended to the feedback export after `=== Action log (JSON) ===`. Send splits an export over 25,000 characters into several form responses headed `[part k/n <time>]`. Google Forms silently drops large answers (45,000 characters, 70–83 KB encoded, never arrived; 30,391 characters, 49 KB, did), and `no-cors` hides the rejection, so the game says "Sent" either way. The exact limit is unmeasured. The Send button shows a progress bar over the parts so players don't close it early.
  - `bot.py log <saved feedback text> <level> [attempt] [runs]` replays an attempt at its own ink: swipes as real drags at their recorded pace, tool sets swapped in. Paste the parts in order; the headers are stripped. Checked: a recorded Around solve (14.85 s) replays 4/4 in 14.9 to 16.9 s.
- **`tools/streaks.py <level> <seconds> <out.png> '<tune>' [drain x,y,p|-] [clip] [js]`:** a close-up screenshot for ink streaks.
- Don't rebuild `src/` while a bot run uses `src/ink_test.html`; experiment in a worktree (`git worktree add ../eddy-exp`). `bot.py` loads the `ink_test.html` next to itself.
- **`src/ink_test.html`:** has `window.inkTest`:
  - `inkTest.cfg` is `CFG`
  - `inkTest.readTex('vel'|'F'|'D')`
  - region sums for measuring ink
  - `window.__eddyPause = true` pauses the sim.

## Local setup (Windows, Marius's PC)

- Python for the tools: `d:\projects\eddy\.venv\Scripts\python.exe` (Playwright, numpy, Chromium). `.venv/` is excluded in `.git/info/exclude`.
- The build needs `node` (`C:\Program Files\nodejs`) and runs under Git Bash: `bash tools/mk.sh`. `python3` resolves to the Microsoft Store Python 3.10.
- The test tools were written on Linux:
  - They load `'file://'+path`, so pass `/D:/projects/eddy/src/ink_test.html`, not `D:\...`.
  - `diag.py` and `panel2.py` write to `/tmp/`, which is `D:\tmp\` here.
  - They force SwiftShader, which hides D3D11-only failures. Before publishing, load the page once headless with `--use-angle=d3d11 --enable-gpu`, which is the path Chrome and Firefox take on Windows.

## Windows D3D11 trap

On Windows, ANGLE translates every shader to HLSL. Some valid GLSL crashes the D3D shader compiler. The sign is a link failure with an empty info log and a GPU process crash (`exit_code=-1073741819`). Phones (native GLES) and SwiftShader are unaffected. The advect shader hit this in Dec 2026: `vAt()`'s ternary inside `vBox()` crashed it, and the dev Lab stayed black in Chrome and Firefox. Fix: `vSt()`, a branch-free staggered fetch. To bisect such a crash, capture the failing shader pair and relink edited copies, each in a fresh browser, because the crash takes the context down.

## Open items

- **Untested:** unsqueeze with drains by hand (every Lab level runs 2 s without errors, 5 Dec).
- **Decision pending:** whether thick and pressure memory stay in the water window.
- **Perf readout:**
  - The live lines use the graphics timer (`EXT_disjoint_timer_query_webgl2`). Each result carries its own step count because results arrive frames late. The graphics lines show only while the busy time stays ≤ 100%. Some drivers count waiting time, which made 20 ms per step at 60 fps on Marius's S24.
  - The old stalling probe ("water step alone") is gone: it added script and graphics time that overlap in play.
  - "measure" in the performance window: `measureCost()` times each part alone (`measPart` makes `step()` run only that section; sources are `applyForces`, where every source paints the whole ink texture), the picture and the whole step, each 20 times back to back between two waits for the GPU, minus an empty run (the readback wait). The runs take turns over 20 rounds 0.3 s apart (~8.5 s on the desktop) and each keeps its mean; the game keeps running between rounds, and the auto switcher is held off while measuring (`measBusy`) so the stalls don't count as a slow phone. Until 0.6.17 it was 3 rounds back to back, medians, and Marius saw big differences between single measures; 0.6.18 had 10 rounds. Since 0.6.19 each round first loads the chip for 0.1 s with a fixed test drawing (`P.mref`, 1024² with 128 `sin` per pixel, `measRef`), then times it like a part: the row's % is its speed against the fastest row. Phones set the clock from recent load, so without the warm-up a cheap setting was timed at a lower clock than an expensive one; with it every round runs at the top clock the chip is allowed, and heat shows as a lower %. Desktop: 100% and 95% on two rows with spreads of ±0.01 ms. 10 repeats per part instead of 20 added ~0.2 ms to the desktop frame (the readback wait after real work costs more than after the empty run). The window prints the parts' sum next to the whole step as a check. Until 0.6.14 each part was the difference of a run with and without it: on the S24+ the same part came out −0.2 to +1.9 ms, and "one more substep" predicted 1.4 ms where going from 3 to 4 substeps added ~3 ms, because the phone's graphics clock changes between runs and the differences amplify that. The water jumps about 7 s ahead. `inkTest.setMeas(list)` puts made-up results in the window for layout checks. The GPU runs at full clock there, so the steps cost less than the in-play timer shows (desktop: 0.21 vs 0.8 ms per step). S24+ (Marius, 6 Dec, 0.6.14): each ink substep costs ~1.45 ms at 640x1238 ink and ~0.95 ms at 482x932; one run 20 minutes in came out 1.8 to 3× slower in every part, the water solver included, which does the same work whatever the level, so the phone's clock had dropped (heat). Compare runs by the water solver first. S24+ cell size sweep (Marius, 6 Dec, 0.6.16, Drains, 1 substep, High), whole step measured on a cool phone: 64 cells 1.8 ms, 80 2.0, 104 2.4, 128 3.1 to 3.4, 160 6.2 to 6.8; hot (solver 1.5 to 1.7× slower) 128 6.0, 160 12.2, 192 15.2 (frame over budget). Below 128 fixed costs dominate: unsqueeze's 8 passes cost .41 ms at 64 cells and .30 at 128, so each pass has a fixed overhead whatever the size, and the picture stays ~1 ms. S24+ sweep on 0.6.18 (Marius, 6 Dec, Drains, charging), ms per frame in order: 128 7.56, 144 7.78/7.83, 160 8.67/8.46, 176 20.80/19.43, 192 20.60/20.35, then 160 15.44/14.20/15.77, 128 8.35/7.94, 160 13.17, 144 13.92. After the jump 160 and 144 cost ~1.7× what they did, 128 about the same. Every part at 144 slowed by ~1.45 to 1.85×, the water solver included (estimated from the bar lengths), so it was the chip, not the flow: most likely a heat cap on the top clock, which 128's lighter play load never reached. Above 128 the solver grows with cells⁴ (passes × cells) and the ink carry by ~2.6× from 128 to 160 for 1.56× the pixels. The auto switcher (`loop()`) lowers water detail when the water falls behind or frames drop (it did at 4 substeps: 128 → 96 cells, 640 → 482 ink) and switches off whenever tuning sets grid, passes, steps or fps. Since 6 Dec (Marius) it never touches graphics: auto graphics stay High, since on the S24+ glow, dots and pixel ratio cost almost nothing (248 cells: pixel ratio 1× vs 3× 28.9 vs ~30.5 ms, glow 30% vs 10% no change) and dots are worth keeping. Water detail never comes back within a session for the same tank size and only one step per launch, so check the sizes in the note. "all auto" (`allAuto()`) now also forgets the step-downs, like a first launch (Marius, 6 Dec).
- **Swirl boost tips symmetric scenes:** the boost formula is mirror-exact (checked), but it amplifies tiny rounding asymmetries. Drains tutorial, nothing touched, 40 s: without boost the flow stays mirror-symmetric (< 0.1%). With boost, 15% antisymmetric at 5 s, or 30% with skip cell wiggles (75% by 10 s). Both runs with skip cell wiggles leaned right (ink centre +0.1) from 10 to 30 s, and one swung left at 40 s. Same scene, same rounding, same side.
- **Changelog:** Marius keeps one as a claude.ai doc. Note changes for it.
