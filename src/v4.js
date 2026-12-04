// ================================================================ setup
const canvas = document.getElementById('gl');
const ui = document.getElementById('ui');
let ctx = ui.getContext('2d');   // let: the card animations borrow the drawing code with their own canvas
const gl = canvas.getContext('webgl2', {alpha:false, depth:false, stencil:false, antialias:false, preserveDrawingBuffer:false});
if (window.EDDY_GLCHK) { window.__glErr = []; for (const f of ["drawArrays", "drawElements", "readPixels", "bindFramebuffer", "texImage2D", "uniform1i", "uniform1f", "uniform2f", "uniform4fv", "bindTexture", "useProgram", "blendFunc"]) { const o = gl[f].bind(gl); gl[f] = (...a) => { const r = o(...a); const e = gl.getError(); if (e && window.__glErr.length < 5) window.__glErr.push(f + " " + e + " " + new Error().stack.split("\n").slice(2, 4).join(" <- ")); return r; }; } }   // test only: which call fails
const fail = () => document.getElementById('err').classList.add('show');
if (!gl) { fail(); throw new Error('no webgl2'); }
gl.getExtension('EXT_color_buffer_float');
gl.getExtension('EXT_color_buffer_half_float');
gl.getExtension('OES_texture_float_linear');

// storage: the sampler lives at the same web address as the game, so its keys get a prefix
const NS = window.EDDY_NS || '';
const LS = { getItem: k => localStorage.getItem(NS + k), setItem: (k, v) => localStorage.setItem(NS + k, v), removeItem: k => localStorage.removeItem(NS + k) };
const CFG = {
  SIM: 128, DYE_PIX: 820000, BLOOM_F: .3, PRESSURE_IT: 24, PARTICLES: 64, PARTS: true,
  VEL_DISS: 0.25, DYE_DISS: 0.07, CURL: 14, GRAV: 2.2,
  DT: 1/60,
  SWIPE_FORCE: 19, SWIPE_R: 0.7,
  SRC_SPEED: 2.8, SRC_R: 0.38, SRC_EMIT: 10,
  PUMP_SPEED: 7, PUMP_R: 0.65, PUMP_AMT: 0.22,
  DRAIN_S: 18, DRAIN_R: 0.6, DRAIN_EAT: 5,
  SINK: 2.5, FILL_K: 4.5, FILL_MIN: 0.015, LEAK: 0.03, SOFT: 0.015, PULL: 9, RATE: 0.13
};
// quality tiers: Auto steps down while the frame rate stays under ~50 fps, remembered per device
let relaxed = false, lookLines = false, lookT0 = 0, lookTime = { glow: 0, lines: 0 }, lookPal = 'old-green', lookSoft = false, lookInk = [222, 157, 20], lookContrast = 'mid', lookGlow = 'mid';   /* defaults: blue, pink, gold hues, mid contrast, mid glow, filled */
try { lookLines = LS.getItem('eddy-look') === 'lines'; lookTime = JSON.parse(LS.getItem('eddy-looktime') || '{"glow":0,"lines":0}'); lookPal = LS.getItem('eddy-pal') || 'old-green'; lookSoft = LS.getItem('eddy-glowsoft') !== '0'; lookContrast = LS.getItem('eddy-contrast2') || 'mid'; lookGlow = LS.getItem('eddy-glowlv') || 'mid'; } catch (e) {}
try { relaxed = LS.getItem('eddy-relaxed') === '1'; } catch (e) {}
let easySet = new Set();
try { easySet = new Set(JSON.parse(LS.getItem('eddy-easy') || '[]')); } catch (e) {}
const easyNow = () => typeof L !== 'undefined' && L && easySet.has(L.name);
const widen = r => easyNow() ? [r[0] > 0 ? Math.max(0, r[0] - .2) : 0, r[1] < 1 ? Math.min(1, r[1] + .2) : 1] : relaxed ? [r[0] > 0 ? Math.max(0, r[0] - .1) : 0, r[1] < 1 ? Math.min(1, r[1] + .1) : 1] : r;
const TIERS = [
  { name: 'High', DYE_PIX: 820000, BLOOM_F: .3, PARTS: true, dpr: 2, cap: false },
  { name: 'Medium', DYE_PIX: 450000, BLOOM_F: .25, PARTS: true, dpr: 1.75, cap: false },
  { name: 'Low', DYE_PIX: 250000, BLOOM_F: .2, PARTS: false, dpr: 1.5, cap: false },
  { name: 'Lowest', DYE_PIX: 200000, BLOOM_F: .2, PARTS: false, dpr: 1.25, cap: true }];
// water: a coarser grid and fewer solver passes behave slightly differently, but beat slow motion on weak phones
const PHYS = [{ name: 'Full', SIM: 128, PRESSURE_IT: 24 }, { name: 'Light', SIM: 112, PRESSURE_IT: 18 }, { name: 'Lighter', SIM: 96, PRESSURE_IT: 14 }];   // an 80-cell grid smears ink too thin for pools to count it (Bubbles, Wedge never fill)
let physPref = 'auto', autoPhys = 0, phys = 0;
try { const v = LS.getItem('eddy-phys'); if (v !== null) physPref = v === 'auto' ? 'auto' : +v; autoPhys = Math.min(2, +(LS.getItem('eddy-phys-auto') || 0)); if (physPref !== 'auto') physPref = Math.min(2, physPref); } catch (e) {}
function physSettings(p) { p = Math.min(p, PHYS.length - 1); phys = p; CFG.SIM = (typeof tune !== 'undefined' && tune.grid) || PHYS[p].SIM; CFG.PRESSURE_IT = (typeof tune !== 'undefined' && tune.passes) || PHYS[p].PRESSURE_IT; }
let qPref = 'auto', autoTier = 0, fpsPref = 0, screenHz = 60, stepHz = 60, tier = 0, dprCap = 2, fpsCap = 60;
try { const v = LS.getItem('eddy-q'); if (v !== null) qPref = v === 'auto' ? 'auto' : +v;
  autoTier = +(LS.getItem('eddy-q-auto') || 0); const f = LS.getItem('eddy-fps'); fpsPref = +(LS.getItem('eddy-fdiv') || 0); if (![0, 1, 2, 3, 4].includes(fpsPref)) fpsPref = 0; } catch (e) {}   // frame rate as a fraction of the screen: 0 = default (one frame per water step), k = every k-th refresh
// the water steps in time with the screen: a whole number of refreshes per step, as close to 60 steps/s as possible (90 Hz -> 45, 120 Hz -> 60)
const BUILD = '__BUILD__';
const VERSION = '__VERSION__';   // the site's release, the same number as the offline cache
const DEVICE = { model: '', os: '', browser: '', gpu: '', cores: navigator.hardwareConcurrency || 0, mem: navigator.deviceMemory || 0 };
(() => {
  const ua = navigator.userAgent;
  DEVICE.browser = /Firefox\/(\d+)/.test(ua) ? 'Firefox ' + RegExp.$1 : /EdgA?\/(\d+)/.test(ua) ? 'Edge ' + RegExp.$1 : /Chrome\/(\d+)/.test(ua) ? 'Chrome ' + RegExp.$1 : /Version\/(\d+).*Safari/.test(ua) ? 'Safari ' + RegExp.$1 : 'browser';
  DEVICE.os = /Android ([\d.]+)/.test(ua) ? 'Android ' + RegExp.$1 : /iPhone OS ([\d_]+)/.test(ua) ? 'iOS ' + RegExp.$1.replace(/_/g, '.') : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const m = ua.match(/Android [\d.]+; ([^;)]+)\)/); if (m && m[1] !== 'K') DEVICE.model = m[1].trim();
  if (/iPhone/.test(ua)) DEVICE.model = 'iPhone';
  try { navigator.userAgentData && navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion']).then(v => { if (v.model) DEVICE.model = v.model; if (v.platformVersion && /Android/.test(DEVICE.os)) DEVICE.os = 'Android ' + v.platformVersion.split('.')[0]; }).catch(() => {}); } catch (e) {}
})();
const devLine = () => [DEVICE.model || 'unknown phone', DEVICE.os, DEVICE.browser, DEVICE.gpu, DEVICE.cores ? DEVICE.cores + ' cores' : '', DEVICE.mem ? DEVICE.mem + ' GB' : ''].filter(Boolean).join(', ');
let tune = { fps: null, steps: null, grid: null, passes: null, solver: null, pullK: null, ink: null, fade: null, spread: null, swipe: null, give: null, sharp: null, drainR: null, layers: null };
const pushOn = () => (tune.solver ?? 'push') === 'push', inkDef = () => pushOn() ? 1.25 : 1, fadeDef = () => pushOn() ? .05 : .1, spanDef = () => pushOn() ? 3.5 : 3, mixDef = () => pushOn() ? 1 : 0;   /* each water solver has its own look defaults: pushed ink 1.25x ink, 5%/s fading, curve stretch 3.5, swirl mixing on; classic 1x, 10%/s, 3, off (Marius, 4 Dec). Switching the solver sets them; they can still be changed by hand */   // the Controls Lab look: every source and level alike (Marius, 30 Nov)
let inkOv = null, fadeOv = null;
try { Object.assign(tune, JSON.parse(LS.getItem('eddy-tune') || '{}')); } catch (e) {}
if (!['jacobi', 'push', null, undefined].includes(tune.solver)) tune.solver = null; delete tune.push; tune.give = tune.sharp = null; if (typeof tune.layers === 'boolean') tune.layers = null;   // options that were tried and dropped
const TUNE = { fps: [null, 20, 24, 30, 40, 45, 60, 72, 90, 120, 144, 0], steps: [null, 30, 40, 45, 60, 72, 90, 120], grid: [null, 64, 80, 96, 112, 128, 160, 192], passes: [null, 8, 12, 18, 24, 32, 40], solver: ['jacobi', null], pullK: [.2, .25, .3, .35, null, .5, .7, 1], ink: [null, .5, .75, 1, 1.25, 1.5, 2], fade: [null, .03, .05, .07, .1, .15, .2, .3], tmix: [null, 0, 1, 2, 4, 8, 16], vsm: [null, 1, 2], wgrid: [null, true], vcs: [null, true], macn: [0, 2, 4, null, 16, 32], curl: [0, 2, 4, 7, 10, null, 20, 28, 40], vdiss: [0, .05, .1, null, .5, 1, 2], wind: [null, .5, 1, 2, 3, 5, 8, 12], wsize: [.08, .15, .25, null, .7, 1.2], woct: [1, null, 3, 4], wchg: [.03, .07, null, .3, .6, 1.2], wtrav: [null, .05, .1, .2, .4], spread: [0, 1, 2, 3, null, 6, 8, 12, 16, 24, 32], swipe: [1, 1.25, 1.5, null, 2.5, 3], give: [null, .5, 1, 1.5, 2, 3, 5], sharp: [null, true], layers: [null, 1, 2, 3, 4, 6, 8, 10], inkfix: [null, true], depth: [.5, 1, null, 2.5, 4], keep: [null, true], resurf: [null, 1, 4, 16, 1e9], drainR: [0, 1.5, 2.5, null, 6] };   // sliders: further right = more
function applyTune() {
  if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; } else setStepHzAuto();
  if (tune.grid || tune.passes) { CFG.SIM = tune.grid || PHYS[phys].SIM; CFG.PRESSURE_IT = tune.passes || PHYS[phys].PRESSURE_IT; if (vel) resizeVelKeep(); }
  else { physSettings(phys); if (vel) resizeVelKeep(); }
  tierSettings(tier);
}
function setStepHz() { if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; tierSettings(tier); return; } setStepHzAuto(); }
function setStepHzAuto() {
  let best = Math.min(60, screenHz), bd = 1e9;   // never more water steps than the screen shows
  for (let k = 1; k <= 4; k++) { const r = screenHz / k; if (r < 40 || r > 80) continue; const d = Math.abs(r - 60); if (d < bd - .01) { bd = d; best = r; } }
  stepHz = Math.round(best); CFG.DT = 1 / best; tierSettings(tier);
}
if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; }
const forcedHz = +(location.search.match(/[?&]hz=(\d+)/) || [])[1] || 0;   // ?hz=90 pretends a 90 Hz screen (testing)
// frame rates that fit both the screen and the water evenly: whole refreshes per frame, whole water steps per frame (or whole frames per step)
function frameDivs() {
  const out = [];
  for (let k = 1; k <= 4; k++) { const f = screenHz / k, r = stepHz / f; if (f < 20) break; if (Math.abs(r - Math.round(r)) < .02 || Math.abs(1 / r - Math.round(1 / r)) < .02) out.push(k); }
  return out;
}
const cellLabel = sim => { const x = 128 / sim; return (Math.abs(x - 1) < .01 ? '1× (normal)' : x.toFixed(2).replace(/0$/, '') + '×' + (x < 1 ? ' finer' : ' coarser')); };
const setSnap = () => `graphics ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}, water ${stepHz} steps/s, cell ${cellLabel(CFG.SIM).split(' ')[0]}, ${CFG.PRESSURE_IT} passes${tune.grid || tune.passes || tune.steps ? ' (tuned)' : physPref === 'auto' ? ' (auto ' + PHYS[phys].name + ')' : ''}, ${fpsCap ? 'cap ' + +fpsCap.toFixed(1) + ' fps' : 'no cap'}${tune.fps !== null ? ' (tuned)' : ''}, screen ${screenHz} Hz, ${lookLines ? 'lines' : 'glow'}${easyNow() ? ', easy mix' : ''}`;
const fpsLabel = k => { const f = screenHz / k, t = f % 1 ? f.toFixed(1) : f; return k === 1 ? `${t} fps · screen rate` : `${t} fps · 1/${k} screen`; };
function tierSettings(t) {
  const T = TIERS[t]; tier = t;
  CFG.DYE_PIX = /lowres/.test(location.search) ? 210000 : T.DYE_PIX; CFG.BLOOM_F = T.BLOOM_F;
  CFG.PARTS = T.PARTS; dprCap = T.dpr; fpsCap = typeof tune !== 'undefined' && tune.fps !== null ? tune.fps : screenHz / (T.cap && qPref !== 'auto' ? Math.max(frameDivs().slice(-1)[0], 1) : fpsPref || Math.round(screenHz / stepHz));   // always a whole fraction of the refresh
}
autoTier = Math.min(autoTier, TIERS.length - 2);   // an old automatic Lowest is lifted to Low
if (qPref === 'auto' && autoTier > 0) autoTier--;   // every launch tries one step better; a passing slowdown does not stick
tierSettings(qPref === 'auto' ? autoTier : qPref);
if (forcedHz) { screenHz = forcedHz; setStepHz(); }
{ const fp = (location.search.match(/[?&]phys=(\d)/) || [])[1]; if (fp !== undefined) { physPref = +fp; physSettings(+fp); } }   // ?phys=2 forces a water level (testing)
if (physPref === 'auto' && autoPhys > 0) autoPhys--;
physSettings(physPref === 'auto' ? autoPhys : physPref);
let VW = 10; const M = 0.35;          // tank width, wall margin (world units)
const INKS = [
  { name: 'blue', rgb: [0.12, 0.52, 1.0] },
  { name: 'pink', rgb: [1.0, 0.16, 0.62] },
  { name: 'gold', rgb: [1.0, 0.68, 0.10] }
];
const PALETTE = { blue: [0.239, 0.482, 1.0], pink: [1.04, 0.31, 0.54], gold: [0.984, 0.694, 0.235], cyan: [0.31, 0.878, 0.824] };   // worked out in CIELAB: all four stay apart for the common colour blindnesses
if (window.EDDY_LAB) INKS[2] = { name: 'green', rgb: [0.30, 0.92, 0.40] };   // Lab default for now; the new palette is tried per level (colours: 'new')
if (window.EDDY_PAL) window.EDDY_PAL.forEach((c, i) => { if (c) INKS[i] = { ...INKS[i], rgb: c }; });   // test hook for trying palettes
const INKS0 = INKS.map(k => ({ ...k }));
const WEIGHT_INKS = [null, { name: 'silver', rgb: [0.72, 0.80, 0.95] }, { name: 'copper', rgb: [0.95, 0.40, 0.16] }];
const PALS = {   // the four colour sets players can pick in the Lab
  'old-green': [[0.12, 0.52, 1.0], [1.0, 0.16, 0.62], [0.30, 0.92, 0.40], 'green'], 'old-gold': [[0.12, 0.52, 1.0], [1.0, 0.16, 0.62], [1.0, 0.68, 0.10], 'gold'],
  'new-gold': [PALETTE.blue, PALETTE.pink, PALETTE.gold, 'gold'], 'new-cyan': [PALETTE.blue, PALETTE.pink, PALETTE.cyan, 'cyan'] };
/* Ink colours, one rule for any hue (the colour picker): fixed whiteness (weak channels at 26% of the strong one),
   scaled so one unit of ink has the same perceived brightness, then nudged by how white the colour turns at the curve's ceiling. */
const HUE_DEG = { blue: 214, cyan: 174, green: 130, gold: 39, pink: 327 }, HUES = Object.keys(HUE_DEG), INK_DEFAULT = [222, 157, 20];   // Ember: blue, teal, orange (default since 3 Dec)
const INK_PRESETS = [['Ember', [222, 157, 20]], ['Classic', [214, 327, 39]], ['Warm', [214, 344, 39]], ['Citrus', [81, 180, 20]], ['Lagoon', [222, 167, 92]], ['Neon', [188, 327, 72]]];   // Marius's picks, 3 Dec
const SAT_INK = .74;
function hsv(h, sat) { const f = n => { const k = (n + h / 60) % 6; return 1 - sat * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; }
const luma = c => .2126 * c[0] + .7152 * c[1] + .0722 * c[2];
const HUE_NAMES = [[0, 'red'], [22, 'orange'], [42, 'gold'], [58, 'yellow'], [90, 'lime'], [128, 'green'], [158, 'teal'], [178, 'cyan'], [198, 'sky'], [218, 'blue'], [255, 'violet'], [285, 'purple'], [308, 'magenta'], [330, 'pink'], [348, 'red']];
const hueName = h => { h = ((h % 360) + 360) % 360; let b = HUE_NAMES[0]; for (const e of HUE_NAMES) { const d = x => Math.min(Math.abs(x - h), 360 - Math.abs(x - h)); if (d(e[0]) < d(b[0])) b = e; } return b[1]; };
let inkB = .62, inkWB = .35, curveNow = null;   // inkB: how bright one unit of ink is; inkWB: how much whiteness counts; curveNow: the Lab's live curve, so the balance follows it
try { inkB = +LS.getItem('eddy-inkb2') || .62; const w = LS.getItem('eddy-inkwb2'); if (w !== null) inkWB = +w; } catch (e) {}   // '2': new defaults 0.62 and 0.35 replace older saved values once
function inkRGB(hue) {   // hue in degrees
  const c0 = hsv(hue, SAT_INK), c = c0.map(x => x * inkB / luma(c0));
  /* pale looks brighter: predict how white this colour gets at a thick patch (where the curve reaches its ceiling),
     and give colours that whiten a lot a bit less ink brightness, ones that stay saturated a bit more. */
  const cn = curveNow && curveNow(), o = cn ? cn(c) : c.map(x => 1 - Math.exp(-2.2 * 2 * x)), W = Math.min(...o) / Math.max(...o), k = (1 + inkWB * .6) / (1 + inkWB * W);
  return c.map(x => x * k);
}
try { const v = JSON.parse(LS.getItem('eddy-inks2') || 'null'); if (Array.isArray(v) && v.length === 3) { const h = v.map(k => typeof k === 'number' ? k : HUE_DEG[String(k).replace(/[AB]$/, '')]); if (h.every(k => typeof k === 'number' && isFinite(k))) lookInk = h; } } catch (e) {}
function setInks(lv) {   // colours come from the player's choice per ink; heavy and light show as particles, not as colours
  for (let i = 0; i < 3; i++) INKS[i] = { ...INKS0[i] };
  if (window.EDDY_LAB) for (let i = 0; i < 3; i++) INKS[i] = { name: hueName(lookInk[i]), rgb: inkRGB(lookInk[i]) };
  if (lv && lv.mono) { INKS[1] = { ...INKS[0] }; INKS[2] = { ...INKS[0] }; }   // one colour for all three inks: only their weight differs
  if (window.EDDY_LAB && lv && lv.colours === 'old') { INKS[0] = { name: 'blue', rgb: [0.12, 0.52, 1.0] }; INKS[1] = { name: 'pink', rgb: [1.0, 0.16, 0.62] }; INKS[2] = { name: 'green', rgb: [0.30, 0.92, 0.40] }; }   // Set D keeps round 1's colours even after the default changes
  if (window.EDDY_LAB && lv && lv.colours === 'new') { INKS[0] = { name: 'blue', rgb: PALETTE.blue }; INKS[1] = { name: 'pink', rgb: PALETTE.pink }; INKS[2] = { name: lv.third || 'gold', rgb: PALETTE[lv.third || 'gold'] }; }
  if (!window.EDDY_LAB && lv && lv.dens) for (let i = 0; i < 3; i++) if (lv.dens[i] < 0) INKS[i] = { name: 'silver', rgb: [0.72, 0.80, 0.95] }; else if (lv.dens[i] > 0) INKS[i] = { name: 'gold', rgb: [1.0, 0.68, 0.10] };
  if (window.EDDY_LAB) inkifyTexts();
}
/* lesson texts were written for blue, pink and gold (inks 1, 2, 3); with picked colours they name the colours on screen instead (and their German too) */
const INK_WORD = { blue: 0, pink: 1, gold: 2 }, inkOrig = new WeakMap();
const DE_HUE = { red: 'Rot', orange: 'Orange', gold: 'Gold', yellow: 'Gelb', lime: 'Hellgrün', green: 'Grün', teal: 'Petrol', cyan: 'Cyan', sky: 'Himmelblau', blue: 'Blau', violet: 'Violett', purple: 'Lila', magenta: 'Magenta', pink: 'Pink' };
const DE_FORM = [[0, /\b(blaue|blauen|blauer|blaues) Tinte\b/g, /\b(Blau|blau|blaue|blauen|blauer|blaues)\b/g], [1, /\b(pinke|pinken) Tinte\b/g, /\b(Pink|pink|pinke|pinken)\b/g], [2, /\b(goldene|goldenen) Tinte\b/g, /\b(Gold)\b/g]];
function inkifyTexts() {
  const name = i => INKS[i].name, changed = [0, 1, 2].some(i => name(i) !== ['blue', 'pink', 'gold'][i]);
  const en = t => t.replace(/\b(blue|pink|gold)\b/g, w => name(INK_WORD[w]));
  const de = t => { for (const [i, a, b] of DE_FORM) { if (name(i) === ['blue', 'pink', 'gold'][i]) continue; const N = DE_HUE[name(i)] || name(i); t = t.replace(a, N + '-Tinte').replace(b, N); } return t; };
  const walk = (o, d) => { if (!o || typeof o !== 'object' || d > 6) return; let m = inkOrig.get(o);
    for (const k of Object.keys(o)) { const v = o[k];
      if (typeof v === 'string' || (m && m[k] !== undefined)) { const orig = m && m[k] !== undefined ? m[k] : v;
        if (/\b(blue|pink|gold)\b/.test(orig) && !/gold mark|golden/.test(orig) && k !== 'name' && k !== 'third') { if (!m) inkOrig.set(o, m = {}); m[k] = orig; const out = changed ? en(orig) : orig; o[k] = out;
          if (out !== orig && typeof DE !== 'undefined' && DE[orig.trim()]) DE[out.trim()] = de(DE[orig.trim()]); } }
      else if (v && typeof v === 'object') walk(v, d + 1); } };
  try { walk(LEVELS, 0); walk(TEACH, 0); walk(SPOT, 0); walk(DEMO, 0); } catch (e) {}   // before those exist (first call), nothing to do
}
const inkCss = (i, a = 1) => `rgba(${INKS[i].rgb.map(v => Math.round(90 + v * 165)).join(',')},${a})`;
function mixRgb(w) { const t = w[0] + w[1] + w[2] || 1; return [0, 1, 2].map(c => (w[0] * INKS[0].rgb[c] + w[1] * INKS[1].rgb[c] + w[2] * INKS[2].rgb[c]) / t); }

// ================================================================ GL helpers
function supportRT(internal, format, type) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, 4, 4, 0, format, type, null);
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  gl.deleteTexture(t); gl.deleteFramebuffer(f);
  return ok;
}
const FMT = {};
if (supportRT(gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT)) {
  FMT.rgba = [gl.RGBA16F, gl.RGBA];
  FMT.rg = supportRT(gl.RG16F, gl.RG, gl.HALF_FLOAT) ? [gl.RG16F, gl.RG] : FMT.rgba;
  FMT.r = supportRT(gl.R16F, gl.RED, gl.HALF_FLOAT) ? [gl.R16F, gl.RED] : FMT.rg;
} else { fail(); throw new Error('no half float RT'); }
const R32 = supportRT(gl.R32F, gl.RED, gl.FLOAT);   // pressure in full precision where the phone can: the multigrid's small corrections get lost in half floats
let HALF_ROUND = -.5;   // how this phone rounds when it stores half-precision numbers: -.5 to nearest, 0 towards zero (found out once at start)
function probeRounding() {
  try { const pr = program(`uniform float v; void main(){ fragColor=vec4(v); }`), t = fbo(1, 1, FMT.rgba, gl.HALF_FLOAT, gl.NEAREST), b = new Float32Array(4);
    pr.bind(); gl.uniform1f(pr.u.v, 1.000732421875); blit(t); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, b);
    HALF_ROUND = b[0] > 1.0005 ? -.5 : 0; gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); allTargets.splice(allTargets.indexOf(t), 1); } catch (e) {}
}
const DYEF = () => window.EDDY_DYE32 ? [[gl.RGBA32F, gl.RGBA], gl.FLOAT, gl.LINEAR] : [FMT.rgba, gl.HALF_FLOAT, gl.LINEAR];   // test: full-precision ink
const FLT_LIN = !!gl.getExtension('OES_texture_float_linear');   // whether this chip can blend full-precision textures (many phones cannot)
const PF = R32 ? [[gl.R32F, gl.RED], gl.FLOAT] : [FMT.r, gl.HALF_FLOAT];
const PFMT = supportRT(gl.RGBA32F, gl.RGBA, gl.FLOAT) ? [gl.RGBA32F, gl.RGBA, gl.FLOAT] : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];

const VS = `#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vUv; out vec2 vL; out vec2 vR; out vec2 vT; out vec2 vB;
uniform vec2 texelSize;
void main(){ vUv=aPosition*.5+.5; vL=vUv-vec2(texelSize.x,0.); vR=vUv+vec2(texelSize.x,0.);
 vT=vUv+vec2(0.,texelSize.y); vB=vUv-vec2(0.,texelSize.y); gl_Position=vec4(aPosition,0.,1.); }`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 fragColor;
`;
function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
  return s;
}
const vsObj = compile(gl.VERTEX_SHADER, VS);
function link(vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, vs); gl.attachShader(p, fs);
  gl.bindAttribLocation(p, 0, 'aPosition');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, name); }
  return { p, u, bind() { gl.useProgram(p); } };
}
const program = fsBody => link(vsObj, compile(gl.FRAGMENT_SHADER, HEAD + fsBody));
/* ink pushed, not copied: every ink pixel sends its ink to where the water takes it, shared over the four pixels around that spot. Ink can only move:
   where the water squeezes it piles up, where the water spreads it thins, and a wall stops it (it gathers along the wall) */
const pushP = link(compile(gl.VERTEX_SHADER, `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uSrc; uniform sampler2D uVel; uniform sampler2D uMask; uniform vec2 simTexel; uniform float dt; uniform ivec2 uN;
out vec4 vC; out vec2 vP;
uniform float vSm; uniform float jit; uniform float seed; uniform float mac; uniform sampler2D uFace;
vec2 V(vec2 p){ if(mac>.5) return vec2(texture(uFace,p-vec2(.5*simTexel.x,0.)).x,texture(uFace,p-vec2(0.,.5*simTexel.y)).y)*simTexel;   /* the ink's own balanced flow, read on the cell edges */
  if(vSm<.5) return texture(uVel,p).xy*simTexel; vec2 h=.5*vSm*simTexel, g=vec2(h.x,-h.y);   /* the classic grid hides a fine checkerboard in its speeds; averaged out here so the pushed ink does not clump into dots */
  return .25*(texture(uVel,p+h).xy+texture(uVel,p-h).xy+texture(uVel,p+g).xy+texture(uVel,p-g).xy)*simTexel; }
bool solid(vec2 p){ return texture(uMask,p).r>.5 || p.x<0. || p.y<0. || p.x>1. || p.y>1.; }
void main(){ ivec2 c=ivec2(gl_VertexID % uN.x, gl_VertexID / uN.x); vec4 s=texelFetch(uSrc,c,0);
  vC=s; vP=vec2(-9.); gl_PointSize=2.;
  if(max(max(abs(s.r),abs(s.g)),abs(s.b))<1e-7){ gl_Position=vec4(2.,2.,0.,1.); return; }
  vec2 p=(vec2(c)+.5)/vec2(uN), k1=V(p), q=p+dt*V(p+.5*dt*k1);
  if(solid(q) && !solid(p)){ vec2 a=p, b=q; for(int i=0;i<6;i++){ vec2 m=.5*(a+b); if(solid(m)) b=m; else a=m; } q=a; }
  vP=q*vec2(uN); if(jit>0.){ vec2 j=fract(sin(vec2(dot(vec2(c),vec2(12.9898,78.233)),dot(vec2(c),vec2(39.346,11.135)))+seed)*43758.5453)-.5; vec2 vq=vP+j*jit; if(!solid(vq/vec2(uN))) vP=vq; }   /* a small random shift per pixel turns any regular pattern into fine grain */
  gl_Position=vec4(vP/vec2(uN)*2.-1.,0.,1.); }`), compile(gl.FRAGMENT_SHADER, `#version 300 es
precision highp float; in vec4 vC; in vec2 vP; out vec4 fragColor; uniform float seed; uniform float dith;
void main(){ vec2 d=abs(gl_FragCoord.xy-vP); vec4 c=vC*max(0.,1.-d.x)*max(0.,1.-d.y);
  if(dith>.5){ float u=fract(sin(dot(gl_FragCoord.xy+vP*.37,vec2(12.9898,78.233))+seed)*43758.5453)-(dith>1.5?0.:.5);   /* rounding to nearest: wobble around zero; rounding down: wobble upwards by up to one step, which cancels the shave on average */ vec3 a=abs(vC.rgb), e=exp2(max(floor(log2(max(a,vec3(1e-30)))),vec3(-14.))-10.)*step(vec3(1e-30),a); c.rgb+=u*e; }   /* the shares are added up in the phone's reduced precision: a tiny zero-mean wobble (one rounding step of the ink here) makes it round up as often as down, so the errors cannot line up into bands where the ink sits still */
  fragColor=c; }   // shared over the four nearest pixels (weights add up to exactly one): no more blur than the old copying`));
const emptyVao = gl.createVertexArray();
let windT = 0;   // the wind's clock
let macT = null;   // the pushed ink's balanced edge flow: edges, squeeze, balancing
function ensureMac() {
  if (macT && macT.w === vel.w && macT.h === vel.h) return macT;
  if (macT) { const old = [macT.F.read, macT.F.write, macT.D, macT.P.read, macT.P.write]; for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !old.includes(o)); }
  const W = vel.w, H = vel.h; macT = { w: W, h: H, F: dfbo(W, H, FMT.rg, gl.HALF_FLOAT, gl.LINEAR), D: fbo(W, H, PF[0], PF[1], gl.NEAREST), P: dfbo(W, H, PF[0], PF[1], gl.NEAREST) };
  return macT;
}
let PUSH_RND = -1;   /* how this phone adds up half-precision ink when blending: 0 rounds to nearest, 1 rounds down (then every step shaves ink off). Measured once: 1 + 0.75 of a rounding step */
function blendRounding() {
  if (PUSH_RND >= 0) return PUSH_RND; PUSH_RND = 0;
  try {
    const f = fbo(1, 1, FMT.rgba || [gl.RGBA16F, gl.RGBA], gl.HALF_FLOAT, gl.NEAREST), cp = P.blendCal;
    gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.viewport(0, 0, 1, 1); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    cp.bind(); gl.uniform4f(cp.u.c, .75 / 1024, .75 / 1024, .75 / 1024, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); blit(f); gl.disable(gl.BLEND);
    const r = new Float32Array(4); gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, r);
    PUSH_RND = r[0] < 1 + .5 / 1024 ? 1 : 0; gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fbo); allTargets = allTargets.filter(o => o !== f);
  } catch (e) {}
  return PUSH_RND; }
const PUSH = () => SOLVER() === 'push';
const MAC_N = () => inkTest.macN ?? tune.macn ?? 8;   // balancing passes for the pushed ink's edge flow (0: the ink reads the water's cells directly)   // classic water with the ink pushed instead of copied (Marius, 4 Dec); 'jacobi' stays the untouched original

// moving obstacles are not in the mask texture: they are evaluated analytically (rounded rects and circles),
// so they can move every frame for free; inside them the water takes the obstacle's own velocity
const DYN = `uniform vec4 dA[8]; uniform vec4 dB[8]; uniform int nDyn; uniform vec3 uW; uniform float kC;
vec2 toW(vec2 uv){ return vec2(uv.x*uW.x-uW.z, uv.y*uW.y-uW.z); }
float dynSd(vec2 uv, out vec2 ov){ ov=vec2(0.); float best=1e3; if(nDyn==0) return best; vec2 w=toW(uv);
  for(int i=0;i<8;i++){ if(i>=nDyn) break; vec2 d=w-dA[i].xy; float sd;
    if(dA[i].w<-2.){ float n=-dA[i].w, an=3.14159265/n, ri=dA[i].z*cos(an), c=cos(dB[i].x), s=sin(dB[i].x);   // regular polygon (a spinning wedge), vertex up at rotation 0
      vec2 q=vec2(c*d.x+s*d.y,-s*d.x+c*d.y); float ph=atan(q.y,q.x)-(1.5707963+an); float a=ph-2.*an*floor((ph+an)/(2.*an));
      vec2 p=length(q)*vec2(cos(a),sin(a)); float he=ri*tan(an); sd=length(p-vec2(ri,clamp(p.y,-he,he)))*sign(p.x-ri); }
    else if(dA[i].w<0.) sd=length(d)-dA[i].z;
    else { float c=cos(dB[i].x), s=sin(dB[i].x); vec2 q=vec2(c*d.x+s*d.y,-s*d.x+c*d.y); float rr=min(dA[i].z,dA[i].w)*.98;
      vec2 a=abs(q)-(vec2(dA[i].z,dA[i].w)-rr); sd=length(max(a,0.))+min(max(a.x,a.y),0.)-rr; }
    if(sd<best){ best=sd; ov=(vec2(-dB[i].y*d.y,dB[i].y*d.x)+dB[i].zw)*kC; } }
  return best; }
`;
/* staggered water (test): each cell keeps its left-edge sideways speed in .x and its bottom-edge upward speed in .y, so what flows out of one cell is exactly what flows into the next */
const STAGV = `uniform float stag; uniform vec2 vTex;
vec2 vAt(sampler2D V, vec2 p){ return stag<.5 ? texture(V,p).xy : vec2(texture(V,p+vec2(.5*vTex.x,0.)).x, texture(V,p+vec2(0.,.5*vTex.y)).y); }
`;
const SOLID = DYN + `float S(vec2 uv){ vec2 o; return max(step(.5, texture(uMask, uv).r), step(dynSd(uv,o),0.)); }\n`;
// region effects (filters, converters, thick water): rects (w>=0) or circles (w<0), in world units
const FX = `uniform vec4 fA[8]; uniform vec4 fB[8]; uniform int nF; uniform float dt;
float inR(vec2 w,int i){ vec2 d=w-fA[i].xy; if(fA[i].w<0.) return 1.-smoothstep(fA[i].z-.12,fA[i].z,length(d));
  vec2 a=abs(d)-fA[i].zw; return 1.-smoothstep(-.12,0.,max(a.x,a.y)); }
`;
const HASH = `float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }\n`;
const INK = `uniform vec3 pal0; uniform vec3 pal1; uniform vec3 pal2; vec3 ink(vec3 d){ return pal0*d.r+pal1*d.g+pal2*d.b; }\n// dense ink saturates in its own hue instead of clipping to white\nuniform float toneOn; uniform vec3 toneP;
uniform float curveOn; uniform float lut[17]; uniform float lutX;   // Lab: the brightness curve (contrast setting, or hand-drawn), per channel
float lutf(float x){ float u=clamp(x/lutX,0.,1.)*16.; int i=int(min(floor(u),15.)); return mix(lut[i],lut[i+1],u-float(i)); }
vec3 tone(vec3 c){ if(curveOn>.5) return vec3(lutf(c.r),lutf(c.g),lutf(c.b)); float m=max(c.r,max(c.g,c.b)); if(toneOn<.5||m<1e-4) return c; float t=1.-exp(-toneP.x*m);
  vec3 pc=1.-exp(-toneP.x*c), hp=c/m*t; vec3 r=mix(hp,pc,toneP.y); return mix(r, vec3(t), smoothstep(.85,1.,t)*toneP.z); }   // per-channel soft clip lets dense ink glow into its lighter neighbour hue (blue -> cyan), like light does, for every ink alike
float mx3(vec3 p){ return max(p.r,max(p.g,p.b)); }
vec3 inkT(vec3 d){ vec3 c=ink(d); float m=max(c.r,max(c.g,c.b)); return m>1e-4 ? c*(1.-exp(-1.7*m))/m : c; }\n`;
// screen -> tank uv through the camera
const CAM = `uniform vec2 uScreen; uniform vec4 uCam; uniform vec3 uDom;
vec2 worldUv(vec2 sUv){ float px=sUv.x*uScreen.x; float pyTop=(1.-sUv.y)*uScreen.y;
  float x=uCam.x+(px-uScreen.x*.5)/uCam.z; float y=uCam.y-(pyTop-uCam.w)/uCam.z;
  return vec2((x+uDom.x)/uDom.y,(y+uDom.x)/uDom.z); }\n`;
try { const di = gl.getExtension('WEBGL_debug_renderer_info'); DEVICE.gpu = (di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || ''; DEVICE.gpu = DEVICE.gpu.replace(/^ANGLE \((.*)\)$/, '$1').replace(/\s*\(TM\)/g, '').slice(0, 60); } catch (e) {}
const P = {
  spread: program(`uniform sampler2D uTexture; uniform vec2 texel; uniform float k; uniform float r;
    vec3 at(vec2 o){ return texture(uTexture,vUv+o*texel*r).rgb; }
    void main(){ vec3 c=texture(uTexture,vUv).rgb, n=c+at(vec2(1,0))+at(vec2(-1,0))+at(vec2(0,1))+at(vec2(0,-1))+at(vec2(.7071,.7071))+at(vec2(-.7071,.7071))+at(vec2(.7071,-.7071))+at(vec2(-.7071,-.7071));
      float a=c.r+c.g+c.b, b=n.r+n.g+n.b;
      if(a<1e-5||b<1e-5){ fragColor=vec4(c,1.); return; }
      fragColor = vec4(a*mix(c/a,n/b,k),1.); }`),   // only the colour blends with the ink around it: every spot keeps its own amount, so the swirls stay sharp   // ink spreads a little into its neighbours: thin stripes of two colours blend, big swirls stay
  wind: program(`uniform sampler2D uVelocity; uniform sampler2D uMask; uniform vec2 cells; uniform float F; uniform float amt; uniform float rate; uniform int oct;
    uniform float t0; uniform float t1; uniform vec2 o0; uniform vec2 o1;
    float h3(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z)*2.-1.; }
    vec2 nd(vec3 p){ vec3 i=floor(p), f=fract(p), u=f*f*(3.-2.*f), du=6.*f*(1.-f);   // the slope of smooth value noise, worked out exactly
      float a=h3(i), b=h3(i+vec3(1,0,0)), c=h3(i+vec3(0,1,0)), d=h3(i+vec3(1,1,0)), e=h3(i+vec3(0,0,1)), f1=h3(i+vec3(1,0,1)), g=h3(i+vec3(0,1,1)), h=h3(i+vec3(1,1,1));
      float k1=b-a, k2=c-a, k4=a-b-c+d, k5=a-c-e+g, k6=a-b-e+f1, k7=-a+b+c-d+e-f1-g+h;
      return vec2(du.x*(k1+k4*u.y+k6*u.z+k7*u.y*u.z), du.y*(k2+k4*u.x+k5*u.z+k7*u.x*u.z)); }
    vec2 W(vec2 x, float t, vec2 o){ vec2 g=vec2(0.); float w=1., s=1., n=0.;
      for(int k=0;k<4;k++){ if(k>=oct) break; g+=w*nd(vec3(x/F*s+o*s+float(k)*17.3, t*sqrt(s)+float(k)*5.1)); n+=w; w*=.55; s*=2.; }
      g/=n*(oct<2?.938:oct<3?.69:oct<4?.598:.554); return amt*vec2(g.y,-g.x); }   // scaled so the typical gust speed is amt, whatever the mix of sizes   /* the curl of layered noise: gusts of many sizes that swirl and pass but never squeeze the water */
    void main(){ vec2 v=texture(uVelocity,vUv).xy; if(texture(uMask,vUv).r>.5){ fragColor=vec4(v,0.,1.); return; }
      vec2 x=vUv*cells, w1=W(x,t1,o1);
      fragColor=vec4(v+w1-W(x,t0,o0)+rate*w1,0.,1.); }`),   /* the water gets the wind's change each step, plus a pull towards it that matches how fast the water slows: calm water then moves with the wind itself */
  /* the pushed ink's own flow, on the edges between the water's cells. Blending the water's speeds between two cells lets the ink feel a squeeze
     the pressure step never sees (it measures across two cells): two cells pushing towards each other pile ink up in the gap between them.
     Here each edge gets the average of its two cells, then a few balancing passes remove exactly that close-range squeeze; wide flows are left as the water has them */
  macF: program(`uniform sampler2D uVelocity; uniform sampler2D uMask;` + SOLID + `
    void main(){ vec2 C=texture(uVelocity,vUv).xy, o; float sC=S(vUv), u, v;
      if(sC>.5||vR.x>1.||S(vR)>.5) u=(dynSd(vUv,o)<0.||dynSd(vR,o)<0.)?o.x:0.; else u=.5*(C.x+texture(uVelocity,vR).x);
      if(sC>.5||vT.y>1.||S(vT)>.5) v=(dynSd(vUv,o)<0.||dynSd(vT,o)<0.)?o.y:0.; else v=.5*(C.y+texture(uVelocity,vT).y);
      fragColor=vec4(u,v,0.,1.); }`),
  macDiv: program(`uniform sampler2D uF; uniform sampler2D uMask; uniform float aspectRatio; uniform vec4 dsrc[12]; uniform int nD;` + SOLID + `
    float srcAt(){ float src=0.; for(int i=0;i<12;i++){ if(i>=nD) break; vec2 p=vUv-dsrc[i].xy; p.x*=aspectRatio; src+=dsrc[i].w*exp(-dot(p,p)/dsrc[i].z); } return src; }   /* drains and springs: the water is meant to vanish or appear there */
    void main(){ if(S(vUv)>.5){ fragColor=vec4(0.,0.,0.,1.); return; } vec2 F=texture(uF,vUv).xy;
      float L=vL.x<0.?0.:texture(uF,vL).x, B=vB.y<0.?0.:texture(uF,vB).y;
      fragColor=vec4(F.x-L+F.y-B-srcAt(),0.,0.,1.); }`),
  macCorr: program(`uniform sampler2D uF; uniform sampler2D uP; uniform sampler2D uMask;` + SOLID + `
    void main(){ vec2 F=texture(uF,vUv).xy; float C=texture(uP,vUv).x; vec2 o; float sC=S(vUv);
      if(!(sC>.5||vR.x>1.||S(vR)>.5)) F.x-=texture(uP,vR).x-C;
      if(!(sC>.5||vT.y>1.||S(vT)>.5)) F.y-=texture(uP,vT).x-C;
      fragColor=vec4(F,0.,1.); }`),
  blendCal: program(`uniform vec4 c; void main(){ fragColor=c; }`),
  tmix: program(`uniform sampler2D uT; uniform sampler2D uCurl; uniform sampler2D uMask; uniform vec2 texel; uniform float R; uniform float K;
    float w(vec2 p){ return abs(texture(uCurl,p).x); }
    bool sol(vec2 p){ return texture(uMask,p).r>.5 || p.x<0. || p.y<0. || p.x>1. || p.y>1.; }
    void main(){ vec4 c=texture(uT,vUv); if(sol(vUv)){ fragColor=c; return; } vec3 acc=vec3(0.); float wc=w(vUv);
      for(int i=0;i<4;i++){ vec2 q=vUv+(i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1))*texel*R; if(sol(q)) continue;
        acc+=min(.2,K*.5*(wc+w(q)))*(texture(uT,q).rgb-c.rgb); }
      fragColor=vec4(c.rgb+acc,c.a); }`),   /* swirling water mixes the ink: where the water spins fast, ink trades with its neighbours (one water cell away) in both directions alike, so the amount stays exact while eddies fill in and colours blend */
  rsum: program(`uniform sampler2D uT;
    void main(){ ivec2 c=ivec2(gl_FragCoord.xy)*4, n=textureSize(uT,0); vec3 s=vec3(0.);
      for(int j=0;j<4;j++) for(int i=0;i<4;i++){ ivec2 q=c+ivec2(i,j); if(q.x<n.x && q.y<n.y) s+=texelFetch(uT,q,0).rgb; }
      fragColor=vec4(s/16.,1.); }`),   // ink keeper: 4x4 blocks summed (as a mean, so nothing overflows), down to one pixel
  kscale: program(HASH + `uniform sampler2D uT; uniform sampler2D uA; uniform sampler2D uB; uniform float aspectRatio; uniform float dt; uniform vec4 sinks[12]; uniform int nSinks; uniform float dith; uniform float seed; uniform float kOn; uniform float diss; uniform vec4 drn[12]; uniform int nDrn;
    void main(){ vec3 k=vec3(1.); if(kOn>.5){ vec3 a=texelFetch(uA,ivec2(0),0).rgb, b=texelFetch(uB,ivec2(0),0).rgb;
      for(int i=0;i<3;i++) if(b[i]>1e-9) k[i]=clamp(a[i]/b[i],.8,1.25); }
      vec4 r=texture(uT,vUv); r.rgb*=k; r/=1.+diss*dt;
      float q=0.; for(int i=0;i<12;i++){ if(i>=nDrn) break; vec2 p=vUv-drn[i].xy; p.x*=aspectRatio; q+=max(-drn[i].w*exp(-dot(p,p)/drn[i].z),0.); } r/=1.+q*dt;   // a drain or a ring's pull takes the ink in the water it swallows
      for(int i=0;i<12;i++){ if(i>=nSinks) break; vec2 p=vUv-sinks[i].xy; p.x*=aspectRatio;
        float inG=1.-smoothstep(sinks[i].z*.7,sinks[i].z,length(p)); r*=1.-clamp(inG*sinks[i].w*dt,0.,1.); }
      if(dith<1.5){ float u=hash(vUv*977.+seed)+dith; vec3 q=abs(r.rgb), e=exp2(max(floor(log2(max(q,vec3(1e-30)))),vec3(-14.))-10.)*step(vec3(1e-30),q); r.rgb=sign(r.rgb)*max(q+u*e,0.); }   // stored in half precision: round at random so the small corrections are kept on average
      fragColor=r; }`),   /* ink keeper: each colour's total is put back to what it was before the water moved (moving water must not make or lose ink), then drains and rings eat */
  mix2: program(`uniform sampler2D uA; uniform sampler2D uB; uniform float ka; uniform float kb;
    void main(){ fragColor=ka*texture(uA,vUv)+kb*texture(uB,vUv); }`),   // two layers: blend, average or add two textures
  level: program(`uniform sampler2D uP; uniform sampler2D uH; uniform float kk; uniform float invDt; uniform float mode;
    void main(){ float h=kk*texture(uP,vUv).x; fragColor=vec4(mode>.5 ? -(h-texture(uH,vUv).x)*invDt : h,0.,0.,1.); }`),   /* the level follows the pressure; mode 1: how fast it changed, for the ink */
  clear: program(`uniform sampler2D uTexture; uniform float value;
    void main(){ fragColor = value*texture(uTexture,vUv); }`),
  splat: program(STAGV + `uniform sampler2D uTarget; uniform float aspectRatio; uniform vec3 color; uniform vec2 point; uniform float radius;
    float W(vec2 q){ vec2 p=q-point; p.x*=aspectRatio; return exp(-dot(p,p)/radius); }
    void main(){ float gx=W(vUv), gy=gx; if(stag>.5){ gx=W(vUv-vec2(.5*vTex.x,0.)); gy=W(vUv-vec2(0.,.5*vTex.y)); } vec3 s=vec3(gx*color.x,gy*color.y,gx*color.z);
      fragColor=vec4(texture(uTarget,vUv).xyz+s,1.); }`),
  force: program(STAGV + `uniform sampler2D uTarget; uniform float aspectRatio; uniform vec2 point; uniform float radius;
    uniform vec2 target; uniform float amount;
    float G(vec2 q){ vec2 p=q-point; p.x*=aspectRatio; return clamp(exp(-dot(p,p)/radius)*amount,0.,1.); }
    void main(){ vec2 v=texture(uTarget,vUv).xy; vec2 g=stag>.5?vec2(G(vUv-vec2(.5*vTex.x,0.)),G(vUv-vec2(0.,.5*vTex.y))):vec2(G(vUv));
      fragColor=vec4(mix(v,target,g),0.,1.); }`),
  advect: program(DYN + STAGV + HASH + `uniform sampler2D uVelocity; uniform sampler2D uSource; uniform sampler2D uMask;
    uniform sampler2D uDivR; uniform float compOn; uniform float exOn; uniform float exSign; uniform sampler2D uOther; uniform sampler2D uDivL; uniform sampler2D uB; uniform sampler2D uFb; uniform float hasA; uniform float hasB;
    uniform vec2 simTexel; uniform float dt; uniform float dissipation; uniform float aspectRatio; uniform float selfV; uniform float keepWall; uniform float dith; uniform float seed;
    uniform vec4 sinks[12]; uniform int nSinks; uniform vec4 dil[12]; uniform int nDil;
    uniform float ord;
    uniform float dfi;
    vec2 vDF(vec2 p){   /* staggered, for the ink: inside each cell the sideways speed blends only left to right and the upward speed only bottom to top, so no cell squeezes or stretches its ink */
      vec2 q=p/vTex; ivec2 c=ivec2(floor(q)), m=textureSize(uVelocity,0)-1; vec2 f=q-vec2(c); c=clamp(c,ivec2(0),m);
      float u0=texelFetch(uVelocity,c,0).x, u1=texelFetch(uVelocity,min(c+ivec2(1,0),m),0).x, v0=texelFetch(uVelocity,c,0).y, v1=texelFetch(uVelocity,min(c+ivec2(0,1),m),0).y;
      return vec2(mix(u0,u1,f.x),mix(v0,v1,f.y)); }
    vec2 vSt(vec2 p){ return vec2(texture(uVelocity,p+vec2(.5*vTex.x,0.)).x, texture(uVelocity,p+vec2(0.,.5*vTex.y)).y); }   /* vAt's staggered branch: vBox only runs when stag is on, and vAt's ternary here crashes the D3D11 shader compiler (Windows: Chrome and Firefox) */
    vec2 vBox(vec2 p){ vec2 h=.5*vTex; return .25*(vSt(p+h)+vSt(p-h)+vSt(p+vec2(h.x,-h.y))+vSt(p+vec2(-h.x,h.y))); }
    vec2 vIn(vec2 p){ return (stag>.5 && selfV<.5 && dfi>.5) ? (dfi>1.5 ? vBox(p) : vDF(p)) : vAt(uVelocity,p); }
    vec2 tr(vec2 p){   /* where this water was one step ago; the higher orders follow curved paths, so swirls neither swell nor shrink the ink */
      vec2 k1=vIn(p)*simTexel; if(ord<1.5) return p-dt*k1;
      vec2 k2=vIn(p-.5*dt*k1)*simTexel; if(ord<2.5) return p-dt*k2;
      vec2 k3=vIn(p-.5*dt*k2)*simTexel, k4=vIn(p-dt*k3)*simTexel; return p-dt*(k1+2.*k2+2.*k3+k4)/6.; }
    void main(){ vec4 r;
      if(stag>.5 && selfV>.5){   /* staggered: each edge speed is traced back from its own edge */
        vec2 hx=vec2(.5*vTex.x,0.), hy=vec2(0.,.5*vTex.y);
        r=vec4(texture(uSource,tr(vUv-hx)+hx).x, texture(uSource,tr(vUv-hy)+hy).y, 0., 1.);
      } else r=texture(uSource, tr(vUv));
      float q=0.; for(int i=0;i<12;i++){ if(i>=nDil) break; vec2 p=vUv-dil[i].xy; p.x*=aspectRatio; q+=max(dil[i].w*exp(-dot(p,p)/dil[i].z),0.); }
      r/=1.+q*dt;   /* where water wells up (a portal exit, a spring) the new water thins the ink around it, instead of the ink being copied outwards */
      if(exOn>1.5 && selfV<.5){ float ia=hasA>.5?max(texture(uDivL,vUv).x,0.):0., ib=hasB>.5?max(-texture(uFb,vUv).x,0.):0., it=ia+ib;   /* many layers: water coming in from above and below brings their ink */
        if(it>0.) r.rgb=mix(r.rgb,(ia*texture(uOther,vUv).rgb+ib*texture(uB,vUv).rgb)/it,1.-exp(-dt*it)); }
      else if(exOn>.5 && selfV<.5){ float dv=exSign*texture(uDivL,vUv).x; if(dv>0.) r.rgb=mix(r.rgb,texture(uOther,vUv).rgb,1.-exp(-dt*dv)); }   /* two layers: where this layer spreads, water (and its ink) rises or sinks into it from the other layer; where it piles up, the excess leaves with its own ink */
      if(compOn>.5) r/=max(1.+dt*texture(uDivR,vUv).x,.25);   /* the water level rose or sank here: the same ink in a deeper or shallower column */
      r/=1.+dissipation*dt; float m=texture(uMask,vUv).r; if(keepWall<.5) r*=1.-smoothstep(.35,.65,m);   /* ink under a moving shape is kept: it rides along and reappears behind it, instead of being wiped out */
      for(int i=0;i<12;i++){ if(i>=nSinks) break; vec2 p=vUv-sinks[i].xy; p.x*=aspectRatio;
        float inG=1.-smoothstep(sinks[i].z*.7,sinks[i].z,length(p)); r*=1.-clamp(inG*sinks[i].w*dt,0.,1.); }
      if(dith<1.5 && selfV<.5){   /* ink is stored in half precision: round up or down at random, in proportion, so the rounding never nibbles ink away on average */
        float u=hash(vUv*977.+seed)+dith; vec3 a=abs(r.rgb), e=exp2(max(floor(log2(max(a,vec3(1e-30)))),vec3(-14.))-10.)*step(vec3(1e-30),a);
        r.rgb=sign(r.rgb)*max(a+u*e,0.); }
      fragColor=r; }`),
  /* sharper water transport (MacCormack): carry forward, carry back, and correct by half the round trip's error, kept within the values it came from.
     The plain step smears a little every time; in a narrow gap the in and out streams smear into each other and cancel, and the gap acts like a plug */
  macc: program(STAGV + `uniform sampler2D uVelocity; uniform sampler2D uF; uniform sampler2D uB; uniform sampler2D uMask; uniform vec2 simTexel; uniform float dt;
    vec2 tr(vec2 p){ vec2 k1=vAt(uVelocity,p)*simTexel; vec2 k2=vAt(uVelocity,p-.5*dt*k1)*simTexel; return p-dt*k2; }
    vec2 mm(vec2 uv, int c){ vec2 sz=vec2(textureSize(uVelocity,0)); ivec2 i=ivec2(floor(uv*sz-.5)), m=ivec2(sz)-1;
      float a=texelFetch(uVelocity,clamp(i,ivec2(0),m),0)[c], b=texelFetch(uVelocity,clamp(i+ivec2(1,0),ivec2(0),m),0)[c], d=texelFetch(uVelocity,clamp(i+ivec2(0,1),ivec2(0),m),0)[c], e=texelFetch(uVelocity,clamp(i+ivec2(1,1),ivec2(0),m),0)[c];
      return vec2(min(min(a,b),min(d,e)),max(max(a,b),max(d,e))); }
    void main(){ vec2 hx=stag>.5?vec2(.5*vTex.x,0.):vec2(0.), hy=stag>.5?vec2(0.,.5*vTex.y):vec2(0.);
      vec2 o=texture(uVelocity,vUv).xy, f=texture(uF,vUv).xy, b=texture(uB,vUv).xy, v=f+.5*(o-b);
      vec2 lx=mm(tr(vUv-hx)+hx,0), ly=mm(tr(vUv-hy)+hy,1); v=vec2(clamp(v.x,lx.x,lx.y),clamp(v.y,ly.x,ly.y));
      v*=1.-smoothstep(.35,.65,texture(uMask,vUv).r); fragColor=vec4(v,0.,1.); }`),
  divergence: program(STAGV + `uniform sampler2D uVelocity; uniform sampler2D uMask; uniform float aspectRatio;
    uniform vec4 dsrc[12]; uniform int nD; uniform sampler2D uH; uniform float levOn;` + SOLID + `
    float srcAt(){ float src=levOn>0. ? texture(uH,vUv).x*levOn : 0.;   /* the water's level: raised water wants to flow away, lowered water draws water in */ for(int i=0;i<12;i++){ if(i>=nD) break; vec2 p=vUv-dsrc[i].xy; p.x*=aspectRatio; src+=dsrc[i].w*exp(-dot(p,p)/dsrc[i].z); } return src; }
    void main(){ vec2 o;
      if(stag>.5){   /* staggered: the four edges of this cell; an edge on a wall moves with the wall */
        if(S(vUv)>.5){ fragColor=vec4(0.,0.,0.,1.); return; }
        float L=texture(uVelocity,vUv).x, R=texture(uVelocity,vR).x, B=texture(uVelocity,vUv).y, T=texture(uVelocity,vT).y;
        if(vL.x<0.||S(vL)>.5) L=dynSd(vL,o)<0.?o.x:0.;
        if(vR.x>1.||S(vR)>.5) R=dynSd(vR,o)<0.?o.x:0.;
        if(vB.y<0.||S(vB)>.5) B=dynSd(vB,o)<0.?o.y:0.;
        if(vT.y>1.||S(vT)>.5) T=dynSd(vT,o)<0.?o.y:0.;
        fragColor=vec4(R-L+T-B-srcAt(),0.,0.,1.); return; }
      vec2 C=texture(uVelocity,vUv).xy;
      float L=texture(uVelocity,vL).x; float R=texture(uVelocity,vR).x; float T=texture(uVelocity,vT).y; float B=texture(uVelocity,vB).y;
      /* a solid neighbour reflects the flow; a moving shape adds its own speed, so it pushes the water instead of acting like a still wall */
      if(vL.x<0.) L=-C.x; else if(S(vL)>.5) L=(dynSd(vL,o)<0.?2.*o.x:0.)-C.x;
      if(vR.x>1.) R=-C.x; else if(S(vR)>.5) R=(dynSd(vR,o)<0.?2.*o.x:0.)-C.x;
      if(vT.y>1.) T=-C.y; else if(S(vT)>.5) T=(dynSd(vT,o)<0.?2.*o.y:0.)-C.y;
      if(vB.y<0.) B=-C.y; else if(S(vB)>.5) B=(dynSd(vB,o)<0.?2.*o.y:0.)-C.y;
      fragColor=vec4(.5*(R-L+T-B)-srcAt(),0.,0.,1.); }`),
  curl: program(STAGV + `uniform sampler2D uVelocity;
    void main(){ float L=vAt(uVelocity,vL).y; float R=vAt(uVelocity,vR).y; float T=vAt(uVelocity,vT).x; float B=vAt(uVelocity,vB).x;
      fragColor=vec4(.5*(R-L-T+B),0.,0.,1.); }`),
  vorticity: program(STAGV + `uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform float curl; uniform float dt; uniform float cs;
    float S(vec2 q){ if(cs<.5) return texture(uCurl,q).x; vec2 ex=vec2(vTex.x,0.), ey=vec2(0.,vTex.y);
      return (4.*texture(uCurl,q).x+2.*(texture(uCurl,q-ex).x+texture(uCurl,q+ex).x+texture(uCurl,q-ey).x+texture(uCurl,q+ey).x)
        +texture(uCurl,q-ex-ey).x+texture(uCurl,q+ex-ey).x+texture(uCurl,q-ex+ey).x+texture(uCurl,q+ex+ey).x)/16.; }   /* the swirl boost can follow only swirls bigger than one cell: a spin that flips from cell to cell is noise, and boosting it is what draws the grid of worms */
    vec2 F(vec2 q){ vec2 ex=vec2(vTex.x,0.), ey=vec2(0.,vTex.y); float L=S(q-ex), R=S(q+ex), T=S(q+ey), B=S(q-ey), C=S(q);
      vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L)); f/=length(f)+1e-4; f*=curl*C; f.y*=-1.; return f; }
    void main(){ vec2 f=stag>.5?vec2(F(vUv-vec2(.5*vTex.x,0.)).x,F(vUv-vec2(0.,.5*vTex.y)).y):F(vUv);
      vec2 v=texture(uVelocity,vUv).xy+f*dt; fragColor=vec4(clamp(v,-800.,800.),0.,1.); }`),
  pressure: program(`uniform sampler2D uPressure; uniform sampler2D uDivergence; uniform sampler2D uMask;` + SOLID + `
    void main(){ float C=texture(uPressure,vUv).x;
      float L=texture(uPressure,vL).x; float R=texture(uPressure,vR).x; float T=texture(uPressure,vT).x; float B=texture(uPressure,vB).x;
      if(S(vL)>.5) L=C; if(S(vR)>.5) R=C; if(S(vT)>.5) T=C; if(S(vB)>.5) B=C;
      fragColor=vec4((L+R+B+T-texture(uDivergence,vUv).x)*.25,0.,0.,1.); }`),
  /* multigrid pressure solve: the same balancing on halved grids, so a push is felt across the board in a few rounds instead of hundreds.
     s2 = cell size squared at this level (1, 4, 16 ...); fK = -1 on the full grid (its right side is the divergence), 1 below (the leftover error) */
  mgSmooth: program(`uniform sampler2D uP; uniform sampler2D uF; uniform sampler2D uMask; uniform float s2; uniform float fK; uniform float om; uniform float k2;` + SOLID + `
    void main(){ float C=texture(uP,vUv).x; float L=texture(uP,vL).x; float R=texture(uP,vR).x; float T=texture(uP,vT).x; float B=texture(uP,vB).x;
      float sl=S(vL), sr=S(vR), st=S(vT), sb=S(vB);
      if(S(vUv)>.5){ float n=4.-sl-sr-st-sb; fragColor=vec4(n>.5?(L*(1.-sl)+R*(1.-sr)+T*(1.-st)+B*(1.-sb))/n:C,0.,0.,1.); return; }   /* inside a wall: the mean of its open neighbours, so the coarse fix blends smoothly into the walls */
      if(sl>.5) L=C; if(sr>.5) R=C; if(st>.5) T=C; if(sb>.5) B=C;
      fragColor=vec4(mix(C,(L+R+T+B+s2*fK*texture(uF,vUv).x)/(4.+k2*s2),om),0.,0.,1.); }`),   /* k2: the reach; pressure fades over about 1/sqrt(k2) cells, so a drain or pump acts mostly nearby */
  mgResid: program(`uniform sampler2D uP; uniform sampler2D uF; uniform sampler2D uMask; uniform float s2; uniform float fK; uniform float k2;` + SOLID + `
    void main(){ if(S(vUv)>.5){ fragColor=vec4(0.,0.,0.,1.); return; } float C=texture(uP,vUv).x;
      float L=texture(uP,vL).x; float R=texture(uP,vR).x; float T=texture(uP,vT).x; float B=texture(uP,vB).x;
      if(S(vL)>.5) L=C; if(S(vR)>.5) R=C; if(S(vT)>.5) T=C; if(S(vB)>.5) B=C;
      fragColor=vec4(fK*texture(uF,vUv).x-(4.*C-L-R-T-B)/s2-k2*C,0.,0.,1.); }`),
  /* coarse <-> fine by reading cells directly: many phone chips cannot blend full-precision textures, and would silently read zeros */
  mgRestrict: program(`uniform sampler2D uR;
    void main(){ ivec2 c=ivec2(gl_FragCoord.xy)*2, m=textureSize(uR,0)-1;
      float s=texelFetch(uR,min(c,m),0).x+texelFetch(uR,min(c+ivec2(1,0),m),0).x+texelFetch(uR,min(c+ivec2(0,1),m),0).x+texelFetch(uR,min(c+ivec2(1,1),m),0).x;
      fragColor=vec4(.25*s,0.,0.,1.); }`),
  mgProlong: program(`uniform sampler2D uP; uniform sampler2D uE;
    void main(){ ivec2 f=ivec2(gl_FragCoord.xy), m=textureSize(uE,0)-1; vec2 q=(vec2(f)+.5)*.5-.5; ivec2 i=ivec2(floor(q)); vec2 a=q-vec2(i);
      float e00=texelFetch(uE,clamp(i,ivec2(0),m),0).x, e10=texelFetch(uE,clamp(i+ivec2(1,0),ivec2(0),m),0).x, e01=texelFetch(uE,clamp(i+ivec2(0,1),ivec2(0),m),0).x, e11=texelFetch(uE,clamp(i+ivec2(1,1),ivec2(0),m),0).x;
      fragColor=vec4(texelFetch(uP,f,0).x+mix(mix(e00,e10,a.x),mix(e01,e11,a.x),a.y),0.,0.,1.); }`),
  gradient: program(STAGV + `uniform sampler2D uPressure; uniform sampler2D uVelocity; uniform sampler2D uMask; uniform float gK;` + SOLID + `
    void main(){ float C=texture(uPressure,vUv).x;
      if(stag>.5){   /* staggered: each edge feels the pressure difference across it; an edge on a wall takes the wall's speed */
        vec2 v=texture(uVelocity,vUv).xy, pu=vUv-vec2(.5*vTex.x,0.), pv=vUv-vec2(0.,.5*vTex.y), o; float sC=S(vUv);
        if(sC>.5||S(vL)>.5) v.x=(dynSd(vUv,o)<0.||dynSd(vL,o)<0.)?o.x:0.; else v.x-=C-texture(uPressure,vL).x;
        if(sC>.5||S(vB)>.5) v.y=(dynSd(vUv,o)<0.||dynSd(vB,o)<0.)?o.y:0.; else v.y-=C-texture(uPressure,vB).x;
        v.x*=1.-smoothstep(.35,.65,texture(uMask,pu).r); v.y*=1.-smoothstep(.35,.65,texture(uMask,pv).r);
        if(dynSd(pu,o)<0.) v.x=o.x; if(dynSd(pv,o)<0.) v.y=o.y;
        fragColor=vec4(clamp(v,-800.,800.),0.,1.); return; }
      float L=texture(uPressure,vL).x; float R=texture(uPressure,vR).x; float T=texture(uPressure,vT).x; float B=texture(uPressure,vB).x;
      if(S(vL)>.5) L=C; if(S(vR)>.5) R=C; if(S(vT)>.5) T=C; if(S(vB)>.5) B=C;
      vec2 v=texture(uVelocity,vUv).xy-gK*vec2(R-L,T-B); v*=1.-smoothstep(.35,.65,texture(uMask,vUv).r); vec2 ov; if(dynSd(vUv,ov)<0.) v=ov;
      fragColor=vec4(clamp(v,-800.,800.),0.,1.); }`),
  prefilter: program(INK + `uniform sampler2D uTexture; uniform vec3 curve; uniform float threshold;
    void main(){ vec3 c=ink(texture(uTexture,vUv).rgb); float br=max(c.r,max(c.g,c.b));
      float rq=clamp(br-curve.x,0.,curve.y); rq=curve.z*rq*rq; c*=max(rq,br-threshold)/max(br,1e-4); fragColor=vec4(c,1.); }`),
  blur: program(`uniform sampler2D uTexture; uniform vec2 dir;
    void main(){ vec3 s=texture(uTexture,vUv).rgb*.227027;
      s+=texture(uTexture,vUv+dir*1.3846).rgb*.316216; s+=texture(uTexture,vUv-dir*1.3846).rgb*.316216;
      s+=texture(uTexture,vUv+dir*3.2307).rgb*.070270; s+=texture(uTexture,vUv-dir*3.2307).rgb*.070270;
      fragColor=vec4(s,1.); }`),
  sumCurve: program(INK + `uniform sampler2D uTexture; uniform ivec2 dsz;   // test only: ink, brightness and thickest pixel in 16x16 blocks
    void main(){ ivec2 o=ivec2(gl_FragCoord.xy)*16; float s=0., l=0., mx=0.;
      for(int j=0;j<16;j++) for(int i=0;i<16;i++){ ivec2 p=o+ivec2(i,j); if(p.x>=dsz.x||p.y>=dsz.y) continue; vec3 d=texelFetch(uTexture,p,0).rgb;
        s+=d.r+d.g+d.b; mx=max(mx,max(d.r,max(d.g,d.b))); vec3 c=tone(ink(d)); l+=dot(min(c,vec3(1.)),vec3(.2126,.7152,.0722)); }
      fragColor=vec4(s,l,mx,1.); }`),
  sumDye: program(`uniform sampler2D uTexture;
    void main(){ vec2 o=floor(gl_FragCoord.xy)/vec2(16.,32.); vec3 s=vec3(0.);
      for(int i=0;i<8;i++) for(int j=0;j<8;j++) s+=texture(uTexture,o+(vec2(float(i),float(j))+.5)/vec2(128.,256.)).rgb;
      fragColor=vec4(clamp(s/64./4.,0.,1.),1.); }`),   // test only: the board's ink, in 16x32 block averages
  display: program(INK + CAM + DYN + `uniform vec2 dyeTexel; uniform sampler2D uTexture; uniform sampler2D uBloom; uniform sampler2D uMask; uniform vec2 maskTexel; uniform float time; uniform float look; uniform float raw; uniform float glowK;` + HASH + `
    void main(){ vec2 uv=worldUv(vUv);
      vec3 bg=vec3(.012,.012,.022);
      if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){ fragColor=vec4(bg+(hash(vUv*900.+fract(time))-.5)*.006,1.); return; }
      vec3 d0=texture(uTexture,uv).rgb, c=ink(d0);
      float l0=length(texture(uTexture,uv-vec2(dyeTexel.x,0.)).rgb), r0=length(texture(uTexture,uv+vec2(dyeTexel.x,0.)).rgb);
      float t0=length(texture(uTexture,uv+vec2(0.,dyeTexel.y)).rgb), b0=length(texture(uTexture,uv-vec2(0.,dyeTexel.y)).rgb);
      vec3 n=normalize(vec3(r0-l0,t0-b0,length(dyeTexel)));
      c*=clamp(n.z+.7,.7,1.);
      if(look>.5){   // 'lines' look: fronts and folds glow, the body of the ink stays dim
        float g=length(vec2(r0-l0,t0-b0)), m=max(c.r,max(c.g,c.b));
        vec3 hue=c/max(m,1e-3)*min(m,1.);
        c=hue*(.2+2.8*clamp(g*8.,0.,1.));
      }
      vec3 bloom=texture(uBloom,uv).rgb; if(raw>.5){ c=ink(d0)*.5; bloom*=0.; } else { c+=bloom*(look>.5?.45:glowK); c=tone(c); }   /* raw (test only): brightness straight from the amount of ink, no glow, no soft clip */   /* every ink glows the same way: no clipping into cyan or white-yellow */
      float m=texture(uMask,uv).r; vec2 e=maskTexel*1.5;
      float gx=texture(uMask,uv+vec2(e.x,0.)).r-texture(uMask,uv-vec2(e.x,0.)).r;
      float gy=texture(uMask,uv+vec2(0.,e.y)).r-texture(uMask,uv-vec2(0.,e.y)).r;
      float edge=clamp(length(vec2(gx,gy))*1.2,0.,1.);
      { vec2 ov; float sd=dynSd(uv,ov), px=dyeTexel.x*uW.x*1.3; m=max(m,1.-smoothstep(-px,px,sd)); edge=max(edge,1.-smoothstep(0.,px*2.4,abs(sd))); }
      float grain=hash(floor(uv/maskTexel))*.012;
      vec3 obst=vec3(.026,.024,.042)+grain+vec3(.14,.13,.27)*edge+bloom*edge*2.4;
      c=mix(c,obst,smoothstep(.3,.7,m));
      c+=vec3(.1,.09,.2)*edge*.5;
      c+=(hash(vUv*1000.+fract(time))-.5)*.006;
      fragColor=vec4(c,1.); }`),
  fxDye: program(DYN + FX + `uniform sampler2D uTexture;
    void main(){ vec4 r=texture(uTexture,vUv); vec2 w=toW(vUv);
      for(int i=0;i<8;i++){ if(i>=nF) break; float k=inR(w,i)*clamp(fB[i].w*dt,0.,1.); if(k<=0.) continue; int t=int(fB[i].x+.5);
        if(t==1){ int ch=int(fB[i].y+.5); r[ch]*=1.-k; }
        else if(t==2){ int a=int(fB[i].y+.5), b=int(fB[i].z+.5); float m=r[a]*k; r[a]-=m; r[b]+=m; } }
      fragColor=r; }`),
  fxVel: program(DYN + FX + STAGV + `uniform sampler2D uVelocity; uniform sampler2D uDye; uniform vec3 dens; uniform float grav;
    void main(){ vec2 v=texture(uVelocity,vUv).xy, pu=vUv, pv=vUv; if(stag>.5){ pu-=vec2(.5*vTex.x,0.); pv-=vec2(0.,.5*vTex.y); } vec2 wu=toW(pu), wv=toW(pv);
      for(int i=0;i<8;i++){ if(i>=nF) break; if(int(fB[i].x+.5)!=3) continue; float k=clamp(fB[i].w*dt,0.,1.); v.x*=1.-inR(wu,i)*k; v.y*=1.-inR(wv,i)*k; }
      v.y-=dot(texture(uDye,pv).rgb,dens)*grav*dt*kC;
      fragColor=vec4(v,0.,1.); }`),
  measure: program(`uniform sampler2D uTexture; uniform vec2 point; uniform float radius; uniform float aspectRatio;
    void main(){ vec3 sum=vec3(0.);
      for(int i=0;i<8;i++){ float rr=radius*(float(i)+.5)/8.;
        for(int j=0;j<12;j++){ float a=6.2831853*(float(j)+.5*float(i))/12.;
          sum+=texture(uTexture,point+vec2(cos(a)/aspectRatio,sin(a))*rr).rgb; } }
      fragColor=vec4(clamp(sum/96./2.,0.,1.),1.); }`),
  pUpdate: program(DYN + STAGV + `uniform sampler2D uPos; uniform sampler2D uVelocity; uniform sampler2D uMask; uniform sampler2D uDye; uniform vec3 dens; uniform float wDrift; uniform vec2 simTexel; uniform float dt; uniform float time;` + HASH + `
    void main(){ vec4 p=texture(uPos,vUv);
      vec2 v=vAt(uVelocity,p.xy);
      p.xy+=v*simTexel*dt*1.06; p.z-=dt;
      { vec3 dr=texture(uDye,p.xy).rgb; float sm=dr.r+dr.g+dr.b; float w=sm>.02?dot(dr,dens)/sm:0.;   // heavy ink: its specks drift down through it, light ink: bubbles drift up and wobble
        p.y-=w*wDrift*dt; if(w<-.25) p.x+=sin(time*3.+p.w*60.)*wDrift*.35*dt; }
      vec2 ov; bool dead=p.z<0.||p.x<0.||p.y<0.||p.x>1.||p.y>1.||texture(uMask,p.xy).r>.5||dynSd(p.xy,ov)<0.;
      if(dead){ float t=floor(time*7.)+p.w*91.7; p.xy=vec2(hash(vec2(t,p.w*13.1)),hash(vec2(p.w*7.7,t+3.1))); p.z=1.5+hash(vec2(t,p.w))*4.5; }
      fragColor=p; }`)
};
const PVS = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D uPos; uniform sampler2D uDye; uniform int pw; uniform float time; uniform float psize; uniform vec3 dens; uniform float onlyW; uniform float darkPass;
uniform vec2 uScreen; uniform vec4 uCam; uniform vec3 uDom;
` + INK + `
out vec3 vCol; out float vA; out float vW;
void main(){ ivec2 ij=ivec2(gl_VertexID%pw, gl_VertexID/pw); vec4 p=texelFetch(uPos,ij,0);
  vec3 dr=texture(uDye,p.xy).rgb; vec3 d=ink(dr); float b=max(d.r,max(d.g,d.b));
  float sm=dr.r+dr.g+dr.b, w=sm>.02?dot(dr,dens)/sm:0.; vW=w;
  float tw=.55+.45*sin(time*(2.+fract(p.w*17.)*4.)+p.w*40.);
  float life=smoothstep(0.,.8,p.z);
  if(abs(w)>.25){   // weighted ink: steady specks or bubbles, visible even in thin ink
    vA=smoothstep(.03,.3,b)*life*(fract(p.w*7.3)<(w<0.?.3:.5)?1.:0.)*(w<0.?.6:1.); vCol=mix(d/max(b,1e-3),vec3(1.),.55);
    if((w>0.)!=(darkPass>.5)) vA=0.;   // heavy grains are drawn in the darkening pass, everything else in the glowing one
    gl_PointSize=(w<0.?(2.6+fract(p.w*31.)*1.8):(1.6+fract(p.w*31.)*.9)) * psize;
  } else {
    vA=smoothstep(.12,1.1,b)*tw*life*(1.-onlyW)*(1.-darkPass);
    vCol=mix(d/max(b,1e-3),vec3(1.),.55);
    gl_PointSize=(1.2+fract(p.w*31.)*2.2)*psize*(.7+.3*tw);
  }
  float x=p.x*uDom.y-uDom.x, y=p.y*uDom.z-uDom.x;
  float px=uScreen.x*.5+(x-uCam.x)*uCam.z, pyTop=uCam.w-(y-uCam.y)*uCam.z;
  gl_Position=vec4(px/uScreen.x*2.-1.,1.-pyTop/uScreen.y*2.,0.,1.); }`;
const PFS = `#version 300 es
precision highp float;
in vec3 vCol; in float vA; in float vW; out vec4 fragColor;
void main(){ vec2 q=gl_PointCoord*2.-1.; float r=length(q);
  if(vW<-.25){ float f=smoothstep(.45,.65,r)*(1.-smoothstep(.75,.95,r))*.55+(1.-smoothstep(0.,.28,length(q-vec2(-.32,-.32))))*.9; fragColor=vec4(vCol*vA*f,1.); return; }   // bubble: a faint ring with a small highlight
  if(vW>.25){ float f=1.-smoothstep(.55,.95,r); fragColor=vec4(vec3(.45*vA*f),1.); return; }   // grain: a dark speck, as if sand or metal sank through the ink
  float f=max(0.,1.-dot(q,q)); fragColor=vec4(vCol*vA*f*f*1.6,1.); }`;
P.pDraw = link(compile(gl.VERTEX_SHADER, PVS), compile(gl.FRAGMENT_SHADER, PFS));
const TONE_P = [2.2, 1, 0];   // full game's brightness curve: strength, per channel (thick ink glows lighter), unused
const MID_Y = [0, .09, .24, .38, .515, .635, .725, .8, .855, .9, .93, .952, .968, .98, .99, 1, 1];   // mid: nearly straight at first, then trails off (Marius's drawn curve)
const tab = (y, t) => { const u = Math.max(0, Math.min(1, t)) * 16, i = Math.min(15, Math.floor(u)); return y[i] + (y[i + 1] - y[i]) * (u - i); };
const CURVES = {   // Lab contrast settings: curve shapes over 0..1 of the stretch (1 = where the curve reaches its top)
  low: t => 1 - Math.exp(-4.4 * t), mid: t => tab(MID_Y, t), high: t => Math.min(t, 1) };
const GLOWS = { low: .7, mid: 1.1, high: 1.3 };
const curveT = window.EDDY_LAB ? (() => {   /* the Lab's brightness curve and glow (set by Your look), plus a developer panel: the board's ink and brightness numbers, and a hand-drawn curve */
  const d = { plot: 4, span: spanDef(), glow: GLOWS[lookGlow] ?? 1.1, mode: 0 };
  try { const o = JSON.parse(LS.getItem('eddy-curve2') || '{}'); for (const k of ['span', 'y', 'glow']) if (o[k] !== undefined) d[k] = o[k]; if (!o.v6) d.span = 3; if (!o.v7) d.y = null; if (!o.v8) d.span = spanDef(); } catch (e) {}   // v6: stretch 3 became the default; v7: the new mid contrast became the default curve
  if (!d.y || d.y.length !== 17) d.y = Array.from({ length: 17 }, (_, i) => (CURVES[lookContrast] || CURVES.low)(i / 16));
  d.mode = 0; return d; })() : null;
function curveIs(k) { const f = CURVES[k]; return !!(curveT && f && curveT.y.every((y, i) => Math.abs(y - f(i / 16)) < 1e-3)); }
function setContrast(k) { if (!CURVES[k]) return; lookContrast = k; try { LS.setItem('eddy-contrast2', k); } catch (e) {} if (curveT) { curveT.y = curveT.y.map((_, i) => CURVES[k](i / 16)); if (curveT.save) curveT.save(); else setInks(L); } }
function setGlowLv(k) { if (!GLOWS[k]) return; lookGlow = k; try { LS.setItem('eddy-glowlv', k); } catch (e) {} if (curveT) { curveT.glow = GLOWS[k]; if (curveT.save) curveT.save(); } }
function setPal(prog) { if (prog.u.toneOn) { gl.uniform1f(prog.u.toneOn, window.EDDY_TONE === 1 || (window.EDDY_LAB && (L && L.glow ? L.glow === 'soft' : lookSoft)) ? 1 : 0); gl.uniform3fv(prog.u.toneP, window.EDDY_TONEP || TONE_P); } if (prog.u.glowK) gl.uniform1f(prog.u.glowK, curveT ? curveT.glow : 1.1); if (prog.u.curveOn) { gl.uniform1f(prog.u.curveOn, curveT ? 1 : 0); if (curveT) { gl.uniform1fv(prog.u.lut, curveT.y); gl.uniform1f(prog.u.lutX, curveT.span); } } gl.uniform3fv(prog.u.pal0, INKS[0].rgb); gl.uniform3fv(prog.u.pal1, INKS[1].rgb); gl.uniform3fv(prog.u.pal2, INKS[2].rgb); }

const quadVao = gl.createVertexArray();
gl.bindVertexArray(quadVao);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,-1,1,1,1,1,-1]), gl.STATIC_DRAW);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0,1,2,0,2,3]), gl.STATIC_DRAW);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
gl.enableVertexAttribArray(0);
const pointVao = gl.createVertexArray();

function blit(target) {
  if (!target) { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  else { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); }
  gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}
let allTargets = [];
function fbo(w, h, fmt, type, filter, data) {
  gl.activeTexture(gl.TEXTURE0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (data) gl.texImage2D(gl.TEXTURE_2D, 0, fmt[0], w, h, 0, fmt[1], gl.FLOAT, data);
  else gl.texImage2D(gl.TEXTURE_2D, 0, fmt[0], w, h, 0, fmt[1], type, null);
  const f = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, f);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  if (!data) { gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  const o = { tex, fbo: f, w, h, tx: 1 / w, ty: 1 / h,
    attach(id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, tex); return id; } };
  if (!data) allTargets.push(o);
  return o;
}
function dfbo(w, h, fmt, type, filter, data) {
  let a = fbo(w, h, fmt, type, filter, data), b = fbo(w, h, fmt, type, filter, data);
  return { w, h, tx: 1 / w, ty: 1 / h, get read() { return a; }, get write() { return b; }, swap() { [a, b] = [b, a]; } };
}
function freeTargets() { mg = null; macT = null; lay = null; velTmp = null; kb = null; for (const o of allTargets) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = []; }

// ================================================================ levels
// World units: tank is 10 wide, L.h tall (default 20), y up.
// obs: r = rect (centre,size), c = circle.  src: ink source (ink, or cyc=[inks] with per seconds; rate).
// goals: req = [[min,max] per ink] share of the incoming ink.  cur: fixed pumps/drains/springs.
// pads: tools only fit there.  zones: swipe areas.
const CHAPTERS = (c => !window.EDDY_LAYERTEST ? c : (() => {   // the two-layer test: Sorter three ways
  const so = c.flatMap(x => x.levels).find(l => l.name === 'p-sorter'), mk = (n, t, x) => Object.assign(JSON.parse(JSON.stringify(so)), { name: n, title: t, spot: so.spot, play: true }, x);
  return [{ name: 'Two layers', blurb: 'Test: the water as a thin sheet in two layers.', levels: [mk('t-pump', 'Sorter: pump', {}), mk('t-swipe', 'Sorter: swiping', { tools: {}, zones: [{ x: 0.3, y: 0.3, w: 9.4, h: 11.3 }], par: 8 }), mk('t-drain', 'Sorter: drain', { tools: { drain: 1 } })] }]; })())(__LEVELS__);
const YOURS = { name: 'Your levels', blurb: 'Levels you made or got from friends.', levels: [], custom: true };
try { YOURS.levels = JSON.parse(LS.getItem('eddy-custom') || '[]').map(l => Object.assign(l, { custom: true })); } catch (e) {}
CHAPTERS.push(YOURS);
const LEVELS = CHAPTERS.flatMap((c, ci) => c.levels.map((l, k) => Object.assign(l, { ch: ci, k }, c.area === 'flow' ? { flow: true } : {})));

// ================================================================ state
let L = null, li = 0, H = 20, DW = 1, DH = 1, aspect = 1;
let tools = [];
let curTool = 'pump';
let goals = [], done = false, simTime = 0, levelTime = 0, stepCount = 0, measureAcc = 0;
const inkTest = { on: !!window.EDDY_INK_TEST, raw: false, cons: false, fb: null, buf: new Uint8Array(16 * 32 * 4), n: 0 };   // TEST: see how much ink there is
function inkTotal() {   // the whole board's ink, as amount x area in world units, plus the thickest pixel (test only): exact float readback
  const t = inkTex(), n = t.w * t.h * 4; if (!inkTest.f || inkTest.f.length !== n) inkTest.f = new Float32Array(n);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, inkTest.f);
  let s = 0, mx = 0; const f = inkTest.f; for (let i = 0; i < n; i += 4) { const v = f[i] + f[i + 1] + f[i + 2]; s += v; if (f[i] > mx) mx = f[i]; if (f[i + 1] > mx) mx = f[i + 1]; if (f[i + 2] > mx) mx = f[i + 2]; }
  inkTest.max = mx; return s * DW * DH / (t.w * t.h);
}
if (curveT) addEventListener('load', () => {
  const st = 'font:600 10.5px/1.2 Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.9);border:1px solid rgba(190,225,255,.45);border-radius:8px;padding:2px 6px;min-height:0;min-width:0;height:auto;width:auto;margin:0';   /* small on purpose: it stays open while playing */
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:8px;right:8px;top:calc(96px + env(safe-area-inset-top));z-index:40;display:flex;flex-direction:column;align-items:flex-end;gap:4px;pointer-events:none;touch-action:none';
  const presets = [['low', 'contrast low'], ['mid', 'contrast mid'], ['high', 'contrast high']];   // same as the contrast setting in Your look
  box.innerHTML = `<button id="cv-tog" style="${st};pointer-events:auto;text-align:right;padding:3px 7px"></button><div id="cv-p" hidden style="${st};pointer-events:auto;padding:5px;width:min(100%,260px);box-sizing:border-box">
    <canvas id="cv-c" style="position:static;width:100%;height:96px;touch-action:none;display:block"></canvas><canvas id="cv-s" style="position:static;width:100%;height:15px;display:block;margin-top:3px"></canvas>
    <div id="cv-i" style="margin:2px 0;font-weight:400;opacity:.7;font-size:9px"></div>
    <div style="display:flex;flex-wrap:wrap;gap:3px;align-items:center">${presets.map(([k, n]) => `<button data-c="${k}" style="${st}">${n}</button>`).join('')}</div>
    <label style="display:flex;gap:6px;align-items:center;margin-top:3px;height:18px">stretch <input id="cv-sp" type="range" min="-2" max="3" step=".02" style="flex:1;height:14px;margin:0"><span id="cv-spv" style="min-width:4ch;text-align:right"></span></label>
    <label style="display:flex;gap:6px;align-items:center;height:18px">ink brightness <input id="cv-ib" type="range" min=".2" max="1.2" step=".02" style="flex:1;height:14px;margin:0"><span id="cv-ibv" style="min-width:4ch;text-align:right"></span></label>
    <label style="display:flex;gap:6px;align-items:center;height:18px">whiteness counts <input id="cv-wb" type="range" min="0" max="5" step=".05" style="flex:1;height:14px;margin:0"><span id="cv-wbv" style="min-width:4ch;text-align:right"></span></label>
    <label style="display:flex;gap:6px;align-items:center;height:18px">glow <input id="cv-g" type="range" min="0" max="2.5" step=".05" style="flex:1;height:14px;margin:0"><span id="cv-gv" style="min-width:4ch;text-align:right"></span></label>
    <div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:3px"><button id="cv-x" style="${st}">close</button><button id="cv-rs" style="${st}">reset</button></div></div>`;
  document.body.appendChild(box); box.style.display = 'none'; curveT.box = box;   // display, not the hidden attribute: the box's own display:flex would override hidden
  const C = curveT, cv = $('cv-c'), sv = $('cv-s'); C.save = () => { setInks(L); try { LS.setItem('eddy-curve2', JSON.stringify({ span: C.span, y: C.y, glow: C.glow, v6: 1, v7: 1, v8: 1 })); } catch (e) {} }; const save = C.save;
  const shape = t => { const u = Math.max(0, Math.min(1, t)) * 16, i = Math.min(15, Math.floor(u)); return C.y[i] + (C.y[i + 1] - C.y[i]) * (u - i); }, at = a => shape(a / C.span);
  curveNow = () => c => c.map(x => at(x * C.span));   // thick patch = the curve's ceiling (stretch)
  const nums = () => C.ink === undefined ? 'measuring…' : `ink ${C.ink.toFixed(1)} · max ${C.max.toFixed(2)}<br>light ${C.light.toFixed(1)} (${(C.light / C.area * 100).toFixed(1)}% lit)`;
  C.draw = () => {
    $('cv-tog').innerHTML = C.mode ? nums() + ' <span style="opacity:.55">' + (C.mode === 1 ? '▸' : '▾') + '</span>' : 'curve';
    if (C.mode !== 2) return;
    const r = devicePixelRatio || 1, W = cv.clientWidth * r, Hh = cv.clientHeight * r; if (!W) return; cv.width = W; cv.height = Hh; const g = cv.getContext('2d'), X = C.plot;
    const px = x => x / X * W, py = y => Hh - 6 * r - y * (Hh - 12 * r);
    g.strokeStyle = 'rgba(255,255,255,.12)'; g.lineWidth = r; for (let i = 0; i <= 4; i++) { g.beginPath(); g.moveTo(px(X * i / 4), 0); g.lineTo(px(X * i / 4), Hh); g.stroke(); g.beginPath(); g.moveTo(0, py(i / 4)); g.lineTo(W, py(i / 4)); g.stroke(); }
    if (C.hist) { const m = Math.max(...C.hist) || 1; g.fillStyle = 'rgba(120,190,255,.28)'; for (let i = 0; i < 32; i++) { const h = C.hist[i] / m * (Hh - 12 * r); g.fillRect(i / 32 * W, py(0) - h, W / 32 - r, h); } }
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.setLineDash([4 * r, 4 * r]); g.beginPath(); for (let i = 0; i <= 64; i++) { const x = X * i / 64; g.lineTo(px(x), py(1 - Math.exp(-2.2 * x))); } g.stroke(); g.setLineDash([]);
    if (C.max) { g.strokeStyle = '#ffcf5a'; g.beginPath(); g.moveTo(px(Math.min(C.max, X)), 0); g.lineTo(px(Math.min(C.max, X)), Hh); g.stroke(); }
    g.strokeStyle = '#fff'; g.lineWidth = 2 * r; g.beginPath(); for (let i = 0; i <= 96; i++) { const x = X * i / 96; g.lineTo(px(x), py(at(x))); } g.stroke();
    g.fillStyle = '#fff'; C.y.forEach((y, i) => { const x = C.span * i / 16; if (x <= X) { g.beginPath(); g.arc(px(x), py(y), 3 * r, 0, 6.3); g.fill(); } });
    g.fillStyle = 'rgba(232,242,255,.7)'; g.font = `${10 * r}px Outfit,sans-serif`; for (let i = 1; i <= 4; i++) g.fillText(String(+(X * i / 4).toFixed(2)), px(X * i / 4) - 18 * r, Hh - 2 * r);
    const sw = sv.clientWidth * r, sh = sv.clientHeight * r; sv.width = sw; sv.height = sh; const q = sv.getContext('2d'), bh = sh / 3;
    INKS.forEach((k, j) => { for (let i = 0; i < 96; i++) { const x = (i + .5) / 96 * X, m = Math.max(...k.rgb) * x, c = k.rgb.map(v => Math.round(255 * Math.min(1, at(v * x)))); q.fillStyle = `rgb(${c})`; q.fillRect(i / 96 * sw, j * bh, sw / 96 + 1, bh - r); } });
    $('cv-i').textContent = 'drag graph to draw · drag panel to move · yellow: thickest · bars: pixels per amount · dashed: soft';
    $('cv-g').value = C.glow; $('cv-gv').textContent = C.glow.toFixed(2); $('cv-wb').value = inkWB; $('cv-wbv').textContent = inkWB.toFixed(2); $('cv-ib').value = inkB; $('cv-ibv').textContent = inkB.toFixed(2); $('cv-sp').value = Math.log2(C.span); $('cv-spv').textContent = C.span.toFixed(2);
    box.querySelectorAll('[data-c]').forEach(b => b.style.borderColor = curveIs(b.dataset.c) ? '#ffcf5a' : 'rgba(190,225,255,.5)');
  };
  const setY = e => { const b = cv.getBoundingClientRect(), a = (e.clientX - b.left) / b.width * C.plot, i = Math.round(a / C.span * 16), y = 1 - (e.clientY - b.top - 6) / (b.height - 12); if (i >= 0 && i <= 16) C.y[i] = Math.max(0, Math.min(1, y)); C.draw(); };
  cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); setY(e); }; cv.onpointermove = e => { if (e.buttons || e.pressure) setY(e); }; cv.onpointerup = () => save();
  box.addEventListener('pointerdown', e => e.stopPropagation()); box.addEventListener('touchstart', e => e.stopPropagation());
  const place = () => { box.style.transform = `translate(${C.ox || 0}px,${C.oy || 0}px)`; }; place();
  let drag = null, moved = false;   // drag the panel (anywhere but the graph and the sliders) to move it out of the way
  box.addEventListener('pointerdown', e => { if (e.target.closest('#cv-c,input')) return; drag = { x: e.clientX, y: e.clientY, ox: C.ox || 0, oy: C.oy || 0, id: e.pointerId }; moved = false; });
  addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!moved && Math.hypot(dx, dy) < 8) return; moved = true; C.ox = drag.ox + dx; C.oy = drag.oy + dy; place(); });
  addEventListener('pointerup', e => { if (!drag || e.pointerId !== drag.id) return; drag = null; if (moved) { try { LS.setItem('eddy-curve-pos', JSON.stringify([C.ox, C.oy])); } catch (er) {} } });
  box.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  try { [C.ox, C.oy] = JSON.parse(LS.getItem('eddy-curve-pos') || '[0,0]'); place(); } catch (e) {}
  C.show = m => { C.mode = m; setInks(L); box.style.display = m ? 'flex' : 'none'; $('cv-p').hidden = m !== 2; C.draw(); };   // 0 hidden, 1 numbers only, 2 numbers and curve panel; opened from the developer settings
  $('cv-tog').onclick = () => C.show(C.mode === 1 ? 2 : 1); $('cv-x').onclick = () => C.show(0);
  $('cv-rs').onclick = () => {   // back to the defaults: mid contrast, stretch 3, ink brightness 0.62, whiteness counts 0.35, mid glow
    C.span = spanDef(); inkB = .62; inkWB = .35; try { LS.setItem('eddy-inkb2', inkB); LS.setItem('eddy-inkwb2', inkWB); } catch (e) {} setGlowLv('mid'); setContrast('mid'); C.draw(); };
  box.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { setContrast(b.dataset.c); C.draw(); });
  $('cv-sp').oninput = e => { C.span = 2 ** +e.target.value; save(); C.draw(); };
  $('cv-g').oninput = e => { C.glow = +e.target.value; save(); C.draw(); };
  $('cv-wb').oninput = e => { inkWB = +e.target.value; try { LS.setItem('eddy-inkwb2', inkWB); } catch (er) {} setInks(L); C.draw(); }; $('cv-ib').oninput = e => { inkB = +e.target.value; try { LS.setItem('eddy-inkb2', inkB); } catch (er) {} setInks(L); C.draw(); };
  C.draw();
});
if (inkTest.on) addEventListener('load', () => {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;right:8px;top:calc(56px + env(safe-area-inset-top));z-index:12;display:flex;flex-direction:column;gap:6px;align-items:flex-end';
  const st = 'font:600 12px Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.85);border:1px solid rgba(190,225,255,.5);border-radius:14px;padding:6px 10px';
  box.innerHTML = `<button id="it-view" style="${st}">view: normal</button><div id="it-num" style="${st}">ink: –</div>`;
  document.body.appendChild(box);
  $('it-view').onclick = () => { inkTest.raw = !inkTest.raw; $('it-view').textContent = 'view: ' + (inkTest.raw ? 'amount (no glow)' : 'normal'); };
});
const inkSpreadN = () => tune.spread ?? 4;   // colour blends with the ink up to this many ink pixels around, every step: fine stripes of two colours turn into their mix, the amount of ink stays put, so swirls stay sharp
let zoneFlash = 0, zoneFlashZ = null, touches = [];   // zoneFlashZ: the one swipe area to light, or null for all
let swipes = [];
let lay = null, velTmp = null, hT = null, dye, vel, div, curlT, press, bloomA, bloomB, maskTex, measureT, parts;
let cw = 1, ch = 1, dpr = 1, kCells = 1, topPad = 0, botPad = 0, midY = 0, vTop = 0, vBot = 1;
const EDGE = 16;   // CSS px between the basin and the screen's sides and bottom: the edge runs under the side buttons, about three quarters across
const cam = { x: 5, y: 10, s: 40, fit: 40, min: 20, max: 80 };
let camUser = false, zoomedIn = false, zoomPend = false, zoomWheelT = 0, zoomRel = 1;   // zoomRel: how far the player likes standard levels zoomed in, kept from level to level
try { zoomRel = Math.max(1, Math.min(2.4, +LS.getItem('eddy-zoom') || 1)); } catch (e) {}
const startZoom = () => 1;   // levels open fitted unless the player has a kept view (below)
const stdLevel = () => L && !L.whole && VW === 10 && H === 20 && L.camX === undefined && L.camY === undefined;   // the standard tank: every one the same size and place on screen
let keptCam = null; try { keptCam = JSON.parse(LS.getItem('eddy-view2') || 'null'); } catch (e) {}   // the view the player set on a standard level: scale in screen pixels per cell and centre, so every standard level opens exactly the same
// Views. Two defaults, both measured from the screen: cam.fit is the one for the bars as they are now (eye on: between the bars; eye off: nearly the whole screen).
// The player's own view (camUser) starts with a pinch, scroll or two-finger pan and is kept exactly, also across standard levels and whatever the eye says.
// Letting go at or below the default snaps back to it and forgets the own view. The zoom limits come from the eye-on view only, so they never move.
function saveCam() { if (!stdLevel()) return; keptCam = camUser ? { s: cam.s / dpr, x: cam.x, y: cam.y } : null; try { LS.setItem('eddy-view2', JSON.stringify(keptCam)); } catch (e) {} }
function applyKeptCam() { if (!stdLevel() || !keptCam) return false; cam.s = keptCam.s * dpr; cam.x = keptCam.x; cam.y = keptCam.y; clampCam(); camUser = true; return true; }
function defaultView() { return { s: cam.fit, x: L.camX !== undefined ? L.camX : VW / 2, y: L.camY !== undefined ? L.camY : H / 2 }; }
let glideId = 0;
function glideTo(v) {   // a short, smooth move of the view; any touch of the player's stops it
  const a = { s: cam.s, x: cam.x, y: cam.y }, t0 = performance.now(), id = ++glideId;
  const step = () => { if (id !== glideId) return; const k = Math.min(1, (performance.now() - t0) / 360), e = k * k * (3 - 2 * k);
    cam.s = a.s + (v.s - a.s) * e; cam.x = a.x + (v.x - a.x) * e; cam.y = a.y + (v.y - a.y) * e; clampCam(); if (k < 1) requestAnimationFrame(step); };
  step();
}
function viewSettled() {   // fingers lifted or scrolling stopped: back at (or below) the default means back to the default
  if (cam.s <= cam.fit * 1.03) { camUser = false; const v = defaultView(); cam.s = Math.max(cam.s, cam.min); glideTo(v); }
  saveCam();
}
function zoomStep() {}   // (the lesson's zoom step is gone; kept as a no-op for the gesture code)   // the lesson step: any real zoom counts, once the fingers are lifted; where they leave it is kept   // the player zoomed or panned this level: keep their view when the screen changes
const maskCanvas = document.createElement('canvas');
const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
let maskData = null;
let doneSet = new Set();
try { doneSet = new Set(JSON.parse(LS.getItem('eddy5-done') || '[]')); } catch (e) {}

const toUV = (x, y) => [(x + M) / DW, (y + M) / DH];
const toPx = (x, y) => [cw / 2 + (x - cam.x) * cam.s, midY - (y - cam.y) * cam.s];
const fromPx = (px, py) => ({ x: cam.x + (px - cw / 2) / cam.s, y: cam.y - (py - midY) / cam.s });
const rUV = r => r / DH;
const tall = () => !L.whole && (H > 21 || VW > 10.5);   // a level marked whole starts showing all of itself, without the map
const wide = () => !L.whole && VW > 10.5;

const hasWeight = () => !!(L && L.dens && L.dens.some(v => v));
const partsOn = () => CFG.PARTS || hasWeight();
function initParticles() {
  const n = CFG.PARTICLES, d = new Float32Array(n * n * 4);
  for (let i = 0; i < n * n; i++) { d[i*4] = Math.random(); d[i*4+1] = Math.random(); d[i*4+2] = Math.random() * 5; d[i*4+3] = Math.random(); }
  parts = dfbo(n, n, PFMT, PFMT[2], gl.NEAREST, d);
}
// screen size & camera limits
let lastDpr = 0, simReady = false;
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, dprCap);
  if (lastDpr && cam.s && dpr !== lastDpr) cam.s *= dpr / lastDpr;   // keep the same view when the pixel density changes (quality step)
  lastDpr = dpr;
  cw = canvas.width = ui.width = Math.round(innerWidth * dpr);
  ch = canvas.height = ui.height = Math.round(innerHeight * dpr);
  // a tip line under the title may grow the bar for a moment: the tank does not move for it
  const tlb = $('tutl'), tutB = tlb && !ED && !(L && L.whole) ? (parseFloat(getComputedStyle(tlb).top) || 112) + 84 : 0;   // two lines of the current step   // room for the one-line checklist in every level alike (lesson or not), so the tank never moves between levels
  const zen = document.body.classList.contains('zen') && !ED, tl = $('tutl');
  const topN = Math.max(92, $('top').offsetHeight - (($('hint') && $('hint').offsetHeight) || 0) + 2, tutB) * dpr;   // eye on: below the top bar and the checklist's room
  const topZ = Math.max((parseFloat(getComputedStyle($('top')).paddingTop) || 10) + 8, tl && !tl.hidden ? tutB : 0) * dpr;   // eye off: only a lesson's checklist keeps its room
  botPad = (document.body.classList.contains('editing') ? ($('edbar').offsetHeight || 200) + 6 : Math.max(70, $('bottom').offsetHeight + 6)) * dpr;   // the bottom row stays with the eye off too
  topPad = (Math.max((parseFloat(getComputedStyle($('top')).paddingTop) || 10) + 8, 0)) * dpr;   // one view for everyone: the tank uses the whole screen above the bottom row; the top bar and buttons lie over it
  vTop = topPad; vBot = ch - botPad;
  const std = L && !ED && !L.whole && !tall() && !document.body.classList.contains('editing');   // a normal level: the basin fills the width, its bottom edge as far from the screen's bottom as its sides from the sides
  if (std) {
    const m = EDGE * dpr, sab = (($('sab') && $('sab').offsetHeight) || 0) * dpr, bot = ch - m - sab;
    let s0 = (cw - 2 * m) / VW; if (H * s0 > bot) s0 = bot / H;   // the walls themselves sit at the margin; too tall for the screen: as big as fits, its top at the screen's edge
    vBot = bot; vTop = bot - H * s0;
  }
  const availH = vBot - vTop;
  midY = vTop + availH / 2;
  document.documentElement.style.setProperty('--topbar', topPad / dpr + 'px'); document.documentElement.style.setProperty('--botbar', botPad / dpr + 'px');
  const mapW = tall() && !wide() ? (MAP_W + 10) * dpr : 0, sideN = cw - mapW - 2 * (($('side') && $('side').offsetWidth + 4) || 0) * dpr, sideZ = cw - mapW - 16 * dpr;   // eye on: the button column keeps the tank clear (both sides, so it stays centred)
  const availN = ch - topN - botPad;
  const wholeN = Math.min(sideN / (VW + .5), availN / (H + .5)), fitN = Math.min(sideN / (Math.min(VW, 10) + .5), availN / (Math.min(H, 20) + .5));
  const wholeZ = Math.min(sideZ / (VW + .5), availH / (H + .5)), fitZ = Math.min(sideZ / (Math.min(VW, 10) + .5), availH / (Math.min(H, 20) + .5));
  if (std) { cam.fit = cam.min = availH / H; cam.max = cam.fit * 2.4; }
  else { cam.fit = L && L.whole ? wholeZ : fitZ;   // the default; big levels show all of themselves
    cam.min = wholeZ; cam.max = fitZ * 2.4; }
  cam.s = Math.max(cam.min, Math.min(cam.max, cam.s || cam.fit));
  clampCam();
}
function mapTo(sx, sy) { const m = mapRect(); cam.y = H - (sy - m.my) / m.sy; if (wide()) cam.x = (sx - m.mx) / m.sx; clampCam(); }
const MAP_W = 30;   // scrollbar width in CSS px on tall levels
function mapRect() {
  if (wide()) {   // landscapes: a small map in the corner
    const availH = ch - topPad - botPad;
    let mw = 84 * dpr, mh = mw * H / VW;
    if (mh > availH * .28) { mh = availH * .28; mw = mh * VW / H; }
    const mx = cw - mw - 10 * dpr, my = ch - botPad - mh - 10 * dpr;
    return { mx, my, mw, mh, sx: mw / VW, sy: mh / H };
  }
  const mw = MAP_W * dpr, mh = ch - topPad - botPad - 16 * dpr, mx = cw - mw - 6 * dpr, my = topPad + 8 * dpr;
  return { mx, my, mw, mh, sx: mw / VW, sy: mh / H };
}
function clampCam() {
  cam.s = Math.max(cam.min, Math.min(cam.max, cam.s));
  const availH = vBot - vTop;
  const halfH = availH / 2 / cam.s, halfW = cw / 2 / cam.s;
  cam.y = halfH * 2 >= H + .5 ? H / 2 : Math.max(halfH - .25, Math.min(H + .25 - halfH, cam.y));
  const shift = tall() && !wide() ? (MAP_W + 8) * dpr / 2 / cam.s : 0;
  cam.x = halfW * 2 >= VW + .5 + 2 * shift ? VW / 2 + shift : Math.max(halfW - .25, Math.min(VW + .25 - halfW + 2 * shift, cam.x));
}
// simulation buffers sized to the tank
function dyeDims() {
  const area = DW * DH / (10.7 * 20.7), pix = CFG.DYE_PIX * Math.min(2.2, Math.max(1, area));
  const dyeW = Math.round(Math.min(640 * DW / 10.7, Math.sqrt(pix * DW / DH))), dyeH = Math.round(dyeW * DH / DW);
  return { dyeW, dyeH, bW: Math.round(dyeW * CFG.BLOOM_F), bH: Math.round(dyeH * CFG.BLOOM_F) };
}
// quality change mid-level: only the ink image changes size, so resample it instead of starting over
function resizeDyeKeep() {
  const { dyeW, dyeH, bW, bH } = dyeDims(), HF = gl.HALF_FLOAT, LIN = gl.LINEAR;
  if (dyeW === dye.w && dyeH === dye.h) return;
  const old = [dye.read, dye.write, bloomA, bloomB], nd = dfbo(dyeW, dyeH, ...DYEF());
  P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, dye.read.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(nd.read);
  for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); }
  allTargets = allTargets.filter(o => !old.includes(o));
  dye = nd; bloomA = fbo(bW, bH, FMT.rgba, HF, LIN); bloomB = fbo(bW, bH, FMT.rgba, HF, LIN);
  if (partsOn() && !parts) initParticles();
  buildMask(dyeW, dyeH);
}
function resizeVelKeep() {
  const simW = Math.round(CFG.SIM * DW / 10.7), simH = Math.round(simW * DH / DW);
  if (simW === vel.w && simH === vel.h) return;
  const HF = gl.HALF_FLOAT, oldK = kCells, newK = simH / DH;
  const old = [vel.read, vel.write, press.read, press.write, div, curlT, hT.read, hT.write], nv = dfbo(simW, simH, FMT.rg, HF, gl.LINEAR);
  P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, vel.read.attach(0)); gl.uniform1f(P.clear.u.value, newK / oldK); blit(nv.read);   // speeds are in cells, so rescale
  for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); }
  allTargets = allTargets.filter(o => !old.includes(o));
  vel = nv; press = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST); div = fbo(simW, simH, PF[0], PF[1], gl.NEAREST); curlT = fbo(simW, simH, FMT.r, HF, gl.LINEAR);
  hT = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST); for (const d of [hT.read, hT.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  for (const d of [press.read, press.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  kCells = newK;
}
function applyPhys(p) { physSettings(p); if (vel) resizeVelKeep(); try { LS.setItem('eddy-phys-auto', autoPhys); } catch (e) {} }
function buildSim() {
  freeTargets();
  DW = VW + 2 * M; DH = H + 2 * M; aspect = DW / DH;
  const simW = Math.round(CFG.SIM * DW / 10.7), simH = Math.round(simW * DH / DW);   // same cell size on every tank
  const { dyeW, dyeH, bW, bH } = dyeDims();
  const HF = gl.HALF_FLOAT, LIN = gl.LINEAR;
  if (!probeRounding.done) { probeRounding.done = true; probeRounding(); }
  dye = dfbo(dyeW, dyeH, ...DYEF());
  vel = dfbo(simW, simH, FMT.rg, HF, LIN);
  div = fbo(simW, simH, PF[0], PF[1], gl.NEAREST);
  curlT = fbo(simW, simH, FMT.r, HF, gl.LINEAR);
  press = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST); hT = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST);
  bloomA = fbo(bW, bH, FMT.rgba, HF, LIN);
  bloomB = fbo(bW, bH, FMT.rgba, HF, LIN);
  measureT = fbo(16, 1, [gl.RGBA8, gl.RGBA], gl.UNSIGNED_BYTE, gl.NEAREST);
  if (!parts) initParticles();
  kCells = simH / DH;
  buildMask(dyeW, dyeH);
}

// ---------------------------------------------------------------- mechanics: moving obstacles, gates, regions, lanterns, portals
const isDyn = o => !!(o.spin || o.slide);
const gateOpen = new Set(), litSet = new Set(), srcUsed = new Map(), portalMix = new Map();
const gateIsOpen = o => gateOpen.has(o);
const dynA = new Float32Array(32), dynB = new Float32Array(32); let nDyn = 0;
function updateDyn() {
  nDyn = 0; const t = levelTime;
  for (const o of L.obs || []) {
    if (!isDyn(o) || nDyn >= 8 || gateIsOpen(o)) continue;
    let x = o.x, y = o.y, vx = 0, vy = 0;
    if (o.slide) { const per = o.slide.per || 6, ph = 2 * Math.PI * t / per, w = 2 * Math.PI / per;
      x += o.slide.dx * Math.sin(ph); y += o.slide.dy * Math.sin(ph); vx = o.slide.dx * Math.cos(ph) * w; vy = o.slide.dy * Math.cos(ph) * w; }
    const ang = (o.rot || 0) + (o.spin || 0) * t, i = nDyn * 4;
    dynA[i] = x; dynA[i + 1] = y;
    if (o.t === 'c') { dynA[i + 2] = o.r; dynA[i + 3] = -1; } else if (o.t === 'p') { dynA[i + 2] = o.r; dynA[i + 3] = -(o.n || 3); } else { dynA[i + 2] = o.w / 2; dynA[i + 3] = o.h / 2; }   // polygons were packed as rects with no size, so a spinning wedge was invisible and let water through
    dynB[i] = ang; dynB[i + 1] = o.spin || 0; dynB[i + 2] = vx; dynB[i + 3] = vy;
    o.cx = x; o.cy = y; o.ca = ang; nDyn++;
  }
}
function setDyn(pr) {
  const u = pr.u;   // set whatever this shader actually uses (unused uniforms are compiled away)
  if (u.uW !== undefined) gl.uniform3f(u.uW, DW, DH, M);
  if (u.kC !== undefined) gl.uniform1f(u.kC, kCells);
  if (u.nDyn === undefined) return;
  gl.uniform1i(u.nDyn, nDyn);
  if (nDyn) { gl.uniform4fv(u.dA, dynA); gl.uniform4fv(u.dB, dynB); }
}
const FX_T = { filter: 1, conv: 2, thick: 3 };
let fxA = new Float32Array(32), fxB = new Float32Array(32), nFx = 0, fxDyeOn = false, fxVelOn = false;
function buildFx() {
  nFx = 0; fxDyeOn = false; fxVelOn = !!L.dens;
  for (const f of L.fx || []) {
    if (nFx >= 8) break; const i = nFx * 4;
    if (f.r) { fxA[i] = f.x; fxA[i + 1] = f.y; fxA[i + 2] = f.r; fxA[i + 3] = -1; }
    else { fxA[i] = f.x + f.w / 2; fxA[i + 1] = f.y + f.h / 2; fxA[i + 2] = f.w / 2; fxA[i + 3] = f.h / 2; }
    fxB[i] = FX_T[f.t]; fxB[i + 1] = f.t === 'conv' ? f.from : f.ink || 0; fxB[i + 2] = f.to || 0;
    fxB[i + 3] = f.k || (f.t === 'thick' ? 6 : f.t === 'conv' ? 3 : 30);   // filters hold even against fast strokes
    if (f.t === 'thick') fxVelOn = true; else fxDyeOn = true;
    nFx++;
  }
}
function setFx(pr, dt) { const u = pr.u; gl.uniform1i(u.nF, nFx); gl.uniform1f(u.dt, dt); if (nFx) { gl.uniform4fv(u.fA, fxA); gl.uniform4fv(u.fB, fxB); } }
// currents can pulse, turn or sweep; tools never do
function featState(t) {
  const per = t.per || 6;
  t.on = !t.pulse || (((levelTime + (t.off || 0)) % per) / per) < t.pulse;
  t.ae = (t.a || 0) + (t.spin || 0) * levelTime + (t.sweep ? t.sweep * Math.sin(2 * Math.PI * levelTime / per) : 0);
}
const allLit = () => !(L.lights && L.lights.length) || L.lights.every(o => litSet.has(o));
function resetMechanics() {
  tutGate = false; fogA.clear(); shownHints.clear(); aimDrags = 0; undoStack = []; lastBubble = null; gateOpen.clear(); litSet.clear(); srcUsed.clear(); portalMix.clear();
  for (const o of L.obs || []) if (o.gate && o.gate.open) gateOpen.add(o);
  buildFx(); nDyn = 0;
}
function openGatesFor(gi) {   // pool gi just filled: open its gates
  let ch = false;
  for (const o of L.obs || []) if (o.gate && o.gate.goal === gi && !gateOpen.has(o)) { gateOpen.add(o); ch = true; }
  if (ch) { buildMask(maskCanvas.width, maskCanvas.height); freeTools(); Snd.whoosh && Snd.whoosh(.5); Snd.bell(1, .6); }
}
function gateAt(p) {
  for (const o of L.obs || []) if (o.gate === 'tap' || (o.gate && o.gate.tap)) {
    if (o.t === 'c' ? Math.hypot(p.x - o.x, p.y - o.y) < o.r + .4 : Math.abs(p.x - o.x) < o.w / 2 + .4 && Math.abs(p.y - o.y) < o.h / 2 + .4) return o;
  }
  return null;
}
function regPath(c, sx, sy, hh, o) {   // obstacle outline on a 2D canvas (mask and editor share it)
  if (o.t === 'p') {
    const n = o.n || 3;
    for (let k = 0; k < n; k++) { const a = (o.rot || 0) + Math.PI / 2 + k * 2 * Math.PI / n, px = (o.x + Math.cos(a) * o.r + M) * sx, py = hh - (o.y + Math.sin(a) * o.r + M) * sy;
      k ? c.lineTo(px, py) : c.moveTo(px, py); }
    c.closePath();
  } else if (o.t === 'r') {
    const cx = (o.x + M) * sx, cy = hh - (o.y + M) * sy, w = o.w * sx, h = o.h * sy, r = Math.min(w, h) * .5;
    c.save(); c.translate(cx, cy); c.rotate(-(o.rot || 0));
    if (c.roundRect) c.roundRect(-w / 2, -h / 2, w, h, r); else c.rect(-w / 2, -h / 2, w, h);
    c.restore();
  } else c.ellipse((o.x + M) * sx, hh - (o.y + M) * sy, o.r * sx, o.r * sy, 0, 0, Math.PI * 2);
}
function drawShapes(c, sx, sy, hh) {
  for (const o of L.obs || []) {
    if (isDyn(o) || gateIsOpen(o)) continue;
    c.beginPath(); regPath(c, sx, sy, hh, o); c.fill();
  }
}
function drawShapesOld(c, sx, sy, hh) {
  for (const o of L.obs || []) {
    c.beginPath();
    if (o.t === 'r') {
      const x = (o.x - o.w / 2 + M) * sx, y = hh - (o.y + o.h / 2 + M) * sy;
      const r = Math.min(o.w * sx, o.h * sy) * .5;
      if (c.roundRect) c.roundRect(x, y, o.w * sx, o.h * sy, r); else c.rect(x, y, o.w * sx, o.h * sy);
    } else c.ellipse((o.x + M) * sx, hh - (o.y + M) * sy, o.r * sx, o.r * sy, 0, 0, Math.PI * 2);
    c.fill();
  }
}
function buildMask(w, h) {
  maskCanvas.width = w; maskCanvas.height = h;
  const sx = w / DW, sy = h / DH;
  mctx.fillStyle = '#fff'; mctx.fillRect(0, 0, w, h);
  mctx.fillStyle = '#000';
  mctx.beginPath();
  if (mctx.roundRect) mctx.roundRect(M * sx, M * sy, VW * sx, H * sy, .35 * sx); else mctx.rect(M * sx, M * sy, VW * sx, H * sy);
  mctx.fill();
  mctx.fillStyle = '#fff';
  drawShapes(mctx, sx, sy, h);
  maskData = mctx.getImageData(0, 0, w, h).data;
  if (!maskTex) maskTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, maskCanvas);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}
function solidAt(x, y) {
  const mx = Math.floor((x + M) / DW * maskCanvas.width), my = Math.floor(maskCanvas.height - (y + M) / DH * maskCanvas.height);
  if (mx < 0 || my < 0 || mx >= maskCanvas.width || my >= maskCanvas.height) return true;
  return maskData[(my * maskCanvas.width + mx) * 4] > 100;
}
function bindMask(id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, maskTex); return id; }

// ================================================================ sim ops
function splatTo(target, x, y, r, c0, c1, c2) {
  const [u, v] = toUV(x, y);
  P.splat.bind();
  gl.uniform1i(P.splat.u.uTarget, target.read.attach(0)); setStag(P.splat, target === vel && STAG());
  gl.uniform1f(P.splat.u.aspectRatio, aspect);
  gl.uniform2f(P.splat.u.point, u, v);
  gl.uniform3f(P.splat.u.color, c0, c1, c2);
  gl.uniform1f(P.splat.u.radius, rUV(r) ** 2);
  blit(target.write); target.swap();
}
const splatDye = (x, y, r, c) => splatTo(dye, x, y, r, c[0], c[1], c[2]);
const splatVel = (x, y, r, vx, vy) => splatTo(vel, x, y, r, vx * kCells, vy * kCells, 0);
function force(x, y, r, tx, ty, amt) {
  const [u, v] = toUV(x, y);
  P.force.bind();
  gl.uniform1i(P.force.u.uTarget, vel.read.attach(0)); setStag(P.force);
  gl.uniform1f(P.force.u.aspectRatio, aspect);
  gl.uniform2f(P.force.u.point, u, v);
  gl.uniform1f(P.force.u.radius, rUV(r) ** 2);
  gl.uniform2f(P.force.u.target, tx * kCells, ty * kCells);
  gl.uniform1f(P.force.u.amount, 1 - Math.pow(1 - Math.min(amt, .999), CFG.DT * 60));   // tuned per 1/60 s step; same pull per second at any step size
  blit(vel.write); vel.swap();
}
const allFeatures = () => (L.cur || []).concat(tools);
// which ink a (possibly cycling) source is emitting right now
function srcInk(src) {
  if (!src.cyc) return src.ink;
  return src.cyc[Math.floor((levelTime + (src.off || 0)) / src.per) % src.cyc.length];
}
function applyForces() {
  const dt = CFG.DT;
  if (inkTest.on) {   // test only: scripted experiments
    inkTest.setFade = v => { fadeOv = v; }; inkTest.setInk = v => { inkOv = v; }; inkTest.openGate = i => { gateOpen.add(L.obs[i]); buildMask(maskCanvas.width, maskCanvas.height); }; inkTest.place = (type, x, y, a, p) => { tools.push(inkTest.lastTool = { type, x, y, a: a ?? Math.PI / 2, p: p ?? 1, pad: null }); };
    inkTest.region = (x0, x1, y0, y1, tt) => { const t = tt || inkTex(), n = t.w * t.h * 4, f = new Float32Array(n); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); let s = 0;
      for (let j = 0; j < t.h; j++) { const y = (j + .5) / t.h * DH - M; if (y < y0 || y > y1) continue; for (let i = 0; i < t.w; i++) { const x = (i + .5) / t.w * DW - M; if (x < x0 || x > x1) continue; const k = (j * t.w + i) * 4; s += f[k] + f[k + 1] + f[k + 2]; } }
      return s * DW * DH / (t.w * t.h); }; inkTest.levels = LEVELS; inkTest.L = L; inkTest.waterReset = () => waterReset(); inkTest.ntools = () => tools.length; inkTest.cfg = CFG; inkTest.readTex = k => { const t = k === 'vel' ? vel.read : k === 'F' ? macT.F.read : k === 'D' ? macT.D : k === 'mask' ? null : null; const f = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); return { w: t.w, h: t.h, d: Array.from(f) }; }; window.inkTest = inkTest;
    inkTest.tot = () => [inkTest.region(-9, 99, -9, 99, dye.read), lay ? inkTest.region(-9, 99, -9, 99, lay.dye.read) : 0].map(v => v.toFixed(2)).join('+'); inkTest.clear = () => { for (const t of [dye.read, dye.write, vel.read, vel.write, press.read, press.write, hT.read, hT.write].concat(lay ? [lay.vel.read, lay.vel.write, lay.dye.read, lay.dye.write, lay.view] : [])) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } };
    inkTest.velStats = () => { const t = vel.read, W = t.w, Hh = t.h, f = new Float32Array(W * Hh * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.FLOAT, f);
      const u = (i, j) => f[(j * W + i) * 4], v = (i, j) => f[(j * W + i) * 4 + 1], wx = i => (i + .5) / W * DW - M, wy = j => (j + .5) / Hh * DH - M;
      const dcS = (i, j) => u(i + 1, j) - u(i, j) + v(i, j + 1) - v(i, j); let sc = 0, sq = 0, sw = 0, n = 0, top = [];
      for (let j = 4; j < Hh - 5; j++) for (let i = 4; i < W - 5; i++) { const x = wx(i), y = wy(j); if (Math.hypot(x - 5, y - 9.5) < 2.9) continue;
        const dc = STAG() ? u(i + 1, j) - u(i, j) + v(i, j + 1) - v(i, j) : (u(i + 1, j) - u(i - 1, j)) / 2 + (v(i, j + 1) - v(i, j - 1)) / 2, dq = STAG() ? dcS(i, j) : (u(i + 1, j) + u(i + 1, j + 1) - u(i, j) - u(i, j + 1)) / 2 + (v(i, j + 1) + v(i + 1, j + 1) - v(i, j) - v(i + 1, j)) / 2, w = (v(i + 1, j) - v(i - 1, j)) / 2 - (u(i, j + 1) - u(i, j - 1)) / 2;
        sc += dc * dc; sq += dq * dq; sw += w * w; n++; top.push([Math.abs(dq), +x.toFixed(1), +y.toFixed(1)]); }
      top.sort((a, b) => b[0] - a[0]); return { W, Hh, central: Math.sqrt(sc / n), compact: Math.sqrt(sq / n), curl: Math.sqrt(sw / n), top: top.slice(0, 4) }; };
    inkTest.mgTest = (n, jac, nLv, cIt) => { mgLevels(); mg.nLv = nLv; mg.cIt = cIt; const l = mg.lv[0], out = [], buf = new Float32Array(l.w * l.h * 4);
      const res = () => { const R = P.mgResid; R.bind(); gl.uniform2f(R.u.texelSize, 1 / l.w, 1 / l.h); gl.uniform1i(R.u.uMask, bindMask(2)); setDyn(R); gl.uniform1i(R.u.uP, press.read.attach(0)); gl.uniform1i(R.u.uF, div.attach(1)); gl.uniform1f(R.u.s2, 1); gl.uniform1f(R.u.fK, -1); blit(l.r);
        gl.bindFramebuffer(gl.FRAMEBUFFER, l.r.fbo); gl.readPixels(0, 0, l.w, l.h, gl.RGBA, gl.FLOAT, buf); let q = 0, m = 0; for (let i = 0; i < buf.length; i += 4) { q += buf[i] * buf[i]; m = Math.max(m, Math.abs(buf[i])); } return [Math.sqrt(q / (l.w * l.h)).toFixed(3), m.toFixed(2)]; };
      const fwd = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, div.fbo); gl.readPixels(0, 0, l.w, l.h, gl.RGBA, gl.FLOAT, buf); let q = 0; for (let i = 0; i < buf.length; i += 4) q += buf[i] * buf[i]; return Math.sqrt(q / (l.w * l.h)).toFixed(3); };
      out.push('div ' + fwd(), res()); for (let c = 0; c < n; c++) { if (jac) mgSmooth(0, jac); else mgCycle(0); out.push(res()); } return JSON.stringify(out); };
    inkTest.radial = (cx, cy, rr) => { const t = DEEP() && DEEP_DRAIN() && lay ? lay.tot : vel.read, W = t.w, Hh = t.h, f = new Float32Array(W * Hh * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.FLOAT, f);
      const st = STAG(), smp = (x, y, c) => { const fx = (x + M) / DW * W - .5 + (st && c === 0 ? .5 : 0), fy = (y + M) / DH * Hh - .5 + (st && c === 1 ? .5 : 0), i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, g = (ii, jj) => f[(jj * W + ii) * 4 + c];
        return (g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b; };
      let s = 0; for (let k = 0; k < 64; k++) { const an = k / 64 * 6.2832, x = cx + rr * Math.cos(an), y = cy + rr * Math.sin(an); s += -(smp(x, y, 0) * Math.cos(an) + smp(x, y, 1) * Math.sin(an)); } return s / 64 / kCells; };
    if (inkTest.ext) inkTest.ext({ force, splatVel, splatDye, CFG, step: stepCount });
  }
  for (const src of L.src) {
    const m = Math.hypot(src.dx, src.dy) || 1;
    if (src.amount) { const u = srcUsed.get(src) || 0; if (u >= src.amount) continue; srcUsed.set(src, u + dt); }   // finite source
    const c = [0, 0, 0], e = CFG.SRC_EMIT * dt * (inkOv ?? tune.ink ?? (CTRL_LAB ? inkDef() : src.rate ?? 1));
    if (src.portal) {   // a portal exit is the drain's exhaust: out comes all the ink the drain took in, blown out along its arrow
      const d = (L.cur || []).find(t => t.type === 'drain' && L.src[t.to] === src), on = d && d.on !== false ? (d.p ?? 1) : 0; if (!on) continue;
      const j = Math.min(1, 2 * on); force(src.x, src.y, CFG.SRC_R * 1.4, src.dx / m * CFG.SRC_SPEED * j, src.dy / m * CFG.SRC_SPEED * j, .3);   // an exhaust: blows out along its arrow like a source while its drain pulls
      const a = portalMix.get(src) || [0, 0, 0], tot = a[0] + a[1] + a[2]; if (tot < .01) continue;
      // everything the drain takes comes out here: the ink it eats (DRAIN_EAT over ~0.40 of area) and the ink in the water it swallows (DRAIN_S over ~1.13), spread over this splat (0.45)
      const k = on * dt * (CFG.DRAIN_EAT * .403 + CFG.DRAIN_S * pullK() * 1.131) / (Math.PI * CFG.SRC_R * CFG.SRC_R); c[0] = a[0] * k; c[1] = a[1] * k; c[2] = a[2] * k;
      splatDye(src.x, src.y, CFG.SRC_R, c); continue;
    } else c[srcInk(src)] = e;
    force(src.x, src.y, CFG.SRC_R * 1.4, src.dx / m * CFG.SRC_SPEED, src.dy / m * CFG.SRC_SPEED, .3);
    splatDye(src.x, src.y, CFG.SRC_R, c);
  }
  for (const t of allFeatures()) featState(t);
  for (const t of allFeatures()) if (t.type === 'pump' && !t.fresh && t.on) {
    const p = t.p ?? 1; if (p <= 0) continue;   // a pump at 0% is off
    force(t.x, t.y, t.r || CFG.PUMP_R, Math.cos(t.ae) * CFG.PUMP_SPEED * p, Math.sin(t.ae) * CFG.PUMP_SPEED * p, CFG.PUMP_AMT);
  }
  for (const w of swipes) splatVel(w.x, w.y, CFG.SWIPE_R, w.dx * CFG.SWIPE_FORCE, w.dy * CFG.SWIPE_FORCE);
  swipes.length = 0;
  if (done) for (const g of goals) if (g.bloom > 0) {   // celebration swirls only once the whole level is solved
    const a = simTime * 1.7 + g.x, k = Math.min(1, g.bloom) * dt * 5;
    if (g.outMix === undefined) { const f = g.frac || [], t = f.reduce((x, y) => x + (y || 0), 0); g.outMix = t > .01 ? [0, 1, 2].map(i => (f[i] || 0) / t) : null; }   // the colour that went in comes back out (Marius, 3 Dec)
    const w = g.outMix ? g.outMix.map(v => v * 1.6) : g.req ? g.req.map(r => (r[0] + Math.min(r[1], 1)) / 2 * (r[0] > 0 ? 1 : .15)) : [1, 1, 1];
    const wt = (Math.sin(simTime * 1.3 + g.y) + 1.4) / 2.4;
    splatVel(g.x, g.y, .45, Math.cos(a) * 2, Math.sin(a) * 2);
    splatDye(g.x + Math.cos(a) * .25, g.y + Math.sin(a) * .25, .3, w.map(v => v * k * wt));
    g.bloom = Math.max(.2, g.bloom - dt * .4);
  }
}
function sinkList() {
  const out = [];
  for (const g of goals) if (!g.done) { const [u, v] = toUV(g.x, g.y); out.push(u, v, rUV(g.r), CFG.SINK); }
  for (const t of allFeatures()) if (t.type === 'drain' && t.on !== false) { const [u, v] = toUV(t.x, t.y); out.push(u, v, rUV(.42), CFG.DRAIN_EAT * (t.p ?? 1)); }
  return out.slice(0, 48);
}
function divList() {
  const out = [];
  const comp = []; divList.top = []; divList.comp = comp;
  const R = DRAIN_R(), local = (u, v, r2, w) => { out.push(u, v, r2, w); divList.top.push(u, v, r2, w); if (R && w < 0) { const R2 = rUV(R) ** 2; out.push(u, v, R2, -w * r2 / R2); comp.push(u, v, R2, -w * r2 / R2); } };   // the same water flows back in, spread over the reach, so the pull stays local
  for (const g of goals) if (g.pull && !g.done) { const [u, v] = toUV(g.x, g.y); local(u, v, rUV(g.r * .8) ** 2, -CFG.PULL * pullK() * g.pull); }
  for (const t of allFeatures()) if ((t.type === 'drain' || t.type === 'spring') && t.on !== false) {
    const [u, v] = toUV(t.x, t.y);
    local(u, v, rUV(CFG.DRAIN_R) ** 2, (t.type === 'drain' ? -1 : 1) * CFG.DRAIN_S * pullK() * (t.p ?? 1));
  }
  return out.slice(0, 48);
}

let mg = null;
function mgLevels() {   // halved grids down to a few cells, each with its error (two copies), right side and leftover
  if (mg && mg.w === vel.read.w && mg.h === vel.read.h) return mg;
  const w = vel.read.w, h = vel.read.h, [F, T] = PF, N = gl.NEAREST, lv = [{ w, h, r: fbo(w, h, F, T, N) }];
  for (let k = 1; ; k++) { const a = lv[k - 1], cw = Math.ceil(a.w / 2), ch = Math.ceil(a.h / 2); if (Math.min(cw, ch) < 4) break;
    lv.push({ w: cw, h: ch, e: dfbo(cw, ch, F, T, N), f: fbo(cw, ch, F, T, N), r: fbo(cw, ch, F, T, N) }); }
  return mg = { w, h, lv };
}
/* reach: how far a push or a drain is felt. Real water in a closed basin feels a drain everywhere at once, and a closed pocket will not take water in;
   here the water is a shallow layer that can rise and sink a little, so pressure fades over a few units (Marius, 3 Dec evening: the full reach felt like magnets) */
/* give: the water is a sheet that can rise and sink a little, as if it had depth. Pushed into a closed pocket it bulges there and springs back out;
   every drop and every bit of ink stays counted (Marius, 3 Dec evening: full stiffness felt like magnets, the old solver made ink up). The number is how far
   a push is felt at once, in world units: smaller is softer. 0 = stiff (the full multigrid as before) */
const GIVE = () => tune.give ?? 0;   // tested 3 Dec: it does not help pockets (whether ink slips through a narrow gap is chance), so off
const SHARP = () => tune.sharp ?? false;
/* two layers (test): a thin sheet of water in two layers. Pumps and swipes push the top; pressure only balances the two together, so water pushed
   into a pocket can sink under itself and flow back out below, carrying its ink, and comes up again where the top spreads. Drawn as one: you see all the ink */
const NLAY = () => { const v = tune.layers; if (D3()) return typeof v === 'number' && v > 1 ? v : 3; return v === true ? 2 : v === false ? 1 : typeof v === 'number' ? v : window.EDDY_LAYERS ? 2 : 1; };
const LAYERS = () => NLAY() > 1;
const INKFIX = () => !!tune.inkfix;   // classic passes: where the water is still squeezed or spread, the ink is made denser or thinner to match, so none appears or vanishes
function layN(n) {   // the extra layers below the second (three or more)
  const w = vel.read.w, h = vel.read.h, HF = gl.HALF_FLOAT;
  if (lay.N && lay.N.n === n && lay.N.w === w && lay.N.dw === dye.read.w && lay.N.d3 === D3()) return lay.N;
  if (lay.N) { const g = lay.N.all; for (const o of g) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !g.includes(o)); }
  const N = { n, w, dw: dye.read.w, V: [], D: [], F: [], P: [], DV: [], dk: fbo(w, h, PF[0], PF[1], gl.NEAREST), r2: fbo(w, h, PF[0], PF[1], gl.NEAREST), avg2: fbo(w, h, FMT.rg, HF, gl.LINEAR), view2: fbo(dye.read.w, dye.read.h, ...DYEF()) };
  for (let k = 2; k < n; k++) { N.V.push(dfbo(w, h, FMT.rg, HF, gl.LINEAR)); N.D.push(dfbo(dye.read.w, dye.read.h, ...DYEF())); }
  for (let k = 0; k < n - 1; k++) N.F.push(fbo(w, h, PF[0], PF[1], gl.NEAREST));
  if (D3()) for (let k = 0; k < n; k++) { N.DV.push(fbo(w, h, PF[0], PF[1], gl.NEAREST)); if (k) N.P.push(dfbo(w, h, PF[0], PF[1], gl.NEAREST)); }
  N.all = [N.dk, N.r2, N.avg2, N.view2, ...N.F, ...N.DV, ...N.P.flatMap(d => [d.read, d.write]), ...N.V.flatMap(d => [d.read, d.write]), ...N.D.flatMap(d => [d.read, d.write])];
  for (const t of N.all) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  N.d3 = D3(); return lay.N = N; }
function ensureLay() { if (lay && lay.v === vel && lay.d === dye) return lay;
  const HF = gl.HALF_FLOAT, old = lay;
  const keepV = old && old.vel.read.w === vel.read.w && old.vel.read.h === vel.read.h, keepD = old && old.dye.read.w === dye.read.w && old.dye.read.h === dye.read.h;
  lay = { v: vel, d: dye, vel: keepV ? old.vel : dfbo(vel.read.w, vel.read.h, FMT.rg, HF, gl.LINEAR), avg: keepV ? old.avg : fbo(vel.read.w, vel.read.h, FMT.rg, HF, gl.LINEAR), pB: keepV ? old.pB : dfbo(vel.read.w, vel.read.h, PF[0], PF[1], gl.NEAREST), pS: keepV ? old.pS : dfbo(vel.read.w, vel.read.h, PF[0], PF[1], gl.NEAREST), tot: keepV ? old.tot : fbo(vel.read.w, vel.read.h, FMT.rg, HF, gl.LINEAR),
    dye: keepD ? old.dye : dfbo(dye.read.w, dye.read.h, ...DYEF()), view: keepD ? old.view : fbo(dye.read.w, dye.read.h, ...DYEF()), ink: old ? old.ink : false };
  const fresh = [];
  if (!keepV) fresh.push(lay.vel.read, lay.vel.write, lay.pB.read, lay.pB.write, lay.pS.read, lay.pS.write);
  if (!keepD) fresh.push(lay.dye.read, lay.dye.write, lay.view);
  for (const t of fresh) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  if (old && !keepD) { P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, old.dye.read.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(lay.dye.read); }   // the ink below keeps its place when the picture changes size
  const gone = old ? [].concat(keepV ? [] : [old.vel.read, old.vel.write, old.avg, old.pB.read, old.pB.write, old.pS.read, old.pS.write, old.tot], keepD ? [] : [old.dye.read, old.dye.write, old.view]) : [];
  for (const o of gone) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } if (gone.length) allTargets = allTargets.filter(o => !gone.includes(o));
  return lay; }
function layMerge() {   // leaving the two-layer water: the ink below comes up, so none disappears
  if (!lay || !lay.ink) return; ensureLay(); mix2(dye.read, lay.dye.read, 1, 1, dye.write); dye.swap();
  if (lay.N) { for (const d of lay.N.D) { mix2(dye.read, d.read, 1, 1, dye.write); dye.swap(); } const g = lay.N.all; for (const o of g) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !g.includes(o)); lay.N = null; }
  for (const t of [lay.dye.read, lay.dye.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  lay.ink = false; }
const layOn = () => (LAYERS() && STAG() || DEEP()) && lay && (!LAYERS() || DEEP() || NLAY() < 3 && !D3() || lay.N && lay.N.n === NLAY()) && lay.v === vel && lay.d === dye;
const inkTex = () => layOn() ? (lay.viewT || lay.view) : dye.read;
const KEEP = () => tune.keep === true && !!KF;   // ink keeper on (default) where the phone can sum in full precision
const KF = supportRT(gl.RGBA32F, gl.RGBA, gl.FLOAT) ? [[gl.RGBA32F, gl.RGBA], gl.FLOAT] : null;
let kb = null;
function keepBufs() {   // the halving chain for the ink sums, sized to the ink picture
  const w = dye.read.w, h = dye.read.h;
  if (kb && kb.w === w && kb.h === h) return kb;
  if (kb) { for (const o of kb.all) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !kb.all.includes(o)); }
  const ch = []; let a = w, b = h; while (a > 1 || b > 1) { a = Math.ceil(a / 4); b = Math.ceil(b / 4); ch.push(fbo(a, b, KF[0], KF[1], gl.NEAREST)); }
  const one = () => fbo(1, 1, KF[0], KF[1], gl.NEAREST);
  kb = { w, h, ch, A: one(), B: one(), C: one(), D: one(), E: one(), t: one(), s1: one(), s2: one() }; kb.all = [...ch, kb.A, kb.B, kb.C, kb.D, kb.E, kb.t, kb.s1, kb.s2]; return kb; }
inkTest.keepCh = () => { if (!kb) return 'none'; const r = []; for (const t of kb.ch) { const f = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); let m = 0; for (let i = 0; i < f.length; i += 4) m += f[i]; r.push(t.w + 'x' + t.h + ':' + m.toFixed(3) + ' e' + gl.getError()); } return r.join(' ') + ' KF' + JSON.stringify(KF); };
inkTest.keepDbg = () => { if (!kb) return 'none'; const f = new Float32Array(4), g = []; for (const t of [kb.D, kb.E, kb.A, kb.B, kb.C]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, f); g.push([...f].slice(0, 3).map(v => v.toFixed(5)).join(',')); } return g.join(' | '); };
function inkSum(list, out) {   // all the ink in these layers, per colour, into one pixel
  const K = keepBufs(); let acc = null;
  for (const d of list) {
    let t = d.read; for (let i = 0; i < K.ch.length; i++) { const o = i === K.ch.length - 1 ? (acc ? K.t : (list.length === 1 ? out : K.s1)) : K.ch[i]; P.rsum.bind(); gl.uniform1i(P.rsum.u.uT, t.attach(0)); blit(o); t = o; }
    if (!acc) acc = list.length === 1 ? out : K.s1; else { const o = d === list[list.length - 1] ? out : acc === K.s1 ? K.s2 : K.s1; mix2(acc, K.t, 1, 1, o); acc = o; }
  } }
function mix2(a, b, ka, kb, out) { const Q = P.mix2; Q.bind(); gl.uniform1i(Q.u.uA, a.attach(0)); gl.uniform1i(Q.u.uB, b.attach(1)); gl.uniform1f(Q.u.ka, ka); gl.uniform1f(Q.u.kb, kb); blit(out); }
const CLASSIC = () => SOLVER() === 'jacobi' || SOLVER() === 'push';   // the original water (with copied or pushed ink): drains, portals and swipes exactly as before the new solvers
const DRAIN_R = () => CLASSIC() ? 0 : tune.drainR ?? 4;   /* 3D-like drains: a drain (and a ring's pull) takes its water from within this many units, as if from below, instead of from the whole basin */
const levelOn = () => solverMG() && GIVE() > 0;
let k2Ov = null; const reachK2 = () => { if (k2Ov !== null) return k2Ov; if (!levelOn()) return 0; const cpu = vel.read.w / DW; return 1 / (GIVE() * cpu) ** 2; };
function mgSmooth(k, n) {
  const l = mg.lv[k], P0 = P.mgSmooth, t = k ? l.e : press; P0.bind();
  gl.uniform2f(P0.u.texelSize, 1 / l.w, 1 / l.h); gl.uniform1i(P0.u.uMask, bindMask(2)); setDyn(P0);
  gl.uniform1i(P0.u.uF, (k ? l.f : div).attach(1)); gl.uniform1f(P0.u.s2, 4 ** k); gl.uniform1f(P0.u.fK, k ? 1 : -1); gl.uniform1f(P0.u.om, .8); gl.uniform1f(P0.u.k2, reachK2());
  for (let i = 0; i < n; i++) { gl.uniform1i(P0.u.uP, t.read.attach(0)); blit(t.write); t.swap(); }
}
function mgCycle(k) {
  const l = mg.lv[k], last = k === Math.min(mg.lv.length, mg.nLv || 99) - 1;
  if (k) { gl.bindFramebuffer(gl.FRAMEBUFFER, l.e.read.fbo); gl.viewport(0, 0, l.w, l.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  if (last) { mgSmooth(k, mg.cIt || 24); return; }
  if (inkTest.noCoarse && k === 0) { mgSmooth(0, 4); return; }   // test: what a chip that reads zeros from the coarse grids got
  mgSmooth(k, 2);
  const R = P.mgResid, t = k ? l.e : press, nx = mg.lv[k + 1]; R.bind();
  gl.uniform2f(R.u.texelSize, 1 / l.w, 1 / l.h); gl.uniform1i(R.u.uMask, bindMask(2)); setDyn(R);
  gl.uniform1i(R.u.uP, t.read.attach(0)); gl.uniform1i(R.u.uF, (k ? l.f : div).attach(1)); gl.uniform1f(R.u.s2, 4 ** k); gl.uniform1f(R.u.fK, k ? 1 : -1); gl.uniform1f(R.u.k2, reachK2()); blit(l.r);
  P.mgRestrict.bind(); gl.uniform1i(P.mgRestrict.u.uR, l.r.attach(0)); blit(nx.f);   // the coarser grid's right side: the leftover, averaged over 2x2 cells
  mgCycle(k + 1);
  const G = P.mgProlong; G.bind(); gl.uniform1i(G.u.uP, t.read.attach(0)); gl.uniform1i(G.u.uE, nx.e.read.attach(1)); blit(t.write); t.swap();
  mgSmooth(k, 2);
}
const SOLVER = () => tune.solver ?? 'push';   // the original solver is the default again (Marius, 4 Dec): the others changed how the water feels   // staggered + multigrid, with give (below); classic passes stay in Tuning
const solverMG = () => SOLVER() !== 'jacobi' && SOLVER() !== 'push' && SOLVER() !== 'stagj' && SOLVER() !== 'deep';   // ('3d' counts: it balances each layer fully)
const solverName = v => ({ jacobi: 'classic (original)', push: 'classic, ink pushed', stag: 'staggered + multigrid', '3d': '3D water', deep: 'deep water' })[v] || (v ? v : 'classic, ink pushed · default');
const DEEP = () => SOLVER() === 'deep';
const D3 = () => SOLVER() === '3d';   /* real 3D water: a few layers stacked, each with its own pressure, joined to the ones above and below like neighbouring cells are joined sideways. Pumps, swipes, drains and rings act on the top layer; the push or pull spreads sideways and down */
const DEPTH = () => tune.depth ?? 1.5;
const RESURF = () => tune.resurf ?? 0;   // deep water: how fast ink that sank comes back up to the top (per second); instant by default, so the deep only buffers water and the ink always rides the top   // how deep the water is, in board units
const DEEP_DRAIN = () => tune.deepDrain ?? true;   /* deep water: the top answers a push locally, like the classic solver (water can be squeezed); what is squeezed sinks into a deep layer below and comes back up where the top spreads, with its ink, so no ink is made or lost */
const STAG = () => SOLVER() === 'stag' || SOLVER() === 'stagj' || SOLVER() === 'deep' || SOLVER() === '3d';   /* stagj: staggered with the classic few passes: a push travels a limited way per step and water can be squeezed a little, like before; the ink is corrected for the squeeze so none is made or lost */
const pullK = () => solverMG() || DEEP() && DEEP_DRAIN() ? (tune.pullK ?? .4) : 1;   // the new solvers carry a drain's pull across the whole board, so the same setting pulls much harder; .3 matches the classic feel (Marius, 3 Dec: 30% felt right, 25% too weak)
function setStag(pr, on = STAG()) { if (pr.u.stag) gl.uniform1f(pr.u.stag, on ? 1 : 0); if (pr.u.vTex) gl.uniform2f(pr.u.vTex, vel.read.tx, vel.read.ty); }
function step(dt) {
  gl.disable(gl.BLEND);
  updateDyn();
  const sr = vel;
  P.curl.bind();
  gl.uniform2f(P.curl.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.curl.u.uVelocity, vel.read.attach(0)); setStag(P.curl);
  blit(curlT);

  P.vorticity.bind();
  gl.uniform2f(P.vorticity.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.vorticity.u.uVelocity, vel.read.attach(0));
  gl.uniform1i(P.vorticity.u.uCurl, curlT.attach(1));
  gl.uniform1f(P.vorticity.u.curl, tune.curl ?? CFG.CURL); gl.uniform1f(P.vorticity.u.cs, tune.vcs ? 1 : 0);
  gl.uniform1f(P.vorticity.u.dt, dt); setStag(P.vorticity);
  blit(vel.write); vel.swap();

  if (fxVelOn) {   // thick water and density
    P.fxVel.bind(); setDyn(P.fxVel); setFx(P.fxVel, dt); setStag(P.fxVel);
    gl.uniform1i(P.fxVel.u.uVelocity, vel.read.attach(0));
    gl.uniform1i(P.fxVel.u.uDye, inkTex().attach(1));   // all the ink in the sheet weighs, the deep part too
    const d = L.dens || [0, 0, 0]; gl.uniform3f(P.fxVel.u.dens, d[0], d[1], d[2]); gl.uniform1f(P.fxVel.u.grav, CFG.GRAV);
    blit(vel.write); vel.swap();
  }

  if (tune.wind) {   // wind (developer test)
    const W = vel.read.w, H = vel.read.h, S = Math.min(W, H), c = tune.wchg ?? .15, tr = tune.wtrav ?? 0;
    const off = T => { const a = .05 * T; return [Math.cos(a) * tr * T, Math.sin(a) * tr * T]; };   // the gusts' pattern drifts along, turning slowly
    const o0 = off(windT), t0 = windT * c; windT += dt; const o1 = off(windT), t1 = windT * c;
    P.wind.bind(); gl.uniform1i(P.wind.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.wind.u.uMask, bindMask(1));
    gl.uniform2f(P.wind.u.cells, W, H); gl.uniform1f(P.wind.u.F, (tune.wsize ?? WIND_SIZE) * S); gl.uniform1f(P.wind.u.amt, tune.wind * .01 * S);
    gl.uniform1f(P.wind.u.rate, 1 - 1 / (1 + (tune.vdiss ?? CFG.VEL_DISS) * dt)); gl.uniform1i(P.wind.u.oct, tune.woct ?? 2);
    gl.uniform1f(P.wind.u.t0, t0); gl.uniform1f(P.wind.u.t1, t1); gl.uniform2f(P.wind.u.o0, o0[0], o0[1]); gl.uniform2f(P.wind.u.o1, o1[0], o1[1]);
    blit(vel.write); vel.swap();
  }
  let velAdv = null; const keepNow = KEEP(); const DP = DEEP(), Z3 = D3(), L2 = LAYERS() && STAG() && !DP && !Z3; if (L2 || DP || Z3) { ensureLay(); lay.ink = true; } else layMerge();
  const NL = L2 || Z3 ? NLAY() : 1, LN = NL > 2 || Z3 ? layN(NL) : null; if (L2 && !LN && lay.N) layMerge();
  const Vs = L2 || Z3 ? [vel, lay.vel].concat(LN ? LN.V : []) : [vel], Ds = L2 || Z3 ? [dye, lay.dye].concat(LN ? LN.D : []) : [dye];
  let avgT = null;
  if (Z3) { const c = Math.min(.5, 2 * dt); for (let k = 0; k < NL - 1; k++) { const a = Vs[k], b = Vs[k + 1]; mix2(a.read, b.read, 1 - c, c, a.write); mix2(a.read, b.read, c, 1 - c, b.write); a.swap(); b.swap(); } }   // neighbouring layers rub on each other a little
  if (L2) {   // neighbouring layers rub on each other a little, then the pressure balances their average
    const c = Math.min(.5, 2 * dt);
    for (let k = 0; k < NL - 1; k++) { const a = Vs[k], b = Vs[k + 1]; mix2(a.read, b.read, 1 - c, c, a.write); mix2(a.read, b.read, c, 1 - c, b.write); a.swap(); b.swap(); }
    mix2(Vs[0].read, Vs[1].read, 1 / NL, 1 / NL, avgT = lay.avg);
    for (let k = 2; k < NL; k++) { const o = avgT === lay.avg ? LN.avg2 : lay.avg; mix2(avgT, Vs[k].read, 1, 1 / NL, o); avgT = o; }
  }
  const dl0 = divList(), dl = L2 ? dl0.map((v, i) => i % 4 === 3 ? v / NL : v) : dl0;   // layers: each carries its share of what a drain or spring moves
  P.divergence.bind();
  gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.divergence.u.uVelocity, (L2 ? avgT : vel.read).attach(0));
  gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
  gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence);
  const dlT = Z3 ? divList.top : DP && DEEP_DRAIN() ? [] : dl;   // deep water: drains and ring pulls are balanced separately below, over their whole reach
  gl.uniform1i(P.divergence.u.nD, dlT.length / 4);
  if (dlT.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dlT));
  const lev = levelOn(); gl.uniform1f(P.divergence.u.levOn, lev ? 1 / dt : 0); if (lev) gl.uniform1i(P.divergence.u.uH, hT.read.attach(2));
  blit(div);
  perfMark('s0');

  if (Z3) {   /* 3D: each layer's pressure is balanced against its own spreading and the pressures above and below (they pass water up and down); a few rounds top to bottom */
    const cpu = vel.read.w / DW, dz = Math.max(1, DEPTH() * cpu / NL), iz = 1 / (dz * dz), Ps = [press].concat(LN.P), dv0 = div;
    gl.bindFramebuffer(gl.FRAMEBUFFER, LN.DV[0].fbo); P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, div.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(LN.DV[0]);
    for (let k = 1; k < NL; k++) {
      const lst = k === NL - 1 ? divList.comp : [];   // what the drains take at the top wells up at the bottom, nearby
      P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, Vs[k].read.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
      gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, lst.length / 4); if (lst.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(lst)); blit(LN.DV[k]);
    }
    for (const pk of Ps) { P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, pk.read.attach(0)); gl.uniform1f(P.clear.u.value, .9); blit(pk.write); pk.swap(); }
    mgLevels();
    for (let sw = 0; sw < (inkTest.sw3 || 2); sw++) for (let k = 0; k < NL; k++) {
      let r = LN.DV[k];
      if (k > 0) { mix2(r, Ps[k - 1].read, 1, -iz, LN.dk); r = LN.dk; }
      if (k < NL - 1) { const o = r === LN.dk ? LN.r2 : LN.dk; mix2(r, Ps[k + 1].read, 1, -iz, o); r = o; }
      const p0 = press; press = Ps[k]; div = r; k2Ov = ((k > 0) + (k < NL - 1)) * iz; mgCycle(0); press = p0; div = dv0; k2Ov = null;
    }
    P.gradient.bind(); gl.uniform2f(P.gradient.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.gradient.u.uMask, bindMask(2)); setDyn(P.gradient); gl.uniform1f(P.gradient.u.gK, .5); setStag(P.gradient);
    for (let k = 0; k < NL; k++) { gl.uniform1i(P.gradient.u.uPressure, Ps[k].read.attach(0)); gl.uniform1i(P.gradient.u.uVelocity, Vs[k].read.attach(1)); blit(Vs[k].write); Vs[k].swap(); }
    for (let j = 0; j < NL - 1; j++) mix2(Ps[j].read, Ps[j + 1].read, iz, -iz, LN.F[j]);   // water crossing each boundary between layers (positive downwards), as a share of a layer per second
  } else {
  P.clear.bind();
  gl.uniform1i(P.clear.u.uTexture, press.read.attach(0));
  gl.uniform1f(P.clear.u.value, .8);
  blit(press.write); press.swap();

  if (solverMG()) { mgLevels(); for (let c = inkTest.cyc || (tune.solver === 'mg2' ? 2 : 1); c > 0; c--) mgCycle(0); }
  else {
  P.pressure.bind();
  gl.uniform2f(P.pressure.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.pressure.u.uDivergence, div.attach(0));
  gl.uniform1i(P.pressure.u.uMask, bindMask(2)); setDyn(P.pressure);
  for (let i = 0; i < CFG.PRESSURE_IT; i++) {
    gl.uniform1i(P.pressure.u.uPressure, press.read.attach(1));
    blit(press.write); press.swap();
  }
  }

  P.gradient.bind();
  gl.uniform2f(P.gradient.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.gradient.u.uPressure, press.read.attach(0));
  gl.uniform1i(P.gradient.u.uVelocity, vel.read.attach(1));
  gl.uniform1i(P.gradient.u.uMask, bindMask(2)); setDyn(P.gradient);
  gl.uniform1f(P.gradient.u.gK, inkTest.gK ?? (solverMG() ? .5 : 1)); setStag(P.gradient);   /* .5 matches the divergence's own half-step slope; the classic solver's 1 only worked because its few passes never finish the job */
  blit(vel.write); vel.swap();
  }
  if (L2) {   // the same pressure acts on every layer; then how much the top spreads or piles up (div is free again)
    for (let k = 1; k < NL; k++) { gl.uniform1i(P.gradient.u.uVelocity, Vs[k].read.attach(1)); blit(Vs[k].write); Vs[k].swap(); }
    if (LN) {   // three or more: how much water crosses each boundary between layers (F, positive downwards), from each layer's own spreading
      for (let k = 0; k < NL - 1; k++) {
        P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, Vs[k].read.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
        gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl)); blit(LN.dk);
        if (k === 0) mix2(LN.dk, LN.dk, -1, 0, LN.F[0]); else mix2(LN.F[k - 1], LN.dk, 1, -1, LN.F[k]);
      }
      P.gradient.bind();
    }
    P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
    gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl)); blit(div);
  }
  if (DP && DEEP_DRAIN() && dl.length) {   /* deep water: a drain or a ring's pull draws on all the water around it at once (out to its reach, where the same water wells up from below), like before; only pushes stay local */
    for (const t of [lay.avg]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, lay.avg.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence); if (P.divergence.u.nDyn !== undefined) gl.uniform1i(P.divergence.u.nDyn, 0);
    gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, dl.length / 4); gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl)); blit(div);
    const p0 = press; press = lay.pS; mgLevels(); mgCycle(0); press = p0;
    P.gradient.bind(); gl.uniform2f(P.gradient.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.gradient.u.uPressure, lay.pS.read.attach(0)); gl.uniform1i(P.gradient.u.uVelocity, vel.read.attach(1));
    gl.uniform1i(P.gradient.u.uMask, bindMask(2)); setDyn(P.gradient); gl.uniform1f(P.gradient.u.gK, .5); setStag(P.gradient); blit(lay.tot); velAdv = lay.tot;   /* the drains' flow is never stored in the water itself (it would pile up or fade): it is made fresh each step and only carries the ink and the water along */
  }
  if (DP) {   // deep water: what the top still squeezes or spreads (div), and the deep flow that carries it back (its divergence is exactly the opposite)
    P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, (velAdv || vel.read).attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
    gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl)); blit(div);
    const p0 = press; press = lay.pB; mgLevels(); for (let c = inkTest.dcyc || 1; c > 0; c--) mgCycle(0); press = p0;
    for (const t of [lay.vel.read]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
    P.gradient.bind(); gl.uniform2f(P.gradient.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.gradient.u.uPressure, lay.pB.read.attach(0)); gl.uniform1i(P.gradient.u.uVelocity, lay.vel.read.attach(1));
    gl.uniform1i(P.gradient.u.uMask, bindMask(2)); setDyn(P.gradient); if (P.gradient.u.nDyn !== undefined) gl.uniform1i(P.gradient.u.nDyn, 0); gl.uniform1f(P.gradient.u.gK, .5); setStag(P.gradient); blit(lay.vel.write); lay.vel.swap();   // the deep water does not feel moving shapes: they only stir the top
    if (inkTest.deepChk) { inkTest.deepChk = false; P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, lay.vel.read.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence); gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, 0); blit(lay.avg);
      const rd = t => { const f = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); return f; }, A = rd(div), B = rd(lay.avg); let se = 0, sb = 0, sm = 0, sp = 0; for (let i = 0; i < A.length; i += 4) { se += Math.abs(A[i]); sb += Math.abs(A[i] + B[i]); sm += A[i]; sp += B[i]; } inkTest.deepOut = [se, sb, sm, sp].map(v => v.toFixed(2)).join(' '); }
  }
  if (lev) {   // the new level, and how fast it changed (into div, free again) for the ink
    const kk = reachK2() * dt; P.level.bind(); gl.uniform1i(P.level.u.uP, press.read.attach(0)); gl.uniform1i(P.level.u.uH, hT.read.attach(1)); gl.uniform1f(P.level.u.kk, kk); gl.uniform1f(P.level.u.invDt, 1 / dt);
    gl.uniform1f(P.level.u.mode, 1); blit(div); gl.uniform1f(P.level.u.mode, 0); blit(hT.write); hT.swap();
  }
  const comp = lev || (!solverMG() && !DP && !L2 && (INKFIX() && SOLVER() === 'jacobi' || STAG() && !!inkTest.comp));   // test only: it blows up where the few passes leave a steady squeeze (water pushed against a wall), so it stays off
  if (comp && !lev) {   // what the few passes left over: how much the water is still squeezed or spread, measured on the finished water (the div texture is free again)
    P.divergence.bind(); gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.divergence.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.divergence.u.uMask, bindMask(1)); setDyn(P.divergence);
    gl.uniform1f(P.divergence.u.aspectRatio, aspect); setStag(P.divergence); gl.uniform1f(P.divergence.u.levOn, 0); gl.uniform1i(P.divergence.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl)); blit(div);
  }
  perfMark('s1');
  if (inkTest.cap) { inkTest.capOut = inkTest.velStats(); inkTest.cap = false; }

  P.advect.bind(); setDyn(P.advect); setStag(P.advect); gl.uniform1f(P.advect.u.ord, inkTest.ord ?? (STAG() ? 2 : 1)); gl.uniform1f(P.advect.u.dfi, inkTest.dfi ?? 2);
  gl.uniform2f(P.advect.u.simTexel, sr.tx, sr.ty); gl.uniform1i(P.advect.u.uMask, bindMask(1)); gl.uniform1f(P.advect.u.dt, dt); gl.uniform1f(P.advect.u.aspectRatio, aspect);
  const advIdle = () => { for (const k of ['uOther', 'uDivL', 'uB', 'uFb', 'uDivR']) if (P.advect.u[k] !== undefined) gl.uniform1i(P.advect.u[k], 0); };   /* inputs this pass does not use look at unit 0 (the speeds being read), never at a leftover unit that may hold the very picture being written: some phones then refuse the whole pass and the ink stops */
  const advVel = () => {
  P.advect.bind(); advIdle(); setDyn(P.advect); setStag(P.advect); gl.uniform1f(P.advect.u.ord, inkTest.ord ?? (STAG() ? 2 : 1));   // the water carries itself, then the ink
  gl.uniform2f(P.advect.u.texelSize, sr.tx, sr.ty);
  gl.uniform2f(P.advect.u.simTexel, sr.tx, sr.ty);
  const sh = SHARP(); gl.uniform1i(P.advect.u.uVelocity, (sh ? vel.read : velAdv || vel.read).attach(0));
  gl.uniform1i(P.advect.u.uSource, vel.read.attach(sh || !velAdv ? 0 : 3));
  gl.uniform1i(P.advect.u.uMask, bindMask(1));
  gl.uniform1f(P.advect.u.dt, dt);
  gl.uniform1f(P.advect.u.dissipation, tune.vdiss ?? CFG.VEL_DISS);
  gl.uniform1f(P.advect.u.aspectRatio, aspect);
  gl.uniform1i(P.advect.u.nSinks, 0); gl.uniform1i(P.advect.u.nDil, 0); gl.uniform1f(P.advect.u.selfV, 1); gl.uniform1f(P.advect.u.compOn, 0); gl.uniform1f(P.advect.u.exOn, 0);
  if (SHARP()) {   // forward into A, back from A into B (same water, reversed time), then the corrected mix
    const w = vel.read.w, h = vel.read.h; if (!velTmp || velTmp.w !== w || velTmp.h !== h) velTmp = { w, h, a: fbo(w, h, FMT.rg, gl.HALF_FLOAT, gl.LINEAR), b: fbo(w, h, FMT.rg, gl.HALF_FLOAT, gl.LINEAR) };
    gl.uniform1f(P.advect.u.ord, 2); blit(velTmp.a);
    gl.uniform1i(P.advect.u.uSource, velTmp.a.attach(2)); gl.uniform1f(P.advect.u.dt, -dt); gl.uniform1f(P.advect.u.dissipation, 0); blit(velTmp.b);
    const Q = P.macc; Q.bind(); setStag(Q); gl.uniform2f(Q.u.texelSize, sr.tx, sr.ty); gl.uniform2f(Q.u.simTexel, sr.tx, sr.ty); gl.uniform1f(Q.u.dt, dt);
    gl.uniform1i(Q.u.uVelocity, vel.read.attach(0)); gl.uniform1i(Q.u.uF, velTmp.a.attach(1)); gl.uniform1i(Q.u.uB, velTmp.b.attach(2)); gl.uniform1i(Q.u.uMask, bindMask(3));
    blit(vel.write); vel.swap(); P.advect.bind();
  } else { blit(vel.write); vel.swap(); }

  };
  const advDye = (ex = 0, other = null, nx = null) => {
  advIdle();
  const sl = nx && nx.noSink || keepNow ? [] : sinkList();
  gl.uniform1f(P.advect.u.exOn, nx ? 2 : ex ? 1 : 0);
  if (nx) { const z = nx.A || nx.B, zf = nx.Fa || nx.Fb; gl.uniform1f(P.advect.u.hasA, nx.A ? 1 : 0); gl.uniform1f(P.advect.u.hasB, nx.B ? 1 : 0); gl.uniform1i(P.advect.u.uOther, (nx.A || z).attach(4)); gl.uniform1i(P.advect.u.uDivL, (nx.Fa || zf).attach(5)); gl.uniform1i(P.advect.u.uB, (nx.B || z).attach(6)); gl.uniform1i(P.advect.u.uFb, (nx.Fb || zf).attach(7)); }
  if (ex) { gl.uniform1f(P.advect.u.exSign, ex); gl.uniform1i(P.advect.u.uOther, other.attach(4)); gl.uniform1i(P.advect.u.uDivL, div.attach(5)); }
  gl.uniform2f(P.advect.u.texelSize, dye.tx, dye.ty);
  gl.uniform1i(P.advect.u.uVelocity, (vel === lay?.vel ? vel.read : velAdv || vel.read).attach(0));
  gl.uniform1i(P.advect.u.uSource, dye.read.attach(2)); gl.uniform1f(P.advect.u.compOn, comp ? 1 : 0); if (comp) gl.uniform1i(P.advect.u.uDivR, div.attach(3));
  gl.uniform1f(P.advect.u.dissipation, fadeOv ?? tune.fade ?? (CTRL_LAB ? fadeDef() : L.diss ?? CFG.DYE_DISS));
  gl.uniform1i(P.advect.u.nSinks, sl.length / 4);
  if (sl.length) gl.uniform4fv(P.advect.u.sinks, new Float32Array(sl));
  const wl = [], dq = nx && nx.dl ? nx.dl : dl; for (let i = 0; i < dq.length; i += 4) if (dq[i + 3] > 0) wl.push(dq[i], dq[i + 1], dq[i + 2], dq[i + 3]);
  gl.uniform1i(P.advect.u.nDil, wl.length / 4); if (wl.length) gl.uniform4fv(P.advect.u.dil, new Float32Array(wl)); gl.uniform1f(P.advect.u.selfV, 0); gl.uniform1f(P.advect.u.keepWall, inkTest.keepWall ? 1 : 0); gl.uniform1f(P.advect.u.dith, inkTest.dith ?? (window.EDDY_DYE32 || !STAG() ? 2 : HALF_ROUND)); gl.uniform1f(P.advect.u.seed, (stepCount * .6180339) % 1 * 50.);
  blit(dye.write); dye.swap();
  };
  const pushDye = () => {   // classic, ink pushed: scatter every pixel's ink forward, then drains, rings and fading
    const t = dye.write, rnd = blendRounding(), mN = MAC_N();
    if (mN) {   // the ink's balanced edge flow from this step's water
      const m = ensureMac();
      P.macF.bind(); gl.uniform2f(P.macF.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macF.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.macF.u.uMask, bindMask(1)); setDyn(P.macF); blit(m.F.write); m.F.swap();
      P.macDiv.bind(); gl.uniform2f(P.macDiv.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macDiv.u.uF, m.F.read.attach(0)); gl.uniform1i(P.macDiv.u.uMask, bindMask(1)); setDyn(P.macDiv); gl.uniform1f(P.macDiv.u.aspectRatio, aspect);
      gl.uniform1i(P.macDiv.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.macDiv.u.dsrc, new Float32Array(dl)); blit(m.D);
      for (const d of [m.P.read, m.P.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }   // fresh each step: only close-range squeeze is balanced, wide flows stay as the water has them
      P.pressure.bind(); gl.uniform1i(P.pressure.u.uDivergence, m.D.attach(0)); gl.uniform2f(P.pressure.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.pressure.u.uMask, bindMask(1)); setDyn(P.pressure);
      for (let i = 0; i < mN; i++) { gl.uniform1i(P.pressure.u.uPressure, m.P.read.attach(2)); blit(m.P.write); m.P.swap(); }
      P.macCorr.bind(); gl.uniform2f(P.macCorr.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macCorr.u.uF, m.F.read.attach(0)); gl.uniform1i(P.macCorr.u.uP, m.P.read.attach(1)); gl.uniform1i(P.macCorr.u.uMask, bindMask(2)); setDyn(P.macCorr); blit(m.F.write); m.F.swap();
    }
    const dbg = inkTest.on && inkTest.dbgPush ? [inkTest.region(-9, 99, -9, 99, dye.read)] : null;
    pushP.bind(); gl.uniform1i(pushP.u.uSrc, dye.read.attach(0)); gl.uniform1i(pushP.u.uVel, vel.read.attach(1)); gl.uniform1i(pushP.u.uMask, bindMask(2));
    gl.uniform2f(pushP.u.simTexel, sr.tx, sr.ty); gl.uniform1f(pushP.u.vSm, inkTest.vSm ?? tune.vsm ?? 0); gl.uniform1f(pushP.u.mac, mN ? 1 : 0); gl.uniform1i(pushP.u.uFace, mN ? macT.F.read.attach(3) : 0); gl.uniform1f(pushP.u.jit, inkTest.jit ?? tune.jit ?? 0); gl.uniform1f(pushP.u.seed, (stepCount * .618) % 1 * 100); gl.uniform1f(pushP.u.dith, window.EDDY_DYE32 || inkTest.noPd ? 0 : 1 + rnd); gl.uniform1f(pushP.u.dt, dt); gl.uniform2i(pushP.u.uN, t.w, t.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(emptyVao); gl.drawArrays(gl.POINTS, 0, t.w * t.h); gl.bindVertexArray(quadVao); gl.disable(gl.BLEND); dye.swap();
    if (dbg) dbg.push(inkTest.region(-9, 99, -9, 99, dye.read));
    const sl = keepNow ? [] : sinkList(); P.kscale.bind(); gl.uniform1i(P.kscale.u.uT, dye.read.attach(0)); gl.uniform1f(P.kscale.u.kOn, 0); gl.uniform1i(P.kscale.u.uA, 0); gl.uniform1i(P.kscale.u.uB, 0); gl.uniform1i(P.kscale.u.nDrn, dl.length / 4); if (dl.length) gl.uniform4fv(P.kscale.u.drn, new Float32Array(dl)); gl.uniform1f(P.kscale.u.diss, fadeOv ?? tune.fade ?? (CTRL_LAB ? fadeDef() : L.diss ?? CFG.DYE_DISS));
    gl.uniform1f(P.kscale.u.aspectRatio, aspect); gl.uniform1f(P.kscale.u.dt, dt); gl.uniform1f(P.kscale.u.dith, 2); gl.uniform1i(P.kscale.u.nSinks, sl.length / 4); if (sl.length) gl.uniform4fv(P.kscale.u.sinks, new Float32Array(sl)); blit(dye.write); dye.swap();
    if (dbg) { dbg.push(inkTest.region(-9, 99, -9, 99, dye.read)); inkTest.dbgOut = dbg.map(v => v.toFixed(3)).join(' > '); }
  };
  const inkL = DP ? [dye, lay.dye] : Z3 || L2 ? Ds.slice() : [dye];
  if (keepNow) inkSum(inkL, keepBufs().A);   // all the ink before the water moves it
  if (DP) {   // top ink (taking from the deep where the top spreads), then deep ink (from the old top), then the top water; the deep flow is made fresh each step
    const V = vel, D = dye; advDye(1, lay.dye.read); const oldTop = dye.write;
    if (inkTest.noBot) { for (const t of [lay.vel.read]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } P.advect.bind(); }
    vel = lay.vel; dye = lay.dye; advDye(-1, oldTop); vel = V; dye = D;
    const rs = RESURF(); if (rs > 0) { const a = rs >= 1e9 ? 1 : 1 - Math.exp(-rs * dt); mix2(dye.read, lay.dye.read, 1, a, dye.write); dye.swap(); mix2(lay.dye.read, lay.dye.read, 1 - a, 0, lay.dye.write); lay.dye.swap(); }   // the ink that sank comes back up where it is
    advVel();
  } else if (Z3) {   // 3D: each layer's ink, top down; only the top meets drains and rings, clean water wells up at the bottom near drains
    const V = vel, D = dye;
    for (let k = 0; k < NL; k++) { vel = Vs[k]; dye = Ds[k]; advDye(0, null, { A: k > 0 ? Ds[k - 1].write : null, Fa: k > 0 ? LN.F[k - 1] : null, B: k < NL - 1 ? Ds[k + 1].read : null, Fb: k < NL - 1 ? LN.F[k] : null, noSink: k > 0, dl: k === 0 ? divList.top : k === NL - 1 ? divList.comp : [] }); }
    vel = V; dye = D; const vd = CFG.VEL_DISS;
    for (let k = 0; k < NL; k++) { vel = Vs[k]; if (k === NL - 1) CFG.VEL_DISS = vd + .6; advVel(); CFG.VEL_DISS = vd; } vel = V;
  } else if (LN) {   // each layer's ink, top down: water crossing in from above or below brings that layer's ink (the one above has already moved: its old ink is in write)
    const V = vel, D = dye;
    for (let k = 0; k < NL; k++) { vel = Vs[k]; dye = Ds[k]; advDye(0, null, { A: k > 0 ? Ds[k - 1].write : null, Fa: k > 0 ? LN.F[k - 1] : null, B: k < NL - 1 ? Ds[k + 1].read : null, Fb: k < NL - 1 ? LN.F[k] : null }); }
    vel = V; dye = D; const vd = CFG.VEL_DISS;
    for (let k = 0; k < NL; k++) { vel = Vs[k]; if (k === NL - 1) CFG.VEL_DISS = vd + .6; advVel(); CFG.VEL_DISS = vd; } vel = V;   // the bottom also drags on the floor
  } else if (L2) {   // top ink (taking from the bottom where the top spreads), then bottom ink (from the old top), then both waters
    const V = vel, D = dye; advDye(1, lay.dye.read); const oldTop = dye.write;
    vel = lay.vel; dye = lay.dye; advDye(-1, oldTop); vel = V; dye = D;
    advVel(); vel = lay.vel; const vd = CFG.VEL_DISS; CFG.VEL_DISS = vd + .6; advVel(); CFG.VEL_DISS = vd; vel = V;   // the bottom also drags on the floor
  } else if (STAG() || inkTest.dyeFirst) { advDye(); advVel(); } else if (PUSH()) { advVel(); pushDye(); } else { advVel(); advDye(); }   /* staggered: the ink rides the freshly balanced water, before the water moves itself on */
  const tm = tune.tmix ?? mixDef(); for (let r = 0; r < tm; r++) { P.tmix.bind(); gl.uniform1i(P.tmix.u.uT, dye.read.attach(0)); gl.uniform1i(P.tmix.u.uCurl, curlT.attach(1)); gl.uniform1i(P.tmix.u.uMask, bindMask(2));   // strength = rounds per step
    gl.uniform2f(P.tmix.u.texel, dye.tx, dye.ty); gl.uniform1f(P.tmix.u.R, Math.max(1, Math.round(dye.read.w / vel.read.w))); gl.uniform1f(P.tmix.u.K, .3 * dt); blit(dye.write); dye.swap(); }
  const inkSpread = inkSpreadN(); if (inkSpread > 0) { P.spread.bind(); gl.uniform1i(P.spread.u.uTexture, dye.read.attach(0)); gl.uniform2f(P.spread.u.texel, dye.tx, dye.ty); gl.uniform1f(P.spread.u.k, .2); gl.uniform1f(P.spread.u.r, inkSpread); blit(dye.write); dye.swap(); }
  if (keepNow) {   // ...and after: moving water keeps every colour's total; then drains and rings eat (only the top in 3D water)
    const K = keepBufs(), cur = DP ? [dye, lay.dye] : Z3 || L2 ? [dye, lay.dye].concat(LN ? LN.D : []) : [dye]; inkSum(cur, K.B); const sl = sinkList();
    cur.forEach((d, k) => { const s2 = Z3 && k > 0 ? [] : sl; P.kscale.bind(); gl.uniform1i(P.kscale.u.uT, d.read.attach(0)); gl.uniform1i(P.kscale.u.uA, K.A.attach(1)); gl.uniform1i(P.kscale.u.uB, K.B.attach(2));
      gl.uniform1f(P.kscale.u.aspectRatio, aspect); gl.uniform1f(P.kscale.u.dt, dt); gl.uniform1f(P.kscale.u.kOn, 1); gl.uniform1f(P.kscale.u.diss, 0); gl.uniform1i(P.kscale.u.nDrn, 0); gl.uniform1f(P.kscale.u.dith, window.EDDY_DYE32 ? 2 : HALF_ROUND); gl.uniform1f(P.kscale.u.seed, (stepCount * .7548776) % 1 * 50.); gl.uniform1i(P.kscale.u.nSinks, s2.length / 4); if (s2.length) gl.uniform4fv(P.kscale.u.sinks, new Float32Array(s2)); blit(d.write); d.swap(); });
    if (inkTest.on) inkSum(cur, K.C);
  }
  if (fxDyeOn) {   // colour filters and converters
    P.fxDye.bind(); setDyn(P.fxDye); setFx(P.fxDye, dt);
    gl.uniform1i(P.fxDye.u.uTexture, dye.read.attach(0));
    blit(dye.write); dye.swap();
  }
  if (L2 || DP || Z3) {   // what you see and what the rings measure: all the ink in the sheet
    lay.viewT = null; mix2(dye.read, lay.dye.read, 1, 1, lay.view);
    if (LN) { let t = lay.view; for (let k = 2; k < NL; k++) { const o = t === lay.view ? LN.view2 : lay.view; mix2(t, Ds[k].read, 1, 1, o); t = o; } lay.viewT = t; }
  }

  if (!partsOn()) return;
  if (!parts) initParticles();
  P.pUpdate.bind();
  gl.uniform2f(P.pUpdate.u.texelSize, parts.tx, parts.ty);
  gl.uniform1i(P.pUpdate.u.uPos, parts.read.attach(0));
  gl.uniform1i(P.pUpdate.u.uVelocity, (velAdv || vel.read).attach(1));
  gl.uniform1i(P.pUpdate.u.uMask, bindMask(2)); setDyn(P.pUpdate); setStag(P.pUpdate);
  gl.uniform1i(P.pUpdate.u.uDye, inkTex().attach(3)); gl.uniform3fv(P.pUpdate.u.dens, L.dens || [0, 0, 0]); gl.uniform1f(P.pUpdate.u.wDrift, .45 / DH);
  gl.uniform2f(P.pUpdate.u.simTexel, sr.tx, sr.ty);
  gl.uniform1f(P.pUpdate.u.dt, dt);
  gl.uniform1f(P.pUpdate.u.time, simTime);
  blit(parts.write); parts.swap();
}

// all goals are measured in one 8x1 pass; the read-back is asynchronous (pixel buffer + fence)
// so the CPU never waits for the GPU, which used to stall slower phones several times a second
const mBuf = new Uint8Array(64);
let mPBO = null, mFence = null, mStale = false;
function measurePts() {
  const pts = goals.map(g => ({ x: g.x, y: g.y, r: g.r * .8 }));
  for (const o of L.lights || []) pts.push({ x: o.x, y: o.y, r: .5 });
  for (const t of L.cur || []) if (t.type === 'drain' && t.to !== undefined) pts.push({ x: t.x, y: t.y, r: .7 });
  return pts.slice(0, 16);
}
const SWIPE_FULL = 12;   // world units per second: from this finger speed on, a swipe pushes fully
const decode = () => measurePts().map((g, i) => [mBuf[i * 4] / 255 * 2, mBuf[i * 4 + 1] / 255 * 2, mBuf[i * 4 + 2] / 255 * 2]);
function measureAll() {
  const sync = window.__eddyPause || !gl.fenceSync;
  let out = null;
  if (!sync && mFence) {
    if (gl.clientWaitSync(mFence, 0, 0) === gl.TIMEOUT_EXPIRED) return null;
    gl.deleteSync(mFence); mFence = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, mPBO); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, mBuf); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    if (!mStale) out = decode();
    mStale = false;
  }
  P.measure.bind();
  gl.uniform2f(P.measure.u.texelSize, 1, 1);
  gl.uniform1i(P.measure.u.uTexture, inkTex().attach(0));
  gl.uniform1f(P.measure.u.aspectRatio, aspect);
  gl.bindFramebuffer(gl.FRAMEBUFFER, measureT.fbo);
  measurePts().forEach((g, i) => {
    const [gu, gv] = toUV(g.x, g.y);
    gl.uniform2f(P.measure.u.point, gu, gv);
    gl.uniform1f(P.measure.u.radius, rUV(g.r));
    gl.viewport(i, 0, 1, 1);
    gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
  });
  if (sync) { gl.readPixels(0, 0, 16, 1, gl.RGBA, gl.UNSIGNED_BYTE, mBuf); return decode(); }
  if (!mPBO) { mPBO = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, mPBO); gl.bufferData(gl.PIXEL_PACK_BUFFER, 64, gl.STREAM_READ); }
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, mPBO);
  gl.readPixels(0, 0, 16, 1, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  mFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  return out;
}
// how well the incoming ink fits the goal's ranges: q = 1 inside every range, fading to 0 just outside
const relInks = req => req ? [0, 1, 2].filter(i => req[i] && (req[i][0] > 0 || req[i][1] < 1)) : [];
function judge(g, a) {   // a ring that names two or more colours only weighs those: any other ink is eaten and ignored
  const own = g.own && g.own.length > 1 ? g.own : null;
  const tot = own ? own.reduce((s, i) => s + a[i], 0) : a[0] + a[1] + a[2];
  g.tot = tot;
  g.frac = tot > 1e-4 ? a.map((v, i) => own && !own.includes(i) ? 0 : v / tot) : [0, 0, 0];
  if (!g.req) { g.q = 1; g.need = null; return; }
  let worst = 0, need = null;
  for (let i = 0; i < 3; i++) {
    const [lo, hi] = g.req[i], f = g.frac[i];
    const v = Math.max(lo - f, f - hi, 0);
    if (v > worst) { worst = v; need = { i, more: f < lo }; }
  }
  g.q = Math.max(0, Math.min(1, 1 - worst / CFG.SOFT));
  const rel = [0, 1, 2].filter(i => g.req[i][0] > 0 || g.req[i][1] < 1);
  if (need && rel.length === 2 && need.i !== rel[0] && g.req[rel[0]][0] > 0) need = { i: rel[0], more: !need.more };   // 'less pink' = 'more blue': say it one way
  g.need = worst > .005 ? need : null;
}

function bloom() {
  const knee = .7, thr = .55;
  P.prefilter.bind(); setPal(P.prefilter);
  gl.uniform2f(P.prefilter.u.texelSize, dye.tx, dye.ty);
  gl.uniform3f(P.prefilter.u.curve, thr - knee, knee * 2, .25 / knee);
  gl.uniform1f(P.prefilter.u.threshold, thr);
  gl.uniform1i(P.prefilter.u.uTexture, inkTex().attach(0));
  blit(bloomA);
  P.blur.bind();
  gl.uniform2f(P.blur.u.texelSize, bloomA.tx, bloomA.ty);
  for (let i = 0; i < 3; i++) {
    const sp = 1 + i * 1.5;
    gl.uniform2f(P.blur.u.dir, bloomA.tx * sp, 0);
    gl.uniform1i(P.blur.u.uTexture, bloomA.attach(0));
    blit(bloomB);
    gl.uniform2f(P.blur.u.dir, 0, bloomA.ty * sp);
    gl.uniform1i(P.blur.u.uTexture, bloomB.attach(0));
    blit(bloomA);
  }
}
function setCam(prog) {
  gl.uniform2f(prog.u.uScreen, cw, ch);
  gl.uniform4f(prog.u.uCam, cam.x, cam.y, cam.s, midY);
  gl.uniform3f(prog.u.uDom, M, DW, DH);
}
function render(t) {
  bloom();
  P.display.bind(); setPal(P.display); setCam(P.display);
  gl.uniform2f(P.display.u.texelSize, 1 / cw, 1 / ch);
  gl.uniform2f(P.display.u.dyeTexel, dye.tx, dye.ty); gl.uniform1f(P.display.u.look, lookLines ? 1 : 0);
  gl.uniform2f(P.display.u.maskTexel, 1 / maskCanvas.width, 1 / maskCanvas.height);
  gl.uniform1i(P.display.u.uTexture, inkTex().attach(0));
  gl.uniform1i(P.display.u.uBloom, bloomA.attach(1));
  gl.uniform1i(P.display.u.uMask, bindMask(2)); setDyn(P.display);
  gl.uniform1f(P.display.u.time, t);
  gl.uniform1f(P.display.u.raw, inkTest.raw ? 1 : 0);
  blit(null);
  if (!partsOn() || !parts) return;
  P.pDraw.bind(); setPal(P.pDraw); setCam(P.pDraw);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.uniform1i(P.pDraw.u.uPos, parts.read.attach(0));
  gl.uniform1i(P.pDraw.u.uDye, inkTex().attach(1));
  gl.uniform1i(P.pDraw.u.pw, CFG.PARTICLES); gl.uniform3fv(P.pDraw.u.dens, L.dens || [0, 0, 0]); gl.uniform1f(P.pDraw.u.onlyW, CFG.PARTS ? 0 : 1);
  gl.uniform1f(P.pDraw.u.time, t);
  gl.uniform1f(P.pDraw.u.psize, dpr * Math.sqrt(cam.s / cam.fit));
  gl.bindVertexArray(pointVao);
  gl.uniform1f(P.pDraw.u.darkPass, 0);
  gl.drawArrays(gl.POINTS, 0, CFG.PARTICLES * CFG.PARTICLES);
  if (L.dens && L.dens.some(v => v > 0)) {   // heavy ink: dark grains, which only a darkening pass can draw
    gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_COLOR); gl.uniform1f(P.pDraw.u.darkPass, 1);
    gl.drawArrays(gl.POINTS, 0, CFG.PARTICLES * CFG.PARTICLES);
  }
  gl.bindVertexArray(quadVao);
  gl.disable(gl.BLEND);
}
function stillWater() {   // stop the water where it is, ink stays (a lesson pause)
  if (lay && lay.N) for (const d of lay.N.V) for (const t of [d.read, d.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  for (const d of [vel.read, vel.write, press.read, press.write].concat(lay ? [lay.vel.read, lay.vel.write] : [])) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
}
function solverLook() {   // the look settings follow the solver (and stay changeable by hand)
  tune.ink = tune.fade = tune.tmix = null; try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {}
  if (curveT) { curveT.span = spanDef(); curveT.save && curveT.save(); curveT.draw && curveT.draw(); setInks(L); } }
function waterReset() {   // a new water solver starts clean: water, ink, dots, ring progress and the level clock; every placed tool, gate and setting stays
  clearSim(); lay = null; kb = null;
  if (parts) { const g = [parts.read, parts.write]; for (const o of g) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !g.includes(o)); parts = null; }
  srcUsed.clear(); portalMix.clear(); levelTime = 0; done = false; fillW = 0; fillN = 0; lastFillT = -9;
  for (const g of goals) Object.assign(g, { avg: null, fill: 0, done: false, bloom: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, glow: 0, voice: 0, wasIn: false, outMix: undefined });
  $('done').classList.remove('show'); }
function clearSim() {
  if (lay && lay.N) for (const t of lay.N.all) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  for (const d of [dye.read, dye.write, vel.read, vel.write, press.read, press.write].concat(lay ? [lay.vel.read, lay.vel.write, lay.dye.read, lay.dye.write, lay.view] : [])) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo);
    gl.viewport(0, 0, d.w, d.h);
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
  }
}

// ================================================================ sound (off by default)
const Snd = (() => {
  let ac = null, master, padGain, verbIn, noise, on = false, lastWhoosh = 0, lastMurk = 0;
  const notes = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25, 739.99, 880, 987.77, 1174.66];
  const nf = i => notes[((i % notes.length) + notes.length) % notes.length];
  function init() {
    try { ac = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' }); } catch (e) { ac = new (window.AudioContext || window.webkitAudioContext)(); }
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -18; limiter.knee.value = 12; limiter.ratio.value = 12; limiter.attack.value = .003; limiter.release.value = .25;
    limiter.connect(ac.destination);
    master = ac.createGain(); master.gain.value = 0; master.connect(limiter);
    verbIn = ac.createGain(); verbIn.gain.value = .45;
    const vOut = ac.createGain(); vOut.gain.value = .5; vOut.connect(master);
    [.37, .53, .71].forEach(dt => {
      const d = ac.createDelay(1), fb = ac.createGain(), lp = ac.createBiquadFilter();
      d.delayTime.value = dt; fb.gain.value = .3; lp.type = 'lowpass'; lp.frequency.value = 1800;
      verbIn.connect(d); d.connect(lp); lp.connect(fb); fb.connect(d); lp.connect(vOut);
    });
    padGain = ac.createGain(); padGain.gain.value = 0;
    const pf = ac.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 700; pf.Q.value = .5;
    [73.42, 110, 146.83, 220.4, 277.2].forEach((f, i) => {
      const o = ac.createOscillator(); o.type = i % 2 ? 'triangle' : 'sine'; o.frequency.value = f; o.detune.value = (i - 2) * 3;
      const g = ac.createGain(); g.gain.value = .16;
      const l = ac.createOscillator(); l.frequency.value = .03 + i * .017; const lg = ac.createGain(); lg.gain.value = .12;
      l.connect(lg); lg.connect(g.gain); l.start(); o.connect(g); g.connect(pf); o.start();
    });
    pf.connect(padGain); padGain.connect(master); padGain.connect(verbIn);
    const len = ac.sampleRate * 4; noise = ac.createBuffer(1, len, ac.sampleRate);
    const d = noise.getChannelData(0);
    let last = 0; for (let i = 0; i < len; i++) { last = (last + .02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.2; }
    const ns = ac.createBufferSource(); ns.buffer = noise; ns.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 420;
    const ng = ac.createGain(); ng.gain.value = .06; /* the water bed: quieter, it read as a hum */ ns.connect(bp); bp.connect(ng); ng.connect(master); ns.start();
  }
  function setOn(v) {
    try {
      if (v && !ac) init();
      on = v; if (!ac) return;
      if (v) ac.resume();
      master.gain.setTargetAtTime(v ? .55 : 0, ac.currentTime, .6);
      padGain.gain.setTargetAtTime(v ? .32 : 0, ac.currentTime, 2);
    } catch (e) { on = false; }
  }
  const pause = () => { try { if (ac && ac.state === 'running') ac.suspend(); } catch (e) {} };   // silence the moment the game leaves the screen
  document.addEventListener('visibilitychange', () => { try { if (document.hidden) pause(); else if (on && ac) ac.resume(); } catch (e) {} });
  addEventListener('pagehide', pause); addEventListener('blur', () => { if (document.hidden) pause(); });
  let budget = 0, budgetT = 0;
  function tone(freq, vol, dur, type = 'sine', when = 0, verb = 1, cutoff = 0) {
    if (!on || !ac) return;
    const now = ac.currentTime;                     // at most ~14 voices per second
    const cap = tier >= 2 ? 7 : 14;
    budget = Math.max(0, budget - (now - budgetT) * cap); budgetT = now;
    if (budget > cap) return;
    budget++;
    const t = ac.currentTime + .04 + when;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    let node = o;
    if (cutoff) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; o.connect(f); node = f; }
    node.connect(g);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    g.connect(master); if (verb) { const vg = ac.createGain(); vg.gain.value = verb; g.connect(vg); vg.connect(verbIn); }
    o.start(t); o.stop(t + dur + .05);
  }
  const api = {
    setOn, get on() { return on; },
    pluck(i, vol = 1, when = 0) { tone(nf(i), .11 * vol, 2.4, 'sine', when); tone(nf(i) * 2, .014 * vol, 1.6, 'triangle', when); },
    tick(i, vol = 1) { tone(nf(i) * 2, .035 * vol, .09, 'sine', 0, .2); },
    thump(vol = 1) { tone(92, .22 * vol, .45, 'sine', 0, .3); tone(61, .12 * vol, .6, 'sine', 0, 0); },
    bell(i, vol = 1, when = 0) { const f = nf(i) * 2; tone(f, .05 * vol, 3, 'sine', when); tone(f * 2.76, .012 * vol, 1.8, 'sine', when); tone(f * 5.4, .006 * vol, .9, 'sine', when); },
    murk(vol = 1) { if (ac && ac.currentTime - lastMurk < 1.6) return; if (ac) lastMurk = ac.currentTime; const d = Math.random() * 8 - 4; tone(146.8 + d, .045 * vol, .9, 'triangle', 0, .4, 380); tone(155.6 + d, .03 * vol, .9, 'triangle', 0, .4, 380); },
    whoosh(vol = 1) {
      if (!on || !ac) return;
      if (ac.currentTime - lastWhoosh < .22) return; lastWhoosh = ac.currentTime;   // never a machine-gun of identical swishes
      const R = (a, b) => a + Math.random() * (b - a);
      const t = ac.currentTime + .04, s = ac.createBufferSource(); s.buffer = noise;
      const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = R(.5, 1.1);
      const f0 = R(260, 460), len = R(.32, .55);   // every swish a little different in pitch, sweep, length and loudness
      f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f0 * R(2.6, 4.2), t + len * .55);
      const g = ac.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.26 * Math.min(1, vol) * R(.6, 1), t + .05); g.gain.exponentialRampToValueAtTime(.0001, t + len);
      s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 3); s.stop(t + len + .05);
    }
  };
  return api;
})();
let sndPref = true;   // on by default; audio only starts with the first tap
try { sndPref = LS.getItem('eddy-sound') !== '0'; } catch (e) {}

// ================================================================ overlay
function arrow(x, y, a, len, col, alpha) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(-a); ctx.globalAlpha = alpha;
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.2 * dpr; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-len * .42, 0); ctx.lineTo(len * .3, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(len * .56, 0); ctx.lineTo(len * .2, -len * .25); ctx.lineTo(len * .2, len * .25); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function ringMarks(x, y, r, inward, t, col, alpha) {
  ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = 1.8 * dpr; ctx.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * 6.283 + .3;
    let ph = (t * .6 + k * .17) % 1; if (inward) ph = 1 - ph;
    const r0 = r * (.45 + ph * .55), r1 = r0 + r * .18;
    ctx.globalAlpha = alpha * Math.sin(ph * Math.PI);
    ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
    if (inward && CTRL_LAB) { const hx = x + Math.cos(a) * r0, hy = y + Math.sin(a) * r0, hk = r * .09; ctx.moveTo(hx + Math.cos(a + .6) * hk, hy + Math.sin(a + .6) * hk); ctx.lineTo(hx, hy); ctx.lineTo(hx + Math.cos(a - .6) * hk, hy + Math.sin(a - .6) * hk); }   /* arrowheads: it pulls in */
    ctx.stroke();
  }
  ctx.restore();
}
const AIM0 = 1.2, AIM_K = 3.15;  // aim-dot distance = AIM0 + strength * AIM_K (long lever = fine control)
function lockRing(x, y, r) {   // a locked strength: golden ring around the dot
  ctx.save(); ctx.strokeStyle = HALO; ctx.lineWidth = (2.2 + HALO_W) * dpr; ctx.beginPath(); ctx.arc(x, y, r + 4 * dpr, 0, 6.283); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,214,120,.95)'; ctx.lineWidth = 2.2 * dpr; ctx.beginPath(); ctx.arc(x, y, r + 4 * dpr, 0, 6.283); ctx.stroke(); ctx.restore();
}
const RING0 = .8, RING_K = .9;   // drains and springs: a strength ring, tighter than a pump's aim line
const aimPos = t => { const d = t.type !== 'pump' ? RING0 + (t.p ?? 1) * RING_K : AIM0 + (t.p ?? 1) * AIM_K;
  if (t.type !== 'pump') { const c = fromPx(cw / 2, (topPad + ch - botPad) / 2), a = t.ka ?? Math.atan2(c.y - t.y, c.x - t.x); return { x: t.x + Math.cos(a) * d, y: t.y + Math.sin(a) * d }; }
  return { x: t.x + Math.cos(t.a) * d, y: t.y + Math.sin(t.a) * d }; };
function drawPumpQ(x, y, a, p, u, t, hx, hy, lock, showP) {   // a pump in the quick controls: dashed line to its strength dot (also drawn by the card animations)
    pumpFlow(x, y, a, p, u, t);
    const lx = x + Math.cos(a) * .45 * u, ly = y - Math.sin(a) * .45 * u;
    ctx.save(); ctx.lineCap = 'round';
    ctx.strokeStyle = HALO; ctx.lineWidth = (1.4 + HALO_W) * dpr;                     // dark underlay keeps it readable over bright ink
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.strokeStyle = 'rgba(225,242,255,.75)'; ctx.lineWidth = 1.4 * dpr; ctx.setLineDash([3 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(hx, hy); ctx.stroke(); ctx.setLineDash([]);
    const dr = (4.5 + p * 1.8) * dpr;
    ctx.fillStyle = HALO; ctx.beginPath(); ctx.arc(hx, hy, dr + HALO_W * dpr, 0, 6.283); ctx.fill();
    ctx.fillStyle = 'rgba(230,245,255,.95)'; ctx.beginPath(); ctx.arc(hx, hy, dr, 0, 6.283); ctx.fill();
    ctx.fillStyle = 'rgba(6,10,22,.7)'; ctx.strokeStyle = 'rgba(225,242,255,.9)'; ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); ctx.fill(); halo(); ctx.stroke();
    if (lock) lockRing(x, y, .42 * u);   /* the lock belongs to the pump: the ring goes round its body */
    { ctx.globalAlpha = Math.max(.7, Math.min(1, showP || 0)); ctx.font = `600 ${12 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center';   /* always shown, brighter while you change it */
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
      txt(`${pc(p)}%${lock ? ' locked' : ''}`, x - Math.cos(a) * .95 * u, y + Math.sin(a) * .95 * u); }
    ctx.restore();
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.85)'; ctx.shadowBlur = 2.5 * dpr;
    arrow(x, y, a, (.45 + .17 * p) * u, '#f0f8ff', 1);
    ctx.restore();
}
function drawFeature(f, u, t, fixed) {
  const [x, y] = toPx(f.x, f.y);
  if (f.type === 'pump') {
    const p = f.p ?? 1;
    if (fixed) {
      const a = f.ae ?? f.a, sz = (f.r || CFG.PUMP_R) / CFG.PUMP_R, on = f.on === false ? .22 : 1;
      for (let k = 0; k < 3; k++) {
        const ph = ((t * .5 * p + k / 3) % 1), d = (ph - .5) * 1.6 * u * sz;
        arrow(x + Math.cos(a) * d, y - Math.sin(a) * d, a, .5 * u * Math.sqrt(sz), '#c8d6ff', .24 * on * Math.sin(ph * Math.PI));
      }
      if (f.pulse) {   // a pulsing current shows its clock
        const per = f.per || 6, ph = ((levelTime + (f.off || 0)) % per) / per;
        ctx.save(); ctx.strokeStyle = 'rgba(200,214,255,.18)'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(x, y, .5 * u * sz, 0, 6.283); ctx.stroke();
        ctx.strokeStyle = `rgba(200,214,255,${f.on ? .7 : .35})`; ctx.beginPath(); ctx.arc(x, y, .5 * u * sz, -Math.PI / 2, -Math.PI / 2 + ph * 6.283); ctx.stroke(); ctx.restore();
      }
      if (f.spin || f.sweep) objHint('turn', f.x, f.y - .9 * sz, 'this current turns');
      if (f.pulse) objHint('pulse', f.x, f.y - .9 * sz, 'switches on and off');
      return;
    }
    if (detailed()) {   // detailed controls: no dot on the pump; aiming and strength live on the crosshair and the panel
      const p0 = f.p ?? 1; drawPumpD(x, y, f.a, p0, u, t, sel === f);
      if (sel !== f) { ctx.save(); ctx.font = `600 ${11 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.globalAlpha = .75; txt(`${pc(p0)}%`, x - Math.cos(f.a) * .85 * u, y + Math.sin(f.a) * .85 * u); ctx.restore(); }
      return;
    }
    if (f.fresh) {   // just placed, direction not chosen yet
      ctx.save(); ctx.fillStyle = 'rgba(6,10,22,.7)'; ctx.strokeStyle = 'rgba(225,242,255,.9)'; ctx.lineWidth = 1.6 * dpr;
      ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); ctx.fill(); halo(); ctx.stroke(); ctx.restore();
      return;
    }
    const h = aimPos(f), [hx, hy] = toPx(h.x, h.y);
    drawPumpQ(x, y, f.a, p, u, t, hx, hy, f.lock, f.showP);
    return;
  }
  const inward = f.type === 'drain';
  ctx.save();
  if (inward) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, .55 * u);
    g.addColorStop(0, 'rgba(0,0,0,.95)'); g.addColorStop(.7, 'rgba(0,0,0,.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, .55 * u, 0, 6.283); ctx.fill();
  }
  if (fixed && inward && !CTRL_LAB) { ctx.save(); ctx.shadowColor = 'rgba(225,230,255,.8)'; ctx.shadowBlur = 10 * dpr; ctx.strokeStyle = 'rgba(232,236,250,.85)'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(x, y, .46 * u, 0, 6.283); ctx.stroke(); ctx.restore(); }   // level drains: a bright rim, so they never hide on a dark background
  ctx.strokeStyle = fixed ? (CTRL_LAB ? 'rgba(150,156,178,.85)' : 'rgba(236,240,252,.9)') : (inward ? 'rgba(200,220,255,.85)' : 'rgba(255,236,200,.85)');
  ctx.lineWidth = 1.6 * dpr; ctx.setLineDash(fixed && CTRL_LAB ? [3 * dpr, 3 * dpr] : []);   /* the board's own drain: greyed and dashed, hands off */
  ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); halo(); ctx.stroke(); ctx.restore();
  ringMarks(x, y, (detailed() && !fixed ? .7 + .35 * (f.p ?? 1) : 1.1) * u, inward, t, fixed ? (CTRL_LAB ? '#8a90a6' : '#e8ebf7') : (inward ? '#cfe0ff' : '#ffe9c4'), fixed ? .7 : (detailed() ? .25 + .4 * Math.min(1, f.p ?? 1) : .6));
  if (!fixed && detailed()) {
    if (sel === f) { ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.8)'; ctx.lineWidth = 1.6 * dpr; ctx.beginPath(); ctx.arc(x, y, .62 * u, 0, 6.283); ctx.stroke(); ctx.restore(); }
    else { ctx.save(); ctx.font = `600 ${11 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff'; ctx.globalAlpha = .75; txt(`${pc(f.p ?? 1)}%`, x, y + .9 * u); ctx.restore(); }
  }
  if (!fixed && !detailed()) {   // strength ring: drag the ring (or its knob) outward = pulls harder. No direction, so no line.
    const p = f.p ?? 1, R = (RING0 + p * RING_K) * u, h = aimPos(f), [hx, hy] = toPx(h.x, h.y), ka = Math.atan2(-(hy - y), hx - x);
    ctx.save();
    ctx.strokeStyle = HALO; ctx.lineWidth = (1.3 + HALO_W) * dpr; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.283); ctx.stroke();
    const act = previewTool === f && performance.now() < previewUntil ? 1 : .35;   // the ring is a handle, not a range: faint unless you are adjusting it
    ctx.strokeStyle = inward ? `rgba(210,228,255,${.55 * act})` : `rgba(255,238,205,${.55 * act})`; ctx.lineWidth = 1.3 * dpr; ctx.setLineDash([2 * dpr, 5 * dpr]); ctx.lineDashOffset = (inward ? 1 : -1) * t * 8 * dpr;   // drifts inward-looking
    ctx.beginPath(); ctx.arc(x, y, R, 0, 6.283); ctx.stroke(); ctx.setLineDash([]);
    const dr = (4 + p * 1.6) * dpr;
    ctx.fillStyle = HALO; ctx.beginPath(); ctx.arc(hx, hy, dr + HALO_W * dpr, 0, 6.283); ctx.fill();
    ctx.fillStyle = inward ? 'rgba(210,228,255,.95)' : 'rgba(255,238,205,.95)'; ctx.beginPath(); ctx.arc(hx, hy, dr, 0, 6.283); ctx.fill();
    if (f.lock) lockRing(x, y, .5 * u);
    { ctx.globalAlpha = Math.max(.7, Math.min(1, f.showP || 0)); ctx.font = `600 ${12 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff'; txt(`${pc(p)}%${f.lock ? ' locked' : ''}`, x - Math.cos(ka) * .95 * u, y + Math.sin(ka) * .95 * u); }
    ctx.restore();
  }
}
// a placed pump shows what it does: water drawn in from behind (faint streaks closing in) and pushed out ahead (streaks flying off)
const flowPh = new Map();
function flowPhase(x, y, p, t) {   // a running phase per pump, so a strength change alters the speed from now on instead of jumping the streaks
  const k = Math.round(x / 6) + ',' + Math.round(y / 6), o = flowPh.get(k) || { a: 0, b: 0, t };
  const dt = t - o.t; if (dt > 0 && dt < .5) { o.a += dt * (.7 + .3 * p); o.b += dt * (.9 + .6 * p); } o.t = t; flowPh.set(k, o);
  if (flowPh.size > 64) flowPh.delete(flowPh.keys().next().value); return o;
}
function pumpFlow(x, y, a, p, u, t) {
  const ca = Math.cos(a), sa = -Math.sin(a), nx = -sa, ny = ca, fp = flowPhase(x, y, p, t);
  ctx.save(); ctx.lineCap = 'round';
  for (let k = 0; k < 4; k++) {   // intake: from a fan behind the pump toward its back
    const ph = (fp.a + k / 4) % 1, ang = (k - 1.5) * .42, dist = (1.25 - ph * .7) * u;
    const bx = -Math.cos(ang) * ca - Math.sin(ang) * nx, by = -Math.cos(ang) * sa - Math.sin(ang) * ny;
    const x0 = x + bx * dist, y0 = y + by * dist, x1 = x + bx * (dist - .22 * u), y1 = y + by * (dist - .22 * u);
    ctx.strokeStyle = `rgba(200,222,255,${.6 * Math.sin(ph * Math.PI)})`; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  }
  for (let k = 0; k < 3; k++) {   // jet: streaks leaving the nozzle, longer and faster for a stronger pump
    const ph = (fp.b + k / 3) % 1, off = (k - 1) * .24 * u, d0 = (.55 + ph * (.9 + .7 * p)) * u, len = (.25 + .15 * p) * u;
    const x0 = x + ca * d0 + nx * off, y0 = y + sa * d0 + ny * off;
    ctx.strokeStyle = `rgba(240,248,255,${.85 * Math.sin(ph * Math.PI)})`; ctx.lineWidth = 2.4 * dpr;
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + ca * len, y0 + sa * len); ctx.stroke();
  }
  ctx.restore();
}
// flow preview: while you adjust a pump, a dotted path shows where its water is heading right now (traced through the live flow)
let vsm = null, vsmBuf = null, vsmPBO = null, vsmFence = null, vsmW = 0, vsmH = 0, vsmOk = false, vsmFail = false, vsmN = 0;
let previewTool = null, previewUntil = 0;
const previewWanted = () => previewTool && performance.now() < previewUntil && tools.includes(previewTool) && !previewTool.fresh && previewTool.type === 'pump';
function velSample() {   // a small copy of the velocity field, read back without stalling the GPU
  if (vsmFail || !vel) return;
  try {
    const W = 32, Hh = Math.max(8, Math.round(32 * DH / DW));
    if (!vsm || !allTargets.includes(vsm) || vsmW !== W || vsmH !== Hh) { vsm = fbo(W, Hh, FMT.rgba, gl.HALF_FLOAT, gl.LINEAR); vsmW = W; vsmH = Hh; vsmBuf = new Float32Array(W * Hh * 4); vsmOk = false;
      if (vsmPBO) gl.deleteBuffer(vsmPBO); vsmPBO = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, vsmPBO); gl.bufferData(gl.PIXEL_PACK_BUFFER, vsmBuf.byteLength, gl.STREAM_READ); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); vsmFence = null; }
    if (vsmFence) {
      if (gl.clientWaitSync(vsmFence, 0, 0) === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(vsmFence); vsmFence = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, vsmPBO); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, vsmBuf); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); vsmOk = true;
    }
    if (++vsmN % 4) return;
    P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, vel.read.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(vsm);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, vsmPBO); gl.readPixels(0, 0, vsmW, vsmH, gl.RGBA, gl.FLOAT, 0); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    vsmFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
  } catch (e) { vsmFail = true; }
}
function velAt(x, y) {
  const st = STAG(), hx = st ? .5 * vsmW / vel.read.w : 0, hy = st ? .5 * vsmH / vel.read.h : 0, at = (i, j, c) => vsmBuf[(j * vsmW + i) * 4 + c];   // staggered: each speed sits half a cell back
  const v = (c, ox, oy) => { const fx = (x + M) / DW * vsmW - .5 + ox, fy = (y + M) / DH * vsmH - .5 + oy, i0 = Math.max(0, Math.min(vsmW - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(vsmH - 2, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - i0)), ty = Math.max(0, Math.min(1, fy - j0));
    return (at(i0, j0, c) * (1 - tx) + at(i0 + 1, j0, c) * tx) * (1 - ty) + (at(i0, j0 + 1, c) * (1 - tx) + at(i0 + 1, j0 + 1, c) * tx) * ty; };
  return [v(0, hx, 0), v(1, 0, hy)];
}
function drawPreview(u, t) {
  if (!previewWanted() || !vsmOk) return;
  const f = previewTool, fade = Math.min(1, (previewUntil - performance.now()) / 600);
  let px = f.x + Math.cos(f.a) * .7, py = f.y + Math.sin(f.a) * .7, v0 = 0, len = 0, k = 0;
  const pts = [];
  for (let i = 0; i < 160; i++) {
    let [vx, vy] = velAt(px, py); const sp = Math.hypot(vx, vy);
    if (i === 0) v0 = sp; if (sp < Math.max(1e-4, v0 * .12)) break;
    const [mx, my] = velAt(px + vx / sp * .1, py + vy / sp * .1), sm = Math.hypot(mx, my) || 1;   // midpoint step: smoother bends
    px += mx / sm * .2; py += my / sm * .2; len += .2;
    if (px < 0 || px > VW || py < 0 || py > H || solidAt(px, py) || len > 26) break;
    pts.push([px, py, sp / v0]);
  }
  ctx.save();
  for (let i = 0; i < pts.length; i += 2) {
    const [wx, wy, s] = pts[i], [sx, sy] = toPx(wx, wy), a = fade * Math.min(1, s * 1.4) * (1 - i / pts.length * .6);
    ctx.fillStyle = `rgba(0,0,0,${.6 * a})`; ctx.beginPath(); ctx.arc(sx, sy, 4.2 * dpr, 0, 6.283); ctx.fill();
    ctx.fillStyle = `rgba(255,224,140,${a})`; ctx.beginPath(); ctx.arc(sx, sy, 2.8 * dpr, 0, 6.283); ctx.fill();
  }
  ctx.restore();
}
function drawGhosts(u) {   // a tool dragged over a spot it can't take: a dashed red outline at the finger, tied to the tool
  const now = performance.now();
  for (const t of tools) {
    const g = t.ghost; if (!g || ![...ptrs.values()].some(q => q.tool === t)) { t.ghost = null; continue; }   // as long as the finger is still down on it
    const [x, y] = toPx(g.x, g.y), [tx, ty] = toPx(t.x, t.y);
    ctx.save(); ctx.strokeStyle = 'rgba(255,130,150,.9)'; ctx.lineWidth = 1.6 * dpr; ctx.setLineDash([4 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); ctx.moveTo(tx, ty); ctx.lineTo(x, y); halo(); ctx.stroke(); ctx.restore();
    if (!done) hintCands.unshift({ key: null, px: x, py: y - .9 * u, text: g.why });
  }
}
function drawHoldRings(u) {   // holding a tool still: a ring fills up, and when it closes the tool is picked up. Moving cancels it.
  const now = performance.now();
  for (const q of ptrs.values()) {
    if (q.mode !== 'tool' || q.part !== 'body' || q.moved || q.removed || !q.holdT0) continue;
    const k = (now - q.holdT0 - 200) / (HOLD_MS - 200); if (k <= 0) continue;
    const [x, y] = toPx(q.tool.x, q.tool.y);
    ctx.save(); ctx.strokeStyle = 'rgba(255,160,180,.95)'; ctx.lineWidth = 3 * dpr; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(x, y, .62 * u, -Math.PI / 2, -Math.PI / 2 + Math.min(1, k) * 6.283); halo(); ctx.stroke(); ctx.restore();
  }
}
const HOLD_MS = 850;
// one consistent halo for everything drawn over the ink
const HALO = 'rgba(0,0,0,.62)', HALO_W = 1.6;
function halo(w) { const lw = ctx.lineWidth, ss = ctx.strokeStyle, dash = ctx.getLineDash(); ctx.setLineDash([]); ctx.strokeStyle = HALO; ctx.lineWidth = lw + HALO_W * dpr; ctx.stroke(); ctx.strokeStyle = ss; ctx.lineWidth = lw; ctx.setLineDash(dash); }
function txt(str, x, y) { if (typeof tr === 'function') str = tr(str); ctx.save(); ctx.lineJoin = 'round'; ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.78)'; ctx.strokeText(str, x, y); ctx.restore(); ctx.fillText(str, x, y); }
function fmtRange(lo, hi) {
  if (hi >= 1) return `≥${Math.round(lo * 100)}%`;
  if (lo <= 0) return `≤${Math.round(hi * 100)}%`;
  return `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`;
}
// recipe meters: one row per constrained ink — allowed band, and a marker for what is arriving now
function drawReq(g, x, yTop, u) {
  if (L.fog && fogged(g)) return;   // a pool hidden in the mist keeps its recipe hidden too
  const rows = [0, 1, 2].filter(i => g.req[i][0] > 0 || g.req[i][1] < 1);
  const W = Math.min(2.8 * u, 170 * dpr), rh = 16 * dpr, x0 = Math.max(14 * dpr, Math.min(cw - W - 60 * dpr, x - W / 2 - 20 * dpr));
  ctx.save(); ctx.font = `600 ${11.5 * dpr}px Outfit, sans-serif`; ctx.textBaseline = 'middle';
  const status = !g.done && g.tot > CFG.FILL_MIN, ph = rows.length * rh + (status ? 17 * dpr : 0) + 8 * dpr;
  ctx.fillStyle = 'rgba(2,3,10,.6)'; ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.lineWidth = 1 * dpr;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x0 - 9 * dpr, yTop - rh / 2 - 3 * dpr, W + 60 * dpr, ph, 8 * dpr); else ctx.rect(x0 - 9 * dpr, yTop - rh / 2 - 3 * dpr, W + 60 * dpr, ph);
  ctx.fill(); ctx.stroke();
  rows.forEach((i, k) => {
    const y = yTop + k * rh, [lo, hi] = g.req[i], f = g.frac[i], live = g.tot > CFG.FILL_MIN && !g.done;
    const ok = live && f >= lo - .002 && f <= hi + .002;
    ctx.fillStyle = 'rgba(255,255,255,.14)'; ctx.fillRect(x0, y - 2 * dpr, W, 4 * dpr);
    ctx.fillStyle = inkCss(i, ok || g.done ? .95 : .45);
    ctx.fillRect(x0 + lo * W, y - 2.5 * dpr, (Math.min(hi, 1) - lo) * W, 5 * dpr);
    if (live) {
      const mx = x0 + f * W;
      ctx.fillStyle = HALO; ctx.fillRect(mx - 2 * dpr, y - 7 * dpr, 4 * dpr, 14 * dpr);
      ctx.fillStyle = '#fff'; ctx.fillRect(mx - 1 * dpr, y - 6 * dpr, 2 * dpr, 12 * dpr);
    }
    ctx.textAlign = 'left'; ctx.fillStyle = inkCss(i, 1);
    txt(fmtRange(lo, hi), x0 + W + 7 * dpr, y);
  });
  ctx.restore();
  return rows.length * rh;
}
// recipe pools: the rim is the recipe (coloured: must be that colour, grey: either is fine), the pie inside is the mix arriving now
function levelInks() {
  const s = new Set();
  for (const o of L.src || []) (o.cyc || [o.ink]).forEach(i => s.add(i));
  for (const f of L.fx || []) if (f.t === 'conv') s.add(f.to);
  for (const g of goals) if (g.req) g.req.forEach((q, i) => { if (q[0] > 0) s.add(i); });
  return [0, 1, 2].filter(i => s.has(i));
}
function recipeRim(req, inks) {   // -> segments [from, to, ink | -1 for grey] around the rim, as shares of the full circle
  const lo = inks.map(i => req[i][0]), hi = inks.map(i => Math.min(1, req[i][1])), n = inks.length, sum = (a, i0, i1) => a.slice(i0, i1).reduce((x, y) => x + y, 0);
  const bands = [];
  for (let j = 1; j < n; j++) bands.push([Math.max(sum(lo, 0, j), 1 - sum(hi, j, n)), Math.min(sum(hi, 0, j), 1 - sum(lo, j, n))]);   // where boundary j may fall
  const seg = []; let at = 0;
  bands.forEach((b, j) => { const b0 = Math.max(at, Math.min(b[0], b[1])), b1 = Math.max(b0, b[1]); if (b0 > at) seg.push([at, b0, inks[j]]); if (b1 > b0) seg.push([b0, b1, -1]); at = Math.max(at, b1); });
  if (at < 1) seg.push([at, 1, inks[n - 1]]);
  if (n > 2 && inks.some((i, k) => lo[k] > 0 && !seg.some(q => q[2] === i && q[1] > q[0])))   // three loose colours: the windows touch and the middle colour would vanish, so each window shows the mix of its two sides
    bands.forEach((b, j) => { const q = seg.find(q => q[2] === -1 && Math.abs(q[0] - Math.max(b[0], j ? bands[j - 1][1] : 0)) < 1e-6); if (q) q[3] = [inks[j], inks[j + 1]]; });
  return seg;
}
const RIM_MODES = ['target', 'bars', 'tracks'];
let rimMode = 'target';   // how a ring shows its recipe: the player picks one in the Mixing chapter
try { const v = LS.getItem('eddy-rim'); if (RIM_MODES.includes(v)) rimMode = v; } catch (e) {}
function drawPie(g, x, y, r, t, inks0) {
  let inks = inks0 || levelInks(); if (!inks.length) return;
  const A0 = -Math.PI / 2, arc = (a, b) => [A0 + a * 6.2832, A0 + b * 6.2832];
  const live = g.tot > CFG.FILL_MIN && !g.done, ok = live && !g.need;
  // the recipe on the rim
  ctx.save(); ctx.lineWidth = 5 * dpr; ctx.lineCap = 'butt';
  const mode = g.req && rimMode !== 'old' ? rimMode : 'windows', named = g.req ? (relInks(g.req).length ? relInks(g.req) : inks) : [];
  const hiEff = i => Math.min(g.req[i][1], 1 - named.reduce((s, j) => s + (j === i ? 0 : g.req[j][0]), 0));
  const order = [...named.filter(i => g.req[i][0] > 0), ...named.filter(i => g.req[i][0] === 0)];
  if (mode === 'windows') for (const [a, b, ink, two] of g.req ? recipeRim(g.req, inks) : []) {
    const [s0, s1] = arc(a, b);
    ctx.strokeStyle = two && rimMode !== 'old' ? `rgba(${mixRgb([0, 1, 2].map(i => two.includes(i) ? 1 : 0)).map(v => Math.round(90 + v * 165)).join(',')},${ok ? .55 + .25 * Math.sin(t * 5) ** 2 : .5})` : ink < 0 ? `rgba(205,210,228,${ok ? .45 + .25 * Math.sin(t * 5) ** 2 : .4})` : inkCss(ink, .78);
    ctx.beginPath(); ctx.arc(x, y, r - 4 * dpr, s0, s1); ctx.stroke();
  }
  if (mode === 'tracks') named.forEach((i, k) => {   // one thin track per named colour: its window, and a dot at its share now
    const rr = r - (3.5 + k * 5.5) * dpr, lo = g.req[i][0], hi = hiEff(i), f = g.frac[i] || 0;
    ctx.lineWidth = 3 * dpr; ctx.strokeStyle = 'rgba(255,255,255,.09)'; ctx.beginPath(); ctx.arc(x, y, rr, 0, 6.283); ctx.stroke();
    ctx.strokeStyle = inkCss(i, .85); ctx.lineWidth = 3.6 * dpr; const [w0, w1] = arc(lo, Math.max(lo + .006, hi)); ctx.beginPath(); ctx.arc(x, y, rr, w0, w1); ctx.stroke();
    if (live) { const [m] = arc(f, f), inW = f >= lo - .005 && f <= hi + .005; ctx.fillStyle = inW ? '#fff' : inkCss(i, 1); ctx.strokeStyle = inW ? inkCss(i, 1) : '#fff'; ctx.lineWidth = 1.4 * dpr;
      ctx.beginPath(); ctx.arc(x + Math.cos(m) * rr, y + Math.sin(m) * rr, 3.2 * dpr, 0, 6.283); ctx.fill(); ctx.stroke(); }
  });
  if (mode === 'target') {   // the rim is the recipe: each wanted colour's minimum in turn, then a grey part that can be anything; a capped colour as a crossed chip
    let a = 0; for (const i of order) { const lo = g.req[i][0]; if (lo <= 0) continue; const [s0, s1] = arc(a, a + lo); ctx.strokeStyle = inkCss(i, .8); ctx.beginPath(); ctx.arc(x, y, r - 4 * dpr, s0, s1); ctx.stroke(); a += lo; }
    if (a < .999) { const [s0, s1] = arc(a, 1); ctx.strokeStyle = `rgba(205,210,228,${ok ? .45 + .25 * Math.sin(t * 5) ** 2 : .4})`; ctx.beginPath(); ctx.arc(x, y, r - 4 * dpr, s0, s1); ctx.stroke(); }
    order.filter(i => g.req[i][0] === 0 && g.req[i][1] < 1).forEach((i, k) => {
      const bx = x + r * .78 + 10 * dpr, by = y - r * .78 - 4 * dpr + k * 30 * dpr;
      ctx.fillStyle = 'rgba(8,10,24,.92)'; ctx.strokeStyle = inkCss(i, 1); ctx.lineWidth = 1.2 * dpr; ctx.beginPath(); ctx.arc(bx, by, 9 * dpr, 0, 6.283); ctx.fill(); ctx.stroke();
      ctx.fillStyle = inkCss(i, 1); ctx.beginPath(); ctx.arc(bx, by, 4 * dpr, 0, 6.283); ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * dpr; ctx.beginPath(); ctx.moveTo(bx - 5.5 * dpr, by + 5.5 * dpr); ctx.lineTo(bx + 5.5 * dpr, by - 5.5 * dpr); ctx.stroke();
          });
  }
  if (mode === 'bars') named.forEach((i, k) => {   // one small gauge per named colour under the ring
    const w = r * 1.7, x0 = x - w / 2, yy = y + r + (9 + k * 9) * dpr, lo = g.req[i][0], hi = hiEff(i), f = g.frac[i] || 0;
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x0, yy, w, 4 * dpr);
    ctx.fillStyle = inkCss(i, .8); ctx.fillRect(x0 + w * lo, yy, Math.max(1.5 * dpr, w * (hi - lo)), 4 * dpr);
    if (live) { const inW = f >= lo - .005 && f <= hi + .005; ctx.fillStyle = inW ? '#fff' : inkCss(i, 1); ctx.fillRect(x0 + w * f - 1.2 * dpr, yy - 3 * dpr, 2.4 * dpr, 10 * dpr); }
  });
  // the mix arriving now: shares of this level's inks, its size follows how much ink comes in
  if (mode !== 'windows' && named.length > 1) inks = order;
  const tot = inks.reduce((a, i) => a + (g.frac[i] || 0), 0) || 1;
  g.pf = g.pf || inks.map(() => 1 / inks.length); g.ps = g.ps || 0;
  inks.forEach((i, k) => { g.pf[k] += ((g.frac[i] || 0) / tot - g.pf[k]) * .2; });
  g.ps += ((live ? Math.min(1, Math.sqrt(g.tot / .35)) : 0) - g.ps) * .12;
  const rp = r * (mode === 'tracks' ? .62 - named.length * .05 : .64) * g.ps;   // at most about half the ring, so the fill level stays visible around it
  if (rp > 2 * dpr) {
    let a = 0;
    inks.forEach((i, k) => {
      const b = a + g.pf[k], [s0, s1] = arc(a, b);
      if (b > a + .002) { ctx.fillStyle = inkCss(i, .58); ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, rp, s0, s1); ctx.closePath(); ctx.fill(); }
      a = b;
    });
    a = 0;   // dividing lines, reaching out to the rim so you can see where they point
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.4 * dpr;
    if (g.req && mode === 'windows') inks.slice(0, -1).forEach((i, k) => { a += g.pf[k]; if (a < .003 || a > .997) return; const [s0] = arc(a, a); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(s0) * (r - 1.5 * dpr), y + Math.sin(s0) * (r - 1.5 * dpr)); halo(); ctx.stroke(); });
  }
  ctx.restore();
}
function drawGoal(g, u, t) { const [x, y] = toPx(g.x, g.y); drawGoalAt(g, x, y, g.r * u, u, t); }
function drawGoalAt(g, x, y, r, u, t) {
  g.trend = (g.trend || 0) * .92 + (g.fill - (g.fill0 ?? g.fill)) * 100; g.fill0 = g.fill;   // is it filling or draining right now
  const w = g.req ? g.req.map(q => q[0] > 0 ? (q[0] + Math.min(q[1], 1)) / 2 : 0) : [0, 0, 0];
  const col = g.req && w.some(v => v > 0) ? mixRgb(w) : [.85, .9, 1];
  const css = a => `rgba(${col.map(v => Math.round(100 + v * 155)).join(',')},${a})`;
  ctx.save();
  const f = Math.min(g.fill, 1);
  if (f > .005) {
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.clip();
    const top = y + r - f * 2 * r + Math.sin(t * 2 + g.x) * 1.5 * dpr;
    ctx.fillStyle = 'rgba(6,10,24,.26)'; ctx.fillRect(x - r, top, 2 * r, y + r - top);   // a light dark veil, so the level still reads over bright ink
    const gr = ctx.createLinearGradient(0, top, 0, y + r);
    gr.addColorStop(0, css(g.done ? .5 : .38)); gr.addColorStop(1, css(.14));
    ctx.fillStyle = gr; ctx.fillRect(x - r, top, 2 * r, y + r - top);
    ctx.beginPath(); ctx.moveTo(x - r, top); ctx.lineTo(x + r, top); ctx.strokeStyle = 'rgba(4,6,16,.35)'; ctx.lineWidth = 3.2 * dpr; ctx.stroke(); ctx.strokeStyle = css(.85); ctx.lineWidth = 1.5 * dpr; ctx.stroke();
    ctx.restore();
  }
  // glow when good ink is arriving
  const glow = g.done ? 0 : g.glow || 0;
  const pulse = .5 + .5 * Math.sin(t * 1.6);
  if (!g.done) {
    const disc = ctx.createRadialGradient(x, y, r * .2, x, y, r);
    disc.addColorStop(0, css(.03)); disc.addColorStop(.85, css(.07)); disc.addColorStop(1, css(.16));
    ctx.fillStyle = disc; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
  }
  ctx.strokeStyle = g.done ? css(.6) : `rgba(255,255,255,${.42 + .16 * pulse + glow * .4})`;
  ctx.lineWidth = (1.7 + glow * 1.5) * dpr;
  if (glow > .05) { ctx.shadowColor = css(1); ctx.shadowBlur = 14 * dpr * glow; }
  ctx.setLineDash(g.done || g.full ? [] : [3 * dpr, 5 * dpr]); ctx.lineDashOffset = t * 6 * dpr;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283);
  if (glow <= .05) halo();
  ctx.stroke(); ctx.setLineDash([]); ctx.shadowBlur = 0;
  const leak = g.leak !== undefined ? g.leak : CFG.LEAK;
  if (false) {   // drips removed: the sinking pool already shows the leak
    const n = Math.min(4, Math.round(leak / .06));
    for (let k = 0; k < n; k++) {
      const ph = (t * (.6 + leak * 2) + k / n) % 1, dx = (k - (n - 1) / 2) * .28 * r;
      ctx.fillStyle = css(.7 * (1 - ph)); ctx.beginPath(); ctx.arc(x + dx, y + r + 3 * dpr + ph * .55 * u, 2.2 * dpr, 0, 6.283); ctx.fill();
    }
  }
  if (!g.done) {   // every ring shows what arrives as a pie (its size is how much); a finished ring drops it so the view stays clean
    if (!(L.fog && fogged(g))) drawPie(g, x, y, r, t, g.inks || (g.own && g.own.length > 1 ? g.own : null));
    if (g.req && g.tot > CFG.FILL_MIN && !(L.fog && fogged(g))) {
      ctx.font = `600 ${13 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const tx = x, ty = (rimMode === 'bars' ? false : g.lblBelow ?? g.y > 4.5) ? y + r + 20 * dpr : y - r - 20 * dpr;   // bars sit under the ring, so the word goes above
      if (g.need) { ctx.fillStyle = inkCss(g.need.i, 1); txt(`${g.need.more ? 'more' : 'less'} ${INKS[g.need.i].name}`, tx, ty); }
      else { ctx.fillStyle = 'rgba(255,255,255,.95)'; txt(g.trend > 0 ? 'in range' : 'in range · needs more ink', tx, ty); }
    }
  }
  ctx.restore();
}
function drawUI(t) {
  ctx.clearRect(0, 0, cw, ch);
  if (zenOn()) return;   // eye mode: no rings, tools, areas or labels
  const u = cam.s;
  if (tune.wgrid && vel) {   // developer view: the water's own cells (where its speeds live), over the ink
    const W = vel.read.w, Hh = vel.read.h, cx = DW / W, cy = DH / Hh; ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let i = 0; i <= W; i++) { const [x0, y0] = toPx(-M + i * cx, -M), [, y1] = toPx(-M + i * cx, DH - M); ctx.moveTo(Math.round(x0) + .5, y0); ctx.lineTo(Math.round(x0) + .5, y1); }
    for (let j = 0; j <= Hh; j++) { const [x0, y0] = toPx(-M, -M + j * cy), [x1] = toPx(DW - M, -M + j * cy); ctx.moveTo(x0, Math.round(y0) + .5); ctx.lineTo(x1, Math.round(y0) + .5); }
    ctx.stroke(); ctx.restore(); }
  for (const z of zonesOff ? [] : L.zones || []) {   // switched off for a moment in a lesson: gone, so nothing invites a swipe
    const [x, y] = toPx(z.x, z.y + z.h);
    ctx.save();
    ctx.setLineDash([5 * dpr, 7 * dpr]);
    ctx.lineDashOffset = -t * 10 * dpr;
    const zf = !zoneFlashZ || zoneFlashZ === z ? zoneFlash : 0, a = .3 + .1 * Math.sin(t * 1.3) + zf * .6;
    ctx.strokeStyle = `rgba(160,215,255,${a})`;
    ctx.fillStyle = `rgba(140,200,255,${(CTRL_LAB ? 0 : .03) + zf * .08})`;
    ctx.lineWidth = 1.4 * dpr;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, z.w * u, z.h * u, .3 * u); else ctx.rect(x, y, z.w * u, z.h * u);
    ctx.fill(); halo(); ctx.stroke();
    ctx.globalAlpha = .75; ctx.fillStyle = '#cfe8ff'; ctx.font = `500 ${11 * dpr}px Outfit, sans-serif`; ctx.textBaseline = 'top';
    if (!CTRL_LAB) txt('swipe', x + 7 * dpr, y + 6 * dpr);
    ctx.restore();
    if (CTRL_LAB) {   // swipe zones: faint dots inside, nothing outside
      ctx.save(); ctx.fillStyle = 'rgba(205,225,255,.2)';
      for (let gx = z.x + .55; gx < z.x + z.w; gx += 1.1) for (let gy = z.y + .55; gy < z.y + z.h; gy += 1.1) { const [px2, py2] = toPx(gx, gy); ctx.beginPath(); ctx.arc(px2, py2, 1.3 * dpr, 0, 6.283); ctx.fill(); }
      ctx.restore(); }
  }
  for (const p of L.pads || []) {
    const [x, y] = toPx(p.x, p.y);
    const used = tools.some(tt => tt.pad === p);
    ctx.save();
    ctx.strokeStyle = HALO; ctx.lineWidth = (2 + HALO_W) * dpr;
    ctx.beginPath(); ctx.arc(x, y, .55 * u, 0, 6.283); ctx.stroke();
    ctx.fillStyle = used ? 'rgba(0,0,0,0)' : 'rgba(200,230,255,.08)'; ctx.fill();
    ctx.strokeStyle = used ? 'rgba(255,255,255,.2)' : `rgba(210,235,255,${.7 + .2 * Math.sin(t * 2 + p.x)})`;
    ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.arc(x, y, .55 * u, 0, 6.283); ctx.stroke(); ctx.restore();
  }
  hintCands = []; tutorial();
  drawMechanics(u, t);
  for (const c of L.cur || []) drawFeature(c, u, t, true);
  for (const g of goals) drawGoal(g, u, t);
  for (const src of L.src) {
    const [x, y] = toPx(src.x, src.y), ink = srcInk(src), r = (.46 + .04 * Math.sin(t * 2.4)) * u;
    ctx.save(); ctx.strokeStyle = src.portal ? 'rgba(235,240,255,.8)' : inkCss(ink, .8); ctx.lineWidth = 1.3 * dpr;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); halo(); ctx.stroke();
    if (src.amount) {   // what is left in a finite source
      const left = Math.max(0, 1 - (srcUsed.get(src) || 0) / src.amount);
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2.5 * dpr; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y, r + 5 * dpr, -Math.PI / 2, -Math.PI / 2 + left * 6.283); halo(); ctx.stroke();
      objHint('finite', src.x, src.y - .95, left > 0 ? 'runs out' : 'empty');
    }
    if (src.cyc) {   // countdown to the next colour, drawn in that colour
      const ph = ((levelTime + (src.off || 0)) / src.per) % 1;
      const next = src.cyc[(Math.floor((levelTime + (src.off || 0)) / src.per) + 1) % src.cyc.length];
      ctx.strokeStyle = inkCss(next, .9); ctx.lineWidth = 2.5 * dpr; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(x, y, r + 5 * dpr, -Math.PI / 2, -Math.PI / 2 + ph * 6.283); halo(); ctx.stroke();
    }
    ctx.restore();
  }
  if (CTRL_LAB) { for (const f of tools) if (f.type === 'pump' && (f === sel || (previewTool === f && performance.now() < previewUntil))) { const [fx, fy] = toPx(f.x, f.y); drawFanAt(fx, fy, f.a, f.p ?? 1, u); } } else drawPreview(u, t);
  for (const tt of tools) drawFeature(tt, u, t, false);
  if (sel && detailed() && tools.includes(sel)) drawPanel(sel);
  drawGhosts(u);   /* a long press shows its ring at the top only: at the pump the finger hides it */
  for (const k of touches) {
    const [x, y] = toPx(k.x, k.y);
    ctx.save(); ctx.globalAlpha = k.t * .5; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath(); ctx.arc(x, y, (1 - k.t) * .9 * u + .2 * u, 0, 6.283); ctx.stroke(); ctx.restore();
  }
  if (tall()) {   // scrollbar: a miniature of the whole tank, the bright box is what you see
    const { mx, my, mw, mh, sx, sy } = mapRect();
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.strokeStyle = 'rgba(200,220,255,.3)'; ctx.lineWidth = 1 * dpr;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(mx, my, mw, mh, 6 * dpr); else ctx.rect(mx, my, mw, mh); ctx.fill(); ctx.stroke();
    for (const o of L.obs || []) { ctx.fillStyle = 'rgba(150,140,210,.45)';
      if (gateIsOpen(o) || fogged(o)) continue;   // the mist hides walls on the map too
      if (o.t === 'r' && !o.rot && !isDyn(o)) ctx.fillRect(mx + (o.x - o.w / 2) * sx, my + (H - o.y - o.h / 2) * sy, Math.max(1, o.w * sx), Math.max(1.5 * dpr, o.h * sy));
      else if (o.t === 'r') { ctx.beginPath(); ctx.arc(mx + (o.cx ?? o.x) * sx, my + (H - (o.cy ?? o.y)) * sy, Math.max(1.5 * dpr, Math.min(o.w, o.h) * sx), 0, 6.283); ctx.fill(); }
      else { ctx.beginPath(); ctx.arc(mx + o.x * sx, my + (H - o.y) * sy, Math.max(1.5 * dpr, o.r * sx), 0, 6.283); ctx.fill(); } }
    for (const g of goals) { ctx.fillStyle = g.done ? 'rgba(200,230,255,.95)' : 'rgba(255,255,255,.5)'; ctx.beginPath(); ctx.arc(mx + g.x * sx, my + (H - g.y) * sy, 3 * dpr, 0, 6.283); ctx.fill(); }
    for (const s of L.src) { ctx.fillStyle = inkCss(srcInk(s), .95); ctx.beginPath(); ctx.arc(mx + s.x * sx, my + (H - s.y) * sy, 2.5 * dpr, 0, 6.283); ctx.fill(); }
    for (const tt of tools) { ctx.fillStyle = 'rgba(230,245,255,.8)'; ctx.fillRect(mx + tt.x * sx - 1.5 * dpr, my + (H - tt.y) * sy - 1.5 * dpr, 3 * dpr, 3 * dpr); }
    const a = fromPx(0, topPad), b = fromPx(cw, ch - botPad);
    const y0 = Math.max(0, H - a.y) * sy, y1 = Math.min(H, H - b.y) * sy;
    const x0 = wide() ? Math.max(0, a.x) * sx : 1, x1 = wide() ? Math.min(VW, b.x) * sx : mw - 1;
    ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(mx + x0, my + y0, x1 - x0, y1 - y0);
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.5 * dpr; ctx.strokeRect(mx + x0, my + y0, x1 - x0, y1 - y0);
    ctx.restore();
  }
  drawFog(t);
  drawDemo();
  drawHintSlot();
  edDraw();
}

// ================================================================ HUD
const $ = id => document.getElementById(id);
const ICON = {
  pump: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10" opacity=".45"/><path d="M6 12h9"/><path d="M13 8l4 4-4 4"/></svg>',
  drain: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10" opacity=".45"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3"/></svg>',
  spring: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10" opacity=".45"/><circle cx="12" cy="12" r="2.2"/><path d="M12 7V4M12 20v-3M7 12H4M20 12h-3"/></svg>'
};
const NAMES = { pump: 'Pump', drain: 'Drain', spring: 'Spring' };
const left = type => (L.tools[type] || 0) - tools.filter(t => t.type === type).length;
// power used = sum of pump strengths, plus 1 per drain or spring; stars compare it with the level's par
const pc = p => Math.round(p * 50);   // what players see: full strength is 100, a score of 100 is one pump at full strength
const power = () => tools.reduce((a, t) => a + (t.fresh ? 0 : t.p ?? 1), 0);
const starsFor = pw => { if (L.par === undefined) return 0; if ((relaxed || easyNow()) && goals.some(g => g.req)) return 1;   // judged on the numbers the player sees
  const sw = strokeLevel(), v = sw ? pw : pc(pw), P = sw ? L.par : pc(L.par); return v <= P ? 3 : v <= Math.round(P * 1.5) ? 2 : 1; };
const scoreNow = () => strokeLevel() ? strokes : scorePower();
const starStr = n => '★'.repeat(n) + '☆'.repeat(3 - n);
// play statistics, kept locally and exportable from the menu
let stats = {};
try { stats = JSON.parse(LS.getItem('eddy5-stats') || '{}'); } catch (e) {}
const RETURNING = doneSet.size > 0 || Object.values(stats).some(S => S && (S.time > 20 || (S.runs || []).length));   // decided from what was saved before this visit: a level played for more than 20 s, or anything solved
const st0 = () => (stats[L.name] = stats[L.name] || { plays: 0, time: 0, first: null, edits: 0, frames: 0, ftime: 0 });
const setupStr = () => tools.filter(t => !t.fresh).map(t => `${t.type[0]}(${t.x.toFixed(1)},${t.y.toFixed(1)} ${Math.round((t.a || 0) * 57.3)}° ${pc(t.p ?? 1)}%${t.lock ? ' L' : ''})`).join(' ')
  + (strokes ? ` ${strokes} swipes` : '') + (gateOpen.size ? ` gates:${[...gateOpen].length}` : '');
function saveStats() { try { LS.setItem('eddy5-stats', JSON.stringify(stats)); LS.setItem('eddy-looktime', JSON.stringify(lookTime)); } catch (e) {} }
let bestStars = {}, bestPower = {};
try { bestStars = JSON.parse(LS.getItem('eddy5-stars') || '{}'); bestPower = JSON.parse(LS.getItem('eddy5-power') || '{}'); } catch (e) {}
// the score uses the highest power present while the pools were filling, so turning pumps down at the end doesn't count
// score = power averaged over the ink that actually filled the pools: tinkering while nothing fills is free,
// a strong pump that did most of the filling counts even if it is turned down at the end
let fillW = 0, fillN = 0, strokes = 0;
const strokeLevel = () => L.zones && !Object.keys(L.tools).length;
const scorePower = () => fillN > .1 ? fillW / fillN : power();   // fillN: seconds of filling
let shownPower = '';
const starCuts = () => { const sw = strokeLevel(), P = sw ? L.par : pc(L.par); return { sw, P, P2: Math.round(P * 1.5), max: P * 2 }; };   // in the numbers players see: three stars up to P, two up to P2
const zoneOf = v => relaxedCap() ? 2 : v <= starCuts().P ? 0 : v <= starCuts().P2 ? 1 : 2;
function stripHTML(v, big, id) {   // the star bar: three zones (three, two, one star) filled up to v in the colour of its zone, drawn like the goal rings
  const { P, P2, max } = starCuts(), x = q => Math.min(100, q / max * 100), b1 = x(P), b2 = x(P2), zone = v === null ? -1 : zoneOf(v), Z = ['ok', 'mid', 'hi'];
  let h = `<span class="strip${big ? ' big' : ''}"${id ? ` id="${id}"` : ''} style="--b1:${b1}%;--b2:${b2}%">`;
  if (v !== null && v > 0) h += `<i class="fill ${Z[zone]}" style="width:${x(v)}%"></i>`;
  [[0, b1, '★★★'], [b1, b2, '★★'], [b2, 100, '★']].forEach(([a, b, st], i) => h += `<i class="band${i === zone ? ' on' : ''}" style="left:${a}%;width:${b - a}%">${st}</i>`);
  return h + '</span>';
}
function starRanges() {   // the start card's labels, one per zone
  const { sw, P, P2 } = starCuts(), r = (a, b) => a >= b ? '' + b : a + '–' + b;
  return [(sw ? r(1, P) + ' ' + tr0('swipes') : '⚡ ' + r(0, P)), r(P + 1, P2), (P2 + 1) + '+'];
}
function updatePower() {   // the meter: the rating so far over the most for three stars, and the star bar filled with it
  if (L.par === undefined) return;
  const el = $('pw'); if (!el) return;
  const sw = strokeLevel();
  if (!sw && !Object.keys(L.tools).length) return;
  const counted = sw || fillN > .1, now = sw ? strokes : pc(power()), v = sw ? strokes : counted ? pc(scorePower()) : null, { P } = starCuts(), zone = v === null ? zoneOf(now) : zoneOf(v), counting = sw || (fillN > .1 && levelTime - lastFillT < .6);
  const key = [now, v, P, zone, counting, relaxedCap()].join();
  if (key === shownPower) return;
  shownPower = key;
  el.className = 'pw' + (counting ? ' live' : '');
  const nTools = Object.values(L.tools || {}).reduce((a, b) => a + (+b || 0), 0), most = sw ? Math.max(99, 2 * P) : Math.max(2 * P, pc(2 * Math.max(1, nTools)));   // the number gets a slot as wide as its largest value, so the icon never shifts
  el.innerHTML = `<b id="pwnum" class="${['ok', 'mid', 'hi'][sw ? zone : zoneOf(now)]}"><u style="min-width:${String(most).length}ch">${now}</u><i>/${P}</i></b>` + stripHTML(v, false, 'pwbar');   // tools: the number is the power right now, the bar the average while the ring fills (empty until ink arrives)
}
const isMixGoal = g => !!g.req && g.req.filter(r => r && r[0] > 0).length >= 2;   // a ring that wants two colours or more: only then is easy mix any use
const relaxedCap = () => (relaxed || easyNow()) && goals.some(g => g.req);
let lastBH = 0;
function oldRounds() { let a = []; try { a = JSON.parse(LS.getItem('eddy-rounds') || '[]'); const r1 = LS.getItem('eddy-round1'); if (r1) { a.unshift(r1); LS.setItem('eddy-rounds', JSON.stringify(a)); LS.removeItem('eddy-round1'); } } catch (e) {} return Array.isArray(a) ? a : []; }
function buildExport(m) {   // the feedback file: this round, then every earlier round, newest first
  const rs = oldRounds(), own = exportRound(m);
  return rs.length ? own + '\n' + rs.map((r, i) => `\n=== Earlier round ${rs.length - i} of ${rs.length} ===\n${r}`).reverse().join('\n') : own;
}
function hasFeedback() { return Object.values(stats).some(S => S && (S.plays || S.time)) || Object.keys(survey).length || Object.keys(ratings).length; }
function archiveRound() { if (!hasFeedback()) return; const a = oldRounds(); a.push(exportRound({ querySelector: () => null })); try { LS.setItem('eddy-rounds', JSON.stringify(a)); } catch (e) {} }
function freshStart() {   // play as new, like on a new phone; the feedback so far is kept quietly as an earlier round
  archiveRound(); let keep = null; try { keep = LS.getItem('eddy-rounds'); } catch (e) {}
  try { Object.keys(localStorage).filter(k => k.startsWith(NS)).forEach(k => localStorage.removeItem(k)); if (keep) LS.setItem('eddy-rounds', keep); LS.setItem('eddy-build', BUILD.split(' ').pop()); LS.setItem('eddy-build-t', BUILD.slice(0, 16)); } catch (e) {}
  location.reload();
}
function clearFeedback() {   // erase every result and answer, this round and the earlier ones; progress and settings stay
  stats = {}; survey = {}; ratings = {};
  try { ['eddy-rounds', 'eddy-round1', 'eddy5-stats', 'eddy-survey', 'eddy-ratings'].forEach(k => LS.removeItem(k)); } catch (e) {}
}
function exportRound(m) {
    const fmt = n => n >= 60 ? `${Math.floor(n / 60)}m${String(Math.round(n % 60)).padStart(2, '0')}` : `${Math.round(n)}s`;
    const lines = [`Build ${BUILD} · ${devLine()} · exported ${new Date().toLocaleString()}${CTRL_LAB && (inkOv !== null || fadeOv !== null) ? ` · ink per source ${inkOv ?? 'level'}, fading ${fadeOv ?? 'level'}` : ''}`, `Eddy results (${new Date().toISOString().slice(0, 10)}, screen ${cw}x${ch}@${dpr}x, graphics ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}, water ${PHYS[phys].name}${physPref === 'auto' ? ' (auto)' : ''} at ${stepHz} steps/s, screen ${screenHz} Hz${fpsCap ? ', ' + fpsCap + ' fps cap' : ''}${relaxed ? ', relaxed recipes' : ''}, look time glow ${Math.round(lookTime.glow / 60)}m / lines ${Math.round(lookTime.lines / 60)}m, colours now ${lookInk.join('+')} ${lookSoft ? 'soft' : 'bright'}, time ${Object.keys(lookTime).filter(k => k.includes('+') || k === 'soft' || k === 'bright').map(k => k + ' ' + Math.round(lookTime[k] / 60) + 'm').join(' / ')})`];
    CHAPTERS.forEach((C, ci) => C.levels.forEach((l, k) => {
      const S = stats[l.name]; if (!S || !S.plays) return;
      const fps = S.ftime > 0 ? Math.round(S.frames / S.ftime) : '-';
      const sc = l.flow && doneSet.has(l.name) ? 'done' : bestStars[l.name] ? `${'*'.repeat(bestStars[l.name])} ${l.zones && !Object.keys(l.tools || {}).length ? `${bestPower[l.name] ?? 0}/${l.par}` : `${pc(bestPower[l.name] ?? 0)}/${pc(l.par)}`}` : (doneSet.has(l.name) ? 'done' : 'not solved');
      lines.push(`${C.name} ${k + 1} ${l.title || l.name}: ${sc}, first fill ${S.first === null ? '-' : fmt(S.first)}, played ${fmt(S.time)}, opened ${S.plays}x, edits ${S.edits}${S.cuts ? `, drags cut off ${S.cuts}` : ''}, ${fps} fps${S.sol ? ' | solved with: ' + S.sol : S.last ? ' | left with: ' + S.last : ''}`);
      if (easySet.has(l.name)) lines[lines.length - 1] += ' (easy mix)';
      for (const r of S.skips || []) lines.push(`   ${r.dir === 'back' ? 'went back' : 'skipped'} ${new Date(r.at).toLocaleString()} after ${r.t}s${r.setup ? ' | set up: ' + r.setup : ''} | ${r.set}`);
      for (const r of S.runs || []) lines.push(`   solved ${new Date(r.at).toLocaleString()} in ${r.t}s, build ${r.build} | ${r.set} | ${r.perf}`);
      if (S.note && S.note.trim()) lines.push('   comment: ' + S.note.trim().replace(/\s*\n\s*/g, ' / '));
      if (S.tutT) lines.push('   steps: ' + Object.entries(S.tutT).map(([k, v]) => `${k} ${fmt(v)}`).join(', '));
    }));
    if (CTRL_LAB) {
      if (survey.name) lines.unshift('From: ' + survey.name);
      const g = survey.handGuess; lines.push('', `Hand: playing ${hand}${handSet ? ' (set by hand)' : ''}${g ? `, guessed ${g.hand} from ${g.n} strokes (bend ${g.bend}, side ${g.side})` : ', no guess'}`);
      lines.push(`Controls kept: ${survey.ctrl || ctrlPref}${survey.ctrlWhy ? ', why: ' + survey.ctrlWhy.trim() : ''}`);
      lines.push('Clear (1-5): ' + CHAPTERS.flatMap(C => C.levels).filter(l => (ratings[l.title || l.name] || {}).clear).map(l => `${l.title || l.name} ${ratings[l.title || l.name].clear}`).join(', '));
      lines.push('Levels liked (1-5): ' + CHAPTERS.flatMap(C => C.levels).filter(l => (ratings[l.title || l.name] || {}).like).map(l => `${l.title || l.name} ${ratings[l.title || l.name].like}`).join(', '));
      if (CTRL_LAB && survey.likert && Object.keys(survey.likert).length) lines.push('Liking (1-5): ' + Object.entries(survey.likert).map(([k, v]) => `${k} ${v}`).join(', '));
      if (survey.else) lines.push('Anything else: ' + survey.else.trim());
      if (survey.finalePref) lines.push('Finale liked better: ' + { tools: 'Everything (only tools)', both: 'Hands and Tools (tools and swiping)', same: 'no preference' }[survey.finalePref] + (survey.finaleWhy && survey.finaleWhy.trim() ? ' – ' + survey.finaleWhy.trim().replace(/\s*\n\s*/g, ' / ') : ''));
      if (survey.sentAt) lines.push('Sent from the game: ' + survey.sentAt);
      if (survey.fullGame) lines.push('Would play an improved full game (1-5): ' + survey.fullGame);
      if (survey.finalWords && survey.finalWords.trim()) lines.push('Final words: ' + survey.finalWords.trim().replace(/\s*\n\s*/g, ' / '));
      return lines.join('\n');
    }
    if (window.EDDY_LAB) {
      if (survey.name) lines.unshift('From: ' + survey.name);
      lines.push('', 'Ratings (liked / clear, 1-5):');
      CHAPTERS.forEach(C => { const r = ratings[C.name]; if (r) lines.push(`${C.name}: ${r.fun || '-'} / ${r.clear || '-'}`); });
      if (Object.keys(survey).length) {
        lines.push('', 'Last questions:');
        for (const [k, l] of SURVEY_LIKE) if (survey[k]) lines.push(`${l}: ${survey[k]}/5`);
        if (survey.top) lines.push('Liked most: ' + survey.top + (survey.low ? ', least: ' + survey.low : ''));
        if (survey.look) lines.push('Preferred look: ' + survey.look);
        if (survey.rim) lines.push('Preferred rings: ' + survey.rim);
        lines.push(`Colours at the end: ${lookInk.map(h => hueName(h) + ' ' + Math.round(h) + '°').join(' + ')}, contrast ${curveT ? (['low', 'mid', 'high'].find(curveIs) || 'own curve') : lookSoft ? 'low' : 'high'}, glow ${curveT ? curveT.glow.toFixed(2) : '-'} (preferred: ${survey.glowPref || '-'})` + (survey.colBad ? ', disliked: ' + survey.colBad.trim() : '') + (survey.colWhy ? ', why: ' + survey.colWhy.trim() : ''));
        if (survey.easy) lines.push('Easy mix switch: ' + survey.easy);
        if (survey.phone || survey.pc) lines.push(`Plays games on phone: ${survey.phone || '-'}, on computer/console: ${survey.pc || '-'}`);
        if (survey.more) lines.push('Would play a full game: ' + survey.more);
        if (survey.best) lines.push('Enjoyed most: ' + survey.best.trim());
        if (survey.worst) lines.push('Confusing/annoying: ' + survey.worst.trim());
      }
      const note = (m.querySelector('#lab-note') || {}).value; if (note) lines.push('', 'Note: ' + note.trim());
    }
    return lines.join('\n');
}
function renderTools() {
  const types = Object.keys(L.tools);
  if (!types.includes(curTool)) curTool = types[0] || 'pump';
  $('tools').innerHTML = types.map(k =>
    `<button class="tool ${k === curTool ? 'sel' : ''} ${left(k) ? '' : 'empty'}" data-k="${k}" aria-label="${NAMES[k]}s left">${ICON[k]}<b>${left(k)}</b></button>`).join('') +
    '';
  $('meter').innerHTML = L.par !== undefined && !L.nopar && (types.length || strokeLevel()) ? '<span id="pw" class="pw"></span>' : '';   // centred, apart from the tools, so changing numbers move nothing
  $('easyslot').innerHTML = window.EDDY_LAB && (!CTRL_LAB || L.easy) && (L.goals || []).some(isMixGoal) ? `<button id="easy" class="icon ${easyNow() ? 'on' : ''}" aria-label="Easy mix" aria-pressed="${easyNow()}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="9" cy="12" r="5.5"/><circle cx="15" cy="12" r="5.5"/></svg></button>` : '';   // next to undo: the two buttons that belong to playing
  if ($('easy')) $('easy').onclick = () => {
    if (easySet.has(L.name)) easySet.delete(L.name); else easySet.add(L.name);
    try { LS.setItem('eddy-easy', JSON.stringify([...easySet])); } catch (e) {}
    goals.forEach((g, i) => { const r = L.goals[i].req; if (r) g.req = [0, 1, 2].map(k => widen(r[k] || [0, 1])); });
    dropHint(easyNow() ? 'Easy mix: every band is much wider. One star at most.' : 'Exact mix again.', true); markHint('easy'); tutMark(easyNow() ? 'easyon' : 'easyoff'); Snd.tick(4, .6); renderTools(); };
  shownPower = ''; updatePower(); placeEasy();
  { const bh = $('bottom').offsetHeight; if (bh !== lastBH && cw > 1) { lastBH = bh; resize(); } }   // the tank keeps clear of the bottom bar when its height changes
  for (const b of $('tools').querySelectorAll('.tool')) b.onclick = () => { curTool = b.dataset.k; renderTools(); Snd.tick(4, .8); };
}
function renderHead() {
  const C = CHAPTERS[L.ch];
  $('title').innerHTML = `<small>${C.name} ${L.k + 1}</small>${L.title || L.name}`;   // title: a shown name that can differ from the name logs and progress are keyed by
  $('dots').innerHTML = C.levels.map(lv => `<i class="${doneSet.has(lv.name) ? 'done' : ''} ${lv === L ? 'cur' : ''}"></i>`).join('');
}
// chapter menu: tap the level title
let menuPage = 'home', lastExport = '';
function openMenu(page) {
  const m = $('menu');
  if (typeof page === 'string') menuPage = page;
  const nDone = LEVELS.filter(l => doneSet.has(l.name)).length;
  const home = `<section class="pg" data-pg="home"><div class="set">
      <button data-go="levels">Levels<span>${CHAPTERS[L.ch].name} · ${nDone}/${LEVELS.length} done</span></button>
      <button id="set-how">How to play<span>the basics</span></button>
      ${window.EDDY_LAB ? '<button data-go="feedback">Feedback<span>questions, send to Marius</span></button>' : '<button data-go="feedback">My results<span>copy to share</span></button>'}
      <button data-go="settings">Settings<span>look, sound, graphics, water detail</span></button>
      <button id="set-quit">Leave the game<span>your progress is saved</span></button>${CTRL_LAB ? '<button class="reset">Reset everything<span>start over, like on a new phone</span></button><button class="fbclear">Clear feedback<span>erase all results and answers, keep progress</span></button>' : ''}</div><div class="ver">Version ${VERSION} · build ${BUILD}</div></section>`;
  m.innerHTML = '<div class="mwrap">' + home + '<div class="pg" data-pg="levels"><button class="back">‹ Back</button>' + CHAPTERS.map((C, ci) => {
    const n = C.levels.filter(l => doneSet.has(l.name)).length;
    const head = window.EDDY_LAB && !C.custom ? '' : ci === 0 ? '<h2 class="area">Tinker<small>pumps, drains and recipes: think, try, refine</small></h2>' : C.area === 'flow' && CHAPTERS[ci - 1].area !== 'flow' ? '<h2 class="area">Flow<small>no tools, no par: swipe the water and play</small></h2>' : C.custom ? '<h2 class="area">Yours</h2>' : '';
    return head + `<section><h3>${C.name}<span>${n}/${C.levels.length}</span></h3><div class="lv">` +
      C.levels.map((l, k) => `<button data-i="${LEVELS.indexOf(l)}" class="${doneSet.has(l.name) ? 'done' : ''} ${l === L ? 'cur' : ''}" aria-label="${l.title || l.name}">${k + 1}${bestStars[l.name] && l.flow ? `<i>${starStr(3)}</i>` : ''}${bestStars[l.name] && !l.flow ? `<i>${starStr(bestStars[l.name])}</i><em>${l.zones && !Object.keys(l.tools).length ? (bestPower[l.name] ?? 0) : (bestPower[l.name] ?? 0).toFixed(1)}/${l.par}</em>` : ''}</button>`).join('') +
      '</div>' + (C.custom ? '<div class="set mine"><button id="ed-new">+ New level</button><button id="ed-imp">Import a level</button>' + (L.custom ? '<button id="ed-this">✎ Edit this level</button>' : '') + '</div>' : '') + '</section>';
  }).join('') + `</div>
    <section class="pg" data-pg="settings"><button class="back">‹ Back</button><h3>Settings</h3><div class="set">
      ${typeof LANG !== 'undefined' ? (() => { let st = null; try { st = localStorage.getItem('eddy-lang'); } catch (e) {} const cur = st === 'en' || st === 'de' ? st : 'auto';
        return `<div class="seg" id="set-lang"><span>Language</span>${[['auto', 'Automatic'], ['en', 'English'], ['de', 'Deutsch']].map(([v, n]) => `<button data-l="${v}" class="${v === cur ? 'on' : ''}">${n}</button>`).join('')}</div>`; })() : ''}
      ${CTRL_LAB ? `<button id="set-ctrl">Controls<span>${ctrlPref === 'detailed' ? 'Detailed' : 'Quick'}</span></button><button id="set-hand">Hand<span>${hand === 'left' ? 'Left' : 'Right'}</span></button>` : ''}
      <button id="set-look">Look<span>colours, glow, style</span></button>${CTRL_LAB ? '<button id="set-rim">Rings<span>how a ring shows its recipe</span></button>' : ''}
      <button id="set-snd" aria-pressed="${sndPref}">Sound<span>${sndPref ? 'on' : 'off'}</span></button>
      <button id="set-relax" aria-pressed="${relaxed}">Recipes<span>${relaxed ? 'relaxed, one star at most' : 'precise'}</span></button>
      <button id="set-q">Graphics<span>${qPref === 'auto' ? 'Auto · ' + TIERS[tier].name : TIERS[qPref].name}</span></button>
      <button id="set-phys">Water detail<span>${physPref === 'auto' ? 'Auto · ' + PHYS[phys].name : PHYS[physPref].name}</span></button>
      <button id="set-cap">Frame rate<span>${fpsPref ? fpsLabel(fpsPref) : fpsLabel(Math.round(screenHz / stepHz)) + ' (default)'}</span></button>
      <button id="set-fps" aria-pressed="${perfOn}">Show frame rate<span>${perfOn ? 'on' : 'off'}</span></button>
      ${window.EDDY_LAB && tuneOpen() ? '<button id="set-tune">Tuning<span>sliders, for testing</span></button>' : ''}
      <button id="set-move">Move my progress<span>to another phone</span></button>
      ${CTRL_LAB ? '' : '<button class="reset">Reset all progress</button>'}</div></section>
    <section class="pg" data-pg="tune"><button class="back">‹ Back</button><h3>Tuning</h3><div class="set">
      <button data-t="fps">Frames per second<span>${tune.fps === null ? 'auto' : tune.fps === 0 ? 'every refresh' : tune.fps + ' fps'}</span></button>
      <button data-t="steps">Water steps per second<span>${tune.steps ? tune.steps + ' steps' : 'auto · ' + stepHz}</span></button>
      <button data-t="grid">Water cell size<span>${tune.grid ? cellLabel(tune.grid) : 'auto · ' + cellLabel(CFG.SIM)}</span></button>
      <button data-t="solver">Water solver<span>${solverName(tune.solver ?? null)}</span></button>
      <button data-t="passes">Solver passes per step<span>${tune.passes || 'auto · ' + CFG.PRESSURE_IT}</span></button>
      <button id="set-q2">Graphics<span>${qPref === 'auto' ? 'Auto · ' + TIERS[tier].name : TIERS[qPref].name}</span></button>
      <button id="tune-reset">Back to automatic</button></div>
      <p class="note">Anything set here turns the automatic adjustment off. Turn on "Show frame rate" to see the live numbers.</p></section>
    <section class="pg" data-pg="feedback"><button class="back">‹ Back</button><h3>${window.EDDY_LAB ? 'Feedback' : 'My results'}</h3><div class="set">
      ${window.EDDY_LAB ? '<button id="set-survey">Last questions<span>a few, at the end</span></button><textarea id="lab-note" placeholder="Anything else? What was confusing, what did you love?"></textarea>' : ''}
      ${window.EDDY_LAB ? `<button id="set-send">${tr0('Send to Marius')}<span>${tr0('one tap, nothing else to do')}</span></button></div><details class="devx"><summary>${tr0('Only if sending did not work')}</summary><div class="set">` : ''}
      <button id="set-file">Save as a file<span>to send by mail or chat</span></button>
      <button id="set-export">${window.EDDY_LAB ? 'Copy my feedback<span>then send it to Marius</span>' : 'Copy my results<span>to paste into the chat</span>'}</button>
      </div>${window.EDDY_LAB ? '</details>' : ''}<textarea id="export" hidden readonly></textarea></section>` +
    '<button class="close" aria-label="Close">Close</button></div>';
  m.hidden = false;
  const show = p => { menuPage = p; m.querySelectorAll('.pg').forEach(e => e.hidden = e.dataset.pg !== p); m.scrollTop = 0;
    if (p === 'levels') { const c = m.querySelector('.lv .cur'); if (c) c.closest('section').scrollIntoView({ block: 'center' }); } };
  show(menuPage);
  m.querySelectorAll('[data-go]').forEach(b => b.onclick = () => show(b.dataset.go));
  m.querySelectorAll('.back').forEach(b => b.onclick = () => show('home'));
  for (const b of m.querySelectorAll('#set-lang button')) b.onclick = () => { if (b.classList.contains('on')) return; if (b.dataset.l === 'auto') { try { localStorage.removeItem('eddy-lang'); } catch (e) {} location.reload(); } else setLang(b.dataset.l); };
  m.querySelector('#set-snd').onclick = () => { $('snd').click(); openMenu(); };
  m.querySelector('#set-quit').onclick = () => {   // a web page cannot close itself, so: leave full screen, try to close, else say how
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
    try { window.close(); } catch (e) {}
    m.hidden = true;
    setTimeout(() => startSpot([{ title: 'Bye for now', text: 'Your progress is saved, so you can simply close this now: the <b>back</b> gesture, the <b>home</b> button, or swipe up. Next time you open the link, you continue where you left off.', go: 'OK' }]), 300);
  };
  m.querySelector('#set-how').onclick = () => { if (CTRL_LAB) { openHelp(); return; }
    m.innerHTML = '<div class="mwrap how"><h3>How to play</h3>' + Object.entries(TEACH).filter(([k]) => k !== 'lock').flatMap(([, v]) => v).map(c => `<h4>${c[0]}</h4><p>${c[1]}</p>`).join('') +
      '<button class="close" aria-label="Close">Close</button></div>';
    m.querySelector('.close').onclick = () => { m.hidden = true; };
  };
  m.querySelector('#ed-new').onclick = () => { m.hidden = true; newLevel(); };
  m.querySelector('#ed-imp').onclick = () => importLevel();
  if (m.querySelector('#ed-this')) m.querySelector('#ed-this').onclick = () => { m.hidden = true; editLevel(li); };
  m.querySelector('#set-move').onclick = () => {   // progress, settings and your levels in one copyable code
    const data = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith(NS + 'eddy')) data[k.slice(NS.length)] = localStorage.getItem(k); }
    const code = 'EDDYSAVE1:' + btoa(unescape(encodeURIComponent(JSON.stringify(data))));
    try { navigator.clipboard.writeText(code); } catch (e) {}
    m.innerHTML = `<div class="mwrap"><h3>Move my progress</h3><p class="note">This code holds your stars, settings and your own levels. It is copied. Paste it into Eddy on the other phone or in the app, under Move my progress.</p>
      <textarea readonly id="mv-out">${code}</textarea><p class="note">Or paste a code from elsewhere here. It replaces the progress on this device.</p>
      <textarea id="mv-in"></textarea><div class="set"><button id="mv-go">Load this progress</button></div><button class="close">Close</button></div>`;
    m.querySelector('#mv-out').onclick = e => e.target.select();
    m.querySelector('.close').onclick = () => { m.hidden = true; };
    m.querySelector('#mv-go').onclick = () => {
      try {
        const d = JSON.parse(decodeURIComponent(escape(atob(m.querySelector('#mv-in').value.trim().replace(/^EDDYSAVE1:/, '')))));
        if (!d || typeof d !== 'object' || !Object.keys(d).every(k => /^eddy/.test(k))) throw 0;
        if (!confirm('Replace the progress on this device?')) return;
        Object.keys(d).forEach(k => LS.setItem(k, d[k])); location.reload();
      } catch (e) { m.querySelector('#mv-go').textContent = 'That code did not work. Copy all of it and try again.'; }
    };
  };
  m.querySelector('#set-relax').onclick = () => { relaxed = !relaxed; try { LS.setItem('eddy-relaxed', relaxed ? '1' : '0'); } catch (e) {} m.hidden = true; loadLevel(li); dropHint(relaxed ? 'Relaxed recipes: every band is 10% wider on both sides.' : 'Precise recipes.', true); };
  if (m.querySelector('#set-survey')) m.querySelector('#set-survey').onclick = () => openSurvey();
  if (CTRL_LAB) {
    m.querySelector('#set-ctrl').onclick = e => { ctrlPref = ctrlPref === 'detailed' ? 'quick' : 'detailed'; survey.ctrl = ctrlPref; saveSurvey(); sel = null; try { LS.setItem('eddy-ctrl', ctrlPref); } catch (x) {} e.currentTarget.querySelector('span').textContent = tr0(ctrlPref === 'detailed' ? 'Detailed' : 'Quick'); };
    m.querySelector('#set-hand').onclick = e => { hand = hand === 'left' ? 'right' : 'left'; handSet = true; try { LS.setItem('eddy-hand', hand); } catch (x) {} e.currentTarget.querySelector('span').textContent = tr0(hand === 'left' ? 'Left' : 'Right'); };
  }
  if (m.querySelector('#set-rim')) m.querySelector('#set-rim').onclick = () => { m.hidden = true; document.body.classList.remove('menu-open'); openRim(); };
  m.querySelector('#set-look').onclick = () => { m.hidden = true; document.body.classList.remove('menu-open'); $('lookp').hidden = false; $('lookb').classList.add('on'); renderLookPanel(); };
  m.querySelector('#set-fps').onclick = () => { setPerf(!perfOn); openMenu(); };
  if (m.querySelector('#set-tune')) m.querySelector('#set-tune').onclick = () => { m.hidden = true; toggleTune(true); };
  m.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
    const k = b.dataset.t, L2 = TUNE[k], i = L2.indexOf(tune[k] ?? null); tune[k] = L2[(i + 1) % L2.length];
    try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {} applyTune(); if (k === 'solver') { solverLook(); waterReset(); } perfT = perfN = 0; openMenu(); });
  m.querySelector('#tune-reset').onclick = () => { tune = { fps: null, steps: null, grid: null, passes: null }; try { LS.setItem('eddy-tune', '{}'); } catch (e) {} qPref = 'auto'; try { LS.setItem('eddy-q', 'auto'); } catch (e) {} applyTier(autoTier, true); applyTune(); openMenu(); };
  m.querySelector('#set-q2').onclick = () => m.querySelector('#set-q').click();
  m.querySelector('#set-phys').onclick = () => {   // Auto -> Full -> Light -> Lighter -> Auto
    physPref = physPref === 'auto' ? 0 : physPref >= PHYS.length - 1 ? 'auto' : physPref + 1;
    if (physPref === 'auto') autoPhys = 0;
    try { LS.setItem('eddy-phys', physPref); } catch (e) {}
    perfT = perfN = 0; applyPhys(physPref === 'auto' ? autoPhys : physPref); openMenu(); };
  m.querySelector('#set-q').onclick = () => {   // Auto -> High -> Medium -> Low -> Lowest -> Auto
    qPref = qPref === 'auto' ? 0 : qPref >= TIERS.length - 1 ? 'auto' : qPref + 1;
    if (qPref === 'auto') autoTier = 0;
    try { LS.setItem('eddy-q', qPref); LS.setItem('eddy-q-auto', autoTier); } catch (e) {}
    perfT = perfN = 0; applyTier(qPref === 'auto' ? autoTier : qPref, true); openMenu(); };
  m.querySelector('#set-cap').onclick = () => { const ks = [0, ...frameDivs().filter(k => k !== Math.round(screenHz / stepHz))], i = ks.indexOf(fpsPref); fpsPref = ks[(i + 1) % ks.length]; try { LS.setItem('eddy-fdiv', fpsPref); } catch (e) {} tierSettings(tier); perfT = perfN = 0; openMenu(); };
  bindExport(m);
  const rb = m.querySelector('.reset'), fb = m.querySelector('.fbclear');
  if (rb) rb.onclick = () => {   // two taps, so it can't happen by accident
    if (!rb.dataset.armed) { rb.dataset.armed = 1; rb.textContent = tr0('Tap again to start over: progress, stars and settings'); return; }
    freshStart();
  };
  if (fb) fb.onclick = () => {
    if (!fb.dataset.armed) { fb.dataset.armed = 1; fb.textContent = tr0('Tap again to erase all results and answers, also from earlier rounds'); return; }
    clearFeedback(); delete fb.dataset.armed; fb.innerHTML = tr0('Feedback cleared') + '<span>' + tr0('your progress is kept') + '</span>';
  };
  for (const b of m.querySelectorAll('.lv button')) b.onclick = () => { m.hidden = true; loadLevel(+b.dataset.i); };
  m.querySelector('.close').onclick = () => { m.hidden = true; };
  m.onclick = e => { if (e.target === m) m.hidden = true; };
  Snd.tick(4, .6);
}
let hintTimer;
let doneHint = '', lastFillT = -9;
const restHint = () => done ? doneHint || 'Filled. Stay as long as you like.' : '';
const dropHint = () => {};   // messages that said what the screen already shows
function setHint(h, temp) {   // no info line any more: a short message that still matters shows in the pill under the top row; results and standing text are dropped
  if (h && temp) flashNote(h);
}
let lvFT = [], lvTouch = [], lvSteps0 = 0, lastPtrT = 0;
function loadLevel(i) {
  lvFT = []; lvTouch = []; lvSteps0 = stepCount;
  if (typeof L !== 'undefined' && L && L.name && !done && (tools.length || strokes)) { st0().last = setupStr(); saveStats(); }
  if (ED) { ED = null; document.body.classList.remove('editing'); renderEd(); }
  if (L && stats[L.name]) saveStats();
  const tutKeepL = typeof L !== 'undefined' ? L : null;
  li = (i + LEVELS.length) % LEVELS.length;
  if (CTRL_LAB) { helpReach = Math.max(helpReach, li); try { localStorage.setItem(NS + 'eddy-helpreach', helpReach); } catch (e) {} }
  mStale = !!mFence;
  L = LEVELS[li];
  H = L.h || 20; VW = L.w || 10; setInks(L);
  tools = (L.pre || []).map(t => ({ showP: 0, ...t })); done = false; levelTime = 0; doneHint = ''; fillW = 0; fillN = 0; strokes = 0;
  resetMechanics();
  if (L.goals) st0().plays++;
  goals = (L.goals || []).map(g => ({ ...g, req: g.req ? [0, 1, 2].map(k => widen(g.req[k] || [0, 1])) : null, own: relInks(g.req),
    avg: null, fill: 0, done: false, bloom: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, glow: 0, voice: 0, wasIn: false }));
  if (!(L === tutKeepL && L.tutAtEnd) || labFresh) { tutDone = new Set(); tutT = {}; tutC = {}; }   // restarting a scored lesson keeps its ticked steps (not the Lab's full restart)
  if (levelSeenOf !== L.name) { levelSeen = new Set(); levelSeenOf = L.name; }
  labFresh = false;
  if (L.tut) easySet.delete(L.name);
  if ($('rimp') && !L.rimpick) $('rimp').hidden = true;
  lastFillT = -9; edits0 = st0().edits; sel = null; tutAcc = {}; editMark = null; midHold = midShown = false; tutSpotDone = new Set(); tutNote = null; zonesOff = false; pz = null; strLinger = null; $('done').classList.remove('locked'); setTimeout(renderTut, 0);
  if (window.EDDY_LAB && !L.tut && (!(L.goals || []).length || L.showcase)) setTimeout(() => { if (!(L.goals || []).length || L.showcase) { $('done').textContent = lastLab() ? 'finish ›' : 'next ›'; $('done').classList.add('show'); } }, 1500);   // sandboxes have nothing to fill: show the way on
  $('done').classList.remove('show'); $('lvnote').classList.remove('show'); $('noteb').classList.remove('on'); $('lvnote').blur && $('lvnote').blur();
  setHint('');
  renderHead();
  try { LS.setItem('eddy5-level', li); LS.setItem('eddy-level-name', L.name); } catch (e) {}
  if (cw > 1) {
    if (pendingTier !== null) { tierSettings(pendingTier); pendingTier = null; }
    buildSim(); simReady = true;
    cam.s = 0; camUser = false; resize();
    cam.s = cam.fit * startZoom();
    cam.x = L.camX !== undefined ? L.camX : VW / 2; cam.y = L.camY !== undefined ? L.camY : H / 2;
    clampCam(); applyKeptCam();
  }
  renderTools();
  maybeTeach();
  Snd.bell(2, .5);
}
function goalDone(g) {
  g.done = true; g.fill = 1; g.bloom = 2.2;
  [0, 2, 4].forEach((n, k) => Snd.pluck(n + 2, .7, k * .14));
  openGatesFor(goals.indexOf(g));
  if (goals.every(q => q.done) && allLit() && (tutAll() || L.tutAtEnd)) complete();
  if (L.tut) tutMark('fill');
}
function hitchStr() {   // frames that took clearly longer than usual, split by whether a finger was on the screen
  const f = lvFT.slice().sort((a, b) => a - b); if (!f.length) return '';
  const lim = f[Math.floor(f.length / 2)] * 1.4; let tN = 0, tH = 0, oN = 0, oH = 0;
  lvFT.forEach((v, i) => { if (lvTouch[i]) { tN++; if (v > lim) tH++; } else { oN++; if (v > lim) oH++; } });
  const pc = (h, n) => n ? (100 * h / n).toFixed(1) + '%' : '-';
  return `, hitches touching ${tH}/${tN} (${pc(tH, tN)}), not touching ${oH}/${oN} (${pc(oH, oN)})`;
}
function complete() {
  st0().sol = setupStr(); delete st0().last; if (L.tut) st0().tutT = { ...tutT };
  { const f = lvFT.slice().sort((a, b) => a - b), n = f.length, mean = n ? f.reduce((a, b) => a + b, 0) / n : 0;
    const run = { at: new Date().toISOString(), t: Math.round(levelTime), build: BUILD, set: setSnap(),
      perf: n ? `mean ${mean.toFixed(1)} ms, slowest 1% ${f[Math.min(n - 1, Math.floor(n * .99))].toFixed(1)} ms, slowest ${f[n - 1].toFixed(0)} ms, water ${(levelTime > 0 ? (stepCount - lvSteps0) / levelTime : 0).toFixed(0)} steps/s` + hitchStr() : '' };
    const S = st0(); S.runs = (S.runs || []).slice(-4); S.runs.push(run); }
  saveStats();
  for (const k of shownHints) markHint(k);
  done = true;
  for (const q of goals) q.bloom = 2.2;
  { const S = st0(); if (S.first === null) S.first = Math.round(levelTime); saveStats(); }
  doneSet.add(L.name);
  try { LS.setItem('eddy5-done', JSON.stringify([...doneSet])); } catch (e) {}
  renderHead();
  try { navigator.vibrate && navigator.vibrate([18, 60, 28]); } catch (e) {}
  const pw = scoreNow();
  if (L.custom && L.par === undefined && (Object.keys(L.tools || {}).length || strokeLevel())) { L.par = strokeLevel() ? pw : Math.round(pw * 10) / 10; saveCustom(); }
  const st = starsFor(pw);
  if (L.par !== undefined && !L.nopar && (Object.keys(L.tools).length || strokeLevel())) {
    bestStars[L.name] = Math.max(bestStars[L.name] || 0, st);
    bestPower[L.name] = Math.min(bestPower[L.name] ?? 99, pw);
    try { LS.setItem('eddy5-stars', JSON.stringify(bestStars)); LS.setItem('eddy5-power', JSON.stringify(bestPower)); } catch (e) {}
    doneHint = strokeLevel() ? `${starStr(st)}  ${pw} swipes, par ${L.par}${st < 3 ? '. Fewer swipes earn more stars.' : '.'}`
      : `${starStr(st)}  power ${pc(pw)}, par ${pc(L.par)}${st < 3 ? '. Less power earns more stars.' : '.'}`; setHint(doneHint);
    const cards = [];
    if (st < 3 && !seen.has('redo') && !L.tut) { markSeen('redo');   /* not in a lesson: its own focus ring already says what to do (Marius, 3 Dec); it comes in the first normal level below three stars */ cards.push({ el: 'wash', title: 'Go for three stars', text: 'Hold <b>↺</b> to start the level over and try again. A short tap only takes back your last change.' }); }   // the first level below three stars: how to have another go
    if (st < 3 && !strokeLevel() && !L.tut) {   // the first few times: point at the meter and say what to change (testers kept every pump at full strength)
      const k = ['starhint1', 'starhint2', 'starhint3'].find(x => !seen.has(x));
      if (k) { markSeen(k); cards.push({ el: 'pw', title: 'More stars', text: (typeof tr === 'function' ? tr : x => x)(`More stars with less power: three stars need ${pc(L.par)} or less, you used ${pc(pw)}. ${CTRL_LAB ? 'Only the power <b>while the ring fills</b> counts. Full strength until the ink arrives costs nothing; turn your tools <b>down</b> once it starts to fill.' : 'A pump whose <b>dot is pulled out all the way</b> costs the most. Drag the dot <b>closer to the pump</b> for a weaker, cheaper one.'}`) }); }
    }
    if (cards.length) setTimeout(() => { if (done && !spotOn) startSpot(cards); }, 1400);
    $('done').textContent = `${starStr(st)} · next ›`;
    if (L.tutAtEnd) tutEnd(pw, st); else if (L.tut) $('done').classList.toggle('locked', !tutAll());
  } else if (L.tut) {   // a tutorial: done is done, no stars
    $('done').classList.remove('locked'); $('done').textContent = 'next ›'; doneHint = 'All steps done. Play on, or go to the next lesson.'; setHint(doneHint);
    if (L.k === 0 && L.tut.some(s => s.k === 'long')) { const g = handGuess(); if (g) { survey.handGuess = g; saveSurvey(); if (!handSet) { hand = g.hand; try { LS.setItem('eddy-hand', hand); } catch (e) {} }
      setTimeout(() => { startSpot([{ title: 'Your hand', text: tr0('Which hand do you play with? The controls are laid out for it. It looks like your <b>' + (hand === 'left' ? 'left' : 'right') + '</b> hand.') + `<div class="handpick"><button data-h="left">${tr0('Left')}</button><button data-h="right">${tr0('Right')}</button></div>` }]);
        const pick = () => { for (const b of document.querySelectorAll('#spot .handpick button')) b.classList.toggle('on', b.dataset.h === hand); };
        for (const b of document.querySelectorAll('#spot .handpick button')) b.onclick = e => { e.stopPropagation(); hand = b.dataset.h; handSet = true; survey.handPicked = hand; saveSurvey(); try { LS.setItem('eddy-hand', hand); } catch (x) {} Snd.tick(5, .5); pick(); };
        pick(); }, 900); } }
  } else if (L.flow || L.nopar) {   // flow levels and early levels: getting there is the whole point
    bestStars[L.name] = 3; try { LS.setItem('eddy5-stars', JSON.stringify(bestStars)); } catch (e) {}
    doneHint = '★★★  Filled. Stay as long as you like.'; setHint(doneHint); $('done').textContent = '★★★ · next ›';
  } else { setHint('Filled. Stay as long as you like.'); $('done').textContent = 'All filled · next ›'; }
  [0, 2, 4, 5, 7, 8].forEach((n, k) => Snd.pluck(n, .9 - k * .08, .4 + k * .16));
  setTimeout(() => { if (!done) return; $('done').classList.add('show'); }, 1600);   // the comment box lives in the rating card after the level
  if (lastLab()) $('done').textContent = $('done').textContent.replace('next ›', 'finish ›');
}
const lastLab = () => !!window.EDDY_LAB && !GAME && (CHAPTERS.some(C => C.levels.some(l => l.fin)) ? !!L.fin : L.ch === CHAPTERS.length - 2 && L.k === CHAPTERS[L.ch].levels.length - 1);   // the test ends at the level marked fin; the game goes on after it
// sampler feedback: the closing questions
let survey = {};
try { survey = JSON.parse(LS.getItem('eddy-survey') || '{}'); } catch (e) {}
const saveSurvey = () => { try { LS.setItem("eddy-survey", JSON.stringify(survey)); } catch (e) {} };
const SURVEY_LIKE = [['stroke', 'Swiping the water by hand'], ['pumps', 'Placing and aiming pumps'], ['drains', 'Drains'], ['recipes', 'Mixing exact recipes'], ['moving', 'Moving shapes'], ['weather', 'Changing currents'], ['weight', 'Heavy and light ink (grains and bubbles)'], ['gates', 'Gates'], ['filters', 'Filters and paint'], ['portals', 'Portals'], ['lanterns', 'Lanterns and mist'], ['runout', 'Sources that run out, thick water']];
// every menu page gets a close button at the top right, not only the one at the very bottom
new MutationObserver(() => { const m = $('menu'), w = m.querySelector('.mwrap'), c = m.querySelector('.close'); if (!w || !c || w.querySelector('.mx')) return;
  const x = document.createElement('button'); x.className = 'mx'; x.setAttribute('aria-label', 'Close'); x.textContent = '✕'; x.onclick = () => c.click(); w.prepend(x); }).observe($('menu'), { childList: true });
function openSurvey() {
  if (CTRL_LAB) {
    const m = $('menu'); m.hidden = false;
    const LIK = [['Controls', ['Swiping', 'Drains', 'Pumps', 'Quick controls']], ['Rings', ['Plain rings', 'Coloured rings', 'Mixed rings', 'Linked rings']],
      ['Things in the levels', ['Moving parts', 'Thick water', 'Currents', 'Heavy and light ink', 'Paint (ink changes colour)', 'Gates', 'Portals', 'Lanterns']]];
    survey.likert = survey.likert || {};
    const lik = LIK.map(([h, items]) => `<p class="note"><b>${tr0(h)}</b></p>` + items.map(it => `<div class="lk"><span>${tr0(it)}</span>${likert(it, survey.likert[it], '', '', true)}</div>`).join('')).join('');
    m.innerHTML = `<div class="mwrap survey"><h3>Last questions</h3><p class="note">Your first name or a nickname</p><input id="sv-name" value="${survey.name || ''}">
      <p class="note">${tr0('How much did you like each of these?')}</p><div class="lk lkhead"><span></span><div class="likends sm"><span>${tr0('not at all')}</span><span>${tr0('very much')}</span></div></div>${lik}
      <p class="note">Anything else? What was confusing, what felt good?</p><textarea id="sv-else">${survey.else || ''}</textarea>
      <div class="set"><button id="sv-done">${tr0('Done')}</button></div><button class="close">Close</button></div>`;
    const save = () => { survey.name = m.querySelector('#sv-name').value; survey.else = m.querySelector('#sv-else').value; saveSurvey(); };
    bindLikert(m, (k, n) => { survey.likert[k] = n; saveSurvey(); });
    m.querySelector('.close').onclick = () => { save(); m.hidden = true; if (L.fin && LEVELS[li + 1] && !LEVELS[li + 1].custom) loadLevel(li + 1); };   // after the test, the game goes on
    m.querySelector('#sv-done').onclick = () => { survey.done = new Date().toISOString(); save(); m.hidden = true; askFinal(); };
    return;
  }
  const m = $('menu'); m.hidden = false;
  const rate = (k, lab) => `<p class="note">${lab}</p><div class="rate" data-k="${k}">${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" class="${(survey[k] || 0) >= n ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  m.innerHTML = `<div class="mwrap survey"><h3>Last questions</h3><p class="note">Your first name or a nickname</p><input id="sv-name" value="${survey.name || ''}"><p class="note">How much do you like… (1 not at all, 5 a lot)</p>
    ${SURVEY_LIKE.map(([k, l]) => rate(k, l)).join('')}
    <p class="note">Which chapter did you like <b>most</b>?</p>
    <div class="pick" data-k="top">${CHAPTERS.filter(C => !C.custom).map(C => `<button data-v="${C.name}" class="${survey.top === C.name ? 'on' : ''}">${C.name}</button>`).join('')}</div>
    <p class="note">And which did you like <b>least</b>?</p>
    <div class="pick" data-k="low">${CHAPTERS.filter(C => !C.custom).map(C => `<button data-v="${C.name}" class="${survey.low === C.name ? 'on' : ''}">${C.name}</button>`).join('')}</div>
    <p class="note">The "easy mix" switch on recipe levels (wider bands, one star at most): did it help?</p>
    <div class="rate" data-k="easy">${['helped', 'did not need it', 'did not notice it'].map(v => `<button data-v="${v}" class="${survey.easy === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="note">Which style did you like better, glow or lines?</p>
    <div class="rate" data-k="look">${['glow', 'lines', 'no preference'].map(v => `<button data-v="${v}" class="${survey.look === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    ${window.EDDY_LAB ? `<p class="note">Colours: set the look button to the colours you like best (they are saved with your answers). Was there a colour you did not like?</p><textarea id="sv-colbad">${survey.colBad || ''}</textarea>
    <p class="note">Which contrast did you like better?</p>
    <div class="rate" data-k="glowPref">${['High', 'Low', 'no preference'].map(v => `<button data-v="${v}" class="${survey.glowPref === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="note">Why?</p><textarea id="sv-colwhy">${survey.colWhy || ''}</textarea>` : ''}
    <p class="note">How often do you play games on your phone?</p>
    <div class="rate" data-k="phone">${['rarely', 'sometimes', 'a lot'].map(v => `<button data-v="${v}" class="${survey.phone === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="note">And on a computer or console?</p>
    <div class="rate" data-k="pc">${['rarely', 'sometimes', 'a lot'].map(v => `<button data-v="${v}" class="${survey.pc === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="note">Would you play a full game of this, with many more levels?</p>
    <div class="rate" data-k="more">${['no', 'maybe', 'yes'].map(v => `<button data-v="${v}" class="${survey.more === v ? 'on' : ''}">${v}</button>`).join('')}</div>
    <p class="note">What did you enjoy most?</p><textarea id="sv-best">${survey.best || ''}</textarea>
    <p class="note">What was confusing, boring or annoying?</p><textarea id="sv-worst">${survey.worst || ''}</textarea>
    <div class="set"><button id="sv-done">Save and copy my feedback<span>then send it to Marius</span></button></div><button class="close">Close</button></div>`;
  for (const b of m.querySelectorAll('.pick button')) b.onclick = () => {
    const k = b.parentNode.dataset.k; survey[k] = b.dataset.v; for (const x of b.parentNode.children) x.classList.toggle('on', x === b); };
  for (const b of m.querySelectorAll('.rate button')) b.onclick = () => {
    const k = b.parentNode.dataset.k; survey[k] = b.dataset.v || +b.dataset.n;
    for (const x of b.parentNode.children) x.classList.toggle('on', x.dataset.v ? x.dataset.v === survey[k] : +x.dataset.n <= survey[k]);
  };
  const save = () => { survey.name = m.querySelector('#sv-name').value; survey.best = m.querySelector('#sv-best').value; survey.worst = m.querySelector('#sv-worst').value; { const cw = m.querySelector('#sv-colwhy'); if (cw) survey.colWhy = cw.value; const cb = m.querySelector('#sv-colbad'); if (cb) survey.colBad = cb.value; } try { LS.setItem('eddy-survey', JSON.stringify(survey)); } catch (e) {} };
  m.querySelector('.close').onclick = () => { save(); m.hidden = true; };
  m.querySelector('#sv-done').onclick = () => { survey.done = new Date().toISOString(); save(); refreshTuneLock(); openMenu('feedback'); setTimeout(() => { const x = $('menu').querySelector('#set-export'); if (x) x.click(); }, 50); };
}
// sampler feedback: two quick ratings at the end of each chapter
let ratings = {};
try { ratings = JSON.parse(LS.getItem('eddy-ratings') || '{}'); } catch (e) {}
function askRating(name, then) {
  const el = $('teach'), r = { fun: 0, clear: 0 };
  const row = (k, lab) => `<p>${lab}</p>` + (k === 'fun' ? likert(k, 0, 'not at all', 'loved it') : likert(k, 0, 'lost', 'obvious'));
  el.querySelector('h3').textContent = `${name}: how was it?`;
  el.querySelector('.tx').innerHTML = row('fun', tr0('Did you like this mechanic?')) + row('clear', tr0('Clear what to do?'));
  const ok = el.querySelector('.card > button'); ok.textContent = tr0('Skip');
  bindLikert(el, (k, n) => { r[k] = n; ok.textContent = tr0(r.fun && r.clear ? 'Done' : 'Skip'); });
  ok.onclick = () => {
    if (r.fun || r.clear) { ratings[name] = r; try { LS.setItem('eddy-ratings', JSON.stringify(ratings)); } catch (e) {} }
    el.hidden = true; ok.onclick = () => { Snd.tick(4, .5); showTeach(); };
    if (then) then();
  };
  el.hidden = false;
}
// leaving an unsolved level is recorded (when, how long, what was set up); skipping the Lab's last level leads to the closing questions
function noteLeave(dir) {
  if (!L || !L.goals || done || ED || levelTime < 3) return;   // just flipping through doesn't count
  const S = st0(); S.skips = (S.skips || []).slice(-4);
  S.skips.push({ at: new Date().toISOString(), t: Math.round(levelTime), dir, setup: setupStr(), set: setSnap() }); saveStats();
}
$('prev').onclick = () => { noteLeave('back'); loadLevel(li - 1); };
$('next').onclick = () => {
  noteLeave('skip');
  if (lastLab()) { const C = CHAPTERS[L.ch]; if (!CTRL_LAB && !ratings[C.name]) askRating(C.name, openSurvey); else if (CTRL_LAB) askFinalePref(openSurvey); else openSurvey(); return; }
  loadLevel(li + 1);
};
$('done').onclick = () => {   // the Lab asks about a chapter when you leave it, and ends with the closing questions instead of wrapping around
  if ($('done').classList.contains('locked')) { const el = $('tutl'); el.classList.remove('nudge'); void el.offsetWidth; el.classList.add('nudge'); setHint('Do each step in the list once, then go on.', true); return; }
  if (CTRL_LAB) { const fin = lastLab(), go = () => fin ? askFinalePref(openSurvey) : loadLevel(li + 1), name = L.title || L.name;
    const after = () => L.choose ? chooseControls(go) : go(); if (GAME) after(); else if (L.tut && !ratings[name]) askClear(name, after); else if (!ratings[name]) askLevel(name, after, !L.play); else after(); return; }   // every level gets its card: rating plus comment
  const C = CHAPTERS[L.ch], fin = lastLab(), go = () => fin ? openSurvey() : loadLevel(li + 1);
  if (window.EDDY_LAB && !C.custom && L.k === C.levels.length - 1 && !ratings[C.name]) askRating(C.name, go); else go();
};
$('lvnote').oninput = e => { st0().note = e.target.value; saveStats(); };   // per-level comment, Lab only
// the round-arrow button: tap = undo the last change, hold = start the level over
let undoStack = [], washT = null;
const snapState = () => JSON.stringify({ t: tools.map(({ showP, pTick, aTick, ...r }) => r), g: (L.obs || []).map(o => gateOpen.has(o) ? 1 : 0) });
function undo() {
  const s0 = undoStack.pop();
  if (!s0) { setHint('Nothing to undo. Hold the button to restart.', true); return; }
  const o = JSON.parse(s0); tools = o.t; gateOpen.clear(); (L.obs || []).forEach((ob, i) => { if (o.g[i]) gateOpen.add(ob); });
  buildMask(maskCanvas.width, maskCanvas.height); renderTools(); Snd.tick(2, .6); st0().edits++; markHint('undo'); sel = null; tutMark('undo');
}
$('wash').onpointerdown = e => { e.preventDefault(); clearTimeout(washT); washT = setTimeout(() => { washT = null; Snd.tick(5, .5); askRestart(); }, 650); };
$('wash').onpointerup = () => { if (washT) { clearTimeout(washT); washT = null; undo(); } };
$('wash').onpointerleave = () => { clearTimeout(washT); washT = null; };
$('wash').setAttribute('aria-label', 'Undo, hold to restart');
let zenSeen = false;
const ZEN_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/><path d="M4 4l16 16"/></svg>';
const ZEN_OFF = $('zen').innerHTML;
const zenOn = () => document.body.classList.contains('zen2');
function setZen(on) {   // eye mode: only the water and the ink; every control, ring, tool and note hidden, the eye stays faintly to bring them back (Marius, 3 Dec)
  document.body.classList.toggle('zen2', on);
 $('zen').innerHTML = on ? ZEN_ON : ZEN_OFF; $('zen').setAttribute('aria-pressed', on);
  if (on) tutMark('zen');   // hiding them once is the step
  renderTut();
}
$('zen').hidden = !window.EDDY_LAB; $('zen').onclick = () => { setZen(!zenOn()); Snd.tick(zenOn() ? 2 : 6, .4); };
// iPhone and iPad: only an app added from Safari's Share menu runs full screen
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IOS_APP = IOS && (navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches);
const IOS_SAFARI = IOS && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\//.test(navigator.userAgent);
const iosCard = () => IOS_SAFARI
  ? { title: 'Full screen on iPhone', text: 'Tap the <b>Share</b> button (the square with the arrow), then <b>Add to Home Screen</b>. Open Eddy from your Home Screen: it fills the whole screen like an app. Best do it now: the app keeps its own progress.' }
  : { title: 'Open this in Safari', text: 'On iPhone, only <b>Safari</b> can add Eddy to your Home Screen, and only then does it run full screen. Copy this page\'s address, open it in Safari, then tap <b>Share</b> › <b>Add to Home Screen</b>.' };
// Android: Chrome can install the page as an app, which then always opens full screen
const ANDROID = /Android/.test(navigator.userAgent);
const ANDROID_CHROME = ANDROID && /Chrome\//.test(navigator.userAgent) && !/SamsungBrowser|Firefox|EdgA|OPR|YaBrowser|wv\)/.test(navigator.userAgent);
const IS_APP = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)').matches;
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; });   // keep Chrome's offer for our own button
addEventListener('appinstalled', () => { installEvt = null; });
const installCard = () => installEvt
  ? { title: 'Eddy as an app', text: 'Install Eddy as an app: it then always opens <b>full screen</b>, right from your home screen.<br><button class="inst">Install</button>' }
  : ANDROID_CHROME
  ? { title: 'Eddy as an app', text: 'Chrome can install Eddy as an app: menu <b>⋮</b> › <b>Install app</b> (or <b>Add to Home screen</b>). It then always opens <b>full screen</b>.' }
  : { title: 'Eddy as an app', text: 'Open Eddy in <b>Chrome</b> to install it as an app: menu <b>⋮</b> › <b>Install app</b>. It then always opens <b>full screen</b>.' };
function bindInstall() { setTimeout(() => { const b = document.querySelector('#spot .inst'); if (b && installEvt) b.onclick = async () => { const e = installEvt; installEvt = null; try { await e.prompt(); } catch (x) {} }; }, 60); }
// full screen where the browser allows it (not inside a sandboxed frame); hidden when already running as an installed app
{
  const fsOk = document.fullscreenEnabled && !matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
  $('fs').hidden = !fsOk && !(IOS && !IOS_APP);
  $('fs').onclick = async () => {
    const done = () => tutMark('fs');   // the optional last step of the first lesson: whatever happens next, it counts
    if (IOS) { startSpot([iosCard()]); spotAfter = done; return; }   // the button works on iPhone too: it explains how
    const el = document.documentElement, on = document.fullscreenElement || document.webkitFullscreenElement;
    try {   // asked for right away, inside the tap, as browsers require
      const p = on ? (document.exitFullscreen || document.webkitExitFullscreen).call(document) : (el.requestFullscreen || el.webkitRequestFullscreen).call(el, { navigationUI: 'hide' });
      if (p && p.then) p.then(() => { if (!on) try { screen.orientation.lock('portrait').catch(() => {}); } catch (e) {} }, err => setHint('Full screen did not start: ' + ((err && (err.message || err.name)) || 'refused'), true));
    } catch (e) { setHint('Full screen did not start: ' + (e.message || e.name), true); }
    if (ANDROID && !seen.has('install')) { markSeen('install'); startSpot([installCard()]); spotAfter = done; bindInstall(); } else done();
  };
}
const SND_ON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6"/><path d="M18.3 6.5a7.5 7.5 0 0 1 0 11"/></svg>';
const SND_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5v14l-4.5-4.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
function renderSnd() { $('snd').innerHTML = sndPref ? SND_ON : SND_OFF; $('snd').setAttribute('aria-pressed', sndPref); }
renderSnd();
$('snd').onclick = () => { sndPref = !sndPref; Snd.setOn(sndPref); renderSnd(); try { LS.setItem('eddy-sound', sndPref ? '1' : '0'); } catch (e) {} if (sndPref) Snd.pluck(3, .8); };

// ================================================================ input
// one finger: tap empty water = place, drag a tool's body = move, drag its dot = aim + strength,
// drag inside a swipe zone = stir; one finger never pans (only in the editor). Two fingers: pinch / pan.
const ptrs = new Map();
let gesture = null;
const evV = e => fromPx(e.clientX * dpr, e.clientY * dpr);
const inField = p => p.x > .15 && p.x < VW - .15 && p.y > .15 && p.y < H - .15;
// ================================================================ Controls Lab: detailed controls (tap to select, a panel under the tool), tutorials with checklists
const CTRL_LAB = !!window.EDDY_CTRL;
const GAME = !!window.EDDY_GAME;   // the full game: the same lessons, then all the levels; no test ratings or survey
let ctrlPref = 'quick', hand = 'right', handSet = false, sel = null, tutDone = new Set(), tutT = {}, tutC = {}, handEv = [];
try { if (CTRL_LAB) { ctrlPref = LS.getItem('eddy-ctrl') || 'detailed'; hand = LS.getItem('eddy-hand') || 'right'; handSet = !!LS.getItem('eddy-hand'); } } catch (e) {}
const detailed = () => CTRL_LAB && (L.ctrl || ctrlPref) === 'detailed';
const CROSS_D = 3.45;   // the aiming crosshair sits this far in front of a pump
function panelGeo(t) { const [x, y] = toPx(t.x, t.y), g = panelGeoAt(x, y, cam.s, cw, ch - botPad);
  const shift = d => { g.cx += d; for (const k of ['bin', 'move']) g[k] = [g[k][0] + d, g[k][1]]; g.s0 += d; g.s1 += d; };
  const sb = $('side').getBoundingClientRect(), tb = $('tools').getBoundingClientRect(), tt = $('tools').lastElementChild;   // keep the control row clear of the button columns at the sides, or an end sits under a button
  const across = r => r.height && g.cy + g.h / 2 > r.top * dpr && g.cy - g.h / 2 < r.bottom * dpr;
  if (across(sb)) { const over = g.cx + g.w / 2 - (sb.left - 4) * dpr; if (over > 0) shift(-over); }
  if (tt) { const r = tt.getBoundingClientRect(), col = { top: r.top, bottom: tb.bottom, height: tb.bottom - r.top }; if (across(col)) { const over = (tb.right + 4) * dpr - (g.cx - g.w / 2); if (over > 0) shift(over); } }
  return g; }
function panelGeoAt(x, y, u, W, lim) {   // the selected tool's control row in screen pixels: bin, slider, move handle (mirrored for the left hand)
  const w = 184 * dpr, h = 38 * dpr;
  let cy = y + .55 * u + 34 * dpr; if (cy + h / 2 + 14 * dpr > lim - 4 * dpr) cy = y - .55 * u - 34 * dpr;
  const cx = Math.min(W - w / 2 - 6 * dpr, Math.max(w / 2 + 6 * dpr, x)), sg = hand === 'left' ? -1 : 1;
  return { cx, cy, w, h, bin: [cx - sg * (w / 2 - 20 * dpr), cy], move: [cx + sg * (w / 2 - 20 * dpr), cy], s0: cx - 36 * dpr, s1: cx + 36 * dpr };
}
const crossPos = t => toPx(t.x + Math.cos(t.a) * CROSS_D, t.y + Math.sin(t.a) * CROSS_D);
function panelHit(t, sx, sy) {
  const g = panelGeo(t), R = 26 * dpr, cand = [];   // the nearest control within reach wins, so the bin never steals a touch meant for the slider
  cand.push(['bin', Math.hypot(sx - g.bin[0], sy - g.bin[1])], ['move', Math.hypot(sx - g.move[0], sy - g.move[1])]);
  cand.push(['slider', Math.hypot(sx - Math.max(g.s0, Math.min(g.s1, sx)), sy - g.cy)]);
  const best = cand.sort((a, b) => a[1] - b[1])[0]; if (best[1] < R) return best[0];
  if (t.type === 'pump') { const [hx, hy] = crossPos(t); if (Math.hypot(sx - hx, sy - hy) < 30 * dpr) return 'cross'; }
  return null;
}
function ctlMove(q, p) {
  const t = q.tool; previewTool = t; previewUntil = performance.now() + 2500; t.showP = 2; q.moved = true;
  if (q.part === 'slider') {
    const g = panelGeo(t), np = Math.round(Math.max(0, Math.min(2, (q.sx - g.s0) / (g.s1 - g.s0) * 2)) * 20) / 20;
    if (np !== t.p) { t.p = np; if (np > 0) markHint('zero'); if (Math.abs(np - (t.pTick || 0)) > .09) { t.pTick = np; Snd.tick(Math.round(np * 3), .45); } }
    const st = t.tsStage || 0;   // the step: full, then low, then half (the top, bottom and middle third of the slider), counted the moment it happens
    if (st === 0 && t.p >= 4 / 3) t.tsStage = 1; else if (st === 1 && t.p <= 2 / 3) t.tsStage = 2; else if (st === 2 && t.p > 2 / 3 && t.p < 4 / 3) { t.tsStage = 3; q.didPower = true; tutMark('power'); }
  } else if (q.part === 'cross') { const a = Math.atan2(p.y - t.y, p.x - t.x); if (Math.abs(a - (t.aTick || 0)) > .4) { t.aTick = a; Snd.tick(3, .3); } const d = Math.atan2(Math.sin(a - t.a), Math.cos(a - t.a)); if (d > 0) t.tsL = (t.tsL || 0) + d; else t.tsR = (t.tsR || 0) - d; t.a = a; if (t.tsL > .5 && t.tsR > .5) { q.didAim = true; tutMark('aim'); } }   // turned both ways
  else if (q.part === 'move') { const x0 = t.x, y0 = t.y; moveTool(t, { x: p.x + q.dx, y: p.y + q.dy }); t.tsD = (t.tsD || 0) + Math.hypot(t.x - x0, t.y - y0); if (t.tsD > 3) { q.didMove = true; tutMark('move'); } }   // moved a good way, in one drag or several
}
function tutMark(k) {   // a tutorial step was done once more; some steps want doing twice or three times
  const st = L.tut && L.tut.find(s => s.k === k); if (!st || tutDone.has(k) || L.tut.find(s => !tutDone.has(s.k)) !== st) return;   // only the step that is the task right now counts
  tutC[k] = (tutC[k] || 0) + 1; if (tutC[k] < (st.n || 1)) { Snd.tick(4, .35); renderTut(); return; }
  tutDone.add(k); tutT[k] = Math.round(levelTime); try { st0().tutT = { ...(st0().tutT || {}), ...tutT }; saveStats(); } catch (e) {} Snd.tick(6, .5); renderTut();
  if (tutAll() && goals.every(g => g.done) && !done) complete();
}
const tutAll = () => !L.tut || L.tut.every(s => tutDone.has(s.k));
function tutEnd(pw, st) {   // a scored lesson: what the finished run showed
  if (pw >= 1.8) for (const k of ['place', 'max', 'desel', 'full']) tutMark(k);
  if (st === 3 && (tutDone.has('reset') || !L.tut.some(s => s.k === 'reset')) && (!L.midStop || tutDone.has(L.midStop.step))) tutMark('three');
  const open = L.tut.find(s => !tutDone.has(s.k));
  $('done').classList.toggle('locked', !tutAll()); if (tutAll()) { $('done').textContent = 'next ›'; doneHint = 'All steps done. Play on, or go to the next lesson.'; setHint(doneHint); }
  else if (open && open.k === 'full') { doneHint = 'Set it to full strength first, then fill the ring. Hold ↺ to start again.'; setHint(doneHint); }
  else if (open && open.k === 'reset') { doneHint = 'Hold ↺ to start the level again.'; setHint(doneHint); }
  else if (open && L.midStop && open.k === L.midStop.step) { doneHint = 'Hold ↺ and try again: full strength first, then turn it down when the water stops.'; setHint(doneHint); }
  else if (open && open.k === 'three') { doneHint = strokeLevel() ? 'Not yet: hold ↺ and try again with fewer swipes.' : 'Now three stars: hold ↺ to start again and turn it down.'; setHint(doneHint); }
  if (L.finishSpot && !seen.has('spot:fin:' + L.name)) { markSeen('spot:fin:' + L.name); setTimeout(() => { if (!spotOn) { const q = L.finishSpot.map(x => ({ ...x, text: tr0(x.text) })); q.helpAfter = !!L.help;
    if (L.afterHelpSpot) helpThen = () => { if (!spotOn) startSpot(L.afterHelpSpot.map(x => ({ ...x, text: tr0(x.text) }))); };
    startSpot(q); } }, 1300); }
}
const tutPre = () => !L.tut || L.tut.every(s => s.k === 'fill' || tutDone.has(s.k));   // everything but filling the ring is done
let flashN = null; const flashNote = (t, ms) => { flashN = { text: t, until: performance.now() + (ms || 2400) }; };
let strLinger = null, zonesOff = false, pz = null, tutAcc = {}, tutNote = null;
function tutTick(dt) {   // lesson steps that are about what the rings do, judged as the ink arrives
  const g = goals[0]; if (!g) return;
  const want = k => L.tut.some(s => s.k === k) && !tutDone.has(k), hold = (k, on, secs) => { tutAcc[k] = on ? (tutAcc[k] || 0) + dt : Math.max(0, (tutAcc[k] || 0) - dt * .5); if (tutAcc[k] > secs) tutMark(k); };
  const arriving = g.tot > CFG.FILL_MIN * 1.5;
  if (want('wrong')) hold('wrong', arriving && g.need, 1.2);
  if (want('one')) hold('one', arriving && g.need, 1.2);
  if (want('band')) hold('band', arriving && !g.need && g.q > .85 && (g.inks || levelInks()).every(i => g.frac[i] > .12), 1.5);
  tutNote = null;
  if (want('leak1')) {
    for (const q of goals) { if (q.full) q.everFull = true; else if (q.everFull && q.fill < .97 && goals.some(o => o !== q && !o.full)) tutMark('leak1'); }
    const stuck = goals.some(q => q.full) && goals.some(q => !q.full && q.fill > .85); tutAcc.stuck = stuck ? (tutAcc.stuck || 0) + dt : 0;
    if (tutAcc.stuck > 5) tutNote = 'Leave the full ring alone for a moment and watch it';   // feeding both: say what to look at
    if (tutAcc.stuck > 30) tutMark('leak1');
  }
  const P = L.pause; if (!P) return;
  if (!pz) { if (g.fill >= P.at) { pz = { t0: null, peak: g.fill }; zonesOff = true; stillWater(); zoneFlash = 0; for (const q of ptrs.values()) if (q.mode === 'swipe') q.mode = 'gate'; tutMark('third'); Snd.tick(5, .6);
      startSpot([{ t: OBJ.G(0), title: P.title, text: tr0(P.text) }]); } return; }
  if (pz.end || spotOn) return;
  const now = performance.now(); if (pz.t0 === null) pz.t0 = now; pz.peak = Math.max(pz.peak, g.fill);
  pz.dry = pz.dry || (g.tot < CFG.FILL_MIN * 1.5 ? now : 0);   // from when the inflow stopped; a stray wisp of ink later does not restart the wait
  if ((pz.dry && now - pz.dry > 5000 && g.fill < pz.peak - .12) || now - pz.t0 > 22000) { pz.end = true; zonesOff = false; zoneFlash = 1; zoneFlashZ = null; tutMark('watch'); Snd.tick(7, .6); dropHint(tr0('Swiping works again.'), true); }
}
let tutSpotDone = new Set();
function tutStepSpot() {   // the next open step may point at something (the easy mix chip, say), once
  if (!L.tut || done) return; const st = L.tut.find(s => !tutDone.has(s.k)); if (!st || !st.spot || tutSpotDone.has(st.k)) return;
  tutSpotDone.add(st.k); setTimeout(() => { if (!spotOn && !done && L.tut && L.tut.find(s => !tutDone.has(s.k)) === st) startSpot([{ ...st.spot, text: tr0(st.spot.text) }]); else tutSpotDone.delete(st.k); }, 700);
}
let tutMin = true, tutPeek = 0; try { tutMin = LS.getItem('eddy-tutmin') !== '0'; } catch (e) {}   // the checklist: one line by default; a tap opens the whole lesson with what is done, and that choice is kept
function renderTut() {
  const el = $('tutl'); if (!el) return;
  if (!el.onclick) el.onclick = e => { e.stopPropagation(); tutMin = !tutMin; try { LS.setItem('eddy-tutmin', tutMin ? '1' : '0'); } catch (e) {} Snd.tick(tutMin ? 2 : 5, .4); renderTut(); };
  if (!L.tut) { if (!el.hidden) { el.hidden = true; requestAnimationFrame(refitCam); } el.hidden = true; for (const id of ['helpb', 'fs', 'zen', 'wash']) { const b = $(id); if (b) b.classList.remove('qring'); } return; }
  const open = L.tut.filter(s => !tutDone.has(s.k)), n = L.tut.length - open.length, wasHidden = el.hidden;   // compact: how far, and the next two steps, so the field stays visible
  const min = tutMin; el.classList.toggle('min', min);
  el.hidden = false; if (wasHidden) requestAnimationFrame(refitCam); el.innerHTML = `<div class="dots">${L.tut.map(s => `<b class="${tutDone.has(s.k) ? 'ok' : ''}"></b>`).join('')}<span>${n}/${L.tut.length}</span><u>${min ? '▾' : '▴'}</u></div>` +
    (min ? (open.length ? [open[0]] : []) : L.tut).map(s => { const ok = tutDone.has(s.k), cur = s === open[0];   // open: every step of the lesson, the done ones ticked
      return `<p class="${ok ? 'did' : cur ? '' : 'later'}"><i>${ok ? '✓' : '○'}</i>${tr0(s.text)}${cur && s.n > 1 ? ` <em class="pips">${Array.from({ length: s.n }, (_, k) => `<b class="${k < (tutC[s.k] || 0) ? 'on' : ''}"></b>`).join('')}</em>` : ''}</p>`; }).join('') + (open.length ? '' : `<p class="ok"><i>✓</i>${tr0('All steps done.')}</p>`);
  const d = $('done'); if (!done) { d.textContent = 'next ›'; d.classList.add('show', 'locked'); } else d.classList.toggle('locked', !tutAll());
  const hb = $('helpb'); if (hb) hb.classList.toggle('qring', !!(open[0] && open[0].k === 'help'));
  const fb = $('fs'); if (fb) fb.classList.toggle('qring', !!(open[0] && open[0].k === 'fs'));
  const wb = $('wash'); if (wb) wb.classList.toggle('qring', !!(open[0] && open[0].k === 'undo'));   // the step asks for ↺: ring it, like the ? at the start
  if (open[0] && open[0].k === 'fs' && (IS_APP || document.fullscreenElement || !fb || fb.hidden)) setTimeout(() => tutMark('fs'), 0);   // already an app, already full screen, or not possible here: nothing to do   // tap it yourself: it only glows, nothing zooms
  tutStepSpot(); placeEasy();
}
function placeEasy() {}   // the easy mix button now sits with undo in the bottom bar   // the easy mix chip sits under a lesson's checklist
function handNote(q) {   // where a thumb sits shows in how its strokes bend: a right thumb pivots bottom right, so its strokes bulge to the upper left
  const pts = q.pts; if (!pts || pts.length < 6) return;
  const a = pts[0], b = pts[pts.length - 1], m = pts[pts.length >> 1], ch0 = Math.hypot(b[0] - a[0], b[1] - a[1]); if (ch0 < 60 * dpr) return;
  const bx = m[0] - (a[0] + b[0]) / 2, by = m[1] - (a[1] + b[1]) / 2, bend = Math.hypot(bx, by) / ch0;
  handEv.push({ bend: bend > .04 ? Math.sign(bx) : 0, side: pts.reduce((s, q) => s + q[0], 0) / pts.length / cw - .5 });
}
function handGuess() {   // negative = right hand
  if (handEv.length < 3) return null;
  const bend = handEv.reduce((s, e) => s + e.bend, 0) / handEv.length, side = handEv.reduce((s, e) => s + e.side, 0) / handEv.length;
  return { hand: bend * .7 - side * 1.6 > .12 ? 'left' : 'right', bend: +bend.toFixed(2), side: +side.toFixed(2), n: handEv.length };
}
function drawFan(f) {   // what a pump pushes: a fan that gets longer and wider with strength, drawn at once while you adjust it
  const p = f.p ?? 1; if (p <= 0) return;
  const len = .9 + p * 3.2, w = .16 + .05 * p, pts = [[f.x, f.y], [f.x + Math.cos(f.a - w) * len, f.y + Math.sin(f.a - w) * len], [f.x + Math.cos(f.a + w) * len, f.y + Math.sin(f.a + w) * len]].map(q => toPx(q[0], q[1]));
  ctx.save(); ctx.fillStyle = 'rgba(205,222,255,.13)'; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(pts[1][0], pts[1][1]); ctx.lineTo(pts[2][0], pts[2][1]); ctx.closePath(); ctx.fill();
  const in1 = toPx(f.x + Math.cos(f.a - w * .5) * len * .6, f.y + Math.sin(f.a - w * .5) * len * .6), in2 = toPx(f.x + Math.cos(f.a + w * .5) * len * .6, f.y + Math.sin(f.a + w * .5) * len * .6);
  ctx.fillStyle = 'rgba(205,222,255,.12)'; ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]); ctx.lineTo(in1[0], in1[1]); ctx.lineTo(in2[0], in2[1]); ctx.closePath(); ctx.fill(); ctx.restore();
}
function drawPanel(t) { drawPanelShape(panelGeo(t), t.p ?? 1); }
function drawPanelShape(g, p) {
  ctx.save(); ctx.fillStyle = 'rgba(10,14,30,.92)'; ctx.strokeStyle = 'rgba(190,225,255,.35)'; ctx.lineWidth = 1 * dpr;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(g.cx - g.w / 2, g.cy - g.h / 2, g.w, g.h, g.h / 2); else ctx.rect(g.cx - g.w / 2, g.cy - g.h / 2, g.w, g.h); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = '#e8eeff'; ctx.lineWidth = 1.5 * dpr; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  { const [x, y] = g.bin, k = dpr; ctx.beginPath(); ctx.moveTo(x - 7 * k, y - 6 * k); ctx.lineTo(x + 7 * k, y - 6 * k); ctx.moveTo(x - 2.5 * k, y - 6 * k); ctx.lineTo(x - 2.5 * k, y - 8.5 * k); ctx.lineTo(x + 2.5 * k, y - 8.5 * k); ctx.lineTo(x + 2.5 * k, y - 6 * k);
    ctx.moveTo(x - 5.5 * k, y - 6 * k); ctx.lineTo(x - 4.5 * k, y + 7 * k); ctx.lineTo(x + 4.5 * k, y + 7 * k); ctx.lineTo(x + 5.5 * k, y - 6 * k); ctx.stroke(); }
  { const [x, y] = g.move, k = dpr; ctx.beginPath(); ctx.moveTo(x, y - 8 * k); ctx.lineTo(x, y + 8 * k); ctx.moveTo(x - 8 * k, y); ctx.lineTo(x + 8 * k, y);
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) { const ex = x + dx * 8 * k, ey = y + dy * 8 * k; ctx.moveTo(ex - dy * 3 * k - dx * 3 * k, ey + dx * 3 * k - dy * 3 * k); ctx.lineTo(ex, ey); ctx.lineTo(ex + dy * 3 * k - dx * 3 * k, ey - dx * 3 * k - dy * 3 * k); } ctx.stroke(); }
  const kx = g.s0 + (g.s1 - g.s0) * p / 2;
  ctx.fillStyle = 'rgba(42,49,80,1)'; ctx.fillRect(g.s0, g.cy - 2.5 * dpr, g.s1 - g.s0, 5 * dpr);
  ctx.fillStyle = '#f2c36b'; ctx.fillRect(g.s0, g.cy - 2.5 * dpr, kx - g.s0, 5 * dpr); ctx.beginPath(); ctx.arc(kx, g.cy, 7 * dpr, 0, 6.283); ctx.fill();
  ctx.font = `600 ${12 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#ffe9bd';
  txt(`${pc(p)}%`, g.cx, g.cy + g.h / 2 + 11 * dpr);
  ctx.restore();
}
function drawPumpD(x, y, a, p, u, t, selected) {   // a pump in the detailed controls (also drawn by the card animations)
  if (p > 0) pumpFlow(x, y, a, p, u, t);
  ctx.save(); ctx.globalAlpha = p > 0 ? 1 : .55; ctx.fillStyle = 'rgba(6,10,22,.7)'; ctx.strokeStyle = 'rgba(225,242,255,.9)'; ctx.lineWidth = 1.6 * dpr;
  ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); ctx.fill(); halo(); ctx.stroke(); ctx.restore();
  ctx.save(); ctx.globalAlpha = p > 0 ? 1 : .5; ctx.shadowColor = 'rgba(0,0,0,.85)'; ctx.shadowBlur = 2.5 * dpr; arrow(x, y, a, (.45 + .17 * p) * u, '#f0f8ff', 1); ctx.restore();
  if (selected) drawSelPump({ a }, x, y, u, [x + Math.cos(a) * CROSS_D * u, y - Math.sin(a) * CROSS_D * u]);
}
function drawFanAt(x, y, a, p, u) {   // what a pump pushes: longer and wider with strength
  if (p <= 0) return; const len = (.9 + p * 3.2) * u, w = .16 + .05 * p, P = (r, da) => [x + Math.cos(a + da) * r, y - Math.sin(a + da) * r];
  const [a1, a2, b1, b2] = [P(len, -w), P(len, w), P(len * .6, -w * .5), P(len * .6, w * .5)];
  ctx.save(); ctx.fillStyle = 'rgba(205,222,255,.13)'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(a1[0], a1[1]); ctx.lineTo(a2[0], a2[1]); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(205,222,255,.12)'; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(b1[0], b1[1]); ctx.lineTo(b2[0], b2[1]); ctx.closePath(); ctx.fill(); ctx.restore();
}
function drawDrainAt(x, y, p, u, t, fixed) {   // a drain: dark hole, rim, arrows pulling in (greyed and dashed when it is the board's)
  ctx.save(); const g = ctx.createRadialGradient(x, y, 0, x, y, .55 * u); g.addColorStop(0, 'rgba(0,0,0,.95)'); g.addColorStop(.7, 'rgba(0,0,0,.5)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, .55 * u, 0, 6.283); ctx.fill();
  ctx.strokeStyle = fixed ? 'rgba(150,156,178,.85)' : 'rgba(200,220,255,.85)'; ctx.lineWidth = 1.6 * dpr; ctx.setLineDash(fixed ? [3 * dpr, 3 * dpr] : []); ctx.beginPath(); ctx.arc(x, y, .42 * u, 0, 6.283); halo(); ctx.stroke(); ctx.restore();
  ringMarks(x, y, (.7 + .35 * p) * u, true, t, fixed ? '#8a90a6' : '#cfe0ff', fixed ? .7 : .25 + .4 * Math.min(1, p));
}
function drawSelPump(f, x, y, u, hp) {   // selected pump: a halo, and a dashed line out to the crosshair you drag to aim
  const [hx, hy] = hp || crossPos(f);
  ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.8)'; ctx.lineWidth = 1.6 * dpr; ctx.beginPath(); ctx.arc(x, y, .62 * u, 0, 6.283); ctx.stroke();
  ctx.strokeStyle = 'rgba(225,242,255,.6)'; ctx.lineWidth = 1.2 * dpr; ctx.setLineDash([3 * dpr, 4 * dpr]); ctx.beginPath(); ctx.moveTo(x + Math.cos(f.a) * .5 * u, y - Math.sin(f.a) * .5 * u); ctx.lineTo(hx, hy); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = '#eef4ff'; ctx.lineWidth = 1.8 * dpr; ctx.beginPath(); ctx.arc(hx, hy, 9 * dpr, 0, 6.283);
  ctx.moveTo(hx, hy - 15 * dpr); ctx.lineTo(hx, hy - 6 * dpr); ctx.moveTo(hx, hy + 6 * dpr); ctx.lineTo(hx, hy + 15 * dpr); ctx.moveTo(hx - 15 * dpr, hy); ctx.lineTo(hx - 6 * dpr, hy); ctx.moveTo(hx + 6 * dpr, hy); ctx.lineTo(hx + 15 * dpr, hy); halo(); ctx.stroke(); ctx.restore();
}
function helpTopics() {   // every lesson with animations that the player has reached so far; lessons sharing a helpTitle become one topic
  const out = []; for (let i = 0; i < LEVELS.length && i <= Math.max(li, helpReach); i++) { const l = LEVELS[i]; if (l.help && l.help.length && !(l.helpTitle && out.some(o => o.helpTitle === l.helpTitle))) out.push(helpGroup(l)); } return out;
}
let helpReach = 0; try { helpReach = +localStorage.getItem((window.EDDY_NS || '') + 'eddy-helpreach') || 0; } catch (e) {}
function helpGroup(l) {   // a lesson's help, joined with every reached lesson of the same helpTitle
  if (!l || !l.helpTitle) return l;
  const same = []; for (let i = 0; i < LEVELS.length && i <= Math.max(li, helpReach); i++) if (LEVELS[i].helpTitle === l.helpTitle && LEVELS[i].help) same.push(LEVELS[i]);
  if (!same.includes(l)) same.push(l);
  return same.length < 2 ? l : { name: same[0].name, helpTitle: l.helpTitle, help: same.flatMap(x => x.help) };
}
const THINGS = ['Walls', 'Moving parts', 'Thick water', 'Currents', 'Heavy ink', 'Light ink', 'Paint', 'Linked gates', 'Gates', 'Portals', 'Lanterns', 'Filters'];
function thingsMet() {   // the map elements met so far, with what their focus ring said
  const out = [];
  for (let i = 0; i < LEVELS.length && i <= Math.max(li, helpReach); i++) for (const sp of LEVELS[i].spot || []) {
    if (!THINGS.includes(sp.title)) continue;
    const o = out.find(q => q.title === sp.title); if (o) { if (!o.text.includes(sp.text)) o.text.push(sp.text); } else out.push({ title: sp.title, text: [sp.text] });
  }
  return out.sort((a, b) => THINGS.indexOf(a.title) - THINGS.indexOf(b.title));
}
function thingIcon(cv, kind) {   // a small still picture of a map element
  const dp = Math.min(2, devicePixelRatio || 1), W = 96, H = 56; cv.width = W * dp; cv.height = H * dp; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const c = cv.getContext('2d'); c.scale(dp, dp); c.fillStyle = '#0b1020'; c.fillRect(0, 0, W, H);
  const dot = (x, y, r, col) => { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, 6.283); c.fill(); };
  const line = (pts, col, w = 2, dash) => { c.strokeStyle = col; c.lineWidth = w; c.setLineDash(dash || []); c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(x, y) : c.moveTo(x, y)); c.stroke(); c.setLineDash([]); };
  const wall = 'rgba(150,165,200,.85)';
  if (kind === 'Walls') { c.fillStyle = wall; c.fillRect(20, 24, 56, 6); dot(48, 12, 5, wall); }
  if (kind === 'Moving parts') { c.save(); c.translate(48, 28); c.rotate(.5); c.fillStyle = wall; c.fillRect(-26, -3, 52, 6); c.restore(); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 1.5; c.beginPath(); c.arc(48, 28, 20, -2.4, -1.2); c.stroke(); }
  if (kind === 'Thick water') for (let k = 0; k < 4; k++) line(Array.from({ length: 12 }, (_, j) => [10 + j * 7, 12 + k * 11 + Math.sin(j * .9 + k) * 2.5]), 'rgba(170,190,230,.35)', 1.5);
  if (kind === 'Currents') for (let k = 0; k < 3; k++) { const y = 14 + k * 14; line([[14, y], [74, y]], 'rgba(160,200,255,.5)', 1.5, [6, 5]); line([[68, y - 4], [76, y], [68, y + 4]], 'rgba(160,200,255,.7)', 1.5); }
  if (kind === 'Heavy ink') { c.fillStyle = inkCss(0, .45); c.beginPath(); c.ellipse(48, 22, 26, 12, 0, 0, 6.283); c.fill(); for (let k = 0; k < 9; k++) dot(30 + k * 4.5, 24 + (k * 7 % 5) * 3 + (k % 3) * 4, 1.4, 'rgba(10,12,20,.9)'); line([[48, 38], [48, 50]], 'rgba(255,255,255,.4)', 1.2); }
  if (kind === 'Light ink') { c.fillStyle = inkCss(2, .45); c.beginPath(); c.ellipse(48, 34, 26, 12, 0, 0, 6.283); c.fill(); for (let k = 0; k < 7; k++) { c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1; c.beginPath(); c.arc(32 + k * 5.5, 30 - (k * 7 % 5) * 3 - (k % 3) * 3, 1.6 + (k % 2) * .6, 0, 6.283); c.stroke(); } line([[48, 18], [48, 6]], 'rgba(255,255,255,.4)', 1.2); }
  if (kind === 'Linked gates') { c.fillStyle = wall; c.fillRect(8, 40, 28, 6); c.fillRect(60, 40, 28, 6); line([[36, 43], [60, 43]], 'rgba(255,215,122,.8)', 3, [4, 3]); c.strokeStyle = 'rgba(255,255,255,.7)'; c.lineWidth = 1.5; c.beginPath(); c.arc(70, 16, 9, 0, 6.283); c.stroke(); line([[48, 40], [64, 22]], 'rgba(255,215,122,.5)', 1, [2, 3]); }
  if (kind === 'Paint') { c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1.2; c.strokeRect(38, 12, 22, 32); for (let k = 0; k < 4; k++) dot(14 + k * 6, 28, 2.6, inkCss(0, .9)); for (let k = 0; k < 4; k++) dot(66 + k * 6, 28, 2.6, inkCss(1, .9)); }
  if (kind === 'Gates') { c.fillStyle = wall; c.fillRect(8, 26, 28, 6); c.fillRect(60, 26, 28, 6); line([[36, 29], [60, 29]], 'rgba(255,215,122,.8)', 3, [4, 3]); }
  if (kind === 'Portals') { dot(24, 28, 10, 'rgba(120,130,150,.7)'); dot(24, 28, 4, '#0b1020'); line([[38, 28], [58, 28]], 'rgba(255,255,255,.35)', 1.2, [3, 3]); for (let k = 0; k < 5; k++) dot(66 + k * 5, 28 + Math.sin(k) * 3, 2.4, inkCss(0, .85 - k * .12)); }
  if (kind === 'Lanterns') { const g = c.createRadialGradient(34, 28, 2, 34, 28, 26); g.addColorStop(0, 'rgba(255,220,140,.6)'); g.addColorStop(1, 'rgba(255,220,140,0)'); c.fillStyle = g; c.fillRect(0, 0, W, H); dot(34, 28, 5, '#ffd77a'); c.fillStyle = 'rgba(190,200,220,.35)'; c.fillRect(58, 6, 34, 44); }
  if (kind === 'Filters') { c.fillStyle = 'rgba(255,255,255,.16)'; c.fillRect(44, 6, 8, 44); for (let k = 0; k < 3; k++) dot(20 + k * 8, 18, 2.6, inkCss(2, .9)); for (let k = 0; k < 6; k++) dot(20 + k * 12, 38, 2.6, inkCss(0, .9)); }
}
function openHelp(lv) {   // the ?: this lesson's moves as little animations, and every topic learned so far
  const m = $('menu'), things = lv === 'things', here = things ? null : helpGroup(lv || (L.help && L.help.length ? L : null)), topics = helpTopics(), met = CTRL_LAB ? thingsMet() : [];
  if (!here && !topics.length && !things) return;
  for (const cv of m.querySelectorAll('canvas.anim')) cv._aid = (cv._aid || 0) + 1;   // stop animations of what was shown before
  const same = t => here && (t === here || t.name === here.name || (t.helpTitle && t.helpTitle === here.helpTitle));
  const list = topics.filter(t => !same(t)).map(t => `<button class="topic" data-n="${t.name}">${tr0(t.helpTitle || t.title || t.name)}</button>`).join('') + (met.length && !things ? `<button class="topic" data-n="__things">${tr0('Things in the levels')}</button>` : '');
  const body = things ? `<h3>${tr0('Things in the levels')}</h3>${met.map(o => `<div class="hlp thing"><canvas class="ticon" data-k="${o.title}"></canvas><p><b>${tr0(o.title)}</b><br>${o.text.map(tr0).join(' ')}</p></div>`).join('')}`
    : here ? `<h3>${tr0(here.helpTitle || 'How it works')}</h3>${here.help.map(([a, c]) => `<div class="hlp"><canvas class="anim" data-a="${a}"></canvas><p>${tr0(typeof c === 'object' ? c[rimMode] || c.target : c)}</p></div>`).join('')}` : `<h3>${tr0('How it works')}</h3>`;
  m.innerHTML = `<div class="mwrap help">${body}
    ${list ? `<p class="note">${tr0(here || things ? 'More topics' : 'Pick a topic')}</p><div class="topics">${list}</div>` : ''}<button class="close">Close</button></div>`;
  m.hidden = false; m.querySelector('.close').onclick = () => { m.hidden = true; m.innerHTML = ''; };
  for (const b of m.querySelectorAll('.topic')) b.onclick = () => { if (b.dataset.n === '__things') { openHelp('things'); m.querySelector('.mwrap').scrollTop = 0; return; } const t = LEVELS.find(l => l.name === b.dataset.n); if (t) { openHelp(t); m.querySelector('.mwrap').scrollTop = 0; } };
  for (const cv of m.querySelectorAll('canvas.ticon')) thingIcon(cv, cv.dataset.k);
  requestAnimationFrame(() => { for (const cv of m.querySelectorAll('canvas.anim')) playAnim(cv, cv.dataset.a); });
  if (helpThen && !m._helpMo) { const mo = new MutationObserver(() => { if (m.hidden) { mo.disconnect(); m._helpMo = null; const f = helpThen; helpThen = null; if (f) setTimeout(f, 300); } }); m._helpMo = mo; mo.observe(m, { attributes: true, attributeFilter: ['hidden'] }); }
}
let helpThen = null;   // something to show once the help closes (a lesson's next pointer)
const tr0 = x => typeof tr === 'function' ? tr(x) : x;
function likert(k, v, lo, hi, sm) {   // five rings on a line: tap one; the ends say what 1 and 5 mean
  return `<div class="likw${sm ? ' sm' : ''}"><div class="lik" data-k="${k}">${[1, 2, 3, 4, 5].map(n => `<button data-v="${n}" class="${v === n ? 'on' : ''}" aria-label="${n}"></button>`).join('')}</div>` +
    (lo ? `<div class="likends"><span>${tr0(lo)}</span><span>${tr0(hi)}</span></div>` : '') + '</div>';
}
function bindLikert(root, on) { for (const g of root.querySelectorAll('.lik')) for (const b of g.querySelectorAll('button')) b.onclick = () => { for (const x of g.children) x.classList.toggle('on', x === b); Snd.tick(3 + +b.dataset.v, .45); on(g.dataset.k, +b.dataset.v); }; }
function askClear(name, then) {   // after a controls tutorial: just how clear it was
  const el = $('teach'); let v = 0;
  el.querySelector('h3').textContent = tr0(name);
  el.querySelector('.tx').innerHTML = `<p>${tr0('How clear was this?')}</p>` + likert('clear', 0, 'lost', 'obvious') + `<p class="lnote">${tr0('Anything about this level? What was fun, confusing or broken?')}</p><textarea class="lnotebox" placeholder="${tr0('a few words help a lot')}">${(st0().note || '').replace(/</g, '&lt;')}</textarea>`;
  const ok = el.querySelector('.card > button'); ok.textContent = tr0('Skip');
  const box = el.querySelector('.lnotebox'); box.oninput = () => { st0().note = box.value.trim(); saveStats(); if ($('lvnote')) $('lvnote').value = st0().note; if (st0().note) ok.textContent = tr0('Done'); };
  bindLikert(el, (k, n) => { v = n; ok.textContent = tr0('Done'); });
  ok.onclick = () => { st0().note = box.value.trim(); saveStats(); if (v) { ratings[name] = { clear: v }; try { LS.setItem('eddy-ratings', JSON.stringify(ratings)); } catch (e) {} } el.hidden = true; ok.onclick = () => { Snd.tick(4, .5); showTeach(); }; if (then) then(); };
  el.hidden = false;
}
function askRestart() {   // holding ↺ asks once more, so a level is never wiped by accident
  const el = $('teach'); el.querySelector('h3').textContent = tr0('Start again?');
  el.querySelector('.tx').innerHTML = `<p>${tr0('This clears the level and starts it over.')}</p><div class="rate three"><button data-k="no">${tr0('Cancel')}</button><button data-k="yes">${tr0('Start again')}</button></div>`;
  const ok = el.querySelector('.card > button'); ok.style.display = 'none';
  const fin = yes => { el.hidden = true; ok.style.display = ''; ok.onclick = () => { Snd.tick(4, .5); showTeach(); };
    // a restart only resets the water and the tools: no start card, no intro cards again (the contextual tips still catch anyone stuck)
    if (yes) { loadLevel(li); tutMark('reset'); 0; markHint('restart'); Snd.bell(1, .5); } };
  el.querySelector('[data-k=no]').onclick = () => fin(false); el.querySelector('[data-k=yes]').onclick = () => fin(true); el.hidden = false;
}
const FORM_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSe9ZQCdSYjcBxS0gzLnL5TlWlsc8Cij8-atTA41cwp1nV-OCg/formResponse', FORM_FIELD = 'entry.1372316756';   // Marius's feedback form
function bindExport(m) {   // the send, copy and save buttons for the feedback, wherever they sit
  const sb = m.querySelector('#set-send');
  if (sb) sb.onclick = async () => {
    const lab = sb.querySelector('span'); if (sb.dataset.busy) return; sb.dataset.busy = 1; lab.textContent = tr0('Sending…');
    saveStats(); const text = buildExport(m); lastExport = text;
    try { await fetch(FORM_URL, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ [FORM_FIELD]: text }) });   // the answer can't be read, but a network failure throws
      survey.sentAt = new Date().toISOString(); saveSurvey(); lab.textContent = tr0('Sent. Thank you!'); Snd.bell(4, .5); }
    catch (e) { lab.textContent = tr0('Could not send. Please use one of the options below.'); const d = m.querySelector('.devx'); if (d) d.open = true; }
    delete sb.dataset.busy;
  };
  m.querySelector('#set-export').onclick = async () => {
    saveStats();
    const text = buildExport(m);
    lastExport = text;
    const ta = m.querySelector('#export'); ta.hidden = false; ta.value = text;
    const lab = m.querySelector('#set-export span');
    try { await navigator.clipboard.writeText(text); lab.textContent = 'copied, paste it into the chat'; }
    catch (e) { ta.focus(); ta.select(); lab.textContent = 'select the text below and copy it'; }
  };
  m.querySelector('#set-file').onclick = async () => {
    m.querySelector('#set-export').click(); await new Promise(r => setTimeout(r, 50));
    const who = (survey.name || 'tester').replace(/[^\w-]+/g, '_'), name = `eddy-lab-${who}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`;
    const file = new File([lastExport], name, { type: 'text/plain' }), lab = m.querySelector('#set-file span');
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Eddy Lab feedback' }); lab.textContent = 'shared'; return; } } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    lab.textContent = 'saved to your downloads: ' + name;
  };
}
function askFinal() {   // after the last questions: thanks, one more rating and last words, like the cards after each level
  const el = $('teach');
  el.querySelector('h3').textContent = tr0('Thank you!');
  el.querySelector('.tx').innerHTML = `<p>${tr0('That was everything. One last question:')}</p><p>${tr0('Would you want to play an improved, full-length version of this game?')}</p>` + likert('full', survey.fullGame || 0, 'not at all', 'very much') + `<p class="lnote">${tr0('Any final words?')}</p><textarea class="lnotebox">${survey.finalWords || ''}</textarea>`;
  const ok = el.querySelector('.card > button'); ok.textContent = tr0('Done');
  const box = el.querySelector('.lnotebox'); box.oninput = () => { survey.finalWords = box.value; saveSurvey(); };
  bindLikert(el, (k, n) => { survey.fullGame = n; saveSurvey(); });
  ok.onclick = () => { survey.finalWords = box.value; saveSurvey(); el.hidden = true; ok.onclick = () => { Snd.tick(4, .5); showTeach(); }; showThanks(); };
  el.hidden = false;
}
function showThanks() {   // the very end: send the feedback, or start again as new
  const m = $('menu');
  m.innerHTML = `<div class="mwrap"><h3>${tr0('Thanks a lot for testing!')}</h3><p class="note">${tr0('Please send your feedback to Marius with one tap.')}</p>
    <div class="set"><button id="set-send">${tr0('Send to Marius')}<span>${tr0('one tap, nothing else to do')}</span></button>
    <button id="fin-reset">${tr0('Reset everything')}<span>${tr0('play again from the start, as new')}</span></button></div>
    <details class="devx"><summary>${tr0('Only if sending did not work')}</summary><div class="set"><button id="set-file">${tr0('Save as a file')}<span>${tr0('to send by mail or chat')}</span></button><button id="set-export">${tr0('Copy my feedback')}<span>${tr0('then send it to Marius')}</span></button></div></details><textarea id="export" hidden readonly></textarea></div>`;
  m.hidden = false; m.onclick = null; bindExport(m);
  const rb = m.querySelector('#fin-reset');
  rb.onclick = () => { if (!rb.dataset.armed) { rb.dataset.armed = 1; rb.innerHTML = tr0('Tap again to start over') + '<span>' + tr0('your feedback is kept') + '</span>'; return; } freshStart(); };
}
function askLevel(name, then, opts) {   // opts: a level where you pick a style, so ask about the options   // after a play level: bad, okay or good, one tap
  const el = $('teach');
  el.querySelector('h3').textContent = tr0(name);
  el.querySelector('.tx').innerHTML = `<p>${tr0(opts ? 'How did you like these options?' : 'How did you like this level?')}</p>` + likert('like', 0, 'not at all', 'a lot') + `<p class="lnote">${tr0('Anything about this level? What was fun, confusing or broken?')}</p><textarea class="lnotebox" placeholder="${tr0('a few words help a lot')}">${(st0().note || '').replace(/</g, '&lt;')}</textarea>`;
  const ok = el.querySelector('.card > button'); ok.textContent = tr0('Skip');
  const box = el.querySelector('.lnotebox'), keep = () => { const v = box.value.trim(); st0().note = v; saveStats(); if ($('lvnote')) $('lvnote').value = v; if (v) ok.textContent = tr0('Done'); };
  box.oninput = keep;
  const fin = () => { keep(); el.hidden = true; ok.onclick = () => { Snd.tick(4, .5); showTeach(); }; if (then) then(); };
  bindLikert(el, (k, n) => { ratings[name] = { like: n }; try { LS.setItem('eddy-ratings', JSON.stringify(ratings)); } catch (e) {} ok.textContent = tr0('Done'); });
  ok.onclick = fin; el.hidden = false;
}
function askFinalePref(then) {   // both finales solved: which did they like better, tools only or tools with swiping (asked once)
  const won = n => doneSet.has(n) || bestStars[n];
  if (survey.finalePref || !won('p-everything') || !won('p-everything2')) { then(); return; }
  const m = $('menu'), t = n => { const l = LEVELS.find(x => x.name === n); return tr0(l ? l.title : n); };
  m.innerHTML = `<div class="mwrap"><h3>${tr0('You finished both finales!')}</h3><p class="note">${tr0('Which one did you like better?')}</p>
    <div class="set choose"><button data-c="tools"><b>${t('p-everything')}</b><span>${tr0('only tools')}</span><i>✓</i></button><button data-c="both"><b>${t('p-everything2')}</b><span>${tr0('tools and swiping')}</span><i>✓</i></button><button data-c="same"><b>${tr0('No preference')}</b><span>${tr0('both the same')}</span><i>✓</i></button></div>
    <p class="note">${tr0('Why? (optional)')}</p><textarea id="f-why">${survey.finaleWhy || ''}</textarea><button class="close">${tr0('Done')}</button></div>`;
  m.hidden = false; m.onclick = null;
  for (const b of m.querySelectorAll('[data-c]')) b.onclick = () => { survey.finalePref = b.dataset.c; saveSurvey(); for (const x of m.querySelectorAll('[data-c]')) x.classList.toggle('on', x === b); };
  m.querySelector('.close').onclick = () => { survey.finaleWhy = m.querySelector('#f-why').value; saveSurvey(); m.hidden = true; m.innerHTML = ''; then(); };
}
function chooseControls(then) {   // after both schemes are known: which one to keep
  const m = $('menu');
  m.innerHTML = `<div class="mwrap"><h3>${tr0('Which controls do you want to keep?')}</h3>
    <div class="set choose"><button data-c="detailed"><b>${tr0('Detailed')}</b><span>${tr0('tap a tool, then the panel under it')}</span><i>✓</i></button><button data-c="quick"><b>${tr0('Quick')}</b><span>${tr0('drag the tool and its dot directly')}</span><i>✓</i></button></div>
    <p class="note">${tr0('You can change this any time: menu › Settings › Controls.')}</p><p class="note">${tr0('Why? (optional)')}</p><textarea id="c-why">${survey.ctrlWhy || ''}</textarea><button class="close">${tr0('Done')}</button></div>`;
  m.hidden = false;
  for (const b of m.querySelectorAll('[data-c]')) { b.classList.toggle('on', ctrlPref === b.dataset.c); b.onclick = () => { ctrlPref = b.dataset.c; survey.ctrl = ctrlPref; try { LS.setItem('eddy-ctrl', ctrlPref); } catch (e) {} for (const x of m.querySelectorAll('[data-c]')) x.classList.toggle('on', x === b); }; }
  m.querySelector('.close').onclick = () => { survey.ctrlWhy = m.querySelector('#c-why').value; saveSurvey(); m.hidden = true; m.innerHTML = ''; if (then) then(); };
}
function toolAt(p) {   // finger-sized targets: the nearest dot or tool body within reach wins
  const aimR = Math.max(.9, 34 * dpr / cam.s), bodyR = Math.max(.8, 28 * dpr / cam.s);
  let best = null, bd = 1;
  for (const t of tools) {
    if (!t.fresh) { const h = aimPos(t), d = Math.hypot(h.x - p.x, h.y - p.y) / aimR; if (d < bd) { bd = d; best = { tool: t, part: 'aim' }; } }
    if (t.type !== 'pump') { const R = RING0 + (t.p ?? 1) * RING_K, d = Math.abs(Math.hypot(t.x - p.x, t.y - p.y) - R) / aimR * 1.4; if (d < bd) { bd = d; best = { tool: t, part: 'aim' }; } }
    const d = Math.hypot(t.x - p.x, t.y - p.y) / bodyR; if (d < bd) { bd = d; best = { tool: t, part: 'body' }; }
  }
  return best;
}
const nearZone = (p, m) => { let best = null, bd = m; for (const z of zonesOff ? [] : L.zones || []) { const dx = Math.max(z.x - p.x, 0, p.x - z.x - z.w), dy = Math.max(z.y - p.y, 0, p.y - z.y - z.h), d = Math.hypot(dx, dy); if (d < bd) { bd = d; best = z; } } return best; };
const zoneAt = p => zonesOff ? null : (L.zones || []).find(z => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h);
function inGate(p, m) { return (L.obs || []).some(o => o.gate && (o.t === 'c' ? Math.hypot(p.x - o.x, p.y - o.y) < o.r + m : Math.abs(p.x - o.x) < o.w / 2 + m && Math.abs(p.y - o.y) < o.h / 2 + m)); }
function freeTools() {   // a tool caught inside a wall (a gate closed on it, or anything else) moves to the nearest free spot
  for (const t of tools) {
    if (!solidAt(t.x, t.y) && !inGate(t, .2)) continue;
    let best = null;
    for (let r = .25; r < 4 && !best; r += .25) for (let k = 0; k < 24; k++) { const a = k / 24 * 2 * Math.PI, q = { x: t.x + Math.cos(a) * r, y: t.y + Math.sin(a) * r }; if (validSpot(q, t)) { best = q; break; } }
    if (best) { t.x = best.x; t.y = best.y; t.ghost = null; }
  }
}
function validSpot(pos, self) {
  if (!inField(pos) || solidAt(pos.x, pos.y)) return false;
  if (inGate(pos, .35)) return false;   // open or shut, a gate's place stays clear: it may close again
  if (goals.some(g => Math.hypot(pos.x - g.x, pos.y - g.y) < g.r + .3)) return false;
  if (L.src.some(q => Math.hypot(pos.x - q.x, pos.y - q.y) < .7)) return false;
  if ((L.cur || []).some(q => Math.hypot(pos.x - q.x, pos.y - q.y) < .8)) return false;
  if (zoneAt(pos)) return false;
  if (tools.some(q => q !== self && Math.hypot(pos.x - q.x, pos.y - q.y) < .8)) return false;
  return true;
}
function moveTool(t, p) {
  if (L.pads) {
    const pad = L.pads.find(q => Math.hypot(q.x - p.x, q.y - p.y) < 1.1 && !tools.some(o => o !== t && o.pad === q));
    if (pad && pad !== t.pad) { t.pad = pad; t.x = pad.x; t.y = pad.y; Snd.tick(2); }
    return;
  }
  if (validSpot(p, t)) {
    if (Math.hypot(p.x - (t.lastTick || t).x, p.y - (t.lastTick || t).y) > .6) { t.lastTick = { x: p.x, y: p.y }; Snd.tick(1, .5); }
    t.x = p.x; t.y = p.y; t.ghost = null;
  } else if (inField(p)) t.ghost = { x: p.x, y: p.y, at: performance.now(), why: goals.some(g => Math.hypot(p.x - g.x, p.y - g.y) < g.r + .3) ? 'tools can\'t go inside pools' : 'tools can\'t go here' };   // show where the finger is and why the tool waits
}
function tryPlace(p) {
  let type = curTool;
  if (!left(type)) type = Object.keys(L.tools).find(k => left(k));
  if (!type) { if (Object.keys(L.tools).length) dropHint('All tools placed. Drag one to move it, long-press it to pick it up.', true); return null; }
  let pos = { x: p.x, y: p.y }, pad = null;
  if (L.pads) {
    pad = L.pads.find(q => Math.hypot(q.x - p.x, q.y - p.y) < 1.1 && !tools.some(t => t.pad === q));
    if (!pad) { setHint('Tools only fit on the round pads.', true); return null; }
    pos = { x: pad.x, y: pad.y };
  }
  if (!validSpot(pos)) return null;
  const t = { type, x: pos.x, y: pos.y, a: type === 'pump' ? Math.PI / 2 : Math.atan2(H / 2 - pos.y, VW / 2 - pos.x), p: 1, pad, showP: 0 };
  tools.push(t); curTool = type; renderTools(); st0().edits++;
  try { navigator.vibrate && navigator.vibrate(8); } catch (e) {}
  if (type === 'pump') Snd.pluck(Math.floor(Math.random() * 5), .7); else Snd.thump(.8);
  return t;
}
function startGesture() {
  const [a, b] = [...ptrs.values()];
  // the first finger of a pinch may just have dropped a tool: take it back
  for (const q of ptrs.values()) if (q.fresh && performance.now() - q.t0 < 400 && !q.moved) {
    const i = tools.indexOf(q.tool); if (i >= 0) { tools.splice(i, 1); renderTools(); }
  }
  for (const q of ptrs.values()) if (q.mode === 'tool') q.mode = 'gesture';
  gesture = { d: Math.hypot(a.sx - b.sx, a.sy - b.sy), cx: (a.sx + b.sx) / 2, cy: (a.sy + b.sy) / 2, s: cam.s, x: cam.x, y: cam.y };
  for (const q of ptrs.values()) if (q.mode === 'pending' || q.mode === 'pan') q.mode = 'gesture';
}
ui.addEventListener('pointerdown', e => {
  e.preventDefault();
  if (sndPref && !Snd.on) Snd.setOn(true);
  try { ui.setPointerCapture(e.pointerId); } catch (_) {}
  const sx = e.clientX * dpr, sy = e.clientY * dpr, p = fromPx(sx, sy);
  const q = { sx, sy, start: p, moved: false };
  ptrs.set(e.pointerId, q);
  if (ptrs.size === 2) { startGesture(); return; }
  if (ptrs.size > 2) return;
  if (tall()) {
    const m = mapRect();
    if (sx >= m.mx - 12 * dpr && sx <= m.mx + m.mw + 12 * dpr && sy >= m.my && sy <= m.my + m.mh) { q.mode = 'scroll'; mapTo(sx, sy); return; }
  }
  if (ED) { edDown(q, p); if (!q.mode) q.mode = 'pending'; return; }
  if (zenOn()) { const z = zoneAt(p); if (z) Object.assign(q, { mode: 'swipe', zone: z, last: p, dist: 0, pts: [[sx, sy]] }); else q.mode = 'pending'; return; }   // eye mode: only swiping, nothing to place or pick by accident
  if (lastBubble && sx >= lastBubble.x0 && sx <= lastBubble.x1 && sy >= lastBubble.y0 && sy <= lastBubble.y1 && !noX(lastBubble.key)) {
    markHint(lastBubble.key); lastBubble = null; Snd.tick(5, .4); q.mode = 'gate'; return;   // tap an info hint to put it away
  }
  q.snap = snapState();
  if (detailed()) {   // detailed controls: tap selects, the panel under the selected tool does the rest, the tool never moves under the finger
    if (sel && !tools.includes(sel)) sel = null;
    if (sel) { const ph = panelHit(sel, sx, sy);
      if (ph === 'bin') { tools.splice(tools.indexOf(sel), 1); sel = null; renderTools(); Snd.pluck(0, .5); st0().edits++; tutMark('bin'); q.mode = 'gate'; return; }
      if (ph) { Object.assign(q, { mode: 'ctl', tool: sel, part: ph, dx: sel.x - p.x, dy: sel.y - p.y, ox: sel.x, oy: sel.y, turns: 0 }); return; } }
    const hb = tools.filter(t => Math.hypot(t.x - p.x, t.y - p.y) < Math.max(.8, 30 * dpr / cam.s)).sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    if (hb) { sel = hb; hb.showP = 2; Snd.tick(4, .4); q.mode = 'gate'; return; }
  }
  const hit = detailed() ? null : toolAt(p);
  if (hit) {
    Object.assign(q, { mode: 'tool', tool: hit.tool, part: hit.part, dx: hit.tool.x - p.x, dy: hit.tool.y - p.y });
    previewTool = hit.tool; previewUntil = performance.now() + 2500;
    if (hit.part === 'body') q.holdT0 = performance.now();
    if (hit.part === 'body') q.lp = setTimeout(() => {   // long press picks the tool up (a ring fills at the top first, see drawStrengthTop)
      if (ptrs.get(e.pointerId) !== q || q.moved || q.mode !== 'tool') return;
      const i = tools.indexOf(q.tool); if (i < 0) return;
      tools.splice(i, 1); renderTools(); q.removed = true; Snd.pluck(0, .5);
      try { navigator.vibrate && navigator.vibrate(14); } catch (_) {}
    }, HOLD_MS);
    return;
  }
  { const gt = gateAt(p);   // tap gates open and close by tapping; a tool under the finger still wins
    if (gt) { if (gateOpen.has(gt)) gateOpen.delete(gt); else gateOpen.add(gt); buildMask(maskCanvas.width, maskCanvas.height);
      Snd.tick(gateOpen.has(gt) ? 6 : 2, .7); markHint('gate-tap'); st0().edits++; q.mode = 'gate'; freeTools(); return; } }
  const z = zoneAt(p);
  if (z) { Object.assign(q, { mode: 'swipe', zone: z, last: p, dist: 0, pts: [[sx, sy]] }); return; }
  const zNear = nearZone(p, 1.2);   // a touch just beside a swipe area is a swipe that started a little off: light that area, place nothing
  if (zNear && !(detailed() && sel)) { zoneFlash = .6; zoneFlashZ = zNear; tutMark('outside'); q.mode = 'pending'; return; }
  if (detailed()) {
    if (sel) { sel = null; q.mode = 'gate'; tutMark('desel'); return; }   // a tap beside the selected tool lets go of it
    const nt = tryPlace(p);
    if (nt) { nt.p = 0; if (nt.type === 'pump' && nt.y + CROSS_D + .4 > H) nt.a = -Math.PI / 2;   /* near the top it starts aiming down, so its crosshair stays on screen */
      sel = nt; tutMark('place2'); if (placeRight(nt)) tutMark('place'); tutMark('tool'); q.mode = 'gate'; return; }
    if (inField(p) && Object.keys(L.tools).some(k => left(k))) setHint(goals.some(g => Math.hypot(p.x - g.x, p.y - g.y) < g.r + .3) ? 'tools can\'t go inside rings' : 'tools can\'t go here', true);
  }
  const t = tryPlace(p);
  if (t) { tutMark('tool'); if (t.type === 'pump') t.fresh = true; Object.assign(q, { mode: 'tool', tool: t, part: t.type === 'pump' ? 'aim' : 'body', dx: 0, dy: 0, fresh: true, t0: performance.now() }); return; }
  touches.push({ x: p.x, y: p.y, t: 1 }); if (L.zones) { zoneFlash = .6; zoneFlashZ = nearZone(p, Infinity); tutMark('outside'); }
  q.mode = 'pending';   // nothing placed: the touch does nothing more (a second finger makes it a pinch)
});
ui.addEventListener('pointermove', e => {
  lastPtrT = performance.now();
  const q = ptrs.get(e.pointerId); if (!q) return;
  q.sx = e.clientX * dpr; q.sy = e.clientY * dpr;
  const p = fromPx(q.sx, q.sy);
  if (gesture && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.sx - b.sx, a.sy - b.sy), cx = (a.sx + b.sx) / 2, cy = (a.sy + b.sy) / 2;
    cam.s = gesture.s * d / Math.max(1, gesture.d); camUser = true; glideId++;
    clampCam();
    cam.x = gesture.x - (cx - gesture.cx) / cam.s; cam.y = gesture.y + (cy - gesture.cy) / cam.s;
    clampCam();
    return;
  }
  if (q.mode === 'scroll') { mapTo(q.sx, q.sy); return; }
  if (q.mode === 'ed') { edMove(q, p); return; }
  if (q.mode === 'ctl') { ctlMove(q, p); return; }
  if (!q.moved && Math.hypot(p.x - q.start.x, p.y - q.start.y) * cam.s > 8 * dpr) q.moved = true;
  if (!q.moved) return;
  if (q.mode === 'tool') {
    const t = q.tool;
    previewTool = t; previewUntil = performance.now() + 2500;
    if (q.part === 'aim') {
      const d = Math.hypot(p.x - t.x, p.y - t.y);
      if (d > .3) {
        delete t.fresh;
        if (t.type !== 'pump') t.ka = Math.atan2(p.y - t.y, p.x - t.x); else t.a = Math.atan2(p.y - t.y, p.x - t.x);
        q.aimed = true; if (t.lock) q.turned = true;
        if (!t.lock) t.p = Math.round(Math.max(.3, Math.min(2, t.type !== 'pump' ? (d - RING0) / RING_K : (d - AIM0) / AIM_K)) * 20) / 20;   // 5% steps
        { const a = Math.atan2(p.y - t.y, p.x - t.x); if (t.tsA0 === undefined) t.tsA0 = a, t.tsP0 = t.p; t.tsTurn = Math.max(t.tsTurn || 0, Math.abs(Math.atan2(Math.sin(a - t.tsA0), Math.cos(a - t.tsA0)))); if (!t.lock) t.tsPow = Math.max(t.tsPow || 0, Math.abs(t.p - t.tsP0)); if (t.lock) t.tsLockTurn = Math.max(t.tsLockTurn || 0, Math.abs(Math.atan2(Math.sin(a - (t.tsLA0 ??= a)), Math.cos(a - t.tsLA0)))); }
        t.showP = 2;
        if (Math.abs(t.p - (t.pTick || 0)) > .09) { t.pTick = t.p; Snd.tick(Math.round(t.p * 3), .45); }
        else if (Math.abs(t.a - (t.aTick || 0)) > .4) { t.aTick = t.a; Snd.tick(3, .3); }
      }
    } else moveTool(t, { x: p.x + q.dx, y: p.y + q.dy });
  } else if (q.mode === 'swipe') {
    const dx = p.x - q.last.x, dy = p.y - q.last.y;
    if (zoneAt(p) === q.zone) {
      const tNow = performance.now(), dtv = Math.max(4, tNow - (q.lt || tNow - 16)) / 1000; q.lt = tNow;
      const sp = Math.hypot(dx, dy) / dtv, f = Math.min(tune.swipe ?? 2, Math.max(.15, sp / SWIPE_FULL));   // fast flicks push up to 2x (the new solvers carry a push less far); a slow drag pushes less: the water under a slow finger would otherwise collect push after push and spin up far too much
      swipes.push({ x: p.x, y: p.y, dx: dx * f, dy: dy * f }); if (q.pts && q.pts.length < 200) q.pts.push([q.sx, q.sy]);
      const mv = Math.hypot(dx, dy);
      q.dist += mv; q.total = (q.total || 0) + mv; lastStrokeT = performance.now();
      if (!q.seg) q.seg = { x: 0, y: 0, len: 0, back: 0 };   // scribbling back and forth: every turn-around after a real swipe starts a new one
      const sl = Math.hypot(q.seg.x, q.seg.y), along = sl > 1e-6 ? (dx * q.seg.x + dy * q.seg.y) / sl : 0;
      if (q.seg.len > .6 && along < -mv * .5) { q.seg.back += mv; if (q.seg.back > .25) { if (!done) { strokes++; markHint('stir'); } q.seg = { x: dx, y: dy, len: mv, back: 0 }; } }
      else { q.seg.x += dx; q.seg.y += dy; q.seg.len += mv; if (along > 0) q.seg.back = 0; }
      if (q.dist > 1.6) { q.dist = 0; Snd.whoosh(.6); }
    } else { zoneFlash = .4; zoneFlashZ = q.zone; }
    q.last = p;
  } else if ((q.mode === 'pending' && ED) || q.mode === 'pan') {   // one finger never moves the view in play: only the two-finger pinch does (the editor still pans)
    if (q.mode === 'pending') { q.mode = 'pan'; q.cy0 = cam.y; q.cx0 = cam.x; q.sx0 = q.sx; q.sy0 = q.sy; camUser = true; }
    cam.y = q.cy0 + (q.sy - q.sy0) / cam.s; cam.x = q.cx0 - (q.sx - q.sx0) / cam.s; clampCam();
  }
});
function up(e) {
  const q = ptrs.get(e.pointerId); ptrs.delete(e.pointerId);
  if (ptrs.size < 2) { if (gesture) viewSettled(); gesture = null; }
  if (!q) return;
  if (q.tool && q.tool.fresh) delete q.tool.fresh;   // a plain tap leaves it pointing up at 100%
  if (q.mode === 'swipe' && (q.seg ? q.seg.len : q.total || 0) > .6 && !done) { strokes++; markHint('stir'); }
  if (q.mode === 'swipe' && (q.total || 0) > .6) {
    const cur = L.tut && L.tut.find(s => !tutDone.has(s.k)), lng = q.total > 5;
    if (cur && cur.k === 'swipe' && lng) flashNote('Too long: make a short swipe'); else if (cur && cur.k === 'long' && !lng) flashNote('Too short: swipe farther across');
    tutMark(lng ? 'long' : 'swipe'); if (CTRL_LAB) handNote(q); }
  if ((q.mode === 'ctl' && q.part === 'slider' && q.moved) || (q.mode === 'tool' && q.part === 'aim' && q.aimed && q.tool && !q.tool.lock)) strLinger = { tool: q.tool, until: performance.now() + 1100 };   // a quick drag must not lose the number
  if (q.mode === 'ctl' && q.moved && midHold && L.midStop) { const p = q.tool.p ?? 1, lo = L.midStop.lowMin || 0;   // the water goes on once the pull sits in the asked range
    if (p <= L.midStop.low + 1e-6 && p >= lo - 1e-6) { midHold = false; tutMark(L.midStop.step); Snd.bell(1, .5); } else if (p < lo) flashNote(tr0(`A bit more: between ${pc(lo)} and ${pc(L.midStop.low)}, or it can't pull the ink in.`), 3500); }
  if (q.mode === 'ctl' && q.moved && q.tool && L.name === 'c-stars' && !tutDone.has('place') && placeRight(q.tool, true)) tutMark('place');
  if (q.mode === 'ctl' && q.moved) { st0().edits++; if (q.didPower) tutMark('power'); if (q.tool && (q.tool.p ?? 1) >= 1.95) tutMark('max'); if (q.didAim) tutMark('aim'); if (q.didMove) tutMark('move'); }
  if (q.mode === 'tool') {
    if (q.fresh) tutMark('qplace2'); if (q.fresh && q.aimed) tutMark('qplace');
    else if (q.part === 'aim' && q.aimed) { const t = q.tool; if (t.lock) { if ((t.tsLockTurn || 0) > .8) tutMark('qturnL'); } else { tutMark('qturnU'); if ((t.tsTurn || 0) > .8 && (t.tsPow || 0) > .5) tutMark('qdot'); } }   // qdot: turned it and changed its strength, in one drag or several
    if (q.part === 'body' && q.moved && !q.removed) tutMark('qmove'); if (q.removed) tutMark('qhold'); }
  if (q.mode === 'tool' && q.moved && !q.fresh) st0().edits++;
  if (q.aimed) { aimDrags++; if (aimDrags >= 3) markHint('aim'); if (q.turned) markHint('turn'); if (aimDrags > 6) markHint('strength'); }
  if (q.snap && q.snap !== snapState()) { editMark = { t: levelTime, f: goals.map(g => g.fill || 0) }; undoStack.push(q.snap); if (undoStack.length > 40) undoStack.shift(); markHint('undo-tip'); }
  clearTimeout(q.lp);
  if (q.mode === 'ed') { edUp(q); return; }
  if (q.mode === 'tool' && !q.moved && !q.fresh && q.part === 'body' && !q.removed) {   // tap: lock or unlock the strength
    const t = q.tool; t.lock = !t.lock; t.showP = 1.8; if (t.lock) { markHint('lock'); tutMark('qlock'); } else tutMark('qunlock'); Snd.tick(t.lock ? 7 : 3, .6);
    dropHint(t.lock ? 'Strength locked: dragging the dot only turns it. Tap again to unlock, long-press to pick it up.' : 'Unlocked.', true);
  }
  if (q.removed) { st0().edits++; markHint('remove'); }
  if (q.mode === 'tool' && q.moved && q.part === 'body') markHint('move');
}
ui.addEventListener('pointerup', up);
ui.addEventListener('pointercancel', e => { if (ptrs.has(e.pointerId) && L) { const S = st0(); S.cuts = (S.cuts || 0) + 1; } up(e); });   // the phone took the finger away: counted, it explains drags that stop   // the browser or the app around it took the finger away (counted: the drag-stops-moving reports)
ui.addEventListener('wheel', e => {
  e.preventDefault();
  const sx = e.clientX * dpr, sy = e.clientY * dpr, before = fromPx(sx, sy);
  cam.s *= Math.exp(-e.deltaY * .0015); camUser = true; glideId++; clampCam(); clearTimeout(zoomWheelT); zoomWheelT = setTimeout(viewSettled, 500);
  const after = fromPx(sx, sy);
  cam.x += before.x - after.x; cam.y += before.y - after.y; clampCam();
}, { passive: false });
addEventListener('keydown', e => {
  if (/^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;   // typing a comment must not switch levels
  if (e.key === 'ArrowLeft') $('prev').click();
  if (e.key === 'ArrowRight') $('next').click();
});



// ---------------------------------------------------------------- mechanic overlays and on-object hints
// a hint sits on the object the first time a mechanic appears, until that level is solved once
const shownHints = new Set();
const markHint = k => { if (!seen.has('h:' + k)) markSeen('h:' + k); };
// ---- one hint at a time: everything that wants to say something registers here, the first one wins
// action hints stay until the action is done (markHint), info hints step aside after a few seconds
const ACTION = new Set(['place', 'placeD', 'aim', 'move', 'remove', 'lock', 'turn', 'gate-tap', 'stir', 'strength', 'undo', 'restart', 'undo-tip']);
let lastBubble = null;
let hintCands = [], hintNow = null, hintSince = 0, lastStrokeT = -1e9;
const noX = k => GATED.has(k);
function objHint(key, x, y, text) {
  if (done || ED || CTRL_LAB || seen.has('h:' + key)) return;
  const [px, py] = toPx(x, y); hintCands.push({ key, px, py, text });
}
let lockTipUntil = 0, lockTipAt = null;
function drawLockTip() { if (!lockTipAt || performance.now() > lockTipUntil) return; ctx.save(); hintBubble(Math.max(150 * dpr, Math.min(cw - 150 * dpr, lockTipAt[0])), lockTipAt[1], 'developer settings disabled', null, [lockTipAt[2], lockTipAt[3]]); ctx.restore(); }
function drawStrengthTop() {   // while a finger changes a tool's strength, show it big at the top where the finger does not cover it
  const now = performance.now(), hq = [...ptrs.values()].find(q => q.mode === 'tool' && q.part === 'body' && !q.moved && !q.removed && q.holdT0 && now - q.holdT0 > 200);
  if (hq) {   // a long press: the finger sits on the pump and would hide a ring there, so the ring fills up here
    const tl = $('tutl'); holdPill(cw / 2, slotTop() + 21 * dpr, Math.min(1, (now - hq.holdT0 - 200) / (HOLD_MS - 200))); return true;
  }
  return drawStrengthTop2(now);
}
function holdPill(x, y, k) {
    const text = tr0('Picking it up…');
    ctx.save(); ctx.font = `600 ${15 * dpr}px Outfit, sans-serif`; const h = 30 * dpr, w = ctx.measureText(text).width + 26 * dpr + h;
    ctx.fillStyle = 'rgba(8,10,24,.92)'; ctx.strokeStyle = 'rgba(255,160,180,.8)'; ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill(); ctx.stroke();
    const rx = x - w / 2 + h * .62, rr = 8 * dpr; ctx.strokeStyle = 'rgba(255,255,255,.18)'; ctx.lineWidth = 3 * dpr; ctx.beginPath(); ctx.arc(rx, y, rr, 0, 6.283); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,160,180,.95)'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(rx, y, rr, -Math.PI / 2, -Math.PI / 2 + k * 6.283); ctx.stroke();
    ctx.fillStyle = '#ffd9e0'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + h * .3, y); ctx.restore();
}
function drawStrengthTop2(now) {
  const note = pz && pz.dry && !pz.end ? 'Watch the ring: no ink comes in, so it slowly empties' : flashN && now < flashN.until ? flashN.text : L.tut && !done ? tutNote : null;
  if (note) {   // a lesson note: what to watch, where no finger covers it; wraps to two lines on a narrow screen
    const text = tr0(note); ctx.save(); ctx.font = `600 ${14 * dpr}px Outfit, sans-serif`;
    const maxW = cw - 40 * dpr, words = text.split(' '), lines = [''];
    for (const w of words) { const tl = lines[lines.length - 1] ? lines[lines.length - 1] + ' ' + w : w; if (ctx.measureText(tl).width > maxW && lines[lines.length - 1]) lines.push(w); else lines[lines.length - 1] = tl; }
    const lh = 18 * dpr, h = lines.length * lh + 12 * dpr, w = Math.min(cw - 16 * dpr, Math.max(...lines.map(l => ctx.measureText(l).width)) + 26 * dpr), x = cw / 2, tlb = $('tutl'), y = slotTop() + h / 2 + 6 * dpr;
    ctx.fillStyle = 'rgba(8,10,24,.92)'; ctx.strokeStyle = 'rgba(190,225,255,.7)'; ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(h / 2, 15 * dpr)); else ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e8f2ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; lines.forEach((l, i) => ctx.fillText(l, x, y - h / 2 + 6 * dpr + lh * (i + .5))); ctx.restore(); return true;
  }
  const q = [...ptrs.values()].find(q => (q.mode === 'tool' && q.part === 'aim' && q.aimed && q.tool && !q.tool.lock) || (q.mode === 'ctl' && q.part === 'slider' && q.moved)) || (strLinger && now < strLinger.until && tools.includes(strLinger.tool) ? strLinger : null); if (!q) return false;
  const t = q.tool, pct = pc(t.p ?? 1), text = (typeof tr === 'function' ? tr(t.type === 'pump' ? 'Pump strength' : 'Drain pull') : (t.type === 'pump' ? 'Pump strength' : 'Drain pull')) + '  ' + pct + '%';
  ctx.save(); ctx.font = `600 ${15 * dpr}px Outfit, sans-serif`; const w = ctx.measureText(text).width + 26 * dpr, h = 30 * dpr, x = cw / 2, tl = $('tutl'), y = slotTop() + h / 2 + 6 * dpr;   /* never under the lesson checklist */
  ctx.fillStyle = 'rgba(8,10,24,.92)'; ctx.strokeStyle = 'rgba(190,225,255,.7)'; ctx.lineWidth = 1.2 * dpr;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else ctx.rect(x - w / 2, y - h / 2, w, h); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#e8f2ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y); ctx.restore(); return true;
}
function slotTop() {   // the one place for notes and tips: under the checklist, or under the top row and the ? button
  const tl = $('tutl'); if (tl && !tl.hidden) return tl.getBoundingClientRect().bottom * dpr;
  const hb = $('helpb'), t = $('top'); return Math.max(t ? t.getBoundingClientRect().bottom : 0, hb ? hb.getBoundingClientRect().bottom : 0) * dpr;
}
function drawHintSlot() {
  if (spotOn) { hintCands = []; return; }
  if (drawStrengthTop()) { hintCands = []; return; }
  drawLockTip();
  const busy = performance.now() - lastStrokeT < 1800;   // mid-stroke, eyes are on the finger: hold info back
  const c = hintCands.find(h => !busy || h.key === hintNow || noX(h.key) || ACTION.has(h.key)); hintCands = [];   // a hint already on screen stays put
  if (!c) { hintNow = null; lastBubble = null; return; }
  const now = performance.now();
  if (!hintNow || hintNow !== c.key) { hintNow = c.key; hintSince = now; }
  shownHints.add(c.key);
  hintBubble(cw / 2, null, c.text, c.key, c.tgt);   /* every tip sits in the slot at the top, where no finger covers it; a thin line points at what it is about */
}
function hintBubble(px, py, text, key, tgt) {
  if (typeof tr === 'function') text = tr(text);
  ctx.save(); ctx.font = `600 ${14 * dpr}px Outfit, sans-serif`;
  if (key && !noX(key)) text += '  ×';
  const maxW = Math.min(cw - 24 * dpr, 340 * dpr), lines = [];   // wrap long hints onto a second line instead of running off screen
  for (const word of text.split(' ')) { const l = lines.length ? lines[lines.length - 1] + ' ' + word : word; if (lines.length && ctx.measureText(l).width + 24 * dpr <= maxW) lines[lines.length - 1] = l; else lines.push(word); }
  const lh = 18 * dpr, w = Math.max(...lines.map(l => ctx.measureText(l).width)) + 24 * dpr, h = lines.length * lh + 12 * dpr, a = 1;   // the same quiet pill as every other note
  px = Math.max(w / 2 + 6 * dpr, Math.min(cw - w / 2 - 6 * dpr, px)); py = py === null ? slotTop() + h / 2 + 6 * dpr : Math.max(topPad + h / 2 + 4 * dpr, Math.min(ch - botPad - h / 2 - 4 * dpr, py));
  lastBubble = { key, x0: px - w / 2 - 6 * dpr, x1: px + w / 2 + 6 * dpr, y0: py - h / 2 - 6 * dpr, y1: py + h / 2 + 6 * dpr };
  if (tgt) {   // thin pointer down to the button it is about
    ctx.globalAlpha = a * .8; ctx.strokeStyle = 'rgba(190,225,255,.7)'; ctx.lineWidth = 1.2 * dpr; ctx.setLineDash([2 * dpr, 4 * dpr]);
    ctx.beginPath(); ctx.moveTo(px, tgt[1] < py ? py - h / 2 : py + h / 2); ctx.lineTo(tgt[0], tgt[1]); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(190,225,255,.9)'; ctx.beginPath(); ctx.arc(tgt[0], tgt[1], 2.6 * dpr, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = a; ctx.fillStyle = 'rgba(8,10,24,.92)'; ctx.strokeStyle = 'rgba(190,225,255,.7)'; ctx.lineWidth = 1.2 * dpr;
  ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(px - w / 2, py - h / 2, w, h, Math.min(h / 2, 15 * dpr)); else ctx.rect(px - w / 2, py - h / 2, w, h); ctx.fill(); ctx.stroke();
  ctx.globalAlpha = 1; ctx.fillStyle = '#e8f2ff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, px, py + (i - (lines.length - 1) / 2) * lh)); ctx.restore();
}
function shapePx(o) {   // outline of an obstacle on screen
  const [tx] = toPx(-M, 0), [, hh] = toPx(0, -M);
  ctx.save(); ctx.translate(tx, 0); ctx.beginPath(); regPath(ctx, cam.s, cam.s, hh - 0, o); ctx.restore();
}
function drawMechanics(u, t) {
  for (const f of L.fx || []) {
    ctx.save(); ctx.beginPath();
    let cx, cy;
    if (f.r) { const [x, y] = toPx(f.x, f.y); ctx.arc(x, y, f.r * u, 0, 6.283); cx = f.x; cy = f.y; }
    else { const [x, y] = toPx(f.x, f.y + f.h); if (ctx.roundRect) ctx.roundRect(x, y, f.w * u, f.h * u, .25 * u); else ctx.rect(x, y, f.w * u, f.h * u); cx = f.x + f.w / 2; cy = f.y + f.h / 2; }
    const [px, py] = toPx(cx, cy);
    if (f.t === 'filter') {
      ctx.fillStyle = inkCss(f.ink, .07); ctx.fill(); ctx.setLineDash([2 * dpr, 6 * dpr]); ctx.lineDashOffset = -t * 6 * dpr;
      ctx.strokeStyle = inkCss(f.ink, .7); ctx.lineWidth = 2.2 * dpr; halo(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = inkCss(f.ink, .9); ctx.beginPath(); ctx.arc(px, py, 5 * dpr, 0, 6.283); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 1.6 * dpr; ctx.beginPath(); ctx.moveTo(px - 8 * dpr, py + 8 * dpr); ctx.lineTo(px + 8 * dpr, py - 8 * dpr); ctx.stroke();
      ctx.restore(); objHint('filter', cx, cy + .95, `keeps out ${INK_NAMES[f.ink]}`); continue;
    }
    if (f.t === 'conv') {
      ctx.fillStyle = inkCss(f.to, .06); ctx.fill(); ctx.setLineDash([5 * dpr, 5 * dpr]); ctx.lineDashOffset = -t * 8 * dpr;
      ctx.strokeStyle = inkCss(f.to, .55); ctx.lineWidth = 1.8 * dpr; halo(); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = inkCss(f.from, .95); ctx.beginPath(); ctx.arc(px - 9 * dpr, py, 4.5 * dpr, 0, 6.283); ctx.fill();
      ctx.fillStyle = inkCss(f.to, .95); ctx.beginPath(); ctx.arc(px + 9 * dpr, py, 4.5 * dpr, 0, 6.283); ctx.fill();
      ctx.restore(); objHint('conv', cx, cy + .95, `${INK_NAMES[f.from]} turns ${INK_NAMES[f.to]}`); continue;
    }
    if (f.t === 'thick') {
      ctx.fillStyle = 'rgba(190,150,240,.08)'; ctx.fill(); ctx.clip();
      ctx.strokeStyle = 'rgba(210,180,255,.2)'; ctx.lineWidth = 1.3 * dpr;
      const x0 = f.r ? f.x - f.r : f.x, y0 = f.r ? f.y - f.r : f.y, w = f.r ? 2 * f.r : f.w, h = f.r ? 2 * f.r : f.h;
      for (let gy = y0 + .3; gy < y0 + h; gy += .6) {   // slow, lazy streaks like syrup
        ctx.beginPath(); for (let gx = x0; gx <= x0 + w + .01; gx += .2) { const [qx, qy] = toPx(gx, gy + .09 * Math.sin(gx * 1.7 + t * .5 + gy * 2)); if (gx === x0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy); } ctx.stroke(); }
      ctx.restore(); objHint('thick', cx, cy, 'thick, slow water'); continue;
    }
    ctx.restore();
  }
  for (const o of L.obs || []) if (o.gate) {
    const open = gateIsOpen(o), tap = o.gate === 'tap' || o.gate.tap;
    ctx.save(); shapePx(o);
    ctx.setLineDash(open ? [2 * dpr, 7 * dpr] : [7 * dpr, 4 * dpr]); ctx.lineDashOffset = open ? 0 : -t * 5 * dpr; ctx.lineWidth = 2.2 * dpr;
    ctx.strokeStyle = tap ? `rgba(255,214,120,${open ? .35 : .9})` : `rgba(220,235,255,${open ? .22 : .75})`; halo(); ctx.stroke();
    if (!tap && !open && goals[o.gate.goal]) {   // a thread to the pool that opens it
      const g = goals[o.gate.goal], [ax, ay] = toPx(o.x, o.y), [bx, by] = toPx(g.x, g.y);
      ctx.setLineDash([1.5 * dpr, 6 * dpr]); ctx.lineDashOffset = -t * 8 * dpr; ctx.strokeStyle = 'rgba(220,235,255,.35)'; ctx.lineWidth = 1.5 * dpr;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.restore();
    const top = o.t === 'c' || o.t === 'p' ? o.r : Math.max(o.h, o.w) / 2;
    objHint(tap ? 'gate-tap' : 'gate-goal', o.x, o.y + Math.min(top, 1.2) + .6, tap ? 'tap to open and close' : 'opens when its ring is full');
  }
  for (const o of L.lights || []) {
    const [x, y] = toPx(o.x, o.y), lit = litSet.has(o);
    ctx.save();
    if (lit) { const g = ctx.createRadialGradient(x, y, 0, x, y, 1.3 * u); g.addColorStop(0, inkCss(o.litInk || 0, .55)); g.addColorStop(1, inkCss(o.litInk || 0, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 1.3 * u, 0, 6.283); ctx.fill(); }
    const r = .34 * u * (lit ? 1 : .85 + .1 * Math.sin(t * 2 + o.x)), rot = t * .3;
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = rot + k * Math.PI / 4, rr = k % 2 ? r * .38 : r; const qx = x + Math.cos(a) * rr, qy = y + Math.sin(a) * rr; k ? ctx.lineTo(qx, qy) : ctx.moveTo(qx, qy); }
    ctx.closePath(); ctx.fillStyle = lit ? 'rgba(255,255,255,.95)' : 'rgba(220,230,255,.12)'; ctx.fill();
    ctx.strokeStyle = 'rgba(235,242,255,.85)'; ctx.lineWidth = 1.3 * dpr; halo(); ctx.stroke(); ctx.restore();
    if (!lit) objHint('lantern', o.x, o.y - .95, 'touch it with ink');
  }
  for (const d of L.cur || []) if (d.type === 'drain' && d.to !== undefined && L.src[d.to]) {
    const e = L.src[d.to], [ax, ay] = toPx(d.x, d.y), [bx, by] = toPx(e.x, e.y);
    ctx.save(); ctx.setLineDash([2 * dpr, 9 * dpr]); ctx.lineDashOffset = -t * 14 * dpr; ctx.strokeStyle = 'rgba(230,236,255,.4)'; ctx.lineWidth = 2 * dpr;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.quadraticCurveTo((ax + bx) / 2, Math.min(ay, by) - 30 * dpr, bx, by); ctx.stroke(); ctx.restore();
    objHint('portal', (d.x + e.x) / 2, Math.max(d.y, e.y) + .9, 'what this drain swallows comes out there');
  }
  if (L.hold && goals.length > 1) {   // linked pools: a thread shows they count together
    ctx.save(); ctx.setLineDash([3 * dpr, 6 * dpr]); ctx.lineDashOffset = -t * 6 * dpr;
    for (let i = 1; i < goals.length; i++) { const a = goals[i - 1], b = goals[i], d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const [ax, ay] = toPx(a.x + (b.x - a.x) / d * a.r, a.y + (b.y - a.y) / d * a.r), [bx, by] = toPx(b.x - (b.x - a.x) / d * b.r, b.y - (b.y - a.y) / d * b.r);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.strokeStyle = HALO; ctx.lineWidth = (1.6 + HALO_W) * dpr; ctx.stroke();   // dark underlay keeps it visible over bright ink
      ctx.strokeStyle = 'rgba(220,235,255,.6)'; ctx.lineWidth = 1.6 * dpr; ctx.stroke(); }
    ctx.restore();
  }
  if (L.dens) objHint('dens', VW / 2, H - 1.2, [L.dens.some(v => v > 0) ? 'grains sink' : '', L.dens.some(v => v < 0) ? 'bubbles rise' : ''].filter(Boolean).join(', '));
  liveHints();
}
// teaching while you play: each hint appears where and when it matters, and is gone once used
let aimDrags = 0, fsTipL = null, fsTipUntil = 0;
function pointAt(el, key, text, push) {   // a hint about a button: bubble over the middle of the screen, a thin line down to the button
  if (!el || done || ED || (!push && seen.has('h:' + key))) return null;
  const r = el.getBoundingClientRect(); if (!r.width) return null;
  const up = r.top * dpr > ch / 2;   // buttons low on screen get the bubble above them, high ones below
  let py = (up ? r.top - 58 : r.bottom + 58) * dpr;
  const dn = $('done'); if (up && dn && dn.classList.contains('show')) { const d = dn.getBoundingClientRect(); if (d.width && py > (d.top - 40) * dpr) py = (d.top - 40) * dpr; }   // keep clear of the next button
  const c = { key, px: cw / 2, py, text, tgt: [(r.left + r.width / 2) * dpr, (up ? r.top - 2 : r.bottom + 2) * dpr] };
  if (push !== false) hintCands.push(c); return c;
}
function screenHint(key, px, py, text) {
  if (done || ED || seen.has('h:' + key)) return;
  hintCands.push({ key, px, py, text });
}
let edits0 = 0;
const stuck = () => !(L.look || L.rimpick || L.choose) && (levelTime > 150 || st0().edits - edits0 >= 25);   // never in a level where you only pick something (look, ring style, controls)   // a long time or many changes in this level
const toolOf = k => tools.find(t => t.type === k);
const dotAt = (k, fb) => { const t = toolOf(k); if (!t) return fb; const h = aimPos(t); return [h.x, h.y - .8]; };
const TUT = {
  'First Swipes': [
    { k: 'stir', text: 'swipe the water', n: 3, cnt: () => strokes, gate: true, at: () => [L.src[0].x + 1.5, L.src[0].y + 4], done: () => strokes >= 3 },
    { k: 'fills', text: 'ink flowing in fills the ring', at: () => [goals[0].x, goals[0].y - goals[0].r - .8], done: () => false }],
  'First Light': [
    { k: 'place', text: 'touch the water and drag: place and aim a pump', gate: true, at: () => [L.src[0].x + 1.2, L.src[0].y + 2.6], done: () => tools.some(t => !t.fresh) && aimDrags >= 1 },
    { k: 'aim', text: 'drag the dot to aim it again', n: 3, cnt: () => aimDrags, gate: true, at: () => dotAt('pump', [L.src[0].x + 1.2, L.src[0].y + 2.6]), done: () => aimDrags >= 3 }],
  'Decoy': [{ k: 'remove', text: 'this pump is in the way: long-press it to pick it up', gate: true, at: () => { const t = tools.find(t => t.decoy); return t ? [t.x, t.y - .9] : [5, 6]; }, done: () => !tools.some(t => t.decoy) }],
  'Pull': [{ k: 'moveD', text: 'drag the drain up next to the pool', gate: true, at: () => { const t = toolOf('drain'); return t ? [t.x, t.y + 1] : [5, 6]; },
    done: () => tools.some(t => t.type === 'drain' && Math.hypot(t.x - goals[0].x, t.y - goals[0].y) < 3) }],   // drain strength is taught in Stretch, where it is needed
  'Stir': [{ k: 'stir', text: 'swipe the water in the dashed zone', at: () => { const z = L.zones[0]; return [z.x + z.w / 2, z.y + z.h / 2]; }, done: () => strokes > 0 }],
  'Half and Half': [{ k: 'bars', text: 'inside: the mix arriving right now', at: () => [goals[0].x, goals[0].y - goals[0].r - 2.2], done: () => false },
    { k: 'sym', text: 'same strength on both sides: an even mix', at: () => [goals[0].x, goals[0].y - goals[0].r - 2.2], done: () => false }],
  'Two to One': [{ k: 'asym', text: 'one pump stronger: more of its colour', at: () => [goals[0].x, goals[0].y - goals[0].r - 2.2], done: () => false }],
  'Sorter': [{ k: 'lockS', text: 'tap the pump to lock it: re-aim it without adding power', at: () => { const t = toolOf('pump'); return t ? [t.x, t.y - .9] : [5, 6]; }, done: () => tools.some(t => t.lock) }],
  'Paint': [{ k: 'slowpaint', text: 'a gentle pull gives the box time to repaint', at: () => { const f = L.fx[0]; return [f.x + f.w / 2, f.y - .8]; }, done: () => false }],
  'Alternating': [{ k: 'lock', text: 'tap the pump to lock its strength', at: () => { const t = tools[0]; return t ? [t.x, t.y - .9] : [5, 6]; }, done: () => tools.some(t => t.lock) }]
};
const TUT_KEYS = new Set(Object.values(TUT).flat().map(t => t.k));
const GATED = new Set(Object.values(TUT).flat().filter(t => t.gate).map(t => t.k));
let tutGate = false;
function tutorial() {   // the first unfinished step of this level's tutorial, if any
  tutGate = false;
  const steps = TUT[L.name]; if (!steps || done || ED) return;
  for (const st of steps) {
    if (st.done()) { markHint(st.k); continue; }
    if (seen.has('h:' + st.k) && !st.gate) continue;
    tutGate = !!st.gate;
    const text = st.text + (st.n ? `  ${Math.min(st.cnt(), st.n)}/${st.n}` : '');
    if (st.pill) pointAt(st.pill === 'tool' ? $('tools').querySelector('.tool') : $(st.pill), st.k, text, true);
    else { const pos = st.at(); if (!pos) return; const [px, py] = toPx(pos[0], pos[1]); hintCands.push({ key: st.k, px, py, text }); }
    return;
  }
}
const fogged = g => !!L.fog && L.fog.some(f => { const l = L.lights && L.lights[f.lamp]; return !(l && litSet.has(l)) && g.x > f.x && g.x < f.x + f.w && g.y > f.y && g.y < f.y + f.h; });
const fogA = new Map();   // fog patch -> current opacity, fades out once its lantern is lit
const fogCache = new Map();
function fogPatch(w, h) {
  const key = Math.round(w) + 'x' + Math.round(h) + 'x' + dpr; let c = fogCache.get(key); if (c) return c;
  if (fogCache.size > 12) fogCache.clear();
  const pad = 30 * dpr; c = document.createElement('canvas'); c.width = Math.ceil(w + 2 * pad); c.height = Math.ceil(h + 2 * pad);
  const g = c.getContext('2d'); g.fillStyle = 'rgb(17,20,36)';
  try { g.filter = `blur(${10 * dpr}px)`; } catch (e) {}
  g.fillRect(pad, pad, w, h); g.filter = 'none'; g.fillRect(pad + 14 * dpr, pad + 14 * dpr, w - 28 * dpr, h - 28 * dpr);
  fogCache.set(key, c); return c;
}
function drawFog(t) {
  if (!L.fog) return;
  for (const f of L.fog) {
    const lamp = L.lights && L.lights[f.lamp], clear = lamp && litSet.has(lamp);
    const a = Math.max(0, (fogA.get(f) ?? 1) - (clear ? .012 : 0)); fogA.set(f, a);
    if (a <= 0) continue;
    const [x, y] = toPx(f.x, f.y + f.h), u = cam.s;
    ctx.save(); ctx.globalAlpha = a;
    ctx.drawImage(fogPatch(f.w * u, f.h * u), x - 30 * dpr, y - 30 * dpr);   // blurred once and reused: a live canvas blur cost weak phones a third of their frame rate
    // slow drifting wisps so it reads as mist, not as a hole
    ctx.beginPath(); ctx.rect(x, y, f.w * u, f.h * u); ctx.clip();
    for (let k = 0, nk = tier >= 2 ? 4 : 9; k < nk; k++) {
      const fx = f.x + f.w * (((k * .37 + t * (.008 + k * .002)) % 1.4) - .2), fy = f.y + f.h * ((k * .61 + .1 * Math.sin(t * .2 + k)) % 1), [qx, qy] = toPx(fx, fy);
      const r = (1.6 + (k % 3) * .7) * u, gr = ctx.createRadialGradient(qx, qy, 0, qx, qy, r);
      gr.addColorStop(0, 'rgba(120,135,190,.10)'); gr.addColorStop(1, 'rgba(120,135,190,0)');
      ctx.fillStyle = gr; ctx.fillRect(qx - r, qy - r, 2 * r, 2 * r);
    }
    ctx.restore();
    if (lamp && !clear && f === L.fog[0] && !goals.some(fogged)) objHint('fog', f.x + f.w / 2, f.y + f.h / 2, 'light the lantern to clear the mist');
  }
}
function nudge(key, x, y, text) {   // a tip with a thin line to the thing it is about
  if (done || ED || seen.has('h:' + key)) return; const [px, py] = toPx(x, y), up = py > topPad + 110 * dpr;
  hintCands.push({ key, px: cw / 2, py: py + (up ? -64 : 64) * dpr, text, tgt: [px, py + (up ? -10 : 10) * dpr] });
}
function waterHeld() { return !!(window.__eddyPause || spotOn || parOn || midHold); }   // anything that stops the water on purpose: never read as a slow phone
function placeRight(t, quiet) {   // Stars for power: the drain has to sit on the ring's right, or its pull never runs through the ring (Marius, 3 Dec)
  if (!L || L.name !== 'c-stars' || !goals[0]) return true; const g = goals[0], ok = t.x > g.x + g.r * .6 && Math.abs(t.y - g.y) < g.r * 1.6 && Math.hypot(t.x - g.x, t.y - g.y) < g.r + 2.4;
  if (!ok && !quiet) flashNote(tr0('Right next to the ring, on its right side: drag the drain there'), 3200); return ok;
}
let editMark = null, midHold = false, midShown = false;   // midStop: a lesson stops the water partway and waits for one change
function midStopCheck() {
  const m = L.midStop; if (!m || midShown || done || spotOn) return;
  const open = L.tut && L.tut.find(s => !tutDone.has(s.k)); if (!open || open.k !== (m.wait || m.step) || !goals[0] || goals[0].fill < m.fill) return;
  midShown = midHold = true; if (m.wait) tutMark(m.wait);   // a selected drain stays selected: its slider is right there
  startSpot([{ el: 'pw', title: 'Now turn it down', text: `Full strength so far: the bar is red, that is <b>one star</b>. Only the time <b>while the ring fills</b> counts, as an average. ${sel ? 'Use its slider and turn it' : 'Tap the drain and turn it'} down to <b>${m.lowMin ? pc(m.lowMin) + '–' + pc(m.low) : pc(m.low) + ' or less'}</b>: the water waits for you. The number at the bottom left is your power right now; the bar shows the average that counts.` }]);
}   // the rings' fill at the last change, to notice a change that made things worse
function ctrlNudges() {   // a tip only when play shows something was missed: once each, and never during a lesson
  if (done || spotOn || parOn) return;
  if (strokeLevel() && L.par !== undefined && strokes > L.par && !L.nopar) pointAt($('wash'), 'overpar', 'too many swipes? hold ↺ to start over');   // even in a lesson: this is how restarting is learnt
  if (editMark && undoStack.length && levelTime - editMark.t > 2 && levelTime - editMark.t < 8 && goals.some((g, i) => !g.full && editMark.f[i] > .15 && g.fill < editMark.f[i] - .08)) pointAt($('wash'), 'undo', 'that made it worse? tap ↺ to undo the last change');
  if (!tutAll()) return;
  const tried = st0().edits - edits0 >= 1 || strokes > 0;
  const tapG = (L.obs || []).find(o => o.gate === 'tap' || (o.gate && o.gate.tap));
  if (tapG && levelTime > (tried ? 20 : 40)) nudge('gate-tap', tapG.x, tapG.y, 'gates open and close with a tap');
  const goalG = (L.obs || []).find(o => o.gate && o.gate.goal !== undefined && !gateIsOpen(o));
  if (goalG && levelTime > 30) nudge('gate-goal', goalG.x, goalG.y, 'opens when its ring is full');
  const lamp = (L.lights || []).find(o => !litSet.has(o));
  if (lamp && !litSet.size && levelTime > 25) nudge(L.fog && goals.some(fogged) ? 'fogpool' : 'lantern', lamp.x, lamp.y, L.fog && goals.some(fogged) ? 'light the lantern with ink to find the pool' : 'touch it with ink: it lights up');
  const zero = tools.find(t => !t.fresh && (t.p ?? 1) === 0 && t !== sel);
  if (zero && levelTime > 10) nudge('zero', zero.x, zero.y, 'at 0 it does nothing: tap it and use its slider');
  if (L.src.some(s => s.amount && (srcUsed.get(s) || 0) >= s.amount)) pointAt($('wash'), 'dry', 'ran dry? hold this to start over');
  if ($('easy') && !easyNow() && goals.some(g => isMixGoal(g) && !g.done) && (levelTime > 90 || st0().edits - edits0 >= 15)) pointAt($('easy'), 'easy', 'hard to hit the mix? the easy mix has wider bands, one star at most');
  if (stuck()) pointAt($('next'), 'skip', 'stuck? › skips ahead, ‹ goes back');
}
function liveHints() {
  const pump = tools.find(t => t.type === 'pump' && !t.fresh);
  if (pump && !CTRL_LAB) { const h = aimPos(pump); objHint('aim', h.x, h.y + .7, 'drag the dot to aim'); }
  const LAB = !!window.EDDY_LAB;
  if (!fsTipL) { fsTipL = L; seen.delete('h:fs'); }   // every time the game is opened
  if (L === fsTipL && !fsTipUntil && levelTime > 3 && $('teach').hidden) fsTipUntil = levelTime + 6;   // after the title and any welcome card
  if (!CTRL_LAB && L === fsTipL && levelTime < fsTipUntil && !tools.length && !strokes && !$('fs').hidden) {   // a few seconds after opening: offer full screen before anything else
    const c = pointAt($('fs'), 'fs', 'tip: full screen', false); if (c) hintCands.unshift(c); }
  if (CTRL_LAB) { midStopCheck(); ctrlNudges(); return; }   // the lessons' checklist does the explaining; after the lessons, tips come only from what the player has not found yet
  if (pump && seen.has('h:aim') && !LAB) objHint('strength', aimPos(pump).x, aimPos(pump).y + .7, 'dot farther out: stronger pump');
  if (pump && seen.has('h:strength') && tools.length && !LAB) objHint('move', pump.x, pump.y - .8, 'drag a pump to move it');
  if (pump && seen.has('h:move') && !LAB) objHint('remove', pump.x, pump.y - .8, 'long-press a pump to remove it');
  if (L.src.some(s => s.cyc) && pump && aimDrags >= 3) objHint('lock', pump.x, pump.y - .8, 'tap the pump to lock its strength');
  if (pump && pump.lock && seen.has('h:lock')) objHint('turn', aimPos(pump).x, aimPos(pump).y + .7, 'now dragging the dot only turns it');
  const req = goals.find(g => g.req && !g.done);
  if (req && L.name === 'Half and Half' && fillN === 0 && levelTime > 6) objHint('recipe', req.x, req.y + req.r + .9, 'dividing lines in the grey, then it fills');
  if (L.hold && goals.length > 1) objHint('hold', (goals[0].x + goals[1].x) / 2, Math.max(goals[0].y, goals[1].y) + 2, 'linked rings: they only count when all are full at once');
  for (const c of L.cur || []) if (c.type === 'pump' && (c.pulse || c.sweep)) { objHint(c.pulse ? 'pulse' : 'sweep', c.x, c.y + (c.r || 1) + .8, c.pulse ? 'this current comes and goes' : 'this current sweeps from side to side'); break; }
  if (L.fog && goals.some(fogged)) { const f = L.fog[0], l = L.lights && L.lights[f.lamp]; if (l && !litSet.has(l)) objHint('fogpool', l.x, l.y + 1, 'light the lantern to find the pool'); }
  if (L.src.some(s => s.amount && (srcUsed.get(s) || 0) >= s.amount) && !done) pointAt($('wash'), 'dry', 'ran dry? hold this to start over');
  const dr = (L.cur || []).find(t => t.type === 'drain');
  if (L.tools.drain && L.tools.pump && tools.some(t => t.type === 'drain' && !t.fresh) && left('pump') > 0 && curTool !== 'pump' && !tools.some(t => t.type === 'pump')) {   // a drain is down: remind that a pump is still in the box, until they pick it
    const b = document.querySelector('#tools .tool[data-k="pump"]'); if (b) pointAt(b, 'pumpleft', 'you can still place a pump: tap here'); }
  const cy = L.src.find(s => s.cyc); if (cy) objHint('cycle', cy.x, cy.y - 1, 'changes colour; the arc counts down');
  if (L.zones && L.zones.length && !strokes && !tools.length && !Object.keys(L.tools || {}).length) { const z = L.zones[0]; objHint('stir', z.x + z.w / 2, z.y + z.h / 2, 'swipe the water'); }
  { const b = $('wash').getBoundingClientRect(), bx = (b.left + b.width / 2) * dpr, by = (b.top - 18) * dpr;
    if (undoStack.length >= 2 && !L.tut) pointAt($('wash'), 'undo', 'tap to undo the last change');
    else if (seen.has('h:undo') && undoStack.length >= 4) pointAt($('wash'), 'restart', 'hold to start over'); }
  if (LAB && !done && stuck()) pointAt($('next'), 'skip', 'stuck? › skips ahead, ‹ goes back');
  if (LAB && CHAPTERS[L.ch].name === 'Moving parts' && L.k === 0 && levelTime > 8) {   // halfway through: invite a look at the other style
    pointAt($('lookb'), 'look', 'try the other look'); }
  if (LAB && $('easy') && (levelTime > 60 || st0().edits - edits0 >= 12) && goals.some(g => isMixGoal(g) && !g.done)) pointAt($('easy'), 'easy', 'too fiddly? easy mix: wider bands, one star');
  if (tall()) { const m = mapRect(); screenHint('map', m.mx + m.mw / 2 - 40 * dpr, m.my + 14 * dpr, 'drag here to look around'); }
}
// ================================================================ onboarding: a short card the first time a mechanic appears,
// and a ghost finger showing the first gesture until the player tries it
const TEACH = {
  'First Light': [['Fill the pool', 'Glowing ink flows from the <b>source</b>. Steer it into the <b>ring</b>: the pool fills while ink pours in, and slowly empties when it stops.'],
    ['Pumps', '<b>Touch the water</b> to place a pump and keep your finger down to point it. Its <b>dot</b> sets the strength: farther out is stronger.'],
    ['Moving and locking', 'Drag a pump to <b>move</b> it. <b>Long-press</b> it until the ring closes to pick it up.<br><b>Tap</b> it to <b>lock its strength</b>: the pump gets a golden ring and dragging it only turns the pump. Tap again to unlock.']],
  lock: [['New: locking a pump', 'Tap a pump to <b>lock its strength</b>: the dot gets a golden ring and dragging it only turns the pump. Tap again to unlock. <b>Hold</b> a pump to pick it up.']],
  'Shelf': [['Stars', 'Every pump costs <b>power</b>, its strength. The meter at the bottom shows it. Power only counts while ink fills a pool, so trying things out before the ink arrives is free.<br>Stay at or below the gold mark, the <b>par</b>, for three stars.']],
  'Fork': [['A full pool stays full', 'Once a pool is full it is done. Then you can send the stream somewhere else.']],
  'Half and Half': [['Recipes', 'This pool wants a <b>mix</b>. Inside it you see the mix arriving right now, and the more ink arrives, the bigger it gets.<br>The <b>rim</b> is the recipe: coloured parts must be that colour, <b>grey parts can be either</b>. The pool only fills while the dividing lines of your mix point into the grey.']],
  'Undertow': [['Drains', 'Rings with arrows pointing in are <b>drains</b>. They pull water toward them and swallow the ink. Steer around them.']],
  'Pull': [['Your own drain', 'Place a drain like a pump. It draws everything toward it, so the ink follows. Its <b>dot</b> sets how hard it pulls.']],
  'Brush': [['Stirring', 'No tools here. <b>Swipe your finger</b> through the water to push it, and the ink rides along.<br>No par here: however you get it there, it counts.']],
  'Stir': [['Stirring', 'No tools here. <b>Swipe your finger</b> inside the dashed zone to push the water.']],
  'Tides': [['Changing colours', 'This source <b>switches colour</b>. The arc around it counts down to the next one, in the colour that comes next.']],
  hold: [['Linked pools', 'Pools joined by a thread are <b>linked</b>. A linked pool does <b>not</b> stay full on its own: it keeps leaking until <b>all linked pools are full at the same time</b>. Solid rings are full right now. Pools without a link stay full as usual.']],
  'Relay': [['Chains', 'Pools drink whatever reaches them. A full pool lets the ink pass on to the next one.']],
  'Ascent': [['Big tanks', 'Pinch to zoom, drag with two fingers or use the bar on the right to scroll.']]
};
const DEMO = {
  'First Light': { from: [5, 5.8], to: [6.1, 10] },
  'Pull': { from: [2.6, 14.4] },
  'Stir': { from: [3.4, 9.4], to: [6.8, 11.4] },
  'Brush': { from: [2.2, 5.5], to: [6.4, 11.5] },
  'First Swipes': { from: [3.6, 5.5], to: [6.6, 11] }
};
let seen = new Set();
try { seen = new Set(JSON.parse(LS.getItem('eddy-seen') || '[]')); } catch (e) {}
let levelSeen = new Set(), levelSeenOf = '', labFresh = false;   // what this level showed for the first time (cards, help, firsts), so the Lab's restart can show it all again
const markSeen = k => { seen.add(k); if (L && levelSeenOf === L.name) levelSeen.add(k); try { LS.setItem('eddy-seen', JSON.stringify([...seen])); } catch (e) {} };
let teachQ = [], teachTimer = 0, demoT0 = 0, demoOff = false;
const WELCOME = [['Thanks for testing!', 'This is an early test of <b>Eddy</b>. It shows the game idea and its mechanics, a short chapter for each, so expect rough edges. Your feedback is what this is for.<br>Your progress is saved in this browser: you can stop anytime and pick up where you left off.<br>When you are done, or anytime in between, open <b>Menu → Feedback → Save as a file</b> and send it to me. Thank you! Marius']];
function showTeach() {
  const c = teachQ.shift(), el = $('teach');
  if (!c) { el.hidden = true; demoT0 = performance.now(); return; }
  el.querySelector('h3').innerHTML = c[0] + (c.n > 1 ? `<span class="step">${c.i}/${c.n}</span>` : '');
  el.querySelector('.tx').innerHTML = `<p>${c[1]}</p>`;
  el.querySelector('button').textContent = teachQ.length ? 'Next' : 'Got it';
  el.hidden = false;
}
$('teach').querySelector('button').onclick = () => { Snd.tick(4, .5); showTeach(); };
// ================================================================ spotlight: the first time something new appears, the water waits,
// the screen darkens around it and a large card says what it is. '?' replays the current level's cards.
const OBJ = {
  W: (x, y, r) => () => [x, y, r],
  G: i => () => { const g = goals[i]; return g && [g.x, g.y, g.r + .5]; },
  S: f => () => { const s = typeof f === 'number' ? L.src[f] : L.src.find(f); return s && [s.x, s.y, 1]; },
  C: f => () => { const c = (L.cur || []).find(f); return c && [c.x, c.y, (c.r || 1) + .6]; },
  O: f => () => { const o = (L.obs || []).find(f); return o && [o.x, o.y, Math.max(o.r || 0, (o.w || 0) / 2, (o.h || 0) / 2, .8) + .4]; },
  F: f => () => { const o = (L.fx || []).find(f); return o && [o.x + o.w / 2, o.y + o.h / 2, Math.max(o.w, o.h) / 2 + .3]; },
  T: () => () => { const t = tools[0]; return t && [t.x, t.y, 1.2]; },
  near: (i, dx, dy, r) => () => { const s = L.src[i]; return s && [s.x + dx, s.y + dy, r]; },
  mid: () => () => { const s = L.src[0], g = goals[0]; return s && g && [(s.x + g.x) / 2, (s.y + g.y) / 2, 2.2]; }
};
const INTRO = [
  { el: 'helpb', text: 'Tap <b>?</b> anytime to see again how the current level works.' },
  { el: 'noteb', text: 'Something confusing, fun or broken? Tap here to <b>leave a comment</b> on this level. It goes into the file you send me at the end.' },
  { el: 'burger', text: 'The <b>menu</b> has all levels, the full explanations, and <b>Feedback → Save as a file</b> for sending me your results.' }];
const SPOT = {
  'Your Look': [{ el: 'lookb', title: 'Your look', text: 'Pick the look you like: a colour for each ink, the glow and the style. Swipe the water to see them. You can change them anytime with this button.' }],
  'First Swipes': [
    { t: OBJ.S(0), text: 'Glowing ink flows out of this <b>source</b>.' },
    { t: OBJ.G(0), text: 'Get the ink into this <b>ring</b>. The pool fills while ink pours in, and slowly empties when none arrives.' },
    { t: OBJ.mid(), text: 'No tools here: <b>swipe your finger</b> through the water to push it. The ink rides along.' }],
  'Two Pools': [
    { t: OBJ.G(0), text: 'These pools are picky. The <b>coloured part of the rim</b> shows which colour a pool wants. Inside you see what is arriving right now.' }],
  'First Light': [
    { el: '.tool', text: 'Now you have a <b>pump</b>. This shows how many you can still place.' },
    { t: OBJ.near(0, 1.2, 2.6, 1.3), text: '<b>Touch the water</b> to place a pump. Keep your finger down and <b>drag</b> to point it. It pushes the water the way it points.', anim: 'place' },
    { t: OBJ.G(0), text: 'Push the ink into the ring.' }],
  'Reach': [{ t: OBJ.G(0), title: 'Strength', text: 'This pool is far away. Drag a pump\'s <b>dot farther out</b> to make it stronger. The number next to it shows the strength.', anim: 'strength' }],
  'Fork': [{ t: OBJ.O(o => o.t === 'p'), text: 'One pump, two pools. A stream that hits the <b>wedge</b> is split in two. A full pool stays full.' }],
  'Two Colours': [{ el: '.tool', text: 'Two streams with a wall between them, and <b>two pumps</b>. Each stream needs its own.' }],
  'Gentle': [{ el: 'pw', title: 'Less power', text: 'Here the par is only <b>0.6</b>. The pool is close, so a gentle pump is enough: pull its <b>dot in close</b> and it gets weaker and cheaper.', anim: 'weaker' }],
  'Detour': [{ t: OBJ.T(), text: 'This pump sits in a useless spot. <b>Drag the pump itself</b> to move it somewhere better.', anim: 'move' }],
  'Stretch': [{ t: OBJ.C(c => c.type === 'drain'), text: 'This drain belongs to the level, and it steals your ink. Place yours by the pool and make it <b>stronger</b>: drag the dot on its <b>ring</b> farther out.', anim: 'ring' }],
  'Second Light': [
    { el: 'pw', title: 'Power', text: 'This meter shows your <b>power</b>: the strength of all your pumps added up.' },
    { el: 'pw', text: 'It only counts <b>while ink fills a pool</b>: your score is the <b>average</b> power during the filling. Before the ink arrives, everything is free.', anim: 'average' },
    { el: 'pw', text: 'The gold mark is the <b>par</b>: stay at or below it for three stars. Here it is 2.0, and one pump can never use more, so three stars are yours.' }],
  'Decoy': [{ t: OBJ.T(), text: 'This pump was already here, and it is in the way. <b>Long-press</b> it until the ring closes to pick it up.', anim: 'hold' }],
  'Pull': [
    { t: OBJ.T(), text: 'A <b>drain</b> pulls water toward it and swallows ink. Drag it to move it.', anim: 'move' }],
  'Bait': [{ t: OBJ.C(c => c.type === 'drain'), text: 'Lead the ink around this drain. While you place or turn a pump, the <b>orange dots</b> show where the water will flow.', anim: 'preview' }],
  'Half and Half': [
    { t: OBJ.G(0), text: 'This pool wants a <b>mix</b>. Inside it you see the mix that is arriving right now.' },
    { t: OBJ.G(0), text: 'The <b>rim</b> is the recipe: coloured parts must be that colour, <b>grey parts can be either</b>. Keep the dividing lines of your mix in the grey.' },
    { el: 'easy', text: 'Too fiddly? <b>Easy mix</b> makes the grey parts wider, for one star at most.' }],
  'Wedge': [{ t: OBJ.O(o => o.spin), text: 'Some shapes <b>move</b>. This one keeps turning.' }],
  'Pendulum': [{ t: OBJ.O(o => o.slide), text: 'This one <b>swings</b> back and forth.' }],
  'Gust': [{ t: OBJ.C(c => c.pulse), text: 'This current <b>comes and goes</b>. You can only swipe below it, so use its pauses.' }],
  'Lighthouse': [{ t: OBJ.C(c => c.sweep), text: 'This current <b>sweeps</b> from side to side.' }],
  'River': [{ t: OBJ.C(() => true), text: '<b>Currents</b> push the water by themselves. This one runs all the time.' }, { t: OBJ.G(0), text: 'Tools cannot go inside pools, so place yours next to them.' }],
  'Sediment': [{ t: OBJ.S(0), text: 'Ink with dark <b>grains</b> in it is heavy and sinks.' }],
  'Bubbles': [{ t: OBJ.S(0), text: 'Ink with <b>bubbles</b> in it is light and rises.' }],
  'Doorway': [{ t: OBJ.O(o => o.gate !== undefined), text: 'A <b>gate</b>. Tap it to open or close it.' }],
  'Chain': [{ t: OBJ.O(o => o.gate !== undefined), text: 'This gate <b>opens by itself</b> once its pool is full.' }],
  'Sorter': [
    { t: OBJ.S(s => s.cyc), text: 'This source <b>changes colour</b>. The arc around it counts down to the next colour.' },
    { t: OBJ.near(0, 0, 3, 1.4), text: 'Tip: tap a placed pump to <b>lock its strength</b>. Then dragging its dot only turns it.' }],
  'Sieve': [{ t: OBJ.F(f => f.t === 'filter'), get text() { return `This band lets water through but <b>keeps out ${INKS[2].name}</b> ink.`; } }],
  'Paint': [{ t: OBJ.F(f => f.t === 'conv'), text: 'Ink that passes this box <b>changes colour</b>: blue turns pink.' }],
  'Wormhole': [
    { t: OBJ.C(c => c.to !== undefined), text: 'What this drain swallows…' },
    { t: OBJ.S(s => s.portal), text: '…pours out again here.' }],
  'Spark': [
    { t: () => { const l = L.lights && L.lights[0]; return l && [l.x, l.y, 1]; }, text: 'A <b>lantern</b>. Touch it with ink to light it.' },
    { t: () => { const f = L.fog && L.fog[0]; return f && [f.x + f.w / 2, f.y + f.h / 2, Math.min(f.w, f.h) / 2]; }, text: 'Lit lanterns clear the <b>mist</b>. Something is hidden in it.' }],
  'One Shot': [
    { t: OBJ.S(s => s.amount), text: 'This source <b>runs out</b>. Set up your pumps first, then let it flow.' },
    { el: 'wash', text: 'If it ran dry, <b>hold</b> this button to start the level over.' }],
  'Honey': [{ t: OBJ.F(f => f.t === 'thick'), text: 'The streaked water is <b>thick and slow</b>.' }],
  'Three Inks': [{ text: 'No goal here: the same ink three times, in three lanes. At the top it just floats, in the middle it has <b>bubbles</b> and rises, at the bottom it has <b>grains</b> and sinks. Swipe them and compare.' }],
  'Seesaw': [{ t: OBJ.G(0), text: 'These pools are <b>linked</b> (see the thread between them). Linked pools <b>keep leaking</b> until <b>all of them are full at the same time</b>. Pools without a link still stay full.' }]
};
let spotOn = false, spotQ = [], spotI = 0, spotAnim = 0, spotAfter = null;
function spotTarget(st) {   // -> [cx, cy, R] in CSS px, or null for a card without a spotlight
  if (st.el) {
    const e = st.el[0] === '.' ? document.querySelector('#tools ' + st.el) : $(st.el);
    if (!e) return undefined; const r = e.getBoundingClientRect(); if (!r.width) return undefined;
    return r.width > r.height * 2.5 ? [r.left + r.width / 2, r.top + r.height / 2, Math.max(r.width, r.height) / 2 + 10, r.width / 2 + 12, r.height / 2 + 12] : [r.left + r.width / 2, r.top + r.height / 2, Math.max(r.width, r.height) / 2 + 10];
  }
  if (!st.t) return null;
  const w = st.t(); if (!w) return undefined;
  const [px, py] = toPx(w[0], w[1]);
  if (px < 0 || px > cw || py < topPad * .7 || py > ch - botPad * .5) return undefined;   // off screen in a big tank: skip rather than point at nothing
  return [px / dpr, py / dpr, Math.max(28, w[2] * cam.s / dpr + 8)];
}

// ================================================================ little looping animations on spotlight cards: one gesture and what it does, so it is not only words
let animRun = 0;
const GOAL_ANIMS = { gfill: 6, gcolour: 7, gpie: 9, glinked: 14, sweak: 16, savg: 11, smix: 15, sswipe: 8 }, goalAnimS = {};
function goalAnim(kind, T, W, H) {   // the rings, drawn by the game's own code; returns where a swiping finger is, or nothing
  const per = GOAL_ANIMS[kind], t = T % per, cyc = Math.floor(T / per), u = 20, sw = (x0, x1) => [x0 + (x1 - x0) * ((T * 1.6) % 1), 0];
  const S = goalAnimS[kind] && goalAnimS[kind].cyc === cyc ? goalAnimS[kind] : (goalAnimS[kind] = { cyc, last: t, gs: null });
  const dt = Math.max(0, Math.min(.1, t - S.last)); S.last = t;
  const say = (text, x, y, col = '#e8f2ff') => { ctx.save(); ctx.font = '600 12px Outfit, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = col; txt(tr0(text), x, y); ctx.restore(); };
  const stream = (x0, y0, x1, y1, ink, a = 1, ph = T * .7, front = 1) => {   // ink flowing in, eaten where it meets the ring; ph runs faster for a stronger push, front is how far it got yet
    if (a <= 0) return; ctx.save();
    for (let k = 0; k < 9; k++) { const f = (ph + k / 9) % 1; if (f > front) continue; const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f + Math.sin(k * 5 + T * 2) * 3;
      ctx.globalAlpha = a * Math.min(1, f * 4) * (f > .85 ? (1 - f) / .15 : 1); ctx.fillStyle = inkCss(ink, .95); ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 6.283); ctx.fill(); }
    ctx.restore(); };
  const ring = (o) => Object.assign({ x: 5, y: 13, r: 1.3, fill: 0, done: false, full: false, glow: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, lblBelow: true }, o);
  if (kind === 'gfill') {   // ink flows in and fills it; with no ink coming in it slowly empties
    const g = S.gs || (S.gs = ring({ fill: .1, inks: [0], frac: [1, 0, 0] })), x = W * .66, y = 52, inflow = t < 3.4; g.tot = inflow ? .3 : 0;
    g.fill = Math.max(.05, Math.min(.8, g.fill + (inflow ? .15 : -.09) * dt)); g.glow += ((inflow ? .7 : 0) - g.glow) * .2;
    stream(24, 70, x - g.r * u * .7, y + 6, 0, inflow ? 1 : Math.max(0, 1 - (t - 3.4) * 3));
    drawGoalAt(g, x, y, g.r * u, u, T);
    say(inflow ? 'ink flows in: the ring eats it and fills' : 'no ink comes in: it slowly empties', W / 2, H - 14);
    return inflow ? [...[40 + 60 * ((T * 1.2) % 1), 74], 1, 1] : null;
  }
  if (kind === 'gcolour') {   // a pink ring: blue does not fill it, pink does
    const g = S.gs || (S.gs = ring({ fill: .12, req: [[0, .3], [.7, 1], [0, 1]], inks: [0, 1] })), x = W * .62, y = 48, blue = t < 3.2;
    judge(g, blue ? [.3, .01, 0] : [.02, .3, 0]); g.fill = Math.max(.1, Math.min(.85, g.fill + (g.need ? -.02 : .16) * dt)); g.glow += ((g.need ? 0 : .7) - g.glow) * .2;
    stream(24, 48, x - g.r * u * .8, y, blue ? 0 : 1);
    drawGoalAt(g, x, y, g.r * u, u, T);
    return null;
  }
  if (kind === 'gpie') {   // the pie shows the mix arriving; when its line points into the grey band, the mix is right
    const g = S.gs || (S.gs = ring({ fill: .1, req: [[.35, .65], [0, 1], [.35, .65]], inks: [0, 2] })), x = W / 2, y = 50;
    const b = .5 + .42 * Math.sin(t / per * 6.283 * 1.5 + .3);
    judge(g, [b * .35, 0, (1 - b) * .35]); g.fill = Math.max(.05, Math.min(.9, g.fill + (g.need ? -.02 : .14) * dt)); g.glow += ((g.need ? 0 : .7) - g.glow) * .2;
    stream(18, 30, x - g.r * u * .8, y - 4, 0, Math.min(1, b * 1.6)); stream(W - 18, 30, x + g.r * u * .8, y - 4, 2, Math.min(1, (1 - b) * 1.6));
    drawGoalAt(g, x, y, g.r * u, u, T);
    return null;
  }
  const stripC = (x, y, w, h, P, v, icon) => {   // the star bar as it looks in play (bottom left there): rating/most for three, then the zones
    const P2 = Math.round(P * 1.5), max = P * 2, zone = v <= P ? 0 : v <= P2 ? 1 : 2, C = ['159,230,168', '255,192,112', '255,138,138'];
    ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = '600 13px Outfit, sans-serif'; ctx.fillStyle = `rgb(${C[zone]})`;
    const a = icon + ' ' + v; ctx.fillText(a, x, y + h / 2); const aw = ctx.measureText(a).width; ctx.globalAlpha = .5; ctx.fillText('/' + P, x + aw, y + h / 2); ctx.globalAlpha = 1;
    const sx = x + 62, sw = w - 62, r = h / 2, X = q => sx + sw * Math.min(1, q / max), pill = () => { ctx.beginPath(); ctx.arc(sx + r, y + r, r, Math.PI / 2, Math.PI * 1.5); ctx.arc(sx + sw - r, y + r, r, -Math.PI / 2, Math.PI / 2); ctx.closePath(); };
    ctx.save(); pill(); ctx.clip();
    [[sx, X(P), 0], [X(P), X(P2), 1], [X(P2), sx + sw, 2]].forEach(([a, b, i]) => { ctx.fillStyle = `rgba(${C[i]},.075)`; ctx.fillRect(a, y, b - a, h); });
    if (v > 0) { const fx = X(v), g = ctx.createLinearGradient(sx, 0, fx, 0); g.addColorStop(0, `rgba(${C[zone]},.10)`); g.addColorStop(1, `rgba(${C[zone]},.38)`); ctx.fillStyle = g; ctx.fillRect(sx, y, fx - sx, h); ctx.fillStyle = `rgba(${C[zone]},.9)`; ctx.fillRect(fx - 1.6, y, 1.6, h); }
    ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(X(P), y, 1, h); ctx.fillRect(X(P2), y, 1, h);
    ctx.restore(); pill(); ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = 'center'; ctx.font = '9px Outfit, sans-serif';
    [[sx, X(P), '★★★'], [X(P), X(P2), '★★'], [X(P2), sx + sw, '★']].forEach(([a, b, st], i) => { ctx.fillStyle = i === zone ? '#ffd77a' : 'rgba(255,215,122,.38)'; ctx.fillText(st, (a + b) / 2, y + h / 2 + 1); });
    ctx.restore(); };
  const meterM = (x, y, w, sc, nowP, par) => stripC(x, y - 12, w + 12, 22, pc(par), pc(sc === null ? nowP : sc), '⚡');
  const parL = 1, seg = (x, a, b) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  if (kind === 'sswipe') {   // swipe levels: every swipe counts; at or under par, three stars
    const P = 3, zx = 14, zy = 22, zw = W - 28, zh = 58, rx = W - 44, ry = 46, sx = 30, sy = 46, at = [.5, 2.1, 3.7], n = at.filter(a => t > a + .9).length;
    const g = S.g || (S.g = ring({ fill: 0, inks: [0], frac: [1, 0, 0], r: .9 }));
    ctx.save(); ctx.fillStyle = 'rgba(205,225,255,.22)';
    for (let gx = zx + 6; gx < zx + zw; gx += 13) for (let gy = zy + 6; gy < zy + zh; gy += 13) { ctx.beginPath(); ctx.arc(gx, gy, 1.1, 0, 6.283); ctx.fill(); }
    const goal = n / 3, pos = (S.pos = (S.pos || 0) + (goal - (S.pos || 0)) * Math.min(1, dt * 3)), bx = sx + (rx - 20 - sx) * pos;
    ctx.fillStyle = inkCss(0, .9); ctx.beginPath(); ctx.arc(sx - 10, sy, 5, 0, 6.283); ctx.fill();
    ctx.fillStyle = inkCss(0, .45); ctx.beginPath(); ctx.ellipse(bx, sy, 16, 9, 0, 0, 6.283); ctx.fill(); ctx.restore();
    const filling = n === 3 && g.fill < 1; if (filling) g.fill = Math.min(1, g.fill + .5 * dt); g.tot = filling ? .3 : 0; g.glow += ((filling ? .7 : 0) - g.glow) * .2;
    drawGoalAt(g, rx, ry, 18, 20, T);
    stripC(10, 88, 150, 22, P, n, '〰');
    say(n < 3 ? 'every swipe counts' : 'in the green: three stars', W / 2, 11);
    const k = at.findIndex(a => t > a && t < a + .9);
    if (k < 0) return null;
    const m = seg(t, at[k], at[k] + .8), fx0 = sx + (rx - 20 - sx) * k / 3 - 14;
    return [fx0 + (rx - sx) / 3 * m, sy + 16 - 8 * Math.sin(m * 3.1), 1, 1];
  }
  if (kind === 'sweak' || kind === 'savg' || kind === 'smix') {   // stars: power counts only while the ring fills, as an average; a weaker drain scores lower
    const sx = 22, sy = 34, rx = W * .42, ry = 34, dx = W - 74, dy = 34, half = kind === 'sweak' ? per / 2 : per, tt = t % half, run = Math.floor(t / half);
    if (!S.g || S.run !== run) S.g = Object.assign(ring({ fill: 0, inks: [0], frac: [1, 0, 0], r: .9 }), { w: 0, n: 0, front: 0, ph: 0 }), S.run = run;
    const g = S.g;
    const p = kind === 'sweak' ? (run === 0 ? 2 : (tt < .8 ? 2 : 2 - 1.3 * seg(tt, .8, 1.6)))   // first run at full pull, second run turned down
      : kind === 'savg' ? (g.front < .75 ? 2 : 2 - 1.3 * seg(g.front, .75, 1))   // full while the ink travels, turned down as it arrives
      : (g.fill < .45 ? .6 : .6 + 1.4 * seg(g.fill, .45, .6));   // gentle, then turned up halfway through the filling
    const spd = .25 + .35 * p; g.ph += dt * spd; g.front = Math.min(1, g.front + dt * spd * .4);
    const filling = g.front >= 1 && g.fill < 1;
    if (filling) { const d = .16 * dt; g.fill = Math.min(1, g.fill + d); g.w += d * p; g.n += d; } g.tot = filling ? .3 : 0; g.glow += ((filling ? .7 : 0) - g.glow) * .2;
    ctx.save(); ctx.fillStyle = inkCss(0, .9); ctx.beginPath(); ctx.arc(sx, sy, 5, 0, 6.283); ctx.fill(); ctx.restore();
    stream(sx + 6, sy, rx - 16, ry, 0, g.fill < 1 ? 1 : 0, g.ph, g.front); stream(rx + 16, ry, dx - 14, dy, 0, filling ? .35 : 0, g.ph);
    drawGoalAt(g, rx, ry, 18, 20, T); drawDrainAt(dx, dy, p, 24, T, false); const pg = panelGeoAt(dx, dy, 24, W, H); drawPanelShape(pg, p);
    const sc = g.n > .02 ? g.w / g.n : null; meterM(10, 92, 120, sc, p, parL);
    const knob = pg.s0 + (pg.s1 - pg.s0) * p / 2, moving = kind === 'sweak' ? run === 1 && tt > .5 && tt < 1.9 : kind === 'savg' ? g.front > .65 && g.front < 1 : g.fill > .38 && g.fill < .66;
    return moving ? [knob, pg.cy, 1, 1] : null;
  }
  if (kind === 'glinked') {   // linked rings keep leaking until both are full at the same time
    const gs = S.gs || (S.gs = [ring({ fill: .2, r: 1.1, inks: [0], frac: [1, 0, 0] }), ring({ fill: .15, r: 1.1, inks: [0], frac: [1, 0, 0] })]), [A, B] = gs, xa = W * .3, xb = W * .7, y = 64;
    const inA = t < 3.2 || (t > 7 && t < 10.5), inB = t > 3.2 && t < 10.5, both = A.fill >= 1 && B.fill >= 1;   // slow enough to read along
    for (const [g, on] of [[A, inA], [B, inB]]) { if (!g.done) { g.fill = Math.max(0, Math.min(1, g.fill + (on ? (g === A && t < 3.2 ? .28 : .16) : -.07) * dt)); g.full = g.fill >= 1; g.glow += ((on ? .7 : 0) - g.glow) * .2; } }
    A.tot = inA && !A.done ? .3 : 0; B.tot = inB && !B.done ? .3 : 0;
    if (both && !A.done) { A.done = B.done = true; A.bloom = B.bloom = 2.2; }
    ctx.save(); ctx.setLineDash([3, 6]); ctx.lineDashOffset = -T * 6; ctx.beginPath(); ctx.moveTo(xa + A.r * u, y); ctx.lineTo(xb - B.r * u, y); ctx.strokeStyle = HALO; ctx.lineWidth = 1.6 + HALO_W; ctx.stroke(); ctx.strokeStyle = 'rgba(220,235,255,.6)'; ctx.lineWidth = 1.6; ctx.stroke(); ctx.restore();
    if (!A.done) { stream(xa - 50, 112, xa - 8, y + 12, 0, inA ? 1 : 0); stream(xb + 50, 112, xb + 8, y + 12, 0, inB ? 1 : 0); }
    drawGoalAt(A, xa, y, A.r * u, u, T); drawGoalAt(B, xb, y, B.r * u, u, T);
    say(A.done ? 'both full at the same time: done' : t < 3.2 ? 'one ring full…' : t < 7 ? '…but it leaks while the other is not full' : 'fill both at once', W / 2, 16);
    return null;
  }
  return null;
}
const TOOL_ANIMS = new Set(['sswipe', 'gfill', 'gcolour', 'gpie', 'glinked', 'sweak', 'savg', 'smix', 'place', 'strength', 'move', 'hold', 'qlock', 'dplace', 'dpower', 'daim', 'dmove', 'dbin', 'dpull', 'ddmove']);
function toolAnim(kind, T, W, H) {   // draws one frame and returns where the finger is: [x, y, visible, pressed]
  const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x), seg = (t, a, b) => ease((t - a) / (b - a));
  if (GOAL_ANIMS[kind]) return goalAnim(kind, T, W, H);
  if (kind[0] === 'd') {   // detailed controls
    const u = 24, t = T % 4;
    if (kind === 'ddmove') { const m = seg(t, .6, 2.6), x = 104 + 70 * m, y = 30 + 4 * m, p = 1; drawDrainAt(x, y, p, u, T, false); ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.8)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, .62 * u, 0, 6.283); ctx.stroke(); ctx.restore();
      const g = panelGeoAt(x, y, u, W, H); drawPanelShape(g, p); return [g.move[0], g.move[1], t < 3.2 ? 1 : 0]; }
    if (kind === 'dpull') { const x = 90, y = 30, p = .3 + 1.5 * seg(t, .6, 2.6); drawDrainAt(x, y, p, u, T, false); ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.8)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(x, y, .62 * u, 0, 6.283); ctx.stroke(); ctx.restore();
      const g = panelGeoAt(x, y, u, W, H); drawPanelShape(g, p); return [g.s0 + (g.s1 - g.s0) * p / 2, g.cy, t < 3.2 ? 1 : 0]; }
    let x = 80, y = 30, a = .25, p = .9, sel = true, show = true;
    if (kind === 'dplace') { p = 0; show = t > .5; sel = t > .9; }
    if (kind === 'dpower') p = 1.6 * seg(t, .6, 2.6);
    if (kind === 'daim') a = .25 + .9 * Math.sin(seg(t, .4, 3.2) * 3.14);
    if (kind === 'dmove') { x += 70 * seg(t, .6, 2.6); y -= 6 * seg(t, .6, 2.6); }
    if (kind === 'dbin') show = sel = t < 1.4;
    if (show) { if (sel && p > 0) drawFanAt(x, y, a, p, u); drawPumpD(x, y, a, p, u, T, sel); }
    const g = panelGeoAt(x, y, u, W, H); if (sel) drawPanelShape(g, p);
    if (kind === 'dplace') return [80, 30, t < 1 ? 1 : 0, t > .3 ? 1 : 0];
    if (kind === 'dpower') return [g.s0 + (g.s1 - g.s0) * p / 2, g.cy, t < 3.2 ? 1 : 0];
    if (kind === 'daim') return [x + Math.cos(a) * CROSS_D * u, y - Math.sin(a) * CROSS_D * u, t < 3.4 ? 1 : 0];
    if (kind === 'dmove') return [g.move[0], g.move[1], t < 3.2 ? 1 : 0];
    if (kind === 'dbin') return [g.bin[0], g.bin[1], t > .5 && t < 1.6 ? 1 : 0];
    return null;
  }
  const u = 20, dotAt = (x, y, a, p) => { const d = (AIM0 + p * AIM_K) * u; return [x + Math.cos(a) * d, y - Math.sin(a) * d]; };
  if (kind === 'place') {   // touch, keep the finger down, drag: the pump appears and points; the drag length is its strength
    const t = T % 4.4, x = 50, y = 95, k = seg(t, .9, 2.1), a = .15 + .45 * k, p = .3 + .7 * k, [hx, hy] = dotAt(x, y, a, p);
    if (t > .6) drawPumpQ(x, y, a, p, u, T, hx, hy, false, 1);
    return t < .6 ? [x, y, 1, t > .3 ? 1 : 0] : [hx, hy, t < 2.4 ? 1 : 0, 1];
  }
  if (kind === 'strength') { const x = 50, y = 85, a = .3, p = .5 + 1.5 * (.5 - .5 * Math.cos(T * 1.4)), [hx, hy] = dotAt(x, y, a, p); drawPumpQ(x, y, a, p, u, T, hx, hy, false, 2); return [hx, hy, 1, 1]; }
  if (kind === 'move') { const t = T % 4, m = seg(t, .8, 2.4), x = 60 + 100 * m, y = 90 - 20 * m, a = .5, [hx, hy] = dotAt(x, y, a, 1);
    ctx.save(); ctx.globalAlpha = .25; const [gx, gy] = dotAt(60, 90, a, 1); drawPumpQ(60, 90, a, 1, u, T, gx, gy, false, 0); ctx.restore(); drawPumpQ(x, y, a, 1, u, T, hx, hy, false, 0); return [x, y, t < 2.9 ? 1 : 0, t > .4 ? 1 : 0]; }
  if (kind === 'hold') { const t = T % 3.6, h = seg(t, .4, 1.8), gone = t > 1.9 ? Math.min(1, (t - 1.9) * 2) : 0, x = 70, y = 80, [hx, hy] = dotAt(x, y, .4, 1);
    ctx.save(); ctx.globalAlpha = 1 - gone; drawPumpQ(x, y, .4, 1, u, T, hx, hy, false, 0); ctx.restore();
    if (t < 1.9 && t > .4) holdPill(W / 2, 18, h);
    return [x, y, t < 2.2 ? 1 : 0, 1]; }
  if (kind === 'qlock') {   // tap the pump: its strength locks (gold ring on the dot); dragging the dot then only turns it
    const t = T % 5, lock = t > .8, a = t < 1.6 ? .3 : .3 + .8 * Math.sin(seg(t, 1.8, 4.2) * 3.14), x = 50, y = 85, [hx, hy] = dotAt(x, y, a, 1);
    drawPumpQ(x, y, a, 1, u, T, hx, hy, lock, 1);
    return t < 1.2 ? [x, y, t > .3 ? 1 : 0, t > .5 && t < .9 ? 1 : 0] : [hx, hy, t > 1.5 && t < 4.4 ? 1 : 0, 1];
  }
  return null;
}
function playAnim(cv, kind) {
  const id = cv._aid = (cv._aid || 0) + 1, dp = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth || 300, H = 120;
  cv.width = W * dp; cv.height = H * dp; const c = cv.getContext('2d'); c.scale(dp, dp);
  const ink = (a = 1) => `rgba(${INKS[0].rgb.map(v => Math.round(Math.min(1, v) * 255)).join(',')},${a})`, t0 = performance.now();
  const T_ = x => typeof tr === 'function' ? tr(x) : x;
  const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x), seg = (t, a, b) => ease((t - a) / (b - a));
  const ring = (x, y, r, fill) => { c.strokeStyle = 'rgba(255,255,255,.55)'; c.lineWidth = 1.5; c.setLineDash([3, 4]); c.beginPath(); c.arc(x, y, r, 0, 6.283); c.stroke(); c.setLineDash([]);
    if (fill > 0) { c.strokeStyle = ink(.95); c.lineWidth = 2.5; c.beginPath(); c.arc(x, y, r + 4, -1.571, -1.571 + fill * 6.283); c.stroke(); } };
  const jet = (x, y, a, len, wd, t) => {   // ink carried along the pump's push
    const g = c.createLinearGradient(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len); g.addColorStop(0, ink(.55)); g.addColorStop(1, ink(0));
    c.strokeStyle = g; c.lineWidth = wd; c.lineCap = 'round'; c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); c.stroke();
    c.fillStyle = ink(.9); for (let k = 0; k < 7; k++) { const f = (t * .9 + k / 7) % 1, d = f * len; c.globalAlpha = 1 - f; c.beginPath(); c.arc(x + Math.cos(a) * d + Math.sin(k * 7) * wd * .25, y + Math.sin(a) * d, 1.6, 0, 6.283); c.fill(); } c.globalAlpha = 1; };
  const pump = (x, y, a, p, dot = true) => {
    const d = 16 + p * 20, hx = x + Math.cos(a) * d, hy = y + Math.sin(a) * d;
    if (dot) { c.strokeStyle = 'rgba(225,242,255,.7)'; c.lineWidth = 1.2; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(x, y); c.lineTo(hx, hy); c.stroke(); c.setLineDash([]);
      c.fillStyle = '#eaf4ff'; c.beginPath(); c.arc(hx, hy, 3.5 + p * 1.5, 0, 6.283); c.fill(); }
    c.fillStyle = 'rgba(6,10,22,.9)'; c.strokeStyle = '#e1f2ff'; c.lineWidth = 1.5; c.beginPath(); c.arc(x, y, 8, 0, 6.283); c.fill(); c.stroke();
    c.strokeStyle = '#f0f8ff'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(x - Math.cos(a) * 4, y - Math.sin(a) * 4); c.lineTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5);
    c.moveTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); c.lineTo(x + Math.cos(a + 2.5) * 3, y + Math.sin(a + 2.5) * 3); c.moveTo(x + Math.cos(a) * 5, y + Math.sin(a) * 5); c.lineTo(x + Math.cos(a - 2.5) * 3, y + Math.sin(a - 2.5) * 3); c.stroke();
    return [hx, hy]; };
  const finger = (x, y, on = 1, press = 1) => { if (on <= 0) return; c.globalAlpha = on; c.fillStyle = `rgba(255,255,255,${.18 + .14 * press})`; c.strokeStyle = 'rgba(255,255,255,.75)'; c.lineWidth = 1.5;
    c.beginPath(); c.arc(x, y, 12, 0, 6.283); c.fill(); c.stroke(); c.globalAlpha = 1; };
  const label = (txt, x, y, col = '#ffe9bd', size = 12) => { c.font = `600 ${size}px Outfit, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = col; c.fillText(txt, x, y); };
  const meter = (x, y, w, v, par, stars) => { c.fillStyle = 'rgba(255,255,255,.12)'; c.fillRect(x, y, w, 6); c.fillStyle = v <= par + .05 ? 'rgba(140,230,170,.9)' : 'rgba(255,190,120,.9)'; c.fillRect(x, y, w * Math.min(1, v / 2.2), 6);
    c.fillStyle = '#ffd678'; c.fillRect(x + w * par / 2.2 - 1, y - 4, 2, 14); label('⚡ ' + v.toFixed(1), x - 26, y + 3, '#fff'); if (stars) label(stars, x + w + 26, y + 3, '#ffd678', 13); };
  const starsOf = (v, par) => v <= par + .05 ? '★★★' : v <= par * 1.5 + .05 ? '★★☆' : '★☆☆';
  const frame = () => {
    if (id !== cv._aid || !cv.isConnected) return;
    const T = (performance.now() - t0) / 1000; c.clearRect(0, 0, W, H); c.fillStyle = 'rgba(3,5,14,.9)'; c.fillRect(0, 0, W, H);
    const cx = W / 2;
    if (TOOL_ANIMS.has(kind)) {   // the tools themselves, drawn by the game's own code so they look exactly as in play
      let fg = null; const c0 = ctx, d0 = dpr; ctx = c; dpr = 1;
      try { fg = toolAnim(kind, T, W, H); } finally { ctx = c0; dpr = d0; }
      if (fg) finger(fg[0], fg[1], fg[2] ?? 1, fg[3] ?? 1);
      requestAnimationFrame(frame); return;
    }
    if (kind === 'weaker') {   // dot in: weaker pump, the meter drops under par, three stars
      const t = T % 5, p = 1.6 - 1.1 * seg(t, .8, 3), px = 40, py = 58, a = -.25;
      jet(px, py, a, 25 + p * 45, 4 + p * 3, T); ring(150, 42, 12, .6);
      const [hx, hy] = pump(px, py, a, p); finger(hx, hy, t < 3.4 ? 1 : 0, 1); meter(70, 100, W - 140, p, .6, starsOf(p, .6));
    } else if (kind === 'average') {   // power only counts while the pool fills; the score is its average then
      const t = T % 7, filling = t > 2.6 && t < 6.2, p = t < 1.6 ? 2 : 2 - 1.4 * seg(t, 1.6, 2.4);
      const px = 40, py = 52; jet(px, py, -.2, Math.min(1, t / 2.6) * 120, 4 + p * 3, T); pump(px, py, -.2, p);
      ring(170, 30, 12, filling ? (t - 2.6) / 3.6 : t >= 6.2 ? 1 : 0);
      c.fillStyle = 'rgba(255,255,255,.1)'; c.fillRect(30, 96, W - 60, 8); const x0 = 30 + (W - 60) * 2.6 / 7, xn = 30 + (W - 60) * Math.min(t, 6.2) / 7;
      if (t > 2.6) { c.fillStyle = 'rgba(255,214,120,.75)'; c.fillRect(x0, 96, xn - x0, 8); }
      c.fillStyle = '#fff'; c.fillRect(30 + (W - 60) * t / 7 - 1, 92, 2, 16);
      label(filling || t >= 6.2 ? T_('counts') + ' · ' + (t < 2.6 ? p : .6).toFixed(1) : T_('free') + ' · ' + p.toFixed(1), cx, 82, filling || t >= 6.2 ? '#ffd678' : '#cfd8ea');
    } else if (kind === 'swipe') {   // a swipe inside the dotted area moves the water, and the ink with it
      const t = T % 3.2, zx = 20, zy = 46, zw = W - 40, zh = 66; c.fillStyle = 'rgba(205,225,255,.25)';
      for (let gx = zx + 8; gx < zx + zw; gx += 14) for (let gy = zy + 8; gy < zy + zh; gy += 14) { c.beginPath(); c.arc(gx, gy, 1.3, 0, 6.283); c.fill(); }
      ring(W - 44, 22, 12, 0); const m = seg(t, .3, 1.6), fx = zx + 30 + (zw - 80) * m, fy = zy + zh - 14 - 30 * Math.sin(m * 3.1);
      c.fillStyle = ink(.5); c.beginPath(); c.ellipse(zx + 40 + 120 * seg(t, .6, 2.6), zy + 40 - 26 * seg(t, .6, 2.6), 22, 12, -.3, 0, 6.283); c.fill();
      finger(fx, fy, t < 1.7 ? 1 : 0, 1);
    } else if (kind === 'preview') {   // turning a pump: orange dots show where the water will go, here past a drain
      const a = -.9 + .55 * Math.sin(T * .9), px = 46, py = 96, dx = 150, dy = 52;
      c.fillStyle = 'rgba(0,0,0,.9)'; c.beginPath(); c.arc(dx, dy, 10, 0, 6.283); c.fill(); c.strokeStyle = 'rgba(236,240,252,.85)'; c.lineWidth = 1.5; c.stroke();
      let x = px, y = py, vx = Math.cos(a), vy = Math.sin(a);
      for (let k = 0; k < 26; k++) {   // a path bent toward the drain, swallowed if it comes too close
        const ddx = dx - x, ddy = dy - y, d = Math.hypot(ddx, ddy); if (d < 12) break;
        vx += ddx / d / d * 9; vy += ddy / d / d * 9; const m = Math.hypot(vx, vy); vx /= m; vy /= m; x += vx * 8; y += vy * 8;
        if (x > W - 6 || y < 6) break;
        c.fillStyle = `rgba(255,224,140,${.9 - k * .03})`; c.beginPath(); c.arc(x, y, 2.2, 0, 6.283); c.fill(); }
      ring(W - 40, 22, 12, 0); const [hx, hy] = pump(px, py, a, 1); finger(hx, hy, 1, 1);
    } else if (kind === 'ring') {   // a drain's ring: farther out pulls harder
      const p = .5 + 1.5 * (.5 - .5 * Math.cos(T * 1.3)), x = cx, y = 60, R = 14 + p * 14;
      c.fillStyle = 'rgba(0,0,0,.9)'; c.beginPath(); c.arc(x, y, 9, 0, 6.283); c.fill(); c.strokeStyle = 'rgba(200,220,255,.85)'; c.lineWidth = 1.5; c.stroke();
      c.strokeStyle = 'rgba(210,228,255,.55)'; c.setLineDash([2, 5]); c.beginPath(); c.arc(x, y, R, 0, 6.283); c.stroke(); c.setLineDash([]);
      c.fillStyle = ink(.9); for (let k = 0; k < 14; k++) { const a = k * 2.399, f = (T * (.3 + .35 * p) + k / 14) % 1, d = 12 + (1 - f) * (18 + p * 26); c.globalAlpha = f; c.beginPath(); c.arc(x + Math.cos(a) * d, y + Math.sin(a) * d, 1.6, 0, 6.283); c.fill(); } c.globalAlpha = 1;
      const hx = x + R * .7, hy = y - R * .7; c.fillStyle = '#d2e4ff'; c.beginPath(); c.arc(hx, hy, 3.5 + p, 0, 6.283); c.fill(); finger(hx, hy, 1, 1); label(pc(p) + '%', x - R - 18, y, '#fff');
    }
    requestAnimationFrame(frame);
  };
  frame();
}
function showSpot() {
  const el = $('spot');
  while (spotI < spotQ.length && spotTarget(spotQ[spotI]) === undefined) spotI++;   // whatever is not on screen is skipped
  if (spotI >= spotQ.length) { el.hidden = true; spotOn = false; demoT0 = performance.now(); if (spotAfter) { const f = spotAfter; spotAfter = null; f(); } return; }
  const st = spotQ[spotI], tg = spotTarget(st), W = innerWidth, Hh = innerHeight;
  el.querySelector('h3').textContent = st.title || '';
  el.querySelector('.tx').innerHTML = `<p>${st.text}</p>`;
  animRun++; if (st.anim) { const cv = document.createElement('canvas'); cv.className = 'anim'; el.querySelector('.tx').appendChild(cv); requestAnimationFrame(() => playAnim(cv, st.anim)); }
  el.querySelector('.n').textContent = spotQ.length > 1 ? `${spotI + 1}/${spotQ.length}` : '';
  el.querySelector('.go').textContent = st.go || (spotI < spotQ.length - 1 ? 'Next' : 'Got it');
  el.querySelector('.card').classList.toggle('stack', !!st.stack);
  el.querySelector('.skip').textContent = st.skip || 'Skip';
  el.querySelector('.skip').style.visibility = st.skip || spotQ.length - spotI > 1 ? '' : 'hidden';
  el.hidden = false; spotOn = true;
  const card = el.querySelector('.card'), ring = el.querySelector('.ring'), dim = el.querySelector('.dim');
  card.style.top = card.style.bottom = '';
  if (!tg) { card.style.top = '50%'; card.style.transform = 'translateY(-50%)'; ring.style.display = 'none'; dim.style.background = 'rgba(0,0,0,.72)'; return; }
  card.style.transform = '';
  const [cx, cy, R] = tg;
  if (cy < Hh * .5) card.style.top = Math.min(cy + R + 18, Hh - card.offsetHeight - 12) + 'px';
  else card.style.bottom = Math.min(Hh - (cy - R - 18), Hh - card.offsetHeight - 12) + 'px';
  ring.style.display = '';
  if (st.bare) { ring.style.display = 'none'; dim.style.background = 'none'; return; }   // placed by its target, nothing drawn around it
  const R0 = Math.hypot(W, Hh), t0 = performance.now(), id = ++spotAnim;
  const frame = () => {
    if (id !== spotAnim) return;
    const k = Math.min(1, (performance.now() - t0) / 500), e = 1 - Math.pow(1 - k, 3), r = R0 + (R - R0) * e;
    if (tg[3]) {   // a wide target gets a pill, not a circle
      const hw = tg[3] + (R0 - tg[3]) * (1 - e), hh = tg[4] + (R0 - tg[4]) * (1 - e);
      dim.style.background = `radial-gradient(ellipse ${hw * 1.25}px ${hh * 1.6}px at ${cx}px ${cy}px, rgba(0,0,0,0) 98%, rgba(0,0,0,.74) 100%)`;
      Object.assign(ring.style, { left: cx - hw + 'px', top: cy - hh + 'px', width: 2 * hw + 'px', height: 2 * hh + 'px', opacity: e, borderRadius: hh + 'px' });
    } else {
    dim.style.background = `radial-gradient(circle at ${cx}px ${cy}px, rgba(0,0,0,0) ${r}px, rgba(0,0,0,.74) ${r + 2}px)`;
    Object.assign(ring.style, { left: cx - r + 'px', top: cy - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px', opacity: e, borderRadius: '50%' });
    }
    if (k < 1) requestAnimationFrame(frame);
  };
  frame();
}
let lookAfter = false;
function startSpot(steps) { spotQ = steps; spotI = 0; spotAfter = lookAfter ? () => { $('lookp').hidden = false; $('lookb').classList.add('on'); renderLookPanel(); } : L.rimpick ? openRim : steps.helpAfter ? openHelp : null; lookAfter = false; if (steps.length) { Snd.tick(4, .5); showSpot(); if (spotOn && simReady) drawUI(simTime); } }   // redraw once so no hint bubble is frozen under the card
$('spot').querySelector('.go').onclick = e => { e.stopPropagation(); Snd.tick(4, .5); const st = spotQ[spotI]; if (st && st.onGo) { spotI = spotQ.length; showSpot(); st.onGo(); return; } spotI++; showSpot(); };
$('spot').querySelector('.skip').onclick = e => { e.stopPropagation(); const st = spotQ[spotI]; spotI = spotQ.length; showSpot(); if (st && st.onSkip) st.onSkip(); };
$('spot').querySelector('.dim').onclick = () => { const st = spotQ[spotI]; if (CTRL_LAB || (st && st.onGo)) return; spotI++; showSpot(); };   /* a tap anywhere moves on, but a real choice needs a button */   // a tap anywhere moves on
function spotFor(lv) {   // this level's cards, or the closest earlier ones in the same chapter
  for (let k = lv.k; k >= 0; k--) { const n = CHAPTERS[lv.ch].levels[k].name; if (SPOT[n]) return SPOT[n]; }
  return null;
}
$('helpb').onclick = () => { if (L.help || (CTRL_LAB && helpTopics().length)) { if (CTRL_LAB && !seen.has('helpgrow') && !helpThen) helpThen = () => { markSeen('helpgrow'); if (!spotOn) startSpot([{ el: 'helpb', title: 'Your help menu', text: tr0('This menu <b>grows</b> as you learn new things. Whenever you are unsure how something works, open it with <b>?</b>.') }]); };   // the first time it closes
    tutMark('help'); openHelp(); return; } const s = spotFor(L); if (s) startSpot(s); else { openMenu('home'); const b = $('menu').querySelector('#set-how'); if (b) b.click(); } };
if (window.EDDY_LAB) $('noteb').hidden = false;
$('noteb').onclick = () => {
  const n = $('lvnote'), on = !n.classList.contains('show');
  n.value = st0().note || ''; n.classList.toggle('show', on); $('noteb').classList.toggle('on', on);
  if (on) setTimeout(() => n.focus(), 50);
};
function roundNotice() {   // after an update, returning players choose once: start over to see it all, or carry on
  if (!window.EDDY_LAB) return null;
  const cur = BUILD.split(' ').pop(), curT = BUILD.slice(0, 16); let r = null, rT = null; try { r = LS.getItem('eddy-build'); rT = LS.getItem('eddy-build-t'); } catch (e) {}
  if (cur === '__BUILD__') return null;
  const mark = () => { try { LS.setItem('eddy-build', cur); LS.setItem('eddy-build-t', curT); } catch (e) {} };
  if (rT && curT < rT) return null;   // an older copy (a stale cache, or offline) never asks, and never counts as seen
  if (r === cur || curT === rT) { mark(); return null; }
  if (!RETURNING) { mark(); return null; }   // new players just start
  // counted as seen only once answered: a level loading twice at start (the app's first resize) must not swallow the card
  return { title: 'Eddy was updated', text: window.EDDY_LAB ? "<b>New:</b><br>• More realistic water (ink no longer appears or vanishes when moving)<br>• Improved graphics and a colour picker<br>• Reworked tutorial and easier feedback (sent directly with one tap)<br><br>Start over to see all of it from the first lesson, or keep your progress and carry on." : "<b>New:</b><br>• More realistic water (ink no longer appears or vanishes when moving)<br><br>Start over to see all of it from the first lesson, or keep your progress and carry on.", stack: true,   // what is new since 5.92
    go: 'Yes, reset, I want to see the full new version', skip: 'No, I want to keep my progress and continue', onGo: () => { $('spot').hidden = true; spotOn = false; freshStart(); }, onSkip: () => { mark(); markSeen('welcome'); maybeTeach(); } };
}
let parOn = false, parThen = null, parFirst = false, parShown = '', parAt = 0;
function parCardWanted() { return L.par !== undefined && !L.nopar && !ED && !!$('pw'); }
function showPar() {   // the level announces its stars: a dark card with the star bar and the numbers for each zone; a tap starts the level
  let el = $('parcard');
  if (!el) { el = document.createElement('div'); el.id = 'parcard'; document.body.appendChild(el); el.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); if (!parFirst && performance.now() - parAt > 500) hidePar(); }; }   // a tap still meant for the screen before (a rating, next) does not close it unseen
  const C = CHAPTERS[L.ch], lab = starRanges(), { P, P2, max } = starCuts(), c = [P / 2, (P + P2) / 2, (P2 + max) / 2].map(q => Math.min(100, q / max * 100));
  el.innerHTML = `<div class="pc"><div class="ch">${tr0(C.name)} ${L.k + 1}</div><div class="tt">${tr0(L.title || L.name)}</div>` + stripHTML(null, true, 'parS') +
    `<div class="lb">${lab.map((t, i) => `<span style="left:${c[i]}%">${t}</span>`).join('')}</div>` + (relaxedCap() ? `<div class="ez">${tr0('Easy mix: one star at most.')}</div>` : '') + `<div class="go">${tr0('tap to start')}</div></div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on')); parOn = true; parShown = L.name; parAt = performance.now();
}
function hidePar(keepThen) {
  const el = $('parcard'); if (el) { el.classList.remove('on'); el.hidden = true; }
  if (!parOn) return; parOn = false; Snd.tick(4, .5);
  if (!keepThen) { const f = parThen; parThen = null; if (f) f(); }
}
const afterPar = f => { if (parOn || parFirst) parThen = f; else f(); };
function parFirstSteps() {   // the first time a level gives stars: what they mean on the start card, then the same bar down in the corner; the first power level explains power
  const sw = strokeLevel(), { P } = starCuts(), again = seen.has('stars');
  parFirst = true; markSeen('stars'); if (!sw) markSeen('stars-power');
  if (again && !sw) { startSpot([{ el: 'parS', bare: true, title: 'Stars for power', text: `With tools, the stars count <b>power</b>: the average strength of your tools <b>while ink fills the ring</b>. One tool at full strength is 100. Less power, more stars. Here: <b>0–${P}</b> gives three.` }]);
    spotAfter = () => { parFirst = false; }; return; }   // the start card stays; a tap starts the level as always
  startSpot([{ el: 'parS', bare: true, title: 'Stars', text: sw ? `Stars show <b>how well</b> you solved a level: one star is solved, three is the best. Each level shows its rule when it starts. Here: <b>1–${P} swipes</b> give three.` : `Stars show <b>how well</b> you solved a level: one star is solved, three is the best. Each level shows its rule when it starts. Here: power <b>0–${P}</b> gives three.` }]);
  spotAfter = () => { setTimeout(() => {
    startSpot([{ el: 'pw', title: 'While you play', text: sw ? 'The same bar sits here and fills with every swipe. The number is <b>your count</b>, and after the slash the most for three stars. Stay in the green.' : 'The same bar sits here. The number is <b>your power</b> while ink fills the ring, and after the slash the most for three stars. Stay in the green.' }]);
    spotAfter = () => { parFirst = false; };   // the start card stays; a tap starts the level as always
  }, 300); };
}
function maybeTeach() {
  clearTimeout(teachTimer); $('teach').hidden = true; teachQ = [];
  demoOff = false; demoT0 = performance.now();
  let key = TEACH[L.name] && !seen.has(L.name) ? L.name : L.hold && !seen.has('hold') ? 'hold' : null;
  if (!key && L.tools && L.tools.pump && !seen.has('lock')) key = 'lock';   // players from before the lock existed
  $('spot').hidden = true; spotOn = false; spotAnim++;
  const q = [];
  const launch = () => { const i = $('intro'); if (i) i.remove(); return 400; };   // a card on launch replaces the title splash instead of waiting for it
  const rn = roundNotice(); if (rn) { teachTimer = setTimeout(() => startSpot([rn]), stepCount < 200 ? launch() : 600); return; }
  hidePar(true); parThen = null; parFirst = false;
  const ann = parCardWanted() && parShown !== L.name, annFirst = ann && (!seen.has('stars') || (!strokeLevel() && !seen.has('stars-power')));
  if (ann) { showPar(); if (annFirst) { parFirst = true; teachTimer = setTimeout(parFirstSteps, stepCount < 200 ? 1400 : 700); } }
  if (window.EDDY_LAB && !seen.has('welcome')) q.push(GAME ? { title: 'Welcome to Eddy', text: 'Guide ink through water with your hands, drains and pumps. Short lessons first, each followed by a few levels to play; after them the game goes on, chapter by chapter.' } : CTRL_LAB ? { title: 'Thank you for testing!', text: 'This is a test of the new Eddy: short lessons, each followed by a few levels to play, about half an hour. At the end, please send me your feedback (menu › Feedback).' } : { title: WELCOME[0][0], text: WELCOME[0][1] });   // the Lab opens with a thank-you and what this test is
  if (window.EDDY_LAB && !CTRL_LAB && !seen.has('intro2')) q.push(...INTRO);
  const lp = window.EDDY_LAB && (CTRL_LAB ? !!L.look : !seen.has('lookpick') || L.name === 'Your Look'); if (lp) q.push(CTRL_LAB ? { el: 'lookb', title: 'Your look', text: 'Set the look you like best: a colour for each ink, contrast and style. It is saved and sent along with your feedback.' } : SPOT['Your Look'][0]);
  if (L.spot && !seen.has('spot:' + L.name)) q.push(...L.spot);
  if (CTRL_LAB && L.help && !L.helpLater && !seen.has('spot:' + L.name) && !(L.tut || []).some(s => s.k === 'help')) { q.helpAfter = true; if (!q.length) { markSeen('spot:' + L.name); afterPar(() => setTimeout(() => { if (!spotOn) openHelp(); }, ann ? 400 : 900)); return; } }
  else if (L.help && !L.helpLater && !(L.tut || []).some(s => s.k === 'help') && !seen.has('spot:' + L.name)) { q.push({ el: 'helpb', title: L.helpTitle || 'How it works', text: 'This shows how it works. It opens now, and the <b>?</b> shows it again anytime.' }); q.helpAfter = true; }
  if (SPOT[L.name] && !seen.has('spot:' + L.name) && L.name !== 'Your Look') q.push(...SPOT[L.name]);
  if (L.hold && !CTRL_LAB && !seen.has('spot:hold') && !SPOT[L.name] && !L.spot) q.push(SPOT['Seesaw'][0]);
  if (!q.length) return;
  afterPar(() => teachTimer = setTimeout(() => {
    if (!$('menu').hidden) return;
    markSeen('welcome'); if (window.EDDY_LAB) markSeen('intro2'); markSeen('spot:' + L.name); if (L.hold) markSeen('spot:hold');
    if (lp) { markSeen('lookpick'); lookAfter = true; }
    startSpot(q);
  }, ann ? 350 : stepCount < 200 ? launch() : 600));
  return;
  let T = null;
  teachTimer = setTimeout(() => {   // only counts as seen once it is actually on screen
    markSeen(key); if (key === 'First Light') markSeen('lock');
    teachQ = T.map((c, i) => Object.assign([...c], { i: i + 1, n: T.length })); showTeach();
  }, stepCount < 200 ? 2600 : 700);   // let the title fade first on launch
}
function drawDemo() {
  const D = DEMO[L.name];
  if (!D || done || demoOff || spotOn || !$('teach').hidden || teachQ.length) return;
  if (tools.length || strokes) { demoOff = true; return; }
  const T = (performance.now() - demoT0) / 1000 - .8; if (T < 0) return;
  const c = T % 3.4, e = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
  const [fx, fy] = toPx(D.from[0], D.from[1]), [tx, ty] = D.to ? toPx(D.to[0], D.to[1]) : [fx, fy];
  const k = e((c - .8) / 1.1), x = fx + (tx - fx) * k, y = fy + (ty - fy) * k;
  const a = Math.min(e(c / .4), 1 - e((c - 2.5) / .5));
  if (a <= 0) return;
  ctx.save(); ctx.globalAlpha = a * .9;
  if (D.to && k > 0) {   // trail
    ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 3 * dpr; ctx.lineCap = 'round'; ctx.setLineDash([2 * dpr, 7 * dpr]);
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(x, y); ctx.stroke(); ctx.setLineDash([]);
  }
  const press = c > .45 && c < 2.3, pr = press ? 1 : 0;
  if (c > .45 && c < 1.3) {   // touch ripple
    const r = (c - .45) / .85; ctx.globalAlpha = a * (1 - r) * .7;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(fx, fy, (16 + r * 26) * dpr, 0, 6.283); ctx.stroke();
    ctx.globalAlpha = a * .9;
  }
  ctx.fillStyle = HALO; ctx.beginPath(); ctx.arc(x, y, (15 + HALO_W) * dpr, 0, 6.283); ctx.fill();
  ctx.fillStyle = press ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.45)';
  ctx.beginPath(); ctx.arc(x, y, (13 - pr * 2) * dpr, 0, 6.283); ctx.fill();
  ctx.restore();
}

// ================================================================ level designer
// Your levels live in localStorage as plain level objects; they form the last chapter.
// In the designer the water keeps flowing, so every change shows its effect at once.
let ED = null;   // { sel, kind } while designing
const ED_KINDS = [['src', 'Source'], ['goal', 'Pool'], ['rock', 'Rock'], ['wall', 'Wall'], ['tri', 'Shape'], ['gate', 'Gate'], ['drain', 'Drain'], ['pump', 'Current'], ['portal', 'Portal'],
  ['filter', 'Filter'], ['conv', 'Converter'], ['thick', 'Thick water'], ['lamp', 'Lantern'], ['zone', 'Stir zone'], ['pad', 'Pad']];
const REGION = k => k === 'zone' || k === 'filter' || k === 'conv' || k === 'thick';
const SOLIDK = k => k === 'rock' || k === 'wall' || k === 'tri' || k === 'gate';
const RECIPES = [['any', null], ['pure blue', [[.8, 1]]], ['pure pink', [, [.8, 1]]], ['pure gold', [, , [.8, 1]]],
  ['purple', [[.3, 1], [.3, 1], [0, .1]]], ['orange', [[0, .1], [.3, 1], [.3, 1]]], ['green', [[.3, 1], [0, .1], [.3, 1]]],
  ['2 blue : 1 pink', [[.55, .75], [.25, .45]]], ['all three', [[.2, 1], [.2, 1], [.2, 1]]]];
const LEAKS = [['slow', .03], ['normal', .08], ['fast', .15]];
const SIZES = [[10, 20], [10, 30], [20, 20], [24, 30], [32, 32]];
const saveCustom = () => { try { LS.setItem('eddy-custom', JSON.stringify(YOURS.levels.map(cleanLevel))); } catch (e) {} };
function cleanLevel(l) { const o = JSON.parse(JSON.stringify(l)); delete o.ch; delete o.k; return o; }
function addCustom(lv) {
  lv.custom = true;
  let n = lv.name || 'My level', k = 2; while (LEVELS.some(l => l.name === n)) n = (lv.name || 'My level') + ' ' + k++;
  lv.name = n; lv.ch = CHAPTERS.indexOf(YOURS); lv.k = YOURS.levels.length;
  YOURS.levels.push(lv); LEVELS.push(lv); saveCustom(); return LEVELS.length - 1;
}
function newLevel() {
  const i = addCustom({ name: 'My level', hint: 'Made by you.', src: [{ x: 5, y: 3, dx: 0, dy: 1, ink: 0 }], goals: [{ x: 5, y: 15, r: 1.2 }], obs: [], tools: { pump: 2 } });
  editLevel(i);
}
function editLevel(i) {
  loadLevel(i);
  ED = { sel: null, kind: 'src' }; document.body.classList.add('editing');
  renderEd(); resize(); cam.s = cam.fit; clampCam(); setHint('Designer: pick a piece below, then tap the water. Drag to size or aim it.');
}
function stopEditing(play) {
  if (!ED) return;
  ED = null; document.body.classList.remove('editing'); saveCustom(); renderEd();
  if (play) loadLevel(li); else resize();
}
const edItems = () => [
  ...L.src.map(o => ['src', o]), ...(L.goals || []).map(o => ['goal', o]), ...(L.obs || []).map(o => [o.t === 'c' ? 'rock' : o.t === 'p' ? 'tri' : o.gate ? 'gate' : 'wall', o]),
  ...(L.cur || []).map(o => [o.type, o]), ...(L.zones || []).map(o => ['zone', o]), ...(L.pads || []).map(o => ['pad', o]),
  ...(L.fx || []).map(o => [o.t, o]), ...(L.lights || []).map(o => ['lamp', o])];
function edHit(p) {
  const reach = Math.max(.6, 26 * dpr / cam.s);
  let best = null, bd = 1e9;
  for (const [k, o] of edItems()) {
    let d;
    if ((k === 'wall' || k === 'gate' || REGION(k)) && o.w !== undefined) {
      const cx = REGION(k) ? o.x + o.w / 2 : o.x, cy = REGION(k) ? o.y + o.h / 2 : o.y;
      const dx = Math.max(0, Math.abs(p.x - cx) - o.w / 2), dy = Math.max(0, Math.abs(p.y - cy) - o.h / 2);
      d = Math.hypot(dx, dy) + (REGION(k) ? .5 : 0);   // regions lose to things inside them
    } else d = Math.max(0, Math.hypot(p.x - o.x, p.y - o.y) - (o.r || .4));
    if (d < reach && d < bd) { bd = d; best = [k, o]; }
  }
  return best;
}
function edListFor(k) { return k === 'src' ? L.src : k === 'goal' ? (L.goals = L.goals || []) : SOLIDK(k) ? (L.obs = L.obs || []) :
  k === 'zone' ? (L.zones = L.zones || []) : k === 'pad' ? (L.pads = L.pads || []) : k === 'filter' || k === 'conv' || k === 'thick' ? (L.fx = L.fx || []) :
  k === 'lamp' ? (L.lights = L.lights || []) : (L.cur = L.cur || []); }
function edCreate(k, p) {
  const x = +p.x.toFixed(2), y = +p.y.toFixed(2);
  if (k === 'portal') {   // a drain plus its exit, made together
    const exit = { x: Math.min(VW - .6, x + 2.5), y: Math.min(H - .6, y + 2), dx: 0, dy: 1, ink: 0, portal: true };
    L.src.push(exit);
    const d = { type: 'drain', x, y, a: 0, p: 1, to: L.src.length - 1 }; (L.cur = L.cur || []).push(d); return d;
  }
  const o = k === 'src' ? { x, y, dx: 0, dy: 1, ink: 0 } : k === 'goal' ? { x, y, r: 1.2 } : k === 'rock' ? { t: 'c', x, y, r: 1 } :
    k === 'wall' ? { t: 'r', x, y, w: 3, h: .5 } : k === 'gate' ? { t: 'r', x, y, w: 3, h: .45, gate: 'tap' } : k === 'tri' ? { t: 'p', n: 3, x, y, r: 1, rot: 0 } :
    k === 'zone' ? { x: x - 2, y: y - 2, w: 4, h: 4 } : k === 'filter' ? { t: 'filter', ink: 2, x: x - 1.5, y: y - .6, w: 3, h: 1.2 } :
    k === 'conv' ? { t: 'conv', from: 0, to: 1, x: x - 1.5, y: y - 1, w: 3, h: 2 } : k === 'thick' ? { t: 'thick', x: x - 1.5, y: y - 1.5, w: 3, h: 3 } :
    k === 'lamp' ? { x, y } : k === 'pad' ? { x, y } : { type: k, x, y, a: Math.PI / 2, p: 1 };
  edListFor(k).push(o); return o;
}
function edRemove(k, o) {
  if (k === 'drain' && o.to !== undefined && L.src[o.to]) { const e = L.src[o.to]; delete o.to; edRemove('src', e); }
  const a = edListFor(k), i = a.indexOf(o); if (i < 0) return;
  a.splice(i, 1);
  if (k === 'src') {   // keep portal links pointing at the right exits
    for (const d of L.cur || []) if (d.to !== undefined) { if (d.to === i) delete d.to; else if (d.to > i) d.to--; }
    if (!L.src.length) L.src.push({ x: VW / 2, y: 3, dx: 0, dy: 1, ink: 0 });
  }
}
function edApply(geom) {   // refresh the running level after an edit
  const old = goals;
  goals = (L.goals || []).map(g => { const o = old.find(q => q.x === g.x && q.y === g.y);
    return { ...g, req: g.req ? [0, 1, 2].map(k => widen(g.req[k] || [0, 1])) : null, own: relInks(g.req), avg: o ? o.avg : null, fill: 0, done: false, bloom: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, glow: 0, voice: 0, wasIn: false }; });
  if (geom) buildMask(maskCanvas.width, maskCanvas.height);
  buildFx(); saveCustom(); renderEd();
}
function edDown(q, p) {
  const hit = edHit(p);
  if (hit) { ED.sel = hit; Object.assign(q, { mode: 'ed', act: 'move', o: hit[1], k: hit[0], dx: hit[1].x - p.x, dy: hit[1].y - p.y }); renderEd(); return; }
  if (!inField(p)) return;
  const o = edCreate(ED.kind, p), kk = ED.kind === 'portal' ? 'drain' : ED.kind; ED.sel = [kk, o];
  Object.assign(q, { mode: 'ed', act: 'size', o, k: kk, ox: p.x, oy: p.y });
  Snd.tick(5, .6); edApply(SOLIDK(ED.kind));
}
function edMove(q, p) {
  const o = q.o, k = q.k;
  if (q.act === 'move') {
    o.x = +(p.x + q.dx).toFixed(2); o.y = +(p.y + q.dy).toFixed(2);
    if (!REGION(k)) { o.x = Math.max(.3, Math.min(VW - .3, o.x)); o.y = Math.max(.3, Math.min(H - .3, o.y)); }
  } else {
    const dx = p.x - q.ox, dy = p.y - q.oy, d = Math.hypot(dx, dy);
    if (d < .25) return;
    if (k === 'src') { o.dx = +(dx / d).toFixed(2); o.dy = +(dy / d).toFixed(2); }
    else if (k === 'goal') o.r = +Math.max(.8, Math.min(2.5, d)).toFixed(2);
    else if (k === 'rock') o.r = +Math.max(.35, Math.min(5, d)).toFixed(2);
    else if (k === 'tri') { o.r = +Math.max(.4, Math.min(4, d)).toFixed(2); o.rot = +(Math.atan2(dy, dx) - Math.PI / 2).toFixed(2); }
    else if (k === 'drain' && o.to !== undefined && L.src[o.to]) { const e = L.src[o.to]; e.x = +p.x.toFixed(2); e.y = +p.y.toFixed(2); }
    else if (k === 'wall' || k === 'gate') { o.x = +((q.ox + p.x) / 2).toFixed(2); o.y = +((q.oy + p.y) / 2).toFixed(2); o.w = +Math.max(.4, Math.abs(dx)).toFixed(2); o.h = +Math.max(.4, Math.abs(dy)).toFixed(2); }
    else if (REGION(k)) { o.x = +Math.min(q.ox, p.x).toFixed(2); o.y = +Math.min(q.oy, p.y).toFixed(2); o.w = +Math.max(1.5, Math.abs(dx)).toFixed(2); o.h = +Math.max(1.5, Math.abs(dy)).toFixed(2); }
    else if (k === 'pump' || k === 'drain' || k === 'spring') { o.a = Math.atan2(dy, dx); o.p = Math.round(Math.max(.3, Math.min(2, (d - AIM0) / AIM_K)) * 20) / 20; }
  }
  q.changed = true;
  if (SOLIDK(k)) { const now = performance.now(); if (!q.tm || now - q.tm > 120) { q.tm = now; buildMask(maskCanvas.width, maskCanvas.height); } }
  if (REGION(k) && k !== 'zone') buildFx();
}
function edUp(q) { if (q.changed || q.act === 'size') edApply(SOLIDK(q.k)); }
function edDraw() {
  if (!ED || !ED.sel) return;
  const [k, o] = ED.sel, u = cam.s;
  ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.95)'; ctx.lineWidth = 2 * dpr; ctx.setLineDash([6 * dpr, 5 * dpr]);
  ctx.beginPath();
  if ((k === 'wall' || k === 'gate') && !o.rot && o.w !== undefined) { const [x, y] = toPx(o.x - o.w / 2, o.y + o.h / 2); ctx.rect(x - 4 * dpr, y - 4 * dpr, o.w * u + 8 * dpr, o.h * u + 8 * dpr); }
  else if (k === 'wall' || k === 'gate') { ctx.restore(); ctx.save(); ctx.strokeStyle = 'rgba(255,214,120,.95)'; ctx.lineWidth = 2 * dpr; ctx.setLineDash([6 * dpr, 5 * dpr]); shapePx(o); }
  else if (REGION(k)) { const [x, y] = toPx(o.x, o.y + o.h); ctx.rect(x - 4 * dpr, y - 4 * dpr, o.w * u + 8 * dpr, o.h * u + 8 * dpr); }
  else { const [x, y] = toPx(o.x, o.y); ctx.arc(x, y, (o.r || .55) * u + 7 * dpr, 0, 6.283); }
  ctx.stroke();
  if (k === 'src') { const [x, y] = toPx(o.x, o.y); arrow(x + o.dx * .9 * u, y - o.dy * .9 * u, Math.atan2(o.dy, o.dx), .7 * u, '#ffd678', .9); }
  ctx.restore();
}
const INK_NAMES = { get 0() { return INKS[0].name; }, get 1() { return INKS[1].name; }, get 2() { return INKS[2].name; } };
function motions(k) {
  const m = [['still', () => ({})], ['slides sideways', () => ({ slide: { dx: 1.5, dy: 0, per: 6 } })], ['slides up and down', () => ({ slide: { dx: 0, dy: 1.5, per: 6 } })]];
  if (k !== 'rock') m.splice(1, 0, ['spins slowly', () => ({ spin: .5 })], ['spins fast', () => ({ spin: 1.2 })]);
  return m;
}
const motionName = o => o.spin ? (o.spin > .8 ? 'spins fast' : 'spins slowly') : o.slide ? (o.slide.dx ? 'slides sideways' : 'slides up and down') : 'still';
function renderEd() {
  const b = $('edbar'); if (!ED) { b.hidden = true; return; }
  b.hidden = false;
  const sel = ED.sel; let panel = '';
  if (sel) {
    const [k, o] = sel, btn = (id, t) => `<button data-a="${id}">${t}</button>`;
    if (k === 'src') panel = btn('ink', o.cyc ? 'Colour: switching' : 'Colour: ' + INK_NAMES[o.ink]) + btn('rate', 'Flow ' + Math.round((o.rate || 1) * 100) + '%');
    if (k === 'src' && !o.portal) panel += btn('amount', 'Amount: ' + (o.amount ? o.amount + ' s' : 'endless'));
    if (k === 'rock') panel = btn('motion', 'Motion: ' + motionName(o));
    if (k === 'wall' || k === 'gate') panel = btn('motion', 'Motion: ' + motionName(o)) + btn('angle', 'Angle ' + Math.round((o.rot || 0) * 57.3) + '°') +
      btn('gate', 'Gate: ' + (!o.gate ? 'no' : o.gate === 'tap' ? 'tap' : 'opens with pool ' + (o.gate.goal + 1)));
    if (k === 'tri') panel = btn('corners', 'Corners: ' + (o.n || 3));
    if (k === 'pump') panel = btn('csize', 'Size ' + Math.round((o.r || CFG.PUMP_R) / CFG.PUMP_R * 100) + '%') + btn('pulse', 'Pulse: ' + (o.pulse ? Math.round(o.pulse * 100) + '% of ' + (o.per || 6) + ' s' : 'steady')) +
      btn('turn', 'Turn: ' + (o.spin ? 'spins' : o.sweep ? 'sweeps' : 'still'));
    if (k === 'drain') panel = btn('pulse', 'Pulse: ' + (o.pulse ? Math.round(o.pulse * 100) + '% of ' + (o.per || 6) + ' s' : 'steady')) + (o.to !== undefined ? '<button disabled>drag the drain right after placing to set its exit</button>' : '');
    if (k === 'filter') panel = btn('fink', 'Keeps out: ' + INK_NAMES[o.ink]);
    if (k === 'conv') panel = btn('fconv', 'Turns ' + INK_NAMES[o.from] + ' into ' + INK_NAMES[o.to]);
    if (k === 'goal') panel = btn('rec', 'Recipe: ' + (RECIPES.find(r => JSON.stringify(r[1]) === JSON.stringify(o.req || null)) || ['custom'])[0]) +
      btn('leak', 'Leak: ' + (LEAKS.find(l => l[1] === (o.leak ?? .03)) || ['custom'])[0]);
    panel += btn('del', 'Delete');
  }
  const T = L.tools || {};
  b.innerHTML = `<div class="row">${ED_KINDS.map(([k, n]) => `<button data-k="${k}" class="${ED.kind === k ? 'sel' : ''}">${n}</button>`).join('')}</div>` +
    (panel ? `<div class="row sel">${panel}</div>` : '') +
    `<div class="row">${['pump', 'drain', 'spring'].map(k => `<button data-t="${k}">${NAMES[k]}s for player: ${T[k] || 0}</button>`).join('')}
     <button data-a="hold">All pools at once: ${L.hold ? 'yes' : 'no'}</button><button data-a="dens">Heavy gold, light pink: ${L.dens ? 'yes' : 'no'}</button><button data-a="size">Size ${VW}×${H}</button></div>
     <div class="row"><button data-a="name">Name</button><button data-a="share">Share</button><button data-a="trash">Delete level</button><button data-a="play" class="go">▶ Play it</button></div>`;
  for (const x of b.querySelectorAll('[data-k]')) x.onclick = () => { ED.kind = x.dataset.k; ED.sel = null; renderEd(); Snd.tick(4, .5); };
  for (const x of b.querySelectorAll('[data-t]')) x.onclick = () => {
    const k = x.dataset.t, mx = k === 'pump' ? 8 : 3; L.tools = L.tools || {}; L.tools[k] = ((L.tools[k] || 0) + 1) % (mx + 1);
    if (!L.tools[k]) delete L.tools[k]; delete L.par; saveCustom(); renderEd(); };
  for (const x of b.querySelectorAll('[data-a]')) x.onclick = () => edAction(x.dataset.a);
}
function edAction(a) {
  const sel = ED && ED.sel, o = sel && sel[1];
  if (a === 'del' && sel) { edRemove(sel[0], o); ED.sel = null; edApply(true); }
  else if (a === 'ink') { if (o.cyc) { delete o.cyc; delete o.per; o.ink = 0; } else if (o.ink < 2) o.ink++; else { o.cyc = [0, 1]; o.per = 8; } edApply(); }
  else if (a === 'rate') { o.rate = [.6, 1, 1.4][([.6, 1, 1.4].indexOf(o.rate || 1) + 1) % 3]; if (o.rate === 1) delete o.rate; edApply(); }
  else if (a === 'rec') { const i = RECIPES.findIndex(r => JSON.stringify(r[1]) === JSON.stringify(o.req || null)); const r = RECIPES[(i + 1) % RECIPES.length][1];
    if (r) o.req = JSON.parse(JSON.stringify(r)); else delete o.req; delete L.par; edApply(); }
  else if (a === 'leak') { const i = LEAKS.findIndex(l => l[1] === (o.leak ?? .03)); o.leak = LEAKS[(i + 1) % LEAKS.length][1]; if (o.leak === .03) delete o.leak; delete L.par; edApply(); }
  else if (a === 'amount') { o.amount = [0, 8, 16][([0, 8, 16].indexOf(o.amount || 0) + 1) % 3]; if (!o.amount) delete o.amount; edApply(); }
  else if (a === 'motion') { const M_ = motions(sel[0]); const i = M_.findIndex(m => m[0] === motionName(o)); const m = M_[(i + 1) % M_.length]; delete o.spin; delete o.slide; Object.assign(o, m[1]()); edApply(true); }
  else if (a === 'angle') { const A = [0, .52, .79, 1.05, 1.57, -.79, -.52]; o.rot = A[(A.indexOf(o.rot || 0) + 1) % A.length]; if (!o.rot) delete o.rot; edApply(true); }
  else if (a === 'gate') { const n = (L.goals || []).length, opts = [null, 'tap', ...Array.from({ length: n }, (_, i) => ({ goal: i }))];
    const i = opts.findIndex(g => JSON.stringify(g) === JSON.stringify(o.gate || null)); const g = opts[(i + 1) % opts.length]; if (g) o.gate = g; else delete o.gate; ED.sel = [g ? 'gate' : 'wall', o]; edApply(true); }
  else if (a === 'corners') { o.n = (o.n || 3) % 6 + 1; if (o.n < 3) o.n = 3; edApply(true); }
  else if (a === 'csize') { const S_ = [CFG.PUMP_R, CFG.PUMP_R * 1.6, CFG.PUMP_R * 2.4]; o.r = S_[(S_.indexOf(o.r || CFG.PUMP_R) + 1) % 3]; if (o.r === CFG.PUMP_R) delete o.r; edApply(); }
  else if (a === 'pulse') { const P_ = [0, .5, .3]; o.pulse = P_[(P_.indexOf(o.pulse || 0) + 1) % 3]; if (!o.pulse) { delete o.pulse; delete o.per; } else o.per = o.pulse === .5 ? 6 : 4; edApply(); }
  else if (a === 'turn') { if (o.spin) { delete o.spin; o.sweep = .7; o.per = o.per || 6; } else if (o.sweep) delete o.sweep; else o.spin = .5; edApply(); }
  else if (a === 'fink') { o.ink = (o.ink + 1) % 3; edApply(); }
  else if (a === 'fconv') { const C_ = [[0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1]]; const i = C_.findIndex(c => c[0] === o.from && c[1] === o.to); [o.from, o.to] = C_[(i + 1) % 6]; edApply(); }
  else if (a === 'dens') { if (L.dens) delete L.dens; else L.dens = [0, -1, 1]; buildFx(); saveCustom(); renderEd(); }
  else if (a === 'hold') { L.hold = !L.hold; if (!L.hold) delete L.hold; delete L.par; saveCustom(); renderEd(); }
  else if (a === 'size') {
    const i = SIZES.findIndex(s => s[0] === VW && s[1] === H), [w, h] = SIZES[(i + 1) % SIZES.length];
    const keep = ED; L.w = w; L.h = h; if (w === 10) delete L.w; if (h === 20) delete L.h; delete L.camX; delete L.camY;
    for (const [, it] of edItems()) { it.x = Math.min(it.x, w - .5); it.y = Math.min(it.y, h - .5); }
    saveCustom(); loadLevel(li); ED = keep; ED.sel = null; document.body.classList.add('editing'); renderEd(); resize(); cam.s = cam.fit; clampCam();
  }
  else if (a === 'name') {
    const n = prompt('Level name', L.name); if (n && n.trim() && n.trim() !== L.name) { if (LEVELS.some(l => l !== L && l.name === n.trim())) alert('That name is taken.'); else L.name = n.trim(); }
    saveCustom(); renderHead();
  }
  else if (a === 'share') shareLevel(L);
  else if (a === 'trash') {
    if (!confirm(`Delete "${L.name}"? This cannot be undone.`)) return;
    const i = YOURS.levels.indexOf(L); YOURS.levels.splice(i, 1); LEVELS.splice(LEVELS.indexOf(L), 1);
    YOURS.levels.forEach((l, k) => l.k = k); ED = null; document.body.classList.remove('editing'); saveCustom(); loadLevel(0); openMenu();
  }
  else if (a === 'play') { stopEditing(true); setHint('Testing. Your first finish sets the par. Menu → Edit this level to keep designing.', true); }
}
const levelCode = l => 'EDDY1:' + btoa(unescape(encodeURIComponent(JSON.stringify(cleanLevel(l)))));
function shareLevel(l) {
  const code = levelCode(l);
  try { navigator.clipboard.writeText(code); } catch (e) {}
  const m = $('menu'); m.hidden = false;
  m.innerHTML = `<div class="mwrap"><h3>Share "${l.name}"</h3><p class="note">The code is copied. Anyone can paste it under Your levels → Import.</p>
    <textarea readonly>${code}</textarea><button class="close">Close</button></div>`;
  m.querySelector('textarea').onclick = e => e.target.select();
  m.querySelector('.close').onclick = () => { m.hidden = true; };
}
function importLevel() {
  const m = $('menu'); m.hidden = false;
  m.innerHTML = `<div class="mwrap"><h3>Import a level</h3><p class="note">Paste a level code that starts with EDDY1:</p>
    <textarea id="imp"></textarea><div class="set"><button id="impgo">Import</button></div><button class="close">Close</button></div>`;
  m.querySelector('.close').onclick = () => { m.hidden = true; };
  m.querySelector('#impgo').onclick = () => {
    try {
      const t = m.querySelector('#imp').value.trim().replace(/^EDDY1:/, '');
      const lv = JSON.parse(decodeURIComponent(escape(atob(t))));
      if (!Array.isArray(lv.src) || !lv.src.length) throw 0;
      m.hidden = true; loadLevel(addCustom(lv)); setHint('Imported. ' + (lv.hint || ''), true);
    } catch (e) { m.querySelector('.note').textContent = 'That code did not work. Check that you copied all of it.'; }
  };
}

// ================================================================ loop
let lastInk = new Map();
let probe = null, probeNext = false, pStep = [], pSolve = [];
function perfSync() {   // wait until the graphics chip has finished everything queued so far (reading back one pixel forces that)
  if (!perfSync.fb) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    perfSync.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, perfSync.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); perfSync.px = new Uint8Array(4); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, perfSync.fb); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, perfSync.px);
}
function perfMark(k) { if (probe) { perfSync(); probe[k] = performance.now(); } }
function simStep() {
  if (probeNext) { probeNext = false; probe = {}; perfMark('a'); }   // once a second, with the readout open: time one whole water step and its solver
  if (inkTest.on && kb) inkSum([dye], kb.D); applyForces(); if (inkTest.on && kb) inkSum([dye], kb.E);
  step(CFG.DT);
  if (probe) { perfMark('b'); pStep.push(probe.b - probe.a); if (probe.s1) pSolve.push(probe.s1 - probe.s0); if (pStep.length > 5) pStep.shift(); if (pSolve.length > 5) pSolve.shift(); probe = null; }
  simTime += CFG.DT; levelTime += CFG.DT; stepCount++;
  if (L.goals && !window.__eddyPause) st0().time += CFG.DT;
  measureAcc += CFG.DT;
  for (const s of L.src) if (s.cyc) {        // chime when a source changes colour
    const ink = srcInk(s);
    if (lastInk.has(s) && lastInk.get(s) !== ink) Snd.bell(ink * 2 + 1, .8);
    lastInk.set(s, ink);
  }
  if (curveT && curveT.mode && stepCount % 30 === 0) {   // only while the numbers or the panel are open (each readback makes the processor wait for the graphics chip); the per-pixel histogram only with the full panel
    const t = inkTex(), bw = Math.ceil(t.w / 16), bh = Math.ceil(t.h / 16);
    if (!curveT.fb || curveT.fb.w !== bw || curveT.fb.h !== bh) { curveT.fb = fbo(bw, bh, [gl.RGBA32F, gl.RGBA], gl.FLOAT, gl.NEAREST); curveT.rb = new Float32Array(bw * bh * 4); allTargets.splice(allTargets.indexOf(curveT.fb), 1); }
    P.sumCurve.bind(); setPal(P.sumCurve); gl.uniform1i(P.sumCurve.u.uTexture, t.attach(0)); gl.uniform2i(P.sumCurve.u.dsz, t.w, t.h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, curveT.fb.fbo); gl.viewport(0, 0, bw, bh); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0); gl.readPixels(0, 0, bw, bh, gl.RGBA, gl.FLOAT, curveT.rb);
    let si = 0, sl = 0, mx = 0; const r = curveT.rb; for (let i = 0; i < r.length; i += 4) { si += r[i]; sl += r[i + 1]; mx = Math.max(mx, r[i + 2]); }
    const a = DW * DH / (t.w * t.h); curveT.ink = si * a; curveT.light = sl * a; curveT.area = VW * H; curveT.max = mx;
    if (curveT.mode === 2 && stepCount % 60 === 0) {
      const n = t.w * t.h * 4; if (!curveT.f || curveT.f.length !== n) curveT.f = new Float32Array(n);
      gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, curveT.f);
      const f = curveT.f, h = new Float32Array(32); for (let i = 0; i < n; i += 4) for (let k = 0; k < 3; k++) { const v = f[i + k]; if (v > .02) h[Math.min(31, Math.floor(v / curveT.plot * 32))]++; }
      curveT.hist = h;
    }
    curveT.draw && curveT.draw();
  }
  if (inkTest.on && stepCount % 20 === 0) { inkTest.steps = stepCount; inkTest.res = dye.read.w + "x" + CFG.SIM + "/" + CFG.PRESSURE_IT + " round " + HALF_ROUND; inkTest.L = L; inkTest.cfg = CFG; window.inkTest = inkTest; const v = inkTotal(), e = $('it-num'); if (e) e.textContent = 'ink on board: ' + v.toFixed(2) + ' max ' + inkTest.max.toFixed(2); }
  const mres = stepCount % 8 === 0 && measurePts().length && !ED ? measureAll() : null;
  if (mres) {
    let anyFill = false;   // the score: average power over the seconds in which some ring is filling
    for (const g of goals) {
      const a = mres[goals.indexOf(g)], k = 1 - Math.exp(-measureAcc / (pz && !pz.end ? .4 : 2.0));   // two seconds of smoothing keeps pie, label and fill steady; in a lesson pause the ring reacts at once, so it does not seem to fill from nothing
      g.avg = g.avg ? g.avg.map((v, i) => v + (a[i] - v) * k) : a;
      judge(g, g.avg);
      if (g.done) continue;
      const arriving = g.tot > CFG.FILL_MIN;
      g.glow += ((arriving ? g.q : 0) - g.glow) * .25;
      const inRange = arriving && g.q > .85;
      // audible feedback: soft chimes climbing with the fill while the mix is right, a muted note when it is off
      g.voice += measureAcc;
      if (inRange && !g.wasIn) Snd.bell(4 + goals.indexOf(g), .7);
      const q4 = Math.floor(Math.min(g.fill, .999) * 4);   // a soft note at each quarter filled, not a constant ping
      if (inRange && q4 > (g.mile || 0)) Snd.pluck(q4 * 2 + 2 + goals.indexOf(g), .3);
      g.mile = Math.max(q4, g.fill < .05 ? 0 : g.mile || 0);
      if (arriving && !inRange && g.req && (g.wasIn || g.voice > 8)) { g.voice = 0; Snd.murk(.35); }
      g.wasIn = inRange;
      const gain = tutGate || fogged(g) ? 0 : Math.max(0, g.tot - CFG.FILL_MIN) * CFG.FILL_K * g.q;
      const leak = g.leak !== undefined ? g.leak : CFG.LEAK;
      const f0 = g.fill;
      g.fill = Math.max(0, g.fill + (Math.min(gain / (g.cap || 1), leak + (g.rate || CFG.RATE)) - leak) * measureAcc);
      if (L.tut && !L.hold && !L.tutAtEnd && !tutPre()) g.fill = Math.min(g.fill, .9);
      if (L.showcase) g.fill = Math.min(g.fill, .9);   // a showcase never finishes: its rings stay on show   // a lesson ring waits for the earlier steps before it can finish
      if (g.fill > f0) { anyFill = true; lastFillT = levelTime; }
      if (L.hold) {   // pools must all be full at the same moment; a full pool keeps leaking until then
        if (L.tut && !tutPre() && goals.some(o => o !== g && o.full)) g.fill = Math.min(g.fill, .9);   // a lesson: one ring full first, so its leaking shows
        if (g.fill >= 1) { g.fill = 1; if (!g.full) { g.full = true; g.bloom = 1.2; Snd.bell(3 + goals.indexOf(g), .45); } }
        else if (g.fill < .9) g.full = false;
        if (goals.every(q => q.full) && allLit() && (!L.tut || tutPre())) { for (const q of goals) { q.done = true; q.fill = 1; q.bloom = 2.2; } [0, 2, 4].forEach((n, k) => Snd.pluck(n + 2, .7, k * .14)); if (L.tut) tutMark('fill'); else complete(); }
      } else if (g.fill >= 1) goalDone(g);
    }
    if (anyFill) { fillW += power() * measureAcc; fillN += measureAcc; }
    if (L.tut && !done) tutTick(measureAcc);
    measureAcc = 0;
    let k = goals.length;
    for (const o of L.lights || []) {   // lanterns light up for good once enough ink touches them
      const a = mres[k++]; if (!a || litSet.has(o) || done) continue;
      if (a[0] + a[1] + a[2] > .07) { litSet.add(o); o.litInk = a.indexOf(Math.max(...a)); Snd.bell(5 + litSet.size, .7);
        if (goals.every(q => q.done) && allLit()) complete(); }
    }
    for (const t of L.cur || []) if (t.type === 'drain' && t.to !== undefined) {
      const a = mres[k++], e = L.src[t.to]; if (!a || !e) continue;
      const o = portalMix.get(e) || [0, 0, 0]; portalMix.set(e, o.map((v, i) => v * .6 + a[i] * .4));
    }
  }
}
let rafLast = 0, rafIv = 16.7, refreshN = 0, hzN = 0, hzLast = 0, hzS = [], perfSteps0 = 0, nextFrameT = 0, last = performance.now(), acc = 0, perfT = 0, perfN = 0, perfBad = 0, perfGood = 0, steppedDown = false, pendingTier = null;
function applyTier(t, keep) { tierSettings(t); resize(); if (keep && dye) resizeDyeKeep(); else { buildSim(); clearSim(); } }
function loop(now) {
  rafN++;
  if (hzN < 90 && !forcedHz) { const d = now - hzLast; hzLast = now; if (d > 4 && d < 40) hzS.push(d); if (++hzN === 90 && hzS.length > 30) { hzS.sort((a, b) => a - b); const m = 1000 / hzS[Math.floor(hzS.length * .15)]; /* the fast end: a slow phone drawing every other refresh must not pass for a 30 Hz screen */ screenHz = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165].reduce((b, v) => Math.abs(v - m) < Math.abs(b - m) ? v : b, 60); setStepHz(); } }
  if (!simReady || gl.isContextLost()) { requestAnimationFrame(loop); return; }   // nothing to draw yet: keep the loop alive
  { const d = now - rafLast; rafLast = now; if (d > 3 && d < 60) rafIv += (d - rafIv) * (d < rafIv * 1.5 ? .1 : .01); }   // missed frames barely move it, a real rate change still does   // live refresh interval: phones with a variable rate change it while you touch
  if (fpsCap && 1000 / fpsCap > rafIv * 1.25) {   // cap below the live refresh rate: draw on a schedule, with half a refresh of slack so no frame is ever missed by a hair
    const step = 1000 / fpsCap;
    if (now < nextFrameT - rafIv * .5) { requestAnimationFrame(loop); return; }
    nextFrameT = now - nextFrameT > step ? now + step : nextFrameT + step;
  }
  const real = Math.min((now - last) / 1000, .1); last = now;
  if (real < .1 && !document.hidden) { lookTime[lookLines ? 'lines' : 'glow'] += real; { const k = lookInk.map(h => Math.round(h)).join('+'); lookTime[k] = (lookTime[k] || 0) + real; } lookTime[lookSoft ? 'soft' : 'bright'] = (lookTime[lookSoft ? 'soft' : 'bright'] || 0) + real; }
  if ((qPref === 'auto' || physPref === 'auto') && !(tune.fps !== null || tune.steps || tune.grid || tune.passes) && !waterHeld() && levelTime > 2 && $('menu').hidden && !document.hidden) {   // a card on screen pauses the water: not a slow phone
    perfT += real; perfN++;
    if (perfT > 2.5) {
      const fps = perfN / perfT, sps = (stepCount - perfSteps0) / perfT, target = Math.min(fpsCap || screenHz, 60, 1000 / rafIv);   /* a phone that lowers its own refresh rate (VRR) is not a slow game */
      const behind = sps < stepHz * .92, slow = fps < target * .85;   // water in slow motion / frames below target
      perfBad = behind || slow ? perfBad + 1 : 0; if (fps < target * .95 || behind) perfGood = 0;
      if (perfBad >= (behind ? 2 : 3)) {
        perfBad = 0; steppedDown = true;
        const gOk = qPref === 'auto' && tier < TIERS.length - 2, pOk = physPref === 'auto' && phys < PHYS.length - 1;   /* auto stops at Low: Lowest only by hand */
        if (gOk && !behind) { autoTier = tier + 1; try { LS.setItem('eddy-q-auto', autoTier); } catch (e) {} applyTier(autoTier, true); }
        else if (pOk) { autoPhys = phys + 1; applyPhys(autoPhys); }
        else if (gOk) { autoTier = tier + 1; try { LS.setItem('eddy-q-auto', autoTier); } catch (e) {} applyTier(autoTier, true); }
      } else if (++perfGood >= (steppedDown ? 12 : 6) && qPref === 'auto' && tier > 0 && pendingTier === null) {   /* it recovers too: 30 s smooth after a step down, 15 s otherwise */ pendingTier = tier - 1; autoTier = tier - 1; perfGood = 0;
        try { LS.setItem('eddy-q-auto', autoTier); } catch (e) {} }   // smooth for 15 s: better looks from the next level
      perfT = perfN = 0; perfSteps0 = stepCount;
    }
  } else perfSteps0 = stepCount;
  if (!window.__eddyPause) {   // the picture is always drawn; only the water's steps wait while something holds it (a card, the start card, a lesson pause)
    if (!waterHeld()) {
    acc += real;
    let n = Math.min(4, Math.max(0, Math.round(acc / CFG.DT)));
    if (inkTest.turbo) n = inkTest.turbo;   // test only: many steps per picture   // round, not floor: a refresh that comes a hair early still gets its step
    for (let i = 0; i < n; i++) simStep();
    acc -= n * CFG.DT; if (Math.abs(acc) > CFG.DT) acc = 0;
    } else acc = 0;
    if (previewWanted()) velSample();
    render(simTime);
    zoneFlash = Math.max(0, zoneFlash - real * 1.5);
    for (const k of touches) k.t -= real * 1.6;
    touches = touches.filter(k => k.t > 0);
    for (const t of tools) if (t.showP > 0) t.showP -= real;
    updatePower();
    drawUI(simTime);
  }
  perfTick(now, real);
  if (L.goals && !window.__eddyPause && real > 0 && real < .5 && $('menu').hidden && lvFT.length < 30000) { lvFT.push(real * 1000); lvTouch.push(ptrs.size > 0 || now - lastPtrT < 150 ? 1 : 0); }
  if (L.goals && !window.__eddyPause && real > 0) { const S = st0(); S.frames++; S.ftime += real; if (S.frames % 600 === 0) saveStats(); }
  requestAnimationFrame(loop);
}

// ---- performance readout: tap the level title three times (or open with #fps) to toggle
let rafN = 0, perfOn = location.hash === '#fps', pFrames = 0, pT = 0, pWorst = 0, pLastSteps = 0;
try { if (LS.getItem('eddy-showfps') === '1') perfOn = true; } catch (e) {}
function setPerf(v) { perfOn = v; $('perf').hidden = !v; try { LS.setItem('eddy-showfps', v ? '1' : '0'); } catch (e) {} }
function perfTick(now, real) {
  if (!perfOn) return;
  pFrames++; pT += real; pWorst = Math.max(pWorst, real);
  if (pT >= 1) {
    const el = $('perf');
    el.hidden = false;
    const avg = a => a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '–', sv = solverName(SOLVER());
    el.textContent = `build ${BUILD}\n${(pFrames / pT).toFixed(0)} fps  (slowest ${(pWorst * 1000).toFixed(0)} ms)\n` +
      `water step ${avg(pStep)} ms, of it solver ${avg(pSolve)} ms (${sv})\n` +
      `full-precision blending: ${FLT_LIN ? 'yes' : 'no'}${R32 ? '' : ', no full-precision targets'}\n` +
      `water ${((stepCount - pLastSteps) / pT).toFixed(0)} steps/s of ${stepHz}, ${CFG.PRESSURE_IT} passes\n` +
      `refresh now ${(rafN / pT).toFixed(0)} Hz (detected ${screenHz})\n` +
      `ink ${dye.w}x${dye.h}  water cells ${vel.w}x${vel.h} (cell ${cellLabel(CFG.SIM).split(' ')[0]})\n` +
      `screen ${cw}x${ch} @${dpr}x  gfx ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}  water ${tune.grid || tune.passes || tune.steps ? 'tuned' : PHYS[phys].name + (physPref === 'auto' ? ' (auto)' : '')}\n` +
      `${devLine()}\n` +
      `frame cap ${fpsCap ? +fpsCap.toFixed(1) + ' fps' : 'none'}${tune.fps !== null ? ' (tuned)' : ''}  steps ${stepHz}/s${tune.steps ? ' (tuned)' : ''}`;
    pFrames = 0; pT = 0; pWorst = 0; pLastSteps = stepCount; rafN = 0; probeNext = true;
  }
}
$('title').addEventListener('click', () => openMenu('levels'));
$('burger').addEventListener('click', () => { if (!$('menu').hidden) { $('menu').hidden = true; return; } openMenu('home'); });
new MutationObserver(() => document.body.classList.toggle('menu-open', !$('menu').hidden)).observe($('menu'), { attributes: true, attributeFilter: ['hidden'] });
// tuning panel (Lab testing): sliders over the same settings, applied live
const TUNE_ROWS = [
  ['fps', 'Frames/s', TUNE.fps, v => v === null ? 'auto · ' + (+fpsCap.toFixed(1) || 'all') : v === 0 ? 'every refresh' : v + ' fps'],
  ['steps', 'Water steps/s', TUNE.steps, v => v === null ? 'auto · ' + stepHz : v + ' /s'],
  ['grid', 'Cell size', TUNE.grid, v => v === null ? 'auto · ' + cellLabel(CFG.SIM).split(' ')[0] : cellLabel(v).split(' ')[0]],
  ['solver', 'Water solver', TUNE.solver, v => solverName(v)],
  ['ink', 'Ink per source', TUNE.ink, v => v === null ? inkDef() + '× · default' : v + '×'],
  ['fade', 'Ink fading', TUNE.fade, v => Math.round((v ?? fadeDef()) * 100) + '%/s' + (v === null ? ' · default' : '')],
  ['tmix', 'Swirls mix the ink', TUNE.tmix, v => { const x = v ?? mixDef(); return (x ? x + '×' : 'off') + (v === null ? ' · default' : ''); }],
  ['swipe', 'Fastest swipe push', TUNE.swipe, v => (v ?? 2) + '×' + (v === null ? ' · default' : '')],
  ['spread', 'Colour mixing', TUNE.spread, v => v === 0 ? 'off' : (v ?? 4) + ' px' + (v === null ? ' · default' : '')],
  ['passes', 'Solver passes', TUNE.passes, v => v === null ? 'auto · ' + CFG.PRESSURE_IT : v + ' passes'],
  ['gfx', 'Graphics', ['auto', 3, 2, 1, 0], v => v === 'auto' ? 'auto · ' + TIERS[tier].name : TIERS[v].name]];
const WATER_ROWS = [   // the water's own properties (Lab testing): its own small panel, opened from the tuning panel
  ['curl', 'Swirl boost', TUNE.curl, v => (v ?? CFG.CURL) + (v === null ? ' · default' : '')],
  ['vcs', 'Skip cell wiggles', TUNE.vcs, v => v ? 'on' : 'off · default'],
  ['vdiss', 'Slows down', TUNE.vdiss, v => Math.round((v ?? CFG.VEL_DISS) * 100) + '%/s' + (v === null ? ' · default' : '')],
  ['wind', 'Wind', TUNE.wind, v => v ? v + '%/s' : 'off · default'],
  ['wsize', 'Wind size', TUNE.wsize, v => Math.round((v ?? WIND_SIZE) * 100) + '%' + (v === null ? ' · default' : '')],
  ['woct', 'Small gusts', TUNE.woct, v => { const x = v ?? 2; return (x === 1 ? 'none' : x - 1 + '×') + (v === null ? ' · default' : ''); }],
  ['wchg', 'Gusts change', TUNE.wchg, v => (v ?? .15) + '/s' + (v === null ? ' · default' : '')],
  ['wtrav', 'Gusts travel', TUNE.wtrav, v => v ? v + '/s' : 'off · default'],
  ['macn', 'Ink: unsqueeze', TUNE.macn, v => { const x = v ?? 8; return (x ? x + ' passes' : 'off') + (v === null ? ' · default' : ''); }],
  ['vsm', 'Ink: smooth speeds', TUNE.vsm, v => v === null ? 'off · default' : v === 1 ? 'a little' : 'more'],
  ['wgrid', 'Water grid', TUNE.wgrid, v => v ? 'on' : 'off · default']];
const WIND_SIZE = .4;
function renderWater() {   // small and movable like the ink window: it stays open while playing
  let p = $('waterp');
  const st = 'font:600 10.5px/1.2 Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.9);border:1px solid rgba(190,225,255,.45);border-radius:8px;padding:2px 6px;min-height:0;min-width:0;height:auto;width:auto;margin:0';
  if (!p) {
    p = document.createElement('div'); p.id = 'waterp'; document.body.appendChild(p);
    p.style.cssText = st + ';position:fixed;left:8px;top:calc(96px + env(safe-area-inset-top));z-index:40;padding:5px 6px;width:min(250px,calc(100vw - 16px));box-sizing:border-box;touch-action:none';
    p.addEventListener('pointerdown', e => e.stopPropagation()); p.addEventListener('touchstart', e => e.stopPropagation());
    let off = [0, 0], drag = null, moved = false; try { off = JSON.parse(LS.getItem('eddy-waterp-pos') || '[0,0]'); } catch (e) {}
    const place = () => { p.style.transform = `translate(${off[0]}px,${off[1]}px)`; }; place();
    p.addEventListener('pointerdown', e => { if (e.target.closest('input')) return; drag = { x: e.clientX, y: e.clientY, o: off.slice(), id: e.pointerId }; moved = false; });   // drag the panel (anywhere but a slider) to move it out of the way
    addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!moved && Math.hypot(dx, dy) < 8) return; moved = true; off = [drag.o[0] + dx, drag.o[1] + dy]; place(); });
    addEventListener('pointerup', e => { if (!drag || e.pointerId !== drag.id) return; drag = null; if (moved) try { LS.setItem('eddy-waterp-pos', JSON.stringify(off)); } catch (er) {} });
    p.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  }
  const val = r => { const v = tune[r[0]] ?? null; return r[3](v).replace(' · default', ''); };
  p.innerHTML = `<div style="display:grid;grid-template-columns:auto 1fr 6.5ch;gap:1px 6px;align-items:center">` + WATER_ROWS.map(r => `<span>${r[1]}</span><input type="range" data-k="${r[0]}" min="0" max="${r[2].length - 1}" step="1" value="${Math.max(0, r[2].indexOf(tune[r[0]] ?? null))}" style="width:100%;height:18px;margin:0;accent-color:#ffd678"><span data-v="${r[0]}" style="text-align:right;white-space:nowrap;${tune[r[0]] != null ? 'color:#ffcf5a' : 'opacity:.75'}">${val(r)}</span>`).join('') +
    `</div><div style="display:flex;gap:3px;margin-top:4px;align-items:center"><button id="wp-close" style="${st}">close</button><button id="wp-reset" style="${st}">defaults</button><span style="margin-left:auto;opacity:.55;font-weight:400;font-size:9px">yellow: changed · drag to move</span></div>`;
  p.querySelectorAll('input').forEach(inp => {
    const k = inp.dataset.k, r = WATER_ROWS.find(x => x[0] === k);
    inp.addEventListener('input', () => {
      tune[k] = r[2][+inp.value]; try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {}
      const e = p.querySelector(`[data-v=${k}]`); e.textContent = val(r); e.style.cssText = 'text-align:right;white-space:nowrap;' + (tune[k] != null ? 'color:#ffcf5a' : 'opacity:.75');
    });
  });
  p.querySelector('#wp-reset').onclick = () => { for (const [k] of WATER_ROWS) tune[k] = null; try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {} renderWater(); };
  p.querySelector('#wp-close').onclick = () => toggleWater(false);
}
function toggleWater(on) { const w = $('waterp'); on = on ?? !(w && w.style.display !== 'none'); if (on) { if ($('tunep')) toggleTune(false); renderWater(); $('waterp').style.display = ''; } else if (w) w.style.display = 'none'; const b = $('tp-water'); if (b) b.classList.toggle('on', !!on); }   // hidden, not removed: it keeps its place and its drag handlers
function tuneVal(k) { return k === 'gfx' ? qPref : tune[k]; }
function renderTune() {
  let p = $('tunep');
  if (!p) { p = document.createElement('div'); p.id = 'tunep'; document.body.appendChild(p); }
  p.innerHTML = TUNE_ROWS.map(([k, name, list, lab]) => `<div class="row"><span>${name}</span><input type="range" data-k="${k}" min="0" max="${list.length - 1}" step="1" value="${Math.max(0, list.indexOf(tuneVal(k)))}"><span class="v" data-v="${k}">${lab(tuneVal(k))}</span></div>`).join('') +
    `<div class="bt"><button id="tp-reset">all auto</button><button id="tp-perf" class="${perfOn ? 'on' : ''}">performance overlay</button><button id="tp-curve" class="${curveT && curveT.mode ? 'on' : ''}">ink &amp; curve tools</button><button id="tp-water" class="${$('waterp') && $('waterp').style.display !== 'none' ? 'on' : ''}">water</button><button id="tp-close">close</button></div>` +
    `<div style="font-size:11px;opacity:.55;text-align:center;margin-top:6px">build ${BUILD}</div>`;
  p.querySelectorAll('input').forEach(inp => {
    const k = inp.dataset.k, [, , list, lab] = TUNE_ROWS.find(r => r[0] === k);
    const set = () => {
      const v = list[+inp.value];
      if (k === 'gfx') { qPref = v; if (v === 'auto') autoTier = 0; try { LS.setItem('eddy-q', v); LS.setItem('eddy-q-auto', autoTier); } catch (e) {} applyTier(v === 'auto' ? autoTier : v, true); }
      else { const was = tune[k]; tune[k] = v; try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {} applyTune(); if (k === 'solver' && was !== v) { solverLook(); waterReset(); } }
      perfT = perfN = 0; p.querySelectorAll('.v').forEach(e => { const r = TUNE_ROWS.find(x => x[0] === e.dataset.v); e.textContent = r[3](tuneVal(r[0])); });
    };
    inp.addEventListener(k === 'grid' ? 'change' : 'input', set);   // the grid is rebuilt on release, the rest live
    if (k === 'grid') inp.addEventListener('input', () => { p.querySelector('[data-v=grid]').textContent = lab(list[+inp.value]) + ' …'; });
  });
  p.querySelector('#tp-reset').onclick = () => { tune = { fps: null, steps: null, grid: null, passes: null }; try { LS.setItem('eddy-tune', '{}'); LS.setItem('eddy-q', 'auto'); } catch (e) {} qPref = 'auto'; applyTier(autoTier, true); applyTune(); renderTune(); };
  p.querySelector('#tp-close').onclick = () => toggleTune(false);
  p.querySelector('#tp-water').onclick = () => toggleWater();
  p.querySelector('#tp-curve').onclick = e => { if (!curveT || !curveT.show) return; curveT.show(curveT.mode ? 0 : 2); e.currentTarget.classList.toggle('on', !!curveT.mode); };
  p.querySelector('#tp-perf').onclick = e => { setPerf(!perfOn); if (!perfOn) $('perf').hidden = true; e.currentTarget.classList.toggle('on', perfOn); };
}
function toggleTune(on) { on = on ?? !$('tunep'); if (on) renderTune(); else if ($('tunep')) $('tunep').remove(); $('tuneb').classList.toggle('on', !!on); }
// testers get the tuning only after the whole test; three quick taps unlock it early (for Marius)
let tuneTaps = [];
const tuneOpen = () => { try { return LS.getItem('eddy-tune-unlock') === '1'; } catch (e) { return false; } };   // developer settings: only three quick taps open them, never anything else
function refreshTuneLock() { $('tuneb').classList.toggle('locked', !tuneOpen()); }
if (window.EDDY_LAB) {
  $('tuneb').hidden = false; refreshTuneLock();
  $('tuneb').onclick = () => {
    if (tuneOpen()) { toggleTune(); return; }
    const now = performance.now(); tuneTaps = tuneTaps.filter(t => now - t < 900); tuneTaps.push(now);
    if (tuneTaps.length >= 3) { try { LS.setItem('eddy-tune-unlock', '1'); } catch (e) {} refreshTuneLock(); setHint('Developer settings enabled', true); Snd.tick(4, .6); return; }
    const b = $('tuneb').getBoundingClientRect(); lockTipUntil = performance.now() + 2500; lockTipAt = [(b.left + b.width / 2) * dpr, (b.top - 58) * dpr, (b.left + b.width / 2) * dpr, (b.top - 2) * dpr];
  };
}
if (window.EDDY_LAB) $('lookb').hidden = false;
const RIM_INFO = { target: ['Target', 'The coloured parts of the rim show how much of each colour the ring needs at least. The grey part can be any colour.'], bars: ['Bars', 'One bar per colour under the ring: keep each white mark inside its coloured band.'], tracks: ['Tracks', 'Each colour has its own track: keep its dot inside its arc.'] };
function openRim() {   // how rings show their recipe: four ways, picked while the rings run
  let el = $('rimp'); if (!el) { el = document.createElement('div'); el.id = 'rimp'; document.body.appendChild(el); }
  el.hidden = false;
  el.innerHTML = `<div class="lrow"><span>${tr0('Rings')}</span><div>${RIM_MODES.map(k => `<button data-v="${k}" class="${k === rimMode ? 'on' : ''}">${tr0(RIM_INFO[k][0])}</button>`).join('')}</div></div><p>${tr0(RIM_INFO[rimMode][1])}</p><div class="bt"><button id="rimp-close">${tr0('Done')}</button></div>`;
  el.querySelectorAll('[data-v]').forEach(b => b.onclick = () => { rimMode = b.dataset.v; survey.rim = rimMode; saveSurvey(); try { LS.setItem('eddy-rim', rimMode); } catch (e) {} Snd.tick(4, .6); openRim(); });
  el.querySelector('#rimp-close').onclick = () => { el.hidden = true; };
}
function renderLookPanel() {
  const el = $('lookp'), row = (k, label, opts, cur) => `<div class="lrow"><span>${label}</span><div>${opts.map(([v, t]) => `<button data-k="${k}" data-v="${v}" class="${v === cur ? 'on' : ''}">${t}</button>`).join('')}</div></div>`;
  const wheel = `<div class="lrow"><span>Inks</span><div style="align-items:center;gap:10px;flex-wrap:nowrap"><canvas id="lk-wheel" style="position:static;width:132px;height:132px;touch-action:none;display:block;flex-shrink:0"></canvas><div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start"><span style="font-size:11px;opacity:.7;max-width:110px;line-height:1.3">Drag the dots around the ring</span><button data-k="inkdef" data-v="1">Default</button></div></div></div><div class="lrow"><span>Sets</span><div>${INK_PRESETS.map(([n, hs], i) => `<button data-k="inkset" data-v="${i}" class="${hs.every((h, j) => Math.round(lookInk[j]) === h) ? 'on' : ''}" style="padding:4px 7px;display:flex;align-items:center;gap:4px">${hs.map(h => `<i style="width:9px;height:9px;border-radius:50%;display:inline-block;background:rgb(${hsv(h, SAT_INK).map(x => Math.round(x * 255)).join(',')})"></i>`).join('')}<b style="font-weight:500">${n}</b></button>`).join('')}</div></div>`;
  const ctr = curveT ? (['low', 'mid', 'high'].find(curveIs) || '') : lookSoft ? 'low' : 'high', glw = curveT ? (Object.keys(GLOWS).find(k => Math.abs(GLOWS[k] - curveT.glow) < 1e-3) || '') : '';
  el.innerHTML = wheel + row('contrast', 'Contrast', [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']], ctr) +
    (curveT ? row('glowlv', 'Glow', [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']], glw) : '') +
    (row('style', 'Style', [['glow', 'Filled'], ['lines', 'Lines']], lookLines ? 'lines' : 'glow') + (CTRL_LAB ? row('rim', 'Rings', RIM_MODES.map(k => [k, RIM_INFO[k][0]]), rimMode) + row('ctrl', 'Controls', [['detailed', 'Detailed'], ['quick', 'Quick']], ctrlPref) : '')).replace(/<\/div><\/div>$/, '</div><button id="lookp-close">Done</button></div>');   // Done sits at the end of the last row
  el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    if (k === 'inkset') { lookInk = INK_PRESETS[+v][1].slice(); try { LS.setItem('eddy-inks2', JSON.stringify(lookInk)); } catch (e) {} setInks(L); renderTools(); }
    if (k === 'inkdef') { lookInk = INK_DEFAULT.slice(); try { LS.setItem('eddy-inks2', JSON.stringify(lookInk)); } catch (e) {} setInks(L); renderTools(); }
    if (k === 'contrast') { if (curveT) setContrast(v); else { lookSoft = v === 'low'; try { LS.setItem('eddy-glowsoft', lookSoft ? '1' : '0'); } catch (e) {} } }
    if (k === 'glowlv') setGlowLv(v);
    if (k === 'rim') { rimMode = v; survey.rim = v; saveSurvey(); try { LS.setItem('eddy-rim', v); } catch (e) {} }
    if (k === 'ctrl') { ctrlPref = v; survey.ctrl = v; saveSurvey(); sel = null; try { LS.setItem('eddy-ctrl', v); } catch (e) {} }
    if (k === 'style') { lookLines = v === 'lines'; try { LS.setItem('eddy-look', v); } catch (e) {} lookT0 = performance.now(); }
    markHint('look'); saveStats(); Snd.tick(4, .6); renderLookPanel();
  });
  el.querySelector('#lookp-close').onclick = () => { el.hidden = true; $('lookb').classList.remove('on'); };
  inkWheel($('lk-wheel'));
}
function inkWheel(cv) {   // colour picker: the three inks as dots on one ring of hues; a dot only moves around the ring (hue), never in or out
  const r = devicePixelRatio || 1, S = cv.clientWidth * r; if (!S) return; cv.width = cv.height = S;
  const g = cv.getContext('2d'), c = S / 2, R = S * .4, ring = S * .085, dot = S * .085;
  const at = h => [c + Math.cos(h * Math.PI / 180) * R, c - Math.sin(h * Math.PI / 180) * R];
  const css = h => `rgb(${hsv(h, SAT_INK).map(x => Math.round(x * 255)).join(',')})`;
  const draw = () => {
    g.clearRect(0, 0, S, S);
    for (let h = 0; h < 360; h += 2) { g.beginPath(); g.strokeStyle = css(h); g.lineWidth = ring; g.arc(c, c, R, -(h + 1.4) * Math.PI / 180, -(h - 1.4) * Math.PI / 180); g.stroke(); }
    lookInk.forEach((h, i) => { const [x, y] = at(h); g.beginPath(); g.arc(x, y, dot, 0, 6.3); g.fillStyle = css(h); g.fill(); g.lineWidth = 2.5 * r; g.strokeStyle = '#fff'; g.stroke();
      g.fillStyle = '#0b0e18'; g.font = `600 ${11 * r}px Outfit,sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), x, y + .5 * r); });
  };
  draw();
  let drag = -1, lastT = 0;
  const hueAt = e => { const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) * r - c, y = (e.clientY - b.top) * r - c; return ((Math.atan2(-y, x) * 180 / Math.PI) + 360) % 360; };
  cv.onpointerdown = e => { e.stopPropagation(); const b = cv.getBoundingClientRect(), x = (e.clientX - b.left) * r, y = (e.clientY - b.top) * r; let best = -1, bd = dot * 2.2;
    lookInk.forEach((h, i) => { const [px, py] = at(h), d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = i; } });
    if (best < 0) return; drag = best; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = e => { if (drag < 0) return; lookInk[drag] = hueAt(e); draw(); const t = performance.now(); if (t - lastT > 60) { lastT = t; setInks(L); } };
  cv.onpointerup = cv.onpointercancel = () => { if (drag < 0) return; drag = -1; try { LS.setItem('eddy-inks2', JSON.stringify(lookInk.map(h => Math.round(h)))); } catch (e) {} setInks(L); renderTools(); markHint('look'); };
}
(() => {   // the look panel can be dragged out of the way, like the developer panels
  const el = $('lookp'); let d = null, mv = false, off = [0, 0]; try { off = JSON.parse(LS.getItem('eddy-lookp-pos') || '[0,0]'); } catch (e) {}
  const place = () => { el.style.translate = `${off[0]}px ${off[1]}px`; }; place();
  el.addEventListener('pointerdown', e => { if (e.target.closest('button,input,canvas')) return; d = { x: e.clientX, y: e.clientY, o: off.slice(), id: e.pointerId }; mv = false; });
  addEventListener('pointermove', e => { if (!d || e.pointerId !== d.id) return; const dx = e.clientX - d.x, dy = e.clientY - d.y; if (!mv && Math.hypot(dx, dy) < 8) return; mv = true; off = [d.o[0] + dx, d.o[1] + dy]; place(); });
  addEventListener('pointerup', e => { if (!d || e.pointerId !== d.id) return; d = null; if (mv) try { LS.setItem('eddy-lookp-pos', JSON.stringify(off)); } catch (er) {} });
  el.style.touchAction = 'none';
})();
$('lookb').onclick = () => { const el = $('lookp'), on = el.hidden; el.hidden = !on; $('lookb').classList.toggle('on', on); if (on) { if ($('tunep')) $('tunep').hidden = true; renderLookPanel(); } markHint('look'); };

let titleTaps = [];
$('dots').addEventListener('click', () => {
  const t = performance.now(); titleTaps = titleTaps.filter(x => t - x < 1200); titleTaps.push(t);
  if (titleTaps.length >= 3) { setPerf(!perfOn); titleTaps = []; }
});

let rz;
function refitCam() { if (!simReady || cw < 2) return; resize(); if (!camUser) { cam.s = cam.fit * startZoom(); cam.x = L.camX !== undefined ? L.camX : VW / 2; cam.y = L.camY !== undefined ? L.camY : H / 2; clampCam(); } }
if (window.ResizeObserver) {   // the bars change height after a level is laid out (tool chips, a two-line title): fit the tank again, unless the player zoomed
  let rh = 0; const ro = new ResizeObserver(() => { cancelAnimationFrame(rh); rh = requestAnimationFrame(() => {
    refitCam();
  }); });
  ro.observe($('top')); ro.observe($('bottom'));
}
addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { resize(); if (!simReady && cw > 1) loadLevel(li); }, 120); });   // started before the window had a size (cold app start)
// the phone can take the GPU away while the app sits in the background: come back with a fresh start (progress is saved)
canvas.addEventListener('webglcontextlost', e => e.preventDefault());
canvas.addEventListener('webglcontextrestored', () => location.reload());
document.addEventListener('visibilitychange', () => { if (!document.hidden && gl.isContextLost()) location.reload(); });

let start = 0;
try {   // resume by name, so new chapters do not shift you to another level
  const n = LS.getItem('eddy-level-name'), i = LEVELS.findIndex(l => l.name === n);
  if (i >= 0) start = i;
  else { const old = +LS.getItem('eddy5-level') || 0;   // saved before names: index from the old order, without Flow
    start = old >= 10 && !LEVELS.some(l => l.name === 'Brush' && doneSet.has(l.name)) ? Math.min(LEVELS.length - 1, old + 8) : old; }
} catch (e) {}
L = LEVELS[start] || LEVELS[0];
li = LEVELS.indexOf(L); H = L.h || 20; VW = L.w || 10;
resize();
loadLevel(li);
requestAnimationFrame(loop);

for (const l of LEVELS) if (l.zones && !Object.keys(l.tools).length && bestPower[l.name] === 0) { delete bestPower[l.name]; delete bestStars[l.name]; }
window.__eddy = { layOn: () => layOn(), dbg: () => [SOLVER(), STAG(), LAYERS(), !!lay, lay && lay.v === vel, lay && lay.d === dye, JSON.stringify(tune)], get steps() { return stepCount; }, tutMark: k => tutMark(k), get midHold() { return midHold; }, exportText: () => buildExport({ querySelector: () => null }), lv0: () => LEVELS[0].name, menu: p => openMenu(p), get sel() { return sel; }, get tutDone() { return [...tutDone]; }, panel: () => { if (!sel) return null; const g = panelGeo(sel), c = sel.type === "pump" ? crossPos(sel) : null; const k = 1 / dpr; return { bin: g.bin.map(v => v * k), move: g.move.map(v => v * k), s0: g.s0 * k, s1: g.s1 * k, cy: g.cy * k, cross: c && c.map(v => v * k) }; }, set strokes(v) { strokes = v; }, set aimDrags(v) { aimDrags = v; }, get levelTime() { return levelTime; }, get dt() { return CFG.DT; }, setGate(i, o) { const ob = (L.obs || []).filter(x => x.gate)[i]; if (!ob) return; if (o) gateOpen.add(ob); else gateOpen.delete(ob); buildMask(maskCanvas.width, maskCanvas.height); }, get lit() { return litSet.size; }, CFG, LEVELS, get score() { return scoreNow(); }, get strokes() { return strokes; }, get goals() { return goals; }, get done() { return done; }, get tools() { return tools; }, cam,
  loadLevel, place(type, x, y, a, p) { const t = { type, x, y, a: a === undefined ? Math.PI / 2 : a, p: p || 1, pad: (L.pads || []).find(q => q.x === x && q.y === y) || null }; tools.push(t); renderTools(); return t; },
  clearTools() { tools = []; renderTools(); },
  toScreen(x, y) { const [a, b] = toPx(x, y); return [a / dpr, b / dpr]; },
  setCam(x, y, s) { cam.x = x; cam.y = y; if (s) cam.s = s; clampCam(); },
  swipe(x, y, dx, dy) { swipes.push({ x, y, dx, dy }); },
  setTune(o) { Object.assign(tune, o); applyTune(); },
  get stepHz() { return stepHz; },
  get prev() { return { vsmOk, vsmFail, want: previewWanted(), tool: !!previewTool }; },
  get cells() { return [vel.w, vel.h]; },
  dyeMap(nx, ny) {   // testing: the ink, binned into nx*ny cells (r,g,b sums)
    const w = nx * 4, h = ny * 4, f = fbo(w, h, FMT.rgba, gl.HALF_FLOAT, gl.LINEAR);
    P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, dye.read.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(f);
    const buf = new Float32Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, buf);
    gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fbo); allTargets = allTargets.filter(o => o !== f);
    const out = new Float32Array(nx * ny * 3);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, b = ((y >> 2) * nx + (x >> 2)) * 3; out[b] += buf[i]; out[b + 1] += buf[i + 1]; out[b + 2] += buf[i + 2]; }
    return Array.from(out, v => v / 16);
  },
  manualStep(k, draw = true) { for (let i = 0; i < k; i++) simStep(); if (draw) { render(simTime); drawUI(simTime); } } };
window.__eddyDraw = { drawGoalAt, judge, relInks, INKS, get cam() { return cam; }, get pads() { return [topPad, botPad, dpr, ch, cw, VW, H]; }, get ctx() { return ctx; }, set ctx(c) { ctx = c; }, get dpr() { return dpr; }, set dpr(d) { dpr = d; }, set rim(m) { rimMode = m; } };
