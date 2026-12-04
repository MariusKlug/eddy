# Eddy

Eddy is Marius's WebGL fluid puzzle game: ink, water, drains, pumps, sorters. Right now work happens only on **Eddy Lab** (`lab/` on the site). The full game (root `index.html`) is parked: don't rebuild or deploy it unless asked.

## Layout

- `src/v4.js`: the whole engine (sim, rendering, UI, tuning). `src/head.html`: page head, CSS and DOM.
- `src/ctrl/levels.js`: the Lab and game levels. `split.js` and `compose.js` turn it into `levels_lab.js` and `levels_game.js` during the build.
- `src/ctrl/de.js` and `src/lab/de.js`: German UI strings. `src/lab/i18n.js` does the translating.
- `src/build4.py`: builds everything. `src/VERSION` is the version shown in the game.
- `tools/`: build and headless-test helpers (see Testing).
- Root `lab/index.html`, `index.html`, `sw.js`, manifest, icons: what GitHub Pages serves (from `main`). `lab/index.html` is a copy of `src/ctrl/deploy.html`.
- `dev/index.html` exists only on `main`: the dev build at https://mariusklug.github.io/eddy/dev/, published by `tools/pubdev.sh`.

## Build

`tools/mk.sh` builds into `src/`. It also writes `src/ink_test.html`, the Lab with the test hooks on.

Outputs:
- `src/ctrl/index.html`: the Lab, for local testing.
- `src/ctrl/deploy.html`: the Lab as deployed.
- `src/game/index.html`: the full game.
- `src/ctrl/dev.html`: the deployed Lab with title "Eddy Lab dev", no manifest, and saves under `dev:` instead of `ctrl:`, so trying a dev build never touches the live Lab's progress or tuning.

## Dev page

`tools/pubdev.sh` builds the working tree, copies `src/ctrl/dev.html` to `dev/index.html` in a worktree of `main` at `../eddy-main`, commits and pushes `main`. It is a push: run it only when Marius asks for a dev build. It never touches `lab/`, `index.html` or `sw.js`.

## Rules (from Marius)

- **Push to GitHub only when Marius says "push".**
- **Release push to main:**
  1. Bump `src/VERSION` and run the build.
  2. `git pull`.
  3. Copy `src/ctrl/deploy.html` to `lab/index.html` (and `src/game/index.html` to `index.html` only if the game is meant to change).
  4. Bump the cache name in `sw.js` (`eddy-v5-92` → `eddy-v5-93`, and so on).
  5. Commit and push.
- **Strip test-only code before a release push.** See Open items for what's there.
- **Every new UI string needs German in `src/ctrl/de.js`.**
  - Append before the first `\n});`, and make sure the previous entry ends with a comma.
  - Check from `src/` with `node ../tools/dechk.js "key"`.
- **Writing:** prose, concise, no preamble. Don't use "honest" or "honestly". No "good point" openers.
- **Concrete next steps:** do them yourself instead of offering. On long work, send short progress updates.
- **Fix causes, don't patch patches.** Don't mix unrelated changes: keep everything identical except what was asked.
- **Test like a player would:** real swipes and real tools, no injected velocities or switched-off sources. Look at the actual result (screenshots, numbers) before claiming anything works.

## Engine state (Dec 2026)

### Water

Two solvers remain, chosen in Tuning → solver:
- **"classic (original)"** (`jacobi`): ink is copied (semi-Lagrangian).
- **"classic, ink pushed"** (`push`): the default.

Both use the original collocated grid with 24 Jacobi pressure passes. The pressure solve is incomplete, so the water is slightly compressible. The swirl boost (vorticity confinement) is `CFG.CURL` 14, and the water slows down by `CFG.VEL_DISS` 0.25.

Drains and ring pulls behave like the original: no local compensation, and they swallow ink along with the water.

### Pushed ink (`pushDye`, `pushP`)

- Every ink pixel is scattered forward to its RK2 destination with `gl.POINTS`: point size 2, shared bilinearly over 4 pixels, additive blending. This conserves ink exactly. Ink stops at the last open spot before a wall (binary search).
- Half-float blending rounds differently on different GPUs. `blendRounding()` measures it once at startup and a matching dither is applied.
- **Unsqueeze** (`MAC_N`, default 8 passes, water window row "Ink: unsqueeze"):
  - The ink moves with its own flow on the edges between water cells. Each edge gets the average of its two cells. Then 8 Jacobi passes, starting from zero each step, remove close-range squeezing, with drains and springs included as sources.
  - This fixed the "worm" grid pattern in calm water. Cause: the ink read speeds blended between two cells, so it felt a squeeze across one cell that the pressure step, which measures across two cells, never corrects. The swirl boost keeps feeding that cell-scale noise.
  - Measured in calm water: the squeeze the ink sees went from 1.88 to 0.10 rms.
  - Not yet tested with drains.

### Look defaults

The look defaults follow the solver and switch with it (see `pushOn`, `inkDef`, `fadeDef`, `spanDef`, `mixDef`). They can still be adjusted by hand:
- Pushed ink: 1.25× ink, 5% fade, curve stretch 3.5, swirl mixing on.
- Classic: 1×, 10%, 3, swirl mixing off.

Changing the solver resets the water but keeps the tools.

### Tuning UI

- **Tuning panel (wrench):** fps, steps, grid, solver, ink, fade, swirl mixing (`tmix`), passes, gfx.
- **"water" button:** opens a small movable water window (`WATER_ROWS`, `renderWater`). Rows:
  - swirl boost (`curl`) and boost skips cell wiggles (`vcs`)
  - slows down (`vdiss`)
  - wind (`wind`, `wsize`, `woct`, `wchg`, `wtrav`): the curl of layered value noise
  - ink: unsqueeze (`macn`) and ink: smooth speeds (`vsm`)
  - water grid overlay (`wgrid`)
- All tuning values live in `localStorage` under `<ns>eddy-tune`. The Lab's ns is `ctrl:`.

## Testing

- **Setup:** headless Chromium through Playwright with `--use-gl=swiftshader`. It is slow (3–10 sim steps per second), so on Marius's own machine use the real GPU instead.
- **`tools/shot6.py <abs path to html> <next-clicks> <seconds> <out.png> '<tune json>' ['<js after load>']`:** a screenshot after the given number of seconds, with the source left alone. Level 0 is "Swiping 1".
- **`tools/diag.py`:** reads the water speed, edge-flow and squeeze textures back for analysis (needs `ink_test.html`).
- **`tools/panel2.py`:** opens the water window and drags it.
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

- **Remove dead code** that's no longer reachable from the UI: the deep, 3D, layered and staggered solvers (`ensureLay`, `layN`, `DEEP`, `D3`, `mg`, `stag` paths), the whole-board ink keeper (`KEEP`, `inkSum`, `keepBufs`) and `inkfix`/comp. Then check that every level still plays.
- **Strip before a release push:**
  - `inkTest` hooks (`waterReset`, `ntools`, `keepDbg`, `keepCh`, `dbgPush`, `deepChk`, `lastTool`, `turbo`, `radial`, `readTex`)
  - the `EDDY_GLCHK` wrapper near the top of `v4.js`
  - `pushP` jitter (`jit`)
- **Unresolved report:** in classic, the ink seemed to trail behind the dots (white particles). Marius offered a video.
- **Untested:** unsqueeze with drains and in every Lab level.
- **Decision pending:** whether "Ink: smooth speeds" (`vsm`) and the wind stay once Marius has tried unsqueeze.
- **Changelog:** Marius keeps one as a claude.ai doc. Note changes for it.
