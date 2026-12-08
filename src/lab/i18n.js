// language: English source text, German shown through a lookup at display time (data and logs stay English)
var LANG = (function () {   // English until the player picks (the language card after the start card): friends with German phones may prefer English (Marius, 8 Dec)
  try { var v = localStorage.getItem('eddy-lang'); if (v === 'en' || v === 'de') return v; } catch (e) {}
  return 'en';
})();
document.documentElement.lang = LANG;
var DE = {}, DE_RX = [], DE_OUT = new Set(), TR_MISS = new Set();
function tr(s) {
  if (LANG !== 'de' || typeof s !== 'string') return s;
  var m = s.match(/^(\s*)([\s\S]*?)(\s*)$/), core = m[2];
  if (!/[A-Za-z]{2}/.test(core) || DE_OUT.has(core)) return s;
  var t = DE[core];
  if (t === undefined) for (var i = 0; i < DE_RX.length; i++) {
    var r = DE_RX[i], g = core.match(r[0]);
    if (g) { t = typeof r[1] === 'function' ? r[1].apply(null, g) : core.replace(r[0], r[1]); if (t !== undefined) break; }
  }
  if (t === undefined) { TR_MISS.add(core); return s; }
  DE_OUT.add(t); return m[1] + t + m[3];
}
function setLang(l) { try { localStorage.setItem('eddy-lang', l); } catch (e) {} location.reload(); }
(function () {
  if (LANG !== 'de') return;
  var SKIP = { TEXTAREA: 1, SCRIPT: 1, STYLE: 1, INPUT: 1 };
  function skip(n) { for (var e = n.nodeType === 1 ? n : n.parentNode; e; e = e.parentNode) { if (SKIP[e.nodeName] || e.id === 'perf' || e.id === 'export' || (e.getAttribute && e.getAttribute('translate') === 'no') || (e.__trh && e.innerHTML === e.__trh)) return true; } return false; }
  var INL = { B: 1, BR: 1, I: 1, EM: 1, STRONG: 1 };
  function rich(e) {   // a sentence with bold words in it: translate it whole, so the word order can change
    var has = false;
    for (var c = e.firstChild; c; c = c.nextSibling) { if (c.nodeType === 1) { if (!INL[c.nodeName]) return false; if (c.nodeName === 'B' || c.nodeName === 'BR') has = true; } }
    return has;
  }
  function attrs(e) {
    ['placeholder', 'aria-label', 'title'].forEach(function (a) { var v = e.getAttribute && e.getAttribute(a); if (v) { var t = tr(v); if (t !== v) e.setAttribute(a, t); } });
  }
  function walk(n) {
    if (n.nodeType === 3) { if (!skip(n)) { var t = tr(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; } return; }
    if (n.nodeType !== 1 || SKIP[n.nodeName] && n.nodeName !== 'TEXTAREA' && n.nodeName !== 'INPUT') return;
    if (n.id === 'perf' || n.id === 'export' || n.getAttribute('translate') === 'no') return;   // developer tools stay English (Marius)
    attrs(n);
    if (SKIP[n.nodeName]) return;
    if (n.__trh && n.innerHTML === n.__trh) return;
    if (rich(n)) {
      var k = n.innerHTML.replace(/\s+/g, ' ').trim(), t = DE[k];
      if (t !== undefined) { n.innerHTML = t; n.__trh = n.innerHTML; DE_OUT.add(t); } else if (!DE_OUT.has(k)) TR_MISS.add(k);
      return;
    }
    for (var c = n.firstChild; c; c = c.nextSibling) walk(c);
  }
  function start() {
    walk(document.body);
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) {
        var m = ms[i];
        if (m.type === 'characterData') walk(m.target);
        else if (m.type === 'attributes') attrs(m.target);
        else if (m.target.nodeType === 1 && rich(m.target)) walk(m.target); else for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'aria-label', 'title'] });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
