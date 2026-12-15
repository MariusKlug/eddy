// node tools/rec/replay.js <json from replay_prep.py>: the page's heart code and glow timing (pulse.js, in sync) over a real
// recording, packets at their arrival times; compares with the recorded beats and pulses and lists beats without a glow.
// OLD=1 uses the committed heart.js; LATE=ms overrides late_ms (100); FORCE=nv|ar|rsa|acc fixes the model; HIST, ART override hist, art.
const fs = require('fs'), M = require('module'), path = require('path'), ROOT = path.join(__dirname, '..', '..');
const H = process.env.OLD ? (() => { const m = new M('old'); m._compile(require('child_process').execSync(`git -C "${ROOT}" show HEAD:src/rec/heart.js`, { encoding: 'utf8' }), 'old.js'); return m.exports; })() : require(path.join(ROOT, 'src', 'rec', 'heart.js'));
const LATE = (process.env.LATE !== undefined ? +process.env.LATE : 100) / 1000;
const D = JSON.parse(fs.readFileSync(process.argv[2], 'utf8').replace(/\bNaN\b/g, 'null'));
const P = { hist: +process.env.HIST || 80, art: +process.env.ART || 4, cmp: 30, rsaw: 15, force: process.env.FORCE || 'auto', motion: 30, hold: 2 };
const pr = H.predictor(P), br = H.breather(() => {}, P), beats = [];
let det, lastT = -Infinity, nowA = 0;
const fresh = () => { det = H.detector((t, back) => { const row = pr.beat(t, back, br.at(t)); beats.push({ t, row, found: nowA }); }); };
fresh();
const push = (x, t) => { if (t - lastT > .1) { fresh(); pr.cut(); } lastT = t; det.push(x, t); };
// one time line: packets at arrival, frames at their rAF time
const Q = [];
for (const [a, ts, vs] of D.ecg) Q.push([a, 0, ts, vs]);
for (const [a, ts, vs] of D.acc) Q.push([a, 1, ts, vs]);
const frames = [...new Set(D.frames)].sort((a, b) => a - b);
const p0 = D.pulses[0][0] - .5;
for (const f of frames) if (f > p0) Q.push([f, 2]);
Q.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const delay = .25; let last = -Infinity, fi = 1 / 60, prevT = 0;
const pulses = [], skips = [];
for (const q of Q) {
  nowA = q[0];
  if (q[1] === 0) q[2].forEach((t, i) => push(q[3][i][0], t));
  else if (q[1] === 1) q[2].forEach((t, i) => br.push(q[3][i], t));
  else {
    const t = q[0]; if (prevT) fi += (Math.min(.1, t - prevT) - fi) * .05; prevT = t;
    const show = t + 1.5 * fi, tg = pr.next(last + .3 - delay) + delay;
    if (show >= tg - fi / 2) {
      if (show - tg <= fi) pulses.push({ tg, from: pr.from, at: t });
      else if (show - tg <= LATE) pulses.push({ tg: show, from: pr.from, at: t, late: 1 });
      else skips.push({ tg, from: pr.from, show, at: t });
      last = tg;
    }
  }
}
// checks against the recording
const rb = D.beats, near = (a, x) => a.reduce((b, y) => Math.abs(y - x) < Math.abs(b - x) ? y : b, Infinity);
const bd = beats.map(b => Math.abs(near(rb.map(r => r[0]), b.t) - b.t));
console.log(`beats replayed ${beats.length}, recorded ${rb.length}, max |dt| to a recorded beat ${(Math.max(...bd) * 1000).toFixed(2)} ms`);
const pd = pulses.map(p => Math.abs(near(D.pulses.map(r => r[0]), p.tg) - p.tg));
console.log(`pulses replayed ${pulses.length}, recorded ${D.pulses.length}, within 1 ms of a recorded one: ${pd.filter(x => x < .001).length}`);
console.log('replayed from:', JSON.stringify(pulses.reduce((c, p) => (c[p.from] = (c[p.from] || 0) + 1, c), {})), 'recorded from:', JSON.stringify(D.pulses.reduce((c, p) => (c[p[5]] = (c[p[5]] || 0) + 1, c), {})));
const lat = beats.map(b => b.found - b.t).sort((a, b) => a - b), pc = p => (lat[Math.floor(p * (lat.length - 1))] * 1000).toFixed(0);
console.log(`found after R (ms): min ${pc(0)} p25 ${pc(.25)} median ${pc(.5)} p75 ${pc(.75)} p95 ${pc(.95)} max ${pc(1)}; after R+250: ${lat.filter(x => x > .25).length} of ${lat.length}`);
const inG = beats.filter(b => b.t > p0 + .5 && b.t < frames[frames.length - 1] - 1);
const got = inG.map(b => { const p = pulses.find(p => Math.abs(p.tg - delay - b.t) < .2); return { b, p, s: skips.find(s => Math.abs(s.tg - delay - b.t) < .25) }; });
console.log(`beats in the glow span ${inG.length}: a pulse within 200 ms ${got.filter(g => g.p).length}, none ${got.filter(g => !g.p).length}`);
for (const g of got.filter(g => !g.p)) console.log(`  no glow: R ${g.b.t.toFixed(3)} found +${((g.b.found - g.b.t) * 1000).toFixed(0)} ms, ibi ${g.b.row[0].toFixed(0)} flag ${g.b.row[1]}` + (g.s ? `; skipped target R${((g.s.tg - delay - g.b.t) * 1000 >= 0 ? '+' : '')}${((g.s.tg - delay - g.b.t) * 1000).toFixed(0)} ms (from ${g.s.from}), seen at R+${((g.s.at - g.b.t) * 1000).toFixed(0)}` : ''));
const err = {}; for (const g of got.filter(g => g.p)) (err[g.p.from] = err[g.p.from] || []).push((g.p.tg - delay - g.b.t) * 1000);
for (const [f, e] of Object.entries(err)) { const s = [...e].sort((a, b) => a - b); console.log(`glow minus (R+250), from ${f}: n ${e.length}, median ${s[s.length >> 1].toFixed(0)}, rms ${Math.sqrt(e.reduce((a, x) => a + x * x, 0) / e.length).toFixed(0)}, min ${s[0].toFixed(0)}, max ${s[s.length - 1].toFixed(0)} ms`); }
const all = Object.values(err).flat(); console.log(`all glows: rms ${Math.sqrt(all.reduce((a, x) => a + x * x, 0) / all.length).toFixed(1)} ms off R+250, within 50 ms: ${all.filter(x => Math.abs(x) <= 50).length} of ${all.length}`);
console.log(`late pulses ${pulses.filter(p => p.late).length}; flagged beats ${beats.filter(b => b.row[1]).length}`);
// next interval, 1 ahead, over the whole recording from the Beats rows (row: ibi, flag, strap, use, then per model next and next-but-one in ms).
// deep: the last 12 intervals span over 150 ms (slow deep breathing)
const rms = e => Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length), E = {};
for (let i = 13; i < beats.length; i++) {
  const w = beats.slice(i - 13, i + 1).map(b => b.row);
  if (w.some(r => r[1] || !(r[0] > 0))) continue;
  const tag = Math.max(...w.slice(0, 13).slice(-12).map(r => r[0])) - Math.min(...w.slice(0, 13).slice(-12).map(r => r[0])) > 150 ? 'deep' : 'rest', p = w[12], y = w[13][0];
  const es = [...H.MODELS.map((m, k) => [m, p[4 + 2 * k]]), ['glow\'s pick', p[4 + 2 * p[3]]]];
  // 'same': beats where every model predicted (acc has none while the strap moves); 'own': each model on all its beats
  const all = es.every(([, v]) => v > 0);
  for (const [m, v] of es) if (v > 0) for (const t of all ? ['same', tag, 'own'] : ['own']) ((E[m] = E[m] || {})[t] = E[m][t] || []).push(v - y);
}
const line = (k, n) => console.log(`next interval rms (ms), ${k}: ` + Object.entries(E).map(([m, e]) => `${m} ${(e[k] ? rms(e[k]).toFixed(1) : '-')}${n ? ` (n ${e[k] ? e[k].length : 0})` : ''}`).join(' · '));
['same', 'deep', 'rest'].forEach(k => line(k)); line('own', 1);
