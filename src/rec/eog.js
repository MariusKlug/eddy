// Muse EEG preprocessing and the eye-artifact cleaners to compare (plan: docs/rec-plan.md): one linear-phase lowpass, a blink flag,
// regression on the frontal channels, regression on the camera's eye signals, wavelet thresholding. All outputs share one delay.
const EOG = (() => {
  const FS = 256, BLK = 256, HOP = 128, LV = 5, M = 2048;
  const WL = {   // orthonormal decomposition lowpass filters (PyWavelets dec_lo)
    db4: [-0.010597401784997278, 0.032883011666982945, 0.030841381835986965, -0.18703481171888114, -0.02798376941698385, 0.6308807679295904, 0.7148465705525415, 0.23037781330885523],
    sym4: [-0.07576571478927333, -0.02963552764599851, 0.49761866763201545, 0.8037387518059161, 0.29785779560527736, -0.09921954357684722, -0.012603967262037833, 0.0322231006040427] };
  function fir(fc, taps) {   // Hamming-windowed sinc, gain 1 at 0 Hz, -6 dB at fc
    const g = (taps - 1) / 2, h = [...Array(taps)].map((_, i) => { const x = i - g, s = x ? Math.sin(2 * Math.PI * fc / FS * x) / (Math.PI * x) : 2 * fc / FS; return s * (.54 - .46 * Math.cos(2 * Math.PI * i / (taps - 1))); });
    const s = h.reduce((a, b) => a + b); return h.map(v => v / s);
  }
  const db = (h, f) => { let re = 0, im = 0; h.forEach((c, i) => { re += c * Math.cos(2 * Math.PI * f * i / FS); im -= c * Math.sin(2 * Math.PI * f * i / FS); }); return 20 * Math.log10(Math.hypot(re, im)); };
  const hi = h => h.map((_, n) => (n % 2 ? -1 : 1) * h[h.length - 1 - n]);
  function dwt(x, h) {   // periodic; returns [d1 .. dLV, aLV], level j's details covering FS/2^(j+1) to FS/2^j Hz
    const g = hi(h), out = []; let a = x;
    for (let j = 0; j < LV; j++) {
      const N = a.length, A = new Float64Array(N / 2), D = new Float64Array(N / 2);
      for (let k = 0; k < N / 2; k++) for (let n = 0; n < h.length; n++) { const v = a[(2 * k + n) % N]; A[k] += h[n] * v; D[k] += g[n] * v; }
      out.push(D); a = A;
    }
    out.push(a); return out;
  }
  function idwt(c, h) {
    const g = hi(h); let a = c[LV];
    for (let j = LV - 1; j >= 0; j--) {
      const D = c[j], N = 2 * a.length, x = new Float64Array(N);
      for (let k = 0; k < N / 2; k++) for (let n = 0; n < h.length; n++) x[(2 * k + n) % N] += h[n] * a[k] + g[n] * D[k];
      a = x;
    }
    return a;
  }
  function solve(S, s, k) {   // (S + a small ridge)^-1 s, k <= 3
    let tr = 0; for (let i = 0; i < k; i++) tr += S[i * k + i];
    const A = [...Array(k)].map((_, i) => [...S.slice(i * k, i * k + k), s[i]]), b = Array(k);
    for (let i = 0; i < k; i++) A[i][i] += 1e-6 * tr + 1e-12;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) { const f = A[j][i] / A[i][i]; for (let l = i; l <= k; l++) A[j][l] -= f * A[i][l]; }
    for (let i = k - 1; i >= 0; i--) { let v = A[i][k]; for (let l = i + 1; l < k; l++) v -= A[i][l] * b[l]; b[i] = v / A[i][i]; }
    return b;
  }
  const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const hp = () => { const f = [.5412, 1.3066].map(q => HEART.biquad('hp', .5, FS, q)); let x0 = null;   // 4th order, from the first sample so the offset is no step
    return x => { if (x !== x) return NaN; if (x0 === null) x0 = x; let y = x - x0; for (const b of f) y = b(y); return y; }; };

  // P: fc, taps, thr, bpre, bpost, mem, wav, wtop, wk, wmode. eyes(t) gives the camera's [blink, u, v] at page time t or null.
  // out(row, t) per sample, ROW below, at the raw sample's own time, DELAY(P) samples after it arrived.
  const ROW = ['raw TP9', 'raw AF7', 'raw AF8', 'raw TP10', 'TP9', 'AF7', 'AF8', 'TP10', 'frontal TP9', 'frontal TP10', 'camera TP9', 'camera AF7', 'camera AF8', 'camera TP10', 'wavelet TP9', 'wavelet AF7', 'wavelet AF8', 'wavelet TP10', 'eye flag', 'AUX'];
  const DELAY = P => (P.taps - 1) / 2 + BLK;
  function make(P, out, eyes) {
    const h = fir(P.fc, P.taps), G = (P.taps - 1) / 2, wv = WL[P.wav], lam = Math.exp(-1 / (P.mem * FS)), UT = P.wk * Math.sqrt(2 * Math.log(BLK));
    const pre = Math.min(BLK - 1, Math.round(P.bpre / 1000 * FS)), post = Math.min(BLK - 1, Math.round(P.bpost / 1000 * FS));
    const lv = [...Array(LV + 1)].map((_, j) => j === LV || FS / 2 ** (j + 2) < P.wtop);   // levels whose lower edge is below wtop
    const buf = n => [...Array(n)].map(() => new Float64Array(M));
    const R = buf(5), X = buf(5), F = buf(5), W = buf(4), FR = buf(2), FL = new Uint8Array(M), T = new Float64Array(M);
    const hpE = [...Array(5)].map(hp), hpC = [...Array(3)].map(hp), sig = [...Array(4)].map(() => [...Array(LV + 1)].map(() => []));
    const win = Float64Array.from({ length: BLK }, (_, i) => Math.sin(Math.PI * i / BLK) ** 2);   // sums to 1 at half overlap
    function reg(k, m) {   // least squares of m targets on k regressors, forgetting with time constant P.mem; returns targets minus the fit
      const S = new Float64Array(k * k), s = [...Array(m)].map(() => new Float64Array(k));
      return (r, y) => {
        for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) S[i * k + j] = lam * S[i * k + j] + r[i] * r[j];
        return y.map((v, c) => { for (let i = 0; i < k; i++) s[c][i] = lam * s[c][i] + r[i] * v; const b = solve(S, s[c], k); return v - b.reduce((a, bi, i) => a + bi * r[i], 0); });
      };
    }
    const front = reg(2, 2), cam = reg(3, 4);
    let n = 0, until = -Infinity;
    function block(p) {   // wavelet-clean the block ending at filtered position p into the overlap-add buffer
      for (let c = 0; c < 4; c++) {
        // a dropped sample counts as 0 (the signal is highpassed) so a short gap doesn't blank the whole block; it stays NaN in the output
        const x = new Float64Array(BLK), gap = []; for (let i = 0; i < BLK; i++) { const v = F[c][(p - BLK + 1 + i) % M]; if (v !== v) gap.push(i); else x[i] = win[i] * v; }
        const C = dwt(x, wv);
        C.forEach((d, j) => {
          if (!lv[j]) return;
          const hs = sig[c][j]; hs.push(med(d.map(Math.abs)) / .6745); if (hs.length > 60) hs.shift();   // noise level over the last ~30 s of blocks
          const th = UT * med(hs);
          for (let k = 0; k < d.length; k++) if (Math.abs(d[k]) > th) d[k] = P.wmode === 'clip' ? Math.sign(d[k]) * th : 0;
        });
        const y = idwt(C, wv); for (const i of gap) y[i] = NaN; for (let i = 0; i < BLK; i++) W[c][(p - BLK + 1 + i) % M] += y[i];
      }
    }
    return (v, t) => {   // one raw sample of TP9, AF7, AF8, TP10, AUX
      const i0 = n % M; T[i0] = t;
      for (let c = 0; c < 5; c++) { R[c][i0] = v[c]; X[c][i0] = hpE[c](v[c]); }
      n++;
      if (n < P.taps) return;
      const p = n - 1 - G, ip = p % M;
      for (let c = 0; c < 5; c++) { let y = 0; for (let k = 0; k < P.taps; k++) y += h[k] * X[c][(n - 1 - k) % M]; F[c][ip] = y; }
      const V = (F[1][ip] + F[2][ip]) / 2, H = F[1][ip] - F[2][ip], ok = [V, H, F[0][ip], F[3][ip]].every(x => x === x);
      [FR[0][ip], FR[1][ip]] = ok ? front([V, H], [F[0][ip], F[3][ip]]) : [NaN, NaN];
      if (Math.abs(V) > P.thr || Math.abs(H) > P.thr) { for (let j = Math.max(0, p - pre); j < p; j++) FL[j % M] = 1; until = p + post; }
      FL[ip] = p <= until ? 1 : 0;
      if (p >= G + BLK - 1 && (p - G + 1) % HOP === 0) block(p);
      const q = p - BLK; if (q < G) return;
      const iq = q % M, f = [0, 1, 2, 3].map(c => F[c][iq]), e = eyes && eyes(T[iq]);
      const cm = e && e.every(x => x === x) && f.every(x => x === x) ? cam(e.map((x, k) => hpC[k](x)), f) : [NaN, NaN, NaN, NaN];
      const w = [0, 1, 2, 3].map(c => { const y = W[c][iq]; W[c][iq] = 0; return y; });
      out([0, 1, 2, 3].map(c => R[c][iq]).concat(f, FR[0][iq], FR[1][iq], cm, w, FL[iq], F[4][iq]), T[iq]);
    };
  }
  return { FS, WL, ROW, DELAY, fir, db, dwt, idwt, make };
})();
if (typeof module !== 'undefined') module.exports = EOG;
