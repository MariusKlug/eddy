global.DE={};global.DE_RX=[];global.window={};
eval(require('fs').readFileSync('lab/de.js','utf8')); eval(require('fs').readFileSync('ctrl/de.js','utf8'));
const keys=process.argv.slice(2); for(const k of keys) console.log(DE[k]!==undefined?'OK ':'-- ', k);
