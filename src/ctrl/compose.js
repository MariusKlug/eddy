// the full game: the Lab's lessons, each followed by many levels in rising difficulty.
// A map element gets its focus ring where the player first meets it in this order, and only there.
const fs = require('fs');
const C = eval(fs.readFileSync(__dirname + '/levels.js', 'utf8'));
const by = {}; for (const c of C) for (const l of c.levels) by[l.name] = l;
const blurb = {}; for (const c of C) blurb[c.name] = c.blurb;
const ORDER = [
  ['Swiping', null, 'c-swipe c-ring c-swipestars'],
  ['Swipe levels', 'Ten levels to play by hand.', 'w-s01 p-around w-s02 w-s03 p-paddle w-s06 p-honey w-s05 w-s04 w-s07'],
  ['Drains', null, 'c-drains c-stars'],
  ['Drain levels', 'Pull the ink where it should go.', 'w-d01 w-d02 p-river w-d03 w-d04 w-d05 p-sediment w-d06 w-d07 c-colour p-paint w-d08 w-d09 w-d10'],
  ['Pumps', null, 'c-pumps c-tools'],
  ['Pump levels', 'Push the water and the ink rides along.', 'w-p01 w-p02 w-p03 p-sorter w-s09 w-p04 w-p05 w-p06 p-wormhole w-p07 w-p08 p-hidden w-s08 w-p09 w-p10'],
  ['Your choices', null, 'c-quick c-look'],
  ['Mixing', null, 'c-mix'],
  ['Mixing levels', 'Mixes, shares and limits.', 'w-m01 p-longway p-some c-rings w-m02 w-m03 w-m05 w-m07 w-s10 w-m04 w-m06 w-m08 w-m09 w-m10'],
  ['Linked rings', null, 'c-linked'],
  ['Linked levels', 'All at once, or not at all.', 'w-l01 p-seesaw w-l02 w-l03 w-l04 w-l05 w-l06 w-l07 w-l08 w-l09 w-l10'],
  ['Finale', null, 'p-everything p-everything2']
];
const fn = s => eval('(' + s + ')');
const rectT = k => fn(`() => { const f = L.fx[${k}]; return [f.x + f.w / 2, f.y + f.h / 2, Math.max(f.w, f.h) / 2 + .3]; }`);
const ELEMENTS = {   // title: (level) => spots to introduce it there, or null if the level has none
  'Thick water': l => { const k = (l.fx || []).findIndex(f => f.t === 'thick'); return k < 0 ? null : [{ t: rectT(k), title: 'Thick water', text: 'The streaked water is <b>thick and slow</b>. Ink crawls through it.' }]; },
  'Currents': l => { const k = (l.cur || []).findIndex(c => c.type === 'pump'); return k < 0 ? null : [{ t: fn(`() => { const c = L.cur[${k}]; return [c.x, c.y, (c.r || 1.2) + .4]; }`), title: 'Currents', text: '<b>Currents</b> push the water by themselves. This one runs all the time.' }]; },
  'Heavy ink': l => { const i = (l.dens || []).findIndex(d => d > 0), k = i < 0 ? -1 : l.src.findIndex(s => s.ink === i && !s.portal); return k < 0 ? null : [{ t: fn(`() => { const s = L.src[${k}]; return [s.x, s.y, 1.6]; }`), title: 'Heavy ink', text: 'Ink with dark <b>grains</b> in it is heavy and sinks.' }]; },
  'Light ink': l => { const i = (l.dens || []).findIndex(d => d < 0), k = i < 0 ? -1 : l.src.findIndex(s => s.ink === i && !s.portal); return k < 0 ? null : [{ t: fn(`() => { const s = L.src[${k}]; return [s.x, s.y, 1.6]; }`), title: 'Light ink', text: 'Ink with <b>bubbles</b> in it is light and rises.' }]; },
  'Paint': l => { const k = (l.fx || []).findIndex(f => f.t === 'conv'); return k < 0 ? null : [{ t: rectT(k), title: 'Paint', text: 'Ink that passes this box <b>changes colour</b>: blue turns pink.' }]; },
  'Gates': l => { const k = (l.obs || []).findIndex(o => o.gate === 'tap'); return k < 0 ? null : [{ t: fn(`() => { const o = L.obs[${k}]; return [o.x, o.y, Math.max(o.w, o.h) / 2 + .3]; }`), title: 'Gates', text: '<b>Tap</b> a gate to open or close it.' }]; },
  'Linked gates': l => { const k = (l.obs || []).findIndex(o => o.gate && typeof o.gate === 'object' && o.gate.goal !== undefined); return k < 0 ? null : [{ t: fn(`() => { const o = L.obs[${k}]; return [o.x, o.y, Math.max(o.w, o.h) / 2 + .3]; }`), title: 'Linked gates', text: 'This gate belongs to the ring its thread leads to: it <b>opens by itself</b> once that ring is full.' }]; },
  'Portals': l => { const k = (l.cur || []).findIndex(c => c.type === 'drain' && c.to !== undefined); return k < 0 ? null : [{ t: fn(`() => { const c = L.cur[${k}]; return [c.x, c.y, 1.2]; }`), title: 'Portals', text: 'What this grey drain swallows…' }, { t: fn(`() => { const q = L.src[L.cur[${k}].to]; return [q.x, q.y, 1.2]; }`), title: 'Portals', text: '…<b>pours out again</b> here.' }]; },
  'Lanterns': l => (l.lights || []).length ? [{ t: fn('() => { const l = L.lights[0]; return [l.x, l.y, 1]; }'), title: 'Lanterns', text: 'A <b>lantern</b>: touch it with ink to light it. Lit lanterns clear the <b>mist</b>. Whatever is hidden in it stays <b>blocked</b> until then.' }] : null,
  'Filters': l => { const k = (l.fx || []).findIndex(f => f.t === 'filter'); return k < 0 ? null : [{ t: rectT(k), title: 'Filters', text: 'A <b>filter</b>: this band lets no ink of its own colour through. Every other colour passes.' }]; }
};
const met = new Set(), used = new Set(), out = [];
for (const [name, bl, list] of ORDER) {
  const levels = list.split(' ').map(n => { if (!by[n]) throw new Error('no level ' + n); if (used.has(n)) throw new Error('twice ' + n); used.add(n); return JSON.parse(JSON.stringify(by[n], (k, v) => typeof v === 'function' ? '@@' + v.toString() : v), (k, v) => typeof v === 'string' && v.startsWith('@@') ? fn(v.slice(2)) : v); });
  for (const l of levels) {
    const keep = (l.spot || []).filter(s => !ELEMENTS[s.title]);   // the level's own cards stay; element cards are placed below
    const intro = [];
    for (const [title, find] of Object.entries(ELEMENTS)) {
      const spots = find(l); if (!spots || met.has(title)) continue;
      met.add(title);
      const own = (l.spot || []).filter(s => s.title === title);
      intro.push(...(own.length ? own.map((o, i) => ({ t: (spots[i] || spots[0]).t, ...o })) : spots));   // a level's own wording, still with the focus ring on the thing
    }
    const all = [...intro, ...keep];
    if (all.length) l.spot = all; else delete l.spot;
    if (/^w-/.test(l.name)) l.play = true;
  }
  out.push({ name, blurb: bl || blurb[name], levels });
}
const left = Object.keys(by).filter(n => !used.has(n)); if (left.length) console.log('not in the game:', left.join(' '));
const ser = v => {
  if (typeof v === 'function') return v.toString();
  if (Array.isArray(v)) { let s = '['; for (let i = 0; i < v.length; i++) { if (i) s += ', '; s += i in v ? ser(v[i]) : ''; } return s + ']'; }
  if (v && typeof v === 'object') return '{ ' + Object.entries(v).map(([k, x]) => (/^[a-zA-Z_]\w*$/.test(k) ? k : JSON.stringify(k)) + ': ' + ser(x)).join(', ') + ' }';
  return JSON.stringify(v);
};
fs.writeFileSync(__dirname + '/levels_game.js', '[   // the full game: lessons, each followed by many levels\n' + out.map(c => '  { name: ' + JSON.stringify(c.name) + ', blurb: ' + JSON.stringify(c.blurb) + ', levels: [\n' + c.levels.map(l => '    ' + ser(l)).join(',\n') + '] }').join(',\n') + '\n]\n');
console.log('game chapters', out.length, 'levels', out.reduce((s, c) => s + c.levels.length, 0));
for (const c of out) for (const l of c.levels) for (const s of l.spot || []) if (ELEMENTS[s.title]) console.log('  intro', s.title, '→', l.name);
