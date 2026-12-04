import os as _os
SRC = _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..', 'src')
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-gl=swiftshader','--enable-unsafe-swiftshader'])
    pg=b.new_page(viewport={'width':411,'height':860},has_touch=True); errs=[]; pg.on("pageerror",lambda e:errs.append(str(e)))
    pg.goto('file://'+_os.path.abspath(SRC)+'/ctrl/index.html'); pg.wait_for_timeout(300)
    pg.evaluate("localStorage.setItem('ctrl:eddy-tune-unlock','1'); localStorage.setItem('ctrl:eddy-tune', JSON.stringify({grid:128,passes:24,wind:3,vcs:true}))"); pg.reload(); pg.wait_for_timeout(2500)
    pg.evaluate("document.querySelectorAll('button').forEach(x=>{ if(x.offsetParent && /^(Got it|OK|Skip|Start|Continue)/.test(x.textContent.trim())) x.click(); })")
    pg.evaluate("document.getElementById('tuneb').click()"); pg.wait_for_timeout(300)
    print(errs, pg.evaluate("!!document.getElementById(\"tunep\")")); pg.evaluate("document.getElementById(\"tp-water\").click()"); pg.wait_for_timeout(400)
    bb=pg.evaluate("(()=>{const r=document.getElementById('waterp').getBoundingClientRect(); return [r.x,r.y,r.width,r.height]})()"); print('box',bb)
    pg.screenshot(path='/tmp/panel2a.png')
    # drag from the footer text
    x=bb[0]+bb[2]-30; y=bb[1]+bb[3]-10
    pg.mouse.move(x,y); pg.mouse.down(); pg.mouse.move(x+40,y+150,steps=8); pg.mouse.up(); pg.wait_for_timeout(300)
    print('after', pg.evaluate("(()=>{const r=document.getElementById('waterp').getBoundingClientRect(); return [r.x,r.y]})()"), pg.evaluate("localStorage.getItem('ctrl:eddy-waterp-pos')"))
    pg.screenshot(path='/tmp/panel2b.png'); print(errs); b.close()
