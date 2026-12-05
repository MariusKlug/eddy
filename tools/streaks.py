import sys, pathlib, json
from playwright.sync_api import sync_playwright
# streaks.py <level name> <seconds> <out.png> '<tune json>' [<drain x,y,p or ->] [<css clip x,y,w,h>] [<js after load>]: real GPU, phone-sized at 2x, screenshot after the given game time
DIS = "document.querySelectorAll('button').forEach(x=>{ if(x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); }); const pc=document.getElementById('parcard'); if(pc && !pc.hidden) pc.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))"
name, secs, out, tune = sys.argv[1], float(sys.argv[2]), sys.argv[3], sys.argv[4]
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu'])
    ctx = b.new_context(viewport={'width': 408, 'height': 745}, device_scale_factor=2)
    ctx.add_init_script("for (const n of ['', 'ctrl:']) { localStorage.setItem(n + 'eddy-q', '0'); localStorage.setItem(n + 'eddy-tune', %s); }" % json.dumps(tune))
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
    pg.goto(pathlib.Path(__file__).resolve().parent.parent.joinpath('src', 'ink_test.html').as_uri()); pg.wait_for_timeout(1500)
    for _ in range(5): pg.evaluate(DIS); pg.wait_for_timeout(200)
    pg.evaluate(f"__eddy.loadLevel(__eddy.LEVELS.findIndex(l => l.name === '{name}'))")
    for _ in range(5): pg.evaluate(DIS); pg.wait_for_timeout(200)
    arg = lambda i: sys.argv[i] if len(sys.argv) > i and sys.argv[i] != '-' else None
    if arg(5): x, y, pw = map(float, arg(5).split(',')); pg.evaluate(f'inkTest.place("drain", {x}, {y}, 0, {pw})')
    if arg(7): pg.evaluate(arg(7))
    while pg.evaluate('__eddy.levelTime') < secs: pg.evaluate(DIS); pg.wait_for_timeout(250)
    pg.evaluate('window.__eddyPause = true'); pg.wait_for_timeout(100)
    clip = dict(zip('xywh', map(float, arg(6).split(',')))) if arg(6) else None
    pg.screenshot(path=out, clip={'x': clip['x'], 'y': clip['y'], 'width': clip['w'], 'height': clip['h']} if clip else None)
    print(out, 'tune', pg.evaluate("localStorage.getItem('ctrl:eddy-tune')"), 'errors', errs); b.close()
