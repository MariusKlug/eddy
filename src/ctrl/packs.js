// the game after the tutorial: five chapters of ten levels, each rising in difficulty.
// world: 10 wide, 20 high, y up. rects in obs: centre x,y. fx, zones, fog: corner x,y.
const B = 0, P = 1, G = 2;   // blue, pink, gold
const up = (x, ink, y = 2.5) => ({ x, y, dx: 0, dy: 1, ink });
const down = (x, ink, y = 17.5) => ({ x, y, dx: 0, dy: -1, ink });
const side = (x, y, dx, ink) => ({ x, y, dx, dy: 0, ink });
const wall = (x, y, w, h, more) => ({ t: 'r', x, y, w, h, ...more });
const rock = (x, y, r, more) => ({ t: 'c', x, y, r, ...more });
const ring = (x, y, r = 1.25, more) => ({ x, y, r, ...more });
const lowHalf = [{ x: .3, y: .3, w: 9.4, h: 9.7 }];
const play = l => ({ play: true, ...l });

module.exports = [
  { name: 'By Hand', blurb: 'Just your hands and the water.', levels: [
    play({ name: 'w-s01', title: 'Nudge', par: 6, src: [up(5, P)], goals: [ring(8, 13)], zones: lowHalf, tools: {} }),
    play({ name: 'w-s02', title: 'Overhang', par: 7, src: [up(2, B)], goals: [ring(5.4, 14.3)], obs: [wall(2.75, 10.6, 4.9, .45)], zones: lowHalf, tools: {} }),
    play({ name: 'w-s03', title: 'Two Rooms', par: 8, src: [up(5, P)], goals: [ring(2.2, 16), ring(7.8, 16)], obs: [wall(5, 16, .45, 8)], zones: [{ x: .3, y: .3, w: 9.4, h: 11.5 }], tools: {} }),
    play({ name: 'w-s04', title: 'Crosswind', par: 7, src: [up(5, B)], goals: [ring(2, 16.5)], cur: [{ type: 'pump', x: 3, y: 12.5, a: 0, p: .5, r: 1.4 }, { type: 'pump', x: 7, y: 12.5, a: 0, p: .5, r: 1.4 }], zones: lowHalf, tools: {} }),
    play({ name: 'w-s05', title: 'Treacle', par: 6, src: [up(2, P)], goals: [ring(7.8, 14.5)], fx: [{ t: 'thick', x: .3, y: 9, w: 6.2, h: 5 }], obs: [wall(8.65, 10, 2.1, .45)], zones: [{ x: .3, y: .3, w: 9.4, h: 8.5 }], tools: {} }),
    play({ name: 'w-s06', title: 'Turnstile', par: 6, src: [up(2, B)], goals: [ring(7.5, 16.5)], obs: [wall(5, 9, 5.5, .45, { spin: .5 }), wall(2.5, 13, .45, 4)], zones: lowHalf, tools: {} }),
    play({ name: 'w-s07', title: 'Heavy Lifting', par: 7, dens: [1, 0, 0], src: [side(1, 9, 1, B)], goals: [ring(8, 15.5)], obs: [rock(5, 4, 1.4)], zones: [{ x: .3, y: .3, w: 9.4, h: 12 }], tools: {} }),
    play({ name: 'w-s08', title: 'Night Swim', par: 7, src: [up(5, P)], goals: [ring(8, 17)], lights: [{ x: 1.5, y: 9 }], fog: [{ x: 5.6, y: 11, w: 4.1, h: 8.7, lamp: 0 }], obs: [wall(7.6, 10.8, 4.2, .45)], zones: [{ x: .3, y: .3, w: 9.4, h: 10 }, { x: .3, y: 12, w: 4.9, h: 7.7 }], tools: {} }),
    play({ name: 'w-s09', title: 'Doorman', par: 9, src: [{ ...up(5, B), cyc: [0, 1], per: 7 }], goals: [ring(2.5, 14.5, 1.25, { req: [[.7, 1]] }), ring(7.5, 14.5, 1.25, { req: [null, [.7, 1]] })], obs: [wall(5, 15.25, .45, 9.5), wall(2.6, 10.6, 4.6, .45, { gate: 'tap' }), wall(7.4, 10.6, 4.6, .45, { gate: 'tap' })], zones: lowHalf, tools: {}, easy: true }),
    play({ name: 'w-s10', title: 'Hand Mixed', par: 8, src: [up(1.5, B), up(8.5, P)], goals: [ring(5, 16.5, 1.3, { req: [[.3, 1], [.3, 1]] })], obs: [rock(5, 9, 1.6), wall(5, 13, 4, .45, { slide: { dx: 2.2, dy: 0, per: 7 } })], zones: [{ x: .3, y: .3, w: 9.4, h: 11.5 }], tools: {}, easy: true })
  ] },
  { name: 'Undertow', blurb: 'Pull the ink where it should go.', levels: [
    play({ name: 'w-d01', title: 'First Pull', par: 1, src: [up(2, B)], goals: [ring(7.3, 11)], tools: { drain: 1 } }),
    play({ name: 'w-d02', title: 'Shelf', par: 1.5, src: [up(4, P)], goals: [ring(8, 14)], obs: [wall(4.45, 9, 8.3, .45)], tools: { drain: 1 } }),
    play({ name: 'w-d03', title: 'Both Sides', par: 2.4, src: [up(5, B)], goals: [ring(2.2, 15.5), ring(7.8, 15.5)], obs: [wall(5, 15, .45, 10)], tools: { drain: 2 } }),
    play({ name: 'w-d04', title: 'Down Under', par: 1.5, src: [down(5, G)], goals: [ring(5, 4.5)], obs: [wall(5.5, 9, 8.4, .45)], tools: { drain: 1 } }),
    play({ name: 'w-d05', title: 'Pinhole', par: 1.6, src: [up(2, P)], goals: [ring(8.1, 13.2)], obs: [wall(3.9, 9, 7.2, .45), wall(9.2, 9, 1, .45)], tools: { drain: 1 } }),
    play({ name: 'w-d06', title: 'Sinking Feeling', par: 1.2, dens: [1, 0, 0], src: [side(1.2, 17, 1, B)], goals: [ring(8.3, 8)], obs: [rock(5, 5, 1.5), wall(6.5, 11.5, 6.4, .45)], tools: { drain: 1 } }),
    play({ name: 'w-d07', title: 'Fizz', par: 1.5, dens: [0, 0, -1], src: [up(8.5, G)], goals: [ring(2, 9)], obs: [wall(5, 14, 9.4, .45), wall(5.4, 6, .45, 6)], tools: { drain: 1 } }),
    play({ name: 'w-d08', title: 'Sliding Door', par: 1.5, src: [up(2, P)], goals: [ring(7.5, 16.5)], obs: [wall(1.9, 11, 3.2, .45), wall(8.1, 11, 3.2, .45), wall(5, 11, 3.1, .45, { slide: { dx: 3.2, dy: 0, per: 7 } })], tools: { drain: 1 } }),
    play({ name: 'w-d09', title: 'Shortcut', par: 1.5, src: [up(2, B), { x: 8.8, y: 18.3, dx: 0, dy: -1, ink: 0, portal: true }], goals: [ring(8.5, 9.5)], cur: [{ type: 'drain', x: 1.5, y: 14.5, p: .6, to: 1 }], obs: [wall(7, 8.5, .45, 16.4)], tools: { drain: 1 } }),
    play({ name: 'w-d10', title: 'Lamplighter', par: 1.8, src: [up(2, P)], goals: [ring(8, 14)], lights: [{ x: 8.3, y: 6 }], fog: [{ x: 5.4, y: 10, w: 4.3, h: 9.7, lamp: 0 }], obs: [wall(7.6, 9.8, 4.2, .45)], tools: { drain: 2 } })
  ] },
  { name: 'Pressure', blurb: 'Push the water and the ink rides along.', levels: [
    play({ name: 'w-p01', title: 'Lift Off', par: 1.6, src: [side(.8, 4, 1, P)], goals: [ring(5, 15)], tools: { pump: 1 } }),
    play({ name: 'w-p02', title: 'Corner Pocket', par: 1.6, src: [up(3, B)], goals: [ring(8.4, 16)], obs: [wall(7.5, 13, 4.4, .45)], tools: { pump: 1 } }),
    play({ name: 'w-p03', title: 'Over the Top', par: 4, src: [up(2, G)], goals: [ring(8, 10.5)], obs: [wall(5, 8.5, .45, 16.4)], tools: { pump: 2 } }),
    play({ name: 'w-p04', title: 'Upstream', par: 4, src: [up(8.5, P)], goals: [ring(8, 17)], cur: [{ type: 'pump', x: 8.4, y: 8, a: Math.PI, p: .55, r: 1.4 }, { type: 'pump', x: 8.4, y: 12.5, a: Math.PI, p: .55, r: 1.4 }], obs: [wall(6.4, 10, .45, 12)], tools: { pump: 2 } }),
    play({ name: 'w-p05', title: 'Honey Pot', par: 2.4, src: [up(5, B)], goals: [ring(5, 17)], fx: [{ t: 'thick', x: 2.4, y: 7, w: 5.2, h: 7 }], tools: { pump: 2 } }),
    play({ name: 'w-p06', title: 'Shutter', par: 2.8, src: [up(2, P)], goals: [ring(8, 17)], obs: [wall(2.75, 11, 4.9, .45), wall(7.45, 11, 4.5, .45, { slide: { dx: 1.2, dy: 0, per: 7 } })], tools: { pump: 2 } }),
    play({ name: 'w-p07', title: 'Paint Job', par: 3, src: [up(2, B)], goals: [ring(2.2, 15, 1.25, { req: [null, [.7, 1]] })], fx: [{ t: 'conv', from: 0, to: 1, x: 6.4, y: 7, w: 3.2, h: 3.2 }], obs: [wall(3.8, 12, 7, .45)], tools: { pump: 2 }, easy: true }),
    play({ name: 'w-p08', title: 'Key and Lock', par: 2.8, src: [up(5, G)], goals: [ring(2, 8.5), ring(8, 17)], obs: [wall(6.4, 16, .45, 7.6), wall(8, 12.4, 3.4, .45, { gate: { goal: 0 } })], tools: { pump: 2 } }),
    play({ name: 'w-p09', title: 'Wormhole Run', par: 2.6, src: [up(2, B), { x: 1.5, y: 18.3, dx: 0, dy: -1, ink: 0, portal: true }], goals: [ring(5, 15)], cur: [{ type: 'drain', x: 8.8, y: 1.6, p: .5, to: 1 }], obs: [wall(3, 9, 5.4, .45), wall(6.6, 11, .45, 4)], tools: { pump: 2 } }),
    play({ name: 'w-p10', title: 'Windmill', par: 3.4, src: [up(2, P), up(8, P)], goals: [ring(5, 17)], obs: [wall(5, 10, 6, .45, { spin: .45 }), wall(5, 10, .45, 6, { spin: .45 })], cur: [{ type: 'pump', x: 5, y: 14, a: Math.PI, p: .35, r: 1.3, sweep: .9, per: 8 }], tools: { pump: 1, drain: 1 } })
  ] },
  { name: 'Recipes', blurb: 'Mixes, shares and limits.', levels: [
    play({ name: 'w-m01', title: 'Purple', par: 1.5, src: [up(2, B), up(8, P)], goals: [ring(5, 15, 1.3, { req: [[.3, 1], [.3, 1]] })], tools: { drain: 1 }, easy: true }),
    play({ name: 'w-m02', title: 'Mostly Blue', par: 2.4, src: [up(2, B), up(8, P)], goals: [ring(5, 15, 1.3, { req: [[.6, .85], [.15, .4]] })], obs: [rock(5, 8, 1)], tools: { drain: 1, pump: 1 }, easy: true }),
    play({ name: 'w-m03', title: 'Three Way', par: 3.2, src: [up(3.9, B), up(5, P), up(6.1, G)], goals: [ring(5, 15.5, 1.3, { req: [[.2, 1], [.2, 1], [.2, 1]] })], obs: [rock(1.5, 9, .8), rock(8.5, 9, .8)], tools: { drain: 1, pump: 2 }, easy: true }),
    play({ name: 'w-m04', title: 'Separation', par: 2.8, src: [up(2, B), up(5, G), up(8, P)], goals: [ring(2.5, 15.5, 1.25, { req: [[.35, 1], [0, .05], [.35, 1]] }), ring(7.5, 15.5, 1.25, { req: [null, [.7, 1]] })], obs: [wall(5, 15.5, .45, 9), wall(6.6, 4, .45, 7)], tools: { pump: 1, drain: 2 }, easy: true }),
    play({ name: 'w-m05', title: 'Half Painted', par: 2.2, src: [up(5, B)], goals: [ring(5, 16.5, 1.3, { req: [[.3, .7], [.3, .7]] })], fx: [{ t: 'conv', from: 0, to: 1, x: 6.2, y: 7, w: 3.4, h: 3 }], obs: [rock(5, 8.5, .9)], tools: { pump: 1, drain: 1 }, easy: true }),
    play({ name: 'w-m06', title: 'Strainer', par: 4.8, src: [up(4, B), up(8, P)], goals: [ring(2.2, 16, 1.25, { req: [[.3, 1], [.3, 1]] }), ring(7.8, 16, 1.25, { req: [[.7, 1]] })], fx: [{ t: 'filter', ink: 1, x: 5.4, y: 11, w: 4.3, h: .8 }], obs: [wall(5.2, 15.5, .45, 9)], tools: { pump: 2, drain: 2 }, easy: true }),
    play({ name: 'w-m07', title: 'Sink and Float', par: 1.4, dens: [1, 0, -1], src: [down(2, B, 17.5), up(2, G)], goals: [ring(8, 10, 1.3, { req: [[.3, 1], null, [.3, 1]] })], obs: [wall(4, 10, .45, 8)], tools: { pump: 1, drain: 1 }, easy: true }),
    play({ name: 'w-m08', title: 'Two Recipes', par: 4.4, src: [up(2, B), up(8, P)], goals: [ring(2.6, 15.5, 1.25, { req: [[.55, .85], [.15, .45]] }), ring(7.4, 15.5, 1.25, { req: [[.15, .45], [.55, .85]] })], obs: [rock(5, 9, 1.2)], tools: { pump: 2, drain: 2 }, easy: true }),
    play({ name: 'w-m09', title: 'Sunset', par: 2, src: [up(2, P), up(8, G)], goals: [ring(5, 16, 1.3, { req: [null, [.3, .7], [.3, .7]] })], fx: [{ t: 'conv', from: 2, to: 1, x: 6.5, y: 6, w: 3.2, h: 2.5 }], tools: { drain: 1, pump: 1 }, easy: true }),
    play({ name: 'w-m10', title: 'Palette', par: 6, src: [up(2, B), up(5, P), up(8, G)], goals: [ring(3.4, 14.5, 1.2, { req: [[.25, 1], [.25, 1]] }), ring(6.6, 14.5, 1.2, { req: [null, [.25, 1], [.25, 1]] }), ring(5, 18, 1.2, { req: [[.3, 1], null, [.3, 1]] })], fx: [{ t: 'filter', ink: 1, x: 3.5, y: 16.3, w: 3, h: 3.4 }], obs: [rock(5, 11.5, .9)], tools: { drain: 3, pump: 2 }, easy: true })
  ] },
  { name: 'Together', blurb: 'All at once, or not at all.', levels: [
    play({ name: 'w-l01', title: 'Twins', par: 2, hold: true, src: [up(5, B)], goals: [ring(2.5, 15), ring(7.5, 15)], tools: { drain: 2 } }),
    play({ name: 'w-l02', title: 'Near and Far', par: 2.3, hold: true, src: [up(5, P)], goals: [ring(2.5, 8), ring(7.5, 17)], obs: [rock(5, 11, 1.2)], tools: { pump: 1, drain: 1 } }),
    play({ name: 'w-l03', title: 'Fork', par: 2, hold: true, src: [up(5, G)], goals: [ring(2, 17), ring(8, 17)], obs: [wall(5, 13, .45, 8), rock(5, 8, 1.2)], tools: { pump: 2 } }),
    play({ name: 'w-l04', title: 'Each Their Own', par: 2.8, hold: true, src: [up(2, B), up(8, P)], goals: [ring(2.5, 15.5, 1.25, { req: [[.7, 1]] }), ring(7.5, 15.5, 1.25, { req: [null, [.7, 1]] })], obs: [wall(2.3, 8.5, 3.2, .45), wall(7.7, 8.5, 3.2, .45), rock(5, 12, 1)], tools: { drain: 2 }, easy: true }),
    play({ name: 'w-l05', title: 'Triangle', par: 3.4, hold: true, src: [up(5, B)], goals: [ring(2, 11), ring(8, 11), ring(5, 17.5)], obs: [rock(5, 11, 1)], tools: { drain: 3 } }),
    play({ name: 'w-l06', title: 'Balance Beam', par: 2.4, hold: true, src: [up(5, P)], goals: [ring(2, 16), ring(8, 16)], obs: [wall(5, 11, 7, .45, { spin: .35 })], tools: { pump: 2 } }),
    play({ name: 'w-l07', title: 'Shared Recipe', par: 4.4, hold: true, src: [up(2, B), up(8, G)], goals: [ring(3, 16, 1.25, { req: [[.3, 1], null, [.3, 1]] }), ring(7, 16, 1.25, { req: [[.3, 1], null, [.3, 1]] })], obs: [rock(5, 10, 1.3)], tools: { drain: 2, pump: 2 }, easy: true }),
    play({ name: 'w-l08', title: 'Echo', par: 2.2, hold: true, src: [up(2, B), { x: 8.8, y: 18.3, dx: 0, dy: -1, ink: 0, portal: true }], goals: [ring(2.5, 15), ring(8.3, 10)], cur: [{ type: 'drain', x: 1, y: 19, p: .4, to: 1 }], obs: [wall(6.6, 10, .45, 19.4)], tools: { pump: 2 } }),
    play({ name: 'w-l09', title: 'In the Dark', par: 3.8, hold: true, src: [up(5, G)], goals: [ring(2, 16), ring(8, 16)], lights: [{ x: 8.5, y: 5 }], fog: [{ x: 5.4, y: .3, w: 4.3, h: 19.4, lamp: 0 }], obs: [wall(5, 15, .45, 10)], tools: { pump: 1, drain: 2 } }),
    play({ name: 'w-l10', title: 'Clockwork', par: 4.6, hold: true, src: [up(2, B), up(8, P)], goals: [ring(2, 17), ring(8, 17), ring(5, 11.5, 1.2, { req: [[.3, 1], [.3, 1]] })], obs: [wall(5, 7, 4.5, .45, { spin: .5 }), rock(3.2, 13, .6), rock(6.8, 13, .6)], cur: [{ type: 'pump', x: 5, y: 16, a: -Math.PI / 2, p: .3, r: 1.2, pulse: .6, per: 6 }], tools: { drain: 3, pump: 1 }, easy: true })
  ] }
];
