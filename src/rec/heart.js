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
  // (power iteration on the 3×3 covariance once a second, sign kept), in SDs of the last 30 s.
  // Movement swamps it: a 0.1 s block whose own SD (over the axes) or step from the last block exceeds P.motion mg marks
  // movement, held P.hold s. Meanwhile the filters get the last still level, and afterwards the new level is offset to it, so
  // a new posture is no step. onOut(level, slope, breaths per minute, moving, t) at 10 Hz; level and slope NaN while moving.
  function breather(onOut, P = { motion: 30, hold: 2 }) {
    const D = 20, N = 300, X = [0, 1, 2].map(() => new Float32Array(N)), y = new Float32Array(N), tt = new Float64Array(N), mv = new Uint8Array(N);
    const f = [0, 1, 2].map(() => { const h = biquad('hp', .05, 10), l = biquad('lp', .7, 10); return x => l(h(x)); });
    const b = { n: 0, y, tt, mv, N, sd: 0, sdd: 0, rate: NaN, ups: [] };
    let s = [0, 0, 0], s2 = [0, 0, 0], k = 0, ts = 0, x0 = null, u = [0, 0, 1], hi = false, pm = null, held = -Infinity, feed = null, off = [0, 0, 0], was = false;
    const slope = q => (y[q % N] - y[(q - 2) % N]) / b.sdd;
    b.push = (v, t) => {
      if (!x0) x0 = v.slice();   // relative to the first sample, so gravity is no step for the highpass
      for (let a = 0; a < 3; a++) { const d = v[a] - x0[a]; s[a] += d; s2[a] += d * d; }
      ts += t; if (++k < D) return;
      const T = ts / D, m = s.map(x => x / D), sdv = Math.sqrt(s2.reduce((q, x, a) => q + Math.max(0, x / D - m[a] ** 2), 0)), jump = pm ? Math.hypot(...m.map((x, a) => x - pm[a])) : 0;
      pm = m; s = [0, 0, 0]; s2 = [0, 0, 0]; k = 0; ts = 0;
      if (sdv > P.motion || jump > P.motion) held = T + P.hold;
      const moving = T < held;
      if (!moving) { if (was && feed) off = feed.map((x, a) => x - m[a]); feed = m.map((x, a) => x + off[a]); }
      was = moving;
      const q = b.n++, i = q % N, xs = (feed || m).map((v, a) => f[a](v));
      for (let a = 0; a < 3; a++) X[a][i] = xs[a];
      y[i] = u[0] * xs[0] + u[1] * xs[1] + u[2] * xs[2]; tt[i] = T; mv[i] = moving ? 1 : 0;
      const n = Math.min(b.n, N);
      if (b.n % 10 === 0 && b.n >= 50) {
        const C = [0, 1, 2].map(p => [0, 1, 2].map(r => { let c = 0; for (let j = 0; j < n; j++) c += X[p][j] * X[r][j]; return c; }));
        let w = u; for (let it = 0; it < 20; it++) { const z = C.map(r => r[0] * w[0] + r[1] * w[1] + r[2] * w[2]), l = Math.hypot(...z) || 1; w = z.map(c => c / l); }
        if (w[0] * u[0] + w[1] * u[1] + w[2] * u[2] < 0) w = w.map(c => -c);
        u = w;
        let v2 = 0, d2 = 0; for (let j = b.n - n + 2; j < b.n; j++) { v2 += y[j % N] ** 2; d2 += (y[j % N] - y[(j - 2) % N]) ** 2; }
        b.sd = Math.sqrt(v2 / (n - 2)); b.sdd = Math.sqrt(d2 / (n - 2));
      }
      if (!b.sd) return;
      if (!moving) { if (!hi && y[i] > .3 * b.sd) { hi = true; b.ups.push(T); } else if (hi && y[i] < -.3 * b.sd) hi = false; }
      while (b.ups.length && b.ups[0] < T - 30) b.ups.shift();
      const U = b.ups; b.rate = U.length >= 3 ? 60 * (U.length - 1) / (U[U.length - 1] - U[0]) : NaN;
      onOut(moving ? NaN : y[i] / b.sd, moving ? NaN : slope(q), b.rate, moving ? 1 : 0, T);
    };
    b.at = t => {   // [level, slope] from the last sample not after t; null if that is over .5 s old, moving, or the scales aren't known yet
      if (b.n < 100 || !b.sd) return null;
      for (let q = b.n - 1; q >= b.n - 20; q--) if (tt[q % N] <= t) return t - tt[q % N] < .5 && !mv[q % N] ? [y[q % N] / b.sd, slope(q)] : null;
      return null;
    };
    return b;
  }

  // Beat intervals and their prediction, 1 and 2 beats ahead, by four models refitted every beat on the last P.hist intervals:
  //  nv   the last interval again;
  //  ar   ridge on the last two intervals: an alternation of short and long beats shows as I(n+1) ≈ I(n-1), I(n+2) ≈ I(n);
  //  rsa  ar plus the breathing wave in the intervals themselves: a sinusoid (.1 to .5 Hz) plus line fitted to the last P.rsaw
  //       intervals against beat time, its wave at the next beats; works when the strap moves;
  //  acc  ar plus the strap's breathing level and slope at the beat; unavailable while the strap moves.
  // Ridge on standardised columns, λ .1. On a VR participant's 30 min ECG (CLAUDE-LOG) none beat nv one beat ahead (nv 37.6 ms
  // rms, ar 38.9 to 40.4, ar plus a fitted sinusoid 38.6). The glow follows the model whose rms error over the last P.cmp beats,
  // relative to nv's on the same beats, is lowest and below 1; otherwise nv.
  const MODELS = ['nv', 'ar', 'rsa', 'acc'], PDEF = { hist: 20, cmp: 30, rsaw: 15, force: 'auto' };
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
  function pred(I, fe, k) {   // interval k beats after the last, regressed on the features fe(j, k) of interval j (null: no row)
    const L = I.length - 1, cur = fe(L, k), X = [], y = [];
    if (!cur) return NaN;
    for (let j = 0; j + k <= L; j++) { const x = fe(j, k); if (x) { X.push(x); y.push(I[j + k]); } }
    return X.length >= 8 ? ridge(X, y, .1)(cur) : NaN;
  }
  function osc(T, I, W, t1, t2) {   // the breathing wave in the last W intervals (ending at times T), at times t1 and t2
    const n = I.length; if (n < W || W < 6) return null;
    const t0 = T[n - 1]; let best = null;
    for (let f = .1; f < .505; f += .01) {
      const w = 2 * Math.PI * f, A = [...Array(4)].map(() => Array(4).fill(0)), b = Array(4).fill(0), R = [];
      for (let j = n - W; j < n; j++) { const s = T[j] - t0, x = [1, s, Math.cos(w * s), Math.sin(w * s)]; R.push([x, I[j]]); for (let p = 0; p < 4; p++) { b[p] += x[p] * I[j]; for (let q = 0; q < 4; q++) A[p][q] += x[p] * x[q]; } }
      for (let p = 0; p < 4; p++) A[p][p] += 1e-9;
      const c = solve(A, b), rss = R.reduce((s, [x, v]) => s + (v - x.reduce((a, xi, p) => a + xi * c[p], 0)) ** 2, 0);
      if (!best || rss < best.rss) best = { rss, w, c };
    }
    const o = t => best.c[2] * Math.cos(best.w * (t - t0)) + best.c[3] * Math.sin(best.w * (t - t0));
    return [o(t1), o(t2)];
  }
  const median = x => { const s = [...x].sort((a, b) => a - b); return s[s.length >> 1]; };
  const rms = e => e.length ? Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length) : NaN;

  function predictor(P = PDEF) {
    // err[m][k-1]: [error of m, error of nv] k beats ahead, on the same beats; err.use: the same for the model the glow followed
    const h = { I: [], T: [], F: [], O: [], beats: [], err: { use: [] }, use: 'nv', from: 0 };
    for (const m of MODELS) h.err[m] = [[], []];
    h.score = m => { const e = h.err[m][0].slice(-P.cmp); return e.length >= 10 ? rms(e.map(x => x[0])) / rms(e.map(x => x[1])) : NaN; };
    h.beat = (t, back, f) => {   // f: breathing [level, slope] at t, or null; returns the row for the Beats stream
      const B = h.beats, prev = h.gap ? null : B[B.length - 1], ibi = prev ? t - prev.t : NaN; h.gap = false;
      const med = h.I.length >= 5 ? median(h.I.slice(-9)) : NaN;
      const clean = ibi > .3 && ibi < 2 && !(Math.abs(ibi - med) > .25 * med) && !back;
      const I = h.I, T = h.T, F = h.F, O = h.O;
      if (prev) {   // an artefact keeps the history's rhythm with the median
        I.push(clean ? ibi : (med || ibi)); T.push(t); F.push(f);
        const l = I[I.length - 1]; O.push(osc(T, I, P.rsaw, t + l, t + 2 * l));
      }
      while (I.length > P.hist) { I.shift(); T.shift(); F.shift(); O.shift(); }
      const L = I.length - 1, last = I[L], mean = I.reduce((a, b) => a + b, 0) / I.length;
      const fe = { ar: j => j >= 1 ? [I[j], I[j - 1]] : null, rsa: (j, k) => j >= 1 && O[j] ? [I[j], I[j - 1], O[j][k - 1]] : null, acc: j => j >= 1 && F[j] ? [I[j], I[j - 1], ...F[j]] : null };
      const b = { t, ibi, clean, f, p: {} };
      for (const m of MODELS) {
        const p = m === 'nv' ? (L >= 0 ? [last, last] : [NaN]) : [pred(I, fe[m], 1), pred(I, fe[m], 2)];
        b.p[m] = p.every(x => x === x) ? [1, 2, 3, 4, 5, 6].map(j => t + p[0] + (j > 1 ? p[1] : 0) + Math.max(0, j - 2) * mean) : null;
      }
      const ok = clean && B.length >= 2 && B.slice(-2).every(x => x.clean), E = h.err;
      for (const k of [1, 2]) { const q = B[B.length - k]; if (ok && q.p.nv) for (const m of MODELS) if (q.p[m]) E[m][k - 1].push([t - q.p[m][k - 1], t - q.p.nv[k - 1]]); }
      if (ok && prev && prev.p[prev.use]) E.use.push([t - prev.p[prev.use][0], t - prev.p.nv[0]]);
      for (const m of MODELS) for (const e of E[m]) if (e.length > 300) e.shift();
      if (E.use.length > 300) E.use.shift();
      h.use = P.force !== 'auto' ? (b.p[P.force] ? P.force : 'nv') : MODELS.reduce((u, m) => b.p[m] && h.score(m) < (u === 'nv' ? 1 : h.score(u)) ? m : u, 'nv');
      b.use = h.use; B.push(b); if (B.length > 400) B.shift();
      const ms = (m, k) => b.p[m] ? (k ? b.p[m][1] - b.p[m][0] : b.p[m][0] - t) * 1000 : NaN;
      return [ibi * 1000, clean ? 0 : back ? 2 : 1, f ? f[0] : NaN, MODELS.indexOf(h.use), ...MODELS.flatMap(m => [ms(m, 0), ms(m, 1)])];
    };
    h.cut = () => { h.gap = true; };
    h.next = (t, k = 0) => {   // the first beat after t (k = 0), or the one after it (k = 1)...: the last detected one, then the predictions; h.from: 0 detected, 1 + model index
      const b = h.beats[h.beats.length - 1]; if (!b) return NaN;
      const f = [b.t, ...(b.p[h.use] || [])].filter(x => x > t); if (f.length <= k) return NaN;
      h.from = f[k] === b.t ? 0 : MODELS.indexOf(h.use) + 1; return f[k];
    };
    return h;
  }

  // HRV over clean intervals (successive differences only between neighbouring clean ones). Heart rate from the last beat and
  // as the mean of 60/IBI over P.hrw s (the IK25 PolarBelt hackathon code's, 10 s); RMSSD, SDNN, pNN50, SD1, SD2 over P.tw s; that
  // code's score ln(RMSSD in ms) / 6.5 × 100; LF and HF power and LF/HF over P.fw s like that code: intervals linearly resampled at
  // 4 Hz, Welch with P.seg s Hann segments, half overlapping, trapezoid sums. Frequency values once half the window is in.
  function hrv(B, now, P = { hrw: 10, tw: 60, fw: 120, seg: 32, lf0: .04, lf1: .15, hf1: .4 }) {
    const o = {}, mean = a => a.reduce((s, v) => s + v, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
    const ok = B.filter(b => b.clean), L = ok[ok.length - 1], wh = ok.filter(b => b.t > now - P.hrw);
    o.hr = L && L.t > now - 5 ? 60 / L.ibi : NaN;
    o.hr10 = wh.length ? mean(wh.map(b => 60 / b.ibi)) : NaN;
    const W = B.filter(b => b.t > now - P.tw), I = W.filter(b => b.clean).map(b => b.ibi * 1000), d = [];
    for (let i = 1; i < W.length; i++) if (W[i].clean && W[i - 1].clean) d.push((W[i].ibi - W[i - 1].ibi) * 1000);
    if (I.length >= 8 && d.length >= 5) {
      o.rmssd = Math.sqrt(mean(d.map(v => v * v))); o.sdnn = sd(I); o.pnn50 = 100 * d.filter(v => Math.abs(v) > 50).length / d.length;
      o.score = Math.max(0, Math.min(100, Math.log(o.rmssd) / 6.5 * 100)); o.sd1 = sd(d) / Math.SQRT2; o.sd2 = Math.sqrt(Math.max(0, 2 * o.sdnn ** 2 - o.sd1 ** 2));
    }
    const T = B.filter(b => b.clean && b.t > now - P.fw), fs = 4, S = Math.round(P.seg * fs);
    if (T.length > 20 && T[T.length - 1].t - T[0].t >= Math.max(P.seg, P.fw / 2)) {
      const n = Math.floor((T[T.length - 1].t - T[0].t) * fs), x = new Float64Array(n), nb = Math.ceil(P.hf1 * S / fs) + 1;
      for (let i = 0, j = 0; i < n; i++) { const t = T[0].t + i / fs; while (T[j + 1].t < t) j++; x[i] = 1000 * (T[j].ibi + (T[j + 1].ibi - T[j].ibi) * (t - T[j].t) / (T[j + 1].t - T[j].t)); }
      const Pw = new Float64Array(nb + 1); let k = 0, U = 0;
      for (let i = 0; i < S; i++) U += (.5 - .5 * Math.cos(2 * Math.PI * i / S)) ** 2;
      for (let s0 = 0; s0 + S <= n; s0 += S >> 1, k++) {
        let m = 0; for (let i = 0; i < S; i++) m += x[s0 + i]; m /= S;
        for (let f = 1; f <= nb; f++) { let re = 0, im = 0; for (let i = 0; i < S; i++) { const v = (x[s0 + i] - m) * (.5 - .5 * Math.cos(2 * Math.PI * i / S)); re += v * Math.cos(2 * Math.PI * f * i / S); im -= v * Math.sin(2 * Math.PI * f * i / S); } Pw[f] += 2 * (re * re + im * im) / (fs * U); }
      }
      const band = (a, b) => { const f = []; for (let i = 1; i <= nb; i++) if (i * fs / S >= a && i * fs / S <= b) f.push(i); let s = 0; for (let i = 1; i < f.length; i++) s += (Pw[f[i]] + Pw[f[i - 1]]) / 2 / k * fs / S; return s; };
      o.lf = band(P.lf0, P.lf1); o.hf = band(P.lf1, P.hf1); o.lfhf = o.lf / o.hf;
    }
    return o;
  }

  // Chest muscle activity from the ECG (after the IK25 PolarBelt hackathon code): 40 Hz highpass (4th order), mains notch, then the
  // mean |x| over the last P.ew s. Around each R wave (P.pre ms before to P.post after), P.emode: 'gate' leaves those samples out,
  // 'interp' replaces the raw ECG there by a line before filtering (that code's way, which used -75 to +25 ms), 'none' keeps them.
  // Measured on a VR recording's ECG (CLAUDE-LOG): the QRS raises the highpassed |x| 1.5 to 7 times from -40 to +65 ms, and
  // a line puts a dip into the envelope every beat; over 1 s the mean hides both. Runs .5 s behind, so a beat found late is
  // still covered. onOut(µV, t) at 10 Hz.
  function emg(onOut, P = { ew: 1, emode: 'gate', pre: 50, post: 100 }) {
    const N = 2048, M = N - 1, DL = Math.round(.5 * FS), raw = new Float32Array(N), y = new Float32Array(N), tt = new Float64Array(N), g = new Uint8Array(N);
    const a = biquad('hp', 40, FS, .5412), c = biquad('hp', 40, FS, 1.3066), no = biquad('notch', 50, FS, 10), e = { n: 0, y, tt, g, M, DL, R: [] };
    e.beat = t => { e.R.push(t); if (e.R.length > 8) e.R.shift(); };
    e.push = (x, t) => {
      const n = e.n++; raw[n & M] = x; tt[n & M] = t;
      const j = n - DL; if (j < 0) return;
      const tj = tt[j & M], pre = P.pre / 1000, post = Math.min(P.post / 1000, .45), r = e.R.find(r => tj > r - pre && tj < r + post);
      let v = raw[j & M];
      if (r !== undefined && P.emode === 'interp') { const ia = j - Math.round((tj - r + pre) * FS), ib = j + Math.round((r + post - tj) * FS); v = raw[ia & M] + (raw[ib & M] - raw[ia & M]) * (j - ia) / (ib - ia); }
      y[j & M] = no(c(a(v))); g[j & M] = r !== undefined ? 1 : 0;
      if (j % 13) return;
      const w = Math.min(Math.round(P.ew * FS), N - DL - 2); let s = 0, k = 0;
      for (let i = Math.max(0, j - w + 1); i <= j; i++) if (P.emode !== 'gate' || !g[i & M]) { s += Math.abs(y[i & M]); k++; }
      onOut(k > w / 4 ? s / k : NaN, tj);
    };
    return e;
  }

  const H = { detector, breather, predictor, hrv, emg, biquad, FS, MODELS };
  if (typeof REC === 'undefined') return H;

  // ---- in the page: settings, streams, the live view
  const NAMES = { nv: 'last interval', ar: 'last two intervals', rsa: 'breathing wave in the intervals', acc: 'breathing from the strap' };
  const pp = REC.params('heartv', [
    'Beat prediction',
    ['hist', 'intervals each model is fitted on', 20, 1],
    ['cmp', 'beats the models are compared over', 30, 1],
    ['rsaw', 'intervals the breathing wave is fitted on', 15, 1],
    ['force', 'the glow follows', 'auto', [['auto', 'the best model'], ...MODELS.map(m => [m, NAMES[m]])]],
    'Breathing from the strap',
    ['motion', 'movement above (mg, per 0.1 s)', 30, 5],
    ['hold', 'ignored after movement (s)', 2, .5],
    'HRV',
    ['hrw', 'heart rate, mean over (s)', 10, 1],
    ['tw', 'RMSSD, SDNN, pNN50, SD1, SD2 over (s)', 60, 10],
    ['fw', 'LF and HF over (s)', 120, 10],
    ['seg', 'Welch segment (s)', 32, 4],
    ['lf0', 'LF from (Hz)', .04, .01], ['lf1', 'LF to, HF from (Hz)', .15, .01], ['hf1', 'HF to (Hz)', .4, .05],
    'Chest muscles',
    ['ew', 'mean over (s)', 1, .1],
    ['emode', 'around each R wave', 'gate', [['gate', 'leave out'], ['interp', 'replace by a line (raw ECG)'], ['none', 'keep']]],
    ['pre', 'from before R (ms)', 50, 5], ['post', 'to after R (ms, at most 450)', 100, 5],
  ]), P = pp.P;
  const now = () => performance.now() / 1000, mk = a => a.map(([label, unit]) => ({ label, unit })), see = 'settings: the params events of view heartv';
  const S = REC.stream({ name: 'Beats', type: 'Beats', rate: 0, format: 'float32',
    channels: mk([['ibi', 'ms'], ['flag', '0 clean, 1 artefact, 2 searchback'], ['breath', 'strap breathing level at this beat, SD'], ['use', 'model the glow follows: 0 nv, 1 ar, 2 rsa, 3 acc'],
      ...MODELS.flatMap(m => [[m + '1', 'ms, next interval, ' + NAMES[m]], [m + '2', 'ms, the one after']])]),
    desc: { note: 'one sample per detected R wave, stamped with its time; predictions are made at this beat; ' + see } });
  const SH = REC.stream({ name: 'HRV', type: 'HRV', rate: 1, format: 'float32',
    channels: mk([['hr', 'bpm, last beat'], ['hr10', 'bpm, mean of 60/IBI over hrw s'], ['strap', 'bpm, from the strap'], ['rmssd', 'ms, tw s'], ['sdnn', 'ms, tw s'], ['pnn50', '%, tw s'],
      ['score', 'ln(RMSSD)/6.5*100'], ['sd1', 'ms, tw s'], ['sd2', 'ms, tw s'], ['lf', 'ms², fw s'], ['hf', 'ms², fw s'], ['lfhf', 'ratio']]),
    desc: { note: 'clean intervals only; LF/HF from intervals resampled at 4 Hz, Welch with seg s Hann segments; ' + see } });
  const SE = REC.stream({ name: 'ChestEMG', type: 'EMG', rate: 10, format: 'float32', channels: mk([['emg', 'microvolts']]),
    desc: { note: 'mean |ECG highpassed at 40 Hz, 50 Hz notched| over the last ew s, R waves handled by emode; stamped with the last sample used (0.5 s behind); ' + see } });
  const SB = REC.stream({ name: 'Breathing', type: 'Respiration', rate: 10, format: 'float32', channels: mk([['level', 'SD of the last 30 s'], ['slope', 'SD'], ['rate', 'breaths per minute'], ['moving', '1 while the strap moves']]),
    desc: { note: 'strap accelerometer, 10 Hz means bandpassed .05 to .7 Hz, projected on the direction that moved most over the last 30 s; ' + see } });
  const pr = predictor(P), acc = REC.ring(3, 2048), em = REC.ring(1, 700);
  const br = breather((l, s, r, m, t) => SB.push([l, s, r, m], t), P);
  // after a gap in the ECG (dropout, lost frame) the detector learns afresh and the interval across the gap is not a beat
  let det, mg;
  const fresh = () => { mg = emg((v, t) => { SE.push([v], t); em.push([v], t); }, P); det = detector((t, back) => { mg.beat(t); S.push(pr.beat(t, back, br.at(t)), t); }); };
  fresh(); let lastT = -Infinity;
  H.push = (x, t) => { if (t - lastT > .1) { fresh(); pr.cut(); } lastT = t; det.push(x, t); mg.push(x, t); };
  H.acc = (v, t) => { br.push(v, t); acc.push(v, t); };
  H.next = pr.next;
  Object.defineProperty(H, 'from', { get: () => pr.from });
  H.ibi = () => pr.I.length ? median(pr.I.slice(-10)) : NaN;
  H.strap = NaN;
  H.marks = [];   // glow onsets from pulse.js: [onset, from (0 detected, 1 + model index, NaN fixed), delay s]
  let hv = {};
  setInterval(() => {   // only while beats arrive
    const B = pr.beats, t = now(); if (!B.length || B[B.length - 1].t < t - 3) return;
    hv = hrv(B, t, P);
    SH.push(['hr', 'hr10', 'strap', 'rmssd', 'sdnn', 'pnn50', 'score', 'sd1', 'sd2', 'lf', 'hf', 'lfhf'].map(k => k === 'strap' ? H.strap : hv[k] ?? NaN), t);
  }, 1000);

  // Live view for teaching: the detector's stages with the glow onsets, the prediction and its errors, breathing, HRV, chest muscles.
  const COL = { tx: '#dfe8ff', dim: 'rgba(223,232,255,.45)', ecg: '#9fd0ff', r: '#ff6b7a', thr: '#ff9a9a' }, AX = ['#9fd0ff', '#8be0a4', '#ffd36b'];
  const MC = { nv: '#8be0a4', ar: '#ffd36b', rsa: '#c9a0ff', acc: '#7fd8e0' }, FROM = f => f === 0 ? COL.r : f > 0 ? MC[MODELS[f - 1]] : COL.dim;
  const SPAN = 6, AHEAD = 1.5;
  H.show = REC.view('heartv', ['Detector', 'Prediction', 'Breathing', 'HRV', 'Muscles'], (cx, W, Hh, tab, t) => {
    const label = (s, x, y, c) => { cx.fillStyle = c || COL.tx; cx.fillText(s, x, y); return x + cx.measureText(s).width; };
    const x0 = 10, x1 = W - 10, lb = pr.beats[pr.beats.length - 1], Y = f => 18 + f * (Hh - 36);
    const foot = lb && lb.ibi > 0 ? Math.round(60 / lb.ibi) : '–';
    label(`heart rate ${foot} · beats ${pr.beats.length} · the glow follows: ${NAMES[pr.use]}`, x0, Hh - 6, COL.dim);
    if (tab === 0) {
      const tx = s => x0 + (s - (t - SPAN)) / (SPAN + AHEAD) * (x1 - x0), rg = { n: det.n, N: det.M + 1, t: det.tt, v: [det.raw, det.bp, det.mw] };
      cx.strokeStyle = COL.dim; cx.setLineDash([3, 3]); cx.beginPath(); cx.moveTo(tx(t), Y(0)); cx.lineTo(tx(t), Y(1)); cx.stroke(); cx.setLineDash([]);
      label('now', tx(t) + 4, 12, COL.dim);
      const rows = [[.04, .3], [.38, .6], [.68, .98]].map(([a, b]) => [Y(a), Y(b)]), [r0, r1] = rows[0];
      const tr = (c, [y0, y1]) => REC.plot(cx, rg, c, t - SPAN, t + AHEAD, x0, x1, y0, y1, COL.ecg);
      // glow onsets as lines through the ECG, coloured by what set them; with the glow's delay at 0 they should sit on the R waves
      for (const [s, f] of H.marks) if (s > t - SPAN && s < t + AHEAD) { cx.strokeStyle = FROM(f); cx.globalAlpha = .7; cx.beginPath(); cx.moveTo(tx(s), r0); cx.lineTo(tx(s), r1); cx.stroke(); cx.globalAlpha = 1; }
      tr(0, rows[0]);
      label('ECG (µV), R waves found, next beats predicted', x0, r0 - 4);
      let x = x0, y = r1 + 14;
      for (const [s, c] of [['glow onsets from: ', COL.dim], ['detected beat · ', COL.r], ...MODELS.map(m => [NAMES[m] + (m === 'acc' ? '' : ' · '), MC[m]])]) {
        if (x + cx.measureText(s).width > x1) { x = x0; y += 14; }
        x = label(s, x, y, c);
      }
      for (const b of pr.beats) if (b.t > t - SPAN) { cx.fillStyle = COL.r; cx.beginPath(); cx.arc(tx(b.t), r0 + 6, 3.5, 0, 7); cx.fill(); }
      if (lb && lb.p[pr.use]) for (const s of lb.p[pr.use]) if (s < t + AHEAD) { cx.strokeStyle = MC[pr.use]; cx.beginPath(); cx.moveTo(tx(s), r0); cx.lineTo(tx(s), r0 + 8); cx.stroke(); }
      tr(1, rows[1]); label('bandpass 5–15 Hz', x0, rows[1][0] - 4);
      const ty = tr(2, rows[2]); label('slope squared, summed over 150 ms; threshold', x0, rows[2][0] - 4);
      if (ty && det.thr < Infinity) { cx.strokeStyle = COL.thr; cx.setLineDash([5, 4]); cx.beginPath(); cx.moveTo(x0, ty(det.thr)); cx.lineTo(tx(t), ty(det.thr)); cx.stroke(); cx.setLineDash([]); }
    } else if (tab === 1) {
      // the last 40 intervals and each model's next two; below, each model's error against the last interval's on the same beats
      const y0 = Y(.06), y1 = Y(.5), B = pr.beats.slice(-41).filter(b => b.ibi > 0);
      label('beat intervals (ms): measured, and the next two by each model', x0, y0 - 6);
      if (B.length > 1) {
        const vals = B.map(b => b.ibi), lo = Math.min(...vals) - .03, hi = Math.max(...vals) + .03, iy = v => y1 - (v - lo) / (hi - lo) * (y1 - y0), ix = i => x0 + 30 + i / 43 * (x1 - x0 - 30);
        cx.fillStyle = COL.dim; cx.fillText(Math.round(hi * 1000), x0, y0 + 10); cx.fillText(Math.round(lo * 1000), x0, y1);
        cx.strokeStyle = COL.dim; cx.beginPath(); B.forEach((b, i) => i ? cx.lineTo(ix(i), iy(b.ibi)) : cx.moveTo(ix(i), iy(b.ibi))); cx.stroke();
        B.forEach((b, i) => { cx.fillStyle = b.clean ? COL.ecg : COL.r; cx.beginPath(); cx.arc(ix(i), iy(b.ibi), 2.6, 0, 7); cx.fill(); });
        const L = B[B.length - 1];
        MODELS.forEach((m, k) => { const p = L.p[m]; if (p) [p[0] - L.t, p[1] - p[0]].forEach((v, j) => { cx.strokeStyle = MC[m]; cx.lineWidth = m === pr.use ? 2.5 : 1; cx.beginPath(); cx.arc(ix(B.length + j) + (k - 1.5) * 5, iy(v), 3.5, 0, 7); cx.stroke(); cx.lineWidth = 1; }); });
      }
      const E = pr.err, f = (e, i) => { const r = rms(e.map(x => x[i])) * 1000; return isNaN(r) ? '–' : Math.round(r) + ''; };
      const cols = [x0, x0 + 230, x0 + 330, x0 + 430, x0 + 540], y = Y(.62);
      ['model', '1 ahead (ms)', '2 ahead (ms)', 'vs last, 1 ahead', `last ${P.cmp} beats`].forEach((s, i) => label(s, cols[i], y - 8, COL.dim));
      MODELS.forEach((m, i) => {
        const e = E[m], yy = y + 12 + i * 18, s = pr.score(m);
        label((m === pr.use ? '▸ ' : '  ') + NAMES[m], cols[0], yy, MC[m]); label(f(e[0], 0), cols[1], yy); label(f(e[1], 0), cols[2], yy);
        label(isNaN(s) ? '–' : s.toFixed(2), cols[3], yy); label(e[0].length + ' beats in all', cols[4], yy, COL.dim);
      });
      label(`the glow, 1 ahead: ${f(E.use, 0)} ms (last interval on the same beats ${f(E.use, 1)} ms)`, x0, y + 12 + 4 * 18 + 8);
    } else if (tab === 2) {
      const T0 = t - 30, y0 = Y(.06), y1 = Y(.52), xt = s => x0 + (s - T0) / 30 * (x1 - x0), rg = { n: br.n, N: br.N, t: br.tt, v: [br.y] };
      label('breathing (strap tilt, yellow) and beat intervals (blue), last 30 s; shaded: strap moving', x0, y0 - 6);
      cx.fillStyle = 'rgba(255,107,122,.18)';
      for (let q = Math.max(0, br.n - br.N); q < br.n; q++) if (br.mv[q % br.N] && br.tt[q % br.N] > T0) cx.fillRect(xt(br.tt[q % br.N]) - 2, y0, 4, y1 - y0);
      REC.plot(cx, rg, 0, T0, t, x0, x1, y0, y1, AX[2]);
      const B = pr.beats.filter(b => b.t > T0 && b.clean);
      if (B.length > 1) {
        const lo = Math.min(...B.map(b => b.ibi)), hi = Math.max(...B.map(b => b.ibi)) + 1e-3, iy = v => y1 - (v - lo) / (hi - lo) * (y1 - y0);
        cx.strokeStyle = COL.ecg; cx.beginPath(); B.forEach((b, i) => i ? cx.lineTo(xt(b.t), iy(b.ibi)) : cx.moveTo(xt(b.t), iy(b.ibi))); cx.stroke();
        cx.fillStyle = COL.ecg; for (const b of B) { cx.beginPath(); cx.arc(xt(b.t), iy(b.ibi), 2.2, 0, 7); cx.fill(); }
      }
      label(`breaths per minute ${isNaN(br.rate) ? '–' : br.rate.toFixed(1)}`, x0, y1 + 16, AX[2]);
      label('strap accelerometer (mg), last 10 s', x0, Y(.66) - 6);
      [0, 1, 2].forEach(c => { const a = Y(.66 + c * .11); REC.plot(cx, acc, c, t - 10, t, x0 + 16, x1, a, a + Y(.1) - Y(0), AX[c]); label('xyz'[c], x0, a + 12, AX[c]); });
    } else if (tab === 3) {
      const f = (v, d = 0) => v === undefined || isNaN(v) ? '–' : v.toFixed(d);
      const L = [[`heart rate, last beat`, f(hv.hr), 'bpm'], [`heart rate, mean over ${P.hrw} s`, f(hv.hr10), 'bpm'], ['heart rate from the strap', f(H.strap), 'bpm'],
        [`RMSSD, ${P.tw} s`, f(hv.rmssd), 'ms'], [`SDNN, ${P.tw} s`, f(hv.sdnn), 'ms'], [`pNN50, ${P.tw} s`, f(hv.pnn50), '%'], ['HRV score, ln(RMSSD) / 6.5', f(hv.score), ''],
        [`SD1, ${P.tw} s`, f(hv.sd1), 'ms'], [`SD2, ${P.tw} s`, f(hv.sd2), 'ms'], [`LF ${P.lf0}–${P.lf1} Hz, ${P.fw} s`, f(hv.lf), 'ms²'], [`HF ${P.lf1}–${P.hf1} Hz, ${P.fw} s`, f(hv.hf), 'ms²'], ['LF/HF', f(hv.lfhf, 2), '']];
      const two = W > 520, rowH = Math.min(22, (Hh - 50) / (two ? 6 : 12));
      L.forEach(([s, v, u], i) => { const c = two && i >= 6 ? 1 : 0, x = x0 + c * W / 2, y = 24 + (i - c * 6) * rowH; label(s, x, y, COL.dim); label(v + (u ? ' ' + u : ''), x + (two ? Math.min(190, W / 2 - 70) : Math.min(210, W - 110)), y); });
      label(`clean intervals only; frequency values after ${Math.max(P.seg, P.fw / 2)} s; windows and bands under Settings`, x0, 24 + (two ? 6 : 12) * rowH + 8, COL.dim);
    } else {
      const y0 = Y(.06), y1 = Y(.44);
      const v = em.n ? em.v[0][(em.n - 1) % em.N] : NaN, how = { gate: 'left out', interp: 'replaced by a line', none: 'kept' }[P.emode];
      label(`chest muscles: mean |ECG above 40 Hz| over ${P.ew} s (µV), last 60 s: ${isNaN(v) ? '–' : v.toFixed(1)}`, x0, y0 - 6);
      REC.plot(cx, em, 0, t - 60, t, x0, x1, y0, y1, AX[2]);
      const j = mg.n - 1 - mg.DL, T1 = mg.tt[j & mg.M], T0 = T1 - 3, a0 = Y(.56), a1 = Y(.96), xt = s => x0 + (s - T0) / 3 * (x1 - x0);
      label(`ECG above 40 Hz, last 3 s; shaded: −${P.pre} to +${P.post} ms around R, ${how}`, x0, a0 - 6);
      if (j > 0) {
        cx.fillStyle = 'rgba(255,107,122,.18)'; for (let i = Math.max(0, j - 390); i <= j; i++) if (mg.g[i & mg.M]) cx.fillRect(xt(mg.tt[i & mg.M]) - 2, a0, 4, a1 - a0);
        const rg = { n: j + 1, N: mg.M + 1, t: mg.tt, v: [mg.y] };
        REC.plot(cx, rg, 0, T0, T1, x0, x1, a0, a1, COL.ecg);
      }
    }
  }, pp);
  return H;
})();
if (typeof module !== 'undefined') module.exports = HEART;
