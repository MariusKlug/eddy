# The LSL relay against the page's own XDF: simulated H10 and Muse plus the game, relay restarted once midway.
# Every LSL sample must equal an XDF sample, and LSL time - page time must stay constant.
# usage: .venv/Scripts/python.exe tools/rec/test_lsl.py [seconds]
import os, sys, json, time, threading, subprocess, numpy as np, pyxdf, pylsl
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file:///' + ROOT.replace('\\', '/') + '/src/rec/index.html'
OUT = os.path.join(ROOT, 'tools', 'bot_out', 'rec_lsl.xdf')
DUR = int(sys.argv[1]) if len(sys.argv) > 1 else 30
NAMES = ['PolarECG', 'PolarACC', 'Beats', 'MuseEEG', 'MusePPG', 'EEGBands', 'EddyGame', 'EddyEvents']
DIS = "document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); })"
relay = lambda: subprocess.Popen([sys.executable, os.path.join(ROOT, 'tools', 'rec', 'eddy_lsl.py')], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

got, stop = {n: ([], []) for n in NAMES}, threading.Event()
def pull():
    ins = {}
    while not stop.is_set():
        for n in NAMES:
            if n not in ins:
                r = pylsl.resolve_byprop('name', n, timeout=.05)
                if r: ins[n] = pylsl.StreamInlet(r[0], max_buflen=60)
        for n, i in ins.items():
            d, t = i.pull_chunk(timeout=0)
            if t: got[n][0].extend(t); got[n][1].extend(d)
        time.sleep(.02)

rp = relay(); time.sleep(1)
th = threading.Thread(target=pull); th.start()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
    ctx.add_init_script("localStorage.setItem('eddy-lang', 'en'); localStorage.setItem('rec:eddy-speed', 'off'); window.EDDY_INK_TEST = 1; window.EDDY_SIM = 1;")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
    pg.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' else None)
    pg.goto(URL); pg.wait_for_timeout(1500)
    for _ in range(10): pg.evaluate(DIS); pg.wait_for_timeout(200)
    pg.click('#recp .go'); pg.wait_for_timeout(300)
    dv = pg.locator('#recp .devs .dv'); dv.nth(0).click(); dv.nth(1).click()
    pg.locator('#recp .devs .dv', has_text='LSL').click()
    pg.wait_for_function("/LSL connected/.test(document.querySelector('#recp .devs').textContent)", timeout=10000)
    pg.wait_for_timeout(2000); pg.evaluate('SIM.drop("h10")')   # device events while connected
    pg.wait_for_timeout(DUR * 500 - 2000)
    rp.terminate(); rp.wait(); log1 = rp.stdout.read()
    pg.wait_for_function("/LSL not connected/.test(document.querySelector('#recp .devs').textContent)", timeout=5000)
    rp = relay()
    pg.wait_for_function("/LSL connected/.test(document.querySelector('#recp .devs').textContent)", timeout=10000)
    pg.wait_for_timeout(DUR * 500)
    with pg.expect_download() as dl: pg.click('#recp .go')
    dl.value.save_as(OUT)
    pg.wait_for_timeout(500)
    b.close()
stop.set(); th.join(); rp.terminate(); rp.wait()
print('relay log:', (log1 + rp.stdout.read()).replace('\n', ' | ')[:600])
# console errors from the websocket while the relay was down are expected
errs = [e for e in errs if 'WebSocket' not in e and 'ERR_CONNECTION_REFUSED' not in e]
print('page errors:', errs[:5])

st, _ = pyxdf.load_xdf(OUT, synchronize_clocks=False, dejitter_timestamps=False)
S = {x['info']['name'][0]: x for x in st}
ok = not errs
key = lambda r: json.dumps(list(r)) if isinstance(r[0], str) else np.asarray(r, np.float32).tobytes()
# one offset for all streams, from the ECG samples whose values occur once
xt, xv = S['PolarECG']['time_stamps'], S['PolarECG']['time_series']; first = {}
for i, r in enumerate(xv): first[key(r)] = i if key(r) not in first else -1
lt, lv = got['PolarECG']
off = np.median([t - xt[first[key(v)]] for t, v in zip(lt, lv) if first.get(key(v), -1) >= 0])
for n in NAMES:
    lt, lv = np.array(got[n][0]), got[n][1]; xt, xv = S[n]['time_stamps'], S[n]['time_series']
    if not len(lt): print(f'{n}: nothing over LSL'); ok = False; continue
    k = lt - off <= xt[-1] + 1e-3; lt = lt[k]; lv = [v for v, y in zip(lv, k) if y]   # LSL goes on after the recording stops
    near = np.array([np.argmin(abs(xt - (t - off))) for t in lt])
    d = lt - off - xt[near]; match = np.array([key(xv[i]) == key(v) for i, v in zip(near, lv)]) & (abs(d) < 2e-3)
    good = match.mean() > .999 and np.ptp(d[match]) < 1e-3
    ok = ok and good
    if not match.all(): b = np.flatnonzero(~match); print('   unmatched: page s', np.round(lt[b[[0, -1]]] - off - xt[0], 2), len(b), 'd', np.round(d[b[:2]], 4), 'equal value somewhere:', sum(key(lv[j]) in {key(r) for r in xv} for j in b[:20]), 'of', min(20, len(b)))
    print(f'{n}: {len(lt)} over LSL of {len(xt)} recorded, {match.mean():.2%} equal; LSL - page - {off:.4f} s: {d[match].min() * 1e6:.0f} to {d[match].max() * 1e6:.0f} µs')
print('ok' if ok else 'FAIL')
