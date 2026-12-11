// Heartbeats from the H10 ECG: causal Pan-Tompkins, beat intervals, their prediction, live view (plan: docs/rec-plan.md, phase 2).
const HEART = (() => {
  const FS = 130;   // H10 ECG rate; the filters assume it, the beat times come from the samples' own timestamps

  function biquad(type, f) {   // 2nd-order Butterworth (RBJ cookbook, Q = 1/√2), causal
    const w = 2 * Math.PI * f / FS, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
    const b = (type === 'lp' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : [(1 + c) / 2, -(1 + c), (1 + c) / 2]).map(x => x / a0), a1 = -2 * c / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return x => { const y = b[0] * x + b[1] * x1 + b[2] * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  }

  // Pan & Tompkins 1985, run sample by sample: bandpass 5-15 Hz, 5-point slope, square, 150 ms moving integral,
  // adaptive signal and noise levels, 200 ms refractory, searchback after 1.66 mean intervals. The integral peaks ~100 ms
  // after the R wave; the beat time is then taken from the raw ECG's peak (parabola through 3 samples).
  function detector(onBeat) {
    const N = 1024, M = N - 1, raw = new Float32Array(N), tt = new Float64Array(N), bp = new Float32Array(N), sq = new Float32Array(N), mw = new Float32Array(N);
    const hp = biquad('hp', 5), lp = biquad('lp', 15), W = Math.round(.15 * FS), REF = Math.round(.2 * FS);
    const L0 = Math.round(.5 * FS), L1 = Math.round(2.5 * FS);   // learning: skip the filters' start, then 2 s
    const d = { n: 0, spki: 0, npki: 0, thr: Infinity, sum: 0, lmax: 0, lsum: 0, pv: 0, nb: 0, lastQ: -1, rr: [], noise: [], raw, bp, mw, tt, M, onBeat };
    function qrs(i, v, back) {
      d.spki = back ? .25 * v + .75 * d.spki : .125 * v + .875 * d.spki;
      const lo = i - Math.round(.25 * FS), base = j => raw[j & M] - (raw[lo & M] + (raw[i & M] - raw[lo & M]) * (j - lo) / (i - lo));
      let up = 0, dn = 0; for (let j = lo + 1; j < i; j++) { up = Math.max(up, base(j)); dn = Math.max(dn, -base(j)); }
      d.pv += up - dn; d.nb++;   // R points the way the larger deflection does; decided over the first 8 beats, then kept
      const pol = d.nb <= 8 ? (up >= dn ? 1 : -1) : Math.sign(d.pv) || 1;
      let k = i, best = -Infinity;
      for (let j = lo + 1; j < i; j++) { const y = pol * base(j); if (y > best) { best = y; k = j; } }
      const y0 = pol * base(k - 1), y1 = best, y2 = pol * base(k + 1), den = y0 - 2 * y1 + y2, f = den < 0 ? Math.max(-.5, Math.min(.5, .5 * (y0 - y2) / den)) : 0;
      const t = tt[k & M] + f * (f > 0 ? tt[(k + 1) & M] - tt[k & M] : tt[k & M] - tt[(k - 1) & M]);
      if (d.lastQ >= 0) { d.rr.push(i - d.lastQ); if (d.rr.length > 8) d.rr.shift(); }
      d.lastQ = i; d.noise = [];
      onBeat(t, back);
    }
    d.push = (x, t) => {
      const n = d.n++;
      raw[n & M] = x; tt[n & M] = t;
      const b = lp(hp(x)); bp[n & M] = b;
      const s = n >= 4 ? (2 * b + bp[(n - 1) & M] - bp[(n - 3) & M] - 2 * bp[(n - 4) & M]) * FS / 8 : 0;
      sq[n & M] = s * s; d.sum += s * s - (n >= W ? sq[(n - W) & M] : 0); mw[n & M] = d.sum / W;
      if (n < L1) {
        if (n >= L0) { d.lmax = Math.max(d.lmax, mw[n & M]); d.lsum += mw[n & M]; }
        if (n === L1 - 1) { d.spki = d.lmax / 3; d.npki = d.lsum / (L1 - L0) / 2; d.thr = d.npki + .25 * (d.spki - d.npki); }
        return;
      }
      const i = n - 1, v = mw[i & M];
      if (v > mw[(i - 1) & M] && v >= mw[n & M]) {   // a peak of the integral
        if (v > d.thr && (d.lastQ < 0 || i - d.lastQ > REF)) qrs(i, v, false);
        else if (d.lastQ < 0 || i - d.lastQ > REF) { d.npki = .125 * v + .875 * d.npki; d.noise.push([i, v]); }
        d.thr = d.npki + .25 * (d.spki - d.npki);
      }
      if (d.rr.length >= 2 && d.lastQ >= 0 && n - d.lastQ > 1.66 * d.rr.reduce((a, b) => a + b) / d.rr.length) {
        const c = d.noise.filter(p => p[1] > d.thr / 2 && p[0] - d.lastQ > REF).sort((a, b) => b[1] - a[1])[0];
        if (c && n - c[0] > Math.round(.1 * FS)) { qrs(c[0], c[1], true); d.thr = d.npki + .25 * (d.spki - d.npki); }
      }
    };
    return d;
  }

  // Beat intervals and their prediction: AR(4) by least squares on the last 30 clean intervals, refit every beat.
  // Order 4 holds both an odd/even alternation (period 2) and breathing at 3 to 6 beats per breath.
  const P = 4, HIST = 30;
  function solve(A, b) {   // Gauss with partial pivoting; A is small
    const n = b.length; A = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  function arFit(x) {   // x: intervals, oldest first; returns coefficients on the mean-removed series
    const m = x.reduce((a, b) => a + b) / x.length, y = x.map(v => v - m), A = [...Array(P)].map(() => Array(P).fill(0)), b = Array(P).fill(0);
    let v = 0; for (const e of y) v += e * e; v /= y.length;
    for (let t = P; t < y.length; t++) for (let i = 0; i < P; i++) { b[i] += y[t] * y[t - 1 - i]; for (let j = 0; j < P; j++) A[i][j] += y[t - 1 - i] * y[t - 1 - j]; }
    for (let i = 0; i < P; i++) A[i][i] += .1 * v * (y.length - P);   // ridge, so a short or flat history stays stable
    return { m, a: solve(A, b) };
  }
  function forecast(x, k) {   // the next k intervals
    if (x.length < 12) return Array(k).fill(x[x.length - 1]);
    const { m, a } = arFit(x), y = x.slice(-P).map(v => v - m), out = [];
    for (let s = 0; s < k; s++) { let p = 0; for (let i = 0; i < P; i++) p += a[i] * y[y.length - 1 - i]; y.push(p); out.push(p + m); }
    return out;
  }
  const median = x => { const s = [...x].sort((a, b) => a - b); return s[s.length >> 1]; };

  function predictor() {
    const h = { I: [], beats: [], err: { ar1: [], ar2: [], nv1: [], nv2: [] } };
    h.beat = (t, back) => {   // returns the row for the Beats stream
      const B = h.beats, prev = h.gap ? null : B[B.length - 1], ibi = prev ? t - prev.t : NaN; h.gap = false;
      const med = h.I.length >= 5 ? median(h.I.slice(-9)) : NaN;
      const clean = ibi > .3 && ibi < 2 && !(Math.abs(ibi - med) > .25 * med) && !back;
      if (prev) h.I.push(clean ? ibi : (med || ibi));   // an artefact keeps the history's rhythm with the median
      if (h.I.length > HIST) h.I.shift();
      const p = h.I.length ? forecast(h.I, 6) : [], last = h.I[h.I.length - 1];
      const b = { t, ibi, clean, ar: p.map((v, i) => t + p.slice(0, i + 1).reduce((a, c) => a + c)), nv: p.map((v, i) => t + (i + 1) * last) };
      const ok = clean && B.length >= 2 && B.slice(-2).every(x => x.clean);
      if (ok && B.length >= 1 && B[B.length - 1].ar.length) { h.err.ar1.push(t - B[B.length - 1].ar[0]); h.err.nv1.push(t - B[B.length - 1].nv[0]); }
      if (ok && B.length >= 2 && B[B.length - 2].ar.length > 1) { h.err.ar2.push(t - B[B.length - 2].ar[1]); h.err.nv2.push(t - B[B.length - 2].nv[1]); }
      for (const k in h.err) if (h.err[k].length > 300) h.err[k].shift();
      B.push(b); if (B.length > 200) B.shift();
      const ms = v => v === undefined ? NaN : v * 1000;
      return [ms(ibi), ms(p[0]), ms(p[1]), ms(last), clean ? 0 : back ? 2 : 1];
    };
    h.cut = () => { h.gap = true; };
    h.next = (t, k = 0) => {   // the first beat after t (k = 0), or the one after it (k = 1)...: the last detected one, then the predictions
      const b = h.beats[h.beats.length - 1]; if (!b) return NaN;
      const f = [b.t, ...b.ar].filter(x => x > t); return f.length > k ? f[k] : NaN;
    };
    return h;
  }

  const H = { detector, predictor, forecast, FS };
  if (typeof REC === 'undefined') return H;

  // ---- in the page: streams, the live view
  const S = REC.stream({ name: 'Beats', type: 'Beats', rate: 0, format: 'float32',
    channels: [['ibi', 'ms'], ['pred1', 'ms, next interval'], ['pred2', 'ms, the one after'], ['naive', 'ms, last clean interval'], ['flag', '0 clean, 1 artefact, 2 searchback']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'one sample per detected R wave, stamped with its time; predictions are made at this beat (AR(4) on the last 30 clean intervals)' } });
  // after a gap in the ECG (dropout, lost frame) the detector learns afresh and the interval across the gap is not a beat
  const pr = predictor(), fresh = () => detector((t, back) => S.push(pr.beat(t, back), t));
  let det = fresh(), lastT = -Infinity;
  H.push = (x, t) => { if (t - lastT > .1) { det = fresh(); pr.cut(); } lastT = t; det.push(x, t); };
  H.next = pr.next;
  H.ibi = () => pr.I.length ? median(pr.I.slice(-10)) : NaN;

  // Live view for teaching: every stage of the detector, the intervals with the predictions, the prediction errors.
  const box = document.createElement('div'); box.id = 'heartv'; box.hidden = true; box.setAttribute('translate', 'no');
  box.innerHTML = `<style>#heartv{position:fixed;right:8px;top:8px;z-index:61;background:rgba(10,13,24,.94);border-radius:10px;padding:6px}
    #heartv canvas{position:static;display:block;width:min(760px,calc(100vw - 30px));height:min(560px,calc(100vh - 40px))} #heartv button{position:absolute;right:8px;top:6px;font:12px Outfit,sans-serif;color:#dfe8ff;background:#26304d;border:0;border-radius:6px;padding:3px 9px;cursor:pointer}</style>
    <canvas></canvas><button>×</button>`;
  document.body.appendChild(box);
  const cv = box.querySelector('canvas'), cx = cv.getContext('2d');
  box.querySelector('button').onclick = () => { box.hidden = true; };
  H.show = () => { box.hidden = false; draw(); };
  const SPAN = 6, AHEAD = 1.5, COL = { tx: '#dfe8ff', dim: 'rgba(223,232,255,.45)', ecg: '#9fd0ff', r: '#ff6b7a', ar: '#ffd36b', nv: '#8be0a4', thr: '#ff9a9a' };
  function draw() {
    if (box.hidden) return;
    requestAnimationFrame(draw);
    const r = cv.getBoundingClientRect(), k = devicePixelRatio, w = Math.round(r.width * k), hh = Math.round(r.height * k);
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, r.width, r.height); cx.font = '12px Outfit,sans-serif';
    const W = r.width, Hh = r.height, now = performance.now() / 1000, x0 = 10, x1 = W - 10, tx = t => x0 + (t - (now - SPAN)) / (SPAN + AHEAD) * (x1 - x0);
    const label = (s, x, y, c) => { cx.fillStyle = c || COL.tx; cx.fillText(tr0(s), x, y); };
    const rows = [[0, .2], [.22, .34], [.36, .5]].map(([a, b]) => [22 + a * (Hh - 22), 22 + b * (Hh - 22)]);
    const n = det.n, M = det.M, first = Math.max(0, n - Math.min(M, Math.round((SPAN + 1) * FS)));
    const trace = (arr, [y0, y1], col, extra) => {
      let lo = Infinity, hi = -Infinity; for (let i = first; i < n; i++) { const v = arr[i & M]; if (v < lo) lo = v; if (v > hi) hi = v; }
      if (extra !== undefined) hi = Math.max(hi, extra);
      if (!(hi > lo)) return null;
      const ty = v => y1 - (v - lo) / (hi - lo) * (y1 - y0);
      cx.strokeStyle = col; cx.lineWidth = 1.2; cx.beginPath();
      for (let i = first; i < n; i++) { const x = tx(det.tt[i & M]), y = ty(arr[i & M]); i === first ? cx.moveTo(x, y) : cx.lineTo(x, y); }
      cx.stroke(); return ty;
    };
    cx.strokeStyle = COL.dim; cx.setLineDash([3, 3]); cx.beginPath(); cx.moveTo(tx(now), 18); cx.lineTo(tx(now), rows[2][1]); cx.stroke(); cx.setLineDash([]);
    label('now', tx(now) + 4, 14, COL.dim);
    const ty0 = trace(det.raw, rows[0], COL.ecg);
    label('ECG (µV), R waves found, beats predicted', x0, rows[0][0] - 6);
    for (const b of pr.beats) if (b.t > now - SPAN && ty0) { cx.fillStyle = COL.r; cx.beginPath(); cx.arc(tx(b.t), rows[0][0] + 6, 3.5, 0, 7); cx.fill(); }
    const lb = pr.beats[pr.beats.length - 1];
    if (lb) for (const [arr, col, dy] of [[lb.ar, COL.ar, 0], [lb.nv, COL.nv, 8]]) for (const t of arr) if (t < now + AHEAD) {
      cx.strokeStyle = col; cx.beginPath(); cx.moveTo(tx(t), rows[0][0] + dy); cx.lineTo(tx(t), rows[0][0] + 6 + dy); cx.stroke(); }
    trace(det.bp, rows[1], COL.ecg); label('bandpass 5–15 Hz', x0, rows[1][0] - 4);
    const ty2 = trace(det.mw, rows[2], COL.ecg, det.thr < Infinity ? det.thr : undefined);
    label('slope squared, summed over 150 ms; threshold', x0, rows[2][0] - 4);
    if (ty2 && det.thr < Infinity) { cx.strokeStyle = COL.thr; cx.setLineDash([5, 4]); cx.beginPath(); cx.moveTo(x0, ty2(det.thr)); cx.lineTo(tx(now), ty2(det.thr)); cx.stroke(); cx.setLineDash([]); }

    // intervals: the last 40, and the next two as predicted
    const y0 = 22 + .58 * (Hh - 22), y1 = 22 + .8 * (Hh - 22), B = pr.beats.slice(-41).filter(b => b.ibi > 0), xb = (x0 + x1) * .62;
    label('beat intervals (ms): measured, model, last interval', x0, y0 - 6);
    if (B.length > 1) {
      const vals = B.map(b => b.ibi), lo = Math.min(...vals) - .03, hi = Math.max(...vals) + .03, iy = v => y1 - (v - lo) / (hi - lo) * (y1 - y0), ix = i => x0 + 20 + i / 42 * (xb - x0 - 20);
      cx.fillStyle = COL.dim; cx.fillText(Math.round(hi * 1000), x0, y0 + 10); cx.fillText(Math.round(lo * 1000), x0, y1);
      B.forEach((b, i) => { cx.fillStyle = b.clean ? COL.ecg : COL.r; cx.beginPath(); cx.arc(ix(i), iy(b.ibi), 2.6, 0, 7); cx.fill(); });
      const L = B[B.length - 1], pa = [L.ar[0] - L.t, L.ar[1] - L.ar[0]], pn = L.nv[0] - L.t;
      pa.forEach((v, j) => { cx.strokeStyle = COL.ar; cx.beginPath(); cx.arc(ix(B.length + j), iy(v), 3.5, 0, 7); cx.stroke(); });
      [0, 1].forEach(j => { cx.strokeStyle = COL.nv; cx.strokeRect(ix(B.length + j) - 3, iy(pn) - 3, 6, 6); });
    }
    // prediction errors, 1 and 2 beats ahead
    [['1 beat ahead', 'ar1', 'nv1'], ['2 beats ahead', 'ar2', 'nv2']].forEach(([s, a, v], j) => {
      const X0 = xb + 20 + j * (x1 - xb - 20) / 2, X1 = X0 + (x1 - xb - 20) / 2 - 14, Y0 = y0, Y1 = y1, E = pr.err, R = .15;
      label(s, X0, Y0 - 6);
      for (const [k, col, dy] of [[a, COL.ar, 0], [v, COL.nv, 1]]) {
        const e = E[k], bins = Array(15).fill(0); for (const x of e) bins[Math.max(0, Math.min(14, Math.floor((x + R) / (2 * R) * 15)))]++;
        const m = Math.max(1, ...bins), bw = (X1 - X0) / 15;
        cx.fillStyle = col; cx.globalAlpha = .55; bins.forEach((c, i) => cx.fillRect(X0 + i * bw + dy * bw / 2, Y1 - c / m * (Y1 - Y0 - 22), bw / 2 - 1, c / m * (Y1 - Y0 - 22))); cx.globalAlpha = 1;
        const rms = e.length ? Math.sqrt(e.reduce((s, x) => s + x * x, 0) / e.length) * 1000 : NaN;
        cx.fillStyle = col; cx.fillText((dy ? tr0('last interval') : tr0('model')) + ' ' + (isNaN(rms) ? '–' : Math.round(rms) + ' ms'), X0, Y1 + 14 + dy * 14);
      }
      cx.fillStyle = COL.dim; cx.fillText('−150', X0, Y1 + 42); cx.fillText('+150 ms', X1 - 40, Y1 + 42);
    });
    const hr = lb && lb.ibi > 0 ? Math.round(60 / lb.ibi) : '–';
    label(`${tr0('heart rate')} ${hr} · ${tr0('beats')} ${pr.beats.length}`, x0, Hh - 6, COL.dim);
  }
  return H;
})();
if (typeof module !== 'undefined') module.exports = HEART;
