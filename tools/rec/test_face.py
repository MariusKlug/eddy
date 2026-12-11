# Headless check of the camera path: Chrome's fake camera plays a still portrait that rolls ±12° (period 4 s),
# record with the face tracker on, run the gaze calibration, read the XDF back.
# usage: .venv/Scripts/python.exe tools/rec/test_face.py <portrait.jpg> [seconds]
import os, sys, json, numpy as np, pyxdf
from PIL import Image
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file:///' + ROOT.replace('\\', '/') + '/src/rec/index.html'
OUT = os.path.join(ROOT, 'tools', 'bot_out', 'rec_face.xdf')
Y4M = os.path.join(ROOT, 'tools', 'bot_out', 'rec_face.y4m')
DUR = int(sys.argv[2]) if len(sys.argv) > 2 else 20
W, H, FPS, LOOP, ROLL, PER = 640, 480, 30, 8, 12, 4
DIS = "document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); })"

if not os.path.exists(Y4M):
    src = Image.open(sys.argv[1]).convert('RGB'); s = H * .95 / src.height; src = src.resize((round(src.width * s), round(src.height * s)), Image.LANCZOS)
    with open(Y4M, 'wb') as f:
        f.write(f'YUV4MPEG2 W{W} H{H} F{FPS}:1 Ip A1:1 C420jpeg\n'.encode())
        for k in range(FPS * LOOP):
            fr = Image.new('RGB', (W, H), (90, 90, 90))
            im = src.rotate(ROLL * np.sin(2 * np.pi * k / FPS / PER), resample=Image.BICUBIC, fillcolor=(90, 90, 90))   # counter-clockwise in the image
            fr.paste(im, ((W - im.width) // 2, (H - im.height) // 2))
            y, u, v = fr.convert('YCbCr').split()
            f.write(b'FRAME\n' + y.tobytes() + u.resize((W // 2, H // 2), Image.BOX).tobytes() + v.resize((W // 2, H // 2), Image.BOX).tobytes())

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + Y4M])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
    ctx.add_init_script("localStorage.setItem('eddy-lang', 'en'); localStorage.setItem('rec:eddy-speed', 'off'); window.EDDY_INK_TEST = 1;")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
    pg.on('console', lambda m: errs.append(m.text[:300]) if m.type == 'error' and not m.text.startswith('INFO:') else None)   # MediaPipe logs INFO lines as errors
    pg.goto(URL); pg.wait_for_timeout(1500)
    for _ in range(10): pg.evaluate(DIS); pg.wait_for_timeout(200)
    pg.click('#recp .go'); pg.wait_for_timeout(300)
    cam = pg.locator('#recp .devs .dv').last
    assert cam.inner_text() == 'Camera', cam.inner_text()
    cam.click()
    try: pg.wait_for_function("/\\d+ Hz/.test(document.querySelector('#recp .devs div:last-child .st').textContent)", timeout=60000)
    except Exception: sys.exit(f"camera never ran: {pg.inner_text('#recp')!r} {errs[:5]}")
    pg.wait_for_timeout(DUR * 1000)
    pg.locator('#recp .devs .vw').last.click(); pg.wait_for_timeout(1500)
    pg.screenshot(path=OUT[:-4] + '_view.png')
    pg.click('#facev .cal'); pg.wait_for_timeout(300)
    pg.screenshot(path=OUT[:-4] + '_card.png')
    pg.click('#gazec .go'); pg.wait_for_timeout(200); pg.click('#gazec .go')
    pg.wait_for_timeout(5000); pg.screenshot(path=OUT[:-4] + '_dots.png')
    pg.wait_for_function("!document.querySelector('#gazec .card').hidden", timeout=30000); pg.wait_for_timeout(300)
    pg.screenshot(path=OUT[:-4] + '_result.png')
    pg.click('#gazec .sh'); pg.click('#gazec .no'); pg.wait_for_timeout(3000)
    panel = pg.inner_text('#recp')
    with pg.expect_download() as dl: pg.click('#recp .go')
    dl.value.save_as(OUT)
    b.close()

print('page errors:', errs[:5])
print('panel:', panel.replace('\n', ' | '))
st, _ = pyxdf.load_xdf(OUT, synchronize_clocks=False, dejitter_timestamps=False)
S = {x['info']['name'][0]: x for x in st}
print('streams:', {k: len(v['time_stamps']) for k, v in S.items()})
F = S['Face']; t, X = F['time_stamps'], F['time_series']; lab = [c['label'][0] for c in F['info']['desc'][0]['channels'][0]['channel']]
c = lambda n: X[:, lab.index(n)]
d = np.diff(t); print(f'Face: {len(t)} frames, {len(t) / (t[-1] - t[0]):.1f} Hz, steps {d.min() * 1000:.0f} to {d.max() * 1000:.0f} ms, latency {np.median(c("latency")):.0f} ms median')
assert (d > 0).all(), 'face timestamps not increasing'
found = c('face').mean(); print(f'face found in {found:.1%} of frames'); assert found > .9
# roll against a 4 s sine: the phase is unknown (the file loops from wherever Chrome started it), so fit sin and cos
ok = c('face') == 1; r = c('roll')[ok]; tt = t[ok]
A = np.c_[np.sin(2 * np.pi * tt / PER), np.cos(2 * np.pi * tt / PER), np.ones_like(tt)]; w = np.linalg.lstsq(A, r, rcond=None)[0]
amp = np.hypot(w[0], w[1]); r2 = 1 - np.var(r - A @ w) / np.var(r)
print(f'roll: amplitude {amp:.1f}° (true {ROLL}), R² {r2:.2f}, mean {w[2]:.1f}°; yaw sd {c("yaw")[ok].std():.1f}°, pitch sd {c("pitch")[ok].std():.1f}°')
assert abs(amp - ROLL) < 4 and r2 > .8
# sign: frames where the image turned counter-clockwise (head toward the subject's right shoulder) are found by the eye line's slope
eyeL = np.c_[c('irisL_x'), c('irisL_y')][ok]; eyeR = np.c_[c('irisR_x'), c('irisR_y')][ok]
slope = np.degrees(np.arctan2((eyeR[:, 1] - eyeL[:, 1]) * H, (eyeL[:, 0] - eyeR[:, 0]) * W))   # image ccw turns the line from the subject's right eye (image left) upward
print(f'roll vs eye-line angle: corr {np.corrcoef(r, slope)[0, 1]:+.2f} (+: roll > 0 = head tilted toward the subject\'s right shoulder)')
for k in ['eyeR_open', 'eyeL_open', 'eyeR_u', 'eyeR_v', 'head_z']: print(f'  {k} {np.median(c(k)[ok]):.3f}')
ev = [json.loads(e[0]) for e in S['EddyEvents']['time_series']]; ty = [e['type'] for e in ev]
print('events:', [x for x in ty if x.startswith(('camera', 'calib'))])
assert ty.count('calib_point') == 9 and 'calib_result' in ty and 'camera_on' in ty
res = next(e for e in ev if e['type'] == 'calib_result'); print('calib_result:', {k: res[k] for k in res if k not in ('model', 'check')})
if res['ok']: g = S['Gaze']; print(f"Gaze: {len(g['time_stamps'])} samples, valid {g['time_series'][:, 2].mean():.0%}")
assert not errs, errs
print('ok')
