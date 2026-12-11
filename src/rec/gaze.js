// Gaze from the camera: 5 dots to fit, 4 to check. Screen x ~ [1, iris u, yaw] and y ~ [1, iris v, pitch], small ridge least squares.
// Accuracy in degrees needs the screen size (a bank card held to the screen) and the distance (the face model's z).
const GAZE = (() => {
  const FIT = [[.5, .5], [.1, .1], [.9, .1], [.1, .9], [.9, .9]], CHECK = [[.3, .3], [.7, .3], [.3, .7], [.7, .7]];
  const DOT = 2, W0 = .6, W1 = 1.6;   // seconds per dot; the samples used, after the eyes have landed and before they wander

  function solve(A, b) {   // Gaussian elimination with pivoting, small square systems
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  // X: rows of features (no intercept), y: targets. Features are standardised, so the ridge weighs them alike; the intercept is free.
  function ridge(X, y, lam = .001) {   // .01 shrank the iris term enough to cost .1° without noise
    const n = X.length, k = X[0].length, mu = [], sd = [];
    for (let j = 0; j < k; j++) { let s = 0, q = 0; for (const r of X) { s += r[j]; q += r[j] * r[j]; } mu[j] = s / n; sd[j] = Math.sqrt(Math.max(q / n - mu[j] * mu[j], 1e-12)); }
    const Z = X.map(r => [1, ...r.map((x, j) => (x - mu[j]) / sd[j])]), A = [], b = [];
    for (let i = 0; i <= k; i++) { A.push([]); b.push(Z.reduce((s, z, m) => s + z[i] * y[m], 0)); for (let j = 0; j <= k; j++) A[i].push(Z.reduce((s, z) => s + z[i] * z[j], 0) + (i === j && i ? lam * n : 0)); }
    const w = solve(A, b);
    return [w[0] - w.slice(1).reduce((s, v, j) => s + v * mu[j] / sd[j], 0), ...w.slice(1).map((v, j) => v / sd[j])];   // back to raw features
  }
  // a sample: [u, v, yaw, pitch]
  const fit = (S, T) => ({ x: ridge(S.map(s => [s[0], s[2]]), T.map(t => t[0])), y: ridge(S.map(s => [s[1], s[3]]), T.map(t => t[1])) });
  const predict = (m, s) => [m.x[0] + m.x[1] * s[0] + m.x[2] * s[2], m.y[0] + m.y[1] * s[1] + m.y[2] * s[3]];
  // per check dot, the predictions (css px); accuracy = mean distance of each dot's mean from the dot, precision = RMS of sample-to-sample steps
  function score(points, pxPerCm, distCm) {
    const deg = px => Math.atan(px / pxPerCm / distCm) * 180 / Math.PI, per = [];
    let q = 0, nq = 0;
    for (const { target, P } of points) {
      if (!P.length) { per.push(null); continue; }
      const mx = P.reduce((s, p) => s + p[0], 0) / P.length, my = P.reduce((s, p) => s + p[1], 0) / P.length;
      per.push({ dx: mx - target[0], dy: my - target[1], deg: deg(Math.hypot(mx - target[0], my - target[1])), n: P.length });
      for (let i = 1; i < P.length; i++) { q += (P[i][0] - P[i - 1][0]) ** 2 + (P[i][1] - P[i - 1][1]) ** 2; nq++; }
    }
    const ok = per.filter(Boolean);
    return { accuracy: ok.reduce((s, p) => s + p.deg, 0) / ok.length, precision: deg(Math.sqrt(q / Math.max(1, nq))), per };
  }
  const G = { fit, predict, score, ridge, FIT, CHECK, DOT, W0, W1 };
  if (typeof REC === 'undefined') return G;

  const now = () => performance.now() / 1000, KEY = NS + 'eddy-card', CARD = 8.56;   // bank card width, cm
  let model = null, run = null, stream = null, show = false, last = null;
  const sample = (row, col) => {
    const g = n => row[col(n)], u = (g('eyeR_u') + g('eyeL_u')) / 2, v = (g('eyeR_v') + g('eyeL_v')) / 2;
    const ok = g('face') === 1 && (g('eyeBlinkLeft') + g('eyeBlinkRight')) / 2 < .5 && [u, v, g('yaw'), g('pitch')].every(isFinite);
    return { s: [u, v, g('yaw'), g('pitch')], ok, z: -g('head_z') };
  };
  G.face = (t, row, col) => {
    const f = sample(row, col);
    if (run) run.frames.push([t, f]);
    if (!model) return;
    const p = f.ok ? predict(model, f.s) : [NaN, NaN];
    if (!stream) stream = REC.stream({ name: 'Gaze', type: 'Gaze', rate: 0, format: 'float32', channels: [{ label: 'x', unit: 'css px from viewport left' }, { label: 'y', unit: 'css px from viewport top' }, { label: 'valid', unit: '1 face and eyes open' }],
      desc: { note: 'webcam gaze from the iris position and head pose, fitted by the last calib_result event; stamped with the camera frame time' } });
    stream.push([p[0], p[1], f.ok ? 1 : 0], t); last = f.ok ? p : null;
  };

  // overlay: card size, then the dots, then the result
  const ov = document.createElement('div'); ov.id = 'gazec'; ov.hidden = true; ov.setAttribute('translate', 'no');   // tr0 does it
  ov.innerHTML = `<style>#gazec{position:fixed;inset:0;z-index:70;background:#0a0d18;color:#dfe8ff;font:15px Outfit,sans-serif}
    #gazec .card{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;width:min(560px,92vw)}
    #gazec .bc{margin:18px auto;border:2px solid #9fd0ff;border-radius:3.5%/5.6%} #gazec input{width:min(320px,80vw)}
    #gazec button{font:inherit;color:inherit;background:#26304d;border:0;border-radius:8px;padding:7px 16px;margin:6px;cursor:pointer}
    #gazec .dot{position:absolute;width:24px;height:24px;margin:-12px;border-radius:50%;background:#ffd36b} #gazec .dot::after{content:'';position:absolute;left:10px;top:10px;width:4px;height:4px;background:#0a0d18;border-radius:50%}
    #gazec canvas{position:static;display:block;margin:10px auto}</style><div class="card"></div><div class="dot" hidden></div>`;
  document.body.appendChild(ov);
  const gd = document.createElement('div'); gd.style.cssText = 'position:fixed;z-index:69;width:18px;height:18px;margin:-9px;border:2px solid #ffd36b;border-radius:50%;pointer-events:none'; gd.hidden = true; document.body.appendChild(gd);
  const card = ov.querySelector('.card'), dot = ov.querySelector('.dot');
  const close = () => { ov.hidden = true; run = null; };
  G.calibrate = () => {
    if (!FACE.st.on) return REC.err(tr0('Turn the camera on first.'));
    ov.hidden = false; const k = +localStorage.getItem(KEY) || 96 / 2.54;
    card.innerHTML = `<p>${tr0('Hold a bank card or ID card against the screen and drag the slider until the frame matches its size.')}</p><div class="bc"></div>
      <input type="range" min="15" max="90" step=".1" value="${k}"><p><button class="go">${tr0('Next')}</button><button class="no">${tr0('Cancel')}</button></p>`;
    const r = card.querySelector('input'), bc = card.querySelector('.bc'), up = innerHeight > innerWidth;   // upright on a phone: a card is wider than its screen
    const size = () => { bc.style.width = (up ? 5.398 : CARD) * r.value + 'px'; bc.style.height = (up ? CARD : 5.398) * r.value + 'px'; bc.style.borderRadius = up ? '5.6%/3.5%' : ''; };
    r.oninput = size; size();
    card.querySelector('.no').onclick = close;
    card.querySelector('.go').onclick = () => { localStorage.setItem(KEY, r.value); intro(+r.value); };
  };
  function intro(k) {
    card.innerHTML = `<p>${tr0('Sit as you will play. Keep your head still and look at the centre of each dot until it moves on.')}</p><p><button class="go">${tr0('Start')}</button><button class="no">${tr0('Cancel')}</button></p>`;
    card.querySelector('.no').onclick = close;
    card.querySelector('.go').onclick = () => dots(k);
  }
  function dots(k) {
    card.hidden = true; const W = innerWidth, H = innerHeight, all = [...FIT, ...CHECK].map(([x, y]) => [x * W, y * H]);
    run = { frames: [], on: [] };
    REC.ev('calib_start', { px_per_cm: k, w: W, h: H, points_fit: FIT.length, points_check: CHECK.length });
    let i = -1;
    const next = () => {
      if (!run) return;
      if (++i === all.length) { dot.hidden = true; return result(k, all); }
      const [x, y] = all[i], t = now(); run.on.push(t);
      dot.hidden = false; dot.style.left = x + 'px'; dot.style.top = y + 'px';
      dot.animate([{ transform: 'scale(1.6)' }, { transform: 'scale(.6)' }], { duration: DOT * 1000, fill: 'forwards' });
      REC.ev('calib_point', { phase: i < FIT.length ? 'fit' : 'check', i, x, y }, t);
      setTimeout(next, DOT * 1000);
    };
    next();
  }
  function result(k, all) {
    const R = run; run = null;
    const at = i => R.frames.filter(([t, f]) => f.ok && t >= R.on[i] + W0 && t <= R.on[i] + W1).map(([, f]) => f);
    const S = [], T = [];
    FIT.forEach((_, i) => at(i).forEach(f => { S.push(f.s); T.push(all[i]); }));
    const zs = R.frames.map(([, f]) => f.z).filter(z => z > 0), dist = zs.length ? zs.reduce((a, b) => a + b) / zs.length : 60;
    card.hidden = false;
    const n0 = FIT.map((_, i) => at(i).length);
    if (n0.some(n => n < 3)) {
      card.innerHTML = `<p>${tr0('Not enough camera frames with open eyes. Check the light and try again.')}</p><p><button class="go">${tr0('Again')}</button><button class="no">${tr0('Close')}</button></p>`;
      REC.ev('calib_result', { ok: false, frames: n0 });
    } else {
      const m = fit(S, T), sc = score(CHECK.map((_, j) => ({ target: all[FIT.length + j], P: at(FIT.length + j).map(f => predict(m, f.s)) })), k, dist);
      model = m; show = true;
      REC.ev('calib_result', { ok: true, accuracy_deg: sc.accuracy, precision_deg: sc.precision, dist_cm: dist, px_per_cm: k, model: m, check: sc.per, frames: n0 });
      const f = x => isFinite(x) ? x.toFixed(1) : '–';
      card.innerHTML = `<p translate="no">${tr0('Accuracy')} <b>${f(sc.accuracy)}°</b> · ${tr0('Precision')} <b>${f(sc.precision)}°</b> · ${tr0('distance')} ${Math.round(dist)} cm</p><canvas></canvas><p style="opacity:.6;font-size:13px">${tr0('Yellow: the check dots. Blue: where the gaze landed on average.')}</p>
        <p><button class="go">${tr0('Again')}</button><button class="sh">${tr0(show ? 'Hide gaze dot' : 'Show gaze dot')}</button><button class="no">${tr0('Close')}</button></p>`;
      const cv = card.querySelector('canvas'), cw = Math.min(480, innerWidth - 40), ch = cw * innerHeight / innerWidth, cx = cv.getContext('2d'), s = cw / innerWidth;
      cv.width = cw * devicePixelRatio; cv.height = ch * devicePixelRatio; cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; cx.scale(devicePixelRatio, devicePixelRatio);
      cx.strokeStyle = 'rgba(223,232,255,.3)'; cx.strokeRect(.5, .5, cw - 1, ch - 1);
      sc.per.forEach((p, j) => { const [x, y] = all[FIT.length + j]; cx.fillStyle = '#ffd36b'; cx.beginPath(); cx.arc(x * s, y * s, 4, 0, 7); cx.fill();
        if (p) { cx.strokeStyle = '#9fd0ff'; cx.beginPath(); cx.moveTo(x * s, y * s); cx.lineTo((x + p.dx) * s, (y + p.dy) * s); cx.stroke(); cx.fillStyle = '#9fd0ff'; cx.fillRect((x + p.dx) * s - 2, (y + p.dy) * s - 2, 4, 4); } });
      card.querySelector('.sh').onclick = () => { show = !show; card.querySelector('.sh').textContent = tr0(show ? 'Hide gaze dot' : 'Show gaze dot'); };
    }
    card.querySelector('.go').onclick = () => intro(k);
    card.querySelector('.no').onclick = close;
  }
  // panel row under the camera: calibrate, and the live gaze dot over the game
  const pr = document.createElement('div'); pr.translate = false; pr.hidden = true;
  pr.innerHTML = `<button></button><button hidden></button>`;
  const [cb, sb] = pr.querySelectorAll('button');
  cb.textContent = tr0('Calibrate gaze'); cb.onclick = () => G.calibrate();
  sb.onclick = () => { show = !show; };
  REC.devs.appendChild(pr);
  setInterval(() => { pr.hidden = FACE.st.state !== 'on'; sb.hidden = !model; sb.textContent = tr0(show ? 'Hide gaze dot' : 'Show gaze dot'); }, 300);
  const sm = [0, 0];   // display only: the dot follows the gaze with a ~100 ms lag, raw webcam gaze jitters by several degrees
  (function tick() { requestAnimationFrame(tick); gd.hidden = !(show && last && model && ov.hidden);
    if (!gd.hidden) { sm[0] += (last[0] - sm[0]) * .25; sm[1] += (last[1] - sm[1]) * .25; gd.style.left = sm[0] + 'px'; gd.style.top = sm[1] + 'px'; } })();
  return Object.assign(G, { get model() { return model; }, close });
})();
if (typeof module !== 'undefined') module.exports = GAZE;
