// Muse EEG: contact quality, band power, the IXR suite's ratios 4 times a second, the eye cleaners of eog.js, live view (plan: docs/rec-plan.md, phase 2).
const BRAIN = (() => {
  const CH = ['TP9', 'AF7', 'AF8', 'TP10'], BANDS = [['delta', 1, 4], ['theta', 4, 8], ['alpha', 8, 13], ['beta', 13, 30], ['gamma', 30, 44]], FS = 256;
  const B = { CH, BANDS, now: [], quality: [] };
  if (typeof REC === 'undefined') return B;

  const EOGK = ['fc', 'taps', 'thr', 'bpre', 'bpost', 'mem', 'wav', 'wtop', 'wk', 'wmode'];
  const pp = REC.params('brainv', [
    'Filter (EEG tab, EEGClean, ratios not from raw)',
    ['fc', 'lowpass, -6 dB at (Hz)', 40, 1], ['taps', 'lowpass length (taps, odd)', 65, 2],
    'Eye artifacts',
    ['thr', 'eye flag above (µV, frontal VEOG or HEOG)', 60, 5], ['bpre', 'flag before (ms)', 100, 10], ['bpost', 'flag after (ms)', 150, 10],
    ['mem', 'regressions forget over (s)', 30, 5],
    ['wav', 'wavelet', 'db4', [['db4', 'Daubechies 4'], ['sym4', 'Symlet 4']]], ['wtop', 'wavelet cleans below (Hz)', 8, [[8, '8'], [16, '16'], [32, '32']]],
    ['wk', 'wavelet threshold (× universal)', 1, .1], ['wmode', 'coefficients above it', 'zero', [['zero', 'set to zero'], ['clip', 'clipped to it']]],
    ['show', 'EEG tab shows in colour', 'wavelet', [['', 'filtered'], ['frontal', 'frontal regression'], ['camera', 'camera regression'], ['wavelet', 'wavelet']]],
    'Ratios (EEGRatios)',
    ['src', 'from', 'raw', [['raw', 'raw, as IXR'], ['', 'filtered'], ['frontal', 'frontal regression (TP9, TP10 only)'], ['camera', 'camera regression'], ['wavelet', 'wavelet']]],
    ['skip', 'leave out segments with an eye flag', 0, [[0, 'no'], [1, 'yes']]],
    ['win', 'window (s)', 1.5, .25], ['seg', 'segment (s, half overlapping)', 1, .25],
    ['th0', 'theta from (Hz)', 4, 1], ['al0', 'alpha from (Hz)', 8, 1], ['be0', 'beta from (Hz)', 13, 1], ['ga0', 'gamma from (Hz)', 30, 1], ['ga1', 'gamma to (Hz)', 60, 1],
    ['mains', 'gamma without 48 to 52 Hz', 1, [[1, 'yes'], [0, 'no']]],
    ['zh', 'z against the last (s)', 600, 60], ['sm', 'then the mean over (s)', 10, 1],
    'Live view: time shown (s)',
    ['xs', 'EEG (at most 30)', 5, 1], ['xr', 'Ratios (at most 600)', 120, 30], ['xm', 'PPG and motion (at most 60)', 10, 1]],
    k => { if (EOGK.includes(k)) proc = mk(); if (k === 'zh' || k === 'sm') zr(); });
  const P = pp.P, span = (k, hi) => Math.max(.5, Math.min(hi, P[k])), opt =() => Object.assign({}, P, { taps: P.taps | 1 });
  pp.note = () => { const h = EOG.fir(P.fc, P.taps | 1), f = x => EOG.db(h, x).toFixed(1);
    return `Lowpass: ${f(35)} dB at 35 Hz, ${f(50)} at 50, ${f(60)} at 60. EEGClean, the EEG tab, bands and ratios run ${(EOG.DELAY(opt()) / FS).toFixed(2)} s behind the raw EEG, stamped with the raw samples' times.`; };

  // E: every EOG.ROW column per sample; ratios, bands and contact read it, so they all see the same samples
  const E = REC.ring(EOG.ROW.length, 8192), C = (m, c) => EOG.ROW.indexOf((m ? m + ' ' : '') + CH[c]), FLAG = EOG.ROW.indexOf('eye flag');
  const rd = (k, len) => { const x = new Float32Array(len); for (let i = 0; i < len; i++) x[i] = E.v[k][(E.n - len + i) % E.N]; return x; };
  const EYE = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeR_u', 'eyeL_u', 'eyeR_v', 'eyeL_v'];
  function eyes(t) {   // the camera's blink score and gaze at page time t, between frames; null without frames around t less than .2 s apart
    if (!FACE.st.names) return null;
    const H = FACE.hist; let i = H.length - 1; while (i > 0 && H[i - 1][0] > t) i--;
    if (i < 1 || H[i][0] < t || H[i][0] - H[i - 1][0] > .2) return null;
    const [ta, a] = H[i - 1], [tb, b] = H[i], w = (t - ta) / (tb - ta), v = EYE.map(n => { const k = FACE.col(n); return a[k] + w * (b[k] - a[k]); });
    return [(v[0] + v[1]) / 2, (v[2] + v[3]) / 2, (v[4] + v[5]) / 2];
  }
  const SC = REC.stream({ name: 'EEGClean', type: 'EEG', rate: FS, format: 'float32',
    channels: EOG.ROW.slice(4, FLAG + 1).map(label => ({ label, unit: label === 'eye flag' ? '1 flagged' : 'microvolts' })),
    desc: { note: 'eog.js: .5 Hz highpass and a linear-phase lowpass (filtered); TP9/TP10 regressed on VEOG = (AF7+AF8)/2 and HEOG = AF7-AF8 (frontal); every channel regressed on the camera\'s blink score and gaze (camera, NaN without a face); db4/sym4 wavelet thresholding of 1 s blocks (wavelet); eye flag where |VEOG| or |HEOG| passes the threshold. Stamped with the raw samples\' times. Settings: the params events of view brainv' } });
  const mk = () => EOG.make(opt(), (row, t) => { E.push(row, t); SC.push(row.slice(4, FLAG + 1), t); }, eyes);
  let proc = mk();

  const tabs = {};
  function pgram(x) {   // µV²/Hz in bins of FS/L Hz up to 60 Hz or the gamma band's top, mean removed, Hann
    const L = x.length, tb = tabs[L] || (tabs[L] = { w: Float32Array.from({ length: L }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / L)), c: [], s: [] });
    if (!tb.U) tb.U = tb.w.reduce((a, b) => a + b * b, 0);
    const K = Math.min(L / 2, Math.ceil(Math.max(60, P.ga1) * L / FS)), m = x.reduce((a, b) => a + b) / L, y = x.map((v, i) => (v - m) * tb.w[i]), Pw = new Float64Array(K + 1);
    for (let k = 1; k <= K; k++) {
      const c = tb.c[k] || (tb.c[k] = Float32Array.from({ length: L }, (_, i) => Math.cos(2 * Math.PI * k * i / L))), s = tb.s[k] || (tb.s[k] = Float32Array.from({ length: L }, (_, i) => Math.sin(2 * Math.PI * k * i / L)));
      let re = 0, im = 0; for (let i = 0; i < L; i++) { re += y[i] * c[i]; im -= y[i] * s[i]; } Pw[k] = 2 * (re * re + im * im) / (FS * tb.U);
    }
    return Pw;
  }
  function bands(c) {   // per band, the mean over its 1 Hz bins of the last second's raw periodogram
    const Pw = pgram(rd(C('raw', c), FS));
    return BANDS.map(([, a, b]) => { let s = 0; for (let k = a; k < b; k++) s += Pw[k]; return s / (b - a); });
  }
  // The IXR suite's ratios (brain_power_worker.py) with the defaults: Welch over the last 1.5 s (1 s segments, half overlapping), band
  // power = sum of the bins, both ends included, gamma 30-60 Hz without 48-52; engagement = beta / (theta + alpha), inverse workload =
  // alpha / theta, each also divided by gamma (muscle). Averaged over channels with good contact. Sums are scaled by the bin width, so
  // other segment lengths keep the units. IXR also bandpasses 1-59 Hz before the spectrum, re-references and drops bad channels by its
  // own test; not done here.
  const sum = (Pw, df, a, b, mains) => { let s = 0; for (let k = Math.ceil(a / df - 1e-9); k <= Math.floor(b / df + 1e-9) && k < Pw.length; k++) if (!mains || k * df < 48 || k * df > 52) s += Pw[k]; return s * df; };
  function ratios(chs) {   // chs: E columns; returns the four ratios, the channels and the segments used
    const L = 2 * Math.round(P.seg * FS / 2), W = Math.round(P.win * FS), df = FS / L, fl = rd(FLAG, W), segs = [], r = [0, 0, 0, 0];
    for (let s = 0; s + L <= W; s += L / 2) if (!P.skip || !fl.subarray(s, s + L).some(f => f)) segs.push(s);
    const xs = chs.map(k => rd(k, W)).filter(x => x.every(v => v === v));
    if (!segs.length || !xs.length) return [NaN, NaN, NaN, NaN, xs.length, segs.length];
    for (const x of xs) {
      const Q = segs.map(s => pgram(x.subarray(s, s + L))), Pw = Q[0].map((_, k) => Q.reduce((a, q) => a + q[k], 0) / Q.length);
      const th = sum(Pw, df, P.th0, P.al0), al = sum(Pw, df, P.al0, P.be0), be = sum(Pw, df, P.be0, P.ga0), ga = sum(Pw, df, P.ga0, P.ga1, P.mains), e = be / (th + al), w = al / th;
      [e, e / ga, w, w / ga].forEach((v, i) => r[i] += v / xs.length);
    }
    return [...r, xs.length, segs.length];
  }
  const sd = c => { const x = rd(C('raw', c), FS), m = x.reduce((a, b) => a + b) / FS; return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / FS); };

  const S = REC.stream({ name: 'EEGBands', type: 'EEG', rate: 4, format: 'float32',
    channels: CH.flatMap(c => BANDS.map(([b]) => ({ label: c + '_' + b, unit: 'log10 microvolts²/Hz' }))), desc: { note: 'raw EEG: Hann-windowed periodogram of 1 s, mean over the band; stamped with that second\'s last sample time (about 1.1 s before the push, see EEGClean)' } });
  const SR = REC.stream({ name: 'EEGRatios', type: 'EEG', rate: 4, format: 'float32',
    channels: [['engagement', 'beta/(theta+alpha)'], ['engagement_gamma', 'beta/(theta+alpha)/gamma'], ['inv_workload', 'alpha/theta'], ['inv_workload_gamma', 'alpha/theta/gamma'], ['channels', 'channels used'], ['segments', 'Welch segments used']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'defaults as the IXR suite: raw EEG, Welch over the last 1.5 s, bins summed, gamma 30-60 Hz without 48-52, mean over channels with good contact; no bandpass, re-referencing or bad-channel test before; not z-scored. Source, bands, window and eye-flag skipping: the params events of view brainv' } });
  const ppg = REC.ring(3, 4096), acc = REC.ring(3, 4096), shown = REC.ring(4, 2400); let hist, sc;   // the view's 60 s at 64 and 52 Hz, 600 s at 4 Hz
  const zr = () => { hist = REC.ring(4, Math.max(20, Math.round(P.zh * 4))); sc = REC.ring(4, Math.max(1, Math.round(P.sm * 4))); }; zr();
  const good = s => s >= 1 && s < 60;
  B.attach = s => {   // taps the Muse streams' pushes
    if (s.tapped) return; s.tapped = true;
    const tap = (st, f) => { const push = st.push; st.push = (v, t) => { push(v, t); f(v, t); }; };
    tap(s.eeg, (v, t) => proc(v, t));
    tap(s.ppg, (v, t) => ppg.push(v, t));
    tap(s.acc, (v, t) => acc.push(v, t));
    let n0 = 0;
    setInterval(() => {   // only while samples arrive: a disconnected Muse must not keep repeating its last second
      if (E.n < Math.max(FS, P.win * FS) || E.n === n0) return; n0 = E.n;
      const lastT = E.t[(E.n - 1) % E.N];
      B.now = CH.map((_, c) => bands(c)); B.quality = CH.map((_, c) => sd(c));
      S.push(B.now.flat().map(v => Math.log10(v)), lastT);
      const r = ratios(CH.map((_, c) => c).filter(c => good(B.quality[c])).map(c => C(P.src, c)).filter(k => k >= 0));
      SR.push(r, lastT);
      if (r[0] !== r[0]) return;
      // view as IXR shows it: z against up to the last 10 min, /(2 × 1.5) + .4, clipped to .05..1, then a 10 s linearly weighted mean
      hist.push(r, lastT);
      const m = Math.min(hist.n, hist.N); if (m < 20) return;
      sc.push(r.slice(0, 4).map((x, i) => { const h = hist.v[i]; let a = 0, q = 0; for (let j = 0; j < m; j++) { a += h[j]; q += h[j] * h[j]; } a /= m; const s = Math.sqrt(Math.max(0, q / m - a * a)) || 1; return Math.max(.05, Math.min(1, (x - a) / s / 3 + .4)); }), lastT);
      const k = Math.min(sc.n, sc.N);
      shown.push([0, 1, 2, 3].map(i => { let a = 0, w = 0; for (let j = 0; j < k; j++) { const q = sc.n - k + j; a += (j + 1) * sc.v[i][q % sc.N]; w += j + 1; } return a / w; }), lastT);
    }, 250);
  };

  const COLS = ['#9fd0ff', '#8be0a4', '#ffd36b', '#ff9a9a', '#c9a6ff'], NAMES = [...CH, 'AUX'];
  const SHOW = { '': 'filtered', frontal: 'frontal regression', camera: 'camera regression', wavelet: 'wavelet', raw: 'raw' };
  // contact: a flat line means no signal reaches the amplifier, a large one means the electrode moves or is off
  const grade = s => s < 1 ? ['no signal', '#ff6b7a'] : s < 25 ? ['good', '#8be0a4'] : s < 60 ? ['so-so', '#ffd36b'] : ['poor', '#ff6b7a'];
  B.show = REC.view('brainv', ['EEG', 'Ratios', 'PPG & motion'], (cx, W, Hh, tab, t) => {
    const label = (s, x, y, c) => { cx.fillStyle = c || '#dfe8ff'; cx.fillText(s, x, y); };
    if (tab === 0) {
      const narrow = W < 520, tw = narrow ? W - 10 : W * .62, h = ((narrow ? Hh * .62 : Hh) - 54) / 5, S = span('xs', 30), tx = REC.tax(cx, t, S, 0, 50, tw, 26, 26 + 5 * h - 4);   // narrow: band bars below the traces
      label(`EEG .5–${P.fc - 5} Hz, ±100 µV per row, ${(EOG.DELAY(opt()) / FS).toFixed(2)} s behind · ${P.show ? `grey filtered, colour ${SHOW[P.show]} · ` : ''}shaded: eye flag`, 10, 16);
      cx.fillStyle = 'rgba(255,211,107,.13)';
      for (let i = Math.max(0, E.n - E.N), s0 = null; i <= E.n; i++) {
        const j = i % E.N, f = i < E.n && E.t[j] >= t - S && E.v[FLAG][j];
        if (f && s0 === null) s0 = E.t[j];
        if (!f && s0 !== null) { cx.fillRect(tx(s0), 26, tx(E.t[(i - 1) % E.N]) - tx(s0), 5 * h - 4); s0 = null; }
      }
      NAMES.forEach((c, j) => {
        const y0 = 26 + j * h, k = j < 4 && P.show ? C(P.show, j) : -1;
        REC.plot(cx, E, j < 4 ? C('', j) : EOG.ROW.indexOf('AUX'), t - S, t, 50, tw, y0, y0 + h - 4, k >= 0 ? 'rgba(223,232,255,.35)' : COLS[j], [-100, 100]);
        if (k >= 0) REC.plot(cx, E, k, t - S, t, 50, tw, y0, y0 + h - 4, COLS[j], [-100, 100]);
        label(c, 10, y0 + h / 2 - 2, COLS[j]);
        if (j < 4) { const [g, gc] = B.quality[j] !== undefined ? grade(B.quality[j]) : ['–', '#dfe8ff']; label(g, 10, y0 + h / 2 + 12, gc); }
      });
      // band power: log scale, one group per band, one bar per channel
      const X0 = narrow ? 10 : tw + 20, X1 = W - 10, Y0 = narrow ? Hh * .62 + 10 : 40, Y1 = Hh - 30, gw = (X1 - X0) / BANDS.length, lo = -1, hi = 3;
      label('band power, raw (µV²/Hz, log, 0.1 to 1000)', X0, Y0 - 6);
      BANDS.forEach(([b], i) => {
        label(b, X0 + i * gw, Y1 + 16, 'rgba(223,232,255,.6)');
        CH.forEach((_, j) => { const v = B.now[j] ? Math.log10(B.now[j][i]) : lo, hgt = Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * (Y1 - Y0);
          cx.fillStyle = COLS[j]; cx.fillRect(X0 + i * gw + j * (gw - 6) / 4, Y1 - hgt, (gw - 6) / 4 - 1, hgt); });
      });
    } else if (tab === 1) {
      label(`from ${SHOW[P.src]}${P.skip ? ', eye-flagged segments left out' : ''}: z against the last ${P.zh / 60} min, ${P.sm} s mean`, 10, 16);
      const S = span('xr', 600);
      [['engagement: beta / (theta + alpha), scaled 0 to 1', 0], ['inverse workload: alpha / theta, scaled 0 to 1', 2]].forEach(([s, i], j) => {
        const y0 = 44 + j * (Hh - 60) / 2, y1 = y0 + (Hh - 60) / 2 - 56, ty = v => y1 - v * (y1 - y0);
        ty.lo = 0; ty.hi = 1;
        label(s, 10, y0 - 8);
        REC.tax(cx, t, S, 0, 50, W - 10, y0, y1); REC.yax(cx, ty, 50, W - 10, y0, y1);
        REC.plot(cx, shown, i, t - S, t, 50, W - 10, y0, y1, COLS[0], [0, 1]);
        REC.plot(cx, shown, i + 1, t - S, t, 50, W - 10, y0, y1, COLS[2], [0, 1]);
        label('as is', 50, y1 + 28, COLS[0]); label('divided by gamma (muscle)', 110, y1 + 28, COLS[2]);
      });
      const q = B.quality.filter(good).length;
      label(`channels with good contact ${B.quality.length ? q : '–'}`, 10, Hh - 6, 'rgba(223,232,255,.6)');
    } else {
      const h = (Hh - 80) / 6, S = span('xm', 60), m0 = 24 + 3 * h + 24;
      const rows = (r, names, y) => { REC.tax(cx, t, S, 0, 110, W - 10, y, y + 3 * h - 4);
        names.forEach((c, j) => { const y0 = y + j * h; REC.yax(cx, REC.plot(cx, r, j, t - S, t, 110, W - 10, y0, y0 + h - 4, COLS[j]), 110, W - 10, y0, y0 + h - 4); label(c, 10, y0 + h / 2, COLS[j]); }); };
      label('PPG (raw counts)', 10, 16);
      rows(ppg, ['ambient', 'infrared', 'red'], 24);
      if (!ppg.n) label('this Muse has no PPG', 110, 24 + h);
      label('head motion (g)', 10, m0);
      rows(acc, ['x', 'y', 'z'], m0 + 8);
    }
  }, pp);
  return B;
})();
if (typeof module !== 'undefined') module.exports = BRAIN;
