(() => {
  const MAIN = __MAIN__;
__NEW__
  const all = {};
  for (const c of MAIN) for (const l of c.levels) all[l.name] = Object.assign(JSON.parse(JSON.stringify(l)), c.area === 'flow' ? { flow: true } : {});
  // Lab-only adjustments to main-game levels (round 3 playtest)
  const TWEAK = {
    'Detour': { par: 1.7, pre: [{ type: 'pump', x: 8.6, y: 17, a: -Math.PI / 2, p: 1 }] },   // one of the two pumps sits uselessly in a corner: move it
    'Second Light': { par: 2 },   // one pump can never use more than 2.0, so this par always gives three stars
    'Fork': { obs: [{ t: 'p', n: 3, x: 5, y: 12, r: 1.5, rot: Math.PI }] },   // a wedge pointing down splits the stream into both pools
    'Wedge': { par: 1.3 },   // the wedge only became solid in round 2; one pump under it solves it at 1.2
    'Pull': { par: 1, pre: [{ type: 'drain', x: 7.5, y: 5.5, a: Math.PI * .75, p: 1 }] },
    'Bait': { par: 1.6, tools: { pump: 1 } },   // one pump is enough; Marius got 1.6
    'Half and Half': { par: 1.7, title: 'Some of Each' },   // the rule is 'at least 30% of each', not 50/50 (this key was listed twice, so the title never applied)
    'Two to One': { par: 1.7 },
    'Trickle': { tools: { pump: 1 } }
  };
  const pick = n => { const l = all[n] ? all[n] : Object.assign({ name: n }, NEW[n]); if (!l.src) throw new Error('missing level ' + n); delete l.hint; Object.assign(l, TWEAK[n] || {}); return l; };
  const ch = (name, blurb, names, extra) => ({ name, blurb, levels: names.map(pick).map(l => Object.assign(l, extra || {})) });
  return [
    ch('Swiping', 'Swipe the water and watch the ink ride along.', ['Your Look', 'First Swipes', 'Around', 'Two Pools']),
    ch('Pumps', 'Place a pump, aim it, make it stronger.', ['First Light', 'Reach', 'Fork'], { nopar: true }),
    ch('Stars', 'Less power for more stars.', ['Second Light', 'Gentle', 'Decoy', 'Detour']),
    ch('Drains', 'Holes that pull and swallow.', ['Pull', 'Stretch', 'Bait', 'Marsh']),
    ch('Recipes', 'Rings that want a certain mix.', ['Half and Half', 'Two to One', 'Purple']),
    ch('Moving parts', 'Shapes that turn and push the water.', ['Wedge', 'Paddle']),
    ch('Weather', 'Currents that pulse, sweep and rush.', ['River', 'Gust', 'Lighthouse']),
    ch('Weight', 'Ink with grains sinks, ink with bubbles rises.', ['Sediment', 'Bubbles', 'Layers', 'Three Inks']),
    ch('Gates', 'Walls that open by tapping, or when a ring fills.', ['Doorway', 'Chain', 'Sorter']),
    ch('Filters and paint', 'Bands that keep a colour out, boxes that repaint it.', ['Sieve', 'Paint', 'Half Paint']),
    ch('Portals', 'Drains that pour out somewhere else.', ['Wormhole', 'Closed Room', 'Detour Portal']),
    ch('Lanterns', 'Light them to clear the mist.', ['Spark', 'Hidden Way', 'Three Lights']),
    ch('Running out', 'Sources that run dry, and thick water.', ['One Shot', 'Honey', 'Honey Shot']),
    ch('All at once', 'Everything you know, together.', ['Seesaw', 'Trickle', 'Finale', 'Everything']),
  ];
})()
