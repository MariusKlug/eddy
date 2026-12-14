// Polar H10 and Muse (classic firmware) over Web Bluetooth: connect, parse, map device time onto page time (plan: docs/rec-plan.md, phase 2).
// Packet formats: Polar BLE SDK (PMD) and muse-js. Every notification also goes raw into <Device>Raw, so a session can be replayed.
const BLE = (() => {
  const now = () => performance.now() / 1000;
  const sleep = ms => new Promise(ok => setTimeout(ok, ms));
  const hex = v => Array.from(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), b => b.toString(16).padStart(2, '0')).join('');
  const PMD = 'fb005c80-02e7-f387-1cad-8acd2d8df0c8', PMD_CP = 'fb005c81-02e7-f387-1cad-8acd2d8df0c8', PMD_DATA = 'fb005c82-02e7-f387-1cad-8acd2d8df0c8';
  const MUSE = 0xfe8d, mu = id => `273e${id}-4c4d-454d-96be-f03bac821358`;

  // Device time to page time: the smallest (arrival - device time) over the last 20 s. Radio delays only add, so the
  // minimum is the least delayed packet; the window follows the clocks' drift (~50 ppm = 1 ms per 20 s). The offset in use
  // ramps toward it by at most 5 ms per second of device time, sample by sample, so a less delayed packet never bunches
  // samples (0.5% of a sample step). see() takes a frame's last device time; t() then serves that frame's samples.
  function clock() {
    const q = []; let o0 = null, o = null, from = null, last = null;
    const at = dev => o0 + Math.max(-.005 * (dev - from), Math.min(.005 * (dev - from), q[0][1] - o0));
    return { see(dev, arr) {
        const x = arr - dev; while (q.length && q[q.length - 1][1] >= x) q.pop(); q.push([arr, x]); while (q[0][0] < arr - 20) q.shift();
        if (o === null) { o0 = o = x; from = last = dev; return; }
        o0 = o; from = last; o = at(Math.max(dev, last)); last = Math.max(dev, last); },
      t: dev => dev + at(Math.max(from, Math.min(dev, last))) };
  }
  // A frame's samples end at device time T; they spread over the time since the last frame, unless one went missing.
  function spread(s, T, n, hz) {
    const d = s.T !== undefined && Math.abs((T - s.T) * hz / n - 1) < .2 ? (T - s.T) / n : 1 / hz; s.T = T;
    return i => T - (n - 1 - i) * d;
  }
  // st.gen: after a reconnect the old characteristics' listeners go quiet, in case the browser hands back the same objects
  const on = (st, c, f) => { const gen = st.gen; c.addEventListener('characteristicvaluechanged', e => { if (gen !== st.gen) return;
    try { f(e.target.value, e.timeStamp > 0 ? e.timeStamp / 1000 : now()); } catch (x) { REC.err(x); } }); };
  const S = {};   // streams, made on the first connection of each kind and kept, so a reconnect continues them

  // ---- Polar H10: ECG 130 Hz and ACC 200 Hz from the PMD service, heart rate and RR from the standard service
  const ECG_START = [2, 0, 0, 1, 0x82, 0, 1, 1, 0x0e, 0], ACC_START = [2, 2, 0, 1, 0xc8, 0, 1, 1, 0x10, 0, 2, 1, 8, 0];
  async function polar(g, st) {
    const s = S.polar = S.polar || {
      ecg: REC.stream({ name: 'PolarECG', type: 'ECG', rate: 130, format: 'float32', channels: [{ label: 'ECG', unit: 'microvolts', type: 'ECG' }] }),
      acc: REC.stream({ name: 'PolarACC', type: 'Accelerometer', rate: 200, format: 'float32', channels: ['x', 'y', 'z'].map(label => ({ label, unit: 'mg' })) }),
      hr: REC.stream({ name: 'PolarHR', type: 'HR', rate: 0, format: 'float32', channels: [{ label: 'HR', unit: 'bpm' }, { label: 'RR', unit: 'ms' }],
        desc: { note: 'one sample per RR interval the strap reports, stamped on arrival' } }),
      raw: REC.stream({ name: 'PolarRaw', type: 'Raw', rate: 0, format: 'string', channels: [{ label: 'packet', type: 'characteristic and hex bytes' }] }) };
    // kept across reconnects: the strap's clock runs on, so the offset learnt before a dropout still holds after it
    const ecgT = st.ecgT = st.ecgT || { ck: clock() }, accT = st.accT = st.accT || { ck: clock() };
    const hm = await (await g.getPrimaryService('heart_rate')).getCharacteristic('heart_rate_measurement');
    on(st, hm, (v, arr) => {
      s.raw.push(['hr ' + hex(v)], arr);
      const f = v.getUint8(0), hr = f & 1 ? v.getUint16(1, true) : v.getUint8(1);
      let i = (f & 1 ? 3 : 2) + (f & 8 ? 2 : 0), any = false;
      if (f & 16) for (; i + 1 < v.byteLength; i += 2) { s.hr.push([hr, v.getUint16(i, true) / 1.024], arr); any = true; }
      if (!any) s.hr.push([hr, NaN], arr);
      st.hr = HEART.strap = hr;
    });
    await hm.startNotifications();
    try { st.batt = (await (await (await g.getPrimaryService('battery_service')).getCharacteristic('battery_level')).readValue()).getUint8(0); } catch (e) { /* optional */ }
    const p = await g.getPrimaryService(PMD), cp = await p.getCharacteristic(PMD_CP), data = await p.getCharacteristic(PMD_DATA);
    let wait = null;
    on(st, cp, (v, arr) => { s.raw.push(['cp ' + hex(v)], arr); if (wait && v.getUint8(0) === 0xf0) { wait(v); wait = null; } });
    on(st, data, (v, arr) => {
      s.raw.push(['pmd ' + hex(v)], arr);
      const type = v.getUint8(0), ft = v.getUint8(9), ts = v.getBigUint64(1, true);
      if (st.base === undefined) st.base = ts;
      const T = Number(ts - st.base) / 1e9;   // ns since 2000 lose precision as a Number; the difference doesn't
      if (type === 0) {
        if (ft !== 0) throw Error(tr0('The H10 sent ECG in an unknown format:') + ' ' + ft);
        const n = (v.byteLength - 10) / 3, at = spread(ecgT, T, n, 130); ecgT.ck.see(T, arr);
        for (let i = 0; i < n; i++) {
          const b = 10 + 3 * i, x = (v.getUint8(b) | v.getUint8(b + 1) << 8 | v.getInt8(b + 2) << 16), t = ecgT.ck.t(at(i));
          s.ecg.push([x], t); HEART.push(x, t);
        }
      } else if (type === 2) {
        const k = ft + 1, n = (v.byteLength - 10) / (3 * k), at = spread(accT, T, n, 200); accT.ck.see(T, arr);   // frame type 0/1/2: 1/2/3 bytes per axis
        const rd = o => k === 1 ? v.getInt8(o) : k === 2 ? v.getInt16(o, true) : v.getUint8(o) | v.getUint8(o + 1) << 8 | v.getInt8(o + 2) << 16;
        for (let i = 0; i < n; i++) { const b = 10 + 3 * k * i, x = [rd(b), rd(b + k), rd(b + 2 * k)], t = accT.ck.t(at(i)); s.acc.push(x, t); HEART.acc(x, t); }
      }
    });
    await cp.startNotifications(); await data.startNotifications();
    const cmd = async (b, need) => {
      const r = new Promise(ok => { wait = ok; });
      await cp.writeValue(new Uint8Array(b));
      const v = await Promise.race([r, sleep(3000)]);
      if (need && (!v || v.getUint8(3) !== 0)) throw Error(tr0('The H10 did not start the stream. Close other apps that use it and try again.') + (v ? ' (' + v.getUint8(3) + ')' : ''));
    };
    await cmd([3, 0]); await cmd([3, 2]);   // stop first: a stream left running by an earlier page answers "already started"
    await cmd(ECG_START, 1); await cmd(ACC_START, 1);
    st.info = () => `HR ${st.hr ?? '–'}` + (st.batt !== undefined ? ` · ${st.batt}%` : '');
  }

  // ---- Muse: EEG 256 Hz (TP9, AF7, AF8, TP10, AUX), PPG 64 Hz, ACC 52 Hz. Channels of one packet arrive as
  // separate notifications that share a 16-bit sequence number; the sequence also gives the device time.
  function packets(widths, per, hz, dec, out, st) {
    const pend = new Map(), ck = clock(); let top = null, last = null;
    const unwrap = q => top === null ? (top = q) : (top += ((q - top) % 65536 + 98304) % 65536 - 32768);   // nearest to the last one seen
    function emit(s) {
      const p = pend.get(s); pend.delete(s);
      if (last !== null && s <= last) return;   // late, after its sequence was already written with gaps
      if (last !== null) st.lost += s - last - 1;
      last = s; ck.see((s * per + per - 1) / hz, p.arr);
      for (let i = 0; i < per; i++) out.push(widths.flatMap((w, k) => p.ch[k] ? p.ch[k].map(c => c[i]) : Array(w).fill(NaN)), ck.t((s * per + i) / hz));
    }
    return (k, v, arr) => {
      const s = unwrap(v.getUint16(0));
      if (!pend.has(s)) pend.set(s, { arr, ch: [] });
      const p = pend.get(s); p.arr = Math.min(p.arr, arr); p.ch[k] = dec(v, per);
      // packets arrive in order, so a complete one closes all before it (a channel's notification got lost there)
      const lim = widths.every((w, j) => p.ch[j]) ? s : s - 4;
      for (const q of [...pend.keys()].sort((a, b) => a - b)) if (q <= lim) emit(q);
    };
  }
  const DEC = {   // each returns one array of samples per channel the characteristic carries
    eeg: (v, n) => [Array.from({ length: n }, (_, i) => { const b = 2 + (i * 3 >> 1), x = i % 2 ? (v.getUint8(b) & 15) << 8 | v.getUint8(b + 1) : v.getUint8(b) << 4 | v.getUint8(b + 1) >> 4; return .48828125 * (x - 0x800); })],
    ppg: (v, n) => [Array.from({ length: n }, (_, i) => v.getUint8(2 + 3 * i) << 16 | v.getUint8(3 + 3 * i) << 8 | v.getUint8(4 + 3 * i))],
    acc: (v, n) => [0, 1, 2].map(a => Array.from({ length: n }, (_, i) => v.getInt16(2 + 6 * i + 2 * a) * .0000610352)),
  };
  async function muse(g, st) {
    const s = S.muse = S.muse || {
      eeg: REC.stream({ name: 'MuseEEG', type: 'EEG', rate: 256, format: 'float32', channels: ['TP9', 'AF7', 'AF8', 'TP10', 'AUX'].map(label => ({ label, unit: 'microvolts', type: 'EEG' })) }),
      ppg: REC.stream({ name: 'MusePPG', type: 'PPG', rate: 64, format: 'float32', channels: ['ambient', 'infrared', 'red'].map(label => ({ label, unit: 'raw' })) }),
      acc: REC.stream({ name: 'MuseACC', type: 'Accelerometer', rate: 52, format: 'float32', channels: ['x', 'y', 'z'].map(label => ({ label, unit: 'g' })) }),
      raw: REC.stream({ name: 'MuseRaw', type: 'Raw', rate: 0, format: 'string', channels: [{ label: 'packet', type: 'characteristic and hex bytes' }] }) };
    st.lost = 0;
    const svc = await g.getPrimaryService(MUSE), ch = id => svc.getCharacteristic(mu(id));
    const ctl = await ch('0001');
    st.send = c => { const b = new TextEncoder().encode('X' + c + '\n'); b[0] = b.length - 1; return ctl.writeValue(b); };
    await st.send('h');
    const sub = async (ids, f) => { for (const [k, id] of ids.entries()) { const c = await ch(id); on(st, c, (v, arr) => { s.raw.push([id + ' ' + hex(v)], arr); f(k, v, arr); }); await c.startNotifications(); } };
    await sub(['0003', '0004', '0005', '0006', '0007'], packets([1, 1, 1, 1, 1], 12, 256, DEC.eeg, s.eeg, st));
    await sub(['000a'], packets([3], 3, 52, DEC.acc, s.acc, st));
    await sub(['000b'], (k, v) => { st.batt = Math.round(v.getUint16(2) / 512); });
    let ppg = true;
    try { await sub(['000f', '0010', '0011'], packets([1, 1, 1], 6, 64, DEC.ppg, s.ppg, st)); } catch (e) { ppg = false; }   // the first Muse has no PPG
    await st.send(ppg ? 'p50' : 'p21'); await st.send('s'); await st.send('d');
    clearInterval(st.keep); st.keep = setInterval(() => g.connected && st.send('k').catch(() => {}), 5000);
    st.info = () => `${st.batt !== undefined ? st.batt + '% · ' : ''}${tr0('lost packets')} ${st.lost}`;
    if (typeof BRAIN !== 'undefined') BRAIN.attach(s);
  }

  // ---- connecting, reconnecting, the panel rows
  const KINDS = {
    polar: { name: 'Polar H10', start: polar, view: () => HEART.show(), req: { filters: [{ namePrefix: 'Polar H10' }], optionalServices: ['heart_rate', 'battery_service', PMD] } },
    muse: { name: 'Muse', start: muse, view: () => BRAIN.show(), req: { filters: [{ services: [MUSE] }] } },
  };
  const devs = {};
  async function connect(kind) {
    if (!navigator.bluetooth) throw Error(tr0('Bluetooth needs Chrome or Edge.'));
    const K = KINDS[kind], dev = await navigator.bluetooth.requestDevice(K.req), st = devs[kind] = { dev, on: true, state: 'connecting', info: null };
    dev.addEventListener('gattserverdisconnected', () => { if (st.on) { REC.ev('device_lost', { device: kind }); retry(kind, st); } });
    row(kind);
    st.gen = 1; await K.start(await dev.gatt.connect(), st);
    st.state = 'on'; REC.ev('device_on', { device: kind, name: dev.name }); row(kind);
  }
  async function retry(kind, st) {
    st.state = 'reconnecting'; row(kind);
    while (st.on && !st.dev.gatt.connected) {
      await sleep(2000);
      try { st.gen++; await KINDS[kind].start(await st.dev.gatt.connect(), st); st.state = 'on'; REC.ev('device_on', { device: kind, name: st.dev.name, again: true }); } catch (e) { /* try again */ }
    }
    row(kind);
  }
  function disconnect(kind) {
    const st = devs[kind]; st.on = false; clearInterval(st.keep); delete devs[kind];
    if (st.dev.gatt.connected) st.dev.gatt.disconnect();
    REC.ev('device_off', { device: kind }); row(kind);
  }
  const rows = {};
  for (const kind in KINDS) {
    const d = document.createElement('div'); d.translate = false;   // tr0 below
    d.innerHTML = `<button class="dv"></button><span class="st" translate="no"></span> <button class="vw" hidden>${tr0('Live view')}</button>`;
    const [b, v] = d.querySelectorAll('button');
    b.onclick = () => devs[kind] ? disconnect(kind) : connect(kind).catch(e => { if (devs[kind]) disconnect(kind); if (e.name !== 'NotFoundError') REC.err(e); });   // NotFoundError: the chooser was closed
    v.onclick = () => KINDS[kind].view();
    REC.devs.appendChild(d); rows[kind] = d;
  }
  function row(kind) {
    const d = rows[kind], st = devs[kind], b = d.querySelector('.dv');
    b.textContent = st ? tr0('Disconnect') : KINDS[kind].name;
    d.querySelector('.st').textContent = !st ? '' : ' ' + (st.state === 'on' ? st.dev.name + (st.info ? ' · ' + st.info() : '') : tr0(st.state === 'connecting' ? 'connecting…' : 'reconnecting…'));
    d.querySelector('.vw').hidden = !st || st.state !== 'on';
  }
  setInterval(() => { for (const k in KINDS) row(k); }, 1000);
  for (const k in KINDS) row(k);
  return { devs, connect, disconnect, clock };
})();
