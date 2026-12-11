// Sessions: a JSON file sets the blocks, levels, heartbeat-ink conditions, questionnaires and devices of an experiment (format: docs/rec-session.md).
const SESSION = (() => {
  const KEY = NS + 'eddy-session', now = () => performance.now() / 1000;
  const DEVS = { polar: ['Polar H10', () => (BLE.devs.polar || {}).state === 'on'], muse: ['Muse', () => (BLE.devs.muse || {}).state === 'on'], camera: ['Camera', () => FACE.st.on && FACE.st.state === 'on'] };
  const txt = s => s && typeof s === 'object' ? s[LANG] ?? s.en ?? Object.values(s)[0] : s ?? '';
  const esc = s => String(txt(s)).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  const lvIndex = n => LEVELS.findIndex(l => l.name === n || l.title === n);

  function check(c) {   // what in the file would break the session, one line each
    const p = [], Q = c.questionnaires || {};
    if (!Array.isArray(c.blocks) || !c.blocks.length) return ['"blocks" must be a list of blocks.'];
    c.blocks.forEach((b, i) => {
      const at = `Block ${i + 1}: `;
      for (const n of b.levels || []) if (lvIndex(n) < 0) p.push(at + `no level "${n}".`);
      if (b.ask && !Array.isArray(Q[b.ask])) p.push(at + `no questionnaire "${b.ask}".`);
      const m = b.pulse && (b.pulse.mode ?? b.pulse);
      if (m && !PULSE.MODES.includes(m)) p.push(at + `pulse must be one of ${PULSE.MODES.join(', ')}.`);
      if (!b.rest && !(b.levels || []).length && !b.ask) p.push(at + 'needs levels, rest or ask.');
    });
    for (const [k, v] of Object.entries(c.devices || {})) if (!DEVS[k] || !['required', 'optional', 'off'].includes(v)) p.push(`Devices: "${k}": "${v}" is not a device (${Object.keys(DEVS).join(', ')}) set to required, optional or off.`);
    for (const o of c.orders || []) if (!Array.isArray(o) || o.some(i => !c.blocks[i])) p.push(`Orders: ${JSON.stringify(o)} names a block that does not exist (counted from 0).`);
    for (const [k, q] of Object.entries(Q)) (Array.isArray(q) ? q : [null]).forEach((it, j) => {
      if (!it || !['affect_grid', 'rating', 'scale', 'choice', 'text'].includes(it.type)) p.push(`Questionnaire "${k}", item ${j + 1}: type must be affect_grid, rating, scale, choice or text.`);
      else if (it.type !== 'affect_grid' && !it.id) p.push(`Questionnaire "${k}", item ${j + 1}: needs an id.`);
    });
    return p;
  }
  function steps(c, order) {
    const out = [];
    for (const bi of order) { const b = c.blocks[bi];
      if (b.rest) out.push({ b: bi, rest: b.rest });
      for (const lv of b.levels || []) out.push({ b: bi, level: lv });
      if (b.ask && !(b.levels || []).length) out.push({ b: bi, ask: b.ask });
    }
    return out;
  }

  let S = null, run = null, live = false;   // S: { cfg, pid, order, list, k } as stored; run: the step on screen; live: a session runs in this page
  try { S = JSON.parse(localStorage.getItem(KEY)); } catch (e) {}
  const keep = () => localStorage.setItem(KEY, JSON.stringify(S));

  function begin(pid, resume) {
    const c = S.cfg, n = (c.orders || []).length, digits = parseInt(String(pid).replace(/\D/g, '')) || 0;
    if (!resume) { S.pid = pid; S.order = n ? c.orders[(Math.max(1, digits) - 1) % n] : c.blocks.map((_, i) => i); S.k = 0; }
    S.list = steps(c, S.order); keep(); live = true;
    (c.record !== false && !REC.recording ? REC.start() : Promise.resolve()).then(() => {
      REC.ev('session_start', { name: c.name, participant: S.pid, order: S.order, resume: resume ? S.k : null, config: c }); step(S.k); }).catch(REC.err);
  }
  function step(k) {
    if (!live) return;   // stopped during a rest or a questionnaire
    S.k = k; keep();
    if (k >= S.list.length) return finish();
    const s = S.list[k], b = S.cfg.blocks[s.b];
    PULSE.set(s.level ? b.pulse || 'off' : 'off');
    run = { ...s, t0: now() }; row();
    REC.ev('session_step', { k, n: S.list.length, block: b.name ?? s.b, level: s.level, rest: s.rest, ask: s.ask, tags: b.tags, time_limit: b.time_limit });
    if (s.rest) rest(s.rest, b.text).then(() => step(k + 1));
    else if (s.ask) ask(s.ask).then(() => step(k + 1));
    else { ov.hidden = true; loadLevel(lvIndex(s.level)); }
  }
  function over(why) {   // the level on screen ends: solved and "next" pressed, time up, or skipped by the experimenter
    if (!run || !run.level) return;
    const b = S.cfg.blocks[run.b]; REC.ev('level_over', { why, solved: done, t: Math.round(levelTime * 1000) / 1000 });
    run = null; PULSE.set('off'); midHold = true; row();
    (b.ask ? ask(b.ask) : Promise.resolve()).then(() => step(S.k + 1));
  }
  function finish() {
    run = null; live = false; PULSE.set('off'); midHold = false;
    REC.ev('session_end', { name: S.cfg.name, participant: S.pid });
    S = { cfg: S.cfg }; keep(); row();
    card(`<p>${S.cfg.end ? esc(S.cfg.end) : tr0('Thank you, that was all.')}</p><p><button class="go">${tr0('Close')}</button></p>`).querySelector('.go').onclick = () => { ov.hidden = true; };
    if (S.cfg.record !== false && REC.recording) REC.stop().catch(REC.err);
  }
  function abort() {
    REC.ev('session_stop', { k: S.k }); run = null; live = false; PULSE.set('off'); midHold = false; ov.hidden = true;
    S = { cfg: S.cfg }; keep(); row();
  }
  document.addEventListener('click', e => { if (run && run.level && e.target.closest('#done')) { e.stopImmediatePropagation(); over('next'); } }, true);   // the session decides what comes next, not the Lab
  const clock = document.createElement('div'); clock.id = 'sesst'; clock.hidden = true; clock.translate = false; document.body.appendChild(clock);
  setInterval(() => {
    const lim = run && run.level && S.cfg.blocks[run.b].time_limit, r = Math.max(0, Math.ceil(lim - levelTime));
    clock.hidden = !lim; if (!lim) return;
    clock.textContent = (r / 60 | 0) + ':' + String(r % 60).padStart(2, '0'); clock.classList.toggle('low', r <= 30);
    if (levelTime >= lim) over('time');
  }, 200);

  // ---- overlay: participant and devices, rest, questionnaires, the end
  const ov = document.createElement('div'); ov.id = 'sessq'; ov.hidden = true; ov.setAttribute('translate', 'no');   // tr0 does the page's words, the file's come as written
  ov.innerHTML = `<style>#sessq{position:fixed;inset:0;z-index:70;background:#0a0d18;color:#dfe8ff;font:16px Outfit,sans-serif;overflow:auto}
    #sessq .card{max-width:760px;margin:6vh auto;padding:0 20px;text-align:center} #sessq .it{margin:26px 0}
    #sessq button{font:inherit;color:inherit;background:#26304d;border:0;border-radius:8px;padding:7px 16px;margin:4px;cursor:pointer} #sessq button:disabled{opacity:.35;cursor:default}
    #sessq .o.on,#sessq .ag .g button.on{background:#ffd36b;color:#0a0d18} #sessq .sc{display:flex;align-items:center;justify-content:center;gap:8px;flex-wrap:wrap} #sessq .sc small{opacity:.7;max-width:120px} #sessq .sc .o{padding:7px 10px;min-width:38px;margin:3px}
    #sessq input,#sessq textarea{font:inherit;color:inherit;background:#141a2e;border:1px solid #3a4568;border-radius:6px;padding:6px 8px} #sessq textarea{width:100%;height:80px}
    #sessq .ag{display:inline-grid;grid-template-columns:96px 360px 96px;grid-template-rows:auto 360px auto;gap:6px;align-items:center;justify-items:center;font-size:13px}
    #sessq .ag .c{opacity:.6} #sessq .ag .g{display:grid;grid-template:repeat(9,1fr)/repeat(9,1fr);width:360px;height:360px;gap:2px}
    #sessq .ag .g button{margin:0;padding:0;border-radius:3px;min-width:0;min-height:0} #sessq .ag .g button.mid{background:#34406a}
    #sessq .cross{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);font:300 64px Outfit,sans-serif;opacity:.8}
    #sessq .dv span{display:inline-block;margin:0 10px}
    #sessq input[type=range]{width:320px;padding:0;border:0;background:none;accent-color:#ffd36b} #sessq input.un{opacity:.4} #sessq .v{margin:4px 0;min-height:1.2em}
    #sesst{position:fixed;top:58px;left:50%;transform:translateX(-50%);z-index:60;font:600 22px Outfit,sans-serif;color:#dfe8ff;background:#0a0d18cc;padding:3px 12px;border-radius:8px;pointer-events:none} #sesst.low{color:#ffb35b}</style><div class="card"></div>`;
  document.body.appendChild(ov);
  const cardEl = ov.querySelector('.card');
  const card = html => { ov.hidden = false; cardEl.innerHTML = html; return cardEl; };

  function startCard(resume) {
    const c = card(`<p><b>${esc(S.cfg.name || '')}</b></p><p>${tr0('Participant')} <input class="pid" size="10" value="${esc(resume ? S.pid : S.cfg.participant || '')}" ${resume ? 'disabled' : ''}></p><p class="dv"></p>
      <p><button class="go">${tr0(resume ? 'Resume' : 'Start')}</button><button class="no">${tr0('Cancel')}</button></p>`);
    const go = c.querySelector('.go'), pid = c.querySelector('.pid'), need = Object.entries(S.cfg.devices || {}).filter(([, v]) => v !== 'off');
    const tick = () => { c.querySelector('.dv').innerHTML = need.map(([k, v]) => `<span>${DEVS[k][1]() ? '✓' : '✗'} ${tr0(DEVS[k][0])}${v === 'optional' ? ' (' + tr0('optional') + ')' : ''}</span>`).join('');
      go.disabled = !pid.value.trim() || need.some(([k, v]) => v === 'required' && !DEVS[k][1]()); };
    const iv = setInterval(tick, 500); tick(); pid.oninput = tick; if (!resume) pid.focus();
    const panel = $('recp'); panel.style.zIndex = 71;   // the experimenter connects devices from the panel while this card is open
    const close = () => { clearInterval(iv); panel.style.zIndex = ''; ov.hidden = true; };
    c.querySelector('.no').onclick = close;
    go.onclick = () => { close(); begin(pid.value.trim(), resume); };
  }

  function rest(sec, text) {
    midHold = true;
    return new Promise(ok => {
      card(`<p>${text ? esc(text) : tr0('Sit still and look at the cross. It disappears by itself after {s} seconds.').replace('{s}', sec)}</p><p><button class="go">${tr0('Start')}</button></p>`).querySelector('.go').onclick = () => {
        cardEl.innerHTML = '<div class="cross">+</div>'; REC.ev('rest_start', { s: sec });
        setTimeout(() => { REC.ev('rest_end', {}); ok(); }, sec * 1000);
      };
    });
  }

  const AG = { text: 'How do you feel right now? Choose one square: from unpleasant on the left to pleasant on the right, from sleepy at the bottom to wide awake at the top.',
    c: ['Stress', 'High arousal', 'Excitement', 'Unpleasant feelings', '', 'Pleasant feelings', 'Depression', 'Sleepiness', 'Relaxation'] };
  function ask(id) {
    const items = S.cfg.questionnaires[id], ans = {}, rt = {}, t0 = now(); midHold = true;
    REC.ev('questionnaire_shown', { id });
    const html = items.map((it, j) => {
      const q = `<p>${it.text ? esc(it.text) : it.type === 'affect_grid' ? tr0(AG.text) : ''}</p>`;
      if (it.type === 'affect_grid') return `<div class="it" data-j="${j}">${q}<div class="ag">${AG.c.map((s, i) => i === 4
        ? `<div class="g">${[...Array(81)].map((_, k) => `<button class="${k % 9 === 4 || (k / 9 | 0) === 4 ? 'mid' : ''}" data-v="${k % 9 + 1},${9 - (k / 9 | 0)}"></button>`).join('')}</div>`
        : `<span class="${i % 2 ? '' : 'c'}">${tr0(s)}</span>`).join('')}</div></div>`;
      if (it.type === 'rating') return `<div class="it" data-j="${j}">${q}<div class="sc"><small>${esc(it.low || '')}</small>${[...Array(it.steps || 7)].map((_, k) => `<button class="o" data-v="${k + 1}">${k + 1}</button>`).join('')}<small>${esc(it.high || '')}</small></div></div>`;
      if (it.type === 'scale') return `<div class="it" data-j="${j}">${q}<div class="sc"><small>${esc(it.low || '')}</small><input type="range" class="un" min="${it.min ?? 0}" max="${it.max ?? 100}" step="${it.step ?? 1}"><small>${esc(it.high || '')}</small></div><p class="v"></p></div>`;
      if (it.type === 'choice') return `<div class="it" data-j="${j}">${q}<div class="sc">${it.options.map((o, k) => `<button class="o" data-v="${k + 1}">${esc(o)}</button>`).join('')}</div></div>`;
      return `<div class="it" data-j="${j}">${q}<textarea></textarea></div>`;
    }).join('');
    const c = card(html + `<p><button class="go">${tr0('Continue')}</button></p>`), go = c.querySelector('.go');
    const key = it => it.id || 'affect', need = items.filter(it => it.type !== 'text' && it.required !== false);
    const tick = () => { go.disabled = need.some(it => ans[key(it)] === undefined); };
    c.querySelectorAll('.it').forEach(el => {
      const it = items[el.dataset.j], k = key(it);
      el.querySelectorAll('button').forEach(b => b.onclick = () => {
        el.querySelectorAll('button.on').forEach(x => x.classList.remove('on')); b.classList.add('on');
        const v = b.dataset.v.split(',').map(Number); ans[k] = it.type === 'affect_grid' ? { valence: v[0], arousal: v[1] } : v[0];
        rt[k] = Math.round((now() - t0) * 1000); tick(); });
      const ta = el.querySelector('textarea'); if (ta) ta.oninput = () => { ans[k] = ta.value; rt[k] = Math.round((now() - t0) * 1000); };
      const rg = el.querySelector('input[type=range]');   // pointerup too: a click on the starting value fires no input
      if (rg) rg.oninput = rg.onpointerup = () => { ans[k] = +rg.value; rg.classList.remove('un'); el.querySelector('.v').textContent = rg.value; rt[k] = Math.round((now() - t0) * 1000); tick(); };
    });
    tick();
    return new Promise(ok => { go.onclick = () => { REC.ev('questionnaire', { id, answers: ans, rt_ms: rt }); ov.hidden = true; ok(); }; });
  }

  // ---- panel row
  const d = document.createElement('div'); d.translate = false;
  d.innerHTML = `<button class="ld">${tr0('Load session')}</button><button class="dm">${tr0('Demo session')}</button><span class="nm" translate="no"></span> <button class="st"></button><button class="rs"></button><input type="file" accept=".json,application/json" hidden>`;
  const [ld, dm, st, rs] = d.querySelectorAll('button'), file = d.querySelector('input');
  const use = c => { S = { cfg: c }; keep(); REC.err(''); row(); };
  ld.onclick = () => file.click();
  dm.onclick = () => use(DEMO_SESSION);
  file.onchange = async () => {
    const f = file.files[0]; file.value = ''; if (!f) return;
    let c; try { c = JSON.parse(await f.text()); } catch (e) { return REC.err(tr0('The session file is not valid JSON:') + ' ' + e.message); }
    const p = check(c); if (p.length) return REC.err(p.join(' '));
    use(c);
  };
  st.onclick = () => live ? confirm(tr0('Stop the session?')) && abort() : startCard(false);
  rs.onclick = () => live ? over('skip') : startCard(true);
  function row() {
    const open = S && S.list && S.k < S.list.length;   // not finished: running here, or cut off by a crash or reload
    d.querySelector('.nm').textContent = S ? ' ' + txt(S.cfg.name) + (open ? ` · ${S.k + 1}/${S.list.length}` : '') : '';
    st.hidden = !S; st.textContent = tr0(live ? 'Stop session' : 'Start');
    rs.hidden = live ? !(run && run.level) : !open; rs.textContent = tr0(live ? 'Skip level' : 'Resume');
    ld.hidden = dm.hidden = live;
  }
  REC.devs.appendChild(d); row();
  return { check, steps, get state() { return S; }, get step() { return run; } };
})();
