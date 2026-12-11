# Rec session files

A session file is JSON that the recording page loads with "Load session" in the panel. It lists the blocks of an experiment: rests, levels with their heartbeat glow condition, questionnaires. The page checks the file on loading and lists every problem in one line each. Code: `src/rec/session.js`, `src/rec/pulse.js`; test: `tools/rec/test_session.py`.

## Example

```json
{
  "name": "Heartbeat glow pilot",
  "devices": { "polar": "required", "muse": "optional", "camera": "off" },
  "orders": [[0, 1, 2, 3, 4], [0, 3, 2, 1, 4]],
  "blocks": [
    { "name": "rest", "rest": 120, "text": { "en": "Sit still and look at the cross.", "de": "Sitz still und schau auf das Kreuz." } },
    { "name": "sync", "levels": ["p-river"], "pulse": { "mode": "real" }, "time_limit": 180, "ask": "after", "tags": { "sync": true } },
    { "name": "late", "levels": ["p-river"], "pulse": { "mode": "delayed", "delay_ms": 300 }, "time_limit": 180, "ask": "after" },
    { "name": "fixed", "levels": ["p-river"], "pulse": { "mode": "fixed", "bpm": 70 }, "time_limit": 180, "ask": "after" },
    { "name": "end", "ask": "end" }
  ],
  "questionnaires": {
    "after": [
      { "type": "affect_grid" },
      { "type": "rating", "id": "sync", "text": "Did the ink beat with your heart?", "steps": 7, "low": "not at all", "high": "exactly" }
    ],
    "end": [
      { "type": "choice", "id": "which", "text": "Which level felt most like your heartbeat?", "options": ["first", "second", "third"] },
      { "type": "text", "id": "note", "text": "Anything else?" }
    ]
  },
  "end": "Thank you."
}
```

## Fields

- `name`: shown on the start card and in the panel.
- `record` (default true): starts the recording when the session starts and saves the XDF at its end. `false` leaves recording to the panel.
- `participant` (optional): prefills the participant field; the demo sets `demo`.
- `devices`: `polar`, `muse`, `camera`, each `required`, `optional` or `off`. Start stays disabled until the participant field is filled in and every required device is on. The device panel stays usable above the start card.
- `orders`: block orders, counted from 0. Participant number n (its digits, "P07" is 7) gets order (n − 1) mod the number of orders. Without `orders` the blocks run in file order.
- `blocks`, each with:
  - `rest`: seconds of a fixation cross, after a card with `text` and a Start button. It comes before the block's levels.
  - `levels`: Lab level names (`p-river`) or titles.
  - `pulse`: `off` (default), `real` ("in sync", `delay_ms` after the R wave, default 250: heartbeat-detection studies find a stimulus 200 to 300 ms after R felt as simultaneous), `delayed` (`delay_ms`, default 550) or `fixed` (`bpm`; without it, the participant's median rate over the last 10 beats when the level starts). Optional `gain` (.5), `rise_ms` (60), `fall_ms` (160), `lead_ms` (see below).
  - `time_limit`: seconds of level time, counted down under the level title (amber in the last 30 s). The level ends there even if unsolved. A solved level ends when the player presses "next".
  - `ask`: a questionnaire id, asked after each level of the block, or on its own in a block without levels.
  - `tags`: any object, copied into the block's events.
- `questionnaires`: id to a list of items. Every item may have `text`. Each type except `affect_grid` needs an `id`, the key of its answer:
  - `affect_grid`: a 9 × 9 grid (Russell's affect grid), answer `{valence, arousal}`, each 1 to 9. It has a default instruction and its answer key is `affect`.
  - `rating`: `steps` (7) buttons with `low`/`high` labels, answer 1 to steps.
  - `scale`: a slider from `min` (0) to `max` (100) in `step` (1) with `low`/`high` labels, for NASA-TLX style items. The value shows once moved; the item counts as answered only then.
  - `choice`: `options`, answer 1 to the number of options.
  - `text`: free text, optional. Other items are required unless `"required": false`.
- `end`: the text of the end card.

Any text in the file can be a string or `{"en": …, "de": …}`; the page's language picks one.

## Demo session

"Demo session" in the panel loads a built-in session (`src/rec/demo.js`) that shows every item type: a 20 s rest, Garden in sync, Locks with a 4 min limit and delayed glow, Locks untimed with a fixed rate, then an end questionnaire. After Garden: affect grid, valence/arousal/dominance on 9 points (SAM-like, words instead of the manikins), three flow items, the sync rating. After each Locks: affect grid, raw NASA-TLX on 0 to 100 sliders, the sync rating. The flow items are own wording for illustration, not a validated scale. All devices are optional.

The two Rec levels (`src/rec/levels.js`, chapter "Rec", only on the recording page) are landscape, 32 × 20, for a 16:10 screen. Garden is calm: four sources, four rings, one slow sweeping pump. Locks is hard: four chambers, each opened by the previous chamber's ring; the third is in fog until ink reaches its lamp, and its gold is heavy. The bot solves Locks in about 216 s with staged tool moves.

## Events (stream EddyEvents)

`session_start` (with the whole file), `session_step` per rest, level or questionnaire, `rest_start`/`rest_end`, `pulse_mode`, `level_over` (`why`: time, next or skip; `solved`; `t` level seconds), `questionnaire_shown`, `questionnaire` (`answers`, `rt_ms` per item from showing), `session_end`, or `session_stop` when the experimenter stops it. An unfinished session can be resumed after a reload from the step it was on.

## Heartbeat glow (stream InkPulse)

Each pulse brightens the ink and its glow, display only: water and ink are the same in every condition, so conditions differ only in when the picture pulses. The brightness rises over `rise_ms` (raised cosine) to 1 + `gain` and falls back over `fall_ms` (cosine), 220 ms in all with the defaults. It works in every level.

The envelope is anchored at the target time and sampled at each frame's expected screen time. `lead` is the time from a frame's start to the screen, assumed 1.5 frame intervals until the photodiode measurement replaces it with `lead_ms`. InkPulse has one sample per pulse, stamped with its onset on screen. Its channels are mode, delay (ms after the R wave), gain and lead. The "Photodiode square" in the panel turns a 48 px square at the bottom right white from each onset to the end of the fall.

The panel's ms field changes the delay at any time; a session sets it per block, so sync and delay can alternate between levels. "Simulated devices" (or `?demo` in the address) replaces Bluetooth with the simulated H10 and Muse, for demos without sensors.

With the simulated H10, both modes wait for the detected beat, so onsets land the detector's lag after R + delay: 10 to 12 ms in the simulator, from its radio delay. A delay shorter than the lag would use the predicted beat instead. The photodiode session (S5) measures the real offsets.
