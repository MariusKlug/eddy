// Muse EEG: contact quality, band power 4 times a second, live view (plan: docs/rec-plan.md, phase 2).
const BRAIN = (() => {
  const CH = ['TP9', 'AF7', 'AF8', 'TP10'], BANDS = [['delta', 1, 4], ['theta', 4, 8], ['alpha', 8, 13], ['beta', 13, 30], ['gamma', 30, 44]], N = 256, FS = 256;
  const buf = CH.map(() => new Float32Array(N * 5)); let n = 0, lastT = 0, out = null;
  const hann = Float32Array.from({ length: N }, (_, i) => .5 - .5 * Math.cos(2 * Math.PI * i / N)), U = hann.reduce((a, b) => a + b * b, 0);
  const cs = [...Array(45)].map((_, k) => [Float32Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * k * i / N)), Float32Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * k * i / N))]);
  const last = c => { const b = buf[c], M = b.length, x = new Float32Array(N); for (let i = 0; i < N; i++) x[i] = b[(n - N + i + M) % M]; return x; };
  function bands(c) {   // µV²/Hz per band, Hann-windowed periodogram of the last second, mean over the band's 1 Hz bins
    const x = last(c), m = x.reduce((a, b) => a + b) / N, P = [];
    for (let k = 1; k < 45; k++) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const y = (x[i] - m) * hann[i]; re += y * cs[k][0][i]; im -= y * cs[k][1][i]; } P[k] = 2 * (re * re + im * im) / (FS * U); }
    return BANDS.map(([, a, b]) => { let s = 0; for (let k = a; k < b; k++) s += P[k]; return s / (b - a); });
  }
  const sd = c => { const x = last(c), m = x.reduce((a, b) => a + b) / N; return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / N); };
  const B = { CH, BANDS, bands, sd, now: [], quality: [] };
  if (typeof REC === 'undefined') { B.feed = (row) => { for (let c = 0; c < 4; c++) buf[c][n % buf[c].length] = row[c]; n++; }; return B; }

  const S = REC.stream({ name: 'EEGBands', type: 'EEG', rate: 4, format: 'float32',
    channels: CH.flatMap(c => BANDS.map(([b]) => ({ label: c + '_' + b, unit: 'log10 microvolts²/Hz' }))), desc: { note: 'Hann-windowed periodogram of the last 1 s, mean over the band; the time is the last sample\'s' } });
  B.attach = eeg => {   // taps the MuseEEG stream's pushes
    if (eeg.tapped) return; eeg.tapped = true;
    const push = eeg.push;
    eeg.push = (v, t) => { push(v, t); for (let c = 0; c < 4; c++) buf[c][n % buf[c].length] = v[c]; n++; lastT = t; };
    let n0 = 0;
    setInterval(() => {   // only while samples arrive: a disconnected Muse must not keep repeating its last second
      if (n < N || n === n0) return; n0 = n;
      B.now = CH.map((_, c) => bands(c)); B.quality = CH.map((_, c) => sd(c));
      S.push(B.now.flat().map(v => Math.log10(v)), lastT);
    }, 250);
  };

  const box = document.createElement('div'); box.id = 'brainv'; box.hidden = true; box.translate = false;
  box.innerHTML = `<style>#brainv{position:fixed;right:8px;top:8px;z-index:61;background:rgba(10,13,24,.94);border-radius:10px;padding:6px}
    #brainv canvas{position:static;display:block;width:min(640px,calc(100vw - 30px));height:min(420px,calc(100vh - 40px))} #brainv button{position:absolute;right:8px;top:6px;font:12px Outfit,sans-serif;color:#dfe8ff;background:#26304d;border:0;border-radius:6px;padding:3px 9px;cursor:pointer}</style>
    <canvas></canvas><button>×</button>`;
  document.body.appendChild(box);
  const cv = box.querySelector('canvas'), cx = cv.getContext('2d');
  box.querySelector('button').onclick = () => { box.hidden = true; };
  B.show = () => { box.hidden = false; draw(); };
  const COLS = ['#9fd0ff', '#8be0a4', '#ffd36b', '#ff9a9a'];
  // contact: a flat line means no signal reaches the amplifier, a large one means the electrode moves or is off
  const grade = s => s < 1 ? ['no signal', '#ff6b7a'] : s < 25 ? ['good', '#8be0a4'] : s < 60 ? ['so-so', '#ffd36b'] : ['poor', '#ff6b7a'];
  function draw() {
    if (box.hidden) return;
    requestAnimationFrame(draw);
    const r = cv.getBoundingClientRect(), k = devicePixelRatio, W = r.width, Hh = r.height;
    if (cv.width !== Math.round(W * k)) { cv.width = Math.round(W * k); cv.height = Math.round(Hh * k); }
    cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, W, Hh); cx.font = '12px Outfit,sans-serif';
    const tw = W * .62, L = buf[0].length, span = Math.min(n, L);
    cx.fillStyle = '#dfe8ff'; cx.fillText(tr0('EEG, last 5 s (±100 µV per row)'), 10, 16);
    CH.forEach((c, j) => {
      const y0 = 30 + j * (Hh - 40) / 4, h = (Hh - 40) / 4, mid = y0 + h / 2, b = buf[j], x = last(j), m = x.reduce((a, v) => a + v) / N;
      cx.strokeStyle = COLS[j]; cx.lineWidth = 1; cx.beginPath();
      for (let i = 0; i < span; i++) { const v = b[(n - span + i + L) % L] - m, X = 50 + i / L * (tw - 50), Y = mid - Math.max(-1, Math.min(1, v / 100)) * h / 2; i ? cx.lineTo(X, Y) : cx.moveTo(X, Y); }
      cx.stroke();
      const [g, gc] = B.quality[j] !== undefined ? grade(B.quality[j]) : ['–', '#dfe8ff'];
      cx.fillStyle = COLS[j]; cx.fillText(c, 10, mid - 2); cx.fillStyle = gc; cx.fillText(tr0(g), 10, mid + 12);
    });
    // band power: log scale, one group per band, one bar per channel
    const X0 = tw + 20, X1 = W - 10, Y0 = 40, Y1 = Hh - 30, gw = (X1 - X0) / BANDS.length, lo = -1, hi = 3;
    cx.fillStyle = '#dfe8ff'; cx.fillText(tr0('band power (µV²/Hz, log)'), X0, 16);
    BANDS.forEach(([b], i) => {
      cx.fillStyle = 'rgba(223,232,255,.6)'; cx.fillText(tr0(b), X0 + i * gw, Y1 + 16);
      CH.forEach((_, j) => { const v = B.now[j] ? Math.log10(B.now[j][i]) : lo, hgt = Math.max(0, Math.min(1, (v - lo) / (hi - lo))) * (Y1 - Y0);
        cx.fillStyle = COLS[j]; cx.fillRect(X0 + i * gw + j * (gw - 6) / 4, Y1 - hgt, (gw - 6) / 4 - 1, hgt); });
    });
  }
  return B;
})();
if (typeof module !== 'undefined') module.exports = BRAIN;
