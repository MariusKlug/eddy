# A whole session from a file with the simulated H10: rest, three heartbeat-ink conditions with time limits, questionnaires, the XDF.
# Pulses are checked against the simulator's true R waves; a pulse's ink over its beat interval must equal plain flow.
# usage: .venv/Scripts/python.exe tools/rec/test_session.py [seconds per level]
import os, sys, json, numpy as np, pyxdf
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
URL = 'file:///' + ROOT.replace('\\', '/') + '/src/rec/index.html'
OUT = os.path.join(ROOT, 'tools', 'bot_out')
LIM = int(sys.argv[1]) if len(sys.argv) > 1 else 25
DIS = "document.querySelectorAll('button').forEach(x => { if (x.offsetParent && !x.closest('#recp,#sessq') && /^(Got it|OK|Skip|Continue|Close)/.test(x.textContent.trim())) x.click(); })"
CFG = {'name': 'Test session', 'devices': {'polar': 'required', 'camera': 'off'}, 'orders': [[0, 1, 2, 3, 4], [0, 3, 2, 1, 4]],
       'blocks': [{'name': 'rest', 'rest': 3},
                  {'name': 'beat', 'levels': ['p-river'], 'pulse': {'mode': 'real'}, 'time_limit': LIM, 'ask': 'after', 'tags': {'sync': True}},
                  {'name': 'late', 'levels': ['p-river'], 'pulse': {'mode': 'delayed'}, 'time_limit': LIM, 'ask': 'after'},
                  {'name': 'fixed', 'levels': ['p-river'], 'pulse': {'mode': 'fixed', 'bpm': 75}, 'time_limit': LIM, 'ask': 'after'},
                  {'name': 'end', 'ask': 'end'}],
       'questionnaires': {'after': [{'type': 'affect_grid'}, {'type': 'rating', 'id': 'sync', 'text': 'Did the ink beat with your heart?', 'steps': 7, 'low': 'not at all', 'high': 'exactly'}],
                          'end': [{'type': 'choice', 'id': 'which', 'text': 'Which level felt most like your heartbeat?', 'options': ['first', 'second', 'third']}, {'type': 'text', 'id': 'note', 'text': 'Anything else?'}]},
       'end': 'Thank you.'}
bad = dict(CFG, blocks=CFG['blocks'] + [{'levels': ['nope']}])
for n, c in [('rec_session.json', CFG), ('rec_session_bad.json', bad)]: json.dump(c, open(os.path.join(OUT, n), 'w'))

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, accept_downloads=True)
    ctx.add_init_script("localStorage.setItem('eddy-lang', 'en'); localStorage.setItem('rec:eddy-speed', 'off'); window.EDDY_INK_TEST = 1; window.EDDY_SIM = 1; window.__pulseLog = [];")
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: (errs.append(str(e)[:300]), print('page error:', str(e)[:300])))
    pg.on('console', lambda m: (errs.append(m.text[:300]), print('console error:', m.text[:300])) if m.type == 'error' else None)
    pg.goto(URL); pg.wait_for_timeout(1500)
    for _ in range(10): pg.evaluate(DIS); pg.wait_for_timeout(200)
    fi = pg.locator('#recp input[type=file]')
    fi.set_input_files(os.path.join(OUT, 'rec_session_bad.json')); pg.wait_for_timeout(300)
    bad_err = pg.inner_text('#recp .err'); print('bad file:', bad_err)
    fi.set_input_files(os.path.join(OUT, 'rec_session.json')); pg.wait_for_timeout(300)
    pg.locator('#recp button', has_text='Start').click(); pg.wait_for_timeout(300)
    pg.fill('#sessq .pid', 'P02'); pg.wait_for_timeout(600)
    blocked = pg.is_disabled('#sessq .go')   # the H10 is required and not on yet
    pg.locator('#recp .devs .dv').nth(0).click()
    pg.wait_for_function("!document.querySelector('#sessq .go').disabled", timeout=10000)
    pg.screenshot(path=os.path.join(OUT, 'rec_sess_start.png'))
    pg.click('#sessq .go'); pg.wait_for_timeout(500)
    pg.click('#sessq .go'); pg.wait_for_timeout(500)   # the rest's start
    pg.screenshot(path=os.path.join(OUT, 'rec_sess_rest.png'))
    pg.wait_for_timeout(3000)
    for lv in range(3):
        pg.wait_for_timeout(1200)
        for _ in range(6):
            pg.evaluate(DIS)
            if pg.is_visible('#parcard'): pg.click('#parcard')
            pg.wait_for_timeout(300)
        pg.wait_for_timeout(LIM * 500)
        pg.wait_for_function('(l => l.length && l[l.length - 1][1] > .45)(window.__pulseLog)', polling='raf')
        pg.screenshot(path=os.path.join(OUT, f'rec_sess_level{lv}_peak.png'))
        pg.wait_for_function('(l => l.length && l[l.length - 1][1] == 0)(window.__pulseLog)', polling='raf')
        pg.screenshot(path=os.path.join(OUT, f'rec_sess_level{lv}.png'))
        pg.wait_for_selector('#sessq .ag', timeout=(LIM + 20) * 1000)
        if lv == 0: pg.screenshot(path=os.path.join(OUT, 'rec_sess_ask.png'))
        pg.click('#sessq .ag .g button:nth-child(12)'); pg.click('#sessq .sc button[data-v="5"]')
        pg.click('#sessq .go')
    pg.wait_for_selector('#sessq textarea')
    held = pg.is_disabled('#sessq .go')   # the choice is required, the text is not
    pg.click('#sessq .sc button[data-v="2"]'); pg.fill('#sessq textarea', 'fine')
    with pg.expect_download() as dl: pg.click('#sessq .go')
    xdf = os.path.join(OUT, 'rec_session.xdf'); dl.value.save_as(xdf)
    truth = np.array(pg.evaluate('SIM.truth()')); log = np.array(pg.evaluate('window.__pulseLog'))
    pg.screenshot(path=os.path.join(OUT, 'rec_sess_end.png'))
    b.close()

