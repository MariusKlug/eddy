# How Eddy's water got here

Eddy's water is the classic grid solver it started with. The only change is that the ink is pushed through it instead of copied. Between 3 and 4 December 2026 we tried several stronger solvers. Each one made the ink more exact, but each one also changed how the water feels, so each one was dropped. This page records what was tried and why it went.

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
| Smooth speeds (`vsm`) | Averages the speeds the ink reads over a small box, hiding the checkerboard. | In the water window; whether it stays is undecided. |
| Jitter (`jit`) | A small random shift per ink pixel turns any regular pattern into grain. | Test only, to be removed. |
| Boost skips cell wiggles (`vcs`) | The swirl boost follows only swirls larger than one cell. | In the water window. |
| **Unsqueeze** (`macn`, 8 passes) | The ink gets its own flow on the edges between cells (each edge takes the average of its two cells). Then 8 Jacobi passes, started from zero each step, remove only the close-range squeeze, with drains and springs included. Wide flows stay as the water has them. | **Default.** In calm water, the squeeze the ink sees dropped from 1.88 to 0.10 rms. |
| **Per-edge speeds** (`rt0`) | Inside a cell, the ink reads the sideways edge speed blended only sideways and the upward one only upward, so the flow inside a cell squeezes nowhere. Before, both were blended in both directions, which left a squeeze between rows that unsqueeze cannot see; passes beyond 2 changed nothing. | **Default** (5 Dec). The vertical streaks in the plume are gone. Unsqueeze now matters again: 0 passes shows worms, 8 is clean, 32 cleaner still. |

## Other look and feel tools

- **Swirl mixing** (`tmix`): where the water spins fast, ink trades with its neighbours one water cell away, in both directions alike. Eddies fill in and colours blend, and the total stays exact. On by default.
- **Colour spread** (`spread`): only the colour blends with the ink up to four pixels around. Thin stripes of two colours turn into their mix, and each spot keeps its own amount of ink.
- **Wind** (`wind`): the curl of layered value noise, so gusts of many sizes swirl and pass without squeezing the water. Removed 5 Dec (Marius).

## Water window options for comparison (5 Dec)

- **Ink: copied (old)** (`inkc`): the original semi-Lagrangian ink from `0c9d134`, with its fade, drains and springs, to compare against pushed ink. It makes and loses ink, so the same splat looks bigger (the solved-ring swirls were tuned on it and were raised 2.4× for pushed ink).
- **Thick** (`visc`): blends each speed toward the average of its four neighbours, walls counted as still.
- **Pressure memory** (`pmem`): how much of the last step's pressure the solver starts from (0.8 before, the default). Higher acts like more passes.

## Windows note

On Windows, browsers translate the shaders to Direct3D (HLSL). In December 2026, a valid ternary in the staggered fetch crashed the D3D11 shader compiler. The Lab went black in Chrome and Firefox on Windows but worked on phones. With the staggered solvers gone, that code is gone too.
