"""Films old and current Eddy builds frame-exactly with identical scripted swipes, for the site (site/media).
rec.py <scenario A|B|C|D> [variant,...]   -> site/media/<scenario>/<variant>.mp4, stills; the run log goes to tools/bot_out/rec_manifest.json, outside the published site
rec.py check <scenario> <variant>         -> records the variant twice (scratch dir) and prints the max pixel difference per still
Builds are worktrees under D:/projects/eddy-rec/<commit>, built there. Each page runs on a virtual clock (performance.now, Date.now,
requestAnimationFrame and timers): one tick is one 1/60 s frame, so the same step gets the same input in every build."""
import asyncio, json, math, os, pathlib, shutil, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from playwright.async_api import async_playwright

REC = pathlib.Path('D:/projects/eddy-rec')
MEDIA = pathlib.Path(__file__).resolve().parent.parent / 'site' / 'media'
FFMPEG = 'C:/Panda3D-1.9.4-x64/bin/ffmpeg.exe'
TICK_MS = 1000 / 60 + .001   # a hair over 1/60 s: builds that floor (while acc >= DT) still step exactly once per frame for minutes
HEAD = 'd4188eb'

CLOCK_JS = r"""(() => {
  const LSV = %s; for (const k in LSV) localStorage.setItem(k, LSV[k]);
  let now = 0, rid = 0, tid = 0; const raf = new Map(), timers = new Map();
  window.__rST = setTimeout.bind(window);
  performance.now = () => now; Date.now = () => 1765238400000 + Math.floor(now);
  window.requestAnimationFrame = f => { raf.set(++rid, f); return rid; }; window.cancelAnimationFrame = i => raf.delete(i);
  window.setTimeout = (f, ms, ...a) => { timers.set(++tid, { f, at: now + (+ms || 0), a }); return tid; };
  window.setInterval = (f, ms, ...a) => { timers.set(++tid, { f, at: now + (+ms || 0), a, every: Math.max(1, +ms || 0) }); return tid; };
  window.clearTimeout = window.clearInterval = i => timers.delete(i);
  let s = %d >>> 0; Math.random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  window.__last = null; for (const t of ['pointerdown', 'pointermove', 'pointerup']) addEventListener(t, e => { window.__last = [t, e.clientX, e.clientY]; }, true);
  window.__tick = ms => {
    now += ms;
    for (;;) { let b = null; for (const e of timers) if (e[1].at <= now && (!b || e[1].at < b[1].at)) b = e; if (!b) break;
      const [id, t] = b; if (t.every) t.at += t.every; else timers.delete(id);
      try { typeof t.f === 'function' ? t.f(...t.a) : (0, eval)(t.f); } catch (e) { console.error('timer: ' + e); } }
    const a = [...raf.values()]; raf.clear(); for (const f of a) try { f(now); } catch (e) { console.error('raf: ' + e); }
  };
  document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style');
    st.textContent = 'body *{visibility:hidden!important;transition:none!important;animation:none!important} #gl,#ui{visibility:visible!important}'; document.head.appendChild(st); });
})();"""
PAGE_JS = r"""
window.__dis = () => { document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close|English)/.test(x.textContent.trim())) x.click(); });
  const pc = document.getElementById('parcard'); if (pc && !pc.hidden) pc.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); };
window.__lt = () => 'levelTime' in __eddy ? __eddy.levelTime : null;   // ce68f90 has none: one tick is one step there
window.__css = (x, y) => __eddy.toScreen(x, y);
window.__ink = () => +(__eddy.inkTot ? __eddy.inkTot() : inkTest.tot());   // ink on the board: the sum of all three channels × world area
window.__used = () => { const C = __eddy.CFG, g = document.getElementById('gl');
  return { cells: C.SIM, passes: C.PRESSURE_IT, dt: C.DT, dye_pix_target: C.DYE_PIX, water_cells: __eddy.cells, canvas: [g.width, g.height],
    ink_w_x_cells_passes: window.inkTest && inkTest.res, solver: __eddy.dbg && __eddy.dbg().slice(0, 3), tune_stored: localStorage.getItem('ctrl:eddy-tune'), tools: window.__tools && __tools.map(t => [t.x, t.y, t.a, t.p]) }; };
"""

