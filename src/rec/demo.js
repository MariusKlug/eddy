// the panel's "Demo session": every questionnaire type, both Rec levels, the locks once timed (format: docs/rec-session.md)
const DEMO_SESSION = (() => {
  const tlx = (id, text, low = 'very low', high = 'very high') => ({ type: 'scale', id: 'tlx_' + id, text, min: 0, max: 100, step: 5, low, high });
  const sam = (id, text, low, high) => ({ type: 'rating', id: 'sam_' + id, text, steps: 9, low, high });
  const flow = (id, text) => ({ type: 'rating', id: 'flow_' + id, text, steps: 7, low: 'not at all', high: 'completely' });
  const sync = { type: 'rating', id: 'sync', text: 'Did the glow beat with your heart?', steps: 7, low: 'not at all', high: 'exactly' };
  return {
    name: 'Demo session',
    participant: 'demo',
    devices: { polar: 'optional', muse: 'optional', camera: 'optional' },
    blocks: [
      { name: 'rest', rest: 20 },
      { name: 'garden', levels: ['r-garden'], pulse: 'real', ask: 'calm' },
      { name: 'locks timed', levels: ['r-locks'], pulse: 'delayed', time_limit: 240, ask: 'hard' },
      { name: 'locks', levels: ['r-locks'], pulse: 'fixed', ask: 'hard' },
      { name: 'end', ask: 'end' }],
    questionnaires: {
      calm: [{ type: 'affect_grid' },
        sam('valence', 'How did you feel during the level?', 'unhappy', 'happy'),
        sam('arousal', 'How calm or excited were you?', 'calm', 'excited'),
        sam('dominance', 'How much were you in control?', 'the game controlled me', 'I was in control'),
        flow('absorbed', 'I was fully absorbed in what I was doing.'),
        flow('clear', 'At each moment I knew what to do next.'),
        flow('time', 'I lost track of time.'),
        sync],
      hard: [{ type: 'affect_grid' },
        tlx('mental', 'How mentally demanding was the level?'),
        tlx('physical', 'How physically demanding was the level?'),
        tlx('temporal', 'How hurried or rushed was the pace?'),
        tlx('performance', 'How successful were you at what you were asked to do?', 'perfect', 'failure'),
        tlx('effort', 'How hard did you have to work for that result?'),
        tlx('frustration', 'How insecure, discouraged, irritated, stressed and annoyed were you?'),
        sync],
      end: [{ type: 'choice', id: 'liked', text: 'Which level did you enjoy most?', options: ['Garden', 'Locks with a timer', 'Locks without a timer'] },
        { type: 'text', id: 'note', text: 'Anything else?' }] },
    end: 'Thank you, that was the demo.' };
})();
