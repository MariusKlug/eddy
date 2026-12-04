// new-mechanic levels for the sampler (validated by scripted solutions in tests7.json)
const NEW = {
  // ---------- moving parts
  'Wedge': { par: 1.8, hint: 'A shape splits the stream. Fill both pools.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 2, y: 15.5, r: 1.2 }, { x: 8, y: 15.5, r: 1.2 }], obs: [{ t: 'p', n: 3, x: 5, y: 9, r: 1.9, spin: .2 }], tools: { pump: 2 } },
  'Paddle': { flow: true, hint: 'The paddle keeps turning. Swipe the ink past it.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 1 }],
    goals: [{ x: 8, y: 16, r: 1.2 }], obs: [{ t: 'r', x: 5, y: 10, w: 7.4, h: .45, spin: .6 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'Pendulum': { par: 1.4, hint: 'A rock swings back and forth across the way.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 2 }],
    goals: [{ x: 5, y: 17, r: 1.3 }], obs: [{ t: 'c', x: 5, y: 10.5, r: 1.6, slide: { dx: 3, dy: 0, per: 8 } }], tools: { pump: 1 } },
  // ---------- weather
  'Gust': { flow: true, hint: 'A big current blows on and off. Swipe with its rhythm.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 8, y: 16, r: 1.2 }], cur: [{ type: 'pump', x: 5.5, y: 11, a: Math.PI, p: 1.3, r: 1.6, pulse: .5, per: 6 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 9 }], tools: {} },   // stroke only below the current, so its rhythm matters
  'Lighthouse': { par: 3, hint: 'This current sweeps from side to side.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 1 }],
    goals: [{ x: 1.5, y: 17.5, r: 1.1 }, { x: 8.5, y: 17.5, r: 1.1 }], cur: [{ type: 'pump', x: 5, y: 8, a: Math.PI / 2, p: .8, r: 1.1, sweep: .9, per: 8 }], obs: [], tools: { pump: 2 } },
  'River': { par: 2.2, hint: 'A strong river runs east. Get the ink across it.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 5, y: 15.5, r: 1.4 }], cur: [1.5, 5, 8.5].map(x => ({ type: 'pump', x, y: 10.5, a: 0, p: .4, r: 1 })), obs: [], tools: { drain: 1 } },
  // ---------- weight
  // the colour test: three sandboxes, the same layout, different palette and glow
  'Colours 1': { title: 'Set A', flow: true, nopar: true, tools: {}, goals: [], colours: 'new', third: 'gold', hint: 'New colours, soft glow.', src: [{ x: 1.2, y: 2, dx: .5, dy: 1, ink: 0 }, { x: 8.8, y: 2, dx: -.5, dy: 1, ink: 1 }, { x: 5, y: 18.5, dx: 0, dy: -1, ink: 2 }], obs: [{ t: 'c', x: 5, y: 9.5, r: 1 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },
  'Colours 2': { title: 'Set B', flow: true, nopar: true, tools: {}, goals: [], colours: 'new', third: 'cyan', hint: 'New colours with cyan, soft glow.', src: [{ x: 1.2, y: 2, dx: .5, dy: 1, ink: 0 }, { x: 8.8, y: 2, dx: -.5, dy: 1, ink: 1 }, { x: 5, y: 18.5, dx: 0, dy: -1, ink: 2 }], obs: [{ t: 'c', x: 5, y: 9.5, r: 1 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },
  'Colours 3': { title: 'Set C', flow: true, nopar: true, tools: {}, goals: [], colours: 'new', third: 'gold', glow: 'classic', hint: 'New colours, classic glow.', src: [{ x: 1.2, y: 2, dx: .5, dy: 1, ink: 0 }, { x: 8.8, y: 2, dx: -.5, dy: 1, ink: 1 }, { x: 5, y: 18.5, dx: 0, dy: -1, ink: 2 }], obs: [{ t: 'c', x: 5, y: 9.5, r: 1 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },
  'Three Inks': { flow: true, nopar: true, mono: true, tools: {}, goals: [], dens: [0, -1, 1], src: [{ x: 1.5, y: 16.67, dx: 1, dy: 0, ink: 0, rate: .6 }, { x: 1.5, y: 10, dx: 1, dy: 0, ink: 1, rate: .6 }, { x: 1.5, y: 3.33, dx: 1, dy: 0, ink: 2, rate: .6 }], obs: [{ t: 'r', x: 5, y: 13.33, w: 10, h: .3 }, { t: 'r', x: 5, y: 6.67, w: 10, h: .3 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },   // three stacked lanes, one colour: plain on top, light (bubbles) in the middle, heavy (grains) below
  'Colours 4': { title: 'Set D', colours: 'old', glow: 'classic', flow: true, nopar: true, tools: {}, goals: [], hint: 'Blue, pink and green, classic glow.', src: [{ x: 1.2, y: 2, dx: .5, dy: 1, ink: 0 }, { x: 8.8, y: 2, dx: -.5, dy: 1, ink: 1 }, { x: 5, y: 18.5, dx: 0, dy: -1, ink: 2 }], obs: [{ t: 'c', x: 5, y: 9.5, r: 1 }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },   // today's colours, for comparison
  'Your Look': { flow: true, nopar: true, diss: .16, tools: {}, goals: [], src: [{ x: 5, y: 18.95, dx: 0, dy: -1, ink: 0, rate: .6 }, { x: 1.05, y: 12.05, dx: .66, dy: .75, ink: 1, rate: .6 }, { x: 8.95, y: 12.05, dx: -.66, dy: .75, ink: 2, rate: .6 }], obs: [{ t: 'c', x: 5, y: 14.4, r: .9 }],   /* pumps as far from the top wall as the lower two are from the side walls; the side pumps aim a little high because the open space below pulls their ink down; circle at the triangle's centre, which looks right with the aim; ink 1 top, 2 left, 3 right */ zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }] },   // the first screen: pick colours, contrast and style; everything sits above the panel
  'Sediment': { par: 1.4, hint: 'Gold is heavy and sinks. A drain can pull it where you want.', dens: [0, 0, 1], src: [{ x: 5, y: 17.5, dx: 0, dy: -1, ink: 2 }],
    goals: [{ x: 5, y: 3, r: 1.4 }], obs: [{ t: 'r', x: 4.2, y: 10, w: 6.4, h: .45 }], tools: { drain: 1 } },
  'Bubbles': { par: 1.5, hint: 'Pink is light and rises. Guide it to the pool.', dens: [0, -1, 0], src: [{ x: 3, y: 3, dx: 0, dy: 1, ink: 1, rate: .8 }],
    goals: [{ x: 1.6, y: 16.8, r: 1.2 }], obs: [{ t: 'r', x: 4, y: 12, w: 8, h: .45 }], tools: { pump: 1 } },
  'Layers': { par: 2.4, hint: 'Pink up to the left, gold down to the right, both at once.', dens: [0, -1, 1],
    src: [{ x: 1.5, y: 10, dx: 1, dy: 0, ink: 2 }, { x: 8.5, y: 10, dx: -1, dy: 0, ink: 1 }],
    goals: [{ x: 8.2, y: 17, r: 1.3, req: [, [.7, 1]] }, { x: 1.8, y: 3, r: 1.3, req: [, , [.7, 1]] }],   // the natural drift lands in the wrong corners
    obs: [{ t: 'r', x: 6.5, y: 12, w: 7, h: .45 }, { t: 'r', x: 3.5, y: 8, w: 7, h: .45 }], tools: { pump: 2 } },
  // ---------- gates
  'Doorway': { flow: true, hint: 'Tap the gate to open it, then swipe the ink through.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 5, y: 16, r: 1.3 }], obs: [{ t: 'r', x: 5, y: 10, w: 10, h: .45, gate: 'tap' }], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'Chain': { par: 2, hint: 'The first pool opens the way to the second.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 2, y: 8.5, r: 1.2 }, { x: 8, y: 16, r: 1.2 }],
    obs: [{ t: 'r', x: 6, y: 14.5, w: .45, h: 11, gate: { goal: 0 } }, { t: 'r', x: 8, y: 9, w: 4, h: .45 }], tools: { pump: 1 } },
  'Sorter': { par: 1.4, hint: 'Open the gate for the colour that flows right now.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 0, cyc: [0, 2], per: 8 }],
    goals: [{ x: 2, y: 16, r: 1.2, req: [[.7, 1]] }, { x: 8, y: 16, r: 1.2, req: [, , [.7, 1]] }],
    obs: [{ t: 'r', x: 5, y: 15, w: .45, h: 10 }, { t: 'r', x: 2.3, y: 12, w: 4.4, h: .45, gate: 'tap' }, { t: 'r', x: 7.7, y: 12, w: 4.4, h: .45, gate: 'tap' }],
    cur: [{ type: 'drain', x: 8.8, y: 4, p: .4 }], tools: { pump: 1 } },
  // ---------- filters and paint
  'Sieve': { flow: true, hint: 'The band keeps gold out. Only blue gets through.', src: [{ x: 3, y: 3, dx: 0, dy: 1, ink: 0 }, { x: 7, y: 3, dx: 0, dy: 1, ink: 2 }],
    goals: [{ x: 5, y: 14.5, r: 1.3, req: [[.8, 1]] }], fx: [{ t: 'filter', ink: 2, x: .3, y: 8, w: 9.4, h: 1.2 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'Paint': { par: 2, hint: 'Blue that passes the box turns pink.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 8, y: 16, r: 1.2, req: [, [.7, 1]] }], fx: [{ t: 'conv', from: 0, to: 1, x: .8, y: 8, w: 3, h: 3.5 }], obs: [], tools: { drain: 1 } },
  'Half Paint': { par: 1.6, hint: 'This box paints slowly. A purple pool needs some of each.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 5, y: 16.5, r: 1.3, req: [[.3, 1], [.3, 1]] }], fx: [{ t: 'conv', from: 0, to: 1, x: .3, y: 8, w: 4, h: 4, k: 1 }], obs: [], tools: { pump: 2 } },
  // ---------- little things
  'Honey': { flow: true, hint: 'The dotted water is thick and slow. Swipe the ink around it.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }],
    goals: [{ x: 8, y: 16, r: 1.2 }], fx: [{ t: 'thick', x: 2.6, y: 6.5, w: 5.4, h: 7 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'One Shot': { par: 3, hint: 'This source runs out. Set up first, then let it flow.', src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 1, amount: 9 }],
    goals: [{ x: 8, y: 16, r: 1.2, leak: .01 }], obs: [{ t: 'c', x: 5, y: 10, r: 1.3 }], tools: { pump: 2 } },
  'Lamplighter': { flow: true, hint: 'No pools. Touch every lantern with ink.', src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 2 }],
    lights: [{ x: 2, y: 14 }, { x: 5, y: 17.5 }, { x: 8, y: 13 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  // ---------- portals
  'Wormhole': { par: 2.8, hint: 'The drain swallows ink and the far ring pours it out again.', src: [{ x: 3, y: 7, dx: 0, dy: 1, ink: 0 }, { x: 8, y: 5, dx: 0, dy: -1, ink: 0, portal: true }],
    goals: [{ x: 8, y: 16, r: 1.3 }], cur: [{ type: 'drain', x: 1, y: 1, p: .5, to: 1 }], obs: [{ t: 'r', x: 5, y: 10, w: .45, h: 20 }], tools: { pump: 2 } },
  'Detour Portal': { par: 2.4, hint: 'A portal, a gate and a pool. In that order.', src: [{ x: 2, y: 7, dx: 0, dy: 1, ink: 1 }, { x: 8.2, y: 4, dx: 0, dy: -1, ink: 1, portal: true }],
    goals: [{ x: 8, y: 10, r: 1.1 }, { x: 5, y: 17, r: 1.3 }], cur: [{ type: 'drain', x: 1, y: 1, p: .5, to: 1 }],
    obs: [{ t: 'r', x: 5, y: 7, w: .45, h: 14 }, { t: 'r', x: 5, y: 14.2, w: 10, h: .45, gate: { goal: 0 } }], tools: { pump: 2 } },
// ---------- plan v2: new levels
  'First Swipes': { flow: true, src: [{ x: 4, y: 3, dx: 0, dy: 1, ink: 0, rate: .8 }], goals: [{ x: 7.2, y: 12.5, r: 1.5 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'Reach': { nopar: true, src: [{ x: 2, y: 2.5, dx: 1, dy: 0, ink: 1 }], goals: [{ x: 7.5, y: 17, r: 1.2 }], obs: [], tools: { pump: 1 } },   // the pool is far: a pump at 100% runs out of push, about 150%+ gets there
  'Gentle': { par: .6, src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 1 }], goals: [{ x: 6.4, y: 6.5, r: 1.2 }], obs: [], tools: { pump: 1 } },   // the pool is close: a weak pump (30-60%) fills it, a strong one only costs power
  'Two Colours': { nopar: true, src: [{ x: 2.4, y: 3, dx: 0, dy: 1, ink: 0 }, { x: 7.6, y: 3, dx: 0, dy: 1, ink: 1 }],   // two separate halves: each stream needs its own pump
    goals: [{ x: 2, y: 16, r: 1.3, req: [[.6, 1]] }, { x: 8, y: 16, r: 1.3, req: [, [.6, 1]] }],
    obs: [{ t: 'r', x: 5, y: 10, w: .5, h: 20 }, { t: 'r', x: 2.4, y: 8.5, w: 3.4, h: .5 }, { t: 'r', x: 7.6, y: 8.5, w: 3.4, h: .5 }], tools: { pump: 2 } },
  'Stretch': { par: 1.9, src: [{ x: 6.5, y: 3, dx: 0, dy: 1, ink: 2 }], goals: [{ x: 1.6, y: 15, r: 1.2 }], obs: [],   // a level drain competes for the ink
    cur: [{ type: 'drain', x: 8.6, y: 15, p: 1 }], tools: { drain: 1 } },   // level drain at pool height: yours at 100% gets the pool halfway, about 190% fills it
  'Second Light': { par: .8, src: [{ x: 5, y: 3, dx: 0, dy: 1, ink: 1 }], goals: [{ x: 2.6, y: 15.5, r: 1.3 }], obs: [], tools: { pump: 1 } },
  'Decoy': { par: 1.2, src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 2 }], goals: [{ x: 6.5, y: 15.5, r: 1.3 }], obs: [],
    pre: [{ type: 'pump', x: 7.5, y: 6, a: Math.PI * .85, p: 1.5, decoy: true }], tools: { pump: 2 } },
  'Closed Room': { flow: true, src: [{ x: 1.6, y: 2.4, dx: 0, dy: -1, ink: 0 }, { x: 8, y: 9.4, dx: 0, dy: 1, ink: 0, portal: true }],
    goals: [{ x: 8, y: 13, r: 1.2 }], cur: [{ type: 'drain', x: 4.6, y: 18.4, p: .35, to: 1 }],
    obs: [{ t: 'r', x: 8.25, y: 16.2, w: 4.5, h: .5 }, { t: 'r', x: 8.25, y: 8.3, w: 4.5, h: .5 }, { t: 'r', x: 6.2, y: 12.25, w: .5, h: 8.4 }],
    zones: [{ x: .3, y: .3, w: 5.6, h: 19.4 }], tools: {} },
  'Spark': { flow: true, src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 2 }], goals: [{ x: 7, y: 16, r: 1.3 }], lights: [{ x: 2, y: 9 }],
    fog: [{ x: .3, y: 11, w: 9.4, h: 8.7, lamp: 0 }], obs: [], zones: [{ x: .3, y: .3, w: 9.4, h: 19.4 }], tools: {} },
  'Hidden Way': { par: 2.6, src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }], goals: [{ x: 8.2, y: 16.5, r: 1.2 }], lights: [{ x: 3.4, y: 13 }],
    fog: [{ x: 5, y: .3, w: 4.7, h: 19.4, lamp: 0 }], obs: [{ t: 'c', x: 7.6, y: 10.5, r: 1.2 }, { t: 'r', x: 7.4, y: 13.5, w: 3.6, h: .4 }], tools: { pump: 2 } },
  'Three Lights': { flow: true, h: 30, camY: 8, src: [{ x: 5, y: 2.5, dx: 0, dy: 1, ink: 1 }], goals: [{ x: 6, y: 27, r: 1.3 }],
    lights: [{ x: 2.2, y: 8.5 }, { x: 7.8, y: 15 }, { x: 2.6, y: 21.5 }],
    fog: [{ x: .3, y: 10.5, w: 9.4, h: 6.5, lamp: 0 }, { x: .3, y: 17, w: 9.4, h: 6.5, lamp: 1 }, { x: .3, y: 23.5, w: 9.4, h: 6.2, lamp: 2 }],
    obs: [{ t: 'r', x: 3.45, y: 13.5, w: 6.3, h: .45 }, { t: 'r', x: 6.65, y: 20, w: 6.1, h: .45 }], zones: [{ x: .3, y: .3, w: 9.4, h: 29.4 }], tools: {} },
  'Honey Shot': { par: 3, src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 1, amount: 11 }], goals: [{ x: 8, y: 16, r: 1.2, leak: .01 }],
    fx: [{ t: 'thick', x: 2.6, y: 6.5, w: 5.4, h: 7 }], obs: [], tools: { pump: 2 } },
  'Finale': { par: 3, src: [{ x: 2, y: 3, dx: 0, dy: 1, ink: 0 }, { x: 8, y: 3, dx: 0, dy: 1, ink: 2 }],
    goals: [{ x: 2, y: 16, r: 1.2, req: [[.8, 1]] }, { x: 8, y: 16, r: 1.2, req: [, , [.7, 1]] }],
    fx: [{ t: 'filter', ink: 2, x: .3, y: 9, w: 4.4, h: 1.2 }], obs: [{ t: 'r', x: 5, y: 12.5, w: .4, h: 15 }, { t: 'r', x: 7.65, y: 13.5, w: 4.7, h: .4, gate: { goal: 0 } }], tools: { pump: 3 } },

  // ---------- the overkill tank: every mechanic at once, pinch to zoom
  'Everything': { par: 5, w: 20, h: 30, camX: 10, camY: 8, dens: [0, 0, 1],
    src: [{ x: 3, y: 2.5, dx: 0, dy: 1, ink: 0 }, { x: 17, y: 2.5, dx: 0, dy: 1, ink: 1 }, { x: 10, y: 28.6, dx: 0, dy: -1, ink: 2, rate: .8 },
          { x: 17, y: 27.4, dx: 0, dy: -1, ink: 0, portal: true }],
    goals: [{ x: 10, y: 9, r: 1.4, req: [[.3, 1], [.3, 1], [0, .15]] }, { x: 4, y: 15.5, r: 1.3, req: [, , [.7, 1]] }, { x: 17, y: 22.5, r: 1.3, req: [[.7, 1]] }],
    cur: [{ type: 'drain', x: 1.4, y: 21, p: .45, to: 3 }, { type: 'pump', x: 16.5, y: 13, a: Math.PI / 2, p: .6, r: 1.2, pulse: .5, per: 7 }],
    fx: [{ t: 'filter', ink: 2, x: 6.2, y: 11.2, w: 7.6, h: 1 }],
    lights: [{ x: 7.6, y: 19.5 }],
    fog: [{ x: .3, y: 10, w: 6.1, h: 14, lamp: 0 }],
    obs: [{ t: 'c', x: 7.4, y: 14.5, r: .6 }, { t: 'c', x: 10, y: 15.6, r: .6 }, { t: 'c', x: 12.6, y: 14.5, r: .6 }, { t: 'c', x: 8.7, y: 17.4, r: .55 }, { t: 'c', x: 11.3, y: 17.4, r: .55 },
          { t: 'r', x: 10, y: 21.5, w: 6, h: .45, spin: .4 },
          { t: 'r', x: 10, y: 25.5, w: 6, h: .45, gate: 'tap' }, { t: 'r', x: 3.65, y: 25.5, w: 6.7, h: .45 }, { t: 'r', x: 13.6, y: 25.5, w: 1.6, h: .45 },
          { t: 'r', x: 14.2, y: 24.75, w: .45, h: 10 }, { t: 'r', x: 17.1, y: 19.9, w: 5.4, h: .45 }],
    zones: [{ x: 6, y: .3, w: 8, h: 5.5 }], tools: { pump: 3, drain: 1 } },
};