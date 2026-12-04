import os as _os
SRC = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', 'src')
import sys
from playwright.sync_api import sync_playwright
# shot.py file level_index_clicks seconds out [tuneJSON]
f=sys.argv[1]; nxt=int(sys.argv[2]); secs=float(sys.argv[3]); out=sys.argv[4]; tune=sys.argv[5] if len(sys.argv)>5 else '{}'
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader'])
    ctx=b.new_context(viewport={'width':411,'height':860}); pg=ctx.new_page(); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e))); pg.on("console",lambda m: errs.append(m.text[:300]) if ("GL" in m.text and "stall" not in m.text and len(errs)<4) else None)
    pg.goto('file://'+f); pg.wait_for_timeout(300)
    pg.evaluate("const n=window.EDDY_NS||''; localStorage.setItem(n+'eddy-q','3'); localStorage.setItem(n+'eddy-tune', JSON.stringify(Object.assign({grid:128,passes:24},%s)))" % tune); pg.reload(); pg.wait_for_timeout(1500)
    for _ in range(nxt): pg.evaluate("document.getElementById('next').click()"); pg.wait_for_timeout(80)
    dis="document.querySelectorAll('button').forEach(x=>{ if(x.offsetParent && /^(Got it|OK|Skip|Start|Continue)/.test(x.textContent.trim())) x.click(); }); const pc=document.getElementById('parcard'); if(pc && !pc.hidden) pc.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))"
    for _ in range(6): pg.wait_for_timeout(500); pg.evaluate(dis)
    pg.evaluate(sys.argv[6] if len(sys.argv)>6 else "0"); s0=pg.evaluate("__eddy.steps")
    while pg.evaluate("__eddy.steps")-s0 < secs*60: pg.wait_for_timeout(400); pg.evaluate(dis)
    pg.screenshot(path=out); print(out, pg.evaluate("__eddy.steps")-s0, errs[:2]); b.close()
