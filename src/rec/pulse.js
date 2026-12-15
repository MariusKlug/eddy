// Heartbeat glow: the ink brightens with every heartbeat, a soft rise and a slower fall like a felt pulse (plan: docs/rec-plan.md, phase 5; fields: docs/rec-session.md).
// Display only: the water and the ink are the same in every condition, only the picture's timing differs.
const PULSE = (() => {
  // in sync: a stimulus 200 to 300 ms after the R wave is felt as simultaneous with the heartbeat (heartbeat-detection studies)
  const MODES = ['off', 'real', 'delayed', 'fixed'], NAMES = ['off', 'in sync', 'delayed', 'fixed rate'], DELAY = { real: 250, delayed: 550 };
  const S = REC.stream({ name: 'InkPulse', type: 'Markers', rate: 0, format: 'float32',
    channels: [['mode', '1 real, 2 delayed, 3 fixed'], ['delay', 'ms after the R wave'], ['gain', 'brightness added at the peak'], ['lead', 'ms, frame start to screen, assumed'],
      ['from', '0 the detected beat, else predicted by 1 nv, 2 ar, 3 rsa, 4 acc (Beats stream); NaN fixed rate'], ['late', 'ms after it was due (its beat found late), else 0']].map(([label, unit]) => ({ label, unit })),
    desc: { note: 'one sample per pulse, stamped with its onset on screen; a pulse whose beat was found after it was due fires at once, at most late_ms (default 100) late; the ink brightness rises over rise_ms (raised cosine) to 1 + gain and falls back over fall_ms' } });
  let o = { mode: 'off' }, last = -Infinity, onset = -Infinity, rate = 0, fi = 1 / 60, prevT = 0;
  const delay = () => (o.delay_ms ?? DELAY[o.mode] ?? 0) / 1000;
  const target = (after, show) => o.mode === 'fixed' ? (last > -Infinity ? last + 60 / rate : show) : HEART.next(after - delay()) + delay();
  function env(x) {
    const r = (o.rise_ms ?? 60) / 1000, f = (o.fall_ms ?? 160) / 1000;
    return x < 0 || x >= r + f ? 0 : x < r ? (1 - Math.cos(Math.PI * x / r)) / 2 : (1 + Math.cos(Math.PI * (x - r) / f)) / 2;
  }
  REC.before = ms => {
    const t = ms / 1000;
    if (prevT) fi += (Math.min(.1, t - prevT) - fi) * .05; prevT = t;
    const lead = o.lead_ms !== undefined ? o.lead_ms / 1000 : 1.5 * fi, show = t + lead;   // 1.5 frames until S5 measures it
    if (o.mode !== 'off') {
      if (o.mode === 'fixed' && !rate) rate = o.bpm || (HEART.ibi() > 0 ? 60 / HEART.ibi() : 70);
      const tg = target(last + .3, show), g = o.gain ?? .5;
      // The beat's ECG packet often arrives after R + 250 ms, so a prediction later than the beat gave way to a target already past:
      // skipping it left 4% of beats without a glow (CLAUDE-LOG). Up to late_ms past, it fires at once; further past, it is skipped.
      if (show >= tg - fi / 2) {
        if (show - tg <= Math.max(fi, (o.late_ms ?? 100) / 1000)) {
          const from = o.mode === 'fixed' ? NaN : HEART.from; onset = show - tg > fi ? show : tg;
          S.push([MODES.indexOf(o.mode), o.mode === 'fixed' ? NaN : delay() * 1000, g, lead * 1000, from, (onset - tg) * 1000], onset);
          HEART.marks.push([onset, from, tg - delay()]); if (HEART.marks.length > 60) HEART.marks.shift();
        }
        last = tg;
      }
      beatGlow = g * env(show - onset);
    } else beatGlow = 0;
    pd.style.background = o.mode !== 'off' && show >= onset - fi / 2 && show < onset + ((o.rise_ms ?? 60) + (o.fall_ms ?? 160)) / 1000 ? '#fff' : '#000';
    /*TEST*/ if (window.__pulseLog) window.__pulseLog.push([show, beatGlow]); /*/TEST*/
  };
  function set(c) {
    o = { ...(typeof c === 'string' ? { mode: c } : c) }; if (!MODES.includes(o.mode)) o.mode = 'off';
    last = onset = -Infinity; rate = 0;
    sel.value = o.mode; ms.value = Math.round(delay() * 1000); msl.hidden = !(o.mode in DELAY); REC.ev('pulse_mode', o);
  }

  // panel row: the mode, its delay, and a square for a photodiode that is white from each pulse's onset to its end
  const pd = document.createElement('div'); pd.style.cssText = 'position:fixed;right:0;bottom:0;width:48px;height:48px;z-index:80;pointer-events:none'; pd.hidden = true; document.body.appendChild(pd);
  const d = document.createElement('div'); d.translate = false;
  d.innerHTML = `<span>${tr0('Heartbeat glow')}</span> <select>${MODES.map((m, i) => `<option value="${m}">${tr0(NAMES[i])}</option>`).join('')}</select> <label hidden><input type="number" min="0" max="2000" step="10"> ${tr0('ms after R')}</label> <label><input type="checkbox"> ${tr0('Photodiode square')}</label>`;
  const sel = d.querySelector('select'), ms = d.querySelector('[type=number]'), msl = ms.parentNode, box = d.querySelector('[type=checkbox]');
  sel.style.cssText = ms.style.cssText = 'font:inherit;color:inherit;background:#26304d;border:0;border-radius:6px;padding:3px 4px';
  ms.style.width = '4.5em';
  sel.onchange = () => set(sel.value);
  ms.onchange = () => set({ ...o, delay_ms: Math.max(0, +ms.value || 0) });
  box.onchange = () => { pd.hidden = !box.checked; };
  REC.devs.appendChild(d);
  return { set, MODES, get mode() { return o; } };
})();
