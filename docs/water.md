# How Eddy's water got here

Eddy's water is the classic grid solver it started with. The only change is that the ink is carried through it (first pushed) instead of copied. Between 3 and 4 December 2026 we tried several stronger solvers. Each one made the ink more exact, but each one also changed how the water feels, so each one was dropped. This page records what was tried and why it went.

All the removed code is still in git: commit `0c9d134`, `src/v4.js`, is the last version that has every solver in it.

## The water that stayed

- **Grid:** one speed per cell (a collocated grid). Each step runs 24 Jacobi pressure passes. That is too few to finish the pressure solve, so the water stays slightly compressible: a push is felt only nearby, and water can be squeezed a little against a wall.
- **Swirl boost:** vorticity confinement at strength 14 keeps small eddies alive.
- **Slowing down:** the water loses speed at a rate of 0.25 per second.
- **Drains and ring pulls:** they remove water and the ink in it. Nothing compensates for this locally.

Players liked how this water feels, and every replacement was judged against it.

## The ink problem

The original solver **copied** the ink. Each step, every pixel looked up where its water had come from and took the ink found there (semi-Lagrangian advection). This method does not keep track of how much ink there is:

- Where the incompletely solved water squeezes, ink appears from nowhere. Where it spreads, ink is lost. In Marius's words (3 Dec): "the old solver made ink up".
- Ink is stored in half precision, and rounding shaves a little off it every step, so over minutes the ink faded away. The first fix was random rounding in the copy step: the phone's rounding mode is measured once at startup (`HALF_ROUND`), and each value is rounded up or down at random in proportion, so on average nothing is lost.

## What was tried

| Attempt | Idea | What happened | Verdict |
|---|---|---|---|
| Multigrid pressure (`mg`) | Solve the pressure fully on a stack of halved grids, so the water cannot be squeezed at all. | A push or a drain is felt across the whole board at once. Drains pulled far harder, so a separate pull scale was needed: 30% matched the old feel, 25% was too weak (Marius, 3 Dec). | Dropped. "The full reach felt like magnets" (3 Dec evening). |
| Staggered grid (`stag`, `stagj`) | Store sideways speeds on the left edge of each cell and upward speeds on the bottom edge, so what leaves one cell is exactly what enters the next. Ink traced along curved paths (2nd and 4th order) and read speeds that blend only along their own axis. `stagj` used the classic 24 passes instead of multigrid. | The ink was much more exact. The water felt different, and the staggered fetch later crashed the Windows (D3D11) shader compiler. | Dropped with multigrid. |
| Give / reach (`give`) | Treat the water as a sheet that can rise and sink a little, so pressure fades over a few units instead of reaching the whole board. Water pushed into a closed pocket bulges there and springs back. | It did not help pockets: whether ink slipped through a narrow gap was still down to chance. | Off (tested 3 Dec). |
| Sharper transport (`sharp`) | MacCormack advection for the water: carry forward, carry back, then correct by half the round trip's error. Without it, the in and out streams in a narrow gap smear into each other and the gap acts like a plug. | No lasting gain. | Dropped. |
| Two or more layers (`layers`) | A thin sheet in 2 to 10 layers. Swipes and pumps push the top layer; pressure balances only the total. Water pushed into a pocket can sink under itself and flow back out below, carrying its ink. | It worked mechanically, but the water felt different and cost several times as much to run. | Dropped. |
| Deep water (`deep`) | The top layer answers a push locally, like the classic solver. Whatever gets squeezed sinks into a deep layer and comes back up where the top spreads, with its ink, so no ink is made or lost. Drains drew on the deep water within their reach. | Same as layers. | Dropped. |
| 3D water (`3d`) | A few stacked layers, each with its own pressure, joined to the layers above and below the way neighbouring cells are joined sideways. | Same as layers, and the most expensive option. | Dropped. |
| 3D-like drains (`drainR`) | A drain takes its water from within a few units of itself, as if from below, instead of from the whole basin. | Only meaningful with the full solvers. | Dropped with them. |
| Ink keeper (`keep`) | After each step, sum each colour over the whole board on the GPU and scale it back to its total before the water moved. Needs full-precision render targets. | It restores the total, but it can't stop ink from piling up in one place and thinning in another. | Dropped. |
| Ink fix (`inkfix`) | Measure how much the finished water still squeezes or spreads at each spot, and make the copied ink denser or thinner to match. | It blows up wherever the few passes leave a steady squeeze, such as water pushed against a wall. | Dropped. |

