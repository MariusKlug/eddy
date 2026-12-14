# Headless check of the device path with the simulated H10 and Muse (src/rec/sim.js): connect through the page's buttons,
# record a minute with one dropout, read the XDF back and compare with the simulator's truth.
# usage: .venv/Scripts/python.exe tools/rec/test_ble.py [seconds]
import os, sys, json, numpy as np, pyxdf
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file:///' + ROOT.replace('\\', '/') + '/src/rec/index.html'
OUT = os.path.join(ROOT, 'tools', 'bot_out', 'rec_ble.xdf')
DUR = int(sys.argv[1]) if len(sys.argv) > 1 else 60
DIS = "document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); })"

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
    dv = pg.locator('#recp .devs .dv')
    dv.nth(0).click(); dv.nth(1).click()
    pg.wait_for_function("document.querySelectorAll('#recp .devs .vw:not([hidden])').length === 2", timeout=10000)
    pg.wait_for_timeout(DUR * 400)
    pg.evaluate('SIM.drop("h10")'); pg.wait_for_timeout(600)
    lost_text = pg.inner_text('#recp .devs')
    pg.wait_for_function("!document.querySelectorAll('#recp .devs .vw')[0].hidden", timeout=15000)
    pg.wait_for_timeout(DUR * 600 - 13000)
    pg.select_option('#recp select', 'real'); pg.wait_for_timeout(10000)   # the glow on, so the Detector tab shows its onsets
    for k, v in enumerate(['heartv', 'brainv']):   # every tab of both live views
        pg.locator('#recp .devs .vw').nth(k).click()
        for i in range(pg.locator(f'#{v} button:not(.x)').count()):
            pg.locator(f'#{v} button:not(.x)').nth(i).click(); pg.wait_for_timeout(800); pg.screenshot(path=OUT[:-4] + f'_{v}{i}.png')
        pg.click(f'#{v} .x')
    panel = pg.inner_text('#recp')
    with pg.expect_download() as dl: pg.click('#recp .go')
    dl.value.save_as(OUT)
    truth = np.array(pg.evaluate('SIM.truth()')); sent = pg.evaluate('SIM.muse'); blinks = np.array(pg.evaluate('SIM.blinks'))
    b.close()

print('page errors:', errs[:5])
print('panel:', panel.replace('\n', ' | '))
print('during the dropout:', lost_text.replace('\n', ' | '))
st, _ = pyxdf.load_xdf(OUT, synchronize_clocks=False, dejitter_timestamps=False)
S = {x['info']['name'][0]: x for x in st}
lab = lambda k: [c['label'][0] for c in S[k]['info']['desc'][0]['channels'][0]['channel']]
print('streams:', {k: len(v['time_stamps']) for k, v in S.items()})
for k in ['PolarECG', 'PolarACC', 'MuseEEG', 'MuseACC']:
    t = S[k]['time_stamps']; d = np.diff(t)
    print(f'{k}: {len(t) / (t[-1] - t[0]):.2f} Hz, steps {d.min() * 1000:.2f} to {d.max() * 1000:.1f} ms')
    assert (d > 0).all(), k + ' timestamps not increasing'

# beats against the simulator's R waves (page time)
bt, bv = S['Beats']['time_stamps'], S['Beats']['time_series']
tr = truth[(truth > bt[0] - .05) & (truth < bt[-1] + .05)]
m = np.array([tr[np.argmin(abs(tr - t))] for t in bt]); e = bt - m
hit = abs(e) < .075; late = hit & (bt > bt[0] + 10)   # the clock estimate settles in the first seconds
print(f'beats: {hit.sum()} matched of {len(bt)} found, {len(tr)} true; timing {e[hit].mean() * 1000:.1f} ± {e[hit].std() * 1000:.2f} ms, max {abs(e[hit]).max() * 1000:.1f};'
      f' after 10 s {e[late].mean() * 1000:.1f} ± {e[late].std() * 1000:.2f} ms, max {abs(e[late]).max() * 1000:.1f} (radio delay floor 8 ms + frame tick)')
print('error by 5 s window (ms):', ' '.join(f'{1000 * e[hit & (bt - bt[0] >= w) & (bt - bt[0] < w + 5)].mean():.0f}' for w in range(0, int(bt[-1] - bt[0]), 5)))
bl = lab('Beats'); ok = bv[:, bl.index('flag')] == 0; ok2 = ok & np.r_[ok[1:], False]; nxt = np.r_[bv[1:, 0], np.nan]
print(f'clean beats {ok.mean():.0%}; next interval rms (ms):', {m: round(float(np.sqrt(np.nanmean((bv[:, bl.index(m + "1")] - nxt)[ok2] ** 2))), 1) for m in ('nv', 'ar', 'rsa', 'acc')},
      'glow follows', np.bincount(bv[ok, bl.index('use')].astype(int), minlength=4))
