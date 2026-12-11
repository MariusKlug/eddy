// the panel's "Demo session": every questionnaire type, both Rec levels, the locks once timed (format: docs/rec-session.md)
const DEMO_SESSION = (() => {
  const VL = { en: 'very low', de: 'sehr niedrig' }, VH = { en: 'very high', de: 'sehr hoch' }, NO = { en: 'not at all', de: 'gar nicht' };
  const tlx = (id, en, de, low = VL, high = VH) => ({ type: 'scale', id: 'tlx_' + id, text: { en, de }, min: 0, max: 100, step: 5, low, high });
  const sam = (id, en, de, low, high) => ({ type: 'rating', id: 'sam_' + id, text: { en, de }, steps: 9, low, high });
  const flow = (id, en, de) => ({ type: 'rating', id: 'flow_' + id, text: { en, de }, steps: 7, low: NO, high: { en: 'completely', de: 'völlig' } });
  const sync = { type: 'rating', id: 'sync', text: { en: 'Did the glow beat with your heart?', de: 'Hat das Leuchten mit deinem Herzen geschlagen?' }, steps: 7, low: NO, high: { en: 'exactly', de: 'genau' } };
  return {
    name: { en: 'Demo session', de: 'Demo-Sitzung' },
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
        sam('valence', 'How did you feel during the level?', 'Wie hast du dich im Level gefühlt?', { en: 'unhappy', de: 'unglücklich' }, { en: 'happy', de: 'glücklich' }),
        sam('arousal', 'How calm or excited were you?', 'Wie ruhig oder aufgeregt warst du?', { en: 'calm', de: 'ruhig' }, { en: 'excited', de: 'aufgeregt' }),
        sam('dominance', 'How much were you in control?', 'Wie sehr hattest du die Kontrolle?', { en: 'the game controlled me', de: 'das Spiel hatte die Kontrolle' }, { en: 'I was in control', de: 'ich hatte die Kontrolle' }),
        flow('absorbed', 'I was fully absorbed in what I was doing.', 'Ich war ganz in das vertieft, was ich tat.'),
        flow('clear', 'At each moment I knew what to do next.', 'Ich wusste in jedem Moment, was als Nächstes zu tun war.'),
        flow('time', 'I lost track of time.', 'Ich habe die Zeit vergessen.'),
        sync],
      hard: [{ type: 'affect_grid' },
        tlx('mental', 'How mentally demanding was the level?', 'Wie geistig anstrengend war das Level?'),
        tlx('physical', 'How physically demanding was the level?', 'Wie körperlich anstrengend war das Level?'),
        tlx('temporal', 'How hurried or rushed was the pace?', 'Wie gehetzt war das Tempo?'),
        tlx('performance', 'How successful were you at what you were asked to do?', 'Wie erfolgreich warst du bei dem, was du tun solltest?', { en: 'perfect', de: 'perfekt' }, { en: 'failure', de: 'gescheitert' }),
        tlx('effort', 'How hard did you have to work for that result?', 'Wie sehr musstest du dich für dieses Ergebnis anstrengen?'),
        tlx('frustration', 'How insecure, discouraged, irritated, stressed and annoyed were you?', 'Wie unsicher, entmutigt, gereizt, gestresst und verärgert warst du?'),
        sync],
      end: [{ type: 'choice', id: 'liked', text: { en: 'Which level did you enjoy most?', de: 'Welches Level hat dir am meisten Spaß gemacht?' },
          options: [{ en: 'Garden', de: 'Garten' }, { en: 'Locks with a timer', de: 'Schleusen mit Zeitlimit' }, { en: 'Locks without a timer', de: 'Schleusen ohne Zeitlimit' }] },
        { type: 'text', id: 'note', text: { en: 'Anything else?', de: 'Sonst noch etwas?' } }] },
    end: { en: 'Thank you, that was the demo.', de: 'Danke, das war die Demo.' } };
})();
