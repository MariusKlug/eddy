# Eddy Rec: plan

A recording page for the psychophysiology course and for anyone with a webcam, a Polar H10 or a Muse.
Everything runs in the page (Chrome or Edge): devices, processing, live views, recording. Without any
device the camera alone works. A Python relay is needed only to pass the streams to LSL.

## Shape

- Branch `rec` off `dev`. Build target `src/rec/index.html` from `build4.py`; on the site `/eddy/rec/`
  and `/eddy/rec/dev/`, saves under `rec:` / `recdev:`. The Lab and game builds get no recording code.
- Recording code in its own files under `src/rec/` (devices, processing, views, recorder, XDF), not in
  `v4.js`. The engine only calls `REC.ev(type, data)` and `REC.frame(t)` at its event sites; in other
  builds `REC` is a no-op, checked with an `eq` run (bit-exact).
- One clock: `performance.now()` in seconds. Device time is mapped onto it (below).
- Recording is saved in chunks to IndexedDB every 2 s, so a crash loses at most 2 s; "Save" assembles
  the XDF. Nothing is uploaded.
- Libraries: MediaPipe tasks-vision from a pinned CDN version. Polar and Muse parsing written here
  (packet formats from web-biosignal-console, MIT, and muse-jsx), no RxJS.

## Streams

| Stream | Type | Rate | Channels | Source |
|---|---|---|---|---|
| PolarECG | ECG | 130 | ECG (µV) | H10 PMD |
| PolarACC | Accelerometer | 200 | x, y, z (mg) | H10 PMD |
| PolarHR | HR | irregular | HR, RR (ms) | H10 heart rate service |
| MuseEEG | EEG | 256 | TP9, AF7, AF8, TP10, AUX | Muse |
| MusePPG | PPG | 64 | ambient, IR, red | Muse |
| MuseACC | Accelerometer | 52 | x, y, z | Muse |
| Face | Face | camera rate | 52 blendshapes, head pose, iris, eyelid | MediaPipe |
| Gaze | Gaze | camera rate | x, y (px), valid | calibration |
| Beats | Beats | irregular | ibi, flag, breath, use, then the next two intervals by each model: nv1, nv2, ar1, ar2, rsa1, rsa2, acc1, acc2 (ms) | processing |
| HRV | HRV | 1 | hr, hr10, strap, rmssd, sdnn, pnn50, score, sd1, sd2, lf, hf, lfhf | processing |
| ChestEMG | EMG | 10 | mean \|ECG above 40 Hz\|, R waves gated or interpolated (µV) | processing |
| Breathing | Respiration | 10 | level, slope (SD), rate (per min), moving, from the strap's tilt | processing |
| EEGBands | EEG | 4 | delta to gamma per channel | processing |
| EEGRatios | EEG | 4 | engagement, engagement_gamma, inv_workload, inv_workload_gamma, channels, segments | processing |
| EEGClean | EEG | 256 | filtered, frontal, camera and wavelet versions of the four channels, eye flag; 1.125 s behind, stamped with the raw times | processing |
| InkPulse | Markers | irregular | mode, delay, gain, lead, from (detected beat or which model's prediction) | engine |
| Game | Game | frame rate | ring fills, power, ink-weighted water speed, screen brightness | engine |
| Events | Markers | irregular | JSON events (vocabulary below) | engine, UI |

Names and units follow the ixr-flow / PolarBand layout where they overlap.

**Device time:** H10 frames carry a device timestamp for their last sample; Muse packets carry a
sequence index. Offset to page time = lower envelope of (arrival − device time) over a sliding window,
with drift fitted. Arrival jitter then drops out.

**Events:** level header (JSON: id, tags, conditions, board), level start / end, tool placed / moved /
removed, gate open / close, ring filled / lost, mix right / wrong, fail, retry, pause, questionnaire
shown / answered, calibration point shown, recording start / stop (with every view's settings), params
(one live-view setting changed: view, key, value). Stamped with the frame that draws
them.

## Phases

`[M]` needs Marius; everything else is tested here (headless Chrome on the real GPU, pyxdf in `.venv`).

**0. Skeleton**
- `rec` build target, page shell, `REC` hooks in the engine, `eq` run unchanged.
- Recorder: stream registry, IndexedDB chunks, XDF writer. Test: write, read back with pyxdf,
  compare samples and timestamps exactly.
- Game streams and events (ring fill, power, ink-weighted speed, brightness via async GPU readback).
  Test: bot plays a level with real swipes and tools; events and streams checked in the XDF.

**1. Camera**
- MediaPipe face landmarker in a worker, live view (face mesh, blendshape bars, blink, head pose).
  Test: Chrome's fake camera fed with a face video.
- 5-point calibration plus validation points, accuracy shown in degrees (distance from iris size,
  screen size from one card measurement). Test: the fit with synthetic data of known error.
- `[M]` S1: a 1-minute webcam clip of your face (looking around, blinking, smiling) as test video.
  Needed for this phase.
- `[M]` S4: try the calibration yourself.

**2. Heart and brain, without the devices**
- H10: PMD parser (ECG + ACC, started in turn), heart rate service, device-time mapping.
- Muse: EEG / PPG / ACC parser, sequence gaps, contact quality, band power.
- A simulated device in the test build feeding real packet bytes with realistic timing (ECG frame every
  0.56 s, jitter), so the connection flow and parsers run headless.
- Live R-peak detection (causal Pan-Tompkins), IBI series, beat prediction (AR model on the last ~30
  IBIs, refit per beat, as many beats ahead as needed to reach the future). Live view: ECG with peaks,
  IBIs, predictions, error histogram for 1 and 2 beats ahead.
  Test: synthetic ECG with known beats, including odd/even alternation and breathing (RSA).

**3. Real devices**
- `[M]` S2: connect the H10 on your laptop and record 5 min. The page also saves the raw packets;
  they become the replay test data from then on.
- `[M]` S3: the same with the Muse S, then both together for 10 min (gaps counted).

**4. LSL relay**
- `tools/rec/eddy_lsl.py` (pylsl, websockets): an outlet per stream the page announces, page time
  mapped to the LSL clock by a ping every 2 s, optional serving of the page. The page shows
  "LSL connected" / "LSL not connected". Test: a pylsl inlet compares with the XDF.
- `[M]` S5 (lab): LabRecorder with the LiveAmp: photodiode for display latency, reference ECG
  against the H10.

**5. Session and feedback**
- Session config file: level sequence, blocks, conditions, questionnaires, required devices.
- Questionnaires after levels, affect grid.
- Heartbeat glow: the ink brightens 250 ms after R ("in sync", tunable per block; 60 ms rise, 160 ms fall), display only; conditions real, delayed, fixed rate, off.
- `[M]` S5 also measures the pulse timing.

**6. Levels**
- Tinkering levels for mouse play, graded load, rest baselines. Bot-checked.
- `[M]` S6: play them.

Later: student editor (JSON files with a check and preview page).