# ce68f90 has no Around: its swipe level Stir gets Around's layout (d5162a1's definition) before loading
AROUND = {'src': [{'x': 5, 'y': 2.5, 'dx': 0, 'dy': 1, 'ink': 1}], 'goals': [{'x': 5, 'y': 16.5, 'r': 1.4}],
          'obs': [{'t': 'c', 'x': 5, 'y': 9.5, 'r': 2.2}], 'zones': [{'x': .3, 'y': .3, 'w': 9.4, 'h': 9.7}], 'tools': {}}


def page_of(c): return REC / c / ('index.html' if c == 'ce68f90' else 'lab/index.html' if c == 'd5162a1' else 'src/ink_test.html')


QUAL = {'ce68f90': {'eddy-q': '0'}, 'd5162a1': {'eddy-q': '0', 'eddy-phys': '0'}, 'f24a8da': {'eddy-q': '0', 'eddy-phys': '0'},
        '0c9d134': {'eddy-q': '0', 'eddy-phys': '0'}, 'ad76d31': {'eddy-q': '0', 'eddy-water': '2'}, 'b9c54cf': {'eddy-q': '0', 'eddy-water': '2'},
        'be3bb18': {'eddy-q': '0', 'eddy-water': '2'}, 'e323e92': {'eddy-q': '0', 'eddy-wq': '5'}, HEAD: {'eddy-q': '0', 'eddy-qp': '0'}}   # fixed High / 128 cells / 5 px where the build has it


def stroke(t0, d, pts):   # a drag through pts (world), one pointer position per step
    n = max(1, round(d * 60)); s0 = round(t0 * 60)
    return [(s0 + i, pts(i / n)) for i in range(n + 1)]


def line(t0, d, x0, y0, x1, y1): return stroke(t0, d, lambda u: (x0 + (x1 - x0) * u, y0 + (y1 - y0) * u))


def eight(t0, d, cx, cy, a, b):   # a figure-eight, a × b world units across
    return stroke(t0, d, lambda u: (cx + a / 2 * math.sin(2 * math.pi * u), cy + b / 2 * math.sin(4 * math.pi * u)))


def eight_size(speed, d, ratio=.6):   # width of a figure-eight whose path takes d seconds at speed
    u = np.linspace(0, 1, 2001); x, y = .5 * np.sin(2 * np.pi * u), ratio / 2 * np.sin(4 * np.pi * u)
    return speed * d / np.hypot(np.diff(x), np.diff(y)).sum()


def logged(path):   # a recorded swipe [(x, y, level time)]: the touch screen gave two points per frame, the virtual clock none between them, so keep the last of each step
    return [(round(path[0][2] * 60), path[0][:2])] + sorted({round(t * 60): (x, y) for x, y, t in path[1:]}.items())