On 4 December the original solver became the default again. The others "changed how the water feels" (Marius, 4 Dec).

## Pushed ink: the fix that stayed

Pushed ink keeps the original water and changes only how the ink moves.

1. **Scatter instead of copy.** Every ink pixel is sent forward to the spot its water reaches (2nd-order path) and shared over the four pixels around that spot, with weights that add up to exactly one. Ink can now only move. Where the water squeezes, ink piles up; where it spreads, ink thins; and a wall stops it: a short binary search finds the last open spot before the wall. Drains, rings and fading are applied afterwards.
2. **Blend rounding.** The four shares are added by GPU blending in half precision, and GPUs round that sum differently: some round to nearest, others round down. Rounding down shaves ink off every step, which was the cause of ink vanishing over time. `blendRounding()` measures the GPU's behaviour once at startup, and a matching tiny random wobble (one rounding step) makes the sum round up as often as down. This is "the ink fix".
3. **Look defaults.** While ink was still being lost, the pushed solver ran with 1.25× ink from each source, 5% fade per second and a curve stretch of 3.5 to compensate. With the loss fixed, these went back to 1× ink and curve 3, and the fade settled at 7% (Marius, 4 Dec).

## The worm pattern and unsqueeze

Calm water with pushed ink showed a fine grid of worms. The cause: the ink read speeds blended between two neighbouring cells, so it felt a squeeze across a single cell. The pressure step measures across two cells and never corrects that. The swirl boost keeps feeding this cell-scale noise.

| Attempt | What it does | Status |
|---|---|---|
| Smooth speeds (`vsm`) | Averages the speeds the ink reads over a small box, hiding the checkerboard. | Removed from the water window (5 Dec); `inkTest.vSm` only. |
| Jitter (`jit`) | A small random shift per ink pixel turns any regular pattern into grain. | Test only, to be removed. |
| Boost skips cell wiggles (`vcs`) | The swirl boost follows only swirls larger than one cell. | In the water window. |
| **Unsqueeze** (`macn`, 8 passes) | The ink gets its own flow on the edges between cells (each edge takes the average of its two cells). Then 8 Jacobi passes, started from zero each step, remove only the close-range squeeze, with drains and springs included. Wide flows stay as the water has them. | **Default.** In calm water, the squeeze the ink sees dropped from 1.88 to 0.10 rms. |
| **Per-edge speeds** (`rt0`) | Inside a cell, the ink reads the sideways edge speed blended only sideways and the upward one only upward, so the flow inside a cell squeezes nowhere. Before, both were blended in both directions, which left a squeeze between rows that unsqueeze cannot see; passes beyond 2 changed nothing. | **Default** (5 Dec). The vertical streaks in the plume are gone. Unsqueeze now matters again: 0 passes shows worms, 8 is clean, 32 cleaner still. |

## Fine streaks in slow water, and carried ink (5 Dec)

Marius: fine streaks in slow flow, unchanged by unsqueeze passes beyond 4, by "skips cell wiggles" or by the swirl boost, and absent with copied ink.

**Cause: the scatter itself.** Pushing every pixel to where its centre goes and sharing it bilinearly keeps even ink even only where the displacement is the same linear map across neighbouring pixels. Per-edge speeds change their stretch from one cell to the next, and the sideways speed jumps at every cell edge, so pixels next to an edge get one cell's squeeze in x and the other's in y. The error sits on the pixel lines along the cell edges. Evidence:
- In double precision in JS, with the real frozen edge flow, one push step of even ink leaves 9.1e-3 rms; the GPU gives 9.14e-3. Precision and blending are excluded; Euler instead of RK2 changes nothing.
- An exactly divergence-free smooth field (B-spline stream function) still leaves 2.3e-3 per step. The error depends on how far the ink moves, not on speed, and in steady slow flow it builds up on the same pixels.
- Copying (gathering) keeps even ink even for any flow, which is why copied ink has no streaks, but it makes and loses ink.

