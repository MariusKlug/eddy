// Heartbeat ink: the sources' ink comes in pulses on the heartbeat (plan: docs/rec-plan.md, phase 5; fields: docs/rec-session.md).
// A pulse carries a fixed share of the ink of the beat interval it opens, so every condition delivers the same ink and only its timing differs.
const PULSE = (() => {
  const MODES = ['off', 'real', 'delayed', 'fixed'], NAMES = ['off', 'on the beat', 'delayed', 'fixed rate'];
  const S = REC.stream({ name: 'InkPulse', type: 'Markers', rate: 0, format: 'float32',
    channels: [['mode', '1 real, 2 delayed, 3 fixed'], ['offset', 'ms, pulse minus the predicted R wave it follows'], ['peak', 'ink factor during the pulse'], ['base', 'ink factor until the next pulse'], ['lead', 'ms, frame start to screen, assumed']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'one sample per pulse, stamped with the time its first frame is expected on screen; the sources emit ink x peak for dur_ms, then x base until the next pulse' } });
  let o = { mode: 'off' }, last = -Infinity, end = -Infinity, peak = 1, base = 1, I = .8, rate = 0, fi = 1 / 60, prevT = 0;
  const delay = () => o.mode === 'delayed' ? (o.delay_ms ?? 300) / 1000 : 0;
  const target = (after, show) => o.mode === 'fixed' ? (last > -Infinity ? last + 60 / rate : show) : HEART.next(after - delay()) + delay();

  function fire(tg, show, lead) {
    const D = (o.dur_ms ?? 150) / 1000, sh = o.share ?? .75, nx = o.mode === 'fixed' ? tg + 60 / rate : target(tg + .3);
    if (nx > tg) I = nx - tg;   // otherwise the last interval: the predictions ran out
    const J = Math.max(I, 2 * D);
    peak = sh * J / D; base = (1 - sh) * J / (J - D); end = show + D;
    S.push([MODES.indexOf(o.mode), o.mode === 'fixed' ? NaN : (show - tg + delay()) * 1000, peak, base, lead * 1000], show);
  }
  REC.before = ms => {
    const t = ms / 1000;
    if (prevT) fi += (Math.min(.1, t - prevT) - fi) * .05; prevT = t;
    const lead = o.lead_ms !== undefined ? o.lead_ms / 1000 : 1.5 * fi, show = t + lead;   // 1.5 frames until S5 measures it
    if (o.mode !== 'off') {
      if (o.mode === 'fixed' && !rate) rate = o.bpm || (HEART.ibi() > 0 ? 60 / HEART.ibi() : 70);
      const tg = target(last + .3, show);      if (show >= tg - fi / 2) { if (show - tg <= fi) fire(tg, show, lead); last = tg; }   // a target already a frame past (a late prediction) is skipped
    }
    if (o.mode === 'off' || show - Math.max(last, end) > 2) base = 1;   // no beats for a while: plain flow
    const on = show < end - fi / 2;   // the nearest whole frame count, so a short frame doesn't add one (+8% ink for that beat)
    srcBeat = on ? peak : base;
    pd.style.background = on ? '#fff' : '#000';
    /*TEST*/ if (window.__pulseLog) window.__pulseLog.push([show, srcBeat]); /*/TEST*/
  };
  function set(c) {
    o = { ...(typeof c === 'string' ? { mode: c } : c) }; if (!MODES.includes(o.mode)) o.mode = 'off';
    last = end = -Infinity; rate = 0; peak = base = 1;
    sel.value = o.mode; REC.ev('pulse_mode', o);
  }

  // panel row: the mode, and a square for a photodiode that turns white with every pulse
  const pd = document.createElement('div'); pd.style.cssText = 'position:fixed;right:0;bottom:0;width:48px;height:48px;z-index:80;pointer-events:none'; pd.hidden = true; document.body.appendChild(pd);
  const d = document.createElement('div'); d.translate = false;
  d.innerHTML = `<span>${tr0('Heartbeat ink')}</span> <select>${MODES.map((m, i) => `<option value="${m}">${tr0(NAMES[i])}</option>`).join('')}</select> <label><input type="checkbox"> ${tr0('Photodiode square')}</label>`;
  const sel = d.querySelector('select'), box = d.querySelector('input');
  sel.style.cssText = 'font:inherit;color:inherit;background:#26304d;border:0;border-radius:6px;padding:3px 4px';
  sel.onchange = () => set(sel.value);
  box.onchange = () => { pd.hidden = !box.checked; };
  REC.devs.appendChild(d);
  return { set, MODES, get mode() { return o; } };
})();