errs = [e for e in errs if 'INFO:' not in e]
ok = not errs and 'no level "nope"' in bad_err and blocked and held
print('page errors:', errs[:5], '| start blocked without H10:', blocked, '| end held without the choice:', held)
st, _ = pyxdf.load_xdf(xdf, synchronize_clocks=False, dejitter_timestamps=False)
S = {x['info']['name'][0]: x for x in st}
E = [(t, json.loads(v[0])) for t, v in zip(S['EddyEvents']['time_stamps'], S['EddyEvents']['time_series'])]
ty = [e['type'] for _, e in E if e['type'] in ('session_start', 'session_step', 'rest_start', 'rest_end', 'level_over', 'questionnaire', 'session_end')]
print('events:', ' '.join(ty))
want = ['session_start', 'session_step', 'rest_start', 'rest_end'] + ['session_step', 'level_over', 'questionnaire'] * 3 + ['session_step', 'questionnaire', 'session_end']
ok = ok and ty == want
start = next(e for _, e in E if e['type'] == 'session_start'); ok = ok and start['order'] == [0, 3, 2, 1, 4]
order = [e['block'] for _, e in E if e['type'] == 'session_step']; print('blocks in order:', order)
overs = [e for _, e in E if e['type'] == 'level_over']; print('level_over:', [(e['why'], e['t']) for e in overs])
ok = ok and all(e['why'] == 'time' and LIM <= e['t'] < LIM + .5 for e in overs)
qs = [e for _, e in E if e['type'] == 'questionnaire']; print('answers:', [e['answers'] for e in qs])
ok = ok and qs[0]['answers'] == {'affect': {'valence': 3, 'arousal': 8}, 'sync': 5} and qs[-1]['answers'] == {'which': 2, 'note': 'fine'}

# the detector's lag: delayed pulses sit on detected beats, so they carry it (the simulator's radio delay floor; S5 measures the real one)
bt = S['Beats']['time_stamps']; lag = np.array([x - truth[np.argmin(abs(truth - x))] for x in bt]) * 1000
print(f'detected beats vs true R: {lag.mean():+.1f} ± {lag.std():.1f} ms')

# pulses per condition, against the true R waves
steps = [(t, e) for t, e in E if e['type'] in ('session_step', 'level_over')]
pt, pv = S['InkPulse']['time_stamps'], S['InkPulse']['time_series']
spans = [(steps[i][0], steps[i + 1][0], steps[i][1]['block']) for i in range(len(steps) - 1) if steps[i][1]['type'] == 'session_step' and steps[i + 1][1]['type'] == 'level_over']
for t0, t1, name in spans:
    k = (pt > t0) & (pt < t1); t = pt[k]; v = pv[k]
    if not len(t): print(f'{name}: no pulses'); ok = False; continue
    near = np.array([truth[np.argmin(abs(truth - x))] for x in t])
    prev = np.array([truth[truth <= x - .15][-1] if (truth <= x - .15).any() else np.nan for x in t])
    # each pulse: up to its gain near the peak (60 ms in, frames 17 ms apart), back to 0 after 220 ms and until the next
    pk = np.array([log[(log[:, 0] >= x) & (log[:, 0] < x + .22), 1].max(initial=0) for x in t[:-1]])
    gap = np.array([log[(log[:, 0] >= x + .23) & (log[:, 0] < y - .01), 1].max(initial=0) for x, y in zip(t[:-1], t[1:])])
    shape = pk.min() > .4 and pk.max() <= .5 and gap.max() == 0   # a dropped frame at the peak shows .43
    if name in ('beat', 'late'):   # in sync R + 250, delayed R + 550 (the defaults). A pulse on a detected beat carries its lag; both also
        # fire from a prediction when the beat's ECG packet arrives after the pulse is due, and only early predictions get there first
        e = (t - prev) * 1000 - v[:, 1]; bt = S['Beats']['time_stamps']; det = np.array([abs(bt - (x - d / 1000)).min() < .02 for x, d in zip(t, v[:, 1])])
        good = abs(np.nanmean(e[det]) - lag.mean()) < 8 and np.nanstd(e) < 30 and abs(v[0, 1] - (250 if name == 'beat' else 550)) < 1
        print(f'{name}: {(~det).sum()} of {len(t)} pulses from predictions')
    else: e = np.diff(t) * 1000 - 800; good = abs(e.mean()) < 3 and e.std() < 12
    good = good and shape and len(t) > (t1 - t0 - 3) / 1.0
    ok = ok and good
    print(f'{name}: {len(t)} pulses in {t1 - t0:.1f} s, error {e.mean():+.1f} ± {np.nanstd(e):.1f} ms (fixed: interval - 800), delay channel {np.nanmean(v[:, 1]):.0f} ms, gain {v[:, 2].mean():.2f}, peak glow {pk.min():.2f} to {pk.max():.2f}, glow between pulses {gap.max():.2f}', '' if good else 'FAIL')
print('ok' if ok else 'FAIL')
