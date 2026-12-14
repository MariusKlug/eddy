// Camera: MediaPipe face landmarker in a module worker on the CPU, so the game keeps the GPU and its frame rate.
// One frame at a time goes to the worker; camera frames that arrive while it is busy are skipped.
const FACE = (() => {
  const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
  const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
  // face mesh indices per eye (the subject's right and left): inner corner, outer corner, upper lid, lower lid, iris centre
  const EYE = { R: [133, 33, 159, 145, 468], L: [362, 263, 386, 374, 473] };

  function work(MP, MODEL) {   // runs in the worker
    let fl, last = 0;
    onmessage = async e => {
      try {
        if (e.data.init) {
          const { FilesetResolver, FaceLandmarker } = await import(MP + '/vision_bundle.mjs');
          fl = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(MP + '/wasm', false), { baseOptions: { modelAssetPath: MODEL, delegate: 'CPU' },
            runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true });
          postMessage({ ready: true }); return;
        }
        const { img, t } = e.data; last = Math.max(last + 1, Math.round(t * 1000));   // the task needs rising whole ms
        const r = fl.detectForVideo(img, last), w = img.width, h = img.height; img.close();
        const lm = r.faceLandmarks[0], bs = r.faceBlendshapes[0], m = r.facialTransformationMatrixes[0];
        postMessage({ t, w, h, lm: lm && Float32Array.from(lm.flatMap(p => [p.x, p.y])), bs: bs && bs.categories.map(c => [c.categoryName, c.score]), mat: m && Array.from(m.data) });
      } catch (x) { postMessage({ err: String(x && x.message || x) }); }
    };
  }

  // head pose from the transformation matrix (column-major 4x4, cm): R = Ry(yaw) Rx(pitch) Rz(roll)
  function pose(m) {
    const R = (i, j) => m[j * 4 + i], d = 180 / Math.PI;
    return [Math.atan2(R(0, 2), R(2, 2)) * d, Math.asin(-R(1, 2)) * d, Math.atan2(R(1, 0), R(1, 1)) * d, m[12], m[13], m[14]];
  }
  // per eye: iris offset from the eye's middle along and across the corner line, in eye widths (+ = image right, down),
  // and the lid opening in eye widths. Image coordinates, not mirrored.
  function eye(lm, w, h, [I, O, U, D, C]) {
    const P = k => [lm[2 * k] * w, lm[2 * k + 1] * h], i = P(I), o = P(O), u = P(U), dn = P(D), c = P(C);
    let ax = o[0] - i[0], ay = o[1] - i[1]; const wd = Math.hypot(ax, ay); if (ax < 0) { ax = -ax; ay = -ay; } ax /= wd; ay /= wd;
    const dx = c[0] - (i[0] + o[0]) / 2, dy = c[1] - (i[1] + o[1]) / 2;
    return [(dx * ax + dy * ay) / wd, (-dx * ay + dy * ax) / wd, Math.hypot(u[0] - dn[0], u[1] - dn[1]) / wd];
  }
  const EXTRA = ['yaw', 'pitch', 'roll', 'head_x', 'head_y', 'head_z', 'eyeR_u', 'eyeR_v', 'eyeR_open', 'eyeL_u', 'eyeL_v', 'eyeL_open', 'irisR_x', 'irisR_y', 'irisL_x', 'irisL_y', 'face', 'latency'];
  const F = { pose, eye, EXTRA };
  if (typeof REC === 'undefined') return F;

  const now = () => performance.now() / 1000;
  const st = { on: false, state: '', n: 0, rate: 0, lat: 0, names: null, s: null, last: null };
  let video = null, worker = null, busy = false;
  function unit(x) { return /^(yaw|pitch|roll)$/.test(x) ? 'degrees' : /^head_/.test(x) ? 'cm' : x === 'latency' ? 'ms' : /^iris/.test(x) ? 'image fraction' : /^eye/.test(x) ? 'eye widths' : x === 'face' ? '1 found, 0 not' : 'score 0 to 1'; }
  function result(m) {
    if (m.err) { REC.err(m.err); return; }
    if (m.ready) { st.state = 'on'; return; }
    busy = false; const tNow = now(), lat = (tNow - m.t) * 1000;
    if (m.bs && !st.s) {   // the stream is made with the model's own blendshape names, on the first face
      st.names = m.bs.map(b => b[0]);
      st.s = REC.stream({ name: 'Face', type: 'Face', rate: 0, format: 'float32', channels: [...st.names, ...EXTRA].map(label => ({ label, unit: unit(label) })),
        desc: { note: 'MediaPipe face landmarker ' + MP.split('@').pop() + ' on each camera frame the tracker was free for, stamped with the frame\'s capture time; eye u/v: iris offset from the eye middle along/across the corner line (+ = image right/down, not mirrored); roll > 0 = head tilted toward the subject\'s right shoulder' } });
    }
    st.n++; st.rate += .1 * (1 / Math.max(.001, m.t - (st.tPrev || m.t - .033)) - st.rate); st.tPrev = m.t; st.lat += .1 * (lat - st.lat);
    let row;
    if (m.lm) {
      const bs = new Map(m.bs || []), [r, l] = [EYE.R, EYE.L].map(e => eye(m.lm, m.w, m.h, e));
      row = [...(st.names || []).map(n => bs.get(n) ?? NaN), ...(m.mat ? pose(m.mat) : Array(6).fill(NaN)), ...r, ...l,
        m.lm[2 * 468], m.lm[2 * 468 + 1], m.lm[2 * 473], m.lm[2 * 473 + 1], 1, lat];
    } else row = [...(st.names || []).map(() => NaN), ...Array(EXTRA.length - 2).fill(NaN), 0, lat];
    st.last = { t: m.t, lm: m.lm, row, w: m.w, h: m.h };
    if (st.s) st.s.push(row, m.t);
    hist.push([m.t, row]); while (hist.length && hist[0][0] < m.t - SPAN) hist.shift();
    if (typeof GAZE !== 'undefined' && st.names) GAZE.face(m.t, row, col);
  }
  const col = name => st.names ? (st.names.indexOf(name) >= 0 ? st.names.indexOf(name) : st.names.length + EXTRA.indexOf(name)) : -1;
  function frame(_, md) {
    if (!st.on) return;
    video.requestVideoFrameCallback(frame);
    if (busy || st.state !== 'on') return;
    busy = true; const t = (md.captureTime || md.presentationTime || performance.now()) / 1000;
    createImageBitmap(video).then(img => worker.postMessage({ img, t }, [img]), e => { busy = false; REC.err(e); });
  }
  async function start() {
    st.on = true; st.state = 'loading'; row();
    const cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
    video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = cam; await video.play();
    worker = new Worker(URL.createObjectURL(new Blob([`(${work})(${JSON.stringify(MP)}, ${JSON.stringify(MODEL)})`], { type: 'text/javascript' })));   // classic: a module worker from a blob fails on file:// pages
    worker.onmessage = e => result(e.data); worker.onerror = e => REC.err(e.message || 'face worker failed');
    worker.postMessage({ init: true });
    const tr = cam.getVideoTracks()[0], s = tr.getSettings();
    REC.ev('camera_on', { label: tr.label, w: s.width, h: s.height, fps: s.frameRate });
    tr.onended = () => { if (st.on) { REC.ev('camera_lost', {}); stop(); } };
    video.requestVideoFrameCallback(frame);
  }
  function stop() {
    st.on = false; st.state = ''; busy = false;
    if (video) { video.srcObject.getTracks().forEach(t => t.stop()); video = null; }
    if (worker) { worker.terminate(); worker = null; }
    REC.ev('camera_off', {}); row();
  }

  // panel row, like the Bluetooth devices
  const d = document.createElement('div'); d.translate = false;
  d.innerHTML = `<button class="dv"></button><span class="st" translate="no"></span> <button class="vw" hidden>${tr0('Live view')}</button>`;
  const [btn, vw] = d.querySelectorAll('button');
  btn.onclick = () => st.on ? stop() : start().catch(e => { stop(); REC.err(tr0('The camera is not available:') + ' ' + (e.message || e)); });
  vw.onclick = () => show();
  REC.devs.appendChild(d);
  function row() {
    btn.textContent = tr0(st.on ? 'Turn off' : 'Camera');
    const L = st.last, face = L && now() - L.t < 1 && L.lm;
    d.querySelector('.st').textContent = !st.on ? '' : ' ' + (st.state === 'loading' ? tr0('loading face model…') : `${Math.round(st.rate)} Hz · ${Math.round(st.lat)} ms` + (face ? '' : ' · ' + tr0('no face')));
    vw.hidden = st.state !== 'on';
  }
  setInterval(row, 1000); row();

  // live view: the camera with the mesh, frown / smile / blink over the last 10 s (the fEMG analogue), all blendshapes
  const SPAN = 10, hist = [];
  const box = document.createElement('div'); box.id = 'facev'; box.hidden = true; box.setAttribute('translate', 'no');
  box.innerHTML = `<style>#facev{position:fixed;right:8px;top:8px;z-index:61;background:rgba(10,13,24,.94);border-radius:10px;padding:6px}
    #facev canvas{position:static;display:block;width:min(820px,calc(100vw - 30px));height:min(540px,calc(100vh - 40px))}
    #facev button{position:absolute;top:6px;font:12px Outfit,sans-serif;color:#dfe8ff;background:#26304d;border:0;border-radius:6px;padding:3px 9px;cursor:pointer} #facev .x{right:8px} #facev .cal{right:44px}</style>
    <canvas></canvas><button class="cal">${tr0('Calibrate gaze')}</button><button class="x">×</button>`;
  document.body.appendChild(box);
  const cv = box.querySelector('canvas'), cx = cv.getContext('2d');
  box.querySelector('.x').onclick = () => { box.hidden = true; };
  box.querySelector('.cal').onclick = () => { box.hidden = true; GAZE.calibrate(); };
  function show() { box.hidden = false; draw(); }
  const TR = [['frown (brow down)', ['browDownLeft', 'browDownRight'], '#ff9a6b'], ['smile', ['mouthSmileLeft', 'mouthSmileRight'], '#8be0a4'], ['blink', ['eyeBlinkLeft', 'eyeBlinkRight'], '#9fd0ff']];
  function draw() {
    if (box.hidden) return;
    requestAnimationFrame(draw);
    const r = cv.getBoundingClientRect(), k = devicePixelRatio, w = Math.round(r.width * k), hh = Math.round(r.height * k);
    if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
    cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, r.width, r.height); cx.font = '12px Outfit,sans-serif';
    const W = r.width, H = r.height, vx = 10, vy = 26, vw2 = W * .5, L = st.last, txt = (s, x, y, c) => { cx.fillStyle = c || '#dfe8ff'; cx.fillText(s, x, y); };
    txt(tr0('camera (mirrored), face mesh'), vx, 16);
    let vh = vw2 * .5625;
    if (video && video.videoWidth) {
      vh = vw2 * video.videoHeight / video.videoWidth;
      cx.save(); cx.translate(vx + vw2, vy); cx.scale(-1, 1); cx.globalAlpha = .55; cx.drawImage(video, 0, 0, vw2, vh); cx.globalAlpha = 1;
      if (L && L.lm) { cx.fillStyle = '#9fd0ff'; for (let i = 0; i < L.lm.length; i += 2) cx.fillRect(L.lm[i] * vw2 - .6, L.lm[i + 1] * vh - .6, 1.2, 1.2);
        cx.fillStyle = '#ffd36b'; for (const j of [468, 473]) { cx.beginPath(); cx.arc(L.lm[2 * j] * vw2, L.lm[2 * j + 1] * vh, 2.5, 0, 7); cx.fill(); } }
      cx.restore();
    }
    if (L) {
      const v = n => L.row[col(n)], f = x => isNaN(x) ? '–' : x.toFixed(0);
      txt(`${tr0('head')} yaw ${f(v('yaw'))}° pitch ${f(v('pitch'))}° roll ${f(v('roll'))}° · ${f(-v('head_z'))} cm · ${Math.round(st.rate)} Hz · ${Math.round(st.lat)} ms`, vx, vy + vh + 16, 'rgba(223,232,255,.6)');
    }
    // the traces
    const ty0 = vy + vh + 30, th = (H - ty0 - 10) / TR.length, t1 = now(), tx = t => vx + (t - (t1 - SPAN)) / SPAN * vw2;
    TR.forEach(([name, ks, c], j) => {
      const y0 = ty0 + j * th, y1 = y0 + th - 18;
      txt(tr0(name), vx, y0 + 10, c);
      cx.strokeStyle = 'rgba(223,232,255,.15)'; cx.strokeRect(vx, y0 + 14, vw2, y1 - y0 - 14 + 14);
      if (!st.names) return;
      const ix = ks.map(col); cx.strokeStyle = c; cx.lineWidth = 1.4; cx.beginPath(); let pen = false;
      for (const [t, rw] of hist) { const s = (rw[ix[0]] + rw[ix[1]]) / 2; if (isNaN(s)) { pen = false; continue; } const x = tx(t), y = y1 + 14 - s * (y1 - y0); pen ? cx.lineTo(x, y) : cx.moveTo(x, y); pen = true; }
      cx.stroke();
    });
    // all blendshapes
    if (L && st.names) {
      const bx = vx + vw2 + 24, bw = W - bx - 10, half = Math.ceil(st.names.length / 2), rh = (H - 48) / half, cw = bw / 2;
      st.names.forEach((n, i) => {
        const x = bx + (i >= half ? cw : 0), y = 42 + (i % half) * rh, s = L.row[i];
        cx.fillStyle = 'rgba(223,232,255,.08)'; cx.fillRect(x + cw * .64, y, cw * .33, rh - 3);
        if (!isNaN(s)) { cx.fillStyle = '#9fd0ff'; cx.fillRect(x + cw * .64, y, cw * .33 * s, rh - 3); }
        cx.font = `${Math.min(11, rh - 2)}px Outfit,sans-serif`; txt(n, x, y + rh - 4, 'rgba(223,232,255,.7)');
      });
      cx.font = '12px Outfit,sans-serif'; txt(tr0('blendshapes (0 to 1)'), bx, 16);
    }
  }
  return Object.assign(F, { st, col, show, start, stop, hist, get video() { return video; } });
})();
if (typeof module !== 'undefined') module.exports = FACE;
