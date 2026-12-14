// Simulated Polar H10 and Muse for tests and demos: synthetic signals sent as the devices' own packet bytes through a fake
// navigator.bluetooth (installed when window.EDDY_SIM is set or the address has ?demo), with a drifting device clock and radio delays.
const SIM = (() => {
  if (typeof window !== 'undefined' && /[?&]demo\b/.test(location.search)) window.EDDY_SIM = 1;
  const rng = seed => { let s = seed >>> 0; return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32; };
  const gauss = r => { let u = 0; for (let i = 0; i < 6; i++) u += r(); return (u - 3) * Math.SQRT2; };   // about N(0, 1)
  // breathing phase in cycles at time t: period o.br, wandering by ±o.brv s over o.brp s
  function breath(o) {
    const dt = .1, ph = [0];
    return t => {
      const x = Math.max(0, t / dt), i = Math.floor(x);
      while (ph.length < i + 2) { const k = ph.length; ph.push(ph[k - 1] + dt / (o.br + (o.brv || 0) * Math.sin(2 * Math.PI * k * dt / (o.brp || 90)))); }
      return ph[i] + (ph[i + 1] - ph[i]) * (x - i);
    };
  }
  // R waves in device seconds: mean interval, odd/even alternation, breathing (RSA), slow wander, small beat noise
  function beats(dur, o) {
    const r = rng(o.seed), R = [], ph = breath(o); let t = .7, k = 0, w = 0;
    while (t < dur) { R.push(t); w = .97 * w + .006 * gauss(r); t += o.ibi + (k++ % 2 ? o.alt : -o.alt) + o.rsa * Math.sin(2 * Math.PI * ph(t)) + w + .004 * gauss(r); }
    return R;
  }
  // the strap's accelerometer (mg) at sample i of 200 Hz: breathing tilts it a little, plus sensor noise
  function acc(o) {
    const ph = breath(o), r = rng(o.seed + 11);
    return i => { const b = Math.cos(2 * Math.PI * (ph(i / 200) - .1)); return [3 * gauss(r), -8 + 20 * b + 3 * gauss(r), 990 + 6 * b + 3 * gauss(r)]; };
  }
  const WAVES = [[-.2, 120, .025], [-.03, -90, .008], [0, 1100, .009], [.03, -280, .01], [.27, 280, .045]];   // P Q R S T: offset s, µV, width s
  function ecg(R, o) {   // call with increasing t
    const r = rng(o.seed + 7), ph = breath(o); let j = 0;
    return t => {
      while (j < R.length - 1 && R[j + 1] < t - .6) j++;
      let v = 0;
      for (let i = j; i < R.length && R[i] < t + .6; i++) for (const [d, a, s] of WAVES) { const x = (t - R[i] - d) / s; if (x * x < 40) v += a * (1 + .1 * Math.sin(2 * Math.PI * ph(R[i]))) * Math.exp(-x * x / 2); }
      return v + 150 * Math.sin(2 * Math.PI * .3 * t) + 25 * Math.sin(2 * Math.PI * 50 * t) + (o.noise ?? 15) * gauss(r) + 300;
    };
  }
  const S = { beats, ecg, acc, rng, gauss };
  if (typeof window === 'undefined' || !window.EDDY_SIM) return S;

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

  // ---- H10: device clock 40 ppm fast, starts at an arbitrary epoch
  const DRIFT = 40e-6, T0 = now(), EPOCH = 6e8, pd = t => (t - T0) * (1 + DRIFT);   // page time to device time
  const OPT = { seed: 3, ibi: .82, alt: .02, rsa: .05, br: 5, brv: 2, brp: 80 };
  const R = beats(3600, OPT), ecgAt = ecg(R, OPT), accAt = acc(OPT);
  S.truth = () => R.map(d => d / (1 + DRIFT) + T0).filter(t => t < now());   // R waves in page time
  const PMD = 'fb005c80-02e7-f387-1cad-8acd2d8df0c8', CP = 'fb005c81-02e7-f387-1cad-8acd2d8df0c8', DATA = 'fb005c82-02e7-f387-1cad-8acd2d8df0c8';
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

  // ---- Muse: alpha at 10 Hz on all channels, one whole packet in 200 lost, one channel's notification in 300
  function muse() {
    const id = n => `273e${n}-4c4d-454d-96be-f03bac821358`, EEG = ['0003', '0004', '0005', '0006', '0007'].map(id);
    const dev = device('Muse-SIM', { [full(0xfe8d)]: ['0001', '0003', '0004', '0005', '0006', '0007', '0009', '000a', '000b', '000f', '0010', '0011'].map(id) });
    const r = rng(5); let timer = null, seq = 65500, eegSeq = 0, accSeq = 0, ppgSeq = 0, t0 = 0, sent = { lostWhole: 0, lostOne: 0 };
    S.muse = sent;
    dev.write = (u, b) => { const c = new TextDecoder().decode(b.slice(1)).trim(); if (c === 'd') { t0 = now(); eegSeq = accSeq = ppgSeq = 0; timer = timer || setInterval(tick, 10); } if (c === 'h') { clearInterval(timer); timer = null; } };
    dev.stopAll = () => { clearInterval(timer); timer = null; };
    const brown = [0, 0, 0, 0, 0];
    function tick() {
      const d = (now() - t0);
      while ((eegSeq + 1) * 12 / 256 <= d) {
        const q = (seq + eegSeq) & 65535, whole = eegSeq % 200 === 199;
        if (whole) sent.lostWhole++;
        EEG.forEach((u, c) => {
          const x = []; for (let i = 0; i < 12; i++) { const t = (eegSeq * 12 + i) / 256; brown[c] = .98 * brown[c] + 1.5 * gauss(r); x.push(Math.max(0, Math.min(4095, Math.round((15 * Math.sin(2 * Math.PI * 10 * t + c) + brown[c] + 4 * gauss(r)) / .48828125) + 0x800))); }
          const bytes = [q >> 8, q & 255]; for (let i = 0; i < 12; i += 2) bytes.push(x[i] >> 4, (x[i] & 15) << 4 | x[i + 1] >> 8, x[i + 1] & 255);
          const one = eegSeq % 300 === 150 && c === 2; if (one) sent.lostOne++;
          if (!whole && !one) dev.deliver(u, bytes);
        });
        eegSeq++;
      }
      while ((ppgSeq + 1) * 6 / 64 <= d) {   // a pulse wave at 72 bpm on top of each channel's level
        ['000f', '0010', '0011'].forEach((u, c) => { const bytes = [ppgSeq >> 8 & 255, ppgSeq & 255];
          for (let i = 0; i < 6; i++) { const t = (ppgSeq * 6 + i) / 64, v = Math.round([2e4, 3e5, 2e5][c] * (1 + .02 * Math.sin(2 * Math.PI * 1.2 * t))); bytes.push(v >> 16 & 255, v >> 8 & 255, v & 255); }
          dev.deliver(id(u), bytes); });
        ppgSeq++;
      }
      while ((accSeq + 1) * 3 / 52 <= d) { const bytes = [accSeq >> 8 & 255, accSeq & 255]; for (let i = 0; i < 3; i++) for (const g of [0, 0, 1]) { const v = Math.round(g / .0000610352); bytes.push(v >> 8 & 255, v & 255); } dev.deliver(id('000a'), bytes); accSeq++; }
    }
    return dev;
  }

  const made = {};
  Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async o => {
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
}