**Fix: carried ink** (`P.flux`, default; the water window's "Ink" row keeps pushed and copied to compare). The ink moves across pixel edges (first Lin-Rood flux form, see below for the change): each pixel edge gets the flow through it from the edge flow, and what leaves one pixel enters its neighbour, so ink is conserved exactly. More than one pixel per step is handled (whole pixels plus a slice with a limited slope). Even ink now changes only by the edge flow's real squeeze: in JS, the error minus the pixel divergence is 0.000.

**Second cause: the unsqueeze solve.** It used the water's plain Jacobi pass, under which a checkerboard squeeze flips sign every pass and never shrinks. That is why passes beyond about 4 did nothing. Weighted Jacobi (0.8) shrinks it by 0.6 per pass. The water's own pressure solve is unchanged.

Even ink, p-paint after 10 s, then 240 steps (rms ×1e-3 of pixel-to-pixel differences): pushed 72, carried 31 (128 passes 6.5), carried with weighted Jacobi at 8 passes 4.7, copied 4.4. Pixel-to-pixel noise across a cell edge versus inside a cell, in real play: pushed 2.35×, carried 0.7 to 1.3×. What texture remains follows the swirl boost (curl 0: carried and copied equal); copied ink shows the same eddies, blurred.

GPU per water step: copied 0.5 ms, carried 0.9 ms, pushed 1.3 ms.

**Lag and negative ink in swipes (5 Dec, evening).** Marius: carried ink lags behind fast water. Swipes move the water 17 to 44 pixels per step, not 3 as claimed above, and the shader stopped at 8, so the ink's centre moved only 0.7 of the flow. Lifting the cap exposed a second fault: each pixel edge's reach was a straight line from the speed at the edge, and where a swipe's flow changes by more than a pixel per pixel, neighbouring edges overtake each other and the pixel between them gives away more ink than it has. Lin-Rood went down to −0.5 at reach 8 (visible as a blocky smear) and to −100 at reach 64; a midpoint trace and 1D passes per axis did not help. Fix: one 1D pass per axis, and each edge traced back exactly through the edge flow, which is linear inside a water cell, so the motion there is exponential and two traces never cross. Ink stays ≥ 0, keeps up with the flow like pushed ink, conserves exactly as before, and even ink in slow water is unchanged (4.85 vs 4.89 ×1e-3 after 240 steps). GPU cost unchanged (0.8 ms).

The water window's "Ink" row then picked one of three, each with fixed settings: **carried** (default), **pushed** (per-edge speeds, no smoothing, keep even off, unsqueeze as set) and **classic** (copied). The rows for keep even, speeds in a cell and smooth speeds went.

**Pushed and classic removed (5 Dec, 6.01).** Carried ink is the only ink. Pushed left streaks in slow water and bright dots at walls and needed the blend-rounding wobble; classic makes and loses ink. Commit `f24a8da` is the last with both (`pushP`, `P.inkCopy`, `inkc`, `blendRounding()`'s blend measurement, `inkTest.push1`, the keep-even path in `P.kscale`). Only the plain-write rounding measurement (`HALF_TR`, for SR) stays.

## Squares from the axis splitting, and evening them out (7 to 8 Dec, `c456152`)

Marius, S24+: squares in the swirls out of a finished ring and after fast swipes (worst in Around), traces in the eddies of a plain plume. Substeps 2 helped but cost ~1.45 ms per frame on the phone. "There must be a way to improve the algorithm of how the substep works, because this is only a symptom."

**Cause.** Carried ink moves in two 1D passes, one per axis. The first pass squeezes the ink by how the edge flow changes along its axis. Within a water cell that squeeze is nearly the same in every pixel row (with smooth flow, `corr()` is constant per cell), so it jumps at the borders of cells along the other axis. The second pass then carries that jump a pixel or two past each border. Every step, pixels near cell borders end up ~1% too dark or too light, the same in every cell, so it builds a grid. The error grows with the square of the move per step (∝ dt²), which is why substeps helped: two halve it for twice the passes. Measure: set the ink even (1), run one step, take the part that repeats every cell (the ink minus its one-cell box mean). Around after swipes, 3/4/5 px per cell: 0.86/0.91/0.95%.

**Tried and dropped first.** 7 Dec: ink-only cut cells at the rim, free-slip water advection at walls, Strang splitting (3 passes), a speed-faded Easter correction. 8 Dec: blurring the edge flow, a path-averaged edge flow at cell resolution, carrying ink per unit of water through the second pass (worse, and negative ink), Strang splitting again, `corr()` never fading, more unsqueeze passes. 6 Dec, against stars in fast swirls: a plain Easter correction (below) made every swirl core dark.

**Related technique.** Atmospheric chemistry models face the same problem: split advection in a divergent flow distorts mixing ratios. Easter (1993, "Two modified versions of Bott's positive-definite numerical advection scheme", Monthly Weather Review 121, 297–304) moves a uniform field of "air" with the same split scheme and divides the tracer by it. Applied per pixel here, that also undoes the water's real squeeze: the water really leaves swirl cores after swipes, so the cores went dark.

**Fix (`iwc`, water window "Ink: even out cell pattern", on by default).** Divide only by the part of the squeeze that varies within a cell:
1. The dye's alpha channel was unused. The step's first flux pass reads it as 1 everywhere (`uW`), so alpha starts as even water W.
2. Both passes carry alpha like the ink, so W ends up with this step's splitting error plus the real squeeze.
3. `kscale` (the fade pass, which runs anyway) multiplies the ink by box_k(W) / W: the mean of W over a one-cell box (k taps, k = ink px per cell, half weights at both ends when k is even so the box spans exactly one cell) divided by W at the pixel.

The error repeats every cell, so the one-cell box separates it from everything larger: the pattern inside cells goes, the squeeze at cell scale and above stays. It works because the error comes mostly from the flow, not the ink, so even water and real ink get nearly the same factor. No extra pass and no extra texture.

**Results.** Even ink, Around, one step, cell-scale part 0.86/0.91/0.95% → 0.19/0.20/0.18% (substeps 2 alone 0.47%, both 0.10%). 10 steps 1.12 → 0.34%. Drains plume, 10 steps 0.79 → 0.21%. Real ink: the ring's squares and the plume's crosshatch after swipes are gone by eye. Not exactly conservative: −0.002% of the ink per step. Desktop cost within noise (whole step 0.257 → 0.260 ms at 640×1240 ink); on the phone, k² reads per pixel in `kscale`, unmeasured.

**Left.** The ~0.2% that stays is the part of the splitting error that depends on the ink's own shape, which even water cannot see. The empty swirl cores after swipes are real squeeze. As far as I know, the one-cell box (dividing only by the sub-cell part) is not published, but it was not searched for.

## Other look and feel tools

- **Swirl mixing** (`tmix`): where the water spins fast, ink trades with its neighbours one water cell away, in both directions alike. Eddies fill in and colours blend, and the total stays exact. On by default.
- **Colour spread** (`spread`): only the colour blends with the ink up to four pixels around. Thin stripes of two colours turn into their mix, and each spot keeps its own amount of ink.
- **Wind** (`wind`): the curl of layered value noise, so gusts of many sizes swirl and pass without squeezing the water. Removed 5 Dec (Marius).

## Water window options for comparison (5 Dec)

- **Ink: copied (old)** (`inkc`, removed in 6.01): the original semi-Lagrangian ink from `0c9d134`, with its fade, drains and springs, to compare against pushed ink. It makes and loses ink, so the same splat looks bigger (the solved-ring swirls were tuned on it and were raised 2.4× for pushed ink).
- **Thick** (`visc`): blends each speed toward the average of its four neighbours, walls counted as still.
- **Pressure memory** (`pmem`): how much of the last step's pressure the solver starts from (0.8 before, the default). Higher acts like more passes.

## Windows note

On Windows, browsers translate the shaders to Direct3D (HLSL). In December 2026, a valid ternary in the staggered fetch crashed the D3D11 shader compiler. The Lab went black in Chrome and Firefox on Windows but worked on phones. With the staggered solvers gone, that code is gone too.
