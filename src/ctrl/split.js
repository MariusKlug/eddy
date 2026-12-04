// the Lab is the tutorial alone: the game's chapters after the finale stay out
const fs = require('fs');
const src = fs.readFileSync(__dirname + '/levels.js', 'utf8');
const C = eval(src);
const keep = C.filter(c => !c.levels.some(l => /^w-/.test(l.name)));
const ser = v => {
  if (typeof v === 'function') return v.toString();
  if (Array.isArray(v)) { let s = '['; for (let i = 0; i < v.length; i++) { if (i) s += ', '; s += i in v ? ser(v[i]) : ''; } return s + ']'; }
  if (v && typeof v === 'object') return '{ ' + Object.entries(v).map(([k, x]) => (/^[a-zA-Z_]\w*$/.test(k) ? k : JSON.stringify(k)) + ': ' + ser(x)).join(', ') + ' }';
  return JSON.stringify(v);
};
fs.writeFileSync(__dirname + '/levels_lab.js', '[   // the Lab: the lessons with their play levels, up to the finale\n' + keep.map(c => '  { name: ' + JSON.stringify(c.name) + ', blurb: ' + JSON.stringify(c.blurb) + ', levels: [\n' + c.levels.map(l => '    ' + ser(l)).join(',\n') + '] }').join(',\n') + '\n]\n');
console.log('lab chapters', keep.length, 'of', C.length);
