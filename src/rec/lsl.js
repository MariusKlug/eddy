// Every stream also goes to tools/rec/eddy_lsl.py over a local websocket, which makes the LSL outlets.
// Off until turned on (a public page asking for the local network would prompt every visitor); then it reconnects by itself.
(() => {
  const KEY = NS + 'eddy-lsl', ADDR = 'ws://127.0.0.1:8765', now = () => performance.now() / 1000;
  let on = localStorage.getItem(KEY) === '1', ws = null, ok = false, told = new Set(), buf = new Map();
  REC.tap = (s, v, t) => {
    if (!ok) return;
    if (!told.has(s)) { told.add(s); ws.send(JSON.stringify({ s: { uid: s.uid, name: s.name, type: s.type, rate: s.rate, format: s.format, channels: s.channels, desc: s.desc || {} } })); buf.set(s, { t: [], v: [] }); }
    const b = buf.get(s); b.t.push(t); b.v.push(v);
  };
  setInterval(() => {
    if (!ok) return;
    for (const [s, b] of buf) if (b.t.length) { ws.send(JSON.stringify({ d: s.uid, t: b.t, v: b.v })); b.t = []; b.v = []; }
  }, 50);
  function connect() {
    if (!on || ws) return;
    ws = new WebSocket(ADDR);
    ws.onmessage = e => { const m = JSON.parse(e.data); if ('ping' in m) { ws.send(JSON.stringify({ pong: m.ping, t: now() })); if (!ok) { ok = true; row(); } } };
    ws.onclose = () => { ws = null; ok = false; told = new Set(); buf = new Map(); row(); setTimeout(connect, 3000); };
  }
  const d = document.createElement('div');
  d.innerHTML = `<button class="dv">LSL</button><span class="st"></span>`;
  const btn = d.querySelector('button'), sp = d.querySelector('.st');
  btn.onclick = () => { on = !on; localStorage.setItem(KEY, on ? '1' : '0'); if (on) connect(); else if (ws) ws.close(); row(); };
  REC.devs.appendChild(d);
  function row() { btn.textContent = on ? tr0('Turn off LSL') : 'LSL'; sp.textContent = on ? ' ' + tr0(ok ? 'LSL connected' : 'LSL not connected') : ''; }
  row(); connect();
})();