# Marius's solved Around attempt (tools/bot_out/feedback_ink1.txt, action log p-around 0, 5 Dec): from the ink above the source against the disc's lower right, turning up its flank
A_LOG = [[(4.47, 3.60, 8.170), (4.41, 3.91, 8.170), (4.41, 4.03, 8.170), (4.42, 4.18, 8.180), (4.45, 4.34, 8.180), (4.50, 4.48, 8.200), (4.56, 4.63, 8.200), (4.62, 4.76, 8.220), (4.71, 4.91, 8.220), (4.83, 5.06, 8.230), (4.94, 5.21, 8.230), (5.06, 5.34, 8.250), (5.20, 5.50, 8.250), (5.35, 5.65, 8.270), (5.51, 5.80, 8.270), (5.69, 5.97, 8.280), (5.86, 6.12, 8.280), (6.06, 6.28, 8.300), (6.24, 6.44, 8.300), (6.42, 6.61, 8.320), (6.59, 6.78, 8.320), (6.79, 6.97, 8.330), (6.97, 7.18, 8.330), (7.14, 7.38, 8.350), (7.27, 7.61, 8.350), (7.37, 7.80, 8.370), (7.44, 8.00, 8.370), (7.49, 8.20, 8.380), (7.52, 8.36, 8.380), (7.52, 8.50, 8.400), (7.52, 8.65, 8.400), (7.50, 8.79, 8.420), (7.46, 8.93, 8.420), (7.41, 9.06, 8.430), (7.33, 9.19, 8.430), (7.23, 9.31, 8.450), (7.13, 9.41, 8.450), (6.96, 9.52, 8.470), (6.62, 9.72, 8.470)],
         [(4.85, 3.56, 11.180), (5.00, 3.86, 11.180), (5.07, 4.00, 11.180), (5.15, 4.16, 11.200), (5.25, 4.32, 11.200), (5.35, 4.46, 11.220), (5.47, 4.61, 11.220), (5.61, 4.79, 11.230), (5.75, 4.96, 11.230), (5.90, 5.18, 11.250), (6.04, 5.41, 11.250), (6.20, 5.66, 11.270), (6.35, 5.94, 11.270), (6.48, 6.23, 11.280), (6.61, 6.53, 11.280), (6.72, 6.82, 11.300), (6.82, 7.09, 11.300), (6.91, 7.36, 11.320), (6.98, 7.62, 11.320), (7.04, 7.88, 11.330), (7.08, 8.12, 11.330), (7.12, 8.37, 11.350), (7.13, 8.60, 11.350), (7.13, 8.85, 11.370), (7.13, 9.08, 11.370), (7.12, 9.32, 11.380), (7.09, 9.54, 11.380), (7.05, 9.75, 11.400), (7.00, 9.96, 11.400)],
         [(4.79, 3.87, 14.250), (5.02, 4.07, 14.250), (5.15, 4.21, 14.270), (5.25, 4.35, 14.270), (5.37, 4.52, 14.280), (5.48, 4.67, 14.280), (5.60, 4.87, 14.300), (5.71, 5.06, 14.300), (5.83, 5.25, 14.320), (5.94, 5.44, 14.320), (6.07, 5.62, 14.330), (6.21, 5.81, 14.330), (6.36, 6.02, 14.350), (6.52, 6.22, 14.350), (6.68, 6.42, 14.370), (6.85, 6.64, 14.370), (7.00, 6.85, 14.380), (7.13, 7.07, 14.380), (7.25, 7.30, 14.400), (7.35, 7.57, 14.400), (7.44, 7.81, 14.420), (7.51, 8.03, 14.420), (7.57, 8.24, 14.430), (7.61, 8.42, 14.430), (7.63, 8.59, 14.450), (7.65, 8.75, 14.450), (7.64, 8.89, 14.470), (7.62, 9.03, 14.470), (7.58, 9.18, 14.480), (7.51, 9.36, 14.480), (7.42, 9.55, 14.500), (7.32, 9.74, 14.500), (7.20, 9.94, 14.520)]]
