  // the recording page's own chapter: two landscape levels sized for a 16:10 screen (build4.py appends it to the Lab's chapters)
  { name: "Rec", blurb: "Two large levels for a computer screen.", levels: [
    { name: "r-garden", title: "Garden", play: true, easy: true, whole: true, par: 4, w: 32, h: 20,
      src: [{ x: 4, y: 2.5, dx: 0, dy: 1, ink: 0 }, { x: 12, y: 2.5, dx: 0, dy: 1, ink: 1 }, { x: 20, y: 2.5, dx: 0, dy: 1, ink: 2 }, { x: 28, y: 2.5, dx: 0, dy: 1, ink: 0 }],
      goals: [{ x: 6, y: 12.5, r: 1.6 }, { x: 13, y: 13.5, r: 1.6 }, { x: 19, y: 13.5, r: 1.6 }, { x: 26, y: 12.5, r: 1.6 }],
      cur: [{ type: "pump", x: 16, y: 10, a: 1.5707963267948966, p: 0.3, r: 1.6, sweep: 0.9, per: 12 }],
      obs: [{ t: "c", x: 8, y: 9, r: 0.9 }, { t: "c", x: 24, y: 9, r: 0.9 }, { t: "r", x: 16, y: 6, w: 4.5, h: 0.45, spin: 0.2 }],
      zones: [{ x: 0.3, y: 0.3, w: 31.4, h: 19.4 }], tools: { pump: 2, drain: 4 } },
    { name: "r-locks", title: "Locks", play: true, whole: true, par: 3, w: 32, h: 20, dens: [0, 0, 1],
      src: [{ x: 2, y: 2.5, dx: 0, dy: 1, ink: 0 }, { x: 12.5, y: 2.5, dx: 0, dy: 1, ink: 1 }, { x: 22.5, y: 9, dx: 0, dy: -1, ink: 2 }, { x: 30, y: 2.5, dx: 0, dy: 1, ink: 0 }],
      goals: [{ x: 4.5, y: 15.5, r: 1.3 }, { x: 12, y: 10, r: 1.3, req: [[0.3, 1], [0.3, 1]] }, { x: 19.5, y: 5, r: 1.3, req: [null, null, [0.7, 1]] }, { x: 27, y: 9, r: 1.3, req: [[0.25, 0.75], null, [0.25, 0.75]] }],
      lights: [{ x: 17.3, y: 17.5 }], fog: [{ x: 16.3, y: 0.3, w: 7.5, h: 19.4, lamp: 0 }],
      obs: [{ t: "r", x: 8, y: 4, w: 0.45, h: 8 }, { t: "r", x: 8, y: 9.5, w: 0.45, h: 3, gate: { goal: 0 } }, { t: "r", x: 8, y: 15.5, w: 0.45, h: 9 },
        { t: "r", x: 16, y: 7.25, w: 0.45, h: 14.5 }, { t: "r", x: 16, y: 16.25, w: 0.45, h: 3.5, gate: { goal: 1 } }, { t: "r", x: 16, y: 19, w: 0.45, h: 2 },
        { t: "r", x: 24, y: 1, w: 0.45, h: 2 }, { t: "r", x: 24, y: 3.5, w: 0.45, h: 3, gate: { goal: 2 } }, { t: "r", x: 24, y: 12.5, w: 0.45, h: 15 },
        { t: "c", x: 4, y: 7, r: 0.8 }, { t: "r", x: 12, y: 15, w: 3.5, h: 0.45, spin: 0.35 }, { t: "c", x: 27.5, y: 15, r: 0.9 }],
      zones: [{ x: 0.3, y: 0.3, w: 7.4, h: 19.4 }], tools: { pump: 3, drain: 2 } }] }
