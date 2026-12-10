// Explanatory drawings for engine.html: <figure class="dg" data-dg="cells|move|stair|shear"><figcaption>…</figcaption></figure>.
// The ink amounts in "move" and "shear" are computed here, not drawn by hand.
const INK = '#ffad1a', CELL = 'rgba(190,225,255,.42)', PIX = 'rgba(190,225,255,.12)', ARR = '#9fd0ff', TX = '#9aa6c4';
const svg = (w, h, body) => `<svg viewBox="0 0 ${w} ${h}" role="img" style="max-width:${w}px"><defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L8 4L0 8z" fill="${ARR}"/></marker></defs>${body}</svg>`;
const line = (x1, y1, x2, y2, c, w = 1, extra = '') => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="${w}" ${extra}/>`;
const arrow = (x1, y1, x2, y2) => Math.hypot(x2 - x1, y2 - y1) < 2 ? `<circle cx="${x1}" cy="${y1}" r="1.6" fill="${ARR}"/>` : line(x1, y1, x2, y2, ARR, 1.6, 'marker-end="url(#ah)"');
const DE = document.documentElement.lang === 'de' && {
  'one water cell: one speed (arrow)': 'Wasserzelle: ein Tempo (Pfeil)', 'one ink pixel': 'Tintenpixel',
  'Before': 'Vorher', 'the water spreads': 'Wasser dehnt sich', 'ink': 'Tinte',
  'Copied': 'Kopiert', 'Pushed': 'Geschoben', 'Carried': 'Getragen',
  'ink made up': 'Tinte erfunden', 'kept, but uneven': 'erhalten, ungleich', 'kept and even': 'erhalten, gleichmäßig',
  'One speed per cell': 'Ein Tempo pro Zelle', 'Speed varies across the cell': 'Tempo ändert sich in der Zelle',
  'One step, without the fix': 'Ein Schritt, ohne Korrektur', 'Even water, same step': 'Nur Wasser, gleicher Schritt', 'One step, with the fix': 'Ein Schritt, mit Korrektur',
};
const tr = s => DE && DE[s] || s;
const text = (x, y, s, a = 'start', c = TX, sz = 12) => `<text x="${x}" y="${y}" fill="${c}" font-size="${sz}" text-anchor="${a}" font-family="Outfit,system-ui,sans-serif">${tr(s)}</text>`;
// a pixel grid: nx × ny pixels of size s at (x, y), cells of k pixels, fill(i, j) gives ink 0..1 (j = 0 at the bottom)
const grid = (x, y, nx, ny, s, k, fill, col = INK) => {
  let b = '';
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const f = Math.max(0, Math.min(1, fill(i, j)));
    if (f > .01) b += `<rect x="${x + i * s}" y="${y + (ny - 1 - j) * s}" width="${s}" height="${s}" fill="${col}" fill-opacity="${(.15 + .85 * f).toFixed(2)}"/>`;
  }
  for (let i = 0; i <= nx; i++) b += line(x + i * s, y, x + i * s, y + ny * s, i % k ? PIX : CELL, i % k ? 1 : 1.5);
  for (let j = 0; j <= ny; j++) b += line(x, y + j * s, x + nx * s, y + j * s, j % k ? PIX : CELL, j % k ? 1 : 1.5);
  return b;
};

const D = {
  cells() {
    const s = 22, k = 3, nx = 12, ny = 9, x0 = 10, y0 = 28;
    let b = grid(x0, y0, nx, ny, s, k, (i, j) => Math.exp(-((i - 4.5) ** 2 + (j - 3.5) ** 2) / 9) * 1.3 - .1);
    for (let ci = 0; ci < nx / k; ci++) for (let cj = 0; cj < ny / k; cj++) {
      const cx = x0 + (ci + .5) * k * s, cy = y0 + (cj + .5) * k * s, dx = cx - (x0 + nx * s / 2), dy = cy - (y0 + ny * s / 2);
      b += arrow(cx, cy, cx - dy * .28, cy + dx * .28);
    }
    b += text(x0, 18, 'one water cell: one speed (arrow)') + line(x0 + 1.5 * s, 22, x0 + 1.5 * s, y0 + 4, TX, 1);
    b += text(x0 + nx * s, 18, 'one ink pixel', 'end') + line(x0 + nx * s - 2.5 * s, 22, x0 + nx * s - 2.5 * s, y0 + s * .5, TX, 1);
    return svg(x0 * 2 + nx * s, y0 + ny * s + 6, b);
  },
  move() {
    // ten pixels, ink in 1..4; the water spreads to the right of x = 1: x → x + .5 (x − 1)
    const n = 10, s = 26, before = [0, 1, 1, 1, 1, 0, 0, 0, 0, 0], v = x => .5 * Math.max(0, x - 1), F = x => x + v(x), Fi = y => y <= 1 ? y : (y + .5) / 1.5;
    const at = x => { const i = Math.floor(x - .5), f = x - .5 - i; return (before[i] || 0) * (1 - f) + (before[i + 1] || 0) * f; };
    const mass = x => before.reduce((m, a, i) => m + a * Math.max(0, Math.min(1, x - i)), 0);
    const copy = before.map((_, i) => at(Fi(i + .5)));
    const push = Array(n).fill(0); before.forEach((a, i) => { const y = F(i + .5) - .5, j = Math.floor(y), f = y - j; if (a) { push[j] += a * (1 - f); push[j + 1] += a * f; } });
    const carry = before.map((_, i) => mass(Fi(i + 1)) - mass(Fi(i)));
    const L = 120, rh = 58, top = 14, sum = a => tr('ink') + ' ' + a.reduce((p, q) => p + q, 0).toFixed(1).replace('.', DE ? ',' : '.');
    const strip = (y, a) => {
      let b = '';
      a.forEach((q, i) => { if (q > .005) b += `<rect x="${L + i * s + 2}" y="${y + s - s * q}" width="${s - 4}" height="${s * q}" rx="2" fill="${INK}"/>`; });
      return b + line(L, y + s, L + n * s, y + s, CELL, 1.5) + Array.from({ length: n + 1 }, (_, i) => line(L + i * s, y + s - 4, L + i * s, y + s + 4, CELL)).join('');
    };
    let b = text(0, top + 18, 'Before', 'start', '#dfe8ff') + strip(top, before) + text(L + n * s + 12, top + 18, sum(before), 'start', '#dfe8ff');
    for (let i = 0; i < n; i++) b += arrow(L + (i + .5) * s - v(i + .5) * s * .15, top + s + 16, L + (i + .5) * s + v(i + .5) * s * .15, top + s + 16);
    b += text(0, top + s + 20, 'the water spreads');
    [['Copied', copy, 'ink made up'], ['Pushed', push, 'kept, but uneven'], ['Carried', carry, 'kept and even']].forEach(([lab, a, note], r) => {
      const y = top + 68 + r * rh;
      b += text(0, y + 18, lab, 'start', '#dfe8ff') + strip(y, a) + text(L + n * s + 12, y + 12, sum(a), 'start', '#dfe8ff') + text(L + n * s + 12, y + 27, note);
    });
    return svg(L + n * s + 140, top + 68 + 3 * rh - 20, b);
  },
  stair() {
    const s = 15, n = 16, c = n / 2, r = 5.3, x0 = 4, y0 = 4;
    let b = '';
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (Math.hypot(i + .5 - c, j + .5 - c) < r) b += `<rect x="${x0 + i * s}" y="${y0 + j * s}" width="${s}" height="${s}" fill="rgba(120,160,235,.6)"/>`;
    for (let i = 0; i <= n; i++) b += line(x0 + i * s, y0, x0 + i * s, y0 + n * s, CELL, 1) + line(x0, y0 + i * s, x0 + n * s, y0 + i * s, CELL, 1);
    b += `<circle cx="${x0 + c * s}" cy="${y0 + c * s}" r="${r * s}" fill="none" stroke="#ffd678" stroke-width="1.5" stroke-dasharray="4 4"/>`;
    return svg(2 * x0 + n * s, 2 * y0 + n * s, b);
  },
  shear() {
    // two steps of a vertical ink front in water that flows faster further up; 3 pixels per cell
    // right: linear across rows, minus its mean per cell, so each cell still moves what the left one does; its bottom row runs backwards
    const s = 16, nx = 15, ny = 9, k = 3, z = 16, sc = 12, pitch = nx * s + 80, y0 = 24, front = [r => 3 + 2 * 1.5 * Math.floor(r / k), r => 3 + 2 * .5 * (r - 1)], spd = [r => 1.5 * Math.floor(r / k), r => .5 * (r - 1)];
    let b = '';
    ['One speed per cell', 'Speed varies across the cell'].forEach((lab, p) => {
      const x0 = p * pitch, ax = x0 + nx * s + z;
      b += text(x0, 14, lab, 'start', '#dfe8ff') + grid(x0, y0, nx, ny, s, k, (i, j) => front[p](j) - i) + line(ax, y0, ax, y0 + ny * s, PIX);
      for (let j = 0; j < ny; j++) { const y = y0 + (ny - 1 - j + .5) * s; b += arrow(ax, y, ax + spd[p](j) * sc, y); }
    });
    return svg(pitch + nx * s + z + 3.5 * sc + 8, y0 + ny * s + 4, b);
  },
  even() {
    // exaggerated: the split passes leave a pattern p that repeats every cell (sums to zero within one), on top of a real squeeze S;
    // even water carried the same way shows the same p × S, and ink × (its one-cell box mean) / water removes p and keeps S
    // the blob starts left and moves one cell to the right
    const s = 15, n = 12, k = 3, gap = 28, y0 = 22, rh = y0 + n * s + 22, p = (i, j) => 1 + .32 * (1 - i % k) + .32 * (1 - j % k), S = i => .75 + .5 * i / (n - 1);
    const blob = c => (i, j) => .8 * Math.exp(-((i - c) ** 2 + (j - 5.5) ** 2) / 10);
    const water = (i, j) => S(i) * p(i, j), ink = (i, j) => blob(6.5)(i, j) * water(i, j);
    const box = (i, j) => { let m = 0, c = 0; for (let a = -1; a <= 1; a++) for (let d = -1; d <= 1; d++) { const u = i + a, v = j + d; if (u >= 0 && v >= 0 && u < n && v < n) { m += water(u, v); c++; } } return m / c; };
    let b = '';
    [['Before', blob(3.5), INK], ['One step, without the fix', ink, INK], ['Even water, same step', (i, j) => water(i, j) - .45, ARR], ['One step, with the fix', (i, j) => ink(i, j) * box(i, j) / water(i, j), INK]].forEach(([lab, f, c], q) => {
      const x0 = (q % 2) * (n * s + gap), yt = Math.floor(q / 2) * rh;
      b += text(x0, yt + 14, lab, 'start', '#dfe8ff') + grid(x0, yt + y0, n, n, s, k, f, c);
    });
    b += arrow(n * s + 4, y0 + n * s / 2, n * s + gap - 4, y0 + n * s / 2);
    return svg(2 * n * s + gap, 2 * rh - 18, b);
  },
};
for (const f of document.querySelectorAll('figure.dg')) f.insertAdjacentHTML('afterbegin', D[f.dataset.dg]());