W8 = eight_size(1.5, 4)
FAST = line(9, .3, .8, 5, 9.2, 5)
AIM_D, D_AIM = 1.2 + 3.15, math.atan2(16 - 4.6, 2 - 5)   # 0c9d134's pump dot sits AIM0 + p * AIM_K from the pump: p 1
SCEN = {
    'A': {'level': 'Around', 'dur': 20, 'strokes': [logged(p) for p in A_LOG], 'stills': [8.5, 12, 14.5, 20], 'crops': [8.5, 12, 14.5, 17], 'crop': (7, 7.7, 2.4)},   # times: ink pressed against the disc's lower right (head)
    'B': {'level': 'Swiping', 'dur': 12, 'strokes': [eight(3, 4, 4.5, 4.5, W8, W8 * .6), FAST], 'stills': [7, 9.3]},
    'C': {'level': 'Swiping', 'dur': 8, 'strokes': [line(3, .3, .8, 5, 9.2, 5)], 'stills': [3, 3.3, 8], 'log': 'ink'},
    # copied ink, made up and erased: the plume settles for 40 s (fade 7%/s), then one thing happens; the counter shows the ink on the board
    'E': {'level': 'Swiping', 'from': 34, 'dur': 54, 'stills': [39.5, 44, 54], 'count': True, 'log': 'ink', 'strokes': []},
    # A again, every build Realistic, same stick and fade
    'F': {'level': 'Around', 'dur': 20, 'strokes': [logged(p) for p in A_LOG], 'stills': [8.5, 12, 14.5, 20], 'crops': [8.5, 12, 14.5, 17], 'crop': (7, 7.7, 2.4), 'ls': {'eddy-swirl': 'real'}},
    # a quick short push up through the ink, then a slow stir in it
    'B2': {'level': 'Swiping', 'dur': 15, 'ls': {'eddy-swirl': 'real'}, 'stills': [6, 6.4, 7.5, 9, 11, 13, 15],
           'strokes': [line(6, .15, 4.6, 2.4, 4.6, 4.4), stroke(9, 3.5, lambda u: (4.6 + 1.3 * math.sin(2 * math.pi * u), 3.6 - 1.3 * math.cos(2 * math.pi * u)))]},
    'M': {'level': 'Your swirls', 'dur': 25, 'stills': [10, 18, 25], 'strokes': []},
    # calm water, nothing touched: pushed ink without and with unsqueeze, carried ink
    'P': {'level': 'Drains', 'dur': 25, 'stills': [8, 15, 25], 'strokes': [], 'crops': [15, 25], 'crop': (5.35, 6.5, 3)},
    'A2': {'level': 'Around', 'dur': 20, 'strokes': [logged(p) for p in A_LOG], 'stills': [8.5, 14.5, 20], 'count': True, 'log': 'ink'},
    # one scene in several palettes: the ink is the same, only its colours differ
    'K': {'level': 'Your look', 'dur': 14, 'stills': [14], 'strokes': []},
    # Marius's Sorter test (4 Dec screenshots): pump dragged to just above the source and its dot to aim at the left ring (2, 16) at 50%, left gate tapped open, right shut
    'D': {'level': 'Sorter', 'dur': 40, 'stills': [10, 20, 40], 'log': 'fill', 'ls': {'eddy-ctrl': 'quick'}, 'tools': [('pump', 5, 6, math.pi / 2, 1)],
          'strokes': [line(.2, .1, 5, 6, 5, 4.6), line(.35, .1, 5, 4.6 + AIM_D, 5 + AIM_D * math.cos(D_AIM), 4.6 + AIM_D * math.sin(D_AIM)), line(.5, 1 / 60, 2.3, 12, 2.3, 12)]},
}
# variant: build, tuning stored before load, js run after the page is up (tuning the build drops on load), level data override
SOLVE = "__eddy.setTune({ solver: %s, layers: %s }); solverLook(); waterReset();"   # what the solver row does; a stored solver other than classic is reset on load; layers act only on stag (layOn)
VARS = {
    'A': {'ce68f90': ('ce68f90', {}, '', ('Stir', AROUND)),'d5162a1': ('d5162a1', {}, '', None),
          'f24a8da-classic': ('f24a8da', {'inkc': True, 'swm': 'paddle'}, '', None), 'f24a8da-pushed': ('f24a8da', {'inkc': 'push', 'swm': 'paddle'}, '', None),
          'f24a8da-carried': ('f24a8da', {'swm': 'paddle'}, '', None), 'f24a8da-carried-classicswipe': ('f24a8da', {}, '', None),
          **{c: (c, {}, '', None) for c in ['ad76d31', 'b9c54cf', 'be3bb18', 'e323e92']}, 'head': (HEAD, {}, '', None)},
    'B': {'head-paddle': (HEAD, {}, '', None), 'head-classic': (HEAD, {'swm': 'classic'}, '', None)},
    'C': {'f24a8da-classic': ('f24a8da', {'inkc': True}, '', None), 'f24a8da-carried': ('f24a8da', {}, '', None)},
    'E': {'around': ('ce68f90', {}, '', ('Stir', {**AROUND, 'goals': []}), {'level': 'Around', 'strokes': [[(k + 32 * 60, p) for k, p in logged(s)] for s in A_LOG]}),
          'pump3': ('d5162a1', {}, '', None, {'tools': [('pump', 3.5, 2.4, math.pi, 2)], 'place_at': 40, 'dur': 80, 'stills': [39.5, 80]})},   # beside the source, aimed into the left wall
    'F': {'f24a8da': ('f24a8da', {'swm': 'paddle', 'prad': .5, 'fade': .15}, '', None), **{c: (c, {'prad': .5, 'fade': .15}, '', None) for c in ['ad76d31', 'b9c54cf', 'be3bb18', 'e323e92', HEAD]}},
    'B2': {'stick': (HEAD, {}, '', None), 'classic': (HEAD, {'swm': 'classic'}, '', None)},
    'M': {'real': (HEAD, {}, '', None, {'ls': {'eddy-swirl': 'real'}}), 'magic': (HEAD, {}, '', None)},
    'P': {'pushed-raw': ('f24a8da', {'inkc': 'push', 'macn': 0, 'fade': .15}, '', None), 'pushed': ('f24a8da', {'inkc': 'push', 'fade': .15}, '', None), 'carried': ('f24a8da', {'fade': .15}, '', None)},
    'A2': {k: ('f24a8da', {'swm': 'paddle', **x}, '', None) for k, x in {'copied': {'inkc': True}, 'pushed': {'inkc': 'push'}, 'carried': {}}.items()},
    'K': {k: (HEAD, {}, '', None, {'ls': {'eddy-inks2': json.dumps(h)}}) for k, h in
          {'ember': [222, 157, 20], 'classic': [214, 327, 39], 'citrus': [81, 180, 20], 'lagoon': [222, 167, 92], 'neon': [188, 327, 72]}.items()},
    'D': {k: ('0c9d134', {}, SOLVE % v, None) for k, v in
          {'classic': ('null', 'null'), 'mg': ("'mg'", 'null'), 'stag': ("'stag'", 'null'), 'layers': ("'stag'", '2'), 'deep': ("'deep'", 'null'), '3d': ("'3d'", 'null')}.items()},
}


