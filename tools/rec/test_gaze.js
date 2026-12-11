// node tools/rec/test_gaze.js: the gaze fit and score on synthetic eyes with known noise
const G = require('../../src/rec/gaze.js');
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const W = 1920, H = 1080, k = 38, dist = 60, degPx = Math.tan(Math.PI / 180) * dist * k;   // px per degree at 60 cm
// a made-up eye: iris u, v linear in the gaze angle, plus head pose that also moves the gaze
function eyes([x, y], yaw, pitch, noiseDeg) {
  const ax = (x - W / 2) / degPx - yaw + noiseDeg * gauss(), ay = (y - H / 2) / degPx - pitch + noiseDeg * gauss();
  return [-.012 * ax + .01, .008 * ay - .02, yaw, pitch];
}
function trial(noiseDeg, headDeg) {
  const all = [...G.FIT, ...G.CHECK].map(([x, y]) => [x * W, y * H]), S = [], T = [];
  G.FIT.forEach((_, i) => { for (let f = 0; f < 30; f++) { const yaw = headDeg * gauss(), pitch = headDeg * gauss(); S.push(eyes(all[i], yaw, pitch, noiseDeg)); T.push(all[i]); } });
  const m = G.fit(S, T);
  const pts = G.CHECK.map((_, j) => { const t = all[G.FIT.length + j]; return { target: t, P: Array.from({ length: 30 }, () => G.predict(m, eyes(t, headDeg * gauss(), headDeg * gauss(), noiseDeg))) }; });
  return G.score(pts, k, dist);
}
let ok = true;
const check = (name, c) => { console.log((c ? 'ok   ' : 'FAIL ') + name); ok = ok && c; };
const r0 = trial(0, 0);
check(`no noise: accuracy ${r0.accuracy.toFixed(4)}°, precision ${r0.precision.toFixed(4)}°`, r0.accuracy < .03 && r0.precision < .01);   // the ridge's own bias is ~.01°
for (const n of [.5, 1, 2]) {
  const r = trial(n, 0);
  // precision of independent noise: steps have RMS sqrt(2)·n per axis, so sqrt(2·2)·n = 2n in 2D; accuracy is the mean of 30 samples, about n/sqrt(30)·1.25 plus the fit's own error
  check(`noise ${n}°: accuracy ${r.accuracy.toFixed(2)}°, precision ${r.precision.toFixed(2)}° (expected ~${(2 * n).toFixed(1)})`, Math.abs(r.precision / (2 * n) - 1) < .15 && r.accuracy < n * .5);
}
const rh = trial(.5, 3);
check(`head moves 3°: accuracy ${rh.accuracy.toFixed(2)}° (the yaw/pitch terms absorb it)`, rh.accuracy < .3);
// a degenerate fit (head never moves) must still give finite numbers
const rd = trial(.5, 0);
check('still head gives finite model', isFinite(rd.accuracy));
process.exit(ok ? 0 : 1);
