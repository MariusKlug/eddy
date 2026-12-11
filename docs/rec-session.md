# Rec session files

A session file is JSON that the recording page loads with "Load session" in the panel. It lists the blocks of an experiment: rests, levels with their heartbeat ink condition, questionnaires. The page checks the file on loading and lists every problem in one line each. Code: `src/rec/session.js`, `src/rec/pulse.js`; test: `tools/rec/test_session.py`.

## Example

```json
{
  "name": "Heartbeat ink pilot",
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
- `devices`: `polar`, `muse`, `camera`, each `required`, `optional` or `off`. Start stays disabled until the participant number is filled in and every required device is on. The device panel stays usable above the start card.
- `orders`: block orders, counted from 0. Participant number n (its digits, "P07" is 7) gets order (n − 1) mod the number of orders. Without `orders` the blocks run in file order.
- `blocks`, each with:
  - `rest`: seconds of a fixation cross, after a card with `text` and a Start button. It comes before the block's levels.
  - `levels`: Lab level names (`p-river`) or titles. The pulse only shows on levels with sources: p-river, p-sorter, p-around, p-paint, p-sediment, p-longway.
  - `pulse`: `off` (default), `real` (on the predicted R wave), `delayed` (`delay_ms` after the detected R wave, default 300) or `fixed` (`bpm`; without it, the participant's median rate over the last 10 beats when the level starts). Optional `dur_ms` (150), `share` (.75), `lead_ms` (see below).
  - `time_limit`: seconds of level time. The level ends there even if unsolved. A solved level ends when the player presses "next".
  - `ask`: a questionnaire id, asked after each level of the block, or on its own in a block without levels.
  - `tags`: any object, copied into the block's events.
- `questionnaires`: id to a list of items. Every item may have `text`. Each type except `affect_grid` needs an `id`, the key of its answer:
  - `affect_grid`: a 9 × 9 grid (Russell's affect grid), answer `{valence, arousal}`, each 1 to 9. It has a default instruction and its answer key is `affect`.
  - `rating`: `steps` (7) buttons with `low`/`high` labels, answer 1 to steps.
  - `choice`: `options`, answer 1 to the number of options.
  - `text`: free text, optional. Other items are required unless `"required": false`.
- `end`: the text of the end card.

Any text in the file can be a string or `{"en": …, "de": …}`; the page's language picks one.

## Events (stream EddyEvents)

`session_start` (with the whole file), `session_step` per rest, level or questionnaire, `rest_start`/`rest_end`, `pulse_mode`, `level_over` (`why`: time, next or skip; `solved`; `t` level seconds), `questionnaire_shown`, `questionnaire` (`answers`, `rt_ms` per item from showing), `session_end`, or `session_stop` when the experimenter stops it. An unfinished session can be resumed after a reload from the step it was on.

## Heartbeat ink (stream InkPulse)

Each beat opens an interval I (the next predicted R minus this one). The pulse carries share s of that interval's ink in its first D ms. During the pulse the sources emit `peak = s·J/D` times their usual ink, then `base = (1 − s)·J/(J − D)` until the next pulse, with J = max(I, 2D). The ink per beat is therefore the same as plain flow in every condition, and the conditions differ only in timing. The test measures a mean ink factor between 0.99 and 1.01.

A pulse starts on the frame expected on screen at the target. `lead` is the time from a frame's start to the screen, assumed 1.5 frame intervals until the photodiode measurement replaces it with `lead_ms`. InkPulse has one sample per pulse, stamped with that expected screen time. Its channels are mode, offset (ms after the R wave it follows), peak, base and lead. The "Photodiode square" in the panel turns a 48 px square at the bottom right white during each pulse.

With the simulated H10 (two runs), on-beat pulses land −1 to +2 ms from the true R wave (SD 11 ms), and delayed pulses 14 to 15 ms after R + 300 (SD 11 to 14 ms). Most of the delayed offset is the detector's own lag, 10 to 11 ms in the simulator because of its radio delay. Delayed mode inherits it because it waits for the detected beat. The photodiode session (S5) measures the real offsets.