def counter(f, v):   # burns "Ink on the board" into a frame, in the blank band above the tank
    im = Image.open(f).convert('RGB'); d = ImageDraw.Draw(im)
    d.text((im.width // 2, 150), f'Ink on the board  {v:.0f}', font=ImageFont.truetype('segoeuib.ttf', 46), fill=(255, 226, 150), anchor='mm', stroke_width=4, stroke_fill=(0, 0, 0))
    im.save(f, quality=92)


async def run(pw, scen, var, out, seed=1):
    S, (build, tune, js, level_data, *o) = SCEN[scen], VARS[scen][var]
    if o: S = {**S, **o[0], 'ls': {**S.get('ls', {}), **o[0].get('ls', {})}}
    ls = {'eddy-lang': 'en'}
    for p in ('', 'ctrl:'):
        ls.update({p + k: v for k, v in {**QUAL[build], **S.get('ls', {})}.items()}); ls[p + 'eddy-tune'] = json.dumps(tune)
    b = await pw.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu'])
    ctx = await b.new_context(viewport={'width': 412, 'height': 892}, device_scale_factor=2)
    await ctx.add_init_script(CLOCK_JS % (json.dumps(ls), seed))
    pg = await ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:200])); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text[:200]))
    await pg.goto(page_of(build).as_uri()); await pg.evaluate(PAGE_JS)
    ticks = 0
    async def tick():
        nonlocal ticks; ticks += 1; return await pg.evaluate(f'() => {{ __dis(); __tick({TICK_MS}); return __lt(); }}')
    for i in range(120): await tick()
    if js: await pg.evaluate(js)
    li = await pg.evaluate('n => __eddy.LEVELS.findIndex(l => l.title === n || l.name === n)', level_data[0] if level_data else S['level'])
    assert li >= 0, f'{build} has no level {S["level"]}'
    if level_data: await pg.evaluate('([i, d]) => Object.assign(__eddy.LEVELS[i], d)', [li, level_data[1]])
    await pg.evaluate(f'__eddy.loadLevel({li})')
    n_place = round(S['place_at'] * 60) if 'place_at' in S else None
    if n_place is None:
        for t in S.get('tools', []): await pg.evaluate('t => { (window.__tools ??= []).push(__eddy.place(...t)); }', list(t))
    dt, t0 = (await pg.evaluate('__used()'))['dt'], ticks
    lt = lambda v: ticks - t0 if v is None else round(v / dt)
    for i in range(600):
        if lt(await tick()) > 0: break
    else: raise RuntimeError(f'{var}: the water never started')
    ops, held, k, logs = {}, [], lt(await pg.evaluate('__lt()')), []
    for st in S['strokes']:
        for j, (s, (x, y)) in enumerate(st): ops.setdefault(s, []).append(('down' if j == 0 else 'up' if j == len(st) - 1 else 'move', x, y))
    frames = pathlib.Path(tempfile.mkdtemp(prefix='rec_')); n_end = round(S['dur'] * 60); n_from = round(S.get('from', 0) * 60)
    stills, crops = {round(t * 60): t for t in S['stills']}, {round(t * 60): t for t in S.get('crops', [])}
    out.mkdir(parents=True, exist_ok=True); files = []
    while k < n_end:
        for op, x, y in ops.pop(k + 1, []):   # input for the step this tick runs
            cx, cy = await pg.evaluate('([x, y]) => __css(x, y)', [x, y])
            await pg.mouse.move(cx, cy)
            if op == 'down': await pg.mouse.down()
            if op == 'up': await pg.mouse.up()
            want = 'pointerup' if op == 'up' else 'pointerdown' if op == 'down' else 'pointermove'
            for _ in range(500):   # the page must have the event before the step runs
                l = await pg.evaluate('__last')
                if l and l[0] == want and abs(l[1] - cx) < 1 and abs(l[2] - cy) < 1: break
                await asyncio.sleep(.002)
            else: raise RuntimeError(f'{var}: {want} at step {k + 1} never arrived')
        k2 = lt(await tick())
        if k2 != k + 1: held.append((k + 1, k2))
        k = k2
        if k == n_place:
            for t in S['tools']: await pg.evaluate('t => { (window.__tools ??= []).push(__eddy.place(...t)); }', list(t))
        ink = await pg.evaluate('__ink()') if S.get('count') and k >= n_from and (k % 2 == 0 or k in stills) else None
        if k % 2 == 0 and k >= n_from:
            f = frames / f'{k // 2:05d}.jpg'; await pg.screenshot(path=str(f), type='jpeg', quality=92)
            if ink is not None: counter(f, ink)
        if k in stills:
            f = out / f'{var}_t{stills[k]:g}.jpg'; await pg.screenshot(path=str(f), type='jpeg', quality=85); files.append((f, stills[k]))
            if ink is not None: counter(f, ink)
        if k in crops:
            x, y, w = S['crop']; a, c = await pg.evaluate('([x, y]) => __css(x, y)', [x - w / 2, y + w / 2]), await pg.evaluate('([x, y]) => __css(x, y)', [x + w / 2, y - w / 2])
            f = out / f'{var}_rim_t{crops[k]:g}.png'; await pg.screenshot(path=str(f), clip={'x': a[0], 'y': a[1], 'width': c[0] - a[0], 'height': c[1] - a[1]})
            im = Image.open(f); im.resize((round(im.width * 2.5), round(im.height * 2.5)), Image.LANCZOS).save(f); files.append((f, crops[k]))
        if S.get('log') and k % 15 == 0:
            logs.append((k / 60, await pg.evaluate('__ink' if S['log'] == 'ink' else '() => __eddy.goals.map(g => +g.fill.toFixed(4)).join(",")')))
    used = await pg.evaluate('__used()'); await b.close()
    mp4 = out / f'{var}.mp4'
    for crf in range(28, 52, 2):   # busy ink scenes run 2 to 3 MB at 28; the site wants under 1.5 MB
        subprocess.run([FFMPEG, '-y', '-loglevel', 'error', '-framerate', '30', '-start_number', str((n_from + 1) // 2), '-i', str(frames / '%05d.jpg'), '-c:v', 'libx264', '-crf', str(crf), '-preset', 'slow',
                        '-pix_fmt', 'yuv420p', '-movflags', '+faststart', str(mp4)], check=True)
        if mp4.stat().st_size < 1.5e6: break
    used['crf'] = crf
    shutil.rmtree(frames); files.insert(0, (mp4, None))
    if logs:
        f = out / f'{var}.csv'; f.write_text(('t,total_ink\n' if S['log'] == 'ink' else 't,ring_fill\n') + ''.join(f'{t:g},"{v}"\n' for t, v in logs)); files.append((f, None))
    meta = {'scenario': scen, 'variant': var, 'build': build, 'page': str(page_of(build).relative_to(REC)), 'level': S['level'], 'stored': ls,
            'after_load_js': js, 'level_override': level_data, 'used': used, 'held_steps': held[:20], 'errors': errs[:10]}
    return [{'file': f.relative_to(out.parent).as_posix(), 'time': t, **meta} for f, t in files]


async def main():
    a = sys.argv
    async with async_playwright() as pw:
        if a[1] == 'check':
            d = pathlib.Path(tempfile.mkdtemp(prefix='recchk_'))
            for r in (0, 1): await run(pw, a[2], a[3], d / str(r))
            for f in sorted((d / '0').glob('*.*g')):
                x, y = (np.asarray(Image.open(p), dtype=np.int16) for p in (f, d / '1' / f.name))
                diff = np.abs(x - y).max(-1); ys, xs = np.nonzero(diff)
                print(f'{f.name}: max pixel difference {diff.max()}, pixels differing {(diff > 0).mean():.4%}' + (f', inside x {xs.min()}-{xs.max()} y {ys.min()}-{ys.max()} px' if len(xs) else ''))
            return
        man = pathlib.Path(__file__).resolve().parent / 'bot_out' / 'rec_manifest.json'
        for var in (a[2].split(',') if len(a) > 2 else VARS[a[1]]):
            t0 = asyncio.get_event_loop().time()
            ents = await run(pw, a[1], var, MEDIA / a[1])
            old = json.loads(man.read_text()) if man.exists() else []
            man.write_text(json.dumps([e for e in old if (e['scenario'], e['variant']) != (a[1], var)] + ents, indent=1))
            e = ents[0]; print(f'{a[1]} {var}: {asyncio.get_event_loop().time() - t0:.0f} s, {(MEDIA / e["file"]).stat().st_size / 1e6:.2f} MB, used {e["used"]}, held {e["held_steps"][:3]}, errors {e["errors"][:3]}', flush=True)

if __name__ == '__main__': asyncio.run(main())
