// Comparison widget: <div class="cmp" data-dir="around" data-stills="4,8,13" data-crops="8,13"> with a <script type="application/json"> list of {id, label, note}.
// Files as tools/rec.py names them: media/<dir>/<id>.mp4, <id>_t<t>.jpg, <id>_rim_t<t>.png. Switching keeps the playback time, so every variant is seen at the same moment.
const media = new URL('media/', document.currentScript.src).href;   // relative to this script, so de/ pages find it too
const de = document.documentElement.lang === 'de';
for (const box of document.querySelectorAll('.cmp')) {
  const dir = media + box.dataset.dir + '/';
  const vars = JSON.parse(box.querySelector('script').textContent);
  if (!vars.length) continue;
  const stills = (box.dataset.stills || '').split(',').filter(Boolean);
  const crops = (box.dataset.crops || '').split(',').filter(Boolean), zl = box.dataset.croplabel || 'rim';
  // data-t0: label stills by the time since an event instead of since the level start
  const t0 = +box.dataset.t0 || 0, n = x => (+x.toFixed(1)).toLocaleString(de ? 'de' : 'en');
  const tl = t => t0 ? (t < t0 ? (de ? `${n(t0 - t)} s davor` : `${n(t0 - t)} s before`) : (de ? `${n(t - t0)} s danach` : `${n(t - t0)} s after`)) : n(+t) + ' s';
  box.insertAdjacentHTML('beforeend', `<div class="stage"><video muted loop playsinline preload="none"></video><div class="side"><div class="vars"></div><div class="vnote"></div></div></div><div class="grid"></div>`);
  const video = box.querySelector('video'), bar = box.querySelector('.vars'), note = box.querySelector('.vnote'), grid = box.querySelector('.grid');
  // A page has up to 9 of these: load a video only once its box comes into view (closed <details> never do), play only while visible.
  let cur = 0, seen = false;
  const load = () => {
    const t = video.currentTime || 0;
    video.src = dir + vars[cur].id + '.mp4';
    video.addEventListener('loadedmetadata', () => { video.currentTime = t; }, { once: true });
  };
  new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return video.pause();
    if (!seen) { seen = true; load(); }
    video.play().catch(() => {});
  }, { rootMargin: '200px' }).observe(box);
  const pick = i => {
    cur = i;
    if (seen) { const playing = !video.paused; load(); if (playing) video.play().catch(() => {}); }
    bar.querySelectorAll('button').forEach((b, j) => b.classList.toggle('on', i === j));
    grid.querySelectorAll('.row').forEach((r, j) => r.classList.toggle('on', i === j));
    note.innerHTML = vars[i].note || '';
  };
  vars.forEach((v, i) => {
    const b = document.createElement('button');
    b.textContent = v.label; b.onclick = () => pick(i); bar.append(b);
  });
  const cols = stills.map(t => ['', t]).concat(crops.map(t => ['_rim', t]));
  const img = (v, [z, t]) => `<img loading="lazy" onerror="this.style.visibility='hidden'" src="${dir}${v.id}${z}_t${t}.${z ? 'png' : 'jpg'}" alt="${v.label}, ${tl(t)}${z ? ', ' + zl : ''}" data-cap="${v.label}, ${tl(t)}${z ? ', ' + zl : ''}">`;
  if (cols.length === 1) {
    // One moment: the versions side by side instead of a column of single stills.
    grid.style.gridTemplateColumns = `repeat(${vars.length},minmax(48px,1fr))`;
    grid.innerHTML = vars.map((v, i) => `<div class="hd row" data-i="${i}">${v.label}</div>`).join('') + vars.map(v => img(v, cols[0])).join('');
  } else if (cols.length) {
    grid.style.gridTemplateColumns = `minmax(52px,auto) repeat(${cols.length},minmax(48px,1fr))`;
    grid.innerHTML = '<div></div>' + cols.map(([z, t]) => `<div class="hd">${tl(t)}${z ? ', ' + zl : ''}</div>`).join('') +
      vars.map((v, i) => `<div class="row" data-i="${i}">${v.label}</div>` + cols.map(c => img(v, c)).join('')).join('');
  }
  grid.querySelectorAll('.row').forEach(r => r.onclick = () => pick(+r.dataset.i));
  pick(0);
}
document.addEventListener('click', e => {
  const img = e.target.closest('.cmp .grid img');
  if (!img) return;
  const lb = document.createElement('div');
  lb.className = 'lightbox';
  lb.innerHTML = `<img src="${img.src}"><div>${img.dataset.cap}</div>`;
  lb.onclick = () => lb.remove();
  document.body.append(lb);
});
