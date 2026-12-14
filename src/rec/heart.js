// Heartbeats from the H10 ECG: causal Pan-Tompkins, beat intervals and their prediction, breathing from the strap's motion,
// HRV, chest muscle activity, live view (plan: docs/rec-plan.md, phase 2).
const HEART = (() => {
  const FS = 130;   // H10 ECG rate; the filters assume it, the beat times come from the samples' own timestamps

  function biquad(type, f, fs = FS, Q = Math.SQRT1_2) {   // 2nd-order (RBJ cookbook; Butterworth at Q = 1/√2), causal
    const w = 2 * Math.PI * f / fs, c = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
    const b = (type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [1, -2 * c, 1]).map(x => x / a0), a1 = -2 * c / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = b[0] * x + b[1] * x1 + b[2] * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }

  // Pan & Tompkins 1985, run sample by sample: bandpass 5-15 Hz, 5-point slope, square, 150 ms moving integral,
  // adaptive signal and noise levels, 200 ms refractory, T waves told apart by slope, searchback after 1.66 mean intervals.
  // The integral peaks ~100 ms after the R wave; the beat time is then taken from the raw ECG's peak (parabola through 3 samples).
  // Not in the paper, both measured on a moving participant's ECG: a raw peak within 250 ms of the last beat is that beat
  // again, and after 3 s without a beat the levels are learned afresh (one large artefact otherwise lifts the threshold for minutes).
  function detector(onBeat) {
    const N = 1024, M = N - 1, raw = new Float32Array(N), tt = new Float64Array(N), bp = new Float32Array(N), sq = new Float32Array(N), mw = new Float32Array(N);
    const hp = biquad('hp', 5), lp = biquad('lp', 15), W = Math.round(.15 * FS), REF = Math.round(.2 * FS), TW = Math.round(.36 * FS);
    const L0 = Math.round(.5 * FS), L1 = Math.round(2.5 * FS);   // learning: skip the filters' start, then 2 s
    const d = { n: 0, spki: 0, npki: 0, thr: Infinity, sum: 0, lmax: 0, lsum: 0, pv: 0, nb: 0, lastQ: -1, lastT: -Infinity, slope: 0, rr: [], noise: [], raw, bp, mw, tt, M, onBeat };
    const slopeAt = i => { let m = 0; for (let j = i - W; j <= i; j++) m = Math.max(m, sq[j & M]); return m; };
    const learn = n => { let mx = 0, s = 0; for (let j = n - 2 * FS; j < n; j++) { mx = Math.max(mx, mw[j & M]); s += mw[j & M]; } d.spki = mx / 3; d.npki = s / (2 * FS) / 2; d.thr = d.npki + .25 * (d.spki - d.npki); };
    function qrs(i, v, back) {
      d.spki = back ? .25 * v + .75 * d.spki : .125 * v + .875 * d.spki;
      d.slope = slopeAt(i);
      const lo = i - Math.round(.25 * FS), base = j => raw[j & M] - (raw[lo & M] + (raw[i & M] - raw[lo & M]) * (j - lo) / (i - lo));
      let up = 0, dn = 0; for (let j = lo + 1; j < i; j++) { up = Math.max(up, base(j)); dn = Math.max(dn, -base(j)); }
      d.pv += up - dn; d.nb++;   // R points the way the larger deflection does; decided over the first 8 beats, then kept
      const pol = d.nb <= 8 ? (up >= dn ? 1 : -1) : Math.sign(d.pv) || 1;
      let k = i, best = -Infinity;
      for (let j = lo + 1; j < i; j++) { const y = pol * base(j); if (y > best) { best = y; k = j; } }
      const y0 = pol * base(k - 1), y1 = best, y2 = pol * base(k + 1), den = y0 - 2 * y1 + y2, f = den < 0 ? Math.max(-.5, Math.min(.5, .5 * (y0 - y2) / den)) : 0;
      const t = tt[k & M] + f * (f > 0 ? tt[(k + 1) & M] - tt[k & M] : tt[k & M] - tt[(k - 1) & M]);
      const again = t - d.lastT < .25;
      if (d.lastQ >= 0 && !again) { d.rr.push(i - d.lastQ); if (d.rr.length > 8) d.rr.shift(); }
      d.lastQ = i; d.noise = [];
      if (!again) { d.lastT = t; onBeat(t, back); }
    }
    d.push = (x, t) => {
      const n = d.n++;
      raw[n & M] = x; tt[n & M] = t;
      const b = lp(hp(x)); bp[n & M] = b;
      const s = n >= 4 ? (2 * b + bp[(n - 1) & M] - bp[(n - 3) & M] - 2 * bp[(n - 4) & M]) * FS / 8 : 0;
      sq[n & M] = s * s; d.sum += s * s - (n >= W ? sq[(n - W) & M] : 0); mw[n & M] = d.sum / W;
      if (n < L1) {
        if (n >= L0) { d.lmax = Math.max(d.lmax, mw[n & M]); d.lsum += mw[n & M]; }
        if (n === L1 - 1) { d.spki = d.lmax / 3; d.npki = d.lsum / (L1 - L0) / 2; d.thr = d.npki + .25 * (d.spki - d.npki); d.learnt = n; }
        return;
      }
      const i = n - 1, v = mw[i & M];
      if (v > mw[(i - 1) & M] && v >= mw[n & M]) {   // a peak of the integral
        const free = d.lastQ < 0 || i - d.lastQ > REF, twave = d.lastQ >= 0 && i - d.lastQ < TW && slopeAt(i) < .5 * d.slope;
        if (v > d.thr && free && !twave) qrs(i, v, false);
        else if (free) { d.npki = .125 * v + .875 * d.npki; if (!twave) d.noise.push([i, v]); }
        d.thr = d.npki + .25 * (d.spki - d.npki);
      }
      if (n - Math.max(d.lastQ, d.learnt) > 3 * FS) { learn(n); d.learnt = n; d.lastQ = -1; d.rr = []; d.noise = []; }
      if (d.rr.length >= 2 && d.lastQ >= 0 && n - d.lastQ > 1.66 * d.rr.reduce((a, b) => a + b) / d.rr.length) {
        const c = d.noise.filter(p => p[1] > d.thr / 2 && p[0] - d.lastQ > REF).sort((a, b) => b[1] - a[1])[0];
        if (c && n - c[0] > Math.round(.1 * FS)) { qrs(c[0], c[1], true); d.thr = d.npki + .25 * (d.spki - d.npki); }
      }
    };
    return d;
  }

  // Breathing from the strap's accelerometer: the chest's rise and fall tilts the strap by a few mg against gravity.
  // 10 Hz means, each axis bandpassed .05 to .7 Hz, projected on the direction that moved most over the last 30 s
  // (power iteration on the 3×3 covariance once a second, sign kept), in SDs of the last 30 s. Movement swamps it;
  // the predictor then gives it no weight. onOut(level, slope, breaths per minute, t) at 10 Hz.
  function breather(onOut) {
    const D = 20, N = 300, X = [0, 1, 2].map(() => new Float32Array(N)), y = new Float32Array(N), tt = new Float64Array(N);
    const f = [0, 1, 2].map(() => { const h = biquad('hp', .05, 10), l = biquad('lp', .7, 10); return x => l(h(x)); });
    const b = { n: 0, y, tt, N, sd: 0, sdd: 0, rate: NaN, ups: [] };
    let s = [0, 0, 0], k = 0, ts = 0, x0 = null, u = [0, 0, 1], hi = false;
    const slope = q => (y[q % N] - y[(q - 2) % N]) / b.sdd;
    b.push = (v, t) => {
      if (!x0) x0 = v.slice();   // relative to the first sample, so gravity is no step for the highpass
      for (let a = 0; a < 3; a++) s[a] += v[a] - x0[a];
      ts += t; if (++k < D) return;
      const q = b.n++, i = q % N, xs = s.map((v, a) => f[a](v / D)), T = ts / D; s = [0, 0, 0]; k = 0; ts = 0;
      for (let a = 0; a < 3; a++) X[a][i] = xs[a];
      y[i] = u[0] * xs[0] + u[1] * xs[1] + u[2] * xs[2]; tt[i] = T;
      const m = Math.min(b.n, N);
      if (b.n % 10 === 0 && b.n >= 50) {
        const C = [0, 1, 2].map(p => [0, 1, 2].map(r => { let c = 0; for (let j = 0; j < m; j++) c += X[p][j] * X[r][j]; return c; }));
        let w = u; for (let it = 0; it < 20; it++) { const z = C.map(r => r[0] * w[0] + r[1] * w[1] + r[2] * w[2]), l = Math.hypot(...z) || 1; w = z.map(c => c / l); }
        if (w[0] * u[0] + w[1] * u[1] + w[2] * u[2] < 0) w = w.map(c => -c);
        u = w;
        let v2 = 0, d2 = 0; for (let j = b.n - m + 2; j < b.n; j++) { v2 += y[j % N] ** 2; d2 += (y[j % N] - y[(j - 2) % N]) ** 2; }
        b.sd = Math.sqrt(v2 / (m - 2)); b.sdd = Math.sqrt(d2 / (m - 2));
      }
      if (!b.sd) return;
      if (!hi && y[i] > .3 * b.sd) { hi = true; b.ups.push(T); } else if (hi && y[i] < -.3 * b.sd) hi = false;
      while (b.ups.length && b.ups[0] < T - 30) b.ups.shift();
      const U = b.ups; b.rate = U.length >= 3 ? 60 * (U.length - 1) / (U[U.length - 1] - U[0]) : NaN;
      onOut(y[i] / b.sd, slope(q), b.rate, T);
    };
    b.at = t => {   // [level, slope] from the last sample not after t; null if that is over .5 s old or the scales aren't known yet
      if (b.n < 100 || !b.sd) return null;
      for (let q = b.n - 1; q >= b.n - 20; q--) if (tt[q % N] <= t) return t - tt[q % N] < .5 ? [y[q % N] / b.sd, slope(q)] : null;
      return null;
    };
    return b;
  }

  // Beat intervals and their prediction. On a VR participant's 30 min ECG (CLAUDE-LOG) no model of the intervals alone beat
  // "the last interval again" one beat ahead; the AR(4) used before erred 9% more. Breathing drives most of the variation
  // (RSA), so the next interval and the one after are regressed on the last interval and the breathing's level and slope at
  // the last beat (ridge on standardised columns over the last 20 intervals, refit every beat). Without breathing that is a
  // plain AR(1). The heartbeat glow follows whichever of model and last interval erred less over the last 30 beats.
  const HIST = 20, CMP = 30;
  function solve(A, b) {   // Gauss with partial pivoting; A is small
    const n = b.length; A = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  function ridge(X, y, lam) {   // returns the fitted function; columns standardised, intercept not penalised
    const n = y.length, p = X[0].length, my = y.reduce((a, b) => a + b) / n, mx = [], sx = [];
    for (let j = 0; j < p; j++) { let s = 0, v = 0; for (const r of X) s += r[j]; mx[j] = s / n; for (const r of X) v += (r[j] - mx[j]) ** 2; sx[j] = Math.sqrt(v / n) || 1; }
    const A = [...Array(p)].map(() => Array(p).fill(0)), b = Array(p).fill(0);
    X.forEach((r, i) => { const z = r.map((v, j) => (v - mx[j]) / sx[j]); for (let j = 0; j < p; j++) { b[j] += z[j] * (y[i] - my); for (let k = 0; k < p; k++) A[j][k] += z[j] * z[k]; } });
    for (let j = 0; j < p; j++) A[j][j] += lam * n;
    const w = solve(A, b);
    return x => my + x.reduce((s, v, j) => s + w[j] * (v - mx[j]) / sx[j], 0);
  }
  function model(I, F, k) {   // the interval k beats after the last one; F[j]: breathing at the beat that ends interval j
    const X = [], y = [], L = I.length - 1;
    for (let j = 0; j + k <= L; j++) { X.push([I[j], ...F[j]]); y.push(I[j + k]); }
    return ridge(X, y, .1)([I[L], ...F[L]]);
  }
  const median = x => { const s = [...x].sort((a, b) => a - b); return s[s.length >> 1]; };
  const rms = e => e.length ? Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length) : NaN;

  function predictor() {
    const h = { I: [], F: [], beats: [], err: { m1: [], m2: [], nv1: [], nv2: [] }, use: 'nv' };
    h.beat = (t, back, f) => {   // f: breathing [level, slope] at t, or null; returns the row for the Beats stream
      const B = h.beats, prev = h.gap ? null : B[B.length - 1], ibi = prev ? t - prev.t : NaN; h.gap = false;
      const med = h.I.length >= 5 ? median(h.I.slice(-9)) : NaN;
      const clean = ibi > .3 && ibi < 2 && !(Math.abs(ibi - med) > .25 * med) && !back;
      if (prev) { h.I.push(clean ? ibi : (med || ibi)); h.F.push(f || [0, 0]); }   // an artefact keeps the history's rhythm with the median
      if (h.I.length > HIST) { h.I.shift(); h.F.shift(); }
      const I = h.I, last = I[I.length - 1], mean = I.reduce((a, b) => a + b, 0) / I.length;
      const p = I.length >= 12 ? [model(I, h.F, 1), model(I, h.F, 2)] : [last, last];
      const b = { t, ibi, clean, f, m: I.length ? [1, 2, 3, 4, 5, 6].map(j => t + p[0] + (j > 1 ? p[1] : 0) + Math.max(0, j - 2) * mean) : [], nv: I.length ? [1, 2, 3, 4, 5, 6].map(j => t + j * last) : [] };
      const ok = clean && B.length >= 2 && B.slice(-2).every(x => x.clean), E = h.err;
      if (ok && B[B.length - 1].m.length) { E.m1.push(t - B[B.length - 1].m[0]); E.nv1.push(t - B[B.length - 1].nv[0]); }
      if (ok && B[B.length - 2].m.length) { E.m2.push(t - B[B.length - 2].m[1]); E.nv2.push(t - B[B.length - 2].nv[1]); }
      for (const k in E) if (E[k].length > 300) E[k].shift();
      h.use = E.m1.length >= 10 && rms(E.m1.slice(-CMP)) < rms(E.nv1.slice(-CMP)) ? 'm' : 'nv';
      B.push(b); if (B.length > 400) B.shift();
      const ms = v => v === undefined ? NaN : v * 1000;
      return [ms(ibi), I.length ? ms(p[0]) : NaN, I.length ? ms(p[1]) : NaN, ms(last), clean ? 0 : back ? 2 : 1, f ? f[0] : NaN, h.use === 'm' ? 1 : 0];
    };
    h.cut = () => { h.gap = true; };
    h.next = (t, k = 0) => {   // the first beat after t (k = 0), or the one after it (k = 1)...: the last detected one, then the predictions
      const b = h.beats[h.beats.length - 1]; if (!b) return NaN;
      const f = [b.t, ...b[h.use]].filter(x => x > t); return f.length > k ? f[k] : NaN;
    };
    return h;
  }

  // HRV over clean intervals (successive differences only between neighbouring clean ones). Heart rate from the last beat and
  // as the 10 s mean of 60/IBI (the IK25 PolarBelt hackathon code's); RMSSD, SDNN, pNN50, SD1, SD2 over 60 s; that code's score
  // ln(RMSSD in ms) / 6.5 × 100; LF (.04-.15 Hz), HF (.15-.4 Hz) and LF/HF over 120 s like that code: intervals linearly
  // resampled at 4 Hz, Welch with 32 s Hann segments, half overlapping, trapezoid sums. Shown once 60 s of beats are in.
  function hrv(B, now) {
    const o = {}, mean = a => a.reduce((s, v) => s + v, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
    const ok = B.filter(b => b.clean), L = ok[ok.length - 1], w10 = ok.filter(b => b.t > now - 10);
    o.hr = L && L.t > now - 5 ? 60 / L.ibi : NaN;
    o.hr10 = w10.length ? mean(w10.map(b => 60 / b.ibi)) : NaN;
    const W = B.filter(b => b.t > now - 60), I = W.filter(b => b.clean).map(b => b.ibi * 1000), d = [];
    for (let i = 1; i < W.length; i++) if (W[i].clean && W[i - 1].clean) d.push((W[i].ibi - W[i - 1].ibi) * 1000);
    if (I.length >= 20 && d.length >= 10) {
      o.rmssd = Math.sqrt(mean(d.map(v => v * v))); o.sdnn = sd(I); o.pnn50 = 100 * d.filter(v => Math.abs(v) > 50).length / d.length;
      o.score = Math.max(0, Math.min(100, Math.log(o.rmssd) / 6.5 * 100)); o.sd1 = sd(d) / Math.SQRT2; o.sd2 = Math.sqrt(Math.max(0, 2 * o.sdnn ** 2 - o.sd1 ** 2));
    }
    const T = B.filter(b => b.clean && b.t > now - 120);
    if (T.length > 20 && T[T.length - 1].t - T[0].t >= 60) {
      const fs = 4, S = 128, n = Math.floor((T[T.length - 1].t - T[0].t) * fs), x = new Float64Array(n);
      for (let i = 0, j = 0; i < n; i++) { const t = T[0].t + i / fs; while (T[j + 1].t < t) j++; x[i] = 1000 * (T[j].ibi + (T[j + 1].ibi - T[j].ibi) * (t - T[j].t) / (T[j + 1].t - T[j].t)); }
      const P = new Float64Array(14); let k = 0, U = 0;
      for (let i = 0; i < S; i++) U += (.5 - .5 * Math.cos(2 * Math.PI * i / S)) ** 2;
      for (let s0 = 0; s0 + S <= n; s0 += S / 2, k++) {
        let m = 0; for (let i = 0; i < S; i++) m += x[s0 + i]; m /= S;
        for (let f = 1; f < 14; f++) { let re = 0, im = 0; for (let i = 0; i < S; i++) { const v = (x[s0 + i] - m) * (.5 - .5 * Math.cos(2 * Math.PI * i / S)); re += v * Math.cos(2 * Math.PI * f * i / S); im -= v * Math.sin(2 * Math.PI * f * i / S); } P[f] += 2 * (re * re + im * im) / (fs * U); }
      }
      const band = (a, b) => { const f = []; for (let i = 1; i < 14; i++) if (i * fs / S >= a && i * fs / S <= b) f.push(i); let s = 0; for (let i = 1; i < f.length; i++) s += (P[f[i]] + P[f[i - 1]]) / 2 / k * fs / S; return s; };
      o.lf = band(.04, .15); o.hf = band(.15, .4); o.lfhf = o.lf / o.hf;
    }
    return o;
  }

  // Chest muscle activity from the ECG (after the IK25 PolarBelt hackathon code): 40 Hz highpass (4th order), mains notch, then the mean |x|
  // over the last second, leaving out -50 to +100 ms around each R wave. Measured on a VR recording's ECG (CLAUDE-LOG): the QRS
  // raises the highpassed |x| 1.5 to 7 times from -40 to +65 ms; that code's interpolation from -75 to +25 ms misses the S wave,
  // and filling the gap with a line puts a dip into the envelope every beat. Runs .5 s behind, so a beat found late is still
  // left out. onOut(µV, t) at 10 Hz.
  function emg(onOut) {
    const N = 512, M = N - 1, DL = Math.round(.5 * FS), y = new Float32Array(N), tt = new Float64Array(N), g = new Uint8Array(N);
    const a = biquad('hp', 40, FS, .5412), c = biquad('hp', 40, FS, 1.3066), no = biquad('notch', 50, FS, 10), e = { n: 0, y, tt, g, M, DL, R: [], s: 0, k: 0 };
    e.beat = t => { e.R.push(t); if (e.R.length > 8) e.R.shift(); };
    e.push = (x, t) => {
      const n = e.n++; y[n & M] = no(c(a(x))); tt[n & M] = t;
      const j = n - DL; if (j < 0) return;
      const tj = tt[j & M]; g[j & M] = e.R.some(r => tj > r - .05 && tj < r + .1) ? 1 : 0;
      if (!g[j & M]) { e.s += Math.abs(y[j & M]); e.k++; }
      const o = j - FS; if (o >= 0 && !g[o & M]) { e.s -= Math.abs(y[o & M]); e.k--; }
      if (j % 13 === 0) onOut(e.k > FS / 4 ? e.s / e.k : NaN, tj);
    };
    return e;
  }

  const H = { detector, breather, predictor, hrv, emg, biquad, FS };
  if (typeof REC === 'undefined') return H;

  // ---- in the page: streams, the live view
  const now = () => performance.now() / 1000, mk = a => a.map(([label, unit]) => ({ label, unit }));
  const S = REC.stream({ name: 'Beats', type: 'Beats', rate: 0, format: 'float32',
    channels: mk([['ibi', 'ms'], ['pred1', 'ms, next interval, model'], ['pred2', 'ms, the one after, model'], ['naive', 'ms, last clean interval'], ['flag', '0 clean, 1 artefact, 2 searchback'],
      ['breath', 'breathing level at this beat, SD'], ['use', '1 model, 0 last interval: what the heartbeat glow follows']]),
    desc: { note: 'one sample per detected R wave, stamped with its time; predictions are made at this beat (ridge regression on the last 20 intervals and the breathing)' } });
  const SH = REC.stream({ name: 'HRV', type: 'HRV', rate: 1, format: 'float32',
    channels: mk([['hr', 'bpm, last beat'], ['hr10', 'bpm, mean of 60/IBI over 10 s'], ['strap', 'bpm, from the strap'], ['rmssd', 'ms, 60 s'], ['sdnn', 'ms, 60 s'], ['pnn50', '%, 60 s'],
      ['score', 'ln(RMSSD)/6.5*100'], ['sd1', 'ms, 60 s'], ['sd2', 'ms, 60 s'], ['lf', 'ms², 120 s'], ['hf', 'ms², 120 s'], ['lfhf', 'ratio']]),
    desc: { note: 'clean intervals only; LF/HF from intervals resampled at 4 Hz, Welch with 32 s Hann segments' } });
  const SE = REC.stream({ name: 'ChestEMG', type: 'EMG', rate: 10, format: 'float32', channels: mk([['emg', 'microvolts']]),
    desc: { note: 'mean |ECG highpassed at 40 Hz, 50 Hz notched| over the last 1 s, leaving out -50 to +100 ms around each R wave; stamped with the last sample used (0.5 s behind)' } });
  const SB = REC.stream({ name: 'Breathing', type: 'Respiration', rate: 10, format: 'float32', channels: mk([['level', 'SD of the last 30 s'], ['slope', 'SD'], ['rate', 'breaths per minute']]),
    desc: { note: 'strap accelerometer, 10 Hz means bandpassed .05 to .7 Hz, projected on the direction that moved most over the last 30 s' } });
  const pr = predictor(), acc = REC.ring(3, 2048), em = REC.ring(1, 700);
  const br = breather((l, s, r, t) => SB.push([l, s, r], t));
  // after a gap in the ECG (dropout, lost frame) the detector learns afresh and the interval across the gap is not a beat
  let det, mg;
  const fresh = () => { mg = emg((v, t) => { SE.push([v], t); em.push([v], t); }); det = detector((t, back) => { mg.beat(t); S.push(pr.beat(t, back, br.at(t)), t); }); };
  fresh(); let lastT = -Infinity;
  H.push = (x, t) => { if (t - lastT > .1) { fresh(); pr.cut(); } lastT = t; det.push(x, t); mg.push(x, t); };
  H.acc = (v, t) => { br.push(v, t); acc.push(v, t); };
  H.next = pr.next;
  H.ibi = () => pr.I.length ? median(pr.I.slice(-10)) : NaN;
  H.strap = NaN;
  let hv = {};
  setInterval(() => {   // only while beats arrive
    const B = pr.beats, t = now(); if (!B.length || B[B.length - 1].t < t - 3) return;
    hv = hrv(B, t);
    SH.push(['hr', 'hr10', 'strap', 'rmssd', 'sdnn', 'pnn50', 'score', 'sd1', 'sd2', 'lf', 'hf', 'lfhf'].map(k => k === 'strap' ? H.strap : hv[k] ?? NaN), t);
  }, 1000);

  // Live view for teaching: the detector's stages, the prediction and its errors, breathing, HRV, chest muscles.
  const COL = { tx: '#dfe8ff', dim: 'rgba(223,232,255,.45)', ecg: '#9fd0ff', r: '#ff6b7a', m: '#ffd36b', nv: '#8be0a4', thr: '#ff9a9a' }, AX = ['#9fd0ff', '#8be0a4', '#ffd36b'];
  const SPAN = 6, AHEAD = 1.5;
  H.show = REC.view('heartv', ['Detector', 'Prediction', 'Breathing', 'HRV', 'Muscles'], (cx, W, Hh, tab, t) => {
    const label = (s, x, y, c) => { cx.fillStyle = c || COL.tx; cx.fillText(tr0(s), x, y); };
    const x0 = 10, x1 = W - 10, lb = pr.beats[pr.beats.length - 1], Y = f => 18 + f * (Hh - 36);
    const foot = lb && lb.ibi > 0 ? Math.round(60 / lb.ibi) : '–';
    label(`${tr0('heart rate')} ${foot} · ${tr0('beats')} ${pr.beats.length} · ${tr0('the glow follows')} ${tr0(pr.use === 'm' ? 'the model' : 'the last interval')}`, x0, Hh - 6, COL.dim);
    if (tab === 0) {
      const tx = s => x0 + (s - (t - SPAN)) / (SPAN + AHEAD) * (x1 - x0), rg = { n: det.n, N: det.M + 1, t: det.tt, v: [det.raw, det.bp, det.mw] };
      cx.strokeStyle = COL.dim; cx.setLineDash([3, 3]); cx.beginPath(); cx.moveTo(tx(t), Y(0)); cx.lineTo(tx(t), Y(1)); cx.stroke(); cx.setLineDash([]);
      label('now', tx(t) + 4, 12, COL.dim);
      const rows = [[.04, .3], [.38, .6], [.68, .98]].map(([a, b]) => [Y(a), Y(b)]);
      const tr = (c, [y0, y1]) => REC.plot(cx, rg, c, t - SPAN, t + AHEAD, x0, x1, y0, y1, COL.ecg);
      tr(0, rows[0]); label('ECG (µV), R waves found, beats predicted', x0, rows[0][0] - 4);
      for (const b of pr.beats) if (b.t > t - SPAN) { cx.fillStyle = COL.r; cx.beginPath(); cx.arc(tx(b.t), rows[0][0] + 6, 3.5, 0, 7); cx.fill(); }
      if (lb) for (const [arr, col, dy] of [[lb.m, COL.m, 0], [lb.nv, COL.nv, 8]]) for (const s of arr) if (s < t + AHEAD) {
        cx.strokeStyle = col; cx.beginPath(); cx.moveTo(tx(s), rows[0][0] + dy); cx.lineTo(tx(s), rows[0][0] + 6 + dy); cx.stroke(); }
      tr(1, rows[1]); label('bandpass 5–15 Hz', x0, rows[1][0] - 4);
      const ty = tr(2, rows[2]); label('slope squared, summed over 150 ms; threshold', x0, rows[2][0] - 4);
      if (ty && det.thr < Infinity) { cx.strokeStyle = COL.thr; cx.setLineDash([5, 4]); cx.beginPath(); cx.moveTo(x0, ty(det.thr)); cx.lineTo(tx(t), ty(det.thr)); cx.stroke(); cx.setLineDash([]); }
    } else if (tab === 1) {
      // the last 40 intervals and the next two as predicted; below, the errors 1 and 2 beats ahead
      const y0 = Y(.06), y1 = Y(.5), B = pr.beats.slice(-41).filter(b => b.ibi > 0);
      label('beat intervals (ms): measured, model, last interval', x0, y0 - 6);
      if (B.length > 1) {
        const vals = B.map(b => b.ibi), lo = Math.min(...vals) - .03, hi = Math.max(...vals) + .03, iy = v => y1 - (v - lo) / (hi - lo) * (y1 - y0), ix = i => x0 + 30 + i / 42 * (x1 - x0 - 30);
        cx.fillStyle = COL.dim; cx.fillText(Math.round(hi * 1000), x0, y0 + 10); cx.fillText(Math.round(lo * 1000), x0, y1);
        B.forEach((b, i) => { cx.fillStyle = b.clean ? COL.ecg : COL.r; cx.beginPath(); cx.arc(ix(i), iy(b.ibi), 2.6, 0, 7); cx.fill(); });
        const L = B[B.length - 1];
        if (L.m.length) {
          [L.m[0] - L.t, L.m[1] - L.m[0]].forEach((v, j) => { cx.strokeStyle = COL.m; cx.beginPath(); cx.arc(ix(B.length + j), iy(v), 3.5, 0, 7); cx.stroke(); });
          [0, 1].forEach(j => { cx.strokeStyle = COL.nv; cx.strokeRect(ix(B.length + j) - 3, iy(L.nv[0] - L.t) - 3, 6, 6); });
        }
      }
      const hw = (x1 - x0) / 2;
      [['1 beat ahead', 'm1', 'nv1'], ['2 beats ahead', 'm2', 'nv2']].forEach(([s, a, v], j) => {
        const X0 = x0 + j * hw, X1 = X0 + hw - 16, Y0 = Y(.6), Y1 = Y(.82), R = .15;
        label(s, X0, Y0 - 6);
        for (const [k, col, dy] of [[a, COL.m, 0], [v, COL.nv, 1]]) {
          const e = pr.err[k], bins = Array(15).fill(0); for (const x of e) bins[Math.max(0, Math.min(14, Math.floor((x + R) / (2 * R) * 15)))]++;
          const m = Math.max(1, ...bins), bw = (X1 - X0) / 15;
          cx.fillStyle = col; cx.globalAlpha = .55; bins.forEach((c, i) => cx.fillRect(X0 + i * bw + dy * bw / 2, Y1 - c / m * (Y1 - Y0), bw / 2 - 1, c / m * (Y1 - Y0))); cx.globalAlpha = 1;
          const r = rms(e) * 1000;
          cx.fillStyle = col; cx.fillText(tr0(dy ? 'last interval' : 'model') + ' ' + (isNaN(r) ? '–' : Math.round(r) + ' ms'), X0, Y1 + 30 + dy * 14);
        }
        cx.fillStyle = COL.dim; cx.fillText('−150', X0, Y1 + 14); cx.fillText('+150 ms', X1 - 44, Y1 + 14);
      });
    } else if (tab === 2) {
      const T0 = t - 30, y0 = Y(.06), y1 = Y(.52), rg = { n: br.n, N: br.N, t: br.tt, v: [br.y] };
      label('breathing (strap tilt) and beat intervals, last 30 s', x0, y0 - 6);
      REC.plot(cx, rg, 0, T0, t, x0, x1, y0, y1, COL.m);
      const B = pr.beats.filter(b => b.t > T0 && b.clean);
      if (B.length > 1) {
        const lo = Math.min(...B.map(b => b.ibi)), hi = Math.max(...B.map(b => b.ibi)) + 1e-3;
        cx.fillStyle = COL.ecg; for (const b of B) { cx.beginPath(); cx.arc(x0 + (b.t - T0) / 30 * (x1 - x0), y1 - (b.ibi - lo) / (hi - lo) * (y1 - y0), 2.6, 0, 7); cx.fill(); }
      }
      label(`${tr0('breaths per minute')} ${isNaN(br.rate) ? '–' : br.rate.toFixed(1)}`, x0, y1 + 16, COL.m);
      label('strap accelerometer (mg), last 10 s', x0, Y(.66) - 6);
      [0, 1, 2].forEach(c => { const a = Y(.66 + c * .11); REC.plot(cx, acc, c, t - 10, t, x0 + 16, x1, a, a + Y(.1) - Y(0), AX[c]); label('xyz'[c], x0, a + 12, AX[c]); });
    } else if (tab === 3) {
      const f = (v, d = 0) => v === undefined || isNaN(v) ? '–' : v.toFixed(d);
      const L = [['heart rate, last beat', f(hv.hr), 'bpm'], ['heart rate, mean over 10 s', f(hv.hr10), 'bpm'], ['heart rate from the strap', f(H.strap), 'bpm'],
        ['RMSSD, 60 s', f(hv.rmssd), 'ms'], ['SDNN, 60 s', f(hv.sdnn), 'ms'], ['pNN50, 60 s', f(hv.pnn50), '%'], ['HRV score, ln(RMSSD) / 6.5', f(hv.score), ''],
        ['SD1, 60 s', f(hv.sd1), 'ms'], ['SD2, 60 s', f(hv.sd2), 'ms'], ['LF .04–.15 Hz, 120 s', f(hv.lf), 'ms²'], ['HF .15–.4 Hz, 120 s', f(hv.hf), 'ms²'], ['LF/HF', f(hv.lfhf, 2), '']];
      const two = W > 520, rowH = Math.min(22, (Hh - 50) / (two ? 6 : 12));
      L.forEach(([s, v, u], i) => { const c = two && i >= 6 ? 1 : 0, x = x0 + c * W / 2, y = 24 + (i - c * 6) * rowH; label(s, x, y, COL.dim); label(v + (u ? ' ' + u : ''), x + (two ? Math.min(190, W / 2 - 70) : Math.min(210, W - 110)), y); });
      label('clean intervals only; frequency values after 60 s', x0, 24 + (two ? 6 : 12) * rowH + 8, COL.dim);
    } else {
      const y0 = Y(.06), y1 = Y(.44);
      const v = em.n ? em.v[0][(em.n - 1) % em.N] : NaN;
      label(`${tr0('chest muscles: mean |ECG above 40 Hz| (µV), last 60 s')}: ${isNaN(v) ? '–' : v.toFixed(1)}`, x0, y0 - 6);
      REC.plot(cx, em, 0, t - 60, t, x0, x1, y0, y1, COL.m);
      const j = mg.n - 1 - mg.DL, T1 = mg.tt[j & mg.M], T0 = T1 - 3, a0 = Y(.56), a1 = Y(.96), xt = s => x0 + (s - T0) / 3 * (x1 - x0);
      label('ECG above 40 Hz, last 3 s; shaded: left out around R', x0, a0 - 6);
      if (j > 0) {
        cx.fillStyle = 'rgba(255,107,122,.18)'; for (let i = Math.max(0, j - 390); i <= j; i++) if (mg.g[i & mg.M]) cx.fillRect(xt(mg.tt[i & mg.M]) - 2, a0, 4, a1 - a0);
        const rg = { n: j + 1, N: mg.M + 1, t: mg.tt, v: [mg.y] };
        REC.plot(cx, rg, 0, T0, T1, x0, x1, a0, a1, COL.ecg);
      }
    }
  });
  return H;
})();
if (typeof module !== 'undefined') module.exports = HEART;
