// node tools/rec/test_eog.js: wavelet reconstruction, lowpass response, and the cleaners on synthetic EEG with blinks and saccades.
global.HEART = require('../../src/rec/heart.js');
const EOG = require('../../src/rec/eog.js'), SIM = require('../../src/rec/sim.js');
let fail = 0; const check = (ok, s) => { console.log((ok ? 'ok   ' : 'FAIL ') + s); if (!ok) fail = 1; };

const r = SIM.rng(3), x = Float64Array.from({ length: 256 }, () => SIM.gauss(r));
for (const w in EOG.WL) { const y = EOG.idwt(EOG.dwt(x, EOG.WL[w]), EOG.WL[w]); check(Math.max(...y.map((v, i) => Math.abs(v - x[i]))) < 1e-9, `${w} reconstructs exactly`); }
const P = Object.assign({ fc: 40, taps: 65, thr: 60, bpre: 100, bpost: 150, mem: 30, wav: 'db4', wtop: 8, wk: 1, wmode: 'zero' }, JSON.parse(process.env.EOG_P || '{}')), h = EOG.fir(P.fc, P.taps);
console.log('lowpass dB at 30/35/40/45/50/60 Hz:', [30, 35, 40, 45, 50, 60].map(f => EOG.db(h, f).toFixed(1)).join(' '), ` delay ${((P.taps - 1) / 2 / 256 * 1000).toFixed(0)} ms`);
check(EOG.db(h, 35) > -1 && EOG.db(h, 50) < -50 && EOG.db(h, 60) < -50, 'flat to 35 Hz, below -50 dB at 50 and 60 Hz');

// 120 s of brain (10 Hz alpha, noise, 50 Hz mains, offset) plus eyes: blinks every 4 s (.25 s, 150 µV at AF7/AF8, a tenth at the
// ears) and a new gaze every 1.2 s (±30 µV, opposite at AF7 and AF8). The same brain run alone is the reference the cleaners aim for.
const FS = 256, N = 120 * FS, VK = [.1, 1, 1, .1, 0], HK = [.2, 1, -1, -.2, 0], A = [15, 6, 6, 15, 3], blinks = [...Array(30)].map((_, k) => 2 + 4 * k);
const rn = SIM.rng(9), brain = [], eye = []; let sac = 0;
for (let i = 0; i < N; i++) {
  const t = i / FS, b = (t - 2) % 4;
  if (i % 300 === 0) sac = 30 * (2 * rn() - 1);
  eye.push([b > 0 && b < .25 ? 75 * (1 - Math.cos(2 * Math.PI * b / .25)) : 0, sac]);
  brain.push([0, 1, 2, 3, 4].map(c => A[c] * Math.sin(2 * Math.PI * 10 * t + c) + 4 * SIM.gauss(rn) + 20 * Math.sin(2 * Math.PI * 50 * t) + 300));
}
const run = (eyes, cam) => { const o = []; const push = EOG.make(P, (row, t) => o.push([t, ...row]), cam); brain.forEach((v, i) => push(v.map((x, c) => x + (eyes ? VK[c] * eye[i][0] + HK[c] * eye[i][1] : 0)), i / FS)); return o; };
const camera = t => { const e = eye[Math.round(t * FS)]; return [e[0] / 150 + .02 * SIM.gauss(rn), e[1] / 100 + .01 * SIM.gauss(rn), .01 * SIM.gauss(rn)]; };   // blink score, gaze u, v
const out = run(true, camera), ref = run(false), D = EOG.DELAY(P);
check(out.length === N - D - (P.taps - 1) / 2 && Math.abs(out[0][0] - (P.taps - 1) / 2 / FS) < 1e-9, `one output per sample from the lowpass's half length on, ${(D / FS).toFixed(3)} s behind`);
const col = s => 1 + EOG.ROW.indexOf(s), K = out.findIndex(o => o[0] > 20), rows = out.slice(K), rf = ref.slice(K);   // after the regressions and noise levels settle
const cor = (a, b) => { let s = 0, p = 0, q = 0; a.forEach((x, i) => { s += x * b[i]; p += x * x; q += b[i] * b[i]; }); return s / Math.sqrt(p * q); };
check(cor(rf.map(o => o[col('TP10')]), rf.map(o => Math.sin(2 * Math.PI * 10 * o[0] + 3))) > .9, 'filtered TP10 in phase with the alpha at the same time stamp');

// eye flag: every blink flagged at its peak; outside blinks only after gaze jumps the threshold sees (HEOG = AF7 - AF8 = 2 × gaze step)
const jumps = []; for (let i = 300; i < N; i += 300) if (Math.abs(2 * (eye[i][1] - eye[i - 1][1])) > P.thr - 20) jumps.push(i / FS);   // margin: alpha and noise add to the step
const eyeT = t => blinks.some(b => t > b - .15 && t < b + .45) || jumps.some(j => t > j - .15 && t < j + .6), fl = rows.filter(o => o[col('eye flag')]);
check(blinks.filter(b => b > 21).every(b => rows.some(o => Math.abs(o[0] - b - .125) < .01 && o[col('eye flag')])), 'every blink flagged at its peak');
const stray = fl.filter(o => !eyeT(o[0])).length;
check(stray < .005 * rows.length, `flagged samples away from blinks and big gaze jumps: ${stray} of ${rows.length}; ${jumps.length} jumps over the threshold`);

// artifact left: rms of (cleaned - brain-only filtered) over blink windows and over the rest, against the uncleaned filtered signal
const win = blinks.map(b => [b - .1, b + .4]), inW = t => win.some(([a, b]) => t > a && t < b);
const left = (m, c, inside) => { let e = 0, e0 = 0; rows.forEach((o, i) => { if (inW(o[0]) !== inside) return; const y = rf[i][col(c)]; e += (o[col(m + ' ' + c)] - y) ** 2; e0 += (o[col(c)] - y) ** 2; }); return Math.sqrt(e / e0); };
const brainLoss = (m, c) => { let e = 0, s = 0; rows.forEach((o, i) => { if (inW(o[0])) return; const y = rf[i][col(c)]; e += (o[col(m + ' ' + c)] - y) ** 2; s += y * y; }); return Math.sqrt(e / s); };
console.log('artifact left (rms vs uncleaned) in blinks / between blinks, and error between blinks relative to the brain signal:');
const res = {};
for (const [m, chs] of [['frontal', ['TP9', 'TP10']], ['camera', ['TP9', 'AF7', 'AF8', 'TP10']], ['wavelet', ['TP9', 'AF7', 'AF8', 'TP10']]]) for (const c of chs) {
  res[m + c] = [left(m, c, true), left(m, c, false), brainLoss(m, c)];
  console.log(`  ${(m + ' ' + c).padEnd(13)} ${res[m + c].map(v => (v * 100).toFixed(0).padStart(4) + '%').join(' ')}`);
}
check(res.frontalTP9[0] < .5, 'frontal regression removes over half the blink at TP9');
check(res.cameraAF7[0] < .5 && res.cameraTP9[0] < .5, 'camera regression removes over half the blink at AF7 and TP9');
check(res.waveletAF7[0] < .5, 'wavelet removes over half the blink at AF7');
check(res.waveletTP9[2] < .3, 'wavelet changes the EEG between blinks by under 30%');
const noCam = run(true).slice(K);
check(noCam.every(o => isNaN(o[col('camera TP9')])), 'camera columns NaN without a camera');
process.exit(fail);
