# Headless check of the recording page (src/rec/index.html, real GPU): record a level played with the mouse, save, read the XDF back with pyxdf.
# usage: .venv/Scripts/python.exe tools/rec/test_rec.py [out.xdf]
import os, sys, json, numpy as np, pyxdf
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file:///' + ROOT.replace('\\', '/') + '/src/rec/index.html'
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'tools', 'bot_out', 'rec_test.xdf')
DIS = "document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); }); const pc = document.getElementById('parcard'); if (pc && !pc.hidden) pc.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))"

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
    ctx.add_init_script("localStorage.setItem('eddy-lang', 'en'); localStorage.setItem('rec:eddy-speed', 'off'); window.EDDY_INK_TEST = 1;")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
    pg.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' else None)
    pg.goto(URL); pg.wait_for_timeout(1500)
    for _ in range(10): pg.evaluate(DIS); pg.wait_for_timeout(200)
    li = pg.evaluate("__eddy.LEVELS.findIndex(l => l.tools && l.tools.pump && (l.goals || []).length)")
    def ready(i):
        pg.evaluate(f'__eddy.loadLevel({i})'); s0 = pg.evaluate('__eddy.steps')
        for _ in range(60):
            pg.evaluate(DIS); pg.wait_for_timeout(150)
            if pg.evaluate('__eddy.steps') - s0 > 6: return
        raise RuntimeError('water held')
    ready(li)
    pg.click('#recp .go'); pg.wait_for_timeout(800)
    L = pg.evaluate('({ w: inkTest.L.w || 10, h: inkTest.L.h || 20, n: inkTest.L.name })')
    pg.evaluate(f"inkTest.place('pump', {L['w'] / 2}, {L['h'] * .3}, Math.PI / 2, 1.5)"); pg.wait_for_timeout(500)
    a = pg.evaluate(f"inkTest.toCss({L['w'] * .2}, {L['h'] * .5})"); c = pg.evaluate(f"inkTest.toCss({L['w'] * .8}, {L['h'] * .6})")
    for k in range(3):   # real swipes with the mouse
        pg.mouse.move(*a); pg.mouse.down()
        for i in range(1, 21): pg.mouse.move(a[0] + (c[0] - a[0]) * i / 20, a[1] + (c[1] - a[1]) * i / 20); pg.wait_for_timeout(16)
        pg.mouse.up(); pg.wait_for_timeout(700)
    pg.wait_for_timeout(4000)
    pg.evaluate('__eddy.clearTools()'); pg.wait_for_timeout(300)
    ready(li + 1); pg.wait_for_timeout(1500)
    with pg.expect_download() as dl: pg.click('#recp .go')
    dl.value.save_as(OUT)
    pg.evaluate('window.__eddyPause = true'); pg.wait_for_timeout(100)
    pg.screenshot(path=OUT[:-4] + '.png')
    chk = pg.evaluate('REC.check()')
    panel = pg.inner_text('#recp')
    b.close()

print('page errors:', errs[:5])
print('ink: reduction %.6f, full readback %.6f; grey luminance %.5f, expected %.5f' % (*chk['ink'], *chk['grey']))
assert abs(chk['ink'][0] - chk['ink'][1]) <= 1e-4 * max(chk['ink'][1], 1) and abs(chk['grey'][0] - chk['grey'][1]) < 1e-4
st, _ = pyxdf.load_xdf(OUT, synchronize_clocks=False, dejitter_timestamps=False)
S = {x['info']['name'][0]: x for x in st}
g, e = S['EddyGame'], S['EddyEvents']
lab = [c['label'][0] for c in g['info']['desc'][0]['channels'][0]['channel']]
ts, v = g['time_stamps'], g['time_series']; col = {k: v[:, i] for i, k in enumerate(lab)}
dt = np.diff(ts)
print(f"game: {len(ts)} samples over {ts[-1] - ts[0]:.1f} s = {len(ts) / (ts[-1] - ts[0]):.1f} Hz, min step {dt.min() * 1000:.2f} ms, max {dt.max() * 1000:.1f} ms")
for k in ['ink', 'ink_speed', 'water_speed', 'brightness', 'power', 'ring1']:
    x = col[k]; print(f'  {k}: NaN {np.isnan(x).mean():.1%}, range {np.nanmin(x):.4g} to {np.nanmax(x):.4g}')
ev = [json.loads(x[0]) for x in e['time_series']]
types = [x['type'] for x in ev]
print('events:', {k: types.count(k) for k in dict.fromkeys(types)})
assert (dt > 0).all(), 'game timestamps not increasing'
assert np.isnan(col['ink']).mean() < .05 and 0 < np.nanmax(col['brightness']) < 1
for k in ['rec_start', 'level_start', 'tool_add', 'tool_remove', 'down', 'up', 'level_end', 'rec_stop']: assert k in types, k
assert types.count('level_start') == 2 and types[1] == 'level_start', 'the level on screen at the start needs its level_start'
print('panel after stop:', panel.replace('\n', ' | '))
print('ok', OUT)