assert hit.mean() > .98 and abs(e[late]).max() < .025 and e[late].std() < .003
assert np.nanmax(bv[:, 0]) < 1500, 'an interval across the dropout counted as a beat'

# heart rate service RR against true intervals
rr = S['PolarHR']['time_series'][:, 1]; rr = rr[~np.isnan(rr)]; ti = np.diff(truth) * 1000
print(f'PolarHR: {len(rr)} RR, median {np.median(rr):.0f} ms (true {np.median(ti):.0f})')

# Muse: packets lost on purpose, alpha on top
eeg = S['MuseEEG']['time_series']; nan_rows = np.isnan(eeg[:, 2]).sum()
ev = [json.loads(x[0]) for x in S['EddyEvents']['time_series']]; types = [x['type'] for x in ev]
print('device events:', [x for x in types if x.startswith('device')])
gaps = (np.diff(S['MuseEEG']['time_stamps']) > .03).sum()
print(f"Muse: whole packets dropped {sent['lostWhole']}, gaps in MuseEEG {gaps}; one channel dropped {sent['lostOne']}, rows with AF8 missing {nan_rows} (12 each)")
ppg = S['MusePPG']['time_series']; print(f"MusePPG: {len(ppg)} samples, channel means {ppg.mean(0).round(-2)}")
assert gaps == sent['lostWhole'] and len(ppg) > 50 * DUR and not np.isnan(ppg).any()
bands = S['EEGBands']['time_series']; mean = dict(zip(lab('EEGBands'), bands[4:].mean(0))); print('TP9 bands (log10):', {k[4:]: round(v, 2) for k, v in mean.items() if k.startswith('TP9')})
ra = S['EEGRatios']['time_series']; print('EEGRatios, mean of the last half:', dict(zip(lab('EEGRatios'), ra[len(ra) // 2:].mean(0).round(4))))
assert np.isfinite(ra[len(ra) // 2:]).all()
# eye cleaning against the simulator's blinks ([start, duration, µV] in page time)
ct, cv = S['EEGClean']['time_stamps'], S['EEGClean']['time_series']; cl = lab('EEGClean'); fl = cv[:, cl.index('eye flag')] > 0
bk = blinks[(blinks[:, 0] > ct[0] + 2) & (blinks[:, 0] + blinks[:, 1] < ct[-1])]
inb = np.zeros(len(ct), bool)
for s, d, a in bk: inb |= (ct > s) & (ct < s + d)
peak = [fl[np.argmin(abs(ct - s - d / 2))] for s, d, a in bk]
print(f'EEGClean: {len(ct) / (ct[-1] - ct[0]):.1f} Hz; {np.mean(peak):.0%} of {len(bk)} blinks flagged at their peak, {fl.mean():.0%} of the time flagged (blinks {inb.mean():.0%}; the rest saccades and head bouts)')
V = (cv[:, cl.index('AF7')] + cv[:, cl.index('AF8')]) / 2
print('  missed blinks [duration s, µV, filtered peak, nearest flag s]:', [[round(float(d), 2), round(a), round(float(V[(ct > s) & (ct < s + d)].max())), round(float(np.min(abs(ct[fl] - s - d / 2))), 2)] for (s, d, a), p in zip(bk, peak) if not p])
print('  AF7 rms inside blinks (µV):', {k: round(float(np.sqrt(np.nanmean(cv[inb, cl.index(k)] ** 2))), 1) for k in ('AF7', 'wavelet AF7')},
      ' TP9:', {k: round(float(np.sqrt(np.nanmean(cv[inb, cl.index(k)] ** 2))), 1) for k in ('TP9', 'frontal TP9', 'wavelet TP9')})
assert np.mean(peak) > .9 and np.isnan(cv[:, cl.index('camera TP9')]).all()
hv = S['HRV']['time_series']; hl = [c['label'][0] for c in S['HRV']['info']['desc'][0]['channels'][0]['channel']]
print('HRV at the end:', {k: round(float(v), 2) for k, v in zip(hl, hv[-1])})
assert abs(hv[-1][hl.index('hr10')] - 60 / np.diff(truth[-15:]).mean()) < 3
br = S['Breathing']['time_series']; em = S['ChestEMG']['time_series'][:, 0]
print(f'Breathing: rate at the end {br[-1, 2]:.1f}/min, strap moving {np.nanmean(br[:, 3]):.0%} of the time; ChestEMG {np.nanmedian(em):.1f} µV median, {np.isnan(em).mean():.0%} empty')
assert 8 < br[-1, 2] < 21 and np.isfinite(em[len(em) // 2:]).all()
assert nan_rows == 12 * sent['lostOne'], 'one-channel drops'
assert max(('delta', 'theta', 'alpha', 'beta', 'gamma'), key=lambda k: mean['TP9_' + k]) == 'alpha'
assert 'device_lost' in types and types.count('device_on') == 3
assert not errs, errs
print('ok', OUT)
