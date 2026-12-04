import os as _os
SRC = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', 'src')
import sys, json, numpy as np
from playwright.sync_api import sync_playwright
tune=sys.argv[1]
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(viewport={'width':411,'height':860}); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    pg.goto('file://'+_os.path.abspath(SRC)+'/ink_test.html'); pg.wait_for_timeout(300)
    pg.evaluate("const n=window.EDDY_NS||''; localStorage.setItem(n+'eddy-q','3'); localStorage.setItem(n+'eddy-tune', JSON.stringify(Object.assign({grid:128,passes:24},%s)))" % tune); pg.reload(); pg.wait_for_timeout(1500)
    dis="document.querySelectorAll('button').forEach(x=>{ if(x.offsetParent && /^(Got it|OK|Skip|Start|Continue)/.test(x.textContent.trim())) x.click(); })"
    for _ in range(6): pg.wait_for_timeout(500); pg.evaluate(dis)
    s0=pg.evaluate("__eddy.steps")
    while pg.evaluate("__eddy.steps")-s0 < 600: pg.wait_for_timeout(400)
    pg.evaluate("window.__eddyPause=true"); pg.wait_for_timeout(300)
    out={k:pg.evaluate("inkTest.readTex('%s')"%k) for k in ('vel','F','D')}
    json.dump(out,open('/tmp/diag.json','w')); print(errs[:2]); b.close()
