// Simulated Polar H10 and Muse for tests and demos: synthetic signals sent as the devices' own packet bytes through a fake
// navigator.bluetooth (installed when window.EDDY_SIM is set or the address has ?demo), with a drifting device clock and radio delays.
const SIM = (() => {
  if (typeof window !== 'undefined' && /[?&]demo\b/.test(location.search)) window.EDDY_SIM = 1;
  const rng = seed => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; };
  const gauss = r => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) * Math.SQRT2; };   // about N(0, 1)
  // breathing phase in cycles at time t: period o.br, wandering by ±o.brv s over o.brp s
  function breath(o) {
    const dt = .1, ph = [0], per = t => o.br + (o.brv || 0) * Math.sin(2 * Math.PI * t / (o.brp || 90));
    const f = t => {
      const x = Math.max(0, t / dt), i = Math.floor(x);
      while (ph.length < i + 2) { const k = ph.length; ph.push(ph[k - 1] + dt / per(k * dt)); }
      return ph[i] + (ph[i + 1] - ph[i]) * (x - i);
    };
    f.per = per; return f;
  }
  // chest filling, -1 to 1 at the mean period; slower breaths are deeper
  function chest(o) { const ph = breath(o); return t => ph.per(t) / o.br * Math.sin(2 * Math.PI * ph(t)); }
  // Movement bouts, one every 40 to 90 s, 2 to 6 s long. At t: envelope e (0 to 1), shaking frequencies f (1 to 3 Hz),
  // posture pos moving during each bout to a new one (±amp/2 per axis).
  function bouts(seed, amp) {
    const r = rng(seed), B = []; let end = -25, p = amp.map(() => 0);
    return t => {
      while (end < t) { const s = end + 40 + 50 * r(), d = 2 + 4 * r(), q = amp.map(a => a * (r() - .5)); B.push({ s, d, p0: p, p1: q, f: amp.map(() => 1 + 2 * r()) }); p = q; end = s + d; }
      let b = null; for (let i = B.length - 1; i >= 0 && !b; i--) if (B[i].s <= t) b = B[i];
      if (!b) return { e: 0, f: amp.map(() => 1), pos: amp.map(() => 0) };
      const x = Math.min(1, (t - b.s) / b.d), sm = x * x * (3 - 2 * x);
      return { e: x < 1 ? Math.sin(Math.PI * x) : 0, f: b.f, pos: b.p0.map((v, a) => v + (b.p1[a] - v) * sm) };
    };
  }
  // R waves in device seconds. Breathing (RSA): the interval shortens as the chest fills and lengthens as it empties, .5 s
  // behind the chest, by o.rsa s at the mean period and more for slower, deeper breaths. Plus odd/even alternation o.alt
  // (only between o.alt0 and o.alt1 s if given), a .1 Hz Mayer wave (o.mayer), slow wander and beat noise o.jit (Marius's
  // recording: ~.03 s around a centred 5-beat mean).
  function beats(dur, o) {
    const r = rng(o.seed), R = [], ch = chest(o); let t = .7, k = 0, w = 0;
    while (t < dur) { R.push(t); w = .995 * w + .002 * gauss(r); const a = t > (o.alt0 ?? 0) && t < (o.alt1 ?? Infinity) ? o.alt : 0;
      t += o.ibi + (k++ % 2 ? a : -a) - o.rsa * ch(t - .5) + (o.mayer ?? .015) * Math.sin(2 * Math.PI * .1 * t) + w + (o.jit ?? .003) * gauss(r); }
    return R;
  }
  // the strap's accelerometer (mg) at sample i of 200 Hz: breathing tilts it a little, sensor noise; with o.move, movement bouts
  function acc(o) {
    const ch = chest(o), r = rng(o.seed + 11), mo = o.move && bouts(o.seed + 13, [160, 160, 20]);
    return i => {
      const t = i / 200, b = ch(t), v = [3 * gauss(r), -8 + 20 * b + 3 * gauss(r), 990 + 6 * b + 3 * gauss(r)];
      if (mo) { const m = mo(t); for (let a = 0; a < 3; a++) v[a] += m.pos[a] + 200 * m.e * Math.sin(2 * Math.PI * m.f[a] * t + a); }
      return v;
    };
  }
  const WAVES = [[-.2, 120, .025], [-.03, -90, .008], [0, 1100, .009], [.03, -280, .01], [.27, 280, .045]];   // P Q R S T: offset s, µV, width s
  function ecg(R, o) {   // call with increasing t; with o.move, muscle noise and baseline swings during the strap's movement bouts
    const r = rng(o.seed + 7), ch = chest(o), mo = o.move && bouts(o.seed + 13, [160, 160, 20]); let j = 0;
    return t => {
      while (j < R.length - 1 && R[j + 1] < t - .6) j++;
      let v = 0;
      for (let i = j; i < R.length && R[i] < t + .6; i++) for (const [d, a, s] of WAVES) { const x = (t - R[i] - d) / s; if (x * x < 40) v += a * (1 + .05 * ch(R[i])) * Math.exp(-x * x / 2); }
      const e = mo ? mo(t).e : 0;
      return v + 150 * Math.sin(2 * Math.PI * .3 * t) + 25 * Math.sin(2 * Math.PI * 50 * t) + ((o.noise ?? 15) + 40 * e) * gauss(r) + 250 * e * Math.sin(2 * Math.PI * 1.3 * t) + 300;
    };
  }
  const S = { beats, ecg, acc, rng, gauss };
  if (typeof window === 'undefined') return S;

  const now = () => performance.now() / 1000;
  const full = u => typeof u === 'number' ? '0000' + u.toString(16).padStart(4, '0') + '-0000-1000-8000-00805f9b34fb'
    : ({ heart_rate: full(0x180d), heart_rate_measurement: full(0x2a37), battery_service: full(0x180f), battery_level: full(0x2a19) })[u] || u.toLowerCase();
  class Char extends EventTarget {
    constructor(dev, u) { super(); this.dev = dev; this.uuid = u; this.value = null; this.note = false; }
    async startNotifications() { this.note = true; return this; }
    async writeValue(b) { this.dev.write(this.uuid, new Uint8Array(b.buffer || b, b.byteOffset || 0, b.byteLength)); }
    async readValue() { return this.value; }
    send(bytes) { if (!this.note || !this.dev.gatt.connected) return; this.value = new DataView(Uint8Array.from(bytes).buffer); this.dispatchEvent(new Event('characteristicvaluechanged')); }
  }
  function device(name, services) {
    const dev = new EventTarget(), chars = new Map(); dev.name = name; dev.id = name;
    const g = dev.gatt = { connected: false, device: dev,
      async connect() { await new Promise(ok => setTimeout(ok, 50)); g.connected = true; chars.clear(); return g; },   // a reconnect gives new characteristics
      disconnect() { if (!g.connected) return; g.connected = false; dev.stopAll(); dev.dispatchEvent(new Event('gattserverdisconnected')); },
      async getPrimaryService(s) {
        const k = full(s); if (!services[k]) throw Error('no service ' + k);
        return { getCharacteristic: async c => { const u = full(c); if (!services[k].includes(u)) throw Error('no characteristic ' + u); if (!chars.has(u)) chars.set(u, new Char(dev, u)); return chars.get(u); } };
      } };
    dev.ch = u => chars.get(full(u)) || { send() {} };
    // radio: packets leave in order, each 8 ms to 60 ms after it was made (connection interval plus retries)
    // one queue, since a timer per packet can swap packets due at the same moment (timers round to whole ms)
    let lastAt = 0; const rr = rng(99), fifo = [];
    const pump = () => setTimeout(() => { while (fifo.length && fifo[0][0] <= now()) { const [, u, b] = fifo.shift(); dev.ch(u).send(b); } if (fifo.length) pump(); }, Math.max(0, (fifo[0][0] - now()) * 1000));
    dev.deliver = (u, bytes) => { const at = Math.max(lastAt, now() + .008 + .052 * rr() ** 3); lastAt = at; fifo.push([at, u, bytes]); if (fifo.length === 1) pump(); };
    return dev;
  }
  const PMD = 'fb005c80-02e7-f387-1cad-8acd2d8df0c8', CP = 'fb005c81-02e7-f387-1cad-8acd2d8df0c8', DATA = 'fb005c82-02e7-f387-1cad-8acd2d8df0c8';
  const mid = n => `273e${n}-4c4d-454d-96be-f03bac821358`, MUSE_CH = ['0001', '0003', '0004', '0005', '0006', '0007', '0009', '000a', '000b', '000f', '0010', '0011'].map(mid);

  // ---- replay: a recorded session's PolarRaw and MuseRaw notifications sent again as they arrived (radio delays included),
  // from when the first device starts; the recording's control replies are skipped, the devices answer like the simulated ones
  S.replay = (rec, file) => {
    const P = rec.PolarRaw || [], M = rec.MuseRaw || [], t0 = Math.min(...[P, M].filter(r => r.length).map(r => r[0][0]));
    let at0 = null;
    const play = (dev, rows, uuid) => {
      let i = 0, timer = null;
      const next = () => {
        const t = now() - at0 + t0;
        while (i < rows.length && rows[i][0] <= t) { const [c, h] = rows[i++][1].split(' '), u = uuid(c); if (u) dev.ch(u).send(h.match(/../g).map(x => parseInt(x, 16))); }
        timer = i < rows.length ? setTimeout(next, (rows[i][0] - t) * 1000) : null;
      };
      dev.go = () => {
        if (timer) return;
        if (at0 === null) { at0 = now(); REC.ev('replay', { file }); }
        const t = now() - at0 + t0; while (i < rows.length && rows[i][0] < t) i++;   // a device started later joins the recording's timeline
        next();
      };
      dev.stopAll = () => { clearTimeout(timer); timer = null; };
    };
    const h10 = device('Polar H10 replay', { [full('heart_rate')]: [full('heart_rate_measurement')], [PMD]: [CP, DATA] });
    play(h10, P, c => ({ hr: full('heart_rate_measurement'), pmd: DATA })[c]);
    h10.write = (u, b) => { if (u !== CP) return; setTimeout(() => h10.ch(CP).send([0xf0, b[0], b[1], 0, 0]), 5); if (b[0] === 2) h10.go(); };
    const muse = device('Muse replay', { [full(0xfe8d)]: MUSE_CH });
    play(muse, M, c => c === '0001' ? null : mid(c));
    muse.write = (u, b) => { if (new TextDecoder().decode(b.slice(1)).trim() === 'd') muse.go(); };
    Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async o => o.filters.some(f => f.services) ? muse : h10 } });
    return { polar: P.length && P[P.length - 1][0] - P[0][0], muse: M.length && M[M.length - 1][0] - M[0][0] };
  };
  if (!window.EDDY_SIM) return S;

  // ---- H10: device clock 40 ppm fast, starts at an arbitrary epoch
  const DRIFT = 40e-6, T0 = now(), EPOCH = 6e8, pd = t => (t - T0) * (1 + DRIFT);   // page time to device time
  const OPT = { seed: 3, ibi: .82, alt: 0, rsa: .05, br: 5, brv: 2, brp: 80, move: 1 };
  const R = beats(3600, OPT), ecgAt = ecg(R, OPT), accAt = acc(OPT);
  S.truth = () => R.map(d => d / (1 + DRIFT) + T0).filter(t => t < now());   // R waves in page time
  const ns = d => { const b = BigInt(Math.round((EPOCH + d) * 1e9)), o = []; for (let i = 0n; i < 8n; i++) o.push(Number((b >> (8n * i)) & 255n)); return o; };
  function h10() {
    const dev = device('Polar H10 SIM0001', { [full('heart_rate')]: [full('heart_rate_measurement')], [full('battery_service')]: [full('battery_level')], [PMD]: [CP, DATA] });
    const on = {}; let timer = null, ri = R.findIndex(r => r > pd(now()));
    const st = {};
    dev.write = (u, b) => {
      if (u !== CP) return;
      const type = b[1], hz = type ? 200 : 130;
      if (b[0] === 2) { on[type] = true; st[type ? 'acc' : 'ecg'] = { i: Math.ceil(pd(now()) * hz), buf: [] }; }
      if (b[0] === 3) on[type] = false;
      setTimeout(() => dev.ch(CP).send([0xf0, b[0], type, 0, 0]), 5);
      if (!timer) timer = setInterval(tick, 10);
    };
    dev.stopAll = () => { clearInterval(timer); timer = null; for (const k in on) on[k] = false; };
    let hrNext = now() + 1;
    function tick() {
      const d = pd(now());
      for (const [type, hz, per, f] of [[0, 130, 73, i => ecgAt(i / 130)], [2, 200, 36, accAt]]) {
        const s = st[type ? 'acc' : 'ecg'];
        if (s && on[type]) while (s.i / hz <= d) { s.buf.push(f(s.i)); s.i++; if (s.buf.length === per) {
          const bytes = [type, ...ns((s.i - 1) / hz), type ? 1 : 0];
          for (const v of s.buf) for (const x of type ? v : [v]) { const y = Math.round(x); if (type) bytes.push(y & 255, y >> 8 & 255); else bytes.push(y & 255, y >> 8 & 255, y >> 16 & 255); }
          dev.deliver(DATA, bytes); s.buf = []; } }
      }
      if (now() >= hrNext) {   // heart rate service: once a second, the RR intervals completed since
        hrNext += 1; const rrs = [];
        while (ri + 1 < R.length && R[ri + 1] <= d) { rrs.push(Math.round((R[ri + 1] - R[ri]) * 1024)); ri++; }
        const hr = rrs.length ? Math.round(60 * 1024 / rrs[rrs.length - 1]) : 70;
        dev.deliver(full('heart_rate_measurement'), [0x10, hr, ...rrs.flatMap(x => [x & 255, x >> 8])]);
      }
    }
    const bl = dev.gatt.getPrimaryService;
    dev.gatt.getPrimaryService = async s => { const sv = await bl(s); if (full(s) === full('battery_service')) { const c = await sv.getCharacteristic('battery_level'); c.value = new DataView(Uint8Array.of(87).buffer); } return sv; };
    return dev;
  }

  // ---- Muse EEG (µV) on TP9, AF7, AF8, TP10, AUX at page time t: alpha (strongest at the ears), brown and white noise;
  // blinks every 3 to 6 s (.2 to .35 s, 100 to 200 µV at AF7/AF8, a tenth at the ears); saccades every .4 to 2.5 s to a new
  // horizontal gaze, a 40 ms step of up to ±30 µV, opposite on AF7 and AF8 and a fifth at the ears; electrode swings during head bouts.
  const head = bouts(17, [.5, .4]), re = rng(23), BL = S.blinks = [], SC = [[0, 0]];   // BL: [start, duration, µV] in page time
  let bEnd = 2;
  function eye(t) {   // [vertical, horizontal] eye potential at the frontal electrodes, µV
    while (bEnd < t + 1) { bEnd += 3 + 3 * re(); BL.push([bEnd, .2 + .15 * re(), 100 + 100 * re()]); }
    while (SC[SC.length - 1][0] < t + 1) SC.push([SC[SC.length - 1][0] + .4 + 2.1 * re(), 30 * (2 * re() - 1)]);
    let v = 0, h = 0;
    for (let i = BL.length - 1; i >= 0 && BL[i][0] > t - 1; i--) { const [s, d, a] = BL[i], x = (t - s) / d; if (x > 0 && x < 1) v += a * (1 - Math.cos(2 * Math.PI * x)) / 2; }
    for (let i = SC.length - 1; i > 0; i--) if (SC[i][0] <= t) { const x = Math.min(1, (t - SC[i][0]) / .04); h = SC[i - 1][1] + (SC[i][1] - SC[i - 1][1]) * x; break; }
    return [v, h];
  }
  const brown = [0, 0, 0, 0, 0], rm = rng(5), ALPHA = [15, 6, 6, 15, 3], VK = [.1, 1, 1, .1, 0], HK = [.2, 1, -1, -.2, 0];
  function eegAt(c, t) {   // call per channel with increasing t
    const [v, h] = eye(t), m = head(t);
    brown[c] = .98 * brown[c] + 1.5 * gauss(rm);
    return ALPHA[c] * Math.sin(2 * Math.PI * 10 * t + c) + brown[c] + 4 * gauss(rm) + VK[c] * v + HK[c] * h + (c === 4 ? 0 : (c % 3 ? 30 : 70) * m.e * Math.sin(2 * Math.PI * m.f[0] * t + c));
  }
  // PPG: a pulse wave peaking 350 ms after each R wave (250 ms to the forehead, 100 ms rise); ACC: gravity tilted by the head's
  // pitch and roll (slow sway, new postures and nods during head bouts) plus noise
  const PT = R.map(d => d / (1 + DRIFT) + T0 + .25); let pk = 0;
  function ppgAt(t) {
    let k = pk; while (k + 1 < PT.length && PT[k + 1] <= t) k++; pk = k;
    let s = 0; for (let i = Math.max(0, k - 2); i <= k; i++) { const x = (t - PT[i]) / .1; if (x > 0) s += x * Math.exp(1 - x); }
    return s;
  }
  function headAcc(t) {
    const m = head(t), th = m.pos[0] + .03 * Math.sin(2 * Math.PI * .07 * t) + .15 * m.e * Math.sin(2 * Math.PI * m.f[0] * t), ph = m.pos[1] + .1 * m.e * Math.sin(2 * Math.PI * m.f[1] * t);
    return [-Math.sin(th), Math.sin(ph) * Math.cos(th), Math.cos(ph) * Math.cos(th)].map(g => g + .005 * gauss(rm));
  }

  // one whole packet in 200 lost, one channel's notification in 300
  function muse() {
    const id = mid, EEG = ['0003', '0004', '0005', '0006', '0007'].map(id);
    const dev = device('Muse-SIM', { [full(0xfe8d)]: MUSE_CH });
    let timer = null, seq = 65500, eegSeq = 0, accSeq = 0, ppgSeq = 0, t0 = 0, sent = { lostWhole: 0, lostOne: 0 };
    S.muse = sent;
    dev.write = (u, b) => { const c = new TextDecoder().decode(b.slice(1)).trim(); if (c === 'd') { t0 = now(); eegSeq = accSeq = ppgSeq = 0; timer = timer || setInterval(tick, 10); } if (c === 'h') { clearInterval(timer); timer = null; } };
    dev.stopAll = () => { clearInterval(timer); timer = null; };
    function tick() {
      const d = (now() - t0);
      while ((eegSeq + 1) * 12 / 256 <= d) {
        const q = (seq + eegSeq) & 65535, whole = eegSeq % 200 === 199;
        if (whole) sent.lostWhole++;
        EEG.forEach((u, c) => {
          const x = []; for (let i = 0; i < 12; i++) x.push(Math.max(0, Math.min(4095, Math.round(eegAt(c, t0 + (eegSeq * 12 + i) / 256) / .48828125) + 0x800)));
          const bytes = [q >> 8, q & 255]; for (let i = 0; i < 12; i += 2) bytes.push(x[i] >> 4, (x[i] & 15) << 4 | x[i + 1] >> 8, x[i + 1] & 255);
          const one = eegSeq % 300 === 150 && c === 2; if (one) sent.lostOne++;
          if (!whole && !one) dev.deliver(u, bytes);
        });
        eegSeq++;
      }
      while ((ppgSeq + 1) * 6 / 64 <= d) {   // the pulse wave on top of each channel's level
        const w = [0, 1, 2, 3, 4, 5].map(i => ppgAt(t0 + (ppgSeq * 6 + i) / 64));
        ['000f', '0010', '0011'].forEach((u, c) => { const bytes = [ppgSeq >> 8 & 255, ppgSeq & 255];
          for (let i = 0; i < 6; i++) { const v = Math.round([2e4, 3e5, 2e5][c] * (1 + .02 * w[i])); bytes.push(v >> 16 & 255, v >> 8 & 255, v & 255); }
          dev.deliver(id(u), bytes); });
        ppgSeq++;
      }
      while ((accSeq + 1) * 3 / 52 <= d) {
        const bytes = [accSeq >> 8 & 255, accSeq & 255];
        for (let i = 0; i < 3; i++) for (const g of headAcc(t0 + (accSeq * 3 + i) / 52)) { const v = Math.round(g / .0000610352); bytes.push(v >> 8 & 255, v & 255); }
        dev.deliver(id('000a'), bytes); accSeq++;
      }
    }
    return dev;
  }

  const made = {};
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async o => {
    const k = o.filters.some(f => f.services) ? 'muse' : 'h10';
    return made[k] = made[k] || (k === 'muse' ? muse() : h10()); } } });
  S.drop = k => made[k].gatt.disconnect();   // what the strap slipping off looks like
  return window.SIM = S;
})();
if (typeof module !== 'undefined') module.exports = SIM;
else if (window.REC) {   // panel switch: reloads with or without ?demo
  const d = document.createElement('label'); d.style.display = 'block';
  d.innerHTML = `<input type="checkbox"${window.EDDY_SIM ? ' checked' : ''}> ${tr0('Simulated devices')}`;
  d.firstChild.onchange = () => { const u = new URL(location); if (d.firstChild.checked) u.searchParams.set('demo', ''); else u.searchParams.delete('demo'); location = u; };
  REC.devs.prepend(d);
  // replay a recording as if live: pick its .xdf, then connect the devices as usual
  const r = document.createElement('label'); r.style.display = 'block';
  r.innerHTML = `<span>${tr0('Replay a recording:')}</span> <input type="file" accept=".xdf">`;
  r.lastChild.onchange = async () => {
    const f = r.lastChild.files[0]; if (!f) return;
    try {
      const len = SIM.replay(XDF.read(await f.arrayBuffer(), ['PolarRaw', 'MuseRaw']), f.name), m = s => s ? Math.round(s / 60) + ' min' : 'none';
      r.firstChild.textContent = `${f.name}: Polar ${m(len.polar)}, Muse ${m(len.muse)}. Connect the devices to start.`;
    } catch (e) { REC.err(e); }
  };
  d.after(r);
}
