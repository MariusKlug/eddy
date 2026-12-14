// Muse EEG: contact quality, band power and the IXR suite's ratios 4 times a second, live view (plan: docs/rec-plan.md, phase 2).
const BRAIN = (() => {
  const CH = ['TP9', 'AF7', 'AF8', 'TP10'], BANDS = [['delta', 1, 4], ['theta', 4, 8], ['alpha', 8, 13], ['beta', 13, 30], ['gamma', 30, 44]], N = 256, FS = 256, K = 60;
  const buf = CH.map(() => new Float32Array(N * 5)); let n = 0, lastT = 0;
  const hann = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N)), U = hann.reduce((a, b) => a + b * b, 0);
  const cs = [...Array(K + 1)].map((_, k) => [Float32Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * k * i / N)), Float32Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * k * i / N))]);
  const last = (c, len = N, end = 0) => { const b = buf[c], M = b.length, x = new Float32Array(len); for (let i = 0; i < len; i++) x[i] = b[(n - end - len + i + M) % M]; return x; };
  function pgram(x) {   // µV²/Hz at 1 Hz bins 1..60 of 256 samples, mean removed, Hann
    const m = x.reduce((a, b) => a + b) / N, P = [];
    for (let k = 1; k <= K; k++) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const y = (x[i] - m) * hann[i]; re += y * cs[k][0][i]; im -= y * cs[k][1][i]; } P[k] = 2 * (re * re + im * im) / (FS * U); }
    return P;
  }
  function bands(c) {   // per band, the mean over its 1 Hz bins of the last second's periodogram
    const P = pgram(last(c));
    return BANDS.map(([, a, b]) => { let s = 0; for (let k = a; k < b; k++) s += P[k]; return s / (b - a); });
  }
  // The IXR suite's ratios (brain_power_worker.py): Welch over the last 1.5 s (256-sample segments, half overlapping), band power
  // = sum of the bins, both ends included, gamma 30-60 Hz without 48-52; engagement = beta / (theta + alpha), inverse workload =
  // alpha / theta, each also divided by gamma (muscle). Averaged over channels with good contact. IXR also bandpasses 1-59 Hz
  // before the spectrum, re-references and drops bad channels by its own test; not done here.
  const sum = (P, a, b, skip) => { let s = 0; for (let k = a; k <= b; k++) if (!skip || k < 48 || k > 52) s += P[k]; return s; };
  function ratios(chs) {
    const r = [0, 0, 0, 0];
    for (const c of chs) {
      const x = last(c, 384), P = [], A = pgram(x.subarray(0, N)), B = pgram(x.subarray(128));
      for (let k = 1; k <= K; k++) P[k] = (A[k] + B[k]) / 2;
      const th = sum(P, 4, 8), al = sum(P, 8, 13), be = sum(P, 13, 30), ga = sum(P, 30, 60, true), e = be / (th + al), w = al / th;
      [e, e / ga, w, w / ga].forEach((v, i) => r[i] += v / chs.length);
    }
    return r;
  }
  const sd = c => { const x = last(c), m = x.reduce((a, b) => a + b) / N; return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / N); };
  const B = { CH, BANDS, bands, ratios, sd, now: [], quality: [] };
  if (typeof REC === 'undefined') return B;

  const S = REC.stream({ name: 'EEGBands', type: 'EEG', rate: 4, format: 'float32',
    channels: CH.flatMap(c => BANDS.map(([b]) => ({ label: c + '_' + b, unit: 'log10 microvolts²/Hz' }))), desc: { note: 'Hann-windowed periodogram of the last 1 s, mean over the band; the time is the last sample\'s' } });
  const SR = REC.stream({ name: 'EEGRatios', type: 'EEG', rate: 4, format: 'float32',
    channels: [['engagement', 'beta/(theta+alpha)'], ['engagement_gamma', 'beta/(theta+alpha)/gamma'], ['inv_workload', 'alpha/theta'], ['inv_workload_gamma', 'alpha/theta/gamma'], ['channels', 'channels with good contact']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'as the IXR suite: Welch over the last 1.5 s, bins summed, gamma 30-60 Hz without 48-52, mean over channels with good contact; no bandpass, re-referencing or bad-channel test before; not z-scored' } });
  const view = REC.ring(5, 1280), ppg = REC.ring(3, 640), acc = REC.ring(3, 520), hist = REC.ring(4, 2400), sc = REC.ring(4, 40), shown = REC.ring(4, 480);
  // display only: 4th-order highpass .5 Hz and lowpass 40 Hz per channel, relative to the first sample so the offset is no step
  const flt = [...Array(5)].map(() => { const f = [['hp', .5, .5412], ['hp', .5, 1.3066], ['lp', 40, .5412], ['lp', 40, 1.3066]].map(([t, f, q]) => HEART.biquad(t, f, FS, q)); let x0 = null;
    return x => { if (x !== x) return NaN; if (x0 === null) x0 = x; let y = x - x0; for (const g of f) y = g(y); return y; }; });
  const good = s => s >= 1 && s < 60;
  B.attach = s => {   // taps the Muse streams' pushes
    if (s.tapped) return; s.tapped = true;
    const tap = (st, f) => { const push = st.push; st.push = (v, t) => { push(v, t); f(v, t); }; };
    tap(s.eeg, (v, t) => { for (let c = 0; c < 4; c++) buf[c][n % buf[c].length] = v[c]; n++; lastT = t; view.push(v.map((x, c) => flt[c](x)), t); });
    tap(s.ppg, (v, t) => ppg.push(v, t));
    tap(s.acc, (v, t) => acc.push(v, t));
    let n0 = 0;
    setInterval(() => {   // only while samples arrive: a disconnected Muse must not keep repeating its last second
      if (n < 384 || n === n0) return; n0 = n;
      B.now = CH.map((_, c) => bands(c)); B.quality = CH.map((_, c) => sd(c));
      S.push(B.now.flat().map(v => Math.log10(v)), lastT);
      const ok = CH.map((_, c) => c).filter(c => good(B.quality[c]) && last(c, 384).every(v => v === v)), r = ok.length ? ratios(ok) : [NaN, NaN, NaN, NaN];
      SR.push([...r, ok.length], lastT);
      if (r[0] !== r[0]) return;
      // view as IXR shows it: z against up to the last 10 min, /(2 × 1.5) + .4, clipped to .05..1, then a 10 s linearly weighted mean
      hist.push(r, lastT);
      const m = Math.min(hist.n, hist.N); if (m < 20) return;
      sc.push(r.map((x, i) => { const h = hist.v[i]; let a = 0, q = 0; for (let j = 0; j < m; j++) { a += h[j]; q += h[j] * h[j]; } a /= m; const s = Math.sqrt(Math.max(0, q / m - a * a)) || 1; return Math.max(.05, Math.min(1, (x - a) / s / 3 + .4)); }), lastT);
      const k = Math.min(sc.n, sc.N);
      shown.push([0, 1, 2, 3].map(i => { let a = 0, w = 0; for (let j = 0; j < k; j++) { const q = sc.n - k + j; a += (j + 1) * sc.v[i][q % sc.N]; w += j + 1; } return a / w; }), lastT);
    }, 250);
  };

  const COLS = ['#9fd0ff', '#8be0a4', '#ffd36b', '#ff9a9a', '#c9a6ff'], NAMES = [...CH, 'AUX'];
  // contact: a flat line means no signal reaches the amplifier, a large one means the electrode moves or is off
  const grade = s => s < 1 ? ['no signal', '#ff6b7a'] : s < 25 ? ['good', '#8be0a4'] : s < 60 ? ['so-so', '#ffd36b'] : ['poor', '#ff6b7a'];
  B.show = REC.view('brainv', ['EEG', 'Ratios', 'PPG & motion'], (cx, W, Hh, tab, t) => {
    const label = (s, x, y, c) => { cx.fillStyle = c || '#dfe8ff'; cx.fillText(tr0(s), x, y); }, T = view.n ? view.t[(view.n - 1) % view.N] : t;
    if (tab === 0) {
      const narrow = W < 520, tw = narrow ? W - 10 : W * .62, h = ((narrow ? Hh * .62 : Hh) - 40) / 5;   // narrow: band bars below the traces
      label('EEG .5–40 Hz, last 5 s (±100 µV per row)', 10, 16);
      NAMES.forEach((c, j) => {
        const y0 = 26 + j * h;
        REC.plot(cx, view, j, T - 5, T, 50, tw, y0, y0 + h - 4, COLS[j], [-100, 100]);
        label(c, 10, y0 + h / 2 - 2, COLS[j]);
        if (j < 4) { const [g, gc] = B.quality[j] !== undefined ? grade(B.quality[j]) : ['–', '#dfe8ff']; label(g, 10, y0 + h / 2 + 12, gc); }
      });
      // band power: log scale, one group per band, one bar per channel
      const X0 = narrow ? 10 : tw + 20, X1 = W - 10, Y0 = narrow ? Hh * .62 + 10 : 40, Y1 = Hh - 30, gw = (X1 - X0) / BANDS.length, lo = -1, hi = 3;
      label('band power (µV²/Hz, log)', X0, narrow ? Y0 - 4 : 16);
      BANDS.forEach(([b], i) => {
        label(b, X0 + i * gw, Y1 + 16, 'rgba(223,232,255,.6)');
        CH.forEach((_, j) => { const v = B.now[j] ? Math.log10(B.now[j][i]) : lo, hgt = Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * (Y1 - Y0);
          cx.fillStyle = COLS[j]; cx.fillRect(X0 + i * gw + j * (gw - 6) / 4, Y1 - hgt, (gw - 6) / 4 - 1, hgt); });
      });
    } else if (tab === 1) {
      label('as in the IXR suite: z against the last 10 min, 10 s mean; last 2 min', 10, 16);
      [['engagement: beta / (theta + alpha)', 0], ['inverse workload: alpha / theta', 2]].forEach(([s, i], j) => {
        const y0 = 44 + j * (Hh - 60) / 2, y1 = y0 + (Hh - 60) / 2 - 46;
        label(s, 10, y0 - 8);
        cx.strokeStyle = 'rgba(223,232,255,.15)'; cx.strokeRect(10, y0, W - 20, y1 - y0);
        REC.plot(cx, shown, i, t - 120, t, 10, W - 10, y0, y1, COLS[0], [0, 1]);
        REC.plot(cx, shown, i + 1, t - 120, t, 10, W - 10, y0, y1, COLS[2], [0, 1]);
        label('as is', 10, y1 + 14, COLS[0]); label('divided by gamma (muscle)', 70, y1 + 14, COLS[2]);
      });
      const q = B.quality.filter(good).length;
      label(`${tr0('channels with good contact')} ${B.quality.length ? q : '–'}`, 10, Hh - 6, 'rgba(223,232,255,.6)');
    } else {
      const h = (Hh - 50) / 6;
      label('PPG (raw), last 10 s', 10, 16);
      ['ambient', 'infrared', 'red'].forEach((c, j) => { const y0 = 24 + j * h; REC.plot(cx, ppg, j, t - 10, t, 70, W - 10, y0, y0 + h - 4, COLS[j]); label(c, 10, y0 + h / 2, COLS[j]); });
      if (!ppg.n) label('this Muse has no PPG', 70, 24 + h);
      label('head motion (g), last 10 s', 10, 24 + 3 * h + 14);
      ['x', 'y', 'z'].forEach((c, j) => { const y0 = 30 + (3 + j) * h; REC.plot(cx, acc, j, t - 10, t, 70, W - 10, y0, y0 + h - 4, COLS[j]); label(c, 10, y0 + h / 2, COLS[j]); });
    }
  });
  return B;
})();
if (typeof module !== 'undefined') module.exports = BRAIN;
