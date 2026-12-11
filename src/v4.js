/* Eddy, https://github.com/MariusKlug/eddy
MIT License

Copyright (c) 2026 Marius Klug
Copyright (c) 2017 Pavel Dobryakov (WebGL-Fluid-Simulation, which Eddy started from)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE. */
// ================================================================ setup
const canvas = document.getElementById('gl');
const ui = document.getElementById('ui');
let ctx = ui.getContext('2d');   // let: the card animations borrow the drawing code with their own canvas
const gl = canvas.getContext('webgl2', {alpha:false, depth:false, stencil:false, antialias:false, preserveDrawingBuffer:false});
/*TEST*/if (window.EDDY_GLCHK) { window.__glErr = []; for (const f of ["drawArrays", "drawElements", "readPixels", "bindFramebuffer", "texImage2D", "uniform1i", "uniform1f", "uniform2f", "uniform4fv", "bindTexture", "useProgram", "blendFunc"]) { const o = gl[f].bind(gl); gl[f] = (...a) => { const r = o(...a); const e = gl.getError(); if (e && window.__glErr.length < 5) window.__glErr.push(f + " " + e + " " + new Error().stack.split("\n").slice(2, 4).join(" <- ")); return r; }; } }/*/TEST*/   // test only: which call fails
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
let relaxed = false, lookTime = {}, lookPal = 'old-green', lookSoft = false, lookInk = [222, 157, 20], lookContrast = 'mid', lookGlow = 'mid';   /* defaults: blue, pink, gold hues, mid contrast, mid glow */
try { lookTime = JSON.parse(LS.getItem('eddy-looktime') || '{}'); lookPal = LS.getItem('eddy-pal') || 'old-green'; lookSoft = LS.getItem('eddy-glowsoft') !== '0'; lookContrast = LS.getItem('eddy-contrast2') || 'mid'; lookGlow = LS.getItem('eddy-glowlv') || 'mid'; } catch (e) {}
try { relaxed = LS.getItem('eddy-relaxed') === '1'; } catch (e) {}
let easySet = new Set();
try { easySet = new Set(JSON.parse(LS.getItem('eddy-easy') || '[]')); } catch (e) {}
const easyNow = () => typeof L !== 'undefined' && L && easySet.has(L.name);
const widen = r => easyNow() ? [r[0] > 0 ? Math.max(0, r[0] - .2) : 0, r[1] < 1 ? Math.min(1, r[1] + .2) : 1] : relaxed ? [r[0] > 0 ? Math.max(0, r[0] - .1) : 0, r[1] < 1 ? Math.min(1, r[1] + .1) : 1] : r;
const TIERS = [
  { name: 'High', BLOOM_F: .3, PARTS: true },
  { name: 'Medium', BLOOM_F: .25, PARTS: true },
  { name: 'Low', BLOOM_F: .2, PARTS: false },
  { name: 'Lowest', BLOOM_F: .2, PARTS: false }];   // the ink size follows the water grid (simDims)
// water quality (Marius, 6 Dec): water cells and ink px per cell step down together. A coarser grid makes the water slimy and loses its frizz, fewer ink px only blur.
// Quality, one list for the menu and auto (Marius, 9 Dec): a frame pays for ink pixels (CLAUDE.md "Cost model"), so the steps alternate the ink px per cell with a slightly coarser water,
// 128/120/112 cells across the standard tank (12/11.2/10.5 per world unit, high/mid/low water), ~12 to 30% cheaper each; 30 fps only last (Marius: only when nothing sensible is left). The screen follows the ink (resize).
const PHYS = [[5, 128], [5, 120], [4, 128], [4, 120], [3, 128], [3, 120], [2, 128], [2, 120], [2, 112], [2, 112]].map(([px, SIM], i) =>
  ({ tag: px + ' px' + (SIM < 120 ? ' · low water' : SIM < 128 ? ' · mid water' : '') + (i === 9 ? ' · 30 fps' : ''), SIM, px, half: i === 9 }));
// auto keeps one ink budget for every level (inkBudget, ink megapixels × rate, Marius 9 Dec) instead of a step per tank size; it starts at the standard tank's top step.
// It tries one step up per level visit after 30 s of good frames; once two of those failed (a step down followed) for a tank size, it stops trying this session (Marius, 9 Dec). A new launch tries again, so a hot or charging phone is never stuck low for good.
const INK_TOP = .78;   // just under the standard tank at 5 px (.79 MP), so Everything gets its cheapest step above it (3 px, .82)
let physPref = 'auto', inkBudget = INK_TOP, phys = 0, halfRate = false, goodT = 0, fpsProbe = null, fpsBlind = false, probe = null, probed = 0, failN = {}, perfBad = 0, skipW = false;
try { const v = LS.getItem('eddy-qm'); if (v !== null) physPref = v === 'auto' ? 'auto' : Math.min(PHYS.length - 1, +v); inkBudget = +LS.getItem('eddy-qb') || INK_TOP; } catch (e) {}   // new keys in 0.6.39: eddy-qp and eddy-qh indexed the 6-step list
const sizeKey = () => VW + 'x' + H;
const wqNow = () => PHYS[phys];
const wqName = () => dye && vel ? dye.w / vel.w + wqNow().tag.replace(/^\d+/, '') : wqNow().tag;   // the real ink px: auto may run fewer than its step
// a Jacobi pass reaches one cell, and a squeeze n cells wide needs ~n² passes, so the same physical reach takes 24 × (cells/128)²
const passesFor = cells => Math.round(24 * (cells / 128) ** 2);
function physSettings(p) { const L = PHYS; phys = p = Math.min(p, L.length - 1); halfRate = L[p].half; const tn = typeof tune !== 'undefined' ? tune : {}; CFG.SIM = tn.grid || L[p].SIM; CFG.PRESSURE_IT = tn.passes || passesFor(CFG.SIM); }
let qPref = 'auto', autoTier = 0, fpsPref = 0, screenHz = 60, stepHz = 60, tier = 0, fpsCap = 60;
try { const v = LS.getItem('eddy-q'); if (v !== null) qPref = v === 'auto' ? 'auto' : +v;
  autoTier = +(LS.getItem('eddy-q-auto') || 0); const f = LS.getItem('eddy-fps'); fpsPref = +(LS.getItem('eddy-rate') || 0); if (![0, 1, 2].includes(fpsPref)) fpsPref = 0; } catch (e) {}   // the frame rate: 0 = auto (Quality's last step halves it), 1 = full, 2 = half
const BUILD = '__BUILD__';
const VERSION = '__VERSION__';   // major.minor.patch: patch counts dev pushes, minor means saves are affected (the update notice asks), major a big change; also the offline cache's name
const VER_MINOR = VERSION.split('.').slice(0, 2).join('.'), verCmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || (x[2] || 0) - (y[2] || 0); };
const DEVICE = { model: '', os: '', browser: '', gpu: '', cores: navigator.hardwareConcurrency || 0, mem: navigator.deviceMemory || 0 };
(() => {
  const ua = navigator.userAgent;
  DEVICE.browser = /Firefox\/(\d+)/.test(ua) ? 'Firefox ' + RegExp.$1 : /EdgA?\/(\d+)/.test(ua) ? 'Edge ' + RegExp.$1 : /Chrome\/(\d+)/.test(ua) ? 'Chrome ' + RegExp.$1 : /Version\/(\d+).*Safari/.test(ua) ? 'Safari ' + RegExp.$1 : 'browser';
  DEVICE.os = /Android ([\d.]+)/.test(ua) ? 'Android ' + RegExp.$1 : /iPhone OS ([\d_]+)/.test(ua) ? 'iOS ' + RegExp.$1.replace(/_/g, '.') : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  const m = ua.match(/Android [\d.]+; ([^;)]+)\)/); if (m && m[1] !== 'K') DEVICE.model = m[1].trim();
  if (/iPhone/.test(ua)) DEVICE.model = 'iPhone';
  try { navigator.userAgentData && navigator.userAgentData.getHighEntropyValues(['model', 'platformVersion']).then(v => { if (v.model) DEVICE.model = v.model; if (v.platformVersion && /Android/.test(DEVICE.os)) DEVICE.os = 'Android ' + v.platformVersion.split('.')[0]; }).catch(() => {}); } catch (e) {}
})();
let BATT = null;   // the live battery object; Chrome only, Firefox and Safari have no battery API. Phones may throttle on low battery (Marius, 10 Dec)
try { navigator.getBattery && navigator.getBattery().then(b => BATT = b, () => {}); } catch (e) {}
const battStr = () => BATT ? `battery ${Math.round(BATT.level * 100)}%${BATT.charging ? ' charging' : ''}` : '';
const devLine = () => [DEVICE.model || 'unknown phone', DEVICE.os, DEVICE.browser, DEVICE.gpu, DEVICE.cores ? DEVICE.cores + ' cores' : '', DEVICE.mem ? DEVICE.mem + ' GB' : ''].filter(Boolean).join(', ');
let tune = { fps: null, steps: null, grid: null, passes: null, ink: null, fade: null, spread: null, swipe: null };
const inkDef = 1, fadeDef = .15, spanDef = 3, mixDef = 1;   // look defaults: 1x ink, curve stretch 3, swirl mixing on (Marius, 4 Dec); 15%/s fading (Marius, 6 Dec)
let inkOv = null, fadeOv = null;
try { Object.assign(tune, JSON.parse(LS.getItem('eddy-tune') || '{}')); } catch (e) {}
for (const k of ['solver', 'push', 'pullK', 'give', 'sharp', 'drainR', 'layers', 'inkfix', 'depth', 'keep', 'resurf', 'deepDrain', 'wind', 'wsize', 'woct', 'wchg', 'wtrav']) delete tune[k];   // solvers and wind, tried and dropped (docs/water.md)
if (tune.swm === 'paddle') delete tune.swm;   // paddle is the default since 6.11
delete tune.dpr;   // a pixel ratio cap until 0.6.35; the screen row (scr) is a share of the native resolution
if (tune.blur === false) delete tune.blur;   // off is the default since 0.6.42
// Swirls in the Look panel (Marius, 6 Dec): magical skips cell wiggles and fades the boost out within 2 world units of walls, which keeps the bigger swirls from acting up there; tuning overrides either part
let swirlMagic = true; try { swirlMagic = LS.getItem('eddy-swirl') !== 'real'; } catch (e) {}   // Magical is the default (Marius, 7 Dec)
const srcNow = () => tune.srcv ?? 1, drainNow = () => tune.drn ?? 1, pumpNow = () => tune.pmp ?? 1;
let beatGlow = 0;   // heartbeat glow: the recording page (src/rec/pulse.js) brightens the ink each frame; 0 in every other build
// Magical's wiggles add a roughly fixed stirring that every tool must beat, so it gets a constant extra strength, in pump/drain p (Marius, 7 Dec: drain 20% needed 1.4×, 100% 1.1×; a source, which is a pump at p .4, 1.1×)
const pushOff = () => tune.pushx ?? (swirlMagic ? .07 : 0), pullOff = () => tune.pullx ?? (swirlMagic ? .18 : 0);
const drainP = t => (t.p ?? 1) > 0 ? (t.p ?? 1) * drainNow() + pullOff() : 0;
const vcsOn = () => tune.vcs ?? swirlMagic, curlNow = () => tune.curl ?? (swirlMagic ? 12 : CFG.CURL), cwallW = () => tune.cwall ?? (swirlMagic ? .75 : 0);
const TUNE = { fps: [null, 20, 24, 30, 40, 45, 60, 72, 90, 120, 144, 0], steps: [null, 30, 40, 45, 60, 72, 90, 120], grid: [null, 64, 72, 80, 88, 96, 104, 112, 120, 128, 144, 160, 176, 192, 224, 256], passes: [null, 8, 12, 18, 24, 32, 40], ipc: [null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], ink: [null, .5, .75, 1, 1.25, 1.5, 2], fade: [null, ...Array.from({ length: 20 }, (_, i) => (i + 1) / 100)], srcv: [null, ...Array.from({ length: 41 }, (_, i) => i * 5 / 100)], drn: [null, ...Array.from({ length: 51 }, (_, i) => (i + 10) * 5 / 100)], pmp: [null, ...Array.from({ length: 51 }, (_, i) => (i + 10) * 5 / 100)], pushx: [null, ...Array.from({ length: 21 }, (_, i) => i / 100)], pullx: [null, ...Array.from({ length: 61 }, (_, i) => i / 100)], tmix: [0, null, 2, 3, 4], wgrid: [null, true], vcs: [null, false, true], vsz: [null, 1.5, 2, 3, 4, 6], glow: [null, .1, .15, .2, .25, .3, .4, .5], dots: [null, 'off', 'on'], scr: [null, .3, .4, .5, .6, .7, .8, .9, 1], cwall: [null, 0, .25, .5, .75, 1, 1.5, 2], macn: [0, 1, 2, 4, 6, null, 12, 16, 32], isub: [null, 2, 3, 4], ifs: [false, null], iwc: [false, null], inv: [null, true], blur: [null, true],mr: [5, 10, null, 30, 50, 100], curl: [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, null, 16, 18, 20, 24, 28, 34, 40],rout: [0, .25, .5, .75, null, 1.5, 2, 3], rdec: [0, .1, .2, .3, null, .6, 1, 2], rmin: [0, .05, .1, .2, .3, .5, null], vdiss: [0, .05, .1, null, .5, 1, 2], visc: [null, .02, .05, .1, .2, .4], pmem: [0, .5, null, .9, .95, .99], spread: [0, 1, 2, 3, 4, null, 8, 12, 16, 24, 32], swipe: [1, 1.25, 1.5, null, 2.5, 3],
  swm: [null, 'classic'],swf: [6, 10, 14, null, 25, 32, 40], swr: [.35, .5, null, .9, 1.2, 1.6], swfull: [4, 6, 8, null, 18, 25, 40], swmin: [0, .05, .1, null, .25, .4, .6, 1],
  pshape: [null, 'line'], pshow: [null, true], prad: [.1, .2, .3, .4, null, .6, .7, .8, .9, 1], pwid: [.5, 1, 1.5, null, 3, 4, 6], pthk: [.08, .12, null, .3, .45, .7], pgrip: [.05, .1, .2, .35, null, .75, 1], pmax: [3, 5, 8, 12, 20, null] };   // sliders: further right = more
function applyTune() {
  if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; } else setStepHzAuto();
  physSettings(phys); if (vel) resizeVelKeep();
  tierSettings(tier);
}
function setStepHz() { if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; tierSettings(tier); return; } setStepHzAuto(); }
// one frame rate (Marius, 9 Dec): the water steps once per picture, a whole number of refreshes per step, as close to 60 as possible (90 Hz -> 45, 120 Hz -> 60), or half that
function fullHz() {
  let best = Math.min(60, screenHz), bd = 1e9;
  for (let k = 1; k <= 8; k++) { const r = screenHz / k; if (r < 40 || r > 80) continue; const d = Math.abs(r - 60); if (d < bd - .01) { bd = d; best = r; } }
  return best;
}
const rateK = p => 1 / (fpsPref || (PHYS[p].half ? 2 : 1));
function setStepHzAuto() { stepHz = fullHz() / (fpsPref || (halfRate ? 2 : 1)); CFG.DT = 1 / stepHz; tierSettings(tier); }
if (tune.steps) { stepHz = tune.steps; CFG.DT = 1 / tune.steps; }
const forcedHz = +(location.search.match(/[?&]hz=(\d+)/) || [])[1] || 0;   // ?hz=90 pretends a 90 Hz screen (testing)
const cellLabel = sim => { const x = 128 / sim; return (Math.abs(x - 1) < .01 ? '1× (normal)' : x.toFixed(2).replace(/0$/, '') + '×' + (x < 1 ? ' finer' : ' coarser')); };
const setSnap = () => `graphics ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}, water ${stepHz} steps/s, cell ${cellLabel(CFG.SIM).split(' ')[0]}, ${CFG.PRESSURE_IT} passes, ink ${dye.w / vel.w} px/cell${tune.grid || tune.passes || tune.steps || tune.ipc ? ' (tuned)' : ' (' + (physPref === 'auto' ? 'auto ' : '') + wqName() + ')'}, ${swirlMagic ? 'magical' : 'realistic'} swirls, rings ${rimMode}, ${fpsCap ? 'cap ' + +fpsCap.toFixed(1) + ' fps' : 'no cap'}${tune.fps !== null ? ' (tuned)' : ''}, screen ${screenHz} Hz${easyNow() ? ', easy mix' : ''}${BATT ? ', ' + battStr() : ''}`;
function tierSettings(t) {
  const T = TIERS[t], tn = typeof tune !== 'undefined' ? tune : {}; tier = t;
  CFG.BLOOM_F = tn.glow ?? T.BLOOM_F;   // the performance window can set glow and dots one by one (Marius, 6 Dec)
  document.documentElement.classList.toggle('noblur', tn.blur !== true);   // the browser blurs the canvas behind every button each frame, outside our timer; off by default (Marius, 10 Dec: not needed)
  CFG.PARTS = tn.dots ? tn.dots === 'on' : T.PARTS; fpsCap = typeof tune !== 'undefined' && tune.fps !== null ? tune.fps : screenHz / Math.max(1, Math.round(screenHz / stepHz));   // one picture per water step: more would only draw the same water twice
}
if (qPref === 'auto') autoTier = 0;   // auto graphics stay High: on the S24+ glow, dots and pixel ratio cost almost nothing, so the auto switcher lowers only the water (Marius, 6 Dec)
tierSettings(qPref === 'auto' ? autoTier : qPref);
if (forcedHz) { screenHz = forcedHz; setStepHz(); }
{ const fp = (location.search.match(/[?&]phys=(\d)/) || [])[1]; if (fp !== undefined) physPref = +fp; }   // ?phys=3 forces a quality step, an index into PHYS (testing)
physSettings(physPref === 'auto' ? 0 : physPref);   // loadLevel picks the auto step for the tank size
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
const HUE_NAMES = [[0, 'red'], [22, 'orange'], [42, 'gold'], [58, 'yellow'], [90, 'lime'], [150, 'green'], [172, 'teal'], [186, 'cyan'], [198, 'sky'], [218, 'blue'], [255, 'violet'], [285, 'purple'], [308, 'magenta'], [330, 'pink'], [348, 'red']];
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
const R32 = supportRT(gl.R32F, gl.RED, gl.FLOAT);   // pressure in full precision where the phone can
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
/* some GPUs cut every value written to a half-float target towards zero (Windows, D3D11, measured 5 Dec), which shaved ink off in every pass:
   a random fraction of one rounding step added before writing rounds up exactly as often as the dropped part is large, so on average nothing is lost */
const SR = `uniform float uSR;
vec3 sr(vec3 c){ if(uSR==0.) return c; vec3 a=abs(c), e=exp2(max(floor(log2(max(a,vec3(1e-30)))),vec3(-14.))-10.)*step(vec3(1e-30),a);
  return c+sign(c)*e*fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233))+uSR)*43758.5453); }
`;
const HEAD = `#version 300 es
precision highp float; precision highp sampler2D;
in vec2 vUv; in vec2 vL; in vec2 vR; in vec2 vT; in vec2 vB;
out vec4 fragColor;
` + SR;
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
let macT = null;   // the ink's balanced edge flow: edges, squeeze, balancing
function ensureMac() {
  if (macT && macT.w === vel.w && macT.h === vel.h) return macT;
  if (macT) { const old = [macT.F.read, macT.F.write, macT.D, macT.P.read, macT.P.write, ...macT.S]; for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !old.includes(o)); }
  const W = vel.w, H = vel.h; macT = { w: W, h: H, F: dfbo(W, H, FMT.rgba, gl.HALF_FLOAT, gl.LINEAR), D: fbo(W, H, PF[0], PF[1], gl.NEAREST), P: dfbo(W, H, PF[0], PF[1], gl.NEAREST),
    S: [0, 1].map(() => fbo(W, H, [PFMT[0], PFMT[1]], PFMT[2], gl.NEAREST)) };   // per axis: edge flow and its slopes across (P.slope)
  return macT;
}
let fluxT = null;   // the carried ink after its first axis, in full precision where the phone can
function ensureFlux() {
  const w = dye.read.w, h = dye.read.h; if (fluxT && fluxT.w === w && fluxT.h === h) return fluxT;
  if (fluxT) for (const o of [fluxT.A, fluxT.E]) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); allTargets = allTargets.filter(x => x !== o); }
  fluxT = { w, h, A: fbo(w, h, [PFMT[0], PFMT[1]], PFMT[2], gl.NEAREST), E: fbo(w, h, [PFMT[0], PFMT[1]], PFMT[2], gl.NEAREST) };   // E: each pixel edge's ink (P.flux)
  return fluxT;
}
let HALF_TR = -1;   /* 1 if this phone's half-precision writes cut towards zero (see SR). Measured once: write 1 + 0.75 of a rounding step, read back */
const srOn = (p, k) => { if (HALF_TR < 0) { halfRounding(); p.bind(); } gl.uniform1f(p.u.uSR, HALF_TR && !window.EDDY_DYE32 && k != null ? 1 + (stepCount * .618 + k * .27) % 1 * 100 : 0); };   // per pass and step a different random pattern
function halfRounding() {
  HALF_TR = 0;
  try {
    const f = fbo(1, 1, FMT.rgba || [gl.RGBA16F, gl.RGBA], gl.HALF_FLOAT, gl.NEAREST), cp = P.blendCal, r = new Float32Array(4);
    cp.bind(); gl.uniform4f(cp.u.c, 1 + .75 / 1024, 1, 1, 1); blit(f); gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, r); HALF_TR = r[0] < 1 + .5 / 1024 ? 1 : 0;
    gl.deleteTexture(f.tex); gl.deleteFramebuffer(f.fbo); allTargets = allTargets.filter(o => o !== f);
  } catch (e) {}
}
const MAC_N = () => inkTest.macN ?? tune.macn ?? 8;   // balancing passes for the ink's edge flow (0: the ink reads the water's cells directly)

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
const SOLID = DYN + `uniform sampler2D uCell; float S(vec2 uv){ vec4 c=texture(uCell,uv); return max(c.r,c.a); }\n`;   // uCell: bakeCell
// region effects (filters, converters, thick water): rects (w>=0) or circles (w<0), in world units
const FX = `uniform vec4 fA[8]; uniform vec4 fB[8]; uniform int nF; uniform float dt;
float inR(vec2 w,int i){ vec2 d=w-fA[i].xy; if(fA[i].w<0.) return 1.-smoothstep(fA[i].z-.12,fA[i].z,length(d));
  vec2 a=abs(d)-fA[i].zw; return 1.-smoothstep(-.12,0.,max(a.x,a.y)); }
`;
const HASH = `float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }\n`;
const INK = `uniform vec3 pal0; uniform vec3 pal1; uniform vec3 pal2; vec3 ink(vec3 d){ return pal0*d.r+pal1*d.g+pal2*d.b; }\n// dense ink saturates in its own hue instead of clipping to white\nuniform float toneOn; uniform vec3 toneP;
uniform float curveOn; uniform float lut[17]; uniform float lutX; uniform vec2 wcap;   // Lab: the brightness curve (contrast setting, or hand-drawn), per channel; wcap: how white dense ink (x) and glow (y) may get
float lutf(float x){ float u=clamp(x/lutX,0.,1.)*16.; int i=int(min(floor(u),15.)); return mix(lut[i],lut[i+1],u-float(i)); }
vec3 tone(vec3 c, float W){ if(curveOn>.5){ vec3 o=vec3(lutf(c.r),lutf(c.g),lutf(c.b)); float m=max(c.r,max(c.g,c.b));   /* the strongest channel stays on the curve; the others follow it too, but rise toward white only up to W */
    return W<1.&&m>1e-4 ? min(o,lutf(m)*mix(c/m,vec3(1.),W)) : o; } float m=max(c.r,max(c.g,c.b)); if(toneOn<.5||m<1e-4) return c; float t=1.-exp(-toneP.x*m);
  vec3 pc=1.-exp(-toneP.x*c), hp=c/m*t; vec3 r=mix(hp,pc,toneP.y); return mix(r, vec3(t), smoothstep(.85,1.,t)*toneP.z); }   // per-channel soft clip lets dense ink glow into its lighter neighbour hue (blue -> cyan), like light does, for every ink alike
float mx3(vec3 p){ return max(p.r,max(p.g,p.b)); }
vec3 inkT(vec3 d){ vec3 c=ink(d); float m=max(c.r,max(c.g,c.b)); return m>1e-4 ? c*(1.-exp(-1.7*m))/m : c; }\n`;
// screen -> tank uv through the camera
const CAM = `uniform vec2 uScreen; uniform vec4 uCam; uniform vec3 uDom;
vec2 worldUv(vec2 sUv){ float px=sUv.x*uScreen.x; float pyTop=(1.-sUv.y)*uScreen.y;
  float x=uCam.x+(px-uScreen.x*.5)/uCam.z; float y=uCam.y-(pyTop-uCam.w)/uCam.z;
  return vec2((x+uDom.x)/uDom.y,(y+uDom.x)/uDom.z); }\n`;
