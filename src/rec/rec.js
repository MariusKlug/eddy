// Eddy Rec: recorder, game streams and events (plan: docs/rec-plan.md). build4.py puts it inside the engine's block in the rec build only.
window.REC = (() => {
  const now = () => performance.now() / 1000;
  const streams = [], prm = {};   // prm: each live view's settings (params()), logged at rec_start and on every change
  let sess = null;   // the recording in progress: { id, n (next chunk), info, start }
  let tap = null;    // the LSL relay's feed (lsl.js), recording or not

  // ---- storage: a chunk of XDF bytes every 2 s, so a crash loses at most 2 s
  let dbP = null;
  const db = () => dbP = dbP || new Promise((ok, no) => { const r = indexedDB.open(NS + 'rec', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('sess', { keyPath: 'id' }); r.result.createObjectStore('chunk', { keyPath: ['s', 'n'] }); };
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const store = async (name, rw) => (await db()).transaction(name, rw ? 'readwrite' : 'readonly').objectStore(name);
  const chunksOf = id => IDBKeyRange.bound([id, 0], [id, Infinity]);
  const foot = () => streams.filter(s => s.hdr).map(s => [s.id, s.first, s.last, s.count]);

  function stream(o) {   // o: { name, type, rate, format, channels: [label or { label, unit, type }], desc }
    const s = { ...o, id: streams.length + 1, uid: Math.random().toString(36).slice(2), channels: o.channels.map(c => typeof c === 'string' ? { label: c } : c),
      ts: [], vals: [], first: null, last: null, count: 0, hdr: false, live: 0, hz: 0,
      push(v, t = now()) { s.live++; if (sess) { s.ts.push(t); s.vals.push(v); } if (tap) tap(s, v, t); } };
    streams.push(s); return s;
  }
  function flush() {
    if (!sess) return;
    const parts = [];
    for (const s of streams) {
      if (!s.hdr) { parts.push(XDF.streamHeader(s)); s.hdr = true; }   // a stream that appears mid-recording gets its header in the next chunk
      if (!s.ts.length) continue;
      parts.push(XDF.samples(s, s.ts, s.vals));
      if (s.first === null) s.first = s.ts[0];
      s.last = s.ts[s.ts.length - 1]; s.count += s.ts.length; s.ts = []; s.vals = [];
    }
    const id = sess.id, n = sess.n++, rec = { ...sess, dur: now() - sess.t0, foot: foot() };
    store('chunk', 1).then(st => req(st.put({ s: id, n, b: new Blob(parts) }))).then(() => store('sess', 1)).then(st => req(st.put(rec))).catch(e => err(e));
  }
  setInterval(flush, 2000);
  addEventListener('pagehide', flush);

  async function start() {
    if (sess) return;
    const old = await req((await store('sess')).getAll());
    for (const o of old.filter(o => o.saved)) await drop(o.id);   // the last saved recording stays until the next one starts, in case the download got lost
    for (const s of streams) { s.ts = []; s.vals = []; s.first = s.last = null; s.count = 0; s.hdr = false; }
    pGoals = pL = null;   // the level on screen gets its level_start in the recording
    const d = new Date();
    sess = { id: d.getTime(), n: 0, t0: now(), saved: false, name: 'eddy-' + d.toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-'),
      info: { datetime: d.toISOString(), time_origin_unix: performance.timeOrigin / 1000, clock: 'performance.now() in seconds', page: location.href.split('?')[0], build: BUILD } };
    ev('rec_start', { params: prm }); flush(); ui();
  }
  async function stop() {
    if (!sess) return;
    ev('rec_stop'); flush(); const id = sess.id; sess = null; ui();
    await save(id);
  }
  async function save(id) {
    const o = await req((await store('sess')).get(id)), ch = await req((await store('chunk')).getAll(chunksOf(id)));
    const blob = new Blob([XDF.magic(), XDF.fileHeader(o.info), ...ch.map(c => c.b), ...o.foot.map(f => XDF.footer({ id: f[0] }, f[1], f[2], f[3]))], { type: 'application/octet-stream' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = o.name + '.xdf'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    o.saved = true; await req((await store('sess', 1)).put(o)); lastSaved = o; ui();
  }
  async function drop(id) {
    await req((await store('chunk', 1)).delete(chunksOf(id))); await req((await store('sess', 1)).delete(id));
  }

  // ---- game: one sample per drawn frame, events from what changed since the last frame
  const E = stream({ name: 'EddyEvents', type: 'Markers', rate: 0, format: 'string', channels: [{ label: 'event', type: 'JSON' }] });
  const ev = (type, o, t) => E.push([JSON.stringify({ type, ...o })], t);
  const G = stream({ name: 'EddyGame', type: 'Game', rate: 0, format: 'float32', channels: [
    ['level', 'index'], ['level_time', 's'], ['ring1', 'fill'], ['ring2', 'fill'], ['ring3', 'fill'], ['ring4', 'fill'], ['power', 'pump strength sum'],
    ['ink', 'world units² of full ink'], ['ink_speed', 'world units/s, ink-weighted'], ['water_speed', 'world units/s, mean over water'], ['brightness', 'relative luminance, water canvas only'],
    ['pointer_x', 'world units'], ['pointer_y', 'world units'], ['pointer_sx', 'css px'], ['pointer_sy', 'css px'], ['buttons', 'bitmask']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'GPU channels (ink, speeds, brightness) are read back a few frames late but carry the time of the frame they were measured in' } });
  const ptr = { sx: NaN, sy: NaN, b: 0 };
  for (const k of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel']) addEventListener(k, e => {
    ptr.sx = e.clientX; ptr.sy = e.clientY; ptr.b = e.buttons;
    if (k !== 'pointermove') { const w = fromPx(e.clientX * dpr, e.clientY * dpr); ev(k.slice(7), { x: r3(w.x), y: r3(w.y), sx: e.clientX, sy: e.clientY, id: e.pointerId, button: e.button, on: e.target.id || e.target.nodeName }, e.timeStamp / 1000); }
  }, { capture: true, passive: true });
  const r3 = v => Math.round(v * 1000) / 1000;
  const toolId = new WeakMap(); let toolN = 0;
  const tkey = t => JSON.stringify([t.type, r3(t.x), r3(t.y), r3(t.a ?? 0), r3(t.p ?? 1), !!t.lock, !!t.alock]);
  let pGoals = null, pL = null, pDone = false, pTools = new Map(), pGates = new Set(), pRing = [], pHeld = null;
  function events(t) {
    if (goals !== pGoals) {   // loadLevel makes a new goals array, also when a level restarts
      if (pL) ev('level_end', { name: pL.name, solved: pDone }, t);
      pGoals = goals; pL = L; pDone = false; pTools = new Map(); pRing = goals.map(() => ({}));
      ev('level_start', { index: li, name: L.name, swirl: swirlMagic ? 'magic' : 'real', def: L }, t);   // def: the whole level as written (board, rings, tools, par)
    }
    if (!ptrs.size) {   // tools as they stand once the finger is off, like the action log
      const cur = new Map();
      for (const o of tools) { if (!toolId.has(o)) toolId.set(o, ++toolN); cur.set(o, tkey(o)); }
      for (const [o, k] of cur) { const was = pTools.get(o), j = JSON.parse(k), d = { id: toolId.get(o), tool: j[0], x: j[1], y: j[2], a: j[3], p: j[4], lock: j[5], alock: j[6] };
        if (was === undefined) ev('tool_add', d, t); else if (was !== k) ev('tool_set', d, t); }
      for (const [o] of pTools) if (!cur.has(o)) ev('tool_remove', { id: toolId.get(o), tool: o.type }, t);
      pTools = cur;
    }
    const gates = (L.obs || []).filter(x => x.gate);
    for (const o of gateOpen) if (!pGates.has(o)) ev('gate_open', { gate: gates.indexOf(o) }, t);
    for (const o of pGates) if (!gateOpen.has(o)) ev('gate_close', { gate: gates.indexOf(o) }, t);
    pGates = new Set(gateOpen);
    goals.forEach((g, i) => { const p = pRing[i];
      if (!!g.full !== !!p.full) ev(g.full ? 'ring_full' : 'ring_lost', { ring: i + 1 }, t);
      if (g.done && !p.done) ev('ring_done', { ring: i + 1 }, t);
      p.full = g.full; p.done = g.done; });
    if (done && !pDone) ev('level_solved', { t: r3(levelTime), score: scoreNow() }, t);
    pDone = done;
    const held = waterHeld() || !$('menu').hidden;
    if (held !== pHeld) { if (pHeld !== null) ev(held ? 'hold' : 'release', {}, t); pHeld = held; }
  }

  // ---- GPU stats: sums over the ink and the drawn picture, reduced 4x4 per pass, read back without stalling (PBO + fence)
  const RED = program(`uniform sampler2D uT; uniform sampler2D uV; uniform sampler2D uM; uniform int uMode; uniform ivec2 uN;
    void main(){ ivec2 o=ivec2(gl_FragCoord.xy)*4; vec4 s=vec4(0.);
      for(int j=0;j<4;j++) for(int i=0;i<4;i++){ ivec2 p=o+ivec2(i,j);
        if(p.x<uN.x && p.y<uN.y){ vec4 c=texelFetch(uT,p,0);
          if(uMode==0){ vec2 uv=(vec2(p)+.5)/vec2(uN); float k=c.r+c.g+c.b, v=length(texture(uV,uv).xy), w=1.-step(.5,texture(uM,uv).r); s+=vec4(k,k*v,w*v,w); }
          else if(uMode==1){ vec3 l=mix(c.rgb/12.92,pow((c.rgb+.055)/1.055,vec3(2.4)),step(vec3(.04045),c.rgb)); s+=vec4(dot(l,vec3(.2126,.7152,.0722)),0.,0.,1.); }
          else s+=c; } }
      fragColor=s; }`);
  let gs = null;
  const free = o => { gl.deleteTexture(o.tex); gl.deleteFramebuffer(o.fbo); };
  function chain(w, h) { const a = []; while (w * h > 256) { w = Math.ceil(w / 4); h = Math.ceil(h / 4); const o = fbo(w, h, [PFMT[0], PFMT[1]], PFMT[2], gl.NEAREST); allTargets = allTargets.filter(x => x !== o); a.push(o); } return a; }
  function ensureGs() {
    const W = gl.drawingBufferWidth, Hh = gl.drawingBufferHeight;
    if (gs && gs.dye === dye && gs.W === W && gs.H === Hh) return gs;
    if (gs) { [...gs.a, ...gs.b, gs.scr].forEach(free); gs.slots.forEach(s => gl.deleteBuffer(s.pbo)); }
    const scr = fbo(W, Hh, [gl.RGBA8, gl.RGBA], gl.UNSIGNED_BYTE, gl.NEAREST); allTargets = allTargets.filter(x => x !== scr);
    const a = chain(dye.read.w, dye.read.h), b = chain(W, Hh), fa = a[a.length - 1], fb = b[b.length - 1], bytes = (fa.w * fa.h + fb.w * fb.h) * 16;
    const slots = [0, 1, 2, 3].map(() => { const pbo = gl.createBuffer(); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo); gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes, gl.STREAM_READ); return { pbo, fence: null }; });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return gs = { dye, W, H: Hh, scr, a, b, slots, buf: new Float32Array(bytes / 4), q: [] };
  }
  function reduce(src, list, mode, n) {
    RED.bind(); gl.uniform1i(RED.u.uMode, mode);
    if (mode === 0) { gl.uniform1i(RED.u.uV, vel.read.attach(1)); gl.uniform1i(RED.u.uM, bindMask(2)); }
    let s = src;
    for (const o of list) { gl.uniform1i(RED.u.uT, s.attach(0)); gl.uniform2i(RED.u.uN, s.w, s.h); blit(o); if (mode !== 2) gl.uniform1i(RED.u.uMode, mode = 2); s = o; }
  }
  function measure(t, cpu) {
    const g = ensureGs(), slot = g.slots.find(s => !s.fence);
    if (!slot) { g.q.push({ t, cpu, slot: null }); return; }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, g.scr.fbo);
    gl.blitFramebuffer(0, 0, g.W, g.H, 0, 0, g.W, g.H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    reduce(dye.read, g.a, 0); reduce(g.scr, g.b, 1);
    const fa = g.a[g.a.length - 1], fb = g.b[g.b.length - 1];
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, slot.pbo);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fa.fbo); gl.readPixels(0, 0, fa.w, fa.h, gl.RGBA, gl.FLOAT, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb.fbo); gl.readPixels(0, 0, fb.w, fb.h, gl.RGBA, gl.FLOAT, fa.w * fa.h * 16);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    slot.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    g.q.push({ t, cpu, slot, na: fa.w * fa.h, k: DW / vel.w, area: (DW / dye.read.w) * (DH / dye.read.h) });
  }
  function collect() {   // in frame order, so the stream's timestamps stay monotonic
    if (!gs) return;
    while (gs.q.length) {
      const e = gs.q[0], s = e.slot; let gpu = [NaN, NaN, NaN, NaN];
      if (s) {
        if (gl.getSyncParameter(s.fence, gl.SYNC_STATUS) !== gl.SIGNALED) break;
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, s.pbo); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, gs.buf); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        gl.deleteSync(s.fence); s.fence = null;
        const A = [0, 0, 0, 0], B = [0, 0, 0, 0], f = gs.buf;
        for (let i = 0; i < f.length; i += 4) { const T = i < e.na * 4 ? A : B; T[0] += f[i]; T[1] += f[i + 1]; T[2] += f[i + 2]; T[3] += f[i + 3]; }
        gpu = [A[0] * e.area, A[0] > 1e-6 ? A[1] / A[0] * e.k : NaN, A[3] ? A[2] / A[3] * e.k : NaN, B[3] ? B[0] / B[3] : NaN];
      }
      gs.q.shift();
      const c = e.cpu; G.push([c[0], c[1], c[2], c[3], c[4], c[5], c[6], ...gpu, c[7], c[8], c[9], c[10], c[11]], e.t);
    }
  }

  function frame(ms) {
    const t = ms / 1000;
    events(t); collect();
    if (window.__eddyPause) return;   // no picture this frame
    const w = fromPx(ptr.sx * dpr, ptr.sy * dpr), f = i => goals[i] ? goals[i].fill : NaN;
    measure(t, [li, levelTime, f(0), f(1), f(2), f(3), power(), w.x, w.y, ptr.sx, ptr.sy, ptr.b]);
  }

  // ---- panel
  const el = document.createElement('div'); el.id = 'recp';
  el.innerHTML = `<style>#recp{position:fixed;left:8px;bottom:8px;z-index:60;background:rgba(10,13,24,.88);color:#dfe8ff;font:12px Outfit,sans-serif;border-radius:10px;padding:8px 10px;min-width:180px}
    #recp button{font:inherit;color:inherit;background:#26304d;border:0;border-radius:6px;padding:4px 10px;margin:0 6px 0 0;cursor:pointer}
    #recp .on{background:#a32a3a} #recp .rows{margin-top:6px;opacity:.8;font-variant-numeric:tabular-nums} #recp .err{color:#ff9a9a}
    #recp.min>div:not(:first-of-type){display:none} #recp .fold{float:right;margin:0 0 0 6px}</style>
    <div><button class="go">Record</button><span class="time" translate="no"></span><button class="fold" translate="no">–</button></div><div class="old"></div><div class="devs"></div><div class="rows" translate="no"></div><div class="err"></div>`;
  document.body.appendChild(el);
  const q = s => el.querySelector(s);
  let lastSaved = null;
  const err = e => { q('.err').textContent = String(e && e.message || e); };
  q('.go').onclick = () => (sess ? stop() : start()).catch(err);
  const fold = m => { el.classList.toggle('min', m); q('.fold').textContent = m ? '+' : '–'; };
  q('.fold').onclick = () => fold(!el.classList.contains('min'));
  fold(innerWidth < 600);   // on a phone the open panel covers half the game
  const mmss = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function ui() {
    q('.go').textContent = tr0(sess ? 'Stop and save' : 'Record'); q('.go').classList.toggle('on', !!sess);
    q('.old').innerHTML = '';
    req0().then(list => {
      for (const o of list) {
        const d = document.createElement('div');
        d.innerHTML = `<span>${tr0(o.saved ? 'Last recording' : 'Unsaved recording')}</span> <span translate="no">${new Date(o.id).toLocaleTimeString()} · ${mmss(o.dur || 0)}</span><br><button>${tr0(o.saved ? 'Save again' : 'Save')}</button><button>${tr0('Discard')}</button>`;
        const [b1, b2] = d.querySelectorAll('button');
        b1.onclick = () => save(o.id).catch(err); b2.onclick = () => drop(o.id).then(ui).catch(err);
        q('.old').appendChild(d);
      }
    }).catch(err);
  }
  const req0 = async () => sess ? [] : (await req((await store('sess')).getAll())).sort((a, b) => b.id - a.id);
  setInterval(() => {
    q('.time').textContent = sess ? ' ' + mmss(now() - sess.t0) : '';
    q('.rows').innerHTML = streams.filter(s => s.live || s.hz).map(s => { s.hz = s.live; s.live = 0; return `${s.name} ${s.hz} Hz${sess ? ' · ' + (s.count + s.ts.length) : ''}`; }).join('<br>');
  }, 1000);
  ui();

  // ---- live views (heart.js, brain.js): a window with tabs over one canvas, ring buffers, traces
  const vst = document.createElement('style');
  vst.textContent = `.recv{position:fixed;right:8px;top:8px;z-index:61;background:rgba(10,13,24,.94);border-radius:10px;padding:6px;font:12px Outfit,sans-serif}
    .recv canvas{position:static;display:block;width:min(var(--w,760px),calc(100vw - 30px));height:min(var(--h,560px),calc(100vh - 60px))}
    .recv .bar{cursor:move;touch-action:none} .recv .grip{position:absolute;right:0;bottom:0;width:18px;height:18px;cursor:nwse-resize;touch-action:none;background:linear-gradient(135deg,transparent 55%,#4b5c94 55%);border-radius:0 0 10px 0}
    .recv button{font:inherit;color:#dfe8ff;background:#26304d;border:0;border-radius:6px;padding:3px 8px;margin:0 4px 4px 0;cursor:pointer} .recv .on{background:#4b5c94} .recv .x{float:right;margin:0}
    .recv .form{width:min(var(--w,760px),calc(100vw - 30px));height:min(var(--h,560px),calc(100vh - 60px));overflow:auto;color:#dfe8ff;display:grid;grid-template-columns:auto 9em;gap:4px 12px;align-content:start}
    .recv .form[hidden]{display:none} .recv .form h4{grid-column:1/3;margin:8px 0 0;font-size:13px} .recv .form p{grid-column:1/3;margin:0;color:#9fb0d8;white-space:pre-wrap}
    .recv .form input,.recv .form select{font:inherit;color:#dfe8ff;background:#1a2138;border:1px solid #3a4670;border-radius:4px}`;
  document.head.appendChild(vst);
  // A view's settings: defs = [key, label, default, step or [[value, label], ...]], or a string for a heading. Kept per page, logged as events.
  function params(id, defs, change) {
    const KEY = NS + 'recp-' + id, P = {}; let st = {};
    try { st = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
    for (const d of defs) if (Array.isArray(d)) P[d[0]] = d[0] in st ? st[d[0]] : d[2];
    prm[id] = P;
    const o = { P, defs, note: null, set(k, v) { P[k] = v; localStorage.setItem(KEY, JSON.stringify(P)); ev('params', { view: id, [k]: v }); if (change) change(k); } };
    return o;
  }
  function form(el, pp) {
    el.innerHTML = '';
    const add = (tag, txt) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; el.appendChild(e); return e; };
    if (pp.note) add('p', pp.note());
    for (const d of pp.defs) {
      if (!Array.isArray(d)) { add('h4', d); continue; }
      const [k, label, , step] = d; add('span', label);
      let inp;
      if (Array.isArray(step)) { inp = add('select'); for (const [v, l] of step) { const op = document.createElement('option'); op.value = JSON.stringify(v); op.textContent = l; inp.appendChild(op); } inp.value = JSON.stringify(pp.P[k]); inp.onchange = () => { pp.set(k, JSON.parse(inp.value)); form(el, pp); }; }
      else { inp = add('input'); inp.type = 'number'; inp.step = step; inp.value = pp.P[k]; inp.onchange = () => { const v = +inp.value; if (v === v) pp.set(k, v); form(el, pp); }; }
    }
    const b = add('button', 'Defaults'); b.onclick = () => { for (const d of pp.defs) if (Array.isArray(d) && pp.P[d[0]] !== d[2]) pp.set(d[0], d[2]); form(el, pp); };
  }
  function view(id, tabs, draw, pp) {   // draw(cx, width, height, tab, now); pp from params() adds a Settings tab; returns show()
    const box = document.createElement('div'); box.id = id; box.className = 'recv'; box.hidden = true; box.setAttribute('translate', 'no');
    const all = pp ? [...tabs, 'Settings'] : tabs;
    box.innerHTML = `<div class="bar"><button class="x">×</button>${all.map(s => `<button>${tr0(s)}</button>`).join('')}</div><canvas></canvas><div class="form" hidden></div><div class="grip"></div>`;
    document.body.appendChild(box);
    const cv = box.querySelector('canvas'), cx = cv.getContext('2d'), fm = box.querySelector('.form'), bt = [...box.querySelectorAll('button:not(.x)')]; let tab = 0;
    // drag the tab bar (or the frame) to move, the corner to resize; position and size kept per view, clamped so the bar stays on screen
    const KEY = NS + 'recv-' + id; let g = {};
    try { g = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) {}
    const place = () => {
      if (g.w) { box.style.setProperty('--w', g.w + 'px'); box.style.setProperty('--h', g.h + 'px'); }
      if (g.x != null) { g.x = Math.max(0, Math.min(innerWidth - 80, g.x)); g.y = Math.max(0, Math.min(innerHeight - 30, g.y)); box.style.left = g.x + 'px'; box.style.top = g.y + 'px'; box.style.right = 'auto'; }
    };
    const grab = (el, on, f) => el.addEventListener('pointerdown', e => {
      if (!on(e.target)) return; e.preventDefault(); el.setPointerCapture(e.pointerId);
      const r = box.getBoundingClientRect(), s = (tab === tabs.length ? fm : cv).getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
      el.onpointermove = m => { f(m.clientX - x0, m.clientY - y0, r, s); place(); };
      el.onpointerup = () => { el.onpointermove = null; localStorage.setItem(KEY, JSON.stringify(g)); };
    });
    grab(box, t => t === box || t.classList.contains('bar'), (dx, dy, r) => { g.x = r.left + dx; g.y = r.top + dy; });
    grab(box.querySelector('.grip'), () => true, (dx, dy, r, s) => { g.w = Math.max(320, s.width + dx); g.h = Math.max(200, s.height + dy); });
    place(); addEventListener('resize', place);
    bt.forEach((b, i) => { b.onclick = () => {
      tab = i; bt.forEach((c, j) => c.classList.toggle('on', j === i));
      const f = i === tabs.length; fm.hidden = !f; cv.style.display = f ? 'none' : ''; if (f) form(fm, pp); else if (!run) frame();
    }; });
    bt[0].classList.add('on');
    box.querySelector('.x').onclick = () => { box.hidden = true; };
    let run = 0;
    function frame() {
      if (box.hidden || tab === tabs.length) { run = 0; return; }
      run = 1; requestAnimationFrame(frame);
      const r = cv.getBoundingClientRect(), k = devicePixelRatio, w = Math.round(r.width * k), h = Math.round(r.height * k);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      cx.setTransform(k, 0, 0, k, 0, 0); cx.clearRect(0, 0, r.width, r.height); cx.font = '12px Outfit,sans-serif';
      draw(cx, r.width, r.height, tab, now());
    }
    return () => { if (box.hidden) { box.hidden = false; if (!run) frame(); } };
  }
  function ring(ch, N) {   // the last N samples of ch channels with their times
    const r = { n: 0, N, t: new Float64Array(N), v: [...Array(ch)].map(() => new Float32Array(N)) };
    r.push = (v, t) => { const i = r.n++ % N; r.t[i] = t; for (let c = 0; c < ch; c++) r.v[c][i] = v[c]; };
    return r;
  }
  // channel c of a ring between times t0 and t1 into the box x0..x1, y0..y1 (y0 on top); scaled to the visible part unless lim = [lo, hi].
  // NaN breaks the line. Returns the value-to-y function with its range (.lo, .hi), or null if the part is flat or empty.
  function plot(cx, r, c, t0, t1, x0, x1, y0, y1, col, lim) {
    const v = r.v[c], a = Math.max(0, r.n - r.N); let i0 = r.n;
    while (i0 > a && r.t[(i0 - 1) % r.N] >= t0) i0--;
    let [lo, hi] = lim || [Infinity, -Infinity];
    if (!lim) for (let i = i0; i < r.n; i++) { const y = v[i % r.N]; if (y < lo) lo = y; if (y > hi) hi = y; }
    if (!(hi > lo)) return null;
    const ty = y => y1 - (Math.max(lo, Math.min(hi, y)) - lo) / (hi - lo) * (y1 - y0); ty.lo = lo; ty.hi = hi;
    cx.strokeStyle = col; cx.lineWidth = 1.2; cx.beginPath();
    for (let i = i0, up = 1; i < r.n; i++) { const X = x0 + (r.t[i % r.N] - t0) / (t1 - t0) * (x1 - x0), Y = ty(v[i % r.N]); if (Y !== Y) { up = 1; continue; } up ? cx.moveTo(X, Y) : cx.lineTo(X, Y); up = 0; }
    cx.stroke(); return ty;
  }
  const fmt = v => { const a = Math.abs(v); return a >= 1e6 ? v.toExponential(2).replace('e+', 'e') : a >= 100 || a === 0 ? Math.round(v) + '' : +v.toPrecision(2) + ''; };
  const seg = (cx, xa, ya, xb, yb) => { cx.beginPath(); cx.moveTo(xa, ya); cx.lineTo(xb, yb); cx.stroke(); };
  function yax(cx, ty, x, x1, y0, y1) {   // plot()'s range: its ends left of x, zero dashed across to x1
    if (!ty) return;
    cx.fillStyle = 'rgba(223,232,255,.45)'; cx.textAlign = 'right'; cx.fillText(fmt(ty.hi), x - 6, y0 + 9); cx.fillText(fmt(ty.lo), x - 6, y1); cx.textAlign = 'left';
    cx.strokeStyle = 'rgba(223,232,255,.25)'; seg(cx, x - 2, y0, x - 2, y1);
    if (ty.lo < 0 && ty.hi > 0) { cx.setLineDash([2, 4]); seg(cx, x, ty(0), x1, ty(0)); cx.setLineDash([]); }
  }
  // time axis over x0..x1 for t - span .. t + ahead: grid lines from y0 to y1 at whole steps before now, labelled under y1. Fixed to
  // now, so traces scroll smoothly and packets join at the right. Returns time to x.
  function tax(cx, t, span, ahead, x0, x1, y0, y1) {
    const xt = s => x0 + (s - t + span) / (span + ahead) * (x1 - x0), st = [.5, 1, 2, 5, 10, 15, 30, 60, 120, 300].find(s => xt(t) - xt(t - s) >= 55) || 600;
    cx.textAlign = 'center';
    for (let k = 0; k * st <= span + 1e-6; k++) {
      const X = xt(t - k * st); cx.strokeStyle = 'rgba(223,232,255,.1)'; seg(cx, X, y0, X, y1);
      cx.fillStyle = 'rgba(223,232,255,.45)'; cx.fillText(k ? `−${+(k * st).toFixed(1)} s` : 'now', X, y1 + 12);
    }
    cx.textAlign = 'left'; return xt;
  }

  return { stream, frame, ev, start, stop, save, get recording() { return !!sess; }, streams, devs: q('.devs'), err, view, params, ring, plot, fmt, yax, tax, set tap(f) { tap = f; },
    /*TEST*/ check() {   // the reductions against a full readback of the ink, and against a screen of known grey
      const g = ensureGs(); reduce(dye.read, g.a, 0);
      const rd = (o, w, h) => { const b = new Float32Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, o.fbo); gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, b); return b; };
      const sum = (b, k) => { let s = 0; for (let i = 0; i < b.length; i += 4) s += b[i + k]; return s; };
      const f = g.a[g.a.length - 1], b = rd(f, f.w, f.h), d = rd(dye.read, dye.read.w, dye.read.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, g.scr.fbo); gl.viewport(0, 0, g.W, g.H); gl.clearColor(128 / 255, 128 / 255, 128 / 255, 1); gl.clear(gl.COLOR_BUFFER_BIT);
      reduce(g.scr, g.b, 1); const fb = g.b[g.b.length - 1], s = rd(fb, fb.w, fb.h); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { ink: [sum(b, 0), sum(d, 0) + sum(d, 1) + sum(d, 2)], grey: [sum(s, 0) / sum(s, 3), Math.pow((128 / 255 + .055) / 1.055, 2.4)] }; }, /*/TEST*/ };
})();
