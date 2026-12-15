// Beat detection and prediction on synthetic ECG and strap motion with known R waves (src/rec/sim.js). usage: node tools/rec/test_heart.js
const HEART = require('../../src/rec/heart.js'), SIM = require('../../src/rec/sim.js');
const FS = 130, DUR = 600;
const cases = [
  ['alternation 20 ms + breathing 40 ms', { seed: 1, ibi: .82, alt: .02, rsa: .04, br: 4.3 }],
  ['breathing only, 60 ms', { seed: 2, ibi: .9, alt: 0, rsa: .06, br: 5 }],
  ['breathing 3 to 7 s per breath', { seed: 7, ibi: .82, alt: .01, rsa: .06, br: 5, brv: 2, brp: 60 }],
  ['alternation only, 30 ms', { seed: 3, ibi: .75, alt: .03, rsa: 0, br: 4 }],
  ['fast, 110 bpm', { seed: 4, ibi: .55, alt: .01, rsa: .02, br: 3.5 }],
  ['slow, 50 bpm', { seed: 5, ibi: 1.2, alt: .01, rsa: .08, br: 6 }],
  ['noisy, 100 µV', { seed: 6, ibi: .82, alt: .02, rsa: .04, br: 4.3, noise: 100 }],
  ['strap moving every 40 to 90 s', { seed: 8, ibi: .82, alt: 0, rsa: .05, br: 5, brv: 2, brp: 80, move: 1 }],
  ['real jitter 30 ms, breathing 60 ms', { seed: 9, ibi: .85, alt: 0, rsa: .06, br: 8, jit: .03 }],
  ['real jitter 30 ms, alternation 30 ms from 200 to 400 s', { seed: 10, ibi: .85, alt: .03, alt0: 200, alt1: 400, rsa: .04, br: 5, jit: .03 }],
];
const rms = e => Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length) * 1000;
let fail = 0;
for (const [name, o] of cases) {
  const R = SIM.beats(DUR, o), f = SIM.ecg(R, o), acc = SIM.acc(o), got = [], rows = [], rates = [];
  const pr = HEART.predictor();
  let moving = 0, blocks = 0;
  const br = HEART.breather((l, s, r, m) => { rates.push(r); moving += m; blocks++; });
  const d = HEART.detector((t, back) => { got.push(t); rows.push([t, pr.beat(t, back, br.at(t))]); });
  for (let i = 0, a = 0; i < DUR * FS; i++) { for (; a / 200 <= i / FS; a++) br.push(acc(a), a / 200); d.push(f(i / FS), i / FS); }
  const truth = R.filter(t => t > 3 && t < DUR - 1), cand = got.filter(t => t > 3 - .1 && t < DUR - 1 + .1);
  let j = 0; const err = [];
  for (const t of truth) { while (j < cand.length - 1 && Math.abs(cand[j + 1] - t) < Math.abs(cand[j] - t)) j++; if (Math.abs(cand[j] - t) < .075) err.push(cand[j] - t); }
  const mean = err.reduce((a, b) => a + b, 0) / err.length, sd = Math.sqrt(err.reduce((a, b) => a + (b - mean) ** 2, 0) / err.length), E = pr.err;
  const rate = rates.filter(r => r === r).slice(-100), mr = rate.reduce((a, b) => a + b, 0) / rate.length, col = (e, i) => e.map(x => x[i]);
  console.log(`${name}: found ${err.length}/${truth.length}; timing ${(mean * 1000).toFixed(2)} ± ${(sd * 1000).toFixed(2)} ms (max ${(Math.max(...err.map(Math.abs)) * 1000).toFixed(1)}); breaths/min at the end ${mr.toFixed(1)}; strap moving ${(100 * moving / blocks).toFixed(0)}%`);
  console.log('  rms 1 / 2 ahead (ms, all beats each model predicted):', HEART.MODELS.map(m => `${m} ${rms(col(E[m][0], 0)).toFixed(1)} / ${rms(col(E[m][1], 0)).toFixed(1)} (${E[m][0].length})`).join(', '),
    `; glow ${rms(col(E.use, 0)).toFixed(1)} vs nv ${rms(col(E.use, 1)).toFixed(1)}`);
  if (o.alt0) {   // next interval from the Beats rows, while alternating and after; beats until the glow first follows ar
    const W = { in: {}, out: {} }; let first = NaN;
    for (let i = 1; i < rows.length; i++) {
      const [t, p] = rows[i - 1], y = rows[i][1][0], k = t > o.alt0 && t < o.alt1 ? 'in' : t > o.alt1 ? 'out' : null;
      if (k && p[1] === 0 && rows[i][1][1] === 0) [...HEART.MODELS.map((m, j) => [m, p[4 + 2 * j]]), ['glow', p[4 + 2 * p[3]]]].forEach(([m, v]) => v > 0 && (W[k][m] = W[k][m] || []).push((v - y) / 1000));
      if (t > o.alt0 && first !== first && p[3] === 1) first = rows.filter(r => r[0] > o.alt0 && r[0] <= t).length;
    }
    for (const k of ['in', 'out']) console.log(`  next interval rms ${k === 'in' ? 'while alternating' : 'after it stops'}:`, Object.entries(W[k]).map(([m, e]) => `${m} ${rms(e).toFixed(1)}`).join(', '));
    console.log(`  glow first follows ar ${first} beats after alternation starts`);
  }
  const extra = got.filter(c => c > 3 && !R.some(t => Math.abs(c - t) < .075));
  if (extra.length) console.log('  extra at', extra.map(t => t.toFixed(2)).join(' '));
  if (err.length < truth.length || extra.length || sd > .003 || rms(col(E.use, 0)) > rms(col(E.use, 1))) { fail++; console.log('  FAIL'); }
}
process.exit(fail ? 1 : 0);