// the ink carry (P.flux, P.fluxU)
const FLUX = `uniform sampler2D uQ; uniform sampler2D uS; uniform sampler2D uSo; uniform sampler2D uCell; uniform ivec2 uN; uniform float dt; uniform int ax; uniform float uSm; uniform int uW;
    ivec2 FN; int NP; float cK;   // ink px per water cell; mean of the profile's offset (zero-mean term)
    /* a wall wherever the water has one, its cells: a pixel open in a cell the water calls solid got no flow and stuck, and the cells' staircase flow
       piled ink against the smooth pixel rim (dots along obstacles, 7 Dec). The display draws the walls grown to hide the staircase (buildMask) */
    bool sol(ivec2 p){ return p.x<0 || p.y<0 || p.x>=uN.x || p.y>=uN.y || texelFetch(uCell,p/NP,0).g>.5; }
    /* every pixel row of a water cell used to move alike, so a sheared front got a step at every cell edge, growing with the shear over time (Around after swipes,
       slow eddies). The flow across each cell row now follows the neighbouring rows (linear between row centres, minus its mean so the cell's total stays the edge
       flow). That alone spreads ink inside a cell (even ink 0.02% -> 0.6%); corr() gives the other axis the flow that cancels it pixel by pixel (7 Dec).
       A wall edge has no profile, and a wall beside an edge leaves its profile flat on that side: a wall edge's profile was cancelled by corr() but blocked by
       cou(), so every step of an obstacle's staircase squeezed even ink by ~5% per step after swipes (Around, 7 Dec) */
    float prof(float s, float gm, float gp){ return uSm==0. ? 0. : s*(s<0.?gm:gp)-cK*(gp-gm); }
    vec3 sl(sampler2D S, ivec2 T){ return T.x<0 || T.y<0 || T.x>=FN.x || T.y>=FN.y ? vec3(0.) : texelFetch(S,T,0).xyz; }   // P.slope: uS this axis, uSo the other
    float V(ivec2 p, ivec2 e, int K){   /* water cells per step along e at water-cell edge K, for p's pixel row across e */
      ivec2 o=e.yx; int t=p.x*o.x+p.y*o.y, r=t/NP; vec3 u=sl(uS,(K-1)*e+r*o); return (u.x+prof((float(t-r*NP)+.5)/float(NP)-.5,u.y,u.z))*dt; }
    float corr(ivec2 p, ivec2 e){   /* along e at the edge below p: cancels what the profiles across the other axis add to or take from each pixel in p's cell */
      int a=p.x*e.x+p.y*e.y, k=a-a/NP*NP; if(uSm==0. || k==0) return 0.;
      ivec2 o=e.yx; int j=a/NP, i=(p.x*o.x+p.y*o.y)/NP; float A[2], B[2], s=0., v=0.;
      for(int n=0;n<2;n++){ vec3 u=sl(uSo,(i+n-1)*o+j*e); A[n]=u.y; B[n]=u.z; v=max(v,abs(u.x)); }
      for(int m=0;m<k;m++){ float q=(float(m)+.5)/float(NP)-.5; s+=prof(q,A[1],B[1])-prof(q,A[0],B[0]); }
      /* it is constant per cell and holds for moves well under a cell: in fast water it pushed neighbouring cells apart into a checker (Around right after swipes) */
      return -s/float(NP)*dt*(1.-smoothstep(.3,.7,v*dt)); }
    /* pixels crossing the edge below/left of p per step. The edge is traced back exactly through the flow, which is linear inside each water cell, so the motion
       there is exponential. Straight-line traces (even midpoint) let neighbouring edges overtake each other where a swipe's flow changes by more than a pixel per
       pixel, and the pixel between them lost more ink than it had (down to -130, 5 Dec) */
    float cou(ivec2 p, ivec2 e){ if(sol(p) || sol(p-e)) return 0.;
      float ka=dot(vec2(FN)/vec2(uN),vec2(e)), X0=float(p.x*e.x+p.y*e.y)*ka, X=X0, T=1., c=corr(p,e);
      for(int i=0;i<24;i++){ int K=int(floor(X)); float v0=V(p,e,K), v1=V(p,e,K+1), w=mix(v0,v1,X-float(K))+c; if(w==0.) break;
        int A=w>0.?int(ceil(X))-1:K; float wa=(A==K?v0:V(p,e,A))+c, G=(A==K?v1:v0)+c-wa, D=float(w>0.?A:A+1)-X, q=G*D/w,   // A is K, or K-1 when X sits on an edge
          tb=q<=-1.?1e9:abs(q)<1e-4?-D/w:-log(1.+q)/G;
        if(tb>=T){ float z=G*T; X-=w*T*(abs(z)<1e-4?1.-.5*z:(1.-exp(-z))/z); break; }
        X+=D; T-=tb; }
      return (X0-X)/ka; }
    vec4 lim(vec4 m, vec4 z, vec4 n){ vec4 a=z-m, b=n-z; return step(0.,a*b)*sign(a)*min(abs(a+b)*.5,2.*min(abs(a),abs(b))); }
    vec4 tq(sampler2D T, ivec2 z){ vec4 v=texelFetch(T,z,0); if(uW==1) v.a=1.; return v; }   // the step's first pass carries even water in alpha (kscale)
    vec4 flux(sampler2D T, ivec2 p, ivec2 e, float c){ if(c==0.) return vec4(0.);   /* the ink that crosses that edge in one step: whole pixels upstream, then a slice of the next with its slope (limited, so no new peaks); a wall ends the reach */
      ivec2 d=c>0.?-e:e, z=c>0.?p-e:p; float a=abs(c), f=fract(a); vec4 F=vec4(0.);
      for(int i=0;i<64;i++){ if(float(i)>=floor(a)) break;   /* swipes move the water up to 44 pixels per step (measured); 8 held the ink back */ if(sol(z)) return sign(c)*F; F+=tq(T,z); z+=d; }
      if(sol(z)) return sign(c)*F;
      vec4 Q=tq(T,z), m=sol(z-e)?Q:tq(T,z-e), n=sol(z+e)?Q:tq(T,z+e);
      return sign(c)*(F+f*(Q+sign(c)*lim(m,Q,n)*(1.-f)*.5)); }
    void fluxInit(){ FN=textureSize(uS,0); NP=uN.x/FN.x; cK=float(NP*NP-NP%2)/float(8*NP*NP); }
`;
try { const di = gl.getExtension('WEBGL_debug_renderer_info'); DEVICE.gpu = (di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) || ''; DEVICE.gpu = DEVICE.gpu.replace(/^ANGLE \((.*)\)$/, '$1').replace(/\s*\(TM\)/g, '').slice(0, 60); } catch (e) {}
const P = {
  spread: program(`uniform sampler2D uTexture; uniform vec2 texel; uniform float k; uniform float r;
    vec3 at(vec2 o){ return texture(uTexture,vUv+o*texel*r).rgb; }
    void main(){ vec3 c=texture(uTexture,vUv).rgb, n=c+at(vec2(1,0))+at(vec2(-1,0))+at(vec2(0,1))+at(vec2(0,-1))+at(vec2(.7071,.7071))+at(vec2(-.7071,.7071))+at(vec2(.7071,-.7071))+at(vec2(-.7071,-.7071));
      float a=c.r+c.g+c.b, b=n.r+n.g+n.b;
      if(a<1e-5||b<1e-5){ fragColor=vec4(c,1.); return; }
      fragColor = vec4(sr(a*mix(c/a,n/b,k)),1.); }`),   // only the colour blends with the ink around it: every spot keeps its own amount, so the swirls stay sharp   // ink spreads a little into its neighbours: thin stripes of two colours blend, big swirls stay
  visc: program(`uniform sampler2D uVelocity; uniform sampler2D uCell; uniform float k;
    vec2 at(vec2 p){ return texture(uCell,p).g>.5 || p.x<0. || p.y<0. || p.x>1. || p.y>1. ? vec2(0.) : texture(uVelocity,p).xy; }
    void main(){ vec2 v=texture(uVelocity,vUv).xy; fragColor=vec4(mix(v,.25*(at(vL)+at(vR)+at(vT)+at(vB)),k),0.,1.); }`),   /* viscosity: each cell's speed moves towards its neighbours' (walls count as still), so small eddies and sharp shears die first */
  /* the ink's own flow, on the edges between the water's cells. Blending the water's speeds between two cells lets the ink feel a squeeze
     the pressure step never sees (it measures across two cells): two cells pushing towards each other pile ink up in the gap between them.
     Here each edge gets the average of its two cells, then a few balancing passes remove exactly that close-range squeeze; wide flows are left as the water has them */
  macF: program(`uniform sampler2D uVelocity;` + SOLID + `
    void main(){ vec2 C=texture(uVelocity,vUv).xy, o; float sC=S(vUv), u, v;
      if(sC>.5||vR.x>1.||S(vR)>.5) u=(dynSd(vUv,o)<0.||dynSd(vR,o)<0.)?o.x:0.; else u=.5*(C.x+texture(uVelocity,vR).x);
      if(sC>.5||vT.y>1.||S(vT)>.5) v=(dynSd(vUv,o)<0.||dynSd(vT,o)<0.)?o.y:0.; else v=.5*(C.y+texture(uVelocity,vT).y);
      float m=texture(uCell,vUv).g;   /* z, w: 1 where the edge is a wall for the ink (P.flux), level shapes excluded: the ink moves with them */
      fragColor=vec4(u,v,float(m>.5||vR.x>1.||texture(uCell,vR).g>.5),float(m>.5||vT.y>1.||texture(uCell,vT).g>.5)); }`),
  macDiv: program(`uniform sampler2D uF; uniform float aspectRatio; uniform vec4 dsrc[12]; uniform int nD;` + SOLID + `
    float srcAt(){ float src=0.; for(int i=0;i<12;i++){ if(i>=nD) break; vec2 p=vUv-dsrc[i].xy; p.x*=aspectRatio; src+=dsrc[i].w*exp(-dot(p,p)/dsrc[i].z); } return src; }   /* drains and springs: the water is meant to vanish or appear there */
    void main(){ if(S(vUv)>.5){ fragColor=vec4(0.,0.,0.,1.); return; } vec2 F=texture(uF,vUv).xy;
      float L=vL.x<0.?0.:texture(uF,vL).x, B=vB.y<0.?0.:texture(uF,vB).y;
      fragColor=vec4(F.x-L+F.y-B-srcAt(),0.,0.,1.); }`),
  macCorr: program(`uniform sampler2D uF; uniform sampler2D uP;` + SOLID + `
    void main(){ vec4 F=texture(uF,vUv); float C=texture(uP,vUv).x; vec2 o; float sC=S(vUv);
      if(!(sC>.5||vR.x>1.||S(vR)>.5)) F.x-=texture(uP,vR).x-C;
      if(!(sC>.5||vT.y>1.||S(vT)>.5)) F.y-=texture(uP,vT).x-C;
      fragColor=F; }`),
  /* ink carried across the pixel edges: whatever leaves one pixel enters its neighbour, so ink is kept exactly, and even ink stays even wherever the edge flow
     neither squeezes nor spreads. Pushing points cannot do that: each point moves with the speed at its centre, the speeds jump from one water cell to the next,
     and the pixels along the cell edges get their squeeze from one cell and their spread from the other (docs/water.md). One pass per axis: each pixel ends up
     with the ink that lay where its water came from on its row, which is never negative. Lin-Rood's mixed half steps went negative in swipes (5 Dec) */
  /* each water edge's flow and the slopes of the profile across its axis, once per step: computed per ink pixel they were 3 edge-flow reads per V() and 6 per
     corr(), and the ink carry cost 5.8 to 7.1 ms per step on the S24+ at 640x1240 (8 Dec; 0.6.14 had ~1.45 ms) */
  slope: program(`uniform sampler2D uF; uniform int ax;
    vec2 fe(ivec2 T, ivec2 e){ ivec2 N=textureSize(uF,0); if(T.x<0 || T.y<0 || T.x>=N.x || T.y>=N.y) return vec2(0.,1.); vec4 f=texelFetch(uF,T,0); return e.x==1 ? f.xz : f.yw; }   // the edge's flow, and 1 if it is a wall
    void main(){ ivec2 T=ivec2(gl_FragCoord.xy), e=ax==0?ivec2(1,0):ivec2(0,1), o=e.yx; vec2 u=fe(T,e), m=fe(T-o,e), n=fe(T+o,e);
      fragColor=u.y>.5 ? vec4(0.) : vec4(u.x,m.y>.5?0.:u.x-m.x,n.y>.5?0.:n.x-u.x,0.); }`),   // flow, slopes below and above
  flux: program(FLUX + `void main(){ ivec2 p=ivec2(gl_FragCoord.xy); fluxInit(); ivec2 e=ax==0?ivec2(1,0):ivec2(0,1); fragColor=flux(uQ,p,e,cou(p,e)); }`),
  fluxU: program(FLUX + `uniform sampler2D uE;   /* each edge's ink from P.flux: computed per pixel, every edge was traced twice, once for each pixel beside it */
    vec4 E(ivec2 q){ return q.x>=uN.x || q.y>=uN.y ? vec4(0.) : texelFetch(uE,q,0); }
    void main(){ ivec2 p=ivec2(gl_FragCoord.xy); fluxInit(); vec4 Q=tq(uQ,p);
      if(sol(p)){ fragColor=Q; return; }
      ivec2 e=ax==0?ivec2(1,0):ivec2(0,1); vec4 r=Q+E(p)-E(p+e);
      fragColor=vec4(sr(r.rgb),r.a); }`),
  blendCal: program(`uniform vec4 c; void main(){ fragColor=c; }`),
  cellMask: program(`uniform sampler2D uMask; uniform vec3 uW; uniform float wd;   // bakeCell; b: P.vorticity's wall reach
    void main(){ float r=texture(uMask,vUv).r, n=0.;
      for(int k=4;k>=1;k--){ float rr=wd*float(k)*.25; for(int i=0;i<16;i++){ float a=float(i)*.3926991; vec2 q=vUv+vec2(cos(a)/uW.x,sin(a)/uW.y)*rr;
        if(max(texture(uMask,q).r,float(q.x<0.||q.y<0.||q.x>1.||q.y>1.))>=.5) n=float(k); } }
      fragColor=vec4(step(.5,r),float(r>.5),n*.25,0.); }`),
  cellDyn: program(DYN + `void main(){ vec2 o; fragColor=vec4(0.,0.,0.,step(dynSd(vUv,o),0.)); }`),   // bakeCell: the moving shapes and finger sticks, into a only
  tmix: program(`uniform sampler2D uT; uniform sampler2D uCurl; uniform sampler2D uCell; uniform vec2 texel; uniform float R; uniform float K; uniform float N;
    float w(vec2 p){ return abs(textureLod(uCurl,p,0.).x); }
    bool sol(vec2 p){ vec2 c=texel*R; return p.x<0. || p.y<0. || p.x>1. || p.y>1. || texture(uCell,(floor(p/c)+.5)*c).g>.5; }   // the water's cells, as in flux
    void main(){ vec4 c=texture(uT,vUv); if(sol(vUv)){ fragColor=c; return; } vec3 acc=vec3(0.); float wc=w(vUv);
      for(int i=0;i<4;i++){ vec2 e=(i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1))*texel, q=vUv+e*R, n=vUv+e;
        if(!sol(q)) acc+=min(.15,K*.5*(wc+w(q)))*(texture(uT,q).rgb-c.rgb);
        if(!sol(n)) acc+=min(.1*min(N,1.),K*1.5*N*(wc+w(n)))*(texture(uT,n).rgb-c.rgb); }   /* N: a trade spreads ink by share × distance², so with bigger pixels a smaller share keeps the world spread; and with the next pixel: trading only one cell away never touches a pattern that repeats every cell, and the carried ink leaves one at the cell edges (one axis at a time), which then was all the detail left in a mixed eddy */
      fragColor=vec4(sr(c.rgb+acc),c.a); }`),   /* swirling water mixes the ink: where the water spins fast, ink trades with its neighbours (one water cell away) in both directions alike, so the amount stays exact while eddies fill in and colours blend; all shares add up to at most 1, so ink never goes negative */
  kscale: program(`uniform sampler2D uT; uniform sampler2D uCell; uniform float aspectRatio; uniform float dt; uniform vec4 sinks[12]; uniform int nSinks; uniform float diss; uniform vec4 drn[12]; uniform int nDrn; uniform int uWc;
    void main(){ vec4 r=texture(uT,vUv); ivec2 fp=ivec2(gl_FragCoord.xy);
      /* not in wall cells: the carry never moves their water, and next to a jet pressed into the wall the mean around stays above 1, so ink left there
         (a quality change resamples some in) grew every step up to the half-float limit, a white blob (Marius, 9 Dec, Everything) */
      if(uWc>0 && texelFetch(uCell,fp/uWc,0).g<.5){ ivec2 S=textureSize(uT,0); int h=uWc/2; float s=0., w=0.;
        for(int j=-h;j<=h;j++) for(int i=-h;i<=h;i++){ float k=(uWc%2==0&&abs(i)==h?.5:1.)*(uWc%2==0&&abs(j)==h?.5:1.); s+=k*texelFetch(uT,clamp(fp+ivec2(i,j),ivec2(0),S-1),0).a; w+=k; }
        if(r.a>1e-3) r.rgb*=s/w/r.a; }
      /* the ink is carried one axis at a time, and the first pass's squeeze jumps at the other axis's cell edges, so the second pass leaves a pattern
         repeating every water cell (hatching in fast swirls, squares in the ring's celebration). Even water carried along in alpha gets the same error;
         its mean over one cell keeps the real squeeze, so ink × that mean / the water removes the pattern. Even ink, Around: 0.91% → 0.20% (8 Dec) */
      r/=1.+diss*dt;
      float q=0.; for(int i=0;i<12;i++){ if(i>=nDrn) break; vec2 p=vUv-drn[i].xy; p.x*=aspectRatio; q+=max(-drn[i].w*exp(-dot(p,p)/drn[i].z),0.); } r/=1.+q*dt;   // a drain or a ring's pull takes the ink in the water it swallows
      for(int i=0;i<12;i++){ if(i>=nSinks) break; vec2 p=vUv-sinks[i].xy; p.x*=aspectRatio;
        float inG=1.-smoothstep(sinks[i].z*.7,sinks[i].z,length(p)); r*=1.-clamp(inG*sinks[i].w*dt,0.,1.); }
      fragColor=vec4(sr(r.rgb),r.a); }`),   /* after the ink is carried: fading, and drains and rings eat the ink in the water they swallow */
  clear: program(`uniform sampler2D uTexture; uniform float value;
    void main(){ fragColor = value*texture(uTexture,vUv); }`),
  splats: program(`uniform sampler2D uTarget; uniform float aspectRatio; uniform int n; uniform vec3 pt[16]; uniform vec3 col[16];   // all of a step's ink splats in one pass: each was a full pass over the ink (Everything: 8 sources)
    void main(){ vec3 s=texture(uTarget,vUv).xyz;
      for(int i=0;i<16;i++){ if(i>=n) break; vec2 p=vUv-pt[i].xy; p.x*=aspectRatio; s+=exp(-dot(p,p)/pt[i].z)*col[i]; }
      fragColor=vec4(sr(s),1.); }`),
  velOps: program(`uniform sampler2D uTarget; uniform float aspectRatio; uniform int n; uniform vec4 op[16]; uniform vec2 tg[16];   // a step's forces (w = amount) and water splats (w < 0), in order, in one pass
    void main(){ vec2 v=texture(uTarget,vUv).xy;
      for(int i=0;i<16;i++){ if(i>=n) break; vec2 p=vUv-op[i].xy; p.x*=aspectRatio; float e=exp(-dot(p,p)/op[i].z);
        if(op[i].w<0.) v+=e*tg[i]; else v=mix(v,tg[i],clamp(e*op[i].w,0.,1.)); }
      fragColor=vec4(v,0.,1.); }`),
  paddle: program(`uniform sampler2D uTarget; uniform vec2 uWH; uniform float uM; uniform vec2 pa; uniform vec2 pb; uniform vec2 dir; uniform vec2 shape; uniform float soft;
    uniform vec2 target; uniform float amount;
    void main(){ vec2 v=texture(uTarget,vUv).xy, d=vUv*uWH-uM-pa; float len=length(pb-pa), s=dot(d,dir), n=dot(d,vec2(-dir.y,dir.x)), ds=max(0.,max(-s,s-len));   /* world units; the shape swept from where it was last step */
      float e=max(ds-shape.y,abs(n)-shape.x);   /* a blade across the motion */
      fragColor=vec4(mix(v,target,amount*(1.-smoothstep(-soft,soft,e))),0.,1.); }`),
  advect: program(`uniform sampler2D uVelocity; uniform sampler2D uMask; uniform vec2 simTexel; uniform float dt; uniform float dissipation;
    void main(){ vec2 v=texture(uVelocity, vUv-dt*texture(uVelocity,vUv).xy*simTexel).xy/(1.+dissipation*dt);   // the water carries its own speed (the ink is carried, see P.flux)
      fragColor=vec4(v*(1.-smoothstep(.35,.65,texture(uMask,vUv).r)),0.,1.); }`),
  divergence: program(`uniform sampler2D uVelocity; uniform float aspectRatio;
    uniform vec4 dsrc[12]; uniform int nD;` + SOLID + `
    float srcAt(){ float src=0.; for(int i=0;i<12;i++){ if(i>=nD) break; vec2 p=vUv-dsrc[i].xy; p.x*=aspectRatio; src+=dsrc[i].w*exp(-dot(p,p)/dsrc[i].z); } return src; }
    void main(){ vec2 o;
      vec2 C=texture(uVelocity,vUv).xy;
      float L=texture(uVelocity,vL).x; float R=texture(uVelocity,vR).x; float T=texture(uVelocity,vT).y; float B=texture(uVelocity,vB).y;
      /* a solid neighbour reflects the flow; a moving shape adds its own speed, so it pushes the water instead of acting like a still wall */
      if(vL.x<0.) L=-C.x; else if(S(vL)>.5) L=(dynSd(vL,o)<0.?2.*o.x:0.)-C.x;
      if(vR.x>1.) R=-C.x; else if(S(vR)>.5) R=(dynSd(vR,o)<0.?2.*o.x:0.)-C.x;
      if(vT.y>1.) T=-C.y; else if(S(vT)>.5) T=(dynSd(vT,o)<0.?2.*o.y:0.)-C.y;
      if(vB.y<0.) B=-C.y; else if(S(vB)>.5) B=(dynSd(vB,o)<0.?2.*o.y:0.)-C.y;
      fragColor=vec4(.5*(R-L+T-B)-srcAt(),0.,0.,1.); }`),
  curl: program(`uniform sampler2D uVelocity;
    void main(){ float L=texture(uVelocity,vL).y; float R=texture(uVelocity,vR).y; float T=texture(uVelocity,vT).x; float B=texture(uVelocity,vB).x;
      fragColor=vec4(.5*(R-L-T+B),0.,0.,1.); }`),
  cblur: program(`uniform sampler2D uT; uniform vec2 dir; uniform float sg;
    void main(){ float s=texture(uT,vUv).x, w0=1.; int n=int(ceil(sg*2.5));
      for(int i=1;i<=24;i++){ if(i>n) break; float w=exp(-.5*float(i*i)/(sg*sg)); s+=w*(texture(uT,vUv+dir*float(i)).x+texture(uT,vUv-dir*float(i)).x); w0+=2.*w; }
      fragColor=vec4(s/w0,0.,0.,1.); }`),
  mref: program(`uniform sampler2D uT;   // "measure"'s fixed test drawing: its time tracks the chip's clock, whatever the settings
    void main(){ vec4 c=texture(uT,vUv); float s=c.x; for(int i=0;i<128;i++) s=sin(s*1.3+vUv.x*float(i)); fragColor=c+vec4(s,0.,0.,0.); }`),
  vorticity: program(DYN + `uniform vec2 vTex; uniform sampler2D uVelocity; uniform sampler2D uCurl; uniform sampler2D uCell; uniform float curl; uniform float dt; uniform float cs; uniform float gs; uniform float wd;
    float wallFade(){ vec2 o; float r=min(dynSd(vUv,o),wd), k=floor(texture(uCell,vUv).b*4.+.5);   /* boost fades from none at a wall or level shape to full at distance wd (world units): walls found by looking 16 ways at 4 distances, baked (bakeCell) */
      if(k>0.) r=min(r,wd*k*.25);
      return smoothstep(0.,wd,r); }
    float c0(vec2 q){ return textureLod(uCurl,q,0.).x; }
    float S(vec2 q){ if(cs<.01) return c0(q); vec2 ex=vec2(vTex.x*cs,0.), ey=vec2(0.,vTex.y*cs);
      return (4.*c0(q)+2.*(c0(q-ex)+c0(q+ex)+c0(q-ey)+c0(q+ey))+c0(q-ex-ey)+c0(q+ex-ey)+c0(q-ex+ey)+c0(q+ex+ey))/16.; }   /* the swirl boost can follow only swirls bigger than one cell: a spin that flips from cell to cell is noise, and boosting it is what draws the grid of worms */
    vec2 F(vec2 q){ vec2 ex=vec2(vTex.x*gs,0.), ey=vec2(0.,vTex.y*gs); float L=S(q-ex), R=S(q+ex), T=S(q+ey), B=S(q-ey), C=S(q);
      vec2 f=.5*vec2(abs(T)-abs(B),abs(R)-abs(L)); f/=length(f)+1e-4; f*=curl*C; f.y*=-1.; return f; }
    void main(){ vec2 f=F(vUv);
      if(wd>0.) f*=wallFade();
      vec2 v=texture(uVelocity,vUv).xy+f*dt; fragColor=vec4(clamp(v,-800.,800.),0.,1.); }`),
  pressure: program(`uniform sampler2D uPressure; uniform sampler2D uDivergence; uniform float uKeep, uPs;` + SOLID + `   // uPs: scales the start on the first pass (pressure memory; 0 = fresh), 1 after
    void main(){ float C=texture(uPressure,vUv).x*uPs;
      float L=texture(uPressure,vL).x*uPs; float R=texture(uPressure,vR).x*uPs; float T=texture(uPressure,vT).x*uPs; float B=texture(uPressure,vB).x*uPs;
      if(S(vL)>.5) L=C; if(S(vR)>.5) R=C; if(S(vT)>.5) T=C; if(S(vB)>.5) B=C;
      fragColor=vec4(mix((L+R+B+T-texture(uDivergence,vUv).x)*.25,C,uKeep),0.,0.,1.); }`),
  gradient: program(`uniform sampler2D uPressure; uniform sampler2D uVelocity; uniform sampler2D uMask;` + SOLID + `
    void main(){ float C=texture(uPressure,vUv).x;
      float L=texture(uPressure,vL).x; float R=texture(uPressure,vR).x; float T=texture(uPressure,vT).x; float B=texture(uPressure,vB).x;
      if(S(vL)>.5) L=C; if(S(vR)>.5) R=C; if(S(vT)>.5) T=C; if(S(vB)>.5) B=C;
      vec2 v=texture(uVelocity,vUv).xy-vec2(R-L,T-B); v*=1.-smoothstep(.35,.65,texture(uMask,vUv).r); vec2 ov; if(texture(uCell,vUv).a>.5 && dynSd(vUv,ov)<0.) v=ov;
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
        s+=d.r+d.g+d.b; mx=max(mx,max(d.r,max(d.g,d.b))); vec3 c=tone(ink(d),wcap.x); l+=dot(min(c,vec3(1.)),vec3(.2126,.7152,.0722)); }
      fragColor=vec4(s,l,mx,1.); }`),
  sumDye: program(`uniform sampler2D uTexture;
    void main(){ vec2 o=floor(gl_FragCoord.xy)/vec2(16.,32.); vec3 s=vec3(0.);
      for(int i=0;i<8;i++) for(int j=0;j<8;j++) s+=texture(uTexture,o+(vec2(float(i),float(j))+.5)/vec2(128.,256.)).rgb;
      fragColor=vec4(clamp(s/64./4.,0.,1.),1.); }`),   // test only: the board's ink, in 16x32 block averages
  display: program(INK + CAM + DYN + `uniform vec2 dyeTexel; uniform sampler2D uTexture; uniform sampler2D uBloom; uniform sampler2D uMask; uniform vec2 maskTexel; uniform float time; uniform float look; uniform float raw; uniform float glowK; uniform float wtint; uniform vec3 relief; uniform float pxK; uniform float beat;` + HASH + `
    void main(){ vec2 uv=worldUv(vUv);
      vec3 bg=vec3(.012,.012,.022);
      if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){ fragColor=vec4(bg+(hash(vUv*900.+fract(time))-.5)*.006,1.); return; }
      vec3 d0=texture(uTexture,uv).rgb, c=ink(d0);
      float l0=length(texture(uTexture,uv-vec2(dyeTexel.x,0.)).rgb), r0=length(texture(uTexture,uv+vec2(dyeTexel.x,0.)).rgb);
      float t0=length(texture(uTexture,uv+vec2(0.,dyeTexel.y)).rgb), b0=length(texture(uTexture,uv-vec2(0.,dyeTexel.y)).rgb);
      c*=.8*(1.+beat);   /* beat: heartbeat glow, 0 outside the recording page */   /* was slope shading clamp(n.z+.7,.7,1.), but real ink slopes are ~20x its scale: it lit only flat spots, so every eddy's still centre became a bright eye and the faint cell pattern became hatching (6 Dec); .8 is its average */
      float nr=relief.z>0.?smoothstep(0.,relief.z,1.-texture(uMask,uv).b):1.;   // mask b: 1 at a level shape's rim, 0 from NEAR_REACH on; Relief and Lines amplify the ink's axis-splitting hatch along obstacle staircases
      if(relief.x>0.){   // lit relief (curve panel): height log(1+ink), so thick cores don't swamp the slopes, times relief.y; light from the top left, flat ink stays as it is
        vec3 n=normalize(vec3(log((1.+l0)/(1.+r0)),log((1.+b0)/(1.+t0)),2./(relief.y*pxK))), L=normalize(vec3(-1.,1.,1.4));
        c*=mix(1.,max(dot(n,L),0.)/L.z,relief.x*nr); }
      if(look>0.){   // 'lines' look, blended in by look: fronts and folds glow, the body of the ink stays dim
        float g=length(vec2(r0-l0,t0-b0))*pxK, m=max(c.r,max(c.g,c.b));   // slopes per world distance: a step between bigger pixels is bigger
        vec3 hue=c/max(m,1e-3)*min(m,1.);
        c=mix(c,hue*(.2+2.8*clamp(g*8.,0.,1.)),look*nr);
      }
      vec3 bloom=texture(uBloom,uv).rgb; if(raw>.5){ c=ink(d0)*.5; bloom*=0.; } else { vec3 g=bloom*mix(glowK,.45,look)*(1.+beat); c+=g; c=tone(c,mix(wcap.x,wcap.y,mx3(g)/max(mx3(c),1e-4))); }   /* glow and ink each have their own whiteness, mixed by how much of the light is glow */   /* raw (test only): brightness straight from the amount of ink, no glow, no soft clip */   /* every ink glows the same way: no clipping into cyan or white-yellow */
      c+=vec3(.1,.17,.24)*wtint*(1.-clamp(mx3(c),0.,1.));   // the water's own dark colour (curve panel "water tint"), fading out under bright ink so cores stay white
      float m=texture(uMask,uv).g; vec2 e=maskTexel*1.5;   // g: the walls grown over the ink's cell staircase
      float gx=texture(uMask,uv+vec2(e.x,0.)).g-texture(uMask,uv-vec2(e.x,0.)).g;
      float gy=texture(uMask,uv+vec2(0.,e.y)).g-texture(uMask,uv-vec2(0.,e.y)).g;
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
      fragColor=vec4(sr(r.rgb),r.a); }`),
  fxVel: program(DYN + FX + `uniform sampler2D uVelocity; uniform sampler2D uDye; uniform vec3 dens; uniform float grav;
    void main(){ vec2 v=texture(uVelocity,vUv).xy, w=toW(vUv);
      for(int i=0;i<8;i++){ if(i>=nF) break; if(int(fB[i].x+.5)!=3) continue; v*=1.-inR(w,i)*clamp(fB[i].w*dt,0.,1.); }
      v.y-=dot(texture(uDye,vUv).rgb,dens)*grav*dt*kC;
      fragColor=vec4(v,0.,1.); }`),
  measure: program(`uniform sampler2D uTexture; uniform vec2 point; uniform float radius; uniform float aspectRatio;
    void main(){ vec3 sum=vec3(0.);
      for(int i=0;i<8;i++){ float rr=radius*(float(i)+.5)/8.;
        for(int j=0;j<12;j++){ float a=6.2831853*(float(j)+.5*float(i))/12.;
          sum+=texture(uTexture,point+vec2(cos(a)/aspectRatio,sin(a))*rr).rgb; } }
      fragColor=vec4(clamp(sum/96./2.,0.,1.),1.); }`),
  pUpdate: program(DYN + `uniform sampler2D uPos; uniform sampler2D uVelocity; uniform sampler2D uMask; uniform sampler2D uDye; uniform vec3 dens; uniform float wDrift; uniform vec2 simTexel; uniform float dt; uniform float time;` + HASH + `
    void main(){ vec4 p=texture(uPos,vUv);
      vec2 v=texture(uVelocity,p.xy).xy;
      p.xy+=v*simTexel*dt*1.06; p.z-=dt;
      { vec3 dr=texture(uDye,p.xy).rgb; float sm=dr.r+dr.g+dr.b; float w=sm>.02?dot(dr,dens)/sm:0.;   // heavy ink: its specks drift down through it, light ink: bubbles drift up and wobble
        p.y-=w*wDrift*dt; if(w<-.25) p.x+=sin(time*3.+p.w*60.)*wDrift*.35*dt; }
      vec2 ov; bool dead=p.z<0.||p.x<0.||p.y<0.||p.x>1.||p.y>1.||texture(uMask,p.xy).g>.5||dynSd(p.xy,ov)<0.;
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
const NEAR_REACH = .6;   // world units the mask's b ramp spans around level shapes
const curveT = window.EDDY_LAB ? (() => {   /* the Lab's brightness curve and glow (set by Your look), plus a developer panel: the board's ink and brightness numbers, and a hand-drawn curve */
  const d = { plot: 4, span: spanDef, glow: GLOWS[lookGlow] ?? 1.1, wc: 1, gc: 1, pk: 1, wt: 0, ln: .2, rl: .5, rw: 0, mode: 0 };   // wc, gc: whiteness of dense ink and of glow, 1 = all the way to white; pk: the curve's height; wt: water tint; ln: how far toward the Lines style; rl: relief strength; rw: Relief and Lines fade in over this distance from obstacles (world units)
  try { const o = JSON.parse(LS.getItem('eddy-curve2') || '{}'); for (const k of ['span', 'y', 'glow', 'wc', 'gc', 'pk', 'wt', 'ln', 'rl', 'rw']) if (o[k] !== undefined) d[k] = o[k]; if (!o.v7) d.y = null; if (!o.v9) d.span = spanDef; if (!o.v10) { d.ln = .2; d.rl = .5; } } catch (e) {}   // v7: the new mid contrast became the default curve; v9: stretch back to 3 with one solver (5 Dec); v10: lines 20% and relief 50% by default (6 Dec)
  if (!d.y || d.y.length !== 17) d.y = Array.from({ length: 17 }, (_, i) => (CURVES[lookContrast] || CURVES.low)(i / 16));
  d.mode = 0; return d; })() : null;
function curveIs(k) { const f = CURVES[k]; return !!(curveT && f && curveT.y.every((y, i) => Math.abs(y - f(i / 16)) < 1e-3)); }
function setContrast(k) { if (!CURVES[k]) return; lookContrast = k; try { LS.setItem('eddy-contrast2', k); } catch (e) {} if (curveT) { curveT.y = curveT.y.map((_, i) => CURVES[k](i / 16)); if (curveT.save) curveT.save(); else setInks(L); } }
function setGlowLv(k) { if (!GLOWS[k]) return; lookGlow = k; try { LS.setItem('eddy-glowlv', k); } catch (e) {} if (curveT) { curveT.glow = GLOWS[k]; if (curveT.save) curveT.save(); } }
function setPal(prog) { if (prog.u.toneOn) { gl.uniform1f(prog.u.toneOn, window.EDDY_TONE === 1 || (window.EDDY_LAB && (L && L.glow ? L.glow === 'soft' : lookSoft)) ? 1 : 0); gl.uniform3fv(prog.u.toneP, window.EDDY_TONEP || TONE_P); } if (prog.u.glowK) gl.uniform1f(prog.u.glowK, curveT ? curveT.glow : 1.1); if (prog.u.curveOn) { gl.uniform1f(prog.u.curveOn, curveT ? 1 : 0); if (curveT) { gl.uniform1fv(prog.u.lut, curveT.y.map(y => y * curveT.pk)); gl.uniform1f(prog.u.lutX, curveT.span * (window.EDDY_CTRL ? inkOv ?? tune.ink ?? inkDef : 1)); } } if (prog.u.wcap) gl.uniform2f(prog.u.wcap, curveT ? curveT.wc : 1, curveT ? curveT.gc : 1); if (prog.u.wtint) gl.uniform1f(prog.u.wtint, curveT ? curveT.wt : 0); if (prog.u.relief) gl.uniform3f(prog.u.relief, curveT ? curveT.rl : 0, 10, curveT ? curveT.rw / NEAR_REACH : 0);   /* height fixed at 10 (Marius, 6 Dec): at 8 barely visible, at 20 the cell pattern shows as ripples */ gl.uniform3fv(prog.u.pal0, INKS[0].rgb); gl.uniform3fv(prog.u.pal1, INKS[1].rgb); gl.uniform3fv(prog.u.pal2, INKS[2].rgb); }   // the curve's stretch scales with the ink setting, so more ink fills faster but looks the same (Marius, 5 Dec)

const quadVao = gl.createVertexArray();
gl.bindVertexArray(quadVao);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,-1,1,1,1,1,-1]), gl.STATIC_DRAW);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0,1,2,0,2,3]), gl.STATIC_DRAW);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
gl.enableVertexAttribArray(0);
const pointVao = gl.createVertexArray();

const INV = [gl.COLOR_ATTACHMENT0];
function blit(target) {
  if (!target) { gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  else { gl.viewport(0, 0, target.w, target.h); gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo); if (tune.inv) gl.invalidateFramebuffer(gl.FRAMEBUFFER, INV); }   /* every pass overwrites its whole target, so a phone's tiled GPU need not load the old pixels first.
     Off by default: on the desktop (ANGLE, D3D11) it doubled the water solver's cost (8 Dec); S24+ (not tiled) frame 5.5 → 7.3 ms, 6.1 → 7.6; tiled GPUs (Mali) unmeasured */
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
  const o = { tex, fbo: f, w, h, tx: 1 / w, ty: 1 / h, args: [fmt, type, filter],
    attach(id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, tex); return id; } };
  if (!data) allTargets.push(o);
  return o;
}
function dfbo(w, h, fmt, type, filter, data) {
  let a = fbo(w, h, fmt, type, filter, data), b = fbo(w, h, fmt, type, filter, data);
  return { w, h, tx: 1 / w, ty: 1 / h, get read() { return a; }, get write() { return b; }, swap() { [a, b] = [b, a]; } };
}
function freeTargets() { macT = fluxT = null; for (const o of allTargets) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = []; }

// ================================================================ levels
// World units: tank is 10 wide, L.h tall (default 20), y up.
// obs: r = rect (centre,size), c = circle.  src: ink source (ink, or cyc=[inks] with per seconds; rate).
// goals: req = [[min,max] per ink] share of the incoming ink.  cur: fixed pumps/drains/springs.
// pads: tools only fit there.  zones: swipe areas.
const CHAPTERS = __LEVELS__;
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
  const t = dye.read, n = t.w * t.h * 4; if (!inkTest.f || inkTest.f.length !== n) inkTest.f = new Float32Array(n);
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, inkTest.f);
  let s = 0, mx = 0; const f = inkTest.f; for (let i = 0; i < n; i += 4) { const v = f[i] + f[i + 1] + f[i + 2]; s += v; if (f[i] > mx) mx = f[i]; if (f[i + 1] > mx) mx = f[i + 1]; if (f[i + 2] > mx) mx = f[i + 2]; }
  inkTest.max = mx; return s * DW * DH / (t.w * t.h);
}
if (curveT) addEventListener('load', () => {
  const st = 'font:600 10.5px/1.2 Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.9);border:1px solid rgba(190,225,255,.45);border-radius:8px;padding:2px 6px;min-height:0;min-width:0;height:auto;width:auto;margin:0';   /* small on purpose: it stays open while playing */
  const box = document.createElement('div'); box.setAttribute('translate', 'no'); box.style.cssText = 'position:fixed;left:8px;right:8px;top:calc(96px + env(safe-area-inset-top));z-index:40;display:flex;flex-direction:column;align-items:flex-end;gap:4px;pointer-events:none;touch-action:none';
  const presets = [['low', 'contrast low'], ['mid', 'contrast mid'], ['high', 'contrast high']];   // same as the contrast setting in Your look
  const sliders = [['cv-sp', 'Stretch', -2, 3, .02], ['cv-ib', 'Ink brightness', .2, 1.2, .02], ['cv-wb', 'Whiteness counts', 0, 5, .05], ['cv-g', 'Glow', 0, 2.5, .05], ['cv-pk', 'Peak', .3, 1, .05], ['cv-wc', 'Ink gets white', 0, 1, .05], ['cv-gc', 'Glow gets white', 0, 1, .05], ['cv-wt', 'Water tint', 0, 1, .05], ['cv-ln', 'Lines', 0, 1, .05], ['cv-rl', 'Relief', 0, 1, .05], ['cv-rw', 'Relief & lines fade in from obstacles', 0, .6, .05]];
  const bs = st + ';flex:none;white-space:nowrap';   // the rest matches renderSmall's windows
  box.innerHTML = `<button id="cv-tog" style="${st};pointer-events:auto;text-align:right;padding:3px 7px"></button><div id="cv-p" hidden style="${st};pointer-events:auto;touch-action:none;position:relative;padding:5px 6px;width:min(300px,calc(100vw - 16px));overflow:auto;box-sizing:border-box">
    <canvas id="cv-c" style="position:static;width:100%;height:96px;touch-action:none;display:block"></canvas><canvas id="cv-s" style="position:static;width:100%;height:15px;display:block;margin-top:3px"></canvas>
    <div id="cv-i" style="margin:2px 0;font-weight:400;opacity:.7;font-size:9px"></div>
    <div style="display:flex;flex-wrap:wrap;gap:3px;align-items:center">${presets.map(([k, n]) => `<button data-c="${k}" style="${bs}">${n}</button>`).join('')}</div>
    <div style="display:grid;grid-template-columns:minmax(0,max-content) minmax(80px,1fr) minmax(7ch,max-content);gap:1px 6px;align-items:center;margin-top:3px">${sliders.map(([id, n, a, b, s]) => `<span>${n}</span><input id="${id}" type="range" min="${a}" max="${b}" step="${s}" style="width:100%;height:18px;margin:0;accent-color:#ffd678"><span id="${id}v"></span>`).join('')}</div>
    <div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:4px;align-items:center"><button id="cv-x" style="${bs}">close</button><button id="cv-rs" style="${bs}">defaults</button><span style="margin-left:auto;opacity:.55;font-weight:400;font-size:9px">yellow: changed · drag to move</span></div>
    <div class="grip" style="position:absolute;left:1px;bottom:1px;width:14px;height:14px;border-left:2px solid rgba(190,225,255,.6);border-bottom:2px solid rgba(190,225,255,.6);border-radius:0 0 0 6px;touch-action:none;cursor:nesw-resize"></div></div>`;
  document.body.appendChild(box); box.style.display = 'none'; curveT.box = box;   // display, not the hidden attribute: the box's own display:flex would override hidden
  const cp = $('cv-p'), grip = cp.querySelector('.grip');
  try { const s = JSON.parse(LS.getItem('eddy-cv-p-size')); if (s) { cp.style.width = s[0] + 'px'; cp.style.height = s[1] + 'px'; } } catch (e) {}
  grip.onpointerdown = e => { e.stopPropagation(); grip.setPointerCapture(e.pointerId); const sx = e.clientX, sy = e.clientY, w0 = cp.offsetWidth, h0 = cp.offsetHeight;
    grip.onpointermove = m => { cp.style.width = Math.max(160, w0 + sx - m.clientX) + 'px'; cp.style.height = Math.max(60, h0 + m.clientY - sy) + 'px'; C.draw(); };   // the panel hangs from the right edge, so its grip sits bottom left and dragging left widens it
    grip.onpointerup = () => { grip.onpointermove = null; try { LS.setItem('eddy-cv-p-size', JSON.stringify([cp.offsetWidth, cp.offsetHeight])); } catch (er) {} }; };
  const C = curveT, cv = $('cv-c'), sv = $('cv-s'); C.save = () => { setInks(L); try { LS.setItem('eddy-curve2', JSON.stringify({ span: C.span, y: C.y, glow: C.glow, wc: C.wc, gc: C.gc, pk: C.pk, wt: C.wt, ln: C.ln, rl: C.rl, rw: C.rw, v7: 1, v9: 1, v10: 1 })); } catch (e) {} }; const save = C.save;
  const shape = t => { const u = Math.max(0, Math.min(1, t)) * 16, i = Math.min(15, Math.floor(u)); return (C.y[i] + (C.y[i + 1] - C.y[i]) * (u - i)) * C.pk; }, at = a => shape(a / C.span);
  curveNow = () => c => { const m = Math.max(...c), t = at(m * C.span); return c.map(x => Math.min(at(x * C.span), m > 0 ? t * (x / m + (1 - x / m) * C.wc) : 0)); };   // thick patch = the curve's ceiling (stretch); the same whiteness cap as tone()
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
    g.fillStyle = '#fff'; C.y.forEach((y, i) => { const x = C.span * i / 16; if (x <= X) { g.beginPath(); g.arc(px(x), py(y * C.pk), 3 * r, 0, 6.3); g.fill(); } });
    g.fillStyle = 'rgba(232,242,255,.7)'; g.font = `${10 * r}px Outfit,sans-serif`; for (let i = 1; i <= 4; i++) g.fillText(String(+(X * i / 4).toFixed(2)), px(X * i / 4) - 18 * r, Hh - 2 * r);
    const sw = sv.clientWidth * r, sh = sv.clientHeight * r; sv.width = sw; sv.height = sh; const q = sv.getContext('2d'), bh = sh / 3;
    INKS.forEach((k, j) => { for (let i = 0; i < 96; i++) { const x = (i + .5) / 96 * X, c = curveNow()(k.rgb.map(v => v * x)).map(v => Math.round(255 * Math.min(1, v))); q.fillStyle = `rgb(${c})`; q.fillRect(i / 96 * sw, j * bh, sw / 96 + 1, bh - r); } });
    $('cv-i').textContent = 'drag graph to draw · yellow line: thickest · bars: pixels per amount · dashed: soft';
    const pct = v => Math.round(v * 100) + '%';   // [slider, its value, shown, default as set by "defaults"]
    [['cv-sp', Math.log2(C.span), C.span.toFixed(2), spanDef], ['cv-ib', inkB, inkB.toFixed(2), .62], ['cv-wb', inkWB, inkWB.toFixed(2), .35], ['cv-g', C.glow, C.glow.toFixed(2), GLOWS.mid], ['cv-pk', C.pk, pct(C.pk), 1], ['cv-wc', C.wc, pct(C.wc), 1], ['cv-gc', C.gc, pct(C.gc), 1], ['cv-wt', C.wt, pct(C.wt), 0], ['cv-ln', C.ln, pct(C.ln), .2], ['cv-rl', C.rl, pct(C.rl), .5], ['cv-rw', C.rw, C.rw ? C.rw.toFixed(2) + ' u' : 'off', 0]].forEach(([id, v, t, d]) => {
      $(id).value = v; const e = $(id + 'v'); e.textContent = t; e.style.cssText = 'text-align:right;white-space:nowrap;' + (Math.abs((id === 'cv-sp' ? C.span : v) - d) > 1e-3 ? 'color:#ffcf5a' : 'opacity:.75'); });
    box.querySelectorAll('[data-c]').forEach(b => b.style.borderColor = curveIs(b.dataset.c) ? '#ffcf5a' : 'rgba(190,225,255,.5)');
  };
  const setY = e => { const b = cv.getBoundingClientRect(), a = (e.clientX - b.left) / b.width * C.plot, i = Math.round(a / C.span * 16), y = 1 - (e.clientY - b.top - 6) / (b.height - 12); if (i >= 0 && i <= 16) C.y[i] = Math.max(0, Math.min(1, y / C.pk)); C.draw(); };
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
    C.span = spanDef; C.wc = C.gc = C.pk = 1; C.wt = 0; C.ln = .2; C.rl = .5; C.rw = 0; inkB = .62; inkWB = .35; try { LS.setItem('eddy-inkb2', inkB); LS.setItem('eddy-inkwb2', inkWB); } catch (e) {} setGlowLv('mid'); setContrast('mid'); C.draw(); };
  box.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { setContrast(b.dataset.c); C.draw(); });
  $('cv-sp').oninput = e => { C.span = 2 ** +e.target.value; save(); C.draw(); };
  $('cv-g').oninput = e => { C.glow = +e.target.value; save(); C.draw(); };
  $('cv-wc').oninput = e => { C.wc = +e.target.value; save(); C.draw(); }; $('cv-gc').oninput = e => { C.gc = +e.target.value; save(); C.draw(); }; $('cv-pk').oninput = e => { C.pk = +e.target.value; save(); C.draw(); }; $('cv-wt').oninput = e => { C.wt = +e.target.value; save(); C.draw(); }; $('cv-ln').oninput = e => { C.ln = +e.target.value; save(); C.draw(); }; $('cv-rl').oninput = e => { C.rl = +e.target.value; save(); C.draw(); }; $('cv-rw').oninput = e => { C.rw = +e.target.value; save(); C.draw(); };
  $('cv-wb').oninput = e => { inkWB = +e.target.value; try { LS.setItem('eddy-inkwb2', inkWB); } catch (er) {} setInks(L); C.draw(); }; $('cv-ib').oninput = e => { inkB = +e.target.value; try { LS.setItem('eddy-inkb2', inkB); } catch (er) {} setInks(L); C.draw(); };
  C.draw();
});
/*TEST*/if (inkTest.on) addEventListener('load', () => {
  const box = document.createElement('div'); box.setAttribute('translate', 'no'); box.style.cssText = 'position:fixed;right:8px;top:calc(56px + env(safe-area-inset-top));z-index:12;display:flex;flex-direction:column;gap:6px;align-items:flex-end';
  const st = 'font:600 12px Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.85);border:1px solid rgba(190,225,255,.5);border-radius:14px;padding:6px 10px';
  box.innerHTML = `<button id="it-view" style="${st}">view: normal</button><div id="it-num" style="${st}">ink: –</div>`;
  document.body.appendChild(box);
  $('it-view').onclick = () => { inkTest.raw = !inkTest.raw; $('it-view').textContent = 'view: ' + (inkTest.raw ? 'amount (no glow)' : 'normal'); };
});/*/TEST*/
const inkSpreadN = () => tune.spread ?? 6;   // colour blends with the ink up to this many ink pixels around, every step: fine stripes of two colours turn into their mix, the amount of ink stays put, so swirls stay sharp
let zoneFlash = 0, zoneFlashZ = null, touches = [];   // zoneFlashZ: the one swipe area to light, or null for all
let swipes = [];
let dye, vel, div, curlT, curlB, press, bloomA, bloomB, maskTex, measureT, parts;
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
let lastDpr = 0, simReady = false, fitCss = 0;   // fitCss: cam.fit in CSS px per world unit, the same at any pixel ratio
const natDpr = () => window.devicePixelRatio || 1;
// the screen follows the ink (Marius, 9 Dec): 2 screen px per ink px at the level's usual zoom, at most native; beyond 2 only edges sharpen, below 1 the screen loses ink detail
const screenDpr = () => tune.scr ? natDpr() * tune.scr : dye && fitCss ? Math.min(natDpr(), Math.max(1, 2 * dye.w / DW / fitCss)) : natDpr();
function resize(again) {
  dpr = screenDpr();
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
  fitCss = cam.fit / dpr; if (!again && Math.abs(screenDpr() - dpr) > .01) resize(true);   // a new layout (rotation, another level) changes fitCss and so the ratio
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
const pxK = () => dye.w / vel.w / 5;   // ink pixel size against the default 5 px per cell: what is measured in ink pixels is scaled by it to keep its world size
// on auto the ink is no finer than the native screen shows the level at its usual zoom (Marius, 6 Dec)
const inkPx = (simW, px) => {
  if (tune.ipc || physPref !== 'auto') return tune.ipc || px;
  return fitCss ? Math.min(px, Math.max(Math.min(3, px), Math.round(fitCss * natDpr() * DW / simW))) : px;
};
const stepCost = p => { const d = simDims(p); return d.dyeW * d.dyeH / 1e6 * rateK(p); };   // ink megapixels per frame-equivalent; falls along the list
const topPhys = () => { let t = 0; for (let p = 1; p < PHYS.length && stepCost(p) >= INK_TOP; p++) t = p; return t; };   // auto never goes above the cheapest step over INK_TOP: a big board gets no more than the standard tank's top
const pickPhys = () => { let k = topPhys(); for (let p = k + 1; p < PHYS.length; p++) if (stepCost(p) >= inkBudget * .98) k = p; return k; };   // the cheapest step not below the budget (Marius: round up, auto steps down if it must)
function simDims(p = phys) {   // the ink is always a whole number of px per water cell (Marius, 6 Dec): the cell pattern lines up the same on every grid, a coarser grid only blurs
  const simW = Math.round((tune.grid || PHYS[p].SIM) * DW / 10.7), simH = Math.round(simW * DH / DW), ipc = inkPx(simW, PHYS[p].px), dyeW = ipc * simW, dyeH = ipc * simH;   // same cell size on every tank
  return { simW, simH, dyeW, dyeH, bW: Math.round(dyeW * CFG.BLOOM_F), bH: Math.round(dyeH * CFG.BLOOM_F) };
}
// quality change mid-level: only the ink image changes size, so resample it instead of starting over
function resizeDyeKeep() {
  const { dyeW, dyeH, bW, bH } = simDims(), HF = gl.HALF_FLOAT, LIN = gl.LINEAR;
  if (dyeW === dye.w && dyeH === dye.h && bW === bloomA.w && bH === bloomA.h) return;
  const old = [dye.read, dye.write, bloomA, bloomB], nd = dfbo(dyeW, dyeH, ...DYEF());
  P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, dye.read.attach(0)); gl.uniform1f(P.clear.u.value, 1); blit(nd.read);
  for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); }
  allTargets = allTargets.filter(o => !old.includes(o));
  dye = nd; bloomA = fbo(bW, bH, FMT.rgba, HF, LIN); bloomB = fbo(bW, bH, FMT.rgba, HF, LIN);
  if (partsOn() && !parts) initParticles();
  buildMask(dyeW, dyeH); resize();   // the screen follows the ink
}
function resizeVelKeep() {
  const { simW, simH } = simDims();
  if (simW === vel.w && simH === vel.h) return;
  const HF = gl.HALF_FLOAT, oldK = kCells, newK = simH / DH;
  const old = [vel.read, vel.write, press.read, press.write, div, curlT, curlB.read, curlB.write], nv = dfbo(simW, simH, FMT.rg, HF, gl.LINEAR);
  P.clear.bind(); gl.uniform1i(P.clear.u.uTexture, vel.read.attach(0)); gl.uniform1f(P.clear.u.value, newK / oldK); blit(nv.read);   // speeds are in cells, so rescale
  for (const o of old) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); }
  allTargets = allTargets.filter(o => !old.includes(o));
  vel = nv; press = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST); div = fbo(simW, simH, PF[0], PF[1], gl.NEAREST); curlT = fbo(simW, simH, FMT.r, HF, gl.LINEAR); curlB = dfbo(simW, simH, FMT.r, HF, gl.LINEAR);  for (const d of [press.read, press.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  kCells = newK; resizeDyeKeep();
}
function applyPhys(p) { physSettings(p); setStepHz(); if (vel) { resizeVelKeep(); resizeDyeKeep(); } try { LS.setItem('eddy-qb', inkBudget); } catch (e) {} }   // the ink can change alone (auto's screen cap)
function buildSim() {
  freeTargets();
  DW = VW + 2 * M; DH = H + 2 * M; aspect = DW / DH;
  const { simW, simH, dyeW, dyeH, bW, bH } = simDims();
  const HF = gl.HALF_FLOAT, LIN = gl.LINEAR;
  dye = dfbo(dyeW, dyeH, ...DYEF());
  vel = dfbo(simW, simH, FMT.rg, HF, LIN);
  div = fbo(simW, simH, PF[0], PF[1], gl.NEAREST);
  curlT = fbo(simW, simH, FMT.r, HF, gl.LINEAR);
  curlB = dfbo(simW, simH, FMT.r, HF, LIN);
  press = dfbo(simW, simH, PF[0], PF[1], gl.NEAREST);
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
const dynA = new Float32Array(32), dynB = new Float32Array(32); let nDyn = 0, nObs = 0;   // nObs: the level's shapes, which come before the finger sticks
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
  nObs = nDyn;
  if (tune.swm !== 'classic' && !tune.pshape) for (const q of ptrs.values()) if (q.mode === 'swipe' && !q.out && nDyn < 8) {   // the finger as a stick: a moving disc like the shapes above, so the water flows around it instead of being dragged along
    const v = performance.now() - (q.pt || 0) > 60 ? [0, 0] : q.pv || [0, 0], i = nDyn * 4;   // no finger event for 60 ms: the finger stands
    dynA.set([q.last.x, q.last.y, tune.prad ?? .5, -1], i); dynB.set([0, 0, v[0], v[1]], i); nDyn++; }
}
function setDyn(pr) {
  const u = pr.u;   // set whatever this shader actually uses (unused uniforms are compiled away)
  if (u.uW !== undefined) gl.uniform3f(u.uW, DW, DH, M);
  if (u.kC !== undefined) gl.uniform1f(u.kC, kCells);
  if (u.nDyn === undefined) return;
  gl.uniform1i(u.nDyn, pr === P.display && !tune.pshow || pr === P.vorticity ? nObs : nDyn);   // the stick is drawn only on request: touch input arrives a few frames late, so a drawn stick trails the finger (Marius); and the swirl boost keeps working around it, or its wake would die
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
function drawShapes(c, sx, sy, hh, grow) {
  for (const o of L.obs || []) {
    if (isDyn(o) || gateIsOpen(o)) continue;
    c.beginPath(); regPath(c, sx, sy, hh, o); c.fill();
    if (grow) { c.lineWidth = 2 * grow; c.lineJoin = 'round'; c.stroke(); }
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
  const sx = w / DW, sy = h / DH, np = w / vel.w;
  const draw = g => {   // g: grown by that many px
    mctx.fillStyle = mctx.strokeStyle = '#fff'; mctx.fillRect(0, 0, w, h);
    mctx.fillStyle = '#000';
    mctx.beginPath();
    if (mctx.roundRect) mctx.roundRect(M * sx + g, M * sy + g, VW * sx - 2 * g, H * sy - 2 * g, Math.max(sx - g, 0)); else mctx.rect(M * sx + g, M * sy + g, VW * sx - 2 * g, H * sy - 2 * g);   // corners round enough that ink does not get stuck in them (Marius, 5 Dec; was .35)
    mctx.fill();
    mctx.fillStyle = '#fff';
    drawShapes(mctx, sx, sy, h, g);
    return mctx.getImageData(0, 0, w, h).data; };
  /* G: the walls as drawn. The ink's walls are the water's cells (flux), a staircase up to a half-diagonal outside the shape; grown by that,
     plus 2 px for the display's slope taps and filtering, the staircase stays hidden */
  const shown = draw(.71 * (np - 1) + 2.5);
  maskData = draw(0);
  mctx.fillStyle = '#000'; mctx.fillRect(0, 0, w, h); mctx.globalCompositeOperation = 'lighter'; mctx.fillStyle = mctx.strokeStyle = 'rgb(16,16,16)';
  for (let k = 1; k <= 16; k++) drawShapes(mctx, sx, sy, h, k / 16 * NEAR_REACH * sx);   // b: how many of 16 growths reach here, a ramp from the shapes' rims out to NEAR_REACH (tank walls left out: straight, no staircase)
  mctx.globalCompositeOperation = 'source-over'; const near = mctx.getImageData(0, 0, w, h).data;
  for (let i = 1; i < maskData.length; i += 4) { maskData[i] = shown[i]; maskData[i + 1] = near[i + 1]; }
  if (!maskTex) maskTex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, maskTex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, new ImageData(maskData, w, h)); cellOk = false;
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
/* the mask read at each water cell's centre, baked once per mask: the ~45 cell passes per step (solver, unsqueeze, ink walls) read the ink-sized mask
   5 ink px apart, which the phone's texture cache handles badly. r: step(.5, mask) for S(), g: mask > .5 */
let cellT = null, cellOk = false, cellWd = -1, cellDyn = false;
function bakeCell() {
  if (cwallW() !== cellWd) { cellWd = cwallW(); cellOk = false; }
  if (cellT && (cellT.w !== vel.w || cellT.h !== vel.h || !allTargets.includes(cellT))) { if (allTargets.includes(cellT)) { gl.deleteTexture(cellT.tex); gl.deleteFramebuffer(cellT.fbo); allTargets = allTargets.filter(o => o !== cellT); } cellT = null; }
  if (!cellT) { cellT = fbo(vel.w, vel.h, [gl.RGBA8, gl.RGBA], gl.UNSIGNED_BYTE, gl.NEAREST); cellOk = false; }
  if (!cellOk) { P.cellMask.bind(); gl.uniform1i(P.cellMask.u.uMask, bindMask(0)); setDyn(P.cellMask); gl.uniform1f(P.cellMask.u.wd, cellWd); blit(cellT); cellOk = true; cellDyn = false; }
  if (nDyn || cellDyn) {   /* a: the moving shapes, every step: S() read them through dynSd at 4 neighbours in every solver pass, +13% solver time per shape (desktop), and every swiping finger is one */
    gl.colorMask(false, false, false, true); P.cellDyn.bind(); setDyn(P.cellDyn); blit(cellT); gl.colorMask(true, true, true, true); cellDyn = nDyn > 0; }
}
const bindCell = id => cellT.attach(id);

// ================================================================ sim ops
const dyeQ = [], velQ = [];   // queued by splatDye, splatVel and force, drawn by flushDye and flushVel (end of applyForces)
function splatDye(x, y, r, c) { const [u, v] = toUV(x, y); dyeQ.push([u, v, rUV(r) ** 2, c[0], c[1], c[2]]); if (dyeQ.length === 16) flushDye(); }
function velOp(x, y, r, tx, ty, a) { const [u, v] = toUV(x, y); velQ.push([u, v, rUV(r) ** 2, a, tx, ty]); if (velQ.length === 16) flushVel(); }
const splatVel = (x, y, r, vx, vy) => velOp(x, y, r, vx * kCells, vy * kCells, -1);
const force = (x, y, r, tx, ty, amt) => velOp(x, y, r, tx * kCells, ty * kCells, 1 - Math.pow(1 - Math.min(amt, .999), CFG.DT * 60));   // tuned per 1/60 s step; same pull per second at any step size
function flushDye() {
  if (!dyeQ.length) return;
  P.splats.bind(); srOn(P.splats, 1);
  gl.uniform1i(P.splats.u.uTarget, dye.read.attach(0)); gl.uniform1f(P.splats.u.aspectRatio, aspect); gl.uniform1i(P.splats.u.n, dyeQ.length);
  gl.uniform3fv(P.splats.u.pt, dyeQ.flatMap(q => q.slice(0, 3))); gl.uniform3fv(P.splats.u.col, dyeQ.flatMap(q => q.slice(3)));
  blit(dye.write); dye.swap(); dyeQ.length = 0;
}
function flushVel() {
  if (!velQ.length) return;
  P.velOps.bind();
  gl.uniform1i(P.velOps.u.uTarget, vel.read.attach(0)); gl.uniform1f(P.velOps.u.aspectRatio, aspect); gl.uniform1i(P.velOps.u.n, velQ.length);
  gl.uniform4fv(P.velOps.u.op, velQ.flatMap(q => q.slice(0, 4))); gl.uniform2fv(P.velOps.u.tg, velQ.flatMap(q => q.slice(4)));
  blit(vel.write); vel.swap(); velQ.length = 0;
}
function paddle(q) {   // the finger as a blade across its motion: what it sweeps over this step takes on the finger's speed, and a still finger holds the water still (the stick is a moving disc, updateDyn)
  const b = q.last, a = q.pa || b, v =performance.now() - (q.pt || 0) > 60 ? [0, 0] : q.pv || [0, 0];   // no finger event for 60 ms: the finger stands
  const s = Math.hypot(v[0], v[1]), k = s > (tune.pmax ?? 1e9) ? tune.pmax / s : 1, ab = Math.hypot(b.x - a.x, b.y - a.y);
  if (ab > 1e-4) q.dir = [(b.x - a.x) / ab, (b.y - a.y) / ab]; else if (s > .3) q.dir = [v[0] / s, v[1] / s];
  const d = q.dir || [0, 1], g = tune.pgrip ?? .5;
  flushVel(); P.paddle.bind();
  gl.uniform1i(P.paddle.u.uTarget, vel.read.attach(0));
  gl.uniform2f(P.paddle.u.uWH, DW, DH); gl.uniform1f(P.paddle.u.uM, M);
  gl.uniform2f(P.paddle.u.pa, a.x, a.y); gl.uniform2f(P.paddle.u.pb, b.x, b.y); gl.uniform2f(P.paddle.u.dir, d[0], d[1]);
  gl.uniform2f(P.paddle.u.shape, (tune.pwid ?? 2) / 2, (tune.pthk ?? .2) / 2); gl.uniform1f(P.paddle.u.soft, .5 / kCells);
  gl.uniform2f(P.paddle.u.target, v[0] * k * kCells, v[1] * k * kCells);
  gl.uniform1f(P.paddle.u.amount, 1 - Math.pow(1 - Math.min(g, .999), CFG.DT * 60));   // grip per 1/60 s step, like force()
  blit(vel.write); vel.swap(); q.pa = b;
}
const allFeatures = () => (L.cur || []).concat(tools);
// which ink a (possibly cycling) source is emitting right now
function srcInk(src) {
  if (!src.cyc) return src.ink;
  return src.cyc[Math.floor((levelTime + (src.off || 0)) / src.per) % src.cyc.length];
}
function applyForces() {
  const dt = CFG.DT;
  /*TEST*/if (inkTest.on) {   // test only: scripted experiments; the deployed Lab is built without the parts marked TEST (build4.py)
    inkTest.setFade = v => { fadeOv = v; }; inkTest.setInk = v => { inkOv = v; }; inkTest.openGate = i => { gateOpen.add(L.obs[i]); buildMask(maskCanvas.width, maskCanvas.height); }; inkTest.place = (type, x, y, a, p) => { tools.push(inkTest.lastTool = { type, x, y, a: a ?? Math.PI / 2, p: p ?? 1, pad: null }); }; inkTest.tools = () => tools;
    inkTest.toCss = (x, y) => toPx(x, y).map(v => v / dpr); inkTest.valid = (x, y) => validSpot({ x, y });   // the playtest bot: where to swipe, where a tool may go
    inkTest.region = (x0, x1, y0, y1, tt) => { const t = tt || dye.read, n = t.w * t.h * 4, f = new Float32Array(n); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); let s = 0;
      for (let j = 0; j < t.h; j++) { const y = (j + .5) / t.h * DH - M; if (y < y0 || y > y1) continue; for (let i = 0; i < t.w; i++) { const x = (i + .5) / t.w * DW - M; if (x < x0 || x > x1) continue; const k = (j * t.w + i) * 4; s += f[k] + f[k + 1] + f[k + 2]; } }
      return s * DW * DH / (t.w * t.h); }; inkTest.levels = LEVELS; inkTest.L = L; inkTest.waterReset = () => waterReset(); inkTest.fillDye = v => { for (const t of [dye.read, dye.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(v, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); } }; inkTest.ntools = () => tools.length; inkTest.cfg = CFG; inkTest.readTex = k => { const t = k === 'vel' ? vel.read : k === 'F' ? macT.F.read : k === 'D' ? macT.D : k === 'dye' ? dye.read : null; const f = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); return { w: t.w, h: t.h, d: Array.from(f) }; }; inkTest.ev = s => eval(s); window.inkTest = inkTest;   // ev: reach the engine's block-scoped state from a test script
    inkTest.step = n => { for (let i = 0; i < n; i++) simStep(); }; inkTest.draw = () => render(simTime);   // draw: __eddyPause stops the picture too, so a look change needs a manual frame
    inkTest.tot = () => inkTest.region(-9, 99, -9, 99, dye.read).toFixed(2); inkTest.clear = () => { for (const t of [dye.read, dye.write, vel.read, vel.write, press.read, press.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.viewport(0, 0, t.w, t.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); } };
    inkTest.velStats = () => { const t = vel.read, W = t.w, Hh = t.h, f = new Float32Array(W * Hh * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.FLOAT, f);
      const u = (i, j) => f[(j * W + i) * 4], v = (i, j) => f[(j * W + i) * 4 + 1], wx = i => (i + .5) / W * DW - M, wy = j => (j + .5) / Hh * DH - M;
      let sc = 0, sq = 0, sw = 0, n = 0, top = [];
      for (let j = 4; j < Hh - 5; j++) for (let i = 4; i < W - 5; i++) { const x = wx(i), y = wy(j); if (Math.hypot(x - 5, y - 9.5) < 2.9) continue;
        const dc = (u(i + 1, j) - u(i - 1, j)) / 2 + (v(i, j + 1) - v(i, j - 1)) / 2, dq = (u(i + 1, j) + u(i + 1, j + 1) - u(i, j) - u(i, j + 1)) / 2 + (v(i, j + 1) + v(i + 1, j + 1) - v(i, j) - v(i + 1, j)) / 2, w = (v(i + 1, j) - v(i - 1, j)) / 2 - (u(i, j + 1) - u(i, j - 1)) / 2;
        sc += dc * dc; sq += dq * dq; sw += w * w; n++; top.push([Math.abs(dq), +x.toFixed(1), +y.toFixed(1)]); }
      top.sort((a, b) => b[0] - a[0]); return { W, Hh, central: Math.sqrt(sc / n), compact: Math.sqrt(sq / n), curl: Math.sqrt(sw / n), top: top.slice(0, 4) }; };
    inkTest.radial = (cx, cy, rr) => { const t = vel.read, W = t.w, Hh = t.h, f = new Float32Array(W * Hh * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, W, Hh, gl.RGBA, gl.FLOAT, f);
      const smp = (x, y, c) => { const fx = (x + M) / DW * W - .5, fy = (y + M) / DH * Hh - .5, i = Math.floor(fx), j = Math.floor(fy), a = fx - i, b = fy - j, g = (ii, jj) => f[(jj * W + ii) * 4 + c];
        return (g(i, j) * (1 - a) + g(i + 1, j) * a) * (1 - b) + (g(i, j + 1) * (1 - a) + g(i + 1, j + 1) * a) * b; };
      let s = 0; for (let k = 0; k < 64; k++) { const an = k / 64 * 6.2832, x = cx + rr * Math.cos(an), y = cy + rr * Math.sin(an); s += -(smp(x, y, 0) * Math.cos(an) + smp(x, y, 1) * Math.sin(an)); } return s / 64 / kCells; };
    inkTest.speedAt = (cx, cy, rr) => { const t = vel.read, f = new Float32Array(t.w * t.h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo); gl.readPixels(0, 0, t.w, t.h, gl.RGBA, gl.FLOAT, f); let s = 0, n = 0;   // mean water speed (world/s) within rr of a point
      for (let j = 0; j < t.h; j++) for (let i = 0; i < t.w; i++) { const x = (i + .5) / t.w * DW - M, y = (j + .5) / t.h * DH - M; if (Math.hypot(x - cx, y - cy) > rr) continue; const k = (j * t.w + i) * 4; s += Math.hypot(f[k], f[k + 1]); n++; } return s / n / kCells; };
    if (inkTest.ext) inkTest.ext({ force, splatVel, splatDye, CFG, step: stepCount });
  }/*/TEST*/
  for (const src of L.src) {
    const m = Math.hypot(src.dx, src.dy) || 1;
    if (src.amount) { const u = srcUsed.get(src) || 0; if (u >= src.amount) continue; srcUsed.set(src, u + dt); }   // finite source
    const c = [0, 0, 0], e = CFG.SRC_EMIT * dt * (inkOv ?? tune.ink ?? (CTRL_LAB ? inkDef : src.rate ?? 1));
    if (src.portal) {   // a portal exit is the drain's exhaust: out comes all the ink the drain took in, blown out along its arrow
      const d = (L.cur || []).find(t => t.type === 'drain' && L.src[t.to] === src), on = d && d.on !== false ? drainP(d) : 0; if (!on) continue;
      const j = Math.min(1, 2 * on); force(src.x, src.y, CFG.SRC_R * 1.4, src.dx / m * CFG.SRC_SPEED * j, src.dy / m * CFG.SRC_SPEED * j, .3);   // an exhaust: blows out along its arrow like a source while its drain pulls
      const a = portalMix.get(src) || [0, 0, 0], tot = a[0] + a[1] + a[2]; if (tot < .01) continue;
      // everything the drain takes comes out here: the ink it eats (DRAIN_EAT over ~0.40 of area) and the ink in the water it swallows (DRAIN_S over ~1.13), spread over this splat (0.45)
      const k = on * dt * (CFG.DRAIN_EAT * .403 + CFG.DRAIN_S * 1.131) / (Math.PI * CFG.SRC_R * CFG.SRC_R); c[0] = a[0] * k; c[1] = a[1] * k; c[2] = a[2] * k;
      splatDye(src.x, src.y, CFG.SRC_R, c); continue;
    } else c[srcInk(src)] = e;
    const sv = CFG.SRC_SPEED * srcNow() + CFG.PUMP_SPEED * pushOff(); force(src.x, src.y, CFG.SRC_R * 1.4, src.dx / m * sv, src.dy / m * sv, .3);
    splatDye(src.x, src.y, CFG.SRC_R, c);
  }
  for (const t of allFeatures()) featState(t);
  for (const t of allFeatures()) if (t.type === 'pump' && !t.fresh && t.on) {
    let p = (t.p ?? 1) * pumpNow(); if (p <= 0) continue;   // a pump at 0% is off
    p += pushOff();
    force(t.x, t.y, t.r || CFG.PUMP_R, Math.cos(t.ae) * CFG.PUMP_SPEED * p, Math.sin(t.ae) * CFG.PUMP_SPEED * p, CFG.PUMP_AMT);
  }
  for (const w of swipes) splatVel(w.x, w.y, tune.swr ?? CFG.SWIPE_R, w.dx * (tune.swf ?? CFG.SWIPE_FORCE), w.dy * (tune.swf ?? CFG.SWIPE_FORCE));
  swipes.length = 0;
  if (tune.swm !== 'classic' && tune.pshape) for (const q of ptrs.values()) if (q.mode === 'swipe' && !q.out) paddle(q);
  if (done) for (const g of goals) if (g.bloom > 0) {   // celebration swirls only once the whole level is solved
    const a = simTime * 1.7 + g.x, k = Math.min(1, g.bloom) * dt * 12 * (tune.rout ?? 1);   // 5 was tuned on the old copied ink, which inflated it; carried ink keeps the amount
    const w = g.outMix ? g.outMix.map(v => v * 1.6) : g.req ? g.req.map(r => (r[0] + Math.min(r[1], 1)) / 2 * (r[0] > 0 ? 1 : .15)) : [1, 1, 1];
    const wt = (Math.sin(simTime * 1.3 + g.y) + 1.4) / 2.4;
    splatVel(g.x, g.y, .45, Math.cos(a) * 2, Math.sin(a) * 2);
    splatDye(g.x + Math.cos(a) * .25, g.y + Math.sin(a) * .25, .3, w.map(v => v * k * wt));
    g.bloom = Math.max(tune.rmin ?? 1, g.bloom - dt * (tune.rdec ?? .4));
  }
  flushVel(); flushDye();
}
function sinkList() {
  const out = [];
  for (const g of goals) if (!g.done) { const [u, v] = toUV(g.x, g.y); out.push(u, v, rUV(g.r), CFG.SINK); }
  for (const t of allFeatures()) if (t.type === 'drain' && t.on !== false) { const [u, v] = toUV(t.x, t.y); out.push(u, v, rUV(.42), CFG.DRAIN_EAT * drainP(t)); }
  return out.slice(0, 48);
}
function divList() {   // where water vanishes (drains, ring pulls) or appears (springs)
  const out = [];
  for (const g of goals) if (g.pull && !g.done) { const [u, v] = toUV(g.x, g.y); out.push(u, v, rUV(g.r * .8) ** 2, -CFG.PULL * g.pull); }
  for (const t of allFeatures()) if ((t.type === 'drain' || t.type === 'spring') && t.on !== false) {
    const [u, v] = toUV(t.x, t.y);
    out.push(u, v, rUV(CFG.DRAIN_R) ** 2, CFG.DRAIN_S * (t.type === 'drain' ? -drainP(t) : t.p ?? 1));
  }
  return out.slice(0, 48);
}
let measPart = null;   // "measure" times one part of the step alone
function step(dt) {
  const on = k => !measPart || measPart === k;
  gl.disable(gl.BLEND);
  updateDyn(); bakeCell();
  const sr = vel, dl = divList();
  if (on('solver')) {
  P.curl.bind();
  gl.uniform2f(P.curl.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.curl.u.uVelocity, vel.read.attach(0));
  blit(curlT);

  // wiggle size (Marius, 6 Dec): above 1× the spin is blurred on its own (a 3×3 stencil spread wider would skip the wiggles between its samples), as wide as the 1-2-1 stencil (σ .707) times the size
  const k128 = CFG.SIM / 128, vcs = vcsOn(), vsz = vcs && tune.vsz, wd = cwallW();
  if (vsz) {
    P.cblur.bind(); gl.uniform1f(P.cblur.u.sg, .707 * vsz * k128);
    gl.uniform1i(P.cblur.u.uT, curlT.attach(0)); gl.uniform2f(P.cblur.u.dir, vel.read.tx, 0); blit(curlB.write); curlB.swap();
    gl.uniform1i(P.cblur.u.uT, curlB.read.attach(0)); gl.uniform2f(P.cblur.u.dir, 0, vel.read.ty); blit(curlB.write); curlB.swap();
  }
  P.vorticity.bind();
  gl.uniform2f(P.vorticity.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.vorticity.u.uVelocity, vel.read.attach(0));
  gl.uniform1i(P.vorticity.u.uCurl, (vsz ? curlB.read : curlT).attach(1));
  gl.uniform1f(P.vorticity.u.gs, vcs ? (vsz || 1) * k128 : 1);
  // same swirls on every grid (Marius, 6 Dec): the push is in cells/s², so ×cells/128 gives the same push per world unit, and the wiggle stencil spans the same world size as at 128 cells.
  // Drains plume with skip cell wiggles, 64/96/128/192 cells: water speed was 2.25/1.49/1.16/0.82 world/s with the energy peak moving from 1-2 to .25-.5 world units; now 1.15/1.30/1.16/1.24, peak at .5-1 from 96 up
  gl.uniform1f(P.vorticity.u.curl, curlNow() * CFG.SIM / 128); gl.uniform1f(P.vorticity.u.cs, vcs && !vsz ? k128 : 0);
  gl.uniform1f(P.vorticity.u.dt, dt); gl.uniform2f(P.vorticity.u.vTex, vel.read.tx, vel.read.ty);
  gl.uniform1f(P.vorticity.u.wd, wd); if (wd) { gl.uniform1i(P.vorticity.u.uCell, bindCell(2)); setDyn(P.vorticity); }
  blit(vel.write); vel.swap();

  if (fxVelOn) {   // thick water and density
    P.fxVel.bind(); setDyn(P.fxVel); setFx(P.fxVel, dt);
    gl.uniform1i(P.fxVel.u.uVelocity, vel.read.attach(0));
    gl.uniform1i(P.fxVel.u.uDye, dye.read.attach(1));
    const d = L.dens || [0, 0, 0]; gl.uniform3f(P.fxVel.u.dens, d[0], d[1], d[2]); gl.uniform1f(P.fxVel.u.grav, CFG.GRAV);
    blit(vel.write); vel.swap();
  }

  if (tune.visc) {   // Lab water window; the value is the share per 1/60 s step
    P.visc.bind(); gl.uniform2f(P.visc.u.texelSize, sr.tx, sr.ty); gl.uniform1i(P.visc.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.visc.u.uCell, bindCell(1));
    gl.uniform1f(P.visc.u.k, 1 - Math.pow(1 - tune.visc, dt * 60)); blit(vel.write); vel.swap();
  }
  P.divergence.bind();
  gl.uniform2f(P.divergence.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.divergence.u.uVelocity, vel.read.attach(0));
  gl.uniform1i(P.divergence.u.uCell, bindCell(1)); setDyn(P.divergence);
  gl.uniform1f(P.divergence.u.aspectRatio, aspect);
  gl.uniform1i(P.divergence.u.nD, dl.length / 4);
  if (dl.length) gl.uniform4fv(P.divergence.u.dsrc, new Float32Array(dl));
  blit(div);

  P.pressure.bind(); gl.uniform1f(P.pressure.u.uKeep, 0);
  gl.uniform2f(P.pressure.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.pressure.u.uDivergence, div.attach(0));
  gl.uniform1i(P.pressure.u.uCell, bindCell(2)); setDyn(P.pressure);
  for (let i = 0; i < CFG.PRESSURE_IT; i++) {
    gl.uniform1f(P.pressure.u.uPs, i ? 1 : tune.pmem ?? .8);   // the last step's pressure is the starting guess: with only 24 passes, how much is kept decides how far a push reaches
    gl.uniform1i(P.pressure.u.uPressure, press.read.attach(1));
    blit(press.write); press.swap();
  }

  P.gradient.bind();
  gl.uniform2f(P.gradient.u.texelSize, sr.tx, sr.ty);
  gl.uniform1i(P.gradient.u.uPressure, press.read.attach(0));
  gl.uniform1i(P.gradient.u.uVelocity, vel.read.attach(1));
  gl.uniform1i(P.gradient.u.uMask, bindMask(2)); gl.uniform1i(P.gradient.u.uCell, bindCell(3)); setDyn(P.gradient);
  blit(vel.write); vel.swap();
  if (inkTest.cap) { inkTest.capOut = inkTest.velStats(); inkTest.cap = false; }

  P.advect.bind(); setDyn(P.advect);   // the water carries itself, then the ink
  gl.uniform2f(P.advect.u.texelSize, sr.tx, sr.ty);
  gl.uniform2f(P.advect.u.simTexel, sr.tx, sr.ty);
  gl.uniform1i(P.advect.u.uVelocity, vel.read.attach(0));
  gl.uniform1i(P.advect.u.uMask, bindMask(1));
  gl.uniform1f(P.advect.u.dt, dt);
  gl.uniform1f(P.advect.u.dissipation, tune.vdiss ?? CFG.VEL_DISS);
  blit(vel.write); vel.swap();
  }

  {   // the ink is carried across the pixel edges, then drains, rings and fading
    const mN = MAC_N(), m = ensureMac();   // the ink's edge flow from this step's water, balanced by mN passes
    if (on('carry')) { P.macF.bind(); gl.uniform2f(P.macF.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macF.u.uVelocity, vel.read.attach(0)); gl.uniform1i(P.macF.u.uCell, bindCell(1)); setDyn(P.macF); blit(m.F.write); m.F.swap(); }
    if (mN && on('unsq')) {
      P.macDiv.bind(); gl.uniform2f(P.macDiv.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macDiv.u.uF, m.F.read.attach(0)); gl.uniform1i(P.macDiv.u.uCell, bindCell(1)); setDyn(P.macDiv); gl.uniform1f(P.macDiv.u.aspectRatio, aspect);
      gl.uniform1i(P.macDiv.u.nD, dl.length / 4); if (dl.length) gl.uniform4fv(P.macDiv.u.dsrc, new Float32Array(dl)); blit(m.D);
      P.pressure.bind(); gl.uniform1i(P.pressure.u.uDivergence, m.D.attach(0)); gl.uniform2f(P.pressure.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.pressure.u.uCell, bindCell(1)); setDyn(P.pressure); gl.uniform1f(P.pressure.u.uKeep, .2);   // plain Jacobi never removes a checkerboard squeeze (factor -1 per pass); weighted .8 it shrinks by .6 per pass
      for (let i = 0; i < mN; i++) { gl.uniform1f(P.pressure.u.uPs, i || inkTest.macWarm ? 1 : 0); gl.uniform1i(P.pressure.u.uPressure, m.P.read.attach(2)); blit(m.P.write); m.P.swap(); }   // fresh each step (uPs 0): only close-range squeeze is balanced, wide flows stay as the water has them
      P.macCorr.bind(); gl.uniform2f(P.macCorr.u.texelSize, m.F.read.tx, m.F.read.ty); gl.uniform1i(P.macCorr.u.uF, m.F.read.attach(0)); gl.uniform1i(P.macCorr.u.uP, m.P.read.attach(1)); gl.uniform1i(P.macCorr.u.uCell, bindCell(2)); setDyn(P.macCorr); blit(m.F.write); m.F.swap();
    }
    /*TEST*/const dbg = inkTest.on && inkTest.dbgPush ? [inkTest.region(-9, 99, -9, 99, dye.read)] : null;/*/TEST*/
    if (on('carry')) {
    P.slope.bind(); gl.uniform1i(P.slope.u.uF, m.F.read.attach(0)); for (const x of [0, 1]) { gl.uniform1i(P.slope.u.ax, x); blit(m.S[x]); }
    const a = stepCount & 1;   // the axes take turns going first, so the splitting has no favourite direction
    const f = ensureFlux(), ns = tune.isub ?? 1;
    for (const p of [P.flux, P.fluxU]) { p.bind(); gl.uniform1i(p.u.uCell, bindCell(1)); gl.uniform2i(p.u.uN, f.w, f.h); gl.uniform1f(p.u.dt, dt / ns); gl.uniform1f(p.u.uSm, tune.ifs === false ? 0 : 1); }
    const pass = (src, x, w, out) => {   // one axis: each pixel edge's ink into E, then each pixel gains what crosses its lower edge and loses what crosses its upper one
      for (const p of [P.flux, P.fluxU]) { p.bind(); gl.uniform1i(p.u.uQ, src.attach(2)); gl.uniform1i(p.u.ax, x); gl.uniform1i(p.u.uW, w); gl.uniform1i(p.u.uS, m.S[x].attach(4)); gl.uniform1i(p.u.uSo, m.S[1 - x].attach(5));
        if (p === P.flux) blit(f.E); else { gl.uniform1i(p.u.uE, f.E.attach(3)); if (out === f.A) gl.uniform1f(p.u.uSR, 0); else srOn(p, 4); blit(out); } } };
    for (let s = 0; s < ns; s++) {   /* splitting into axes errs by how far the water moves per step: fast swirl cores got dark stars and bands along the cell edges (6 Dec) */
      pass(dye.read, a, s === 0 && tune.iwc !== false ? 1 : 0, f.A);
      pass(f.A, 1 - a, 0, dye.write); dye.swap(); }
    }
    /*TEST*/if (dbg) dbg.push(inkTest.region(-9, 99, -9, 99, dye.read));/*/TEST*/
    if (on('fade')) {
    const sl = sinkList(); P.kscale.bind(); srOn(P.kscale, 3); gl.uniform1i(P.kscale.u.uT, dye.read.attach(0)); gl.uniform1i(P.kscale.u.uCell, bindCell(1)); gl.uniform1i(P.kscale.u.nDrn, dl.length / 4); if (dl.length) gl.uniform4fv(P.kscale.u.drn, new Float32Array(dl)); gl.uniform1i(P.kscale.u.uWc, tune.iwc !== false && on('carry') ? Math.round(dye.read.w / vel.read.w) : 0); gl.uniform1f(P.kscale.u.diss, fadeOv ?? tune.fade ?? (CTRL_LAB ? fadeDef : L.diss ?? CFG.DYE_DISS));
    gl.uniform1f(P.kscale.u.aspectRatio, aspect); gl.uniform1f(P.kscale.u.dt, dt); gl.uniform1i(P.kscale.u.nSinks, sl.length / 4); if (sl.length) gl.uniform4fv(P.kscale.u.sinks, new Float32Array(sl)); blit(dye.write); dye.swap();
    }
    /*TEST*/if (dbg) { dbg.push(inkTest.region(-9, 99, -9, 99, dye.read)); inkTest.dbgOut = dbg.map(v => v.toFixed(3)).join(' > '); }/*/TEST*/
  }
  const tm = on('mix') ? tune.tmix ?? mixDef : 0; for (let r = 0; r < tm; r++) { P.tmix.bind(); srOn(P.tmix, 5 + r); gl.uniform1i(P.tmix.u.uT, dye.read.attach(0)); gl.uniform1i(P.tmix.u.uCurl, curlT.attach(1)); gl.uniform1i(P.tmix.u.uCell, bindCell(2));   // strength = rounds per step
    gl.uniform2f(P.tmix.u.texel, dye.tx, dye.ty); gl.uniform1f(P.tmix.u.R, Math.max(1, Math.round(dye.read.w / vel.read.w))); gl.uniform1f(P.tmix.u.K, .3 * dt); gl.uniform1f(P.tmix.u.N, pxK() ** 2); blit(dye.write); dye.swap(); }
  const inkSpread = inkSpreadN(); if (inkSpread > 0 && on('cmix')) { P.spread.bind(); srOn(P.spread, 6); gl.uniform1i(P.spread.u.uTexture, dye.read.attach(0)); gl.uniform2f(P.spread.u.texel, dye.tx, dye.ty); gl.uniform1f(P.spread.u.k, .2); gl.uniform1f(P.spread.u.r, inkSpread * pxK()); blit(dye.write); dye.swap(); }
  if (fxDyeOn && on('fade')) {   // colour filters and converters
    P.fxDye.bind(); srOn(P.fxDye, 7); setDyn(P.fxDye); setFx(P.fxDye, dt);
    gl.uniform1i(P.fxDye.u.uTexture, dye.read.attach(0));
    blit(dye.write); dye.swap();
  }

  if (!partsOn() || !on('dots')) return;
  if (!parts) initParticles();
  P.pUpdate.bind();
  gl.uniform2f(P.pUpdate.u.texelSize, parts.tx, parts.ty);
  gl.uniform1i(P.pUpdate.u.uPos, parts.read.attach(0));
  gl.uniform1i(P.pUpdate.u.uVelocity, vel.read.attach(1));
  gl.uniform1i(P.pUpdate.u.uMask, bindMask(2)); setDyn(P.pUpdate);
  gl.uniform1i(P.pUpdate.u.uDye, dye.read.attach(3)); gl.uniform3fv(P.pUpdate.u.dens, L.dens || [0, 0, 0]); gl.uniform1f(P.pUpdate.u.wDrift, .45 / DH);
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
  gl.uniform1i(P.measure.u.uTexture, dye.read.attach(0));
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
  gl.uniform1i(P.prefilter.u.uTexture, dye.read.attach(0));
  blit(bloomA);
  P.blur.bind();
  gl.uniform2f(P.blur.u.texelSize, bloomA.tx, bloomA.ty);
  for (let i = 0; i < 3; i++) {   // reach in world units, as High at 128 cells (192 glow pixels across 10.7): a smaller buffer only blurs, the glow keeps its width on every tier and grid
    const sp = (1 + i * 1.5) * bloomA.w * 10.7 / 192 / DW;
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
  gl.uniform2f(P.display.u.dyeTexel, dye.tx, dye.ty); gl.uniform1f(P.display.u.look, curveT ? curveT.ln : 0);
  gl.uniform2f(P.display.u.maskTexel, 1 / maskCanvas.width, 1 / maskCanvas.height);
  gl.uniform1i(P.display.u.uTexture, dye.read.attach(0));
  gl.uniform1i(P.display.u.uBloom, bloomA.attach(1));
  gl.uniform1i(P.display.u.uMask, bindMask(2)); setDyn(P.display);
  gl.uniform1f(P.display.u.time, t); gl.uniform1f(P.display.u.beat, beatGlow);
  gl.uniform1f(P.display.u.raw, inkTest.raw ? 1 : 0);
  let pk = pxK(); /*TEST*/if (inkTest.pxK !== undefined) pk = inkTest.pxK;/*/TEST*/ gl.uniform1f(P.display.u.pxK, pk);
  blit(null);
  if (!partsOn() || !parts) return;
  P.pDraw.bind(); setPal(P.pDraw); setCam(P.pDraw);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  gl.uniform1i(P.pDraw.u.uPos, parts.read.attach(0));
  gl.uniform1i(P.pDraw.u.uDye, dye.read.attach(1));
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
  for (const d of [vel.read, vel.write, press.read, press.write]) { gl.bindFramebuffer(gl.FRAMEBUFFER, d.fbo); gl.viewport(0, 0, d.w, d.h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
}
function waterReset() {   // clean water: water, ink, dots, ring progress and the level clock; every placed tool, gate and setting stays
  clearSim();
  if (parts) { const g = [parts.read, parts.write]; for (const o of g) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !g.includes(o)); parts = null; }
  srcUsed.clear(); portalMix.clear(); levelTime = 0; done = false; fillW = 0; fillN = 0; lastFillT = -9;
  for (const g of goals) Object.assign(g, { avg: null, fill: 0, done: false, bloom: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, glow: 0, voice: 0, wasIn: false, outMix: undefined });
  $('done').classList.remove('show'); }
function clearSim() {
  for (const d of [dye.read, dye.write, vel.read, vel.write, press.read, press.write]) {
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
    shift(i, vol = 1) { for (const k of [0, 1]) tone(nf(i + k * 2), .06 * vol, .3, 'triangle', k * .07, .25, 1200); },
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
function drawPumpQ(x, y, a, p, u, t, hx, hy, lock, showP, alock) {   // a pump in the quick controls: dashed line to its strength dot (also drawn by the card animations)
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
    if (alock) lockRing(hx, hy, dr);   /* the aim lock belongs to the dot */
    { ctx.globalAlpha = Math.max(.7, Math.min(1, showP || 0)); ctx.font = `600 ${12 * dpr}px Outfit, sans-serif`; ctx.textAlign = 'center';   /* always shown, brighter while you change it */
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
      txt(`${pc(p)}%${lock ? ' locked' : alock ? ' aim locked' : ''}`, x - Math.cos(a) * .95 * u, y + Math.sin(a) * .95 * u); }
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
    drawPumpQ(x, y, f.a, p, u, t, hx, hy, f.lock, f.showP, f.alock);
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
  const at = (i, j, c) => vsmBuf[(j * vsmW + i) * 4 + c];
  const v = c => { const fx = (x + M) / DW * vsmW - .5, fy = (y + M) / DH * vsmH - .5, i0 = Math.max(0, Math.min(vsmW - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(vsmH - 2, Math.floor(fy)));
    const tx = Math.max(0, Math.min(1, fx - i0)), ty = Math.max(0, Math.min(1, fy - j0));
    return (at(i0, j0, c) * (1 - tx) + at(i0 + 1, j0, c) * tx) * (1 - ty) + (at(i0, j0 + 1, c) * (1 - tx) + at(i0 + 1, j0 + 1, c) * tx) * ty; };
  return [v(0), v(1)];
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
// every attempt's actions in level time and world units, replayable by tools/bot.py; its own key, so a full storage can't stop the stats from saving
let actLog = {}, act = null, actKey = '';
try { actLog = JSON.parse(LS.getItem('eddy-actlog') || '{}'); } catch (e) {}
// what the feedback sends beyond the player's own answers: ticked on the Feedback page (Marius, 10 Dec: informed consent)
let share = { p: 1, s: 1, d: 1 };
try { Object.assign(share, JSON.parse(LS.getItem('eddy-share') || '{}')); } catch (e) {}
const sh = (c, s) => `\u0001${c}${s}\u0002`;   // a piece of the export sent only while one of the categories in c is ticked; archived rounds keep the marks, so an untick reaches them too
function shareFilter(t) {   // drops unticked pieces (inner ones first) and the lines they leave empty
  while (t.includes('\u0001')) t = t.replace(/\u0001(\w+)([^\u0001\u0002]*)\u0002/g, (_, c, s) => [...c].some(k => share[k]) ? s : '\u0003');
  return t.split('\n').filter(l => !/^[\s\u0003]*\u0003[\s\u0003]*$/.test(l)).join('\n').replace(/\u0003/g, '');
}
let speedPref = null; try { speedPref = LS.getItem('eddy-speed'); } catch (e) {}   // the level-start speed test: asked on the first launch, null until answered
const setSpeed = on => { speedPref = on ? 'on' : 'off'; try { LS.setItem('eddy-speed', speedPref); } catch (e) {} };
const r2 = v => Math.round(v * 100) / 100;
const actSet = () => JSON.stringify({ tools: tools.filter(t => !t.fresh).map(t => ({ type: t.type, x: r2(t.x), y: r2(t.y), a: r2(t.a || 0), p: r2(t.p ?? 1), ...(t.ka !== undefined ? { ka: r2(t.ka) } : {}), ...(t.lock ? { lock: 1 } : {}), ...(t.alock ? { alock: 1 } : {}) })), gates: [...gateOpen].map(g => L.obs.indexOf(g)) });
const setupStr = () => tools.filter(t => !t.fresh).map(t => `${t.type[0]}(${t.x.toFixed(1)},${t.y.toFixed(1)} ${Math.round((t.a || 0) * 57.3)}° ${pc(t.p ?? 1)}%${t.lock ? ' L' : t.alock ? ' A' : ''})`).join(' ')
  + (strokes ? ` ${strokes} swipes` : '') + (gateOpen.size ? ` gates:${[...gateOpen].length}` : '');
function saveStats() { try { LS.setItem('eddy5-stats', JSON.stringify(stats)); LS.setItem('eddy-looktime', JSON.stringify(lookTime)); } catch (e) {} try { LS.setItem('eddy-actlog', JSON.stringify(actLog)); } catch (e) {} }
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
  el.className = 'pw' + (counting ? ' live' : '') + (sw ? '' : ' tl');
  const nTools = Object.values(L.tools || {}).reduce((a, b) => a + (+b || 0), 0), most = sw ? Math.max(99, 2 * P) : Math.max(2 * P, pc(2 * Math.max(1, nTools))), Z = ['ok', 'mid', 'hi'];   // the number gets a slot as wide as its largest value, so the icon never shifts
  const num = `<b id="pwnum" class="${v === null ? 'wait' : Z[zone]}"><u style="min-width:${String(most).length}ch">${v ?? '–'}</u><i>/${P}</i></b>`;
  /* tools: the number is the score, always what the bar shows (Marius, 8 Dec: a number for the power right now beside a bar of the average read as the score).
     The power right now is the pointer, a hook through the bar without a number (Marius, 8 Dec: one number only), in the colour of the zone it would score if kept up */
  el.innerHTML = sw ? num + stripHTML(v, false, 'pwbar') : num + `<span class="pwt">${stripHTML(v, false, 'pwbar')}<i id="pwnow" class="hook ${Z[zoneOf(now)]}" style="left:${Math.min(100, now / starCuts().max * 100)}%"></i></span>`;
}
const isMixGoal = g => !!g.req && g.req.filter(r => r && r[0] > 0).length >= 2;   // a ring that wants two colours or more: only then is easy mix any use
const relaxedCap = () => (relaxed || easyNow()) && goals.some(g => g.req);
let lastBH = 0;
function oldRounds() { let a = []; try { a = JSON.parse(LS.getItem('eddy-rounds') || '[]'); const r1 = LS.getItem('eddy-round1'); if (r1) { a.unshift(r1); LS.setItem('eddy-rounds', JSON.stringify(a)); LS.removeItem('eddy-round1'); } } catch (e) {} return Array.isArray(a) ? a : []; }
function buildExport(m) {   // the feedback file: this round, then every earlier round, newest first
  const all = share.p && share.s && share.d, off = [['p', 'level progress'], ['s', 'swipes and tool moves'], ['d', 'phone and performance']].filter(([k]) => !share[k]).map(x => x[1]);
  const rs = oldRounds().map(r => r.includes('\u0001') || all ? shareFilter(r) : '(left out: a round from before the data choices, and something is unticked)');   // older rounds carry no marks to filter by
  const own = shareFilter(exportRound(m)) + (off.length ? '\nNot sent (unticked by the player): ' + off.join(', ') : ''), log = share.s && Object.keys(actLog).length ? '\n\n=== Action log (JSON) ===\n' + JSON.stringify(actLog) : '';
  return (rs.length ? own + '\n' + rs.map((r, i) => `\n=== Earlier round ${rs.length - i} of ${rs.length} ===\n${r}`).reverse().join('\n') : own) + log;
}
function hasFeedback() { return Object.values(stats).some(S => S && (S.plays || S.time)) || Object.keys(survey).length || Object.keys(ratings).length; }
function archiveRound() { if (!hasFeedback()) return; const a = oldRounds(); a.push(exportRound({ querySelector: () => null })); try { LS.setItem('eddy-rounds', JSON.stringify(a)); } catch (e) {} }
function freshStart(lang) {   // play as new, like on a new phone; the feedback so far is kept quietly as an earlier round
  archiveRound(); let keep = null; try { keep = LS.getItem('eddy-rounds'); if (lang) localStorage.removeItem('eddy-lang'); } catch (e) {}   // lang: "Reset everything" asks the language again (Marius, 8 Dec); the update card's start over keeps it
  try { Object.keys(localStorage).filter(k => k.startsWith(NS)).forEach(k => localStorage.removeItem(k)); if (keep) LS.setItem('eddy-rounds', keep); LS.setItem('eddy-ver', VERSION); } catch (e) {}
  location.reload();
}
function clearFeedback() {   // erase every result and answer, this round and the earlier ones; progress and settings stay
  stats = {}; survey = {}; ratings = {}; actLog = {}; act = null;
  try { ['eddy-rounds', 'eddy-round1', 'eddy5-stats', 'eddy-survey', 'eddy-ratings', 'eddy-actlog'].forEach(k => LS.removeItem(k)); } catch (e) {}
}
function exportRound(m) {
    const fmt = n => n >= 60 ? `${Math.floor(n / 60)}m${String(Math.round(n % 60)).padStart(2, '0')}` : `${Math.round(n)}s`;
    // sh() marks what the player can untick (p progress, s swipes, d phone and performance); unmarked is their own answers
    const lines = [`Build ${BUILD}${sh('d', ` · ${devLine()}`)} · exported ${new Date().toLocaleString()}${CTRL_LAB && (inkOv !== null || fadeOv !== null) ? sh('d', ` · ink per source ${inkOv ?? 'level'}, fading ${fadeOv ?? 'level'}`) : ''}`, `Eddy results (${new Date().toISOString().slice(0, 10)}${sh('d', `, screen ${cw}x${ch}@${dpr}x, graphics ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}, water ${wqName()}${physPref === 'auto' ? ' (auto)' : ''} at ${stepHz} steps/s, screen ${screenHz} Hz${fpsCap ? ', ' + fpsCap + ' fps cap' : ''}${relaxed ? ', relaxed recipes' : ''}, colours now ${lookInk.join('+')} ${lookSoft ? 'soft' : 'bright'}, time ${Object.keys(lookTime).filter(k => k.includes('+') || k === 'soft' || k === 'bright').map(k => k + ' ' + Math.round(lookTime[k] / 60) + 'm').join(' / ')}`)})`];
    CHAPTERS.forEach((C, ci) => C.levels.forEach((l, k) => {
      const S = stats[l.name]; if (!S || !S.plays) return;
      const fps = S.ftime > 0 ? Math.round(S.frames / S.ftime) : '-', note = S.note && S.note.trim();
      const sc = l.flow && doneSet.has(l.name) ? 'done' : bestStars[l.name] ? `${'*'.repeat(bestStars[l.name])} ${l.zones && !Object.keys(l.tools || {}).length ? `${bestPower[l.name] ?? 0}/${l.par}` : `${pc(bestPower[l.name] ?? 0)}/${pc(l.par)}`}` : (doneSet.has(l.name) ? 'done' : 'not solved');
      const head = `${C.name} ${k + 1} ${l.title || l.name}:`, rest = ` ${sc}, first fill ${S.first === null ? '-' : fmt(S.first)}, played ${fmt(S.time)}, opened ${S.plays}x, edits ${S.edits}${S.cuts ? `, drags cut off ${S.cuts}` : ''}${sh('d', `, ${fps} fps`)}${S.sol ? ' | solved with: ' + S.sol : S.last ? ' | left with: ' + S.last : ''}${easySet.has(l.name) ? ' (easy mix)' : ''}`;
      lines.push(note ? head + sh('p', rest) : sh(S.wq || S.qm ? 'pd' : 'p', head) + sh('p', rest));   // the level's name stays with what is sent about it
      for (const r of S.skips || []) lines.push(sh('p', `   ${r.dir === 'back' ? 'went back' : 'skipped'} ${new Date(r.at).toLocaleString()} after ${r.t}s${r.setup ? ' | set up: ' + r.setup : ''}${sh('d', ' | ' + r.set)}`));
      for (const r of S.runs || []) lines.push(sh('p', `   solved ${new Date(r.at).toLocaleString()} in ${r.t}s, build ${r.build}${sh('d', ` | ${r.set} | ${r.perf}`)}`));
      if (note) lines.push('   comment: ' + note.replace(/\s*\n\s*/g, ' / '));
      if (S.wq) lines.push(sh('d', '   water detail (auto): ' + S.wq.join(', ')));
      if (S.qm) lines.push(sh('d', '   speed test at the start: ' + S.qm.join('; ')));
      if (S.tutT) lines.push(sh('p', '   steps: ' + Object.entries(S.tutT).map(([k, v]) => `${k} ${fmt(v)}`).join(', ')));
    }));
    if (CTRL_LAB) {
      if (survey.name) lines.unshift('From: ' + survey.name);
      const g = survey.handGuess; lines.push('', `Hand: playing ${hand}${handSet ? ' (set by hand)' : ''}${sh('s', g ? `, guessed ${g.hand} from ${g.n} strokes (bend ${g.bend}, side ${g.side})` : ', no guess')}`);
      lines.push(`Controls kept: ${survey.ctrl || ctrlPref}${survey.ctrlWhy ? ', why: ' + survey.ctrlWhy.trim() : ''}`);
      lines.push(`Rings: ${rimMode}${survey.rim ? '' : ' (default)'}, swirls: ${swirlMagic ? 'magical' : 'realistic'}${survey.swirl ? '' : ' (default)'}`);   // the Ring style lesson promises its pick is sent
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
        if (survey.rim) lines.push('Preferred rings: ' + survey.rim);
        if (survey.swirl) lines.push('Preferred swirls: ' + survey.swirl);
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
// a setting shows every choice at once, the current one lit (Marius, 9 Dec: tap-to-cycle confuses players)
const seg = (id, label, opts, cur, note = '', val = '') => `<div class="seg" id="${id}"><span>${label}${val}</span>${opts.map(([v, n]) => `<button data-v="${v}" class="${String(v) === String(cur) ? 'on' : ''}">${n}</button>`).join('')}${note ? `<small>${note}</small>` : ''}</div>`;
const qLevel = () => `${PHYS.length - phys}/${PHYS.length}`;   // the Quality step as one number, highest the sharpest
function openMenu(page) {
  const m = $('menu');
  if (typeof page === 'string') menuPage = page;
  const nDone = LEVELS.filter(l => doneSet.has(l.name)).length;
  const home = `<section class="pg" data-pg="home"><div class="set">
      <button data-go="levels">Levels<span>${CHAPTERS[L.ch].name} · ${nDone}/${LEVELS.length} done</span></button>
      <button id="set-how">How to play<span>the basics</span></button>
      ${window.EDDY_LAB ? '<button data-go="feedback">Feedback<span>questions, send to Marius</span></button>' : '<button data-go="feedback">My results<span>copy to share</span></button>'}
      <button data-go="settings">Settings<span>look, sound, quality</span></button>
      <button id="set-quit">Leave the game<span>your progress is saved</span></button>${CTRL_LAB ? '<button class="reset">Reset everything<span>start over, like on a new phone</span></button><button class="fbclear">Clear feedback<span>erase all results and answers, keep progress</span></button>' : ''}</div><div class="ver">Version ${VERSION} · build ${BUILD}</div></section>`;
  m.innerHTML = '<div class="mwrap">' + home + '<div class="pg" data-pg="levels"><button class="back">‹ Back</button>' + CHAPTERS.map((C, ci) => {
    const n = C.levels.filter(l => doneSet.has(l.name)).length;
    const head = window.EDDY_LAB && !C.custom ? '' : ci === 0 ? '<h2 class="area">Tinker<small>pumps, drains and recipes: think, try, refine</small></h2>' : C.area === 'flow' && CHAPTERS[ci - 1].area !== 'flow' ? '<h2 class="area">Flow<small>no tools, no par: swipe the water and play</small></h2>' : C.custom ? '<h2 class="area">Yours</h2>' : '';
    return head + `<section><h3>${C.name}<span>${n}/${C.levels.length}</span></h3><div class="lv">` +
      C.levels.map((l, k) => `<button data-i="${LEVELS.indexOf(l)}" class="${doneSet.has(l.name) ? 'done' : ''} ${l === L ? 'cur' : ''}" aria-label="${l.title || l.name}">${k + 1}${bestStars[l.name] && l.flow ? `<i>${starStr(3)}</i>` : ''}${bestStars[l.name] && !l.flow ? `<i>${starStr(bestStars[l.name])}</i><em>${l.zones && !Object.keys(l.tools).length ? (bestPower[l.name] ?? 0) : (bestPower[l.name] ?? 0).toFixed(1)}/${l.par}</em>` : ''}</button>`).join('') +
      '</div>' + (C.custom ? '<div class="set mine"><button id="ed-new">+ New level</button><button id="ed-imp">Import a level</button>' + (L.custom ? '<button id="ed-this">✎ Edit this level</button>' : '') + '</div>' : '') + '</section>';
  }).join('') + `</div>
    <section class="pg" data-pg="settings"><button class="back">‹ Back</button><h3>Settings</h3><div class="set">
      ${typeof LANG !== 'undefined' ? seg('set-lang', 'Language', [['en', 'English'], ['de', 'Deutsch']], LANG) : ''}
      ${CTRL_LAB ? seg('set-ctrl', 'Controls', [['quick', 'Quick'], ['detailed', 'Detailed']], ctrlPref) + seg('set-hand', 'Hand', [['left', 'Left'], ['right', 'Right']], hand) : ''}
      ${seg('set-snd', 'Sound', [['on', 'On'], ['off', 'Off']], sndPref ? 'on' : 'off')}
      ${seg('set-relax', 'Recipes', [['precise', 'Precise'], ['relaxed', 'Relaxed']], relaxed ? 'relaxed' : 'precise', 'Relaxed: wider bands, one star at most')}
      <div class="seg" id="set-phys"><span>Quality<em>${qLevel()}</em></span><button data-v="auto" class="${physPref === 'auto' ? 'on' : ''}">Auto</button><input type="range" min="1" max="${PHYS.length}" value="${PHYS.length - phys}" aria-label="Quality"><small>Higher is sharper. Auto lowers it when the phone falls behind.</small></div>
      ${seg('set-cap', 'Frame rate', [[0, 'Auto'], [1, +fullHz().toFixed(1) + ' fps'], [2, +(fullHz() / 2).toFixed(1) + ' fps']], fpsPref, '', `<em>${+stepHz.toFixed(1)} fps</em>`)}
      ${seg('set-fps', 'Show frame rate', [['on', 'On'], ['off', 'Off']], perfOn ? 'on' : 'off')}
      ${CTRL_LAB ? seg('set-speed', 'Speed test', [['on', 'On'], ['off', 'Off']], speedPref === 'on' ? 'on' : 'off', 'Up to a second while a level loads, under its start card') : ''}
      <button id="set-look">Look<span>colours, glow, swirls${CTRL_LAB ? ', rings' : ''}</span></button>
      ${CTRL_LAB ? '' : '<button class="reset">Reset all progress</button>'}</div></section>
    <section class="pg" data-pg="feedback"><button class="back">‹ Back</button><h3>${window.EDDY_LAB ? 'Feedback' : 'My results'}</h3><div class="set">
      ${window.EDDY_LAB ? '<button id="set-survey">Last questions<span>a few, at the end</span></button><textarea id="lab-note" placeholder="Anything else? What was confusing, what did you love?"></textarea>' : ''}
      ${window.EDDY_LAB ? `${dataBox()}<button id="set-send">${tr0('Send to Marius')}<span>${tr0('one tap, nothing else to do')}</span></button></div><details class="devx"><summary>${tr0('Only if sending did not work')}</summary><div class="set">` : ''}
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
  const pick = {
    'set-lang': v => setLang(v),
    'set-ctrl': v => { ctrlPref = v; survey.ctrl = v; saveSurvey(); sel = null; try { LS.setItem('eddy-ctrl', v); } catch (x) {} },
    'set-hand': v => { hand = v; handSet = true; try { LS.setItem('eddy-hand', v); } catch (x) {} },
    'set-snd': () => $('snd').click(),
    'set-relax': v => { relaxed = v === 'relaxed'; try { LS.setItem('eddy-relaxed', relaxed ? '1' : '0'); } catch (e) {} m.hidden = true; loadLevel(li); dropHint(relaxed ? 'Relaxed recipes: every band is 10% wider on both sides.' : 'Precise recipes.', true); },
    'set-cap': v => { fpsPref = +v; try { LS.setItem('eddy-rate', fpsPref); } catch (e) {} setStepHz(); perfT = perfN = 0; m.querySelector('#set-cap em').textContent = +stepHz.toFixed(1) + ' fps'; },
    'set-fps': v => setPerf(v === 'on'),
    'set-speed': v => setSpeed(v === 'on'),
    'set-phys': () => { physPref = 'auto'; inkBudget = INK_TOP; try { LS.setItem('eddy-qm', physPref); } catch (e) {} perfT = perfN = 0; applyPhys(pickPhys()); showQ(); } };
  for (const b of m.querySelectorAll('.seg button')) b.onclick = () => {   // updated in place: rebuilding the menu jumped it back to the top
    if (b.classList.contains('on')) return;
    for (const x of b.parentNode.querySelectorAll('button')) x.classList.toggle('on', x === b);
    Snd.tick(4, .6); pick[b.parentNode.id](b.dataset.v); };
  const qr = m.querySelector('#set-phys input'), showQ = () => { qr.value = PHYS.length - phys; m.querySelector('#set-phys em').textContent = qLevel(); m.querySelector('#set-phys button').classList.toggle('on', physPref === 'auto'); m.querySelector('#set-cap em').textContent = +stepHz.toFixed(1) + ' fps'; };   // Quality's last step halves the rate
  qr.oninput = () => { m.querySelector('#set-phys em').textContent = qr.value + '/' + PHYS.length; };
  qr.onchange = () => { physPref = PHYS.length - qr.value; try { LS.setItem('eddy-qm', physPref); } catch (e) {} perfT = perfN = 0; applyPhys(physPref); showQ(); };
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
  if (m.querySelector('#set-survey')) m.querySelector('#set-survey').onclick = () => openSurvey();
  m.querySelector('#set-look').onclick = () => { m.hidden = true; lookOnly = false; document.body.classList.remove('menu-open'); $('lookp').hidden = false; $('lookb').classList.add('on'); renderLookPanel(); };
  bindExport(m);
  const rb = m.querySelector('.reset'), fb = m.querySelector('.fbclear');
  if (rb) rb.onclick = () => {   // two taps, so it can't happen by accident
    if (!rb.dataset.armed) { rb.dataset.armed = 1; rb.textContent = tr0('Tap again to start over: progress, stars and settings'); return; }
    freshStart(true);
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
  if (L.goals) { st0().plays++; act = { at: new Date().toISOString(), ink: inkOv ?? tune.ink ?? inkDef, fade: fadeOv ?? tune.fade ?? fadeDef, ev: [] }; actLog[L.name] = [...(actLog[L.name] || []).slice(-11), act]; actKey = ''; } else act = null;
  goals = (L.goals || []).map(g => ({ ...g, req: g.req ? [0, 1, 2].map(k => widen(g.req[k] || [0, 1])) : null, own: relInks(g.req),
    avg: null, fill: 0, done: false, bloom: 0, tot: 0, frac: [0, 0, 0], q: 1, need: null, glow: 0, voice: 0, wasIn: false }));
  if (!(L === tutKeepL && L.tutAtEnd) || labFresh) { tutDone = new Set(); tutT = {}; tutC = {}; }   // restarting a scored lesson keeps its ticked steps (not the Lab's full restart)
  if (levelSeenOf !== L.name) { levelSeen = new Set(); levelSeenOf = L.name; tutMin = true; }   // every new level starts with the task list collapsed: an open one blocked Quick controls (Marius)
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
    resize();   // cam.fit of this level, for the ink's screen cap
    if (physPref === 'auto') { fpsProbe = probe = null; probed = perfBad = 0; skipW = false; DW = VW + 2 * M; DH = H + 2 * M; physSettings(pickPhys()); setStepHz(); }   // good time carries over, so a step up can follow short levels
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
function keepMix(g) {   // the colour that filled it comes back out in the celebration (Marius, 3 Dec); a done ring keeps measuring, and in Sorter the other colour reached the left ring later (7 Dec)
  const f = g.frac || [], t = f.reduce((x, y) => x + (y || 0), 0); g.outMix = t > .01 ? [0, 1, 2].map(i => (f[i] || 0) / t) : null;
}
function goalDone(g) {
  g.done = true; g.fill = 1; g.bloom = 2.2;
  keepMix(g);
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
  st0().sol = setupStr(); delete st0().last; if (L.tut) st0().tutT = { ...tutT }; if (act) act.solved = r2(levelTime);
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
    $('done').classList.remove('locked'); $('done').textContent = 'next ›'; doneHint = 'All steps done. Play on, or go to the next lesson.'; setHint(doneHint); finishSpot();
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
    const m = $('menu'); m.hidden = false; m.scrollTop = 0;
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
  const m = $('menu'); m.hidden = false; m.scrollTop = 0;
  const rate = (k, lab) => `<p class="note">${lab}</p><div class="rate" data-k="${k}">${[1, 2, 3, 4, 5].map(n => `<button data-n="${n}" class="${(survey[k] || 0) >= n ? 'on' : ''}">${n}</button>`).join('')}</div>`;
  m.innerHTML = `<div class="mwrap survey"><h3>Last questions</h3><p class="note">Your first name or a nickname</p><input id="sv-name" value="${survey.name || ''}"><p class="note">How much do you like… (1 not at all, 5 a lot)</p>
    ${SURVEY_LIKE.map(([k, l]) => rate(k, l)).join('')}
    <p class="note">Which chapter did you like <b>most</b>?</p>
    <div class="pick" data-k="top">${CHAPTERS.filter(C => !C.custom).map(C => `<button data-v="${C.name}" class="${survey.top === C.name ? 'on' : ''}">${C.name}</button>`).join('')}</div>
    <p class="note">And which did you like <b>least</b>?</p>
    <div class="pick" data-k="low">${CHAPTERS.filter(C => !C.custom).map(C => `<button data-v="${C.name}" class="${survey.low === C.name ? 'on' : ''}">${C.name}</button>`).join('')}</div>
    <p class="note">The "easy mix" switch on recipe levels (wider bands, one star at most): did it help?</p>
    <div class="rate" data-k="easy">${['helped', 'did not need it', 'did not notice it'].map(v => `<button data-v="${v}" class="${survey.easy === v ? 'on' : ''}">${v}</button>`).join('')}</div>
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
$('wash').onpointerdown = e => { e.preventDefault(); clearTimeout(washT); washT = setTimeout(() => { washT = null; Snd.tick(5, .5); loadLevel(li); tutMark('reset'); markHint('restart'); Snd.bell(1, .5); }, 650); };   // the hold is the safeguard, no "Start again?" card (Marius, 8 Dec); only the water and the tools reset, no start or intro cards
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
function panelGeo(t) { const [x, y] = toPx(t.x, t.y), g = panelGeoAt(x, y, cam.s, cw, ch - botPad, t.flip);
  const shift = d => { g.cx += d; for (const k of ['bin', 'move']) g[k] = [g[k][0] + d, g[k][1]]; g.s0 += d; g.s1 += d; };
  const sb = $('side').getBoundingClientRect(), tb = $('tools').getBoundingClientRect(), tt = $('tools').lastElementChild;   // keep the control row clear of the button columns at the sides, or an end sits under a button
  const across = r => r.height && g.cy + g.h / 2 > r.top * dpr && g.cy - g.h / 2 < r.bottom * dpr;
  if (across(sb)) { const over = g.cx + g.w / 2 - (sb.left - 4) * dpr; if (over > 0) shift(-over); }
  if (tt) { const r = tt.getBoundingClientRect(), col = { top: r.top, bottom: tb.bottom, height: tb.bottom - r.top }; if (across(col)) { const over = (tb.right + 4) * dpr - (g.cx - g.w / 2); if (over > 0) shift(over); } }
  return g; }
function panelGeoAt(x, y, u, W, lim, flip) {   // the selected tool's control row in screen pixels: bin, slider, move handle (mirrored for the left hand, and near a border, see flipCheck)
  const w = 184 * dpr, h = 38 * dpr;
  let cy = y + .55 * u + 34 * dpr; if (cy + h / 2 + 14 * dpr > lim - 4 * dpr) cy = y - .55 * u - 34 * dpr;
  const cx = Math.min(W - w / 2 - 6 * dpr, Math.max(w / 2 + 6 * dpr, x)), sg = (hand === 'left' ? -1 : 1) * (flip ? -1 : 1);
  return { cx, cy, w, h, bin: [cx - sg * (w / 2 - 20 * dpr), cy], move: [cx + sg * (w / 2 - 20 * dpr), cy], s0: cx - 36 * dpr, s1: cx + 36 * dpr };
}
function flipCheck(t) {   // on lifting the finger: a tool near the border on its move handle's side gets the handle on the other side, or the finger runs out of screen before the tool reaches the border (Marius, Paint); away from it, back again
  t.flip = false; const g = panelGeo(t), [x] = toPx(t.x, t.y), sg = hand === 'left' ? -1 : 1;
  t.flip = (g.move[0] - x - sg * (g.w / 2 - 20 * dpr)) * sg < -4 * dpr;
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
  if (strokeLevel() && pw > L.par) tutMark('more');
  if (st === 3 && (tutDone.has('reset') || !L.tut.some(s => s.k === 'reset')) && (!L.midStop || tutDone.has(L.midStop.step))) tutMark('three');
  const open = L.tut.find(s => !tutDone.has(s.k));
  $('done').classList.toggle('locked', !tutAll()); if (tutAll()) { $('done').textContent = 'next ›'; doneHint = 'All steps done. Play on, or go to the next lesson.'; setHint(doneHint); }
  else if (open && open.k === 'full') { doneHint = 'Set it to full strength first, then fill the ring. Hold ↺ to start again.'; setHint(doneHint); }
  else if (open && open.k === 'more') { doneHint = 'Hold ↺ and fill it again, this time with more swipes.'; setHint(doneHint); }
  else if (open && open.k === 'reset') { doneHint = 'Hold ↺ to start the level again.'; setHint(doneHint); }
  else if (open && L.midStop && open.k === L.midStop.step) { doneHint = 'Hold ↺ and try again: full strength first, then turn it down when the water stops.'; setHint(doneHint); }
  else if (open && open.k === 'three') { doneHint = strokeLevel() ? 'Not yet: hold ↺ and try again with fewer swipes.' : 'Now three stars: hold ↺ to start again and turn it down.'; setHint(doneHint); }
  finishSpot();
}
function finishSpot() {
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
let tutMin = true, tutPeek = 0;   // the checklist: one line by default; a tap opens the whole lesson with what is done
function renderTut() {
  const el = $('tutl'); if (!el) return;
  if (!el.onclick) el.onclick = e => { e.stopPropagation(); tutMin = !tutMin; Snd.tick(tutMin ? 2 : 5, .4); renderTut(); };
  if (!L.tut) { if (!el.hidden) { el.hidden = true; requestAnimationFrame(refitCam); } el.hidden = true; for (const id of ['helpb', 'fs', 'zen', 'wash']) { const b = $(id); if (b) b.classList.remove('qring'); } return; }
  const open = L.tut.filter(s => !tutDone.has(s.k)), n = L.tut.length - open.length, wasHidden = el.hidden;   // compact: how far, and the next two steps, so the field stays visible
  const min = tutMin; el.classList.toggle('min', min);
  el.hidden = false; if (wasHidden) requestAnimationFrame(refitCam); el.innerHTML = `<div class="dots">${L.tut.map(s => `<b class="${tutDone.has(s.k) ? 'ok' : ''}"></b>`).join('')}<span>${n}/${L.tut.length}</span><u>${min ? '▾' : '▴'}</u></div>` +
    (min ? (open.length ? [open[0]] : []) : L.tut).map(s => { const ok = tutDone.has(s.k), cur = s === open[0];   // open: every step of the lesson, the done ones ticked
      return `<p class="${ok ? 'did' : cur ? '' : 'later'}"><i>${ok ? '✓' : '○'}</i>${tr0(s.text)}${cur && s.n > 1 ? ` <em class="pips">${Array.from({ length: s.n }, (_, k) => `<b class="${k < (tutC[s.k] || 0) ? 'on' : ''}"></b>`).join('')}</em>` : ''}</p>`; }).join('') + (open.length ? '' : `<p class="ok"><i>✓</i>${tr0('All steps done.')}</p>`);
  const d = $('done'); if (!done) { d.textContent = 'next ›'; d.classList.add('show', 'locked'); } else d.classList.toggle('locked', !tutAll());
  const hb = $('helpb'); if (hb) hb.classList.toggle('qring', !!(open[0] && open[0].k === 'help'));
  const fb = $('fs'); if (fb) fb.classList.toggle('qring', !!(open[0] && open[0].k === 'fs'));
  const wb = $('wash'); if (wb) wb.classList.toggle('qring', !!(open[0] && (open[0].k === 'undo' || open[0].k === 'reset')));   // the step asks for ↺: ring it, like the ? at the start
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
  m.hidden = false; m.scrollTop = 0; m.querySelector('.close').onclick = () => { m.hidden = true; m.innerHTML = ''; };   // #menu keeps the last card's scroll otherwise
  for (const b of m.querySelectorAll('.topic')) b.onclick = () => { if (b.dataset.n === '__things') { openHelp('things'); return; } const t = LEVELS.find(l => l.name === b.dataset.n); if (t) openHelp(t); };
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
const SHARE = [['p', 'How you played', 'For each level: how long you played, how often you opened it, fills, stars, skips, your tool setups and solutions, and how long each lesson step took.'],
  ['s', 'Every swipe and tool move', 'The path and timing of every swipe, every tool you placed, moved or turned, every gate you opened, and which hand you seem to swipe with.'],
  ['d', 'Phone and performance', 'Phone model, system, browser, graphics chip, screen size, frame rates, quality changes, battery level and charging, the speed tests, and your settings and colours.']];
const dataBox = () => `<details class="datax"><summary>${tr0('What is sent')}</summary><p>${tr0('Your answers, ratings and comments are always included: you typed them yourself. On top of them, the feedback includes what is ticked below. Untick anything you would rather not send.')}</p>` +
  SHARE.map(([k, t, d]) => `<label><input type="checkbox" data-k="${k}"${share[k] ? ' checked' : ''}><span><b>${tr0(t)}</b><br>${tr0(d)}</span></label>`).join('') +
  `<p>${tr0('Nothing in it identifies you: no name unless you typed one, no location, no contacts, no account. It stays on this phone until you send it. It goes to a Google form that only Marius reads; Google, which runs the form, sees the connection like any website does.')}</p></details>`;
const FORM_URL ='https://docs.google.com/forms/d/e/1FAIpQLSe9ZQCdSYjcBxS0gzLnL5TlWlsc8Cij8-atTA41cwp1nV-OCg/formResponse', FORM_FIELD = 'entry.1372316756';   // Marius's feedback form
function bindExport(m) {   // the send, copy and save buttons for the feedback, wherever they sit
  const sb = m.querySelector('#set-send');
  for (const c of m.querySelectorAll('.datax input')) c.onchange = () => { share[c.dataset.k] = c.checked ? 1 : 0; try { LS.setItem('eddy-share', JSON.stringify(share)); } catch (e) {} };
  if (sb) sb.onclick = async () => {
    const lab = sb.querySelector('span'); if (sb.dataset.busy) return; sb.dataset.busy = 1; lab.textContent = tr0('Sending…');
    saveStats(); const text = buildExport(m); lastExport = text;
    try { const id = new Date().toISOString(), n = Math.ceil(text.length / 25000);   // Google Forms silently dropped 45,000-character parts (70-83 KB encoded) and took 30,391 (49 KB): a long export goes in as several smaller responses
      for (let k = 0; k < n; k++) { sb.style.setProperty('--p', k / n * 100 + '%'); lab.textContent = tr0('Sending…') + (n > 1 ? ` ${k + 1}/${n}` : '');   // a long export takes several seconds: show it is not done yet, so nobody closes the menu
        await fetch(FORM_URL, { method: 'POST', mode: 'no-cors', body: new URLSearchParams({ [FORM_FIELD]: (n > 1 ? `[part ${k + 1}/${n} ${id}]\n` : '') + text.slice(k * 25000, (k + 1) * 25000) }) }); }   // the answer can't be read, but a network failure throws
      sb.style.setProperty('--p', '100%'); survey.sentAt = new Date().toISOString(); saveSurvey(); lab.textContent = tr0('Sent. Thank you!'); Snd.bell(4, .5); }
    catch (e) { sb.style.removeProperty('--p'); lab.textContent = tr0('Could not send. Please use one of the options below.'); const d = m.querySelector('.devx'); if (d) d.open = true; }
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
    ${dataBox()}<div class="set"><button id="set-send">${tr0('Send to Marius')}<span>${tr0('one tap, nothing else to do')}</span></button>
    <button id="fin-reset">${tr0('Reset everything')}<span>${tr0('play again from the start, as new')}</span></button></div>
    <details class="devx"><summary>${tr0('Only if sending did not work')}</summary><div class="set"><button id="set-file">${tr0('Save as a file')}<span>${tr0('to send by mail or chat')}</span></button><button id="set-export">${tr0('Copy my feedback')}<span>${tr0('then send it to Marius')}</span></button></div></details><textarea id="export" hidden readonly></textarea></div>`;
  m.hidden = false; m.scrollTop = 0; m.onclick = null; bindExport(m);
  const rb = m.querySelector('#fin-reset');
  rb.onclick = () => { if (!rb.dataset.armed) { rb.dataset.armed = 1; rb.innerHTML = tr0('Tap again to start over') + '<span>' + tr0('your feedback is kept') + '</span>'; return; } freshStart(true); };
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
  m.hidden = false; m.scrollTop = 0; m.onclick = null;
  for (const b of m.querySelectorAll('[data-c]')) b.onclick = () => { survey.finalePref = b.dataset.c; saveSurvey(); for (const x of m.querySelectorAll('[data-c]')) x.classList.toggle('on', x === b); };
  m.querySelector('.close').onclick = () => { survey.finaleWhy = m.querySelector('#f-why').value; saveSurvey(); m.hidden = true; m.innerHTML = ''; then(); };
}
function chooseControls(then) {   // after both schemes are known: which one to keep
  const m = $('menu');
  m.innerHTML = `<div class="mwrap"><h3>${tr0('Which controls do you want to keep?')}</h3>
    <div class="set choose"><button data-c="detailed"><b>${tr0('Detailed')}</b><span>${tr0('tap a tool, then the panel under it')}</span><i>✓</i></button><button data-c="quick"><b>${tr0('Quick')}</b><span>${tr0('drag the tool and its dot directly')}</span><i>✓</i></button></div>
    <p class="note">${tr0('You can change this any time: menu › Settings › Controls.')}</p><p class="note">${tr0('Why? (optional)')}</p><textarea id="c-why">${survey.ctrlWhy || ''}</textarea><button class="close">${tr0('Done')}</button></div>`;
  m.hidden = false; m.scrollTop = 0;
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
  const q = { sx, sy, start: p, moved: false, dn: performance.now() };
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
    if (hb) { sel = hb; hb.showP = 2; Snd.tick(4, .4); tutMark('sel'); q.mode = 'gate'; return; }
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
      sel = nt; flipCheck(nt); tutMark('place2'); if (placeRight(nt)) tutMark('place'); tutMark('tool'); q.mode = 'gate'; return; }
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
        if (t.type !== 'pump') t.ka = Math.atan2(p.y - t.y, p.x - t.x); else if (!t.alock) t.a = Math.atan2(p.y - t.y, p.x - t.x);
        q.aimed = true; if (t.lock) q.turned = true;
        const da = t.alock ? (p.x - t.x) * Math.cos(t.a) + (p.y - t.y) * Math.sin(t.a) : d;   // aim locked: only the finger's reach along the pump's line counts
        if (!t.lock) t.p = Math.round(Math.max(.3, Math.min(2, t.type !== 'pump' ? (d - RING0) / RING_K : (da - AIM0) / AIM_K)) * 20) / 20;   // 5% steps
        { const a = Math.atan2(p.y - t.y, p.x - t.x); if (t.tsA0 === undefined) t.tsA0 = a, t.tsP0 = t.p; t.tsTurn = Math.max(t.tsTurn || 0, Math.abs(Math.atan2(Math.sin(a - t.tsA0), Math.cos(a - t.tsA0)))); if (!t.lock) t.tsPow = Math.max(t.tsPow || 0, Math.abs(t.p - t.tsP0)); if (t.lock) t.tsLockTurn = Math.max(t.tsLockTurn || 0, Math.abs(Math.atan2(Math.sin(a - (t.tsLA0 ??= a)), Math.cos(a - t.tsLA0)))); if (t.alock) t.tsALPow = Math.max(t.tsALPow || 0, Math.abs(t.p - (t.tsALP0 ??= t.p))); }
        t.showP = 2;
        if (Math.abs(t.p - (t.pTick || 0)) > .09) { t.pTick = t.p; Snd.tick(Math.round(t.p * 3), .45); }
        else if (Math.abs(t.a - (t.aTick || 0)) > .4) { t.aTick = t.a; Snd.tick(3, .3); }
      }
    } else moveTool(t, { x: p.x + q.dx, y: p.y + q.dy });
  } else if (q.mode === 'swipe') {
    const dx = p.x - q.last.x, dy = p.y - q.last.y;
    if (zoneAt(p) === q.zone) {
      const tNow = performance.now(), dtv = Math.max(4, tNow - (q.lt || tNow - 16)) / 1000; q.lt = tNow;
      if (tune.swm !== 'classic') { const a = Math.min(1, dtv / .03); q.pv = [(q.pv ? q.pv[0] : 0) * (1 - a) + dx / dtv * a, (q.pv ? q.pv[1] : 0) * (1 - a) + dy / dtv * a]; q.pt = tNow; }   // the paddle's speed, smoothed over ~30 ms of finger events (paddle())
      else { const sp = Math.hypot(dx, dy) / dtv, f = Math.min(tune.swipe ?? 2, Math.max(tune.swmin ?? .15, sp / (tune.swfull ?? SWIPE_FULL)));   // fast flicks push up to 2x (the new solvers carry a push less far); a slow drag pushes less: the water under a slow finger would otherwise collect push after push and spin up far too much
        swipes.push({ x: p.x, y: p.y, dx: dx * f, dy: dy * f }); }
      q.out = false; if (q.pts && q.pts.length < 200) q.pts.push([q.sx, q.sy]);
      if (act && !done) { const w = q.w ??= [[r2(q.start.x), r2(q.start.y), r2(levelTime)]], e = w[w.length - 1]; if (Math.hypot(p.x - e[0], p.y - e[1]) > .05) w.push([r2(p.x), r2(p.y), r2(levelTime)]); }
      const mv = Math.hypot(dx, dy);
      q.dist += mv; q.total = (q.total || 0) + mv; lastStrokeT = performance.now();
      if (!q.seg) q.seg = { x: 0, y: 0, len: 0, back: 0 };   // scribbling back and forth: every turn-around after a real swipe starts a new one
      const sl = Math.hypot(q.seg.x, q.seg.y), along = sl > 1e-6 ? (dx * q.seg.x + dy * q.seg.y) / sl : 0;
      if (q.seg.len > .6 && along < -mv * .5) { q.seg.back += mv; if (q.seg.back > .25) { if (!done) { strokes++; markHint('stir'); } q.seg = { x: dx, y: dy, len: mv, back: 0 }; } }
      else { q.seg.x += dx; q.seg.y += dy; q.seg.len += mv; if (along > 0) q.seg.back = 0; }
      if (q.dist > 1.6) { q.dist = 0; Snd.whoosh(.6); }
    } else { zoneFlash = .4; zoneFlashZ = q.zone; q.out = true; q.pa = null; }   // outside its zone the paddle lifts out of the water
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
  if (q.w && q.w.length > 1 && act) act.ev.push({ t: q.w[0][2], s: q.w });
  if (q.mode === 'swipe' && (q.total || 0) > .6) {
    const cur = L.tut && L.tut.find(s => !tutDone.has(s.k)), lng = q.total > 5;
    if (cur && cur.k === 'swipe' && lng) flashNote('Too long: make a short swipe'); else if (cur && cur.k === 'long' && !lng) flashNote('Too short: swipe farther across');
    tutMark(lng ? 'long' : 'swipe'); if (CTRL_LAB) handNote(q); }
  if ((q.mode === 'ctl' && q.part === 'slider' && q.moved) || (q.mode === 'tool' && q.part === 'aim' && q.aimed && q.tool && !q.tool.lock)) strLinger = { tool: q.tool, until: performance.now() + 1100 };   // a quick drag must not lose the number
  if (q.mode === 'ctl' && q.moved && midHold && L.midStop) { const p = q.tool.p ?? 1, lo = L.midStop.lowMin || 0;   // the water goes on once the pull sits in the asked range
    if (p <= L.midStop.low + 1e-6 && p >= lo - 1e-6) { midHold = false; tutMark(L.midStop.step); Snd.bell(1, .5); } else if (p < lo) flashNote(tr0(`A bit more: between ${pc(lo)} and ${pc(L.midStop.low)}, or it can't pull the ink in.`), 3500); }
  if (q.mode === 'ctl' && q.moved && q.tool && L.name === 'c-stars' && !tutDone.has('place') && placeRight(q.tool, true)) tutMark('place');
  if (q.mode === 'ctl' && q.moved) { st0().edits++; if (q.part === 'move') flipCheck(q.tool); if (q.didPower) tutMark('power'); if (q.tool && (q.tool.p ?? 1) >= 1.95) tutMark('max'); if (q.didAim) tutMark('aim'); if (q.didMove) tutMark('move'); }
  if (q.mode === 'tool') {
    if (q.fresh) tutMark('qplace2'); if (q.fresh && q.aimed) tutMark('qplace');
    else if (q.part === 'aim' && q.aimed && !q.tool.alock) { const t = q.tool; if (t.lock) { if ((t.tsLockTurn || 0) > .35) tutMark('qturnL'); } else { tutMark('qturnU'); if ((t.tsTurn || 0) > .8 && (t.tsPow || 0) > .5) tutMark('qdot'); } }   // qdot: turned it and changed its strength, in one drag or several
    else if (q.part === 'aim' && q.aimed && (q.tool.tsALPow || 0) > .3) tutMark('qpowL');
    if (q.part === 'body' && q.moved && !q.removed) tutMark('qmove'); if (q.removed) tutMark('qhold'); }
  if (q.mode === 'tool' && q.moved && !q.fresh) st0().edits++;
  if (q.aimed) { aimDrags++; if (aimDrags >= 3) markHint('aim'); if (q.turned) markHint('turn'); if (aimDrags > 6) markHint('strength'); }
  if (q.snap && q.snap !== snapState()) { editMark = { t: levelTime, f: goals.map(g => g.fill || 0) }; undoStack.push(q.snap); if (undoStack.length > 40) undoStack.shift(); markHint('undo-tip'); }
  clearTimeout(q.lp);
  if (q.mode === 'ed') { edUp(q); return; }
  if (q.mode === 'tool' && !q.moved && !q.fresh && q.part === 'body' && !q.removed) {   // tap: lock or unlock the strength
    const t = q.tool; t.lock = !t.lock; t.showP = 1.8; if (t.lock) { delete t.alock; markHint('lock'); tutMark('qlock'); } else tutMark('qunlock'); Snd.tick(t.lock ? 7 : 3, .6);
    dropHint(t.lock ? 'Strength locked: dragging the dot only turns it. Tap again to unlock, long-press to pick it up.' : 'Unlocked.', true);
  }
  if (q.mode === 'tool' && !q.moved && !q.fresh && q.part === 'aim' && q.tool.type === 'pump' && performance.now() - q.dn < 300) {   // tap the dot: lock or unlock the aim (Marius, 7 Dec), the mirror of the strength lock
    const t = q.tool; t.alock = !t.alock; t.showP = 1.8; if (t.alock) { delete t.lock; tutMark('qalock'); } else { delete t.alock; tutMark('qaunlock'); } Snd.tick(t.alock ? 7 : 3, .6);
    dropHint(t.alock ? 'Aim locked: dragging the dot only changes the strength. Tap the dot again to unlock.' : 'Unlocked.', true);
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
const stuck = () => !(L.look || L.swirl || L.rimpick || L.choose) && (levelTime > 150 || st0().edits - edits0 >= 25);   // never in a level where you only pick something (look, ring style, controls)   // a long time or many changes in this level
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
const GOAL_ANIMS = { gfill: 6, gcolour: 7, gpie: 9, glinked: 14, sweak: 16, savg: 11, smix: 15, snow: 14, sswipe: 8 }, goalAnimS = {};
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
  const stripC = (x, y, w, h, P, v, icon, now) => {   // the star bar as it looks in play (bottom left there): rating/most for three, then the zones; with now, the ⚡ pointer above it (tools)
    const P2 = Math.round(P * 1.5), max = P * 2, Zf = q => q <= P ? 0 : q <= P2 ? 1 : 2, zone = Zf(v), C = ['159,230,168', '255,192,112', '255,138,138'];
    ctx.save(); ctx.textBaseline = 'middle'; ctx.textAlign = 'left'; ctx.font = '600 13px Outfit, sans-serif'; ctx.fillStyle = v === null ? 'rgba(232,236,246,.45)' : `rgb(${C[zone]})`;
    const a = now === undefined ? icon + ' ' + v : v ?? '–'; ctx.fillText(a, x, y + h / 2); const aw = ctx.measureText(a).width; ctx.globalAlpha = .5; ctx.fillText('/' + P, x + aw, y + h / 2); ctx.globalAlpha = 1;
    const sx = x + 62, sw = w - 62, r = h / 2, X = q => sx + sw * Math.min(1, q / max), pill = () => { ctx.beginPath(); ctx.arc(sx + r, y + r, r, Math.PI / 2, Math.PI * 1.5); ctx.arc(sx + sw - r, y + r, r, -Math.PI / 2, Math.PI / 2); ctx.closePath(); };
    ctx.save(); pill(); ctx.clip();
    [[sx, X(P), 0], [X(P), X(P2), 1], [X(P2), sx + sw, 2]].forEach(([a, b, i]) => { ctx.fillStyle = `rgba(${C[i]},.075)`; ctx.fillRect(a, y, b - a, h); });
    if (v > 0) { const fx = X(v), g = ctx.createLinearGradient(sx, 0, fx, 0); g.addColorStop(0, `rgba(${C[zone]},.10)`); g.addColorStop(1, `rgba(${C[zone]},.38)`); ctx.fillStyle = g; ctx.fillRect(sx, y, fx - sx, h); ctx.fillStyle = `rgba(${C[zone]},.9)`; ctx.fillRect(fx - 1.6, y, 1.6, h); }
    ctx.fillStyle = 'rgba(255,255,255,.10)'; ctx.fillRect(X(P), y, 1, h); ctx.fillRect(X(P2), y, 1, h);
    ctx.restore(); pill(); ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.textAlign = 'center'; ctx.font = '9px Outfit, sans-serif';
    [[sx, X(P), '★★★'], [X(P), X(P2), '★★'], [X(P2), sx + sw, '★']].forEach(([a, b, st], i) => { ctx.fillStyle = i === zone && v !== null ? '#ffd77a' : 'rgba(255,215,122,.38)'; ctx.fillText(st, (a + b) / 2, y + h / 2 + 1); });
    if (now !== undefined) { const px = X(now); ctx.fillStyle = `rgb(${C[Zf(now)]})`; ctx.shadowColor = '#000'; ctx.shadowBlur = 3;
      ctx.beginPath(); ctx.moveTo(px - 6, y - 10); ctx.lineTo(px + 6, y - 10); ctx.lineTo(px, y - 2); ctx.fill(); ctx.fillRect(px - 1.1, y - 3, 2.2, h + 5); }
    ctx.restore(); };
  const meterM = (x, y, w, sc, nowP, par) => stripC(x, y - 12, w + 12, 22, pc(par), sc === null ? null : pc(sc), '⚡', pc(nowP));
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
  if (kind === 'sweak' || kind === 'savg' || kind === 'smix' || kind === 'snow') {   // stars: power counts only while the ring fills, as an average; a weaker drain scores lower; snow: the pointer follows the slider at once, the number only slowly
    const sx = 22, sy = 34, rx = W * .42, ry = 34, dx = W - 74, dy = 34, half = kind === 'sweak' ? per / 2 : per, tt = t % half, run = Math.floor(t / half);
    if (!S.g || S.run !== run) S.g = Object.assign(ring({ fill: 0, inks: [0], frac: [1, 0, 0], r: .9 }), { w: 0, n: 0, front: 0, ph: 0 }), S.run = run;
    const g = S.g;
    const p = kind === 'sweak' ? (run === 0 ? 2 : (tt < .8 ? 2 : 2 - 1.3 * seg(tt, .8, 1.6)))   // first run at full pull, second run turned down
      : kind === 'savg' ? (g.front < .75 ? 2 : 2 - 1.3 * seg(g.front, .75, 1))   // full while the ink travels, turned down as it arrives
      : kind === 'snow' ? 1.1 + .8 * Math.sin(t * 1.3)
      : (g.fill < .45 ? .6 : .6 + 1.4 * seg(g.fill, .45, .6));   // gentle, then turned up halfway through the filling
    const spd = .25 + .35 * p; g.ph += dt * spd; g.front = Math.min(1, g.front + dt * spd * .4);
    const filling = g.front >= 1 && g.fill < 1;
    if (filling) { const d = .16 * dt; g.fill = Math.min(1, g.fill + d); g.w += d * p; g.n += d; } g.tot = filling ? .3 : 0; g.glow += ((filling ? .7 : 0) - g.glow) * .2;
    ctx.save(); ctx.fillStyle = inkCss(0, .9); ctx.beginPath(); ctx.arc(sx, sy, 5, 0, 6.283); ctx.fill(); ctx.restore();
    stream(sx + 6, sy, rx - 16, ry, 0, g.fill < 1 ? 1 : 0, g.ph, g.front); stream(rx + 16, ry, dx - 14, dy, 0, filling ? .35 : 0, g.ph);
    drawGoalAt(g, rx, ry, 18, 20, T); drawDrainAt(dx, dy, p, 24, T, false); const pg = panelGeoAt(dx, dy, 24, W, H); drawPanelShape(pg, p);
    const sc = g.n > .02 ? g.w / g.n : null; meterM(10, 92, 120, sc, p, parL);
    const knob = pg.s0 + (pg.s1 - pg.s0) * p / 2, moving = kind === 'sweak' ? run === 1 && tt > .5 && tt < 1.9 : kind === 'savg' ? g.front > .65 && g.front < 1 : kind === 'snow' ? g.fill < 1 : g.fill > .38 && g.fill < .66;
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
const TOOL_ANIMS = new Set(['sswipe', 'gfill', 'gcolour', 'gpie', 'glinked', 'sweak', 'savg', 'smix', 'snow', 'place', 'strength', 'move', 'hold', 'qlock', 'qalock', 'dplace', 'dpower', 'daim', 'dmove', 'dbin', 'dpull', 'ddmove']);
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
  if (kind === 'qalock') {   // tap the dot: the aim locks (gold ring round the dot); dragging the dot then only changes the strength
    const t = T % 5, alock = t > .8, p = t < 1.6 ? 1 : 1 + .8 * Math.sin(seg(t, 1.8, 4.2) * 6.283), x = 90, y = 85, [hx, hy] = dotAt(x, y, .4, p);
    drawPumpQ(x, y, .4, p, u, T, hx, hy, false, 1, alock);
    return [hx, hy, t > .3 && t < 4.4 ? 1 : 0, (t > .5 && t < .9) || (t > 1.5 && t < 4.4) ? 1 : 0];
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
  el.querySelector('.tx').innerHTML = `<p>${st.text}</p>` + (st.foot ? `<p translate="no" style="opacity:.6">${st.foot}</p>` : '');
  animRun++; if (st.anim) { const cv = document.createElement('canvas'); cv.className = 'anim'; el.querySelector('.tx').appendChild(cv); requestAnimationFrame(() => playAnim(cv, st.anim)); }
  el.querySelector('.n').textContent = spotQ.length > 1 ? `${spotI + 1}/${spotQ.length}` : '';
  el.querySelector('.go').textContent = st.go || (spotI < spotQ.length - 1 ? 'Next' : 'Got it');
  el.querySelector('.card').classList.toggle('stack', !!st.stack);
  el.querySelector('.skip').textContent = st.skip || 'Skip';
  const noSkip = !(st.skip || spotQ.length - spotI > 1);
  el.querySelector('.skip').style.visibility = noSkip ? 'hidden' : '';
  el.querySelector('.skip').style.display = noSkip && st.stack ? 'none' : '';   // a stacked card's hidden skip would leave an empty row under the button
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
let lookAfter = false, lookOnly = false;   // lookOnly: the look window shows just the swirls row (the swirls lesson)
function startSpot(steps) { spotQ = steps; spotI = 0; const only = lookAfter === 'swirl'; spotAfter = lookAfter ? () => { lookOnly = only; $('lookp').hidden = false; $('lookb').classList.add('on'); renderLookPanel(); } : L.rimpick ? openRim : steps.helpAfter ? openHelp : null; lookAfter = false; if (steps.length) { Snd.tick(4, .5); showSpot(); if (spotOn && simReady) drawUI(simTime); } }   // redraw once so no hint bubble is frozen under the card
$('spot').querySelector('.go').onclick = e => { e.stopPropagation(); Snd.tick(4, .5); const st = spotQ[spotI]; if (st && st.onGo) { spotI = spotQ.length; showSpot(); st.onGo(); return; } if (st && st.pick) st.pick(); spotI++; showSpot(); };   // pick: a choice that lets the cards after it go on
$('spot').querySelector('.skip').onclick = e => { e.stopPropagation(); const st = spotQ[spotI]; if (st && st.no) { st.no(); spotI++; showSpot(); return; }   // no: a choice whose "no" lets the cards after it go on
  spotI = spotQ.length; showSpot(); if (st && st.onSkip) st.onSkip(); };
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
function roundNotice() {   // after an update (Marius, 6 Dec): a new minor version breaks saves, so returning players start over; a new patch keeps them and asks once whether to start over anyway
  if (!window.EDDY_LAB) return null;
  let r = null; try { r = LS.getItem('eddy-ver'); } catch (e) {}
  const mark = () => { try { LS.setItem('eddy-ver', VERSION); } catch (e) {} }, reset = () => { $('spot').hidden = true; spotOn = false; freshStart(); };
  if (r && verCmp(VERSION, r) <= 0) return null;   // an older copy (a stale cache, or offline) never asks, and never counts as seen
  if (!RETURNING) { mark(); return null; }   // new players just start
  // counted as seen only once answered: a level loading twice at start (the app's first resize) must not swallow the card
  if (!r || verCmp(VER_MINOR, r.split('.').slice(0, 2).join('.')) > 0) return { title: 'Eddy was updated', stack: true, foot: 'Version ' + VERSION, go: 'Start the new version', onGo: reset,   // saves from 0.5.92 stored no version; the text says what is new since then
    text: '<b>Me:</b> Oh I want to fix this ink water thing real quick.<br><b>Claude:</b></p><p><img src="maneuver.gif" alt="" style="display:block;width:75%;margin:0 auto;border-radius:8px"></p>' +   // the meme sits next to the page on gh-pages (lab/ and lab/dev/), not inlined: 1.4 MB
      '<p><b>New:</b> more realistic water, better swiping, nicer graphics with a colour picker, smoother on slow phones, magical swirls, an easier tutorial, English or German, a settings page, one-tap feedback where you choose what is sent.</p>' +
      '<p>There is also a website now about how Eddy is made: <a href="https://mariusklug.github.io/eddy/" target="_blank" rel="noopener">mariusklug.github.io/eddy</a></p>' +   // absolute: the card shows on lab/ and lab/dev/
      '<p>Too much changed to keep your progress, so you start again from the first lesson.' };
  return { title: 'Eddy was updated', stack: true, foot: 'Version ' + VERSION, text: 'There is a new version. Start over to see all of it from the first lesson, or keep your progress and carry on.',
    go: 'Yes, reset, I want to see the full new version', skip: 'No, I want to keep my progress and continue', onGo: reset, onSkip: () => { mark(); markSeen('welcome'); maybeTeach(); } };
}
let parOn = false, parThen = null, parFirst = false, parShown = '', parAt = 0;
function parCardWanted() { return L.par !== undefined && !L.nopar && !ED && !!$('pw'); }
function showPar() {   // the level announces its stars: a dark card with the star bar and the numbers for each zone; a tap starts the level
  let el = $('parcard');
  if (!el) { el = document.createElement('div'); el.id = 'parcard'; document.body.appendChild(el); el.onpointerdown = e => { e.preventDefault(); e.stopPropagation(); if (!parFirst && !el.classList.contains('wait') && performance.now() - parAt > 500) hidePar(); }; }   // a tap still meant for the screen before (a rating, next) does not close it unseen
  const C = CHAPTERS[L.ch], lab = starRanges(), { P, P2, max } = starCuts(), c = [P / 2, (P + P2) / 2, (P2 + max) / 2].map(q => Math.min(100, q / max * 100));
  el.innerHTML = `<div class="pc"><div class="ch">${tr0(C.name)} ${L.k + 1}</div><div class="tt">${tr0(L.title || L.name)}</div>` + stripHTML(null, true, 'parS') +
    `<div class="lb">${lab.map((t, i) => `<span style="left:${c[i]}%">${t}</span>`).join('')}</div>` + (relaxedCap() ? `<div class="ez">${tr0('Easy mix: one star at most.')}</div>` : '') + `<div class="go">${tr0('tap to start')}</div></div>`;
  el.hidden = false; requestAnimationFrame(() => el.classList.add('on')); parOn = true; parShown = L.name; parAt = performance.now();
  el.classList.remove('wait', 'ran');
  if (speedPref === 'on') { const lv = L; el.classList.add('wait'); setTimeout(() => Promise.resolve(parOn && L === lv && measureCost(true)).finally(() => { if (L === lv) el.classList.replace('wait', 'ran'); }), 150); }   // the water is held under the card, so the test runs there (~.9 s), and "tap to start" waits for it; 150 ms lets the card's first frames pass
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
    startSpot([{ el: 'pw', title: 'While you play', text: sw ? 'The same bar sits here and fills with every swipe. The number is <b>your count</b>, and after the slash the most for three stars. Stay in the green.' : 'The same bar sits here. The number is <b>your score</b>, the average power while ink fills the ring, and after the slash the most for three stars. The <b>pointer</b> shows the power right now. Stay in the green.' }]);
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
  if (window.EDDY_LAB && !seen.has('welcome')) q.push(GAME ? { title: 'Welcome to Eddy', text: 'Guide ink through water with your hands, drains and pumps. Short lessons first, each followed by a few levels to play; after them the game goes on, chapter by chapter.' } : CTRL_LAB ? { title: 'Hello!', text: 'This is a test of Eddy, a fluid dynamics game. It\'s only the start, I\'m interested in your feedback on the different mechanics and the general feeling to see what should be the focus of a real game. It contains short levels with instructions and a few levels to play, about half an hour in total. At the end or whenever you want in between, please send me your feedback (menu › Feedback).</p><p>Thank you for checking it out :)</p><p><a href="https://mariusklug.github.io/eddy/" target="_blank" rel="noopener">More about Eddy and how it is made</a>' } : { title: WELCOME[0][0], text: WELCOME[0][1] });   // the Lab opens with a thank-you and what this test is
  { let l = 'none'; try { l = localStorage.getItem('eddy-lang'); } catch (e) {}
    const again = ['welcome', 'spot:' + L.name, 'spot:hold'].filter(k => !seen.has(k));   // Deutsch reloads: these cards come back in German instead of being lost
    if (CTRL_LAB && typeof LANG !== 'undefined' && l === null) q.push({ title: 'Language · Sprache', stack: true, text: 'Play in English or German? You can change it anytime in the menu under Settings.</p><p>Auf Englisch oder Deutsch spielen? Du kannst es jederzeit im Menü unter Einstellungen ändern.', go: 'English', skip: 'Deutsch',
      pick: () => { try { localStorage.setItem('eddy-lang', 'en'); } catch (e) {} },
      onSkip: () => { for (const k of again) seen.delete(k); try { LS.setItem('eddy-seen', JSON.stringify([...seen])); } catch (e) {} setLang('de'); } }); }   // no language until picked; shown while English, so it needs no German entries
  if (CTRL_LAB && speedPref === null) q.push({ title: 'Speed test', stack: true, text: 'While a level loads, Eddy can test for up to a second how fast your phone runs the water, under the level\'s start card. That helps Marius make the game run smoothly on every phone. It measures only the phone, nothing about you.</p><p>You can change this anytime in Settings. The Feedback page lists everything that would be sent, and you can untick parts of it.',
    go: 'Yes, test', skip: 'No, thanks', pick: () => setSpeed(true), no: () => setSpeed(false) });   // asked before any test runs (Marius, 10 Dec: informed consent)
  if (window.EDDY_LAB && !CTRL_LAB && !seen.has('intro2')) q.push(...INTRO);
  const lp = window.EDDY_LAB && (CTRL_LAB ? !!L.look : !seen.has('lookpick') || L.name === 'Your Look'); if (lp) q.push(CTRL_LAB ? { el: 'lookb', title: 'Your look', text: 'Set the look you like best: a colour for each ink, contrast and style. It is saved and sent along with your feedback.' } : SPOT['Your Look'][0]);
  if (L.swirl) q.push({ title: 'Your swirls', text: 'The water can swirl in two ways. <b>Realistic</b> behaves like real water. <b>Magical</b> lets bigger swirls grow and hold the ink longer. Swipe the water and try both, then keep the one you like. The look button changes it anytime.' });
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
    if (L.swirl) lookAfter = 'swirl';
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
  const m = $('menu'); m.hidden = false; m.scrollTop = 0;
  m.innerHTML = `<div class="mwrap"><h3>Share "${l.name}"</h3><p class="note">The code is copied. Anyone can paste it under Your levels → Import.</p>
    <textarea readonly>${code}</textarea><button class="close">Close</button></div>`;
  m.querySelector('textarea').onclick = e => e.target.select();
  m.querySelector('.close').onclick = () => { m.hidden = true; };
}
function importLevel() {
  const m = $('menu'); m.hidden = false; m.scrollTop = 0;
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
const TQ = gl.getExtension('EXT_disjoint_timer_query_webgl2');   // graphics time without stalling; Firefox and Safari lack it
let tqOpen = [], pGW = 0, pGR = 0, pCW = 0, pCR = 0, pNW = 0, pCF = 0, pGN = 0, pGF = 0;
function tqRun(k, f, n) {
  const q = TQ && perfOn && tqOpen.length < 16 ? gl.createQuery() : null;
  if (q) gl.beginQuery(TQ.TIME_ELAPSED_EXT, q);
  const t = performance.now(); f(); const c = performance.now() - t;
  if (k) pCR += c; else pCW += c;
  if (q) { gl.endQuery(TQ.TIME_ELAPSED_EXT); tqOpen.push([q, k, n]); }
}
function tqPoll() {   // results arrive frames later: each carries its own step count, so time and count always come from the same frames
  if (!tqOpen.length) return;
  const bad = gl.getParameter(TQ.GPU_DISJOINT_EXT);
  tqOpen = tqOpen.filter(([q, k, n]) => { if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return true;
    if (!bad) { const g = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; if (k) { pGR += g; pGF++; } else { pGW += g; pGN += n; } } gl.deleteQuery(q); return false; });
}
let measHist = [], measBusy = 0, measRef = null, measScale = false;
/*TEST*/inkTest.setMeas = h => { measHist = h; showMeas(); }; inkTest.measure = (quick, rounds) => { tune.mr = rounds; return measureCost(quick).then(() => quick ? st0().qm : measHist); };/*/TEST*/
const measBtns = () => [['wp-meas', 'measure'], ['mp-again', 'measure again']].forEach(([id, t]) => { const b = $(id); if (b) b.textContent = measBusy ? `measuring ${measBusy} of ${tune.mr || 20}` : t; });
async function measureCost(quick) {   // the performance window's "measure": each part of the step, the picture, the whole step and a fixed test drawing, each 20 times back to back between two waits for the graphics chip, in rounds (20 by default) one frame apart, averaged; the game is put back after each round
  // quick: the level-start speed test under the start card (at most ~1 s): only the test drawing, the whole step and the picture, 10 times in up to 3 rounds, on a stirred plume (the board is calm there, and calm water makes the ink carry cheap); given up when the level changes
  if (measBusy) return;
  const t0 = performance.now();
  if (!measRef) { measRef = [fbo(1024, 1024, FMT.rgba, gl.HALF_FLOAT, gl.NEAREST), fbo(1024, 1024, FMT.rgba, gl.HALF_FLOAT, gl.NEAREST)]; allTargets = allTargets.filter(o => !measRef.includes(o)); }   // kept across level rebuilds
  const N = quick ? 10 : 20, R = quick ? 3 : tune.mr || 20, time = f => { perfSync(); const t = performance.now(); for (let i = 0; i < N; i++) f(); perfSync(); return (performance.now() - t) / N; };
  const segs = MEAS_SEG.map(s => s[0]).filter(k => k !== 'src' && k !== 'pic' && k !== 'glow'), fn = { wait: () => {}, src: applyForces, pic: () => render(simTime), glow: bloom, all: () => { applyForces(); step(CFG.DT); },
    ref: () => { P.mref.bind(); gl.uniform1i(P.mref.u.uT, measRef[0].attach(0)); blit(measRef[1]); } };
  const warm = () => { const t = performance.now(); while (performance.now() - t < 300) { for (let i = 0; i < 3; i++) fn.ref(); perfSync(); } };   // phones set the clock by the recent load: 0.3 s of full load first (1 s did not help the speed test: the S24+ chip test stayed at 1.24 ms against 0.68 in a manual measure, and most tests were cut off by the tap, 10 Dec), so every round runs at the fastest clock the chip is allowed, whatever the settings (heat lowers that); the rounds follow without a pause, so the load never drops
  const run = k => { measPart = fn[k] ? null : k; const t = time(fn[k] || (() => step(CFG.DT))); measPart = null; return t; };
  const K = quick ? ['wait', 'ref', 'all', 'pic'] : ['wait', 'ref', 'src', ...segs, 'pic', 'glow', 'all'], T = {}, isub = tune.isub ?? 1, cv = gl.canvas;
  const m = { name: L.title || L.name, isub, set: [L.title || L.name, `${vel.w} cells`, `${CFG.PRESSURE_IT} passes`, `${dye.w}x${dye.h} ink`, `${dye.w / vel.w} px/cell`, `${isub} substep${isub > 1 ? 's' : ''}`, `unsqueeze ${MAC_N()}`, `swirl mix ${tune.tmix ?? mixDef}`, `colour mix ${inkSpreadN()}`,
    vcsOn() ? `wiggles skipped ${tune.vsz || 1}×` : 'wiggles boosted', `glow ${Math.round(CFG.BLOOM_F * 100)}%`, `dots ${partsOn() ? 'on' : 'off'}`, `${cv.width}x${cv.height} px`, `discard ${tune.inv ? 'on' : 'off'}`, `${R} rounds`], batt: battStr() };   // the settings that change the cost; the history labels each entry by the ones that differ
  // a part run alone ~1000 times wrecks the game: the ink carry on one frozen flow without unsqueeze or fading piled ink white at a spinner's rim (S24+, 8 Dec), sources alone pile it and use up finite sources. Each round puts it all back.
  const held = [dye, vel, press, parts].filter(Boolean), snap = held.map(d => fbo(d.w, d.h, ...d.read.args)); let used;
  const copy = (a, b) => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, a.fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b.fbo); gl.blitFramebuffer(0, 0, a.w, a.h, 0, 0, b.w, b.h, gl.COLOR_BUFFER_BIT, gl.NEAREST); };
  const clean = (f, from) => { held.forEach((d, i) => copy(d.read, snap[i])); used = new Map(srcUsed); if (from) held.forEach((d, i) => copy(from[i], d.read)); f(); held.forEach((d, i) => copy(snap[i], d.read)); srcUsed.clear(); used.forEach((v, k) => srcUsed.set(k, v)); };
  const stir = quick && held.map(d => fbo(d.w, d.h, ...d.read.args));   // quick: a disc stirs a circle round the first source through fresh ink for up to 30 steps, ~22 world/s like a swipe; this is also the warm-up. The rounds start from it and the board shows the real level again between them
  const plume = () => { const s = L.src.find(s => !s.portal), cx = s ? s.x : VW / 2, cy = s ? s.y : H / 2, c = [0, 0, 0], v = 1.5 * .25 / CFG.DT; c[s ? srcInk(s) : 0] = CFG.SRC_EMIT * CFG.DT * 3;
    for (let i = 0; i < 30 && performance.now() - t0 < 450; i++) { const a = i * .25, x = cx + 1.5 * Math.cos(a), y = cy + 1.5 * Math.sin(a); force(x, y, .5, -Math.sin(a) * v, Math.cos(a) * v, .5); splatDye(x, y, .4, c); fn.all(); if (i % 3 === 2) perfSync(); }
    /*TEST*/if (inkTest.onStir) inkTest.onStir();/*/TEST*/held.forEach((d, i) => copy(d.read, stir[i])); };
  measBusy = 1; clean(quick ? plume : () => { run('all'); warm(); });
  for (let r = 0; r < R; r++) {   // spread over several seconds, so one burst of a changing graphics clock (phones) is only 1/R of the result
    if (quick && (!parOn || dye !== held[0] || r && performance.now() - t0 > 700)) break;   // the level changed, or another round would pass 1 s
    measBusy = r + 1; if (!quick) measBtns(); clean(() => { for (const k of K) (T[k] ||= []).push(run(k)); }, stir);   // each part alone, not as a difference of two runs: the S24+ gave differences from -0.2 to +1.9 ms for the same part, since its graphics clock changes within a second
    await new Promise(f => requestAnimationFrame(f));   // one frame, so the label updates and the page stays alive
  }
  const tmp = [...snap, ...(stir || [])]; for (const o of tmp) { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); } allTargets = allTargets.filter(o => !tmp.includes(o));
  if (quick && !T.all) { measBusy = 0; perfT = perfN = 0; return; }
  const net = k => T[k].map((v, r) => Math.max(0, v - T.wait[r])), mean = a => a.reduce((s, v) => s + v, 0) / a.length;   // minus the wait for the readback itself, spread over 20
  for (const k of K.slice(1)) m[k] = mean(net(k));
  for (const [k, off] of [['unsq', !MAC_N()], ['mix', !(tune.tmix ?? mixDef)], ['cmix', !inkSpreadN()], ['dots', !partsOn()]]) if (off) m[k] = null;
  const F = fpsCap || screenHz; m.step = ['src', ...segs].reduce((s, k) => s + (m[k] ?? 0), 0); m.spf = stepHz / F; m.budget = 1000 / F; m.frame = m.all * m.spf + m.pic;   // the whole step, not the parts' sum: each part timed alone pays its own start and drain, which added 17 to 19% on the S24+
  const pic = net('pic'), fr = net('all').map((v, r) => v * m.spf + pic[r]), fm = mean(fr); m.sd = Math.sqrt(mean(fr.map(v => (v - fm) ** 2)));   // whole frames, round by round
  if (quick) { const S = st0(), f2 = v => v.toFixed(2);
    (S.qm = (S.qm || []).slice(-7)).push(`${new Date().toTimeString().slice(0, 5)} ${f2(m.frame)} ms/frame (step ${f2(m.all)}, picture ${f2(m.pic)}, chip test ${f2(m.ref)}${T.all.length < R ? `, ${T.all.length} of ${R} rounds` : ''}), ${wqName()}${BATT ? ', ' + battStr() : ''}`);
    saveStats(); measBusy = 0; perfT = perfN = 0; return; }
  measBusy = 0; perfT = perfN = 0; measHist = [...measHist, m].slice(-16); showMeas(); measBtns();   // the stalls must not count as a slow phone
}
function perfSync() {   // wait until the graphics chip has finished everything queued so far (reading back one pixel forces that)
  if (!perfSync.fb) { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    perfSync.fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, perfSync.fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); perfSync.px = new Uint8Array(4); }
  gl.bindFramebuffer(gl.FRAMEBUFFER, perfSync.fb); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, perfSync.px);
}
function simStep() {
  applyForces();
  step(CFG.DT);
  simTime += CFG.DT; levelTime += CFG.DT; stepCount++;
  if (L.goals && !window.__eddyPause) st0().time += CFG.DT;
  measureAcc += CFG.DT;
  for (const s of L.src) if (s.cyc) {        // chime when a source changes colour
    const ink = srcInk(s);
    if (lastInk.has(s) && lastInk.get(s) !== ink) Snd.shift(ink * 2 + 1, .8);   // not a bell: bells are the rings' sound (Marius)
    lastInk.set(s, ink);
  }
  if (curveT && curveT.mode && stepCount % 30 === 0) {   // only while the numbers or the panel are open (each readback makes the processor wait for the graphics chip); the per-pixel histogram only with the full panel
    const t = dye.read, bw = Math.ceil(t.w / 16), bh = Math.ceil(t.h / 16);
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
  /*TEST*/if (inkTest.on && stepCount % 20 === 0) { inkTest.steps = stepCount; inkTest.res = dye.read.w + "x" + CFG.SIM + "/" + CFG.PRESSURE_IT; inkTest.L = L; inkTest.cfg = CFG; window.inkTest = inkTest; const v = inkTotal(), e = $('it-num'); if (e) e.textContent = 'ink on board: ' + v.toFixed(2) + ' max ' + inkTest.max.toFixed(2); }/*/TEST*/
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
      if (L.tut && strokes <= L.par && L.tut.some(s => s.k === 'more') && !tutDone.has('more')) g.fill = Math.min(g.fill, .9);   // "more than par swipes" first: filled with 4, the steps broke (Marius, 8 Dec)
      if (L.showcase) g.fill = Math.min(g.fill, .9);   // a showcase never finishes: its rings stay on show   // a lesson ring waits for the earlier steps before it can finish
      if (g.fill > f0) { anyFill = true; lastFillT = levelTime; }
      if (L.hold) {   // pools must all be full at the same moment; a full pool keeps leaking until then
        if (L.tut && !tutPre() && goals.some(o => o !== g && o.full)) g.fill = Math.min(g.fill, .9);   // a lesson: one ring full first, so its leaking shows
        if (g.fill >= 1) { g.fill = 1; if (!g.full) { g.full = true; g.bloom = 1.2; Snd.bell(3 + goals.indexOf(g), .45); } }
        else if (g.fill < .9) g.full = false;
        if (goals.every(q => q.full) && allLit() && (!L.tut || tutPre())) { for (const q of goals) { q.done = true; q.fill = 1; q.bloom = 2.2; keepMix(q); } [0, 2, 4].forEach((n, k) => Snd.pluck(n + 2, .7, k * .14)); if (L.tut) tutMark('fill'); else complete(); }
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
let rafLast = 0, rafIv = 16.7, refreshN = 0, hzN = 0, hzLast = 0, hzS = [], perfSteps0 = 0, nextFrameT = 0, last = performance.now(), acc = 0, perfT = 0, perfN = 0, perfH = 0, pendingTier = null;
function applyTier(t, keep) { tierSettings(t); resize(); if (keep && dye) resizeDyeKeep(); else { buildSim(); clearSim(); } }
function allAuto() {   // back to square 1 like a first launch (Marius, 6 Dec): the auto switcher's step-downs are forgotten too
  tune = { fps: null, steps: null, grid: null, passes: null }; qPref = physPref = 'auto'; autoTier = 0; inkBudget = INK_TOP; probe = fpsProbe = null; probed = 0; failN = {}; goodT = 0; fpsBlind = false;
  try { LS.setItem('eddy-tune', '{}'); LS.setItem('eddy-q', 'auto'); LS.setItem('eddy-q-auto', 0); LS.setItem('eddy-qm', 'auto'); LS.setItem('eddy-qb', INK_TOP); } catch (e) {}
  perfT = perfN = perfBad = 0; skipW = false; pendingTier = null; physSettings(pickPhys()); applyTier(0, true); applyTune();
}
function loop(now) {
  rafN++; const lt = performance.now();
  if (hzN < 90 && !forcedHz) { const d = now - hzLast; hzLast = now; if (d > 4 && d < 40) hzS.push(d); if (++hzN === 90 && hzS.length > 30) { hzS.sort((a, b) => a - b); const m = 1000 / hzS[Math.floor(hzS.length * .15)]; /* the fast end: a slow phone drawing every other refresh must not pass for a 30 Hz screen */ screenHz = [30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165].reduce((b, v) => Math.abs(v - m) < Math.abs(b - m) ? v : b, 60); setStepHz(); } }
  if (!simReady || gl.isContextLost()) { requestAnimationFrame(loop); return; }   // nothing to draw yet: keep the loop alive
  { const d = now - rafLast; rafLast = now; if (d > 3 && d < 60) rafIv += (d - rafIv) * (d < rafIv * 1.5 ? .1 : .01); }   // missed frames barely move it, a real rate change still does   // live refresh interval: phones with a variable rate change it while you touch
  if (fpsCap && 1000 / fpsCap > rafIv * 1.25) {   // cap below the live refresh rate: draw on a schedule, with half a refresh of slack so no frame is ever missed by a hair
    const step = 1000 / fpsCap;
    if (now < nextFrameT - rafIv * .5) { requestAnimationFrame(loop); return; }
    nextFrameT = now - nextFrameT > step ? now + step : nextFrameT + step;
  }
  const real = Math.min((now - last) / 1000, .1); last = now;
  if (real < .1 && !document.hidden) { const k = lookInk.map(h => Math.round(h)).join('+'); lookTime[k] = (lookTime[k] || 0) + real; lookTime[lookSoft ? 'soft' : 'bright'] = (lookTime[lookSoft ? 'soft' : 'bright'] || 0) + real; }
  if (physPref === 'auto' && !measBusy && !(tune.fps !== null || tune.steps) &&!waterHeld() && levelTime > 2 && $('menu').hidden && !document.hidden) {   // a card on screen pauses the water: not a slow phone
    const wqLog = s => { const S = st0(); (S.wq = (S.wq || []).slice(-11)).push(`${Math.round(levelTime)}s ${s}${BATT ? ' (' + battStr() + ')' : ''}`); };   // the feedback shows whether and when auto lowered the water detail (Marius, 8 Dec: struggled on Long Way Down, never saw a step down)
    const target = Math.min(fpsCap || screenHz, 60);
    if (!perfN) perfH = 0; perfT += real; perfN++; if (real > 1.4 / target) perfH++;   // a hitch: a frame that missed its refresh, as in the feedback's hitch count
    if (perfT > 2.5) {
      const fps = perfN / perfT, sps = (stepCount - perfSteps0) / perfT, hit = perfH / perfN;
      const behind = sps < stepHz * .92, slow = !fpsBlind && (fps < target * .85 || hit > .08);   // water in slow motion / frames below target or stuttering (Marius, 8 Dec, Long Way Down: 56 fps on average, 11 to 13% of frames hitching, smooth levels 0 to 1.5%)
      const sk = sizeKey(), dims = p => { const d = simDims(p); return [d.dyeW, d.simW, rateK(p)] + ''; };
      const top = topPhys(), next = d => { for (let p = phys + d; p >= top && p < PHYS.length; p += d) if (dims(p) !== dims(phys)) return p; return -1; };   // skip steps that run the same here (the screen cap can merge px steps)
      const go = (p, why) => {
        if (p > phys && probed === 1) { probed = 2; failN[sk] = (failN[sk] || 0) + 1; }
        const was = wqName(); inkBudget = stepCost(p); applyPhys(p); wqLog(`${was} to ${wqName()}, ${why}`); goodT = perfBad = 0; skipW = true; };
      const why = behind ? `water ${Math.round(sps)}/${stepHz} steps/s` : `${Math.round(fps)}/${target} fps, ${Math.round(hit * 100)}% hitches`;
      if (skipW) skipW = false;   // the window after a switch holds the switch's own stall
      else if (fpsProbe) { if (fps < fpsProbe.fps * 1.1 && hit > fpsProbe.hit * .5) { go(fpsProbe.p, `fps ${Math.round(fps)} did not rise`); fpsBlind = true; } fpsProbe = null; }   // if less detail did not raise the fps, the screen sets them (battery saver, a capped or lowered refresh), so fps stop counting this session
      else if (probe !== null) { if (behind || slow) go(probe, 'step up failed, ' + why); probe = null; }   // a step up gets one window
      else {
        perfBad = behind || slow ? perfBad + 1 : 0; goodT = perfBad ? 0 : goodT + perfT;
        const p = perfBad >= 2 ? next(1) : !probed && goodT >= 30 && (failN[sk] || 0) < 2 ? next(-1) : -1;
        if (p > phys) { if (!behind) fpsProbe = { fps, hit, p: phys }; go(p, why); }
        else if (p >= 0) { const w = goodT; probe = phys; probed = 1; go(p, `${Math.round(w)} s good`); }
      }
      perfT = perfN = 0; perfSteps0 = stepCount;
    }
  } else { perfSteps0 = stepCount; perfT = perfN = 0; }   // a paused stretch must not count in the next window (it read as water behind)
  if (act && !done && !ptrs.size) { const k = actSet(); if (k !== actKey) { actKey = k; act.ev.push({ t: r2(levelTime), ...JSON.parse(k) }); } }   // tools and gates as they stand once the finger is off
  if (window.REC && REC.before) REC.before(now);   // the recording page's heartbeat glow sets beatGlow for this frame's picture
  if (!window.__eddyPause) {   // the picture is always drawn; only the water's steps wait while something holds it (a card, the start card, a lesson pause)
    if (!waterHeld()) {
    acc += real;
    let n = Math.min(4, Math.max(0, Math.round(acc / CFG.DT)));
    if (inkTest.turbo) n = inkTest.turbo;   // test only: many steps per picture   // round, not floor: a refresh that comes a hair early still gets its step
    if (n) tqRun(0, () => { for (let i = 0; i < n; i++) simStep(); }, n); pNW += n;
    acc -= n * CFG.DT; if (Math.abs(acc) > CFG.DT) acc = 0;
    } else acc = 0;
    if (previewWanted()) velSample();
    tqRun(1, () => render(simTime));
    zoneFlash = Math.max(0, zoneFlash - real * 1.5);
    for (const k of touches) k.t -= real * 1.6;
    touches = touches.filter(k => k.t > 0);
    for (const t of tools) if (t.showP > 0) t.showP -= real;
    updatePower();
    drawUI(simTime);
  }
  if (window.REC) REC.frame(now);   // the recording page only (src/rec/)
  perfTick(lt, real);
  if (L.goals && !window.__eddyPause && real > 0 && real < .5 && $('menu').hidden && lvFT.length < 30000) { lvFT.push(real * 1000); lvTouch.push(ptrs.size > 0 || now - lastPtrT < 150 ? 1 : 0); }
  if (L.goals && !window.__eddyPause && real > 0) { const S = st0(); S.frames++; S.ftime += real; if (S.frames % 600 === 0) saveStats(); }
  requestAnimationFrame(loop);
}

// ---- performance readout: tap the level title three times (or open with #fps) to toggle
let rafN = 0, perfOn = location.hash === '#fps', pFrames = 0, pT = 0, pWorst = 0, pLastSteps = 0;
try { if (LS.getItem('eddy-showfps') === '1') perfOn = true; } catch (e) {}
function setPerf(v) { perfOn = v; $('perf').hidden = !v; try { LS.setItem('eddy-showfps', v ? '1' : '0'); } catch (e) {} }
function perfTick(lt, real) {
  if (!perfOn) return;
  if (TQ) tqPoll();
  pFrames++; pT += real; pWorst = Math.max(pWorst, real); pCF += performance.now() - lt;
  if (pT >= 1) {
    const el = $('perf');
    el.hidden = false;
    const gb = (pGW / Math.max(1, pGN) * pNW + pGR / Math.max(1, pGF) * pFrames) / pT / 10;   // graphics busy %, from the frames whose timers came back
    el.textContent = `build ${BUILD}\n${(pFrames / pT).toFixed(0)} fps  (slowest ${(pWorst * 1000).toFixed(0)} ms)\n` +
      `water step: script ${(pCW / Math.max(1, pNW)).toFixed(1)} ms` + (TQ && pGN && gb <= 100 ? `, graphics ${(pGW / pGN).toFixed(1)} ms\npicture: script ${(pCR / pFrames).toFixed(1)} ms, graphics ${(pGR / Math.max(1, pGF)).toFixed(1)} ms\n` +
        `busy: script ${(pCF / pT / 10).toFixed(0)}%, graphics ${gb.toFixed(0)}% of the time\n`
      : `\nbusy: script ${(pCF / pT / 10).toFixed(0)}% of the time; graphics: ${TQ ? 'this timer counts waiting too' : 'no timer'} here, use "measure" in the performance window\n`) +
      `full-precision blending: ${FLT_LIN ? 'yes' : 'no'}${R32 ? '' : ', no full-precision targets'}\n` +
      `water ${((stepCount - pLastSteps) / pT).toFixed(0)} steps/s of ${stepHz}, ${CFG.PRESSURE_IT} passes\n` +
      `refresh now ${(rafN / pT).toFixed(0)} Hz (detected ${screenHz})\n` +
      `ink ${dye.w}x${dye.h}  water cells ${vel.w}x${vel.h} (cell ${cellLabel(CFG.SIM).split(' ')[0]})\n` +
      `screen ${cw}x${ch}, ${Math.round(dpr / natDpr() * 100)}% of native  gfx ${TIERS[tier].name}${qPref === 'auto' ? ' (auto)' : ''}  water ${tune.grid || tune.passes || tune.steps ? 'tuned' : wqName() + (physPref === 'auto' ? ' (auto)' : '')}\n` +
      `${devLine()}\n` +
      `frame cap ${fpsCap ? +fpsCap.toFixed(1) + ' fps' : 'none'}${tune.fps !== null ? ' (tuned)' : ''}  steps ${stepHz}/s${tune.steps ? ' (tuned)' : ''}`;
    pFrames = 0; pT = 0; pWorst = 0; pLastSteps = stepCount; rafN = 0; pGW = pGR = pCW = pCR = pNW = pCF = pGN = pGF = 0;
  }
}
$('title').addEventListener('click', () => openMenu('levels'));
$('burger').addEventListener('click', () => { if (!$('menu').hidden) { $('menu').hidden = true; return; } openMenu('home'); });
new MutationObserver(() => document.body.classList.toggle('menu-open', !$('menu').hidden)).observe($('menu'), { attributes: true, attributeFilter: ['hidden'] });
// tuning (Lab testing): the tuning panel is a hub of small movable windows, one per topic, applied live
const PERF_ROWS = [
  ['fps', 'Frames/s', TUNE.fps, v => v === null ? 'auto · ' + (+fpsCap.toFixed(1) || 'all') : v === 0 ? 'every refresh' : v + ' fps'],
  ['steps', 'Water steps/s', TUNE.steps, v => v === null ? 'auto · ' + stepHz : v + ' /s'],
  ['phys', 'Quality', ['auto', ...PHYS.map((_, i) => PHYS.length - 1 - i)], v => v === 'auto' ? 'auto · ' + wqName() : PHYS[v].tag],
  ['grid', 'Water cells', TUNE.grid, v => (v === null ? 'quality · ' : '') + CFG.SIM + ' (' + cellLabel(CFG.SIM).split(' ')[0] + ')'],
  ['passes', 'Solver passes', TUNE.passes, v => v === null ? 'by cells · ' + CFG.PRESSURE_IT : v + ' passes'],
  ['ipc', 'Ink px per cell', TUNE.ipc, v => (v === null ? 'quality · ' : '') + dye.w / vel.w + ' px · ' + dye.w + 'x' + dye.h],
  ['scr', 'Screen', TUNE.scr, v => (v === null ? '2 per ink px · ' : '') + Math.round(dpr / natDpr() * 100) + '% of native · ' + cw + 'x' + ch],
  ['gfx', 'Graphics: glow, dots', ['auto', 3, 2, 1, 0], v => v === 'auto' ? 'auto · ' + TIERS[tier].name : TIERS[v].name],
  ['glow', 'Glow buffer', TUNE.glow, v => (v === null ? 'graphics · ' : '') + Math.round(CFG.BLOOM_F * 100) + '% of ink'],
  ['dots', 'Dots', TUNE.dots, v => (v === null ? 'graphics · ' : '') + (CFG.PARTS ? 'on' : 'off')],
  ['inv', 'Discard old pixels per pass', TUNE.inv, v => v ? 'on' : 'off · default'],
  ['blur', 'Blur behind buttons', TUNE.blur, v => v ? 'on' : 'off · default'],
  ['mr', 'Measure rounds', TUNE.mr, v => v ?? '20 · default']];
const GAME_ROWS = [
  ['ink', 'Ink per source', TUNE.ink, v => v === null ? inkDef + '× · default' : v + '×'],
  ['fade', 'Ink fading', TUNE.fade, v => Math.round((v ?? fadeDef) * 100) + '%/s' + (v === null ? ' · default' : '')],
  ['srcv', 'Source push', TUNE.srcv, v => (v ?? srcNow()) + '×' + (v === null ? ' · default' : '')],
  ['drn', 'Drain pull', TUNE.drn, v => (v ?? drainNow()) + '×' + (v === null ? ' · default' : '')],
  ['pmp', 'Pump push', TUNE.pmp, v => (v ?? pumpNow()) + '×' + (v === null ? ' · default' : '')],
  // shown in the tools' own % (p 1 shows 50%); a source pushes like a pump at 20%
  ['pushx', 'Extra push, sources and pumps', TUNE.pushx, v => '+' + Math.round((v ?? pushOff()) * 500) / 10 + '%' + (v === null ? ' · default' : '')],
  ['pullx', 'Extra pull, drains', TUNE.pullx, v => '+' + Math.round((v ?? pullOff()) * 500) / 10 + '%' + (v === null ? ' · default' : '')],
  ['rout', 'Solved ring: ink out', TUNE.rout, v => (v ?? 1) + '×' + (v === null ? ' · default' : '')],
  ['rdec', 'Solved ring: fades', TUNE.rdec, v => (v ?? .4) + '/s' + (v === null ? ' · default' : '')],
  ['rmin', 'Solved ring: keeps', TUNE.rmin, v => Math.round((v ?? 1) * 100) + '%' + (v === null ? ' · default' : '')]];
const WATER_ROWS = [
  ['macn', 'Ink: unsqueeze', TUNE.macn, v => { const x = v ?? 8; return (x ? x + (x === 1 ? ' pass' : ' passes') : 'off') + (v === null ? ' · default' : ''); }],
  ['isub', 'Ink: substeps', TUNE.isub, v => (v ?? 1) + (v === null ? ' · default' : '')],
  ['ifs', 'Ink: smooth flow', TUNE.ifs, v => v === false ? 'off' : 'on · default'],
  ['iwc', 'Ink: even out cell pattern', TUNE.iwc, v => v === false ? 'off' : 'on · default'],
  ['tmix', 'Swirls mix the ink', TUNE.tmix, v => { const x = v ?? mixDef; return (x ? x + '×' : 'off') + (v === null ? ' · default' : ''); }],
  ['spread', 'Colour mixing', TUNE.spread, v => v === 0 ? 'off' : (v ?? 6) + ' px' + (v === null ? ' · default' : '')],
  ['curl', 'Swirl boost', TUNE.curl, v => (v ?? curlNow()) + (v === null ? ' · default' : '')],
  ['vcs', 'Skip cell wiggles', TUNE.vcs, v => (vcsOn() ? 'on' : 'off') + (v === null ? ' · Swirls setting' : '')],
  ['vsz', 'Wiggle size', TUNE.vsz, v => (v ?? 1) + '×' + (v === null ? ' · default' : ''), vcsOn],
  ['cwall', 'No boost near walls', TUNE.cwall, v => (cwallW() || 'off') + (v === null ? ' · Swirls setting' : '')],
  ['vdiss', 'Slows down', TUNE.vdiss, v => Math.round((v ?? CFG.VEL_DISS) * 100) + '%/s' + (v === null ? ' · default' : '')],
  ['visc', 'Thick (viscosity)', TUNE.visc, v => v ? Math.round(v * 100) + '%' : 'off · default'],
  ['pmem', 'Pressure memory', TUNE.pmem, v => Math.round((v ?? .8) * 100) + '%' + (v === null ? ' · default' : '')],
  ['wgrid', 'Water grid', TUNE.wgrid, v => v ? 'on' : 'off · default']];
const SWIPE_ROWS = [   // how a swipe moves the water (Lab testing); the fifth entry: shown only for that swipe mode and paddle shape
  ['swm', 'Swipe', TUNE.swm, v => v === 'classic' ? 'classic' : 'paddle · default'],   // stored 'paddle' from before 6.11 still means paddle
  ['swipe', 'Fastest swipe push', TUNE.swipe, v => (v ?? 2) + '×' + (v === null ? ' · default' : ''), () => tune.swm === 'classic'],
  ['swf', 'Push strength', TUNE.swf, v => (v ?? CFG.SWIPE_FORCE) + (v === null ? ' · default' : ''), () => tune.swm === 'classic'],
  ['swr', 'Push radius', TUNE.swr, v => (v ?? CFG.SWIPE_R) + (v === null ? ' · default' : ''), () => tune.swm === 'classic'],
  ['swfull', 'Full push from', TUNE.swfull, v => (v ?? SWIPE_FULL) + ' /s' + (v === null ? ' · default' : ''), () => tune.swm === 'classic'],
  ['swmin', 'Slow drag pushes', TUNE.swmin, v => Math.round((v ?? .15) * 100) + '%' + (v === null ? ' · default' : ''), () => tune.swm === 'classic'],
  ['pshape', 'Paddle', TUNE.pshape, v => v ? 'line' : 'stick · default', () => tune.swm !== 'classic'],
  ['pshow', 'Show stick', TUNE.pshow, v => v ? 'on' : 'off · default', () => tune.swm !== 'classic' && !tune.pshape],
  ['prad', 'Stick radius', TUNE.prad, v => (v ?? .5) + (v === null ? ' · default' : ''), () => tune.swm !== 'classic' && !tune.pshape],
  ['pwid', 'Line width', TUNE.pwid, v => (v ?? 2) + (v === null ? ' · default' : ''), () => tune.swm !== 'classic' && tune.pshape],
  ['pthk', 'Line thickness', TUNE.pthk, v => (v ?? .2) + (v === null ? ' · default' : ''), () => tune.swm !== 'classic' && tune.pshape],
  ['pgrip', 'Grip', TUNE.pgrip, v => Math.round((v ?? .5) * 100) + '%' + (v === null ? ' · default' : ''), () => tune.swm !== 'classic' && tune.pshape],
  ['pmax', 'Fastest water', TUNE.pmax, v => v ? v + ' /s' : 'no limit · default', () => tune.swm !== 'classic' && tune.pshape]];
const SMALL = { perfp: [PERF_ROWS, 'tp-perfw', 'performance', 570], gamep: [GAME_ROWS, 'tp-game', 'gameplay', 400], waterp: [WATER_ROWS, 'tp-water', 'water', 0], swipep: [SWIPE_ROWS, 'tp-swipe', 'swipe', 250] };   // rows, its button in the hub, the button's name, first place below the top
function tuneVal(k) { return k === 'gfx' ? qPref : k === 'phys' ? physPref : tune[k] ?? null; }
function setTune(k, v) {
  if (k === 'phys') { physPref = v; if (v === 'auto') inkBudget = INK_TOP; try { LS.setItem('eddy-qm', v); } catch (e) {} perfT = perfN = 0; applyPhys(v === 'auto' ? pickPhys() : v); return; }
  if (k === 'gfx') { qPref = v; if (v === 'auto') autoTier = 0; try { LS.setItem('eddy-q', v); LS.setItem('eddy-q-auto', autoTier); } catch (e) {} applyTier(v === 'auto' ? autoTier : v, true); return; }
  tune[k] = v; try { LS.setItem('eddy-tune', JSON.stringify(tune)); } catch (e) {}
  if (k !== 'mr' && PERF_ROWS.some(r => r[0] === k)) { applyTune(); if (k === 'glow' || k === 'scr' || k === 'ipc') { resize(); resizeDyeKeep(); } perfT = perfN = 0; }   // the rest is read live
}
const winSt = 'font:600 10.5px/1.2 Outfit,sans-serif;color:#e8f2ff;background:rgba(8,10,24,.9);border:1px solid rgba(190,225,255,.45);border-radius:8px;padding:2px 6px;min-height:0;min-width:0;height:auto;width:auto;margin:0';
function floatWin(id, y0) {   // a small window that stays open while playing; drag it anywhere but a slider, its place is kept
  let p = $(id); const st = winSt;
  if (!p) {
    p = document.createElement('div'); p.id = id; p.setAttribute('translate', 'no'); document.body.appendChild(p);
    p.style.cssText = st + ';position:fixed;left:8px;top:calc(96px + env(safe-area-inset-top));z-index:40;padding:5px 6px;width:min(300px,calc(100vw - 16px));max-width:calc(100vw - 16px);overflow:auto;box-sizing:border-box;touch-action:none';
    try { const s = JSON.parse(LS.getItem(`eddy-${id}-size`)); if (s) { p.style.width = s[0] + 'px'; p.style.height = s[1] + 'px'; } } catch (e) {}
    p.addEventListener('pointerdown', e => e.stopPropagation()); p.addEventListener('touchstart', e => e.stopPropagation());
    let off = [0, y0], drag = null, moved = false; try { off = JSON.parse(LS.getItem(`eddy-${id}-pos`) || `[0,${y0}]`); } catch (e) {}
    const place = () => { p.style.transform = `translate(${off[0]}px,${off[1]}px)`; }; place();
    p.addEventListener('pointerdown', e => { if (e.target.closest('input')) return; drag = { x: e.clientX, y: e.clientY, o: off.slice(), id: e.pointerId }; moved = false; });   // drag the panel (anywhere but a slider) to move it out of the way
    addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (!moved && Math.hypot(dx, dy) < 8) return; moved = true; off = [drag.o[0] + dx, drag.o[1] + dy]; place(); });
    addEventListener('pointerup', e => { if (!drag || e.pointerId !== drag.id) return; drag = null; if (moved) try { LS.setItem(`eddy-${id}-pos`, JSON.stringify(off)); } catch (er) {} });
    p.addEventListener('click', e => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  }
  return p;
}
function renderSmall(id) {   // small and movable like the ink window: it stays open while playing
  const [rows, , , y0] = SMALL[id], p = floatWin(id, y0), st = winSt;
  const bs = st + ';flex:none;white-space:nowrap';
  const val = r => String(r[3](tuneVal(r[0]))).replace(' · default', ''), changed = k => tuneVal(k) !== null && tuneVal(k) !== 'auto';   // String: a label may come back as a bare number ("no boost near walls"), and .replace on it threw, so the window stopped updating and then never drew again
  const vst = k => 'text-align:right;white-space:nowrap;' + (changed(k) ? 'color:#ffcf5a' : 'opacity:.75');
  const pos = (L, v) => { const i = L.indexOf(v); if (i >= 0 || typeof v !== 'number') return Math.max(0, i); const j = L.findIndex(x => typeof x === 'number' && x >= v); return j < 0 ? L.length - 1 : j; };   // a stored value no longer in the list (a step removed, or set by a test tool) sits at the next step up; the label shows the real value
  p.innerHTML = `<div style="display:grid;grid-template-columns:minmax(0,max-content) minmax(80px,1fr) minmax(7ch,max-content);gap:1px 6px;align-items:center">` + rows.filter(r => !r[4] || r[4]()).map(r => `<span>${r[1]}</span><input type="range" data-k="${r[0]}" min="0" max="${r[2].length - 1}" step="1" value="${pos(r[2], tuneVal(r[0]))}" style="width:100%;height:18px;margin:0;accent-color:#ffd678"><span data-v="${r[0]}" style="${vst(r[0])}">${val(r)}</span>`).join('') +
    `</div><div style="display:flex;flex-wrap:wrap;gap:3px;margin-top:4px;align-items:center"><button id="wp-close" style="${bs}">close</button><button id="wp-reset" style="${bs}">defaults</button>${id === 'perfp' ? `<button id="wp-meas" style="${bs}">measure</button><button id="wp-ovl" style="${bs}${perfOn ? ';color:#ffcf5a' : ''}">performance overlay</button>` : ''}<span style="margin-left:auto;opacity:.55;font-weight:400;font-size:9px">yellow: changed · drag to move</span></div>` +
    `<div class="grip" style="position:absolute;right:1px;bottom:1px;width:14px;height:14px;border-right:2px solid rgba(190,225,255,.6);border-bottom:2px solid rgba(190,225,255,.6);border-radius:0 0 6px 0;touch-action:none;cursor:nwse-resize"></div>`;
  const g = p.querySelector('.grip');   // the corner resizes; a fixed height scrolls
  g.onpointerdown = e => { e.stopPropagation(); g.setPointerCapture(e.pointerId); const sx = e.clientX, sy = e.clientY, w0 = p.offsetWidth, h0 = p.offsetHeight;
    g.onpointermove = m => { p.style.width = Math.max(160, w0 + m.clientX - sx) + 'px'; p.style.height = Math.max(60, h0 + m.clientY - sy) + 'px'; };
    g.onpointerup = () => { g.onpointermove = null; try { LS.setItem(`eddy-${id}-size`, JSON.stringify([p.offsetWidth, p.offsetHeight])); } catch (er) {} }; };
  const labels = () => rows.forEach(r => { const e = p.querySelector(`[data-v=${r[0]}]`); if (e) { e.textContent = val(r); e.style.cssText = vst(r[0]); } });   // auto values depend on each other (steps sets the frame cap)
  p.querySelectorAll('input').forEach(inp => {
    const k = inp.dataset.k, r = rows.find(x => x[0] === k);
    const set = () => { setTune(k, r[2][+inp.value]); if (k === 'swm' || k === 'pshape' || k === 'vcs') return renderSmall(id); labels(); };   // other rows belong to the new choice
    const rebuild = k === 'grid' || k === 'phys';
    inp.addEventListener(rebuild ? 'change' : 'input', set);   // the grid is rebuilt on release, the rest live
    if (rebuild) inp.addEventListener('input', () => { p.querySelector(`[data-v=${k}]`).textContent = r[3](r[2][+inp.value]) + ' …'; });
  });
  p.querySelector('#wp-reset').onclick = () => { for (const [k] of rows) setTune(k, k === 'gfx' || k === 'phys' ? 'auto' : null); renderSmall(id); };
  p.querySelector('#wp-close').onclick = () => toggleSmall(id, false);
  if (id === 'perfp') { p.querySelector('#wp-meas').onclick = () => measureCost(); p.querySelector('#wp-ovl').onclick = () => { setPerf(!perfOn); renderSmall(id); }; }
}
const MEAS_SEG = [['src', 'sources & tools', '#8a94a3'], ['solver', 'water solver', '#5b9bef'], ['unsq', 'unsqueeze', '#3cc0b5'], ['carry', 'ink carry (all substeps)', '#6cc46a'], ['fade', 'drains, rings, fading', '#e07a5f'], ['mix', 'swirls mix', '#e36fa6'], ['cmix', 'colour mixing', '#9a7ee6'], ['dots', 'dots', '#a3d9f5'], ['pic', 'picture', '#e8b03e'], ['glow', 'of it glow', '#f6dc9a']];   // glow: its 7 small passes, timed alone; desktop 2/3 of the picture, phone unmeasured (8 Dec)
function showMeas() {   // the "measure" results, oldest first, as frames on one scale: graphics chip time per frame against the frame's budget
  const p = floatWin('measp', 140), bs = winSt + ';flex:none;white-space:nowrap', f2 = v => v === null ? 'off' : (Math.round(v * 100) / 100 || 0).toFixed(2);
  p.style.display = ''; p.style.width = 'min(340px,calc(100vw - 16px))'; p.style.maxHeight = 'calc(100vh - 110px)';
  const ref = Math.min(...measHist.map(m => m.ref)), kOf = m => measScale ? ref / m.ref : 1;   // scaled: as if every row ran at the fastest row's clock (Marius, 9 Dec: a cheap setting runs at a lower clock and takes as long)
  const span = Math.max(...measHist.map(m => m.frame * kOf(m))) * 1.02, X = v => v / span * 300;   // the largest frame fills the bar; a budget mark shows only where a frame reaches it
  const diff = measHist[0].set.map((s, j) => measHist.some(m => m.set[j] !== s));   // a slider swept one step per measure: its label is all that shows
  if (diff[1]) diff[2] = diff[3] = false; if (diff[4]) diff[3] = false;   // passes and ink size follow the cells, ink size the px per cell
  const row = (m, i) => { let x = 0, g = ''; const km = kOf(m), add = (v, col, k) => { v *= km; const w = X(x + v) - X(x); if (w > 0) g += `<rect x="${X(x)}" y="0" width="${w}" height="10" fill="${col}"><title>${k} ${v.toFixed(2)} ms</title></rect>`; x += v; };
    for (const [k, n, col] of MEAS_SEG) add(k === 'pic' ? m.pic - (m.glow ?? 0) : k === 'glow' ? m.glow ?? 0 : (m[k] ?? 0) * m.spf * m.all / m.step, col, n);   // the parts in proportion, summing to the whole step
    const lab = m.set.filter((s, j) => diff[j]).join(' · ') || `#${i + 1}`;
    return `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${m.set.join(' · ')}">${lab}</span>` +
      `<svg viewBox="0 0 300 10" preserveAspectRatio="none" style="width:100%;height:10px;align-self:center"><title>frame ${m.frame.toFixed(1)} of ${m.budget.toFixed(1)} ms</title>${g}${m.budget < span ? `<rect x="${X(m.budget) - 1}" y="0" width="2" height="10" fill="#ffcf5a"/>` : ''}</svg>` +
      `<span style="text-align:right;white-space:nowrap">${(m.frame * km).toFixed(2)}<span style="opacity:.6"> ±${((m.sd ?? 0) * km).toFixed(2)}</span></span>` +
      `<span style="text-align:right;opacity:.6" title="chip speed: the fixed test drawing against the fastest row">${Math.round(ref / m.ref * 100)}%</span>` +
      `<span data-del="${i}" title="remove" style="cursor:pointer;opacity:.6;font-size:12px;line-height:10px;padding:0 3px">×</span>`; };
  const m = measHist[measHist.length - 1];
  p.innerHTML = `<div>measured (graphics chip, full clock)${measScale ? ', scaled to 100%' : ''}</div>` +
    `<div style="display:grid;grid-template-columns:minmax(0,max-content) minmax(70px,1fr) auto auto auto;align-items:center;gap:2px 5px;margin-top:4px;font-weight:400;font-size:9px">${measHist.map(row).join('')}</div>` +
    `<div style="display:grid;grid-template-columns:auto 1fr auto;gap:1px 5px;margin-top:6px;font-weight:400">` + MEAS_SEG.map(([k, n, col]) => `<i style="width:9px;height:9px;background:${col};border-radius:2px;align-self:center"></i><span>${n}</span><span style="text-align:right">${f2(m[k] == null ? null : m[k] * kOf(m))}</span>`).join('') + `</div>` +
    `<div style="font-weight:400;opacity:.6;font-size:9px;margin-top:4px">Bars: one frame each, on one scale; a yellow mark is the frame's budget, where one reaches it (last: ${m.frame.toFixed(1)} of ${m.budget.toFixed(1)} ms, ${Math.round(m.frame / m.budget * 100)}%). Right: ms per frame (steps per frame × whole step + picture; the parts are scaled to fill the whole step), ± how much it varied between rounds. %: chip speed, a fixed test drawing against the fastest row; the chip is loaded for 0.3 s first and the rounds follow without a pause, so it runs as fast as it is allowed, and a lower % means it is held back (heat).${measScale ? " Scaled: every row's ms and parts × its %, as if it ran at the fastest row's clock; work the chip clock doesn't speed up (memory, each pass's fixed cost) is scaled too, so rows far below 100% come out too cheap. The text below stays as measured." : ''} Each part timed alone, mean over the rounds (row "Measure rounds"); the parts above in ms per step. Last: ${m.set.join(' · ')}${m.batt ? ' · ' + m.batt : ''}. Its parts add up to ${m.step.toFixed(2)} ms per step; the whole step timed at once took ${m.all.toFixed(2)}. Per frame: ${+m.spf.toFixed(2)} steps × ${m.all.toFixed(2)} + picture ${m.pic.toFixed(2)} = ${m.frame.toFixed(2)} ms. Chip test ${m.ref.toFixed(2)} ms (the speed test at level start reports the same drawing).</div>` +
    `<div style="display:flex;gap:3px;margin-top:4px"><button id="mp-again" style="${bs}">measure again</button><button id="mp-scale" style="${bs}">${measScale ? 'as measured' : 'scale to 100%'}</button><button id="mp-clear" style="${bs}">clear</button><button id="mp-close" style="${bs}">close</button></div>`;
  p.querySelector('#mp-again').onclick = () => measureCost();
  p.querySelector('#mp-scale').onclick = () => { measScale = !measScale; showMeas(); };
  p.querySelectorAll('[data-del]').forEach(e => e.onclick = () => { measHist.splice(+e.dataset.del, 1); if (measHist.length) showMeas(); else p.style.display = 'none'; });   // a measure the player finds unrepresentative
  p.querySelector('#mp-clear').onclick = () => { measHist.length = 0; p.style.display = 'none'; };
  p.querySelector('#mp-close').onclick = () => { p.style.display = 'none'; };
}
function toggleSmall(id, on) { const w = $(id); on = on ?? !(w && w.style.display !== 'none'); if (on) { renderSmall(id); $(id).style.display = ''; } else if (w) w.style.display = 'none'; const b = $(SMALL[id][1]); if (b) b.classList.toggle('on', !!on); }   // hidden, not removed: it keeps its place and its drag handlers
function renderTune() {
  let p = $('tunep');
  if (!p) { p = document.createElement('div'); p.id = 'tunep'; p.setAttribute('translate', 'no'); document.body.appendChild(p); }
  p.innerHTML = `<div class="bt">${Object.keys(SMALL).map(id => `<button id="${SMALL[id][1]}" class="${$(id) && $(id).style.display !== 'none' ? 'on' : ''}">${SMALL[id][2]}</button>`).join('')}<button id="tp-curve" class="${curveT && curveT.mode ? 'on' : ''}">ink &amp; curve tools</button><button id="tp-reset">all auto</button><button id="tp-close">close</button></div>` +
    `<div style="font-size:11px;opacity:.55;text-align:center;margin-top:6px">build ${BUILD}</div>`;
  p.querySelector('#tp-reset').onclick = () => { allAuto(); for (const id in SMALL) if ($(id) && $(id).style.display !== 'none') renderSmall(id); };
  p.querySelector('#tp-close').onclick = () => toggleTune(false);
  for (const id in SMALL) p.querySelector('#' + SMALL[id][1]).onclick = () => toggleSmall(id);
  p.querySelector('#tp-curve').onclick = e => { if (!curveT || !curveT.show) return; curveT.show(curveT.mode ? 0 : 2); e.currentTarget.classList.toggle('on', !!curveT.mode); };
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
  const swirl = row('swirl', 'Swirls', [['real', 'Realistic'], ['magic', 'Magical']], swirlMagic ? 'magic' : 'real');
  el.innerHTML = (lookOnly ? swirl : wheel + row('contrast', 'Contrast', [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']], ctr) +
    (curveT ? row('glowlv', 'Glow', [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']], glw) : '') +
    swirl +(CTRL_LAB ? row('rim', 'Rings', RIM_MODES.map(k => [k, RIM_INFO[k][0]]), rimMode) + row('ctrl', 'Controls', [['detailed', 'Detailed'], ['quick', 'Quick']], ctrlPref) : '')).replace(/<\/div><\/div>$/, '</div><button id="lookp-close">Done</button></div>');   // Done sits at the end of the last row
  el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    if (k === 'inkset') { lookInk = INK_PRESETS[+v][1].slice(); try { LS.setItem('eddy-inks2', JSON.stringify(lookInk)); } catch (e) {} setInks(L); renderTools(); }
    if (k === 'inkdef') { lookInk = INK_DEFAULT.slice(); try { LS.setItem('eddy-inks2', JSON.stringify(lookInk)); } catch (e) {} setInks(L); renderTools(); }
    if (k === 'contrast') { if (curveT) setContrast(v); else { lookSoft = v === 'low'; try { LS.setItem('eddy-glowsoft', lookSoft ? '1' : '0'); } catch (e) {} } }
    if (k === 'glowlv') setGlowLv(v);
    if (k === 'rim') { rimMode = v; survey.rim = v; saveSurvey(); try { LS.setItem('eddy-rim', v); } catch (e) {} }
    if (k === 'ctrl') { ctrlPref = v; survey.ctrl = v; saveSurvey(); sel = null; try { LS.setItem('eddy-ctrl', v); } catch (e) {} }
    if (k === 'swirl') { swirlMagic = v === 'magic'; survey.swirl = v === 'magic' ? 'magical' : 'realistic'; saveSurvey(); try { LS.setItem('eddy-swirl', v); } catch (e) {} }
    markHint('look'); saveStats(); Snd.tick(4, .6); renderLookPanel();
  });
  el.querySelector('#lookp-close').onclick = () => { el.hidden = true; lookOnly = false; $('lookb').classList.remove('on'); };
  if (!lookOnly) inkWheel($('lk-wheel'));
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
$('lookb').onclick = () => { const el = $('lookp'), on = el.hidden; lookOnly = false; el.hidden = !on; $('lookb').classList.toggle('on', on); if (on) { if ($('tunep')) $('tunep').hidden = true; renderLookPanel(); } markHint('look'); };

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
window.__eddy = { get steps() { return stepCount; }, tutMark: k => tutMark(k), get midHold() { return midHold; }, exportText: () => buildExport({ querySelector: () => null }), lv0: () => LEVELS[0].name, menu: p => openMenu(p), get sel() { return sel; }, get tutDone() { return [...tutDone]; }, panel: () => { if (!sel) return null; const g = panelGeo(sel), c = sel.type === "pump" ? crossPos(sel) : null; const k = 1 / dpr; return { bin: g.bin.map(v => v * k), move: g.move.map(v => v * k), s0: g.s0 * k, s1: g.s1 * k, cy: g.cy * k, cross: c && c.map(v => v * k) }; }, set strokes(v) { strokes = v; }, set aimDrags(v) { aimDrags = v; }, get levelTime() { return levelTime; }, get dt() { return CFG.DT; }, setGate(i, o) { const ob = (L.obs || []).filter(x => x.gate)[i]; if (!ob) return; if (o) gateOpen.add(ob); else gateOpen.delete(ob); buildMask(maskCanvas.width, maskCanvas.height); }, get lit() { return litSet.size; }, CFG, LEVELS, get score() { return scoreNow(); }, get strokes() { return strokes; }, get goals() { return goals; }, get done() { return done; }, get tools() { return tools; }, cam,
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
