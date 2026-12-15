# Rec XDF -> JSON for replay.js: ECG and ACC samples regrouped into the Polar packets they arrived in (arrival = PolarRaw stamp),
# frame times, recorded beats and pulses. usage: .venv/Scripts/python.exe -I tools/rec/replay_prep.py <xdf> <out.json>
import sys, json, numpy as np, pyxdf
st, _ = pyxdf.load_xdf(sys.argv[1], synchronize_clocks=False, dejitter_timestamps=False)
S = {s['info']['name'][0]: s for s in st}
raw = [(t, p[0].split(' ')) for t, p in zip(S['PolarRaw']['time_stamps'], S['PolarRaw']['time_series'])]
def packets(kind, per):
    out = []
    for t, (c, h) in raw:
        if c != 'pmd': continue
        b = bytes.fromhex(h)
        if b[0] != kind: continue
        out.append((t, (len(b) - 10) // per(b[9])))
    return out
ecgP = packets(0, lambda f: 3); accP = packets(2, lambda f: {0: 3, 1: 6, 2: 9}[f])
def group(P, name):
    t = np.asarray(S[name]['time_stamps']); v = np.asarray(S[name]['time_series'], dtype=float)
    n = sum(k for _, k in P); print(name, 'samples', len(t), 'in packets', n)
    assert n == len(t), 'sample count differs from the packets'
    out, i = [], 0
    for a, k in P: out.append([a, t[i:i + k].tolist(), v[i:i + k].tolist()]); i += k
    return out
ecg = group(ecgP, 'PolarECG'); acc = group(accP, 'PolarACC')
lag = np.array([p[0] - p[1][-1] for p in ecg]); print('ECG arrival minus last sample stamp (ms): min %.1f median %.1f p95 %.1f max %.1f' % tuple(np.percentile(lag * 1000, [0, 50, 95, 100])))
B = S['Beats']; P = S['InkPulse']
json.dump({'ecg': ecg, 'acc': acc, 'frames': S['EddyGame']['time_stamps'].tolist(),
           'beats': [[t, *map(float, v)] for t, v in zip(B['time_stamps'], B['time_series'])],
           'pulses': [[t, *map(float, v)] for t, v in zip(P['time_stamps'], P['time_series'])]}, open(sys.argv[2], 'w'))
