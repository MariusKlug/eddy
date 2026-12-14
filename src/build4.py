import re, os
ROOT = os.path.dirname(os.path.abspath(__file__))   # build from wherever the sources are
os.makedirs(ROOT + '/site', exist_ok=True)
head0 = open(ROOT + '/head.html').read().replace('<button id="done">Filled · next ›</button>', '<button id="done">All filled · next ›</button>')
v4 = open(ROOT + '/v4.js').read()
import hashlib, datetime, glob
_h = hashlib.sha1(''.join(open(f).read() for f in [ROOT + '/v4.js', ROOT + '/head.html', ROOT + '/levels5.js'] + sorted(glob.glob(ROOT + '/lab/*.js') + glob.glob(ROOT + '/ctrl/*.js'))).encode()).hexdigest()[:7]
BUILD = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M UTC') + ' ' + _h
v4 = v4.replace('__BUILD__', BUILD)
v4 = v4.replace('__VERSION__', open(ROOT + '/VERSION').read().strip())
levels = open(ROOT + '/levels5.js').read().strip()
tail = '\n}\n</script>\n</body>\n</html>\n'
def page(head, lv): return head + '\n' + v4.replace('__LEVELS__', lv) + tail
main = page(head0, levels)
open(ROOT + '/index.html', 'w').write(main)
print('built')
pwa = ('<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-192.png">\n'
  '<script>if("serviceWorker" in navigator && location.protocol==="https:") addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));</script>')
open(ROOT + '/site/index.html', 'w').write(main.replace('<!--MANIFEST-->', pwa))
print('site built')
# the sampler: same game, a short chapter per mechanic, its own saves, ratings after each chapter
new = open(ROOT + '/lab/new_levels.js').read().replace('// new-mechanic levels', '  // new-mechanic levels')
lab_lv = open(ROOT + '/lab/chapters.js').read().replace('__MAIN__', levels).replace('__NEW__', new)
lab_head = head0.replace('<title>Eddy</title>', '<title>Eddy Lab</title>').replace('<!--MANIFEST-->',
  '<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="../icon-192.png">\n<link rel="apple-touch-icon" href="../icon-192.png">\n<script>window.EDDY_NS = "lab:"; window.EDDY_LAB = 1;</script>\n<script>' + open(ROOT + '/lab/i18n.js').read() + open(ROOT + '/lab/de.js').read() + '</script>\n<script>if("serviceWorker" in navigator && location.protocol==="https:") addEventListener("load",()=>navigator.serviceWorker.register("../sw.js").catch(()=>{}));</script>')
lab = page(lab_head, lab_lv)
open(ROOT + '/lab/index.html', 'w').write(lab)
import os; os.makedirs(ROOT + '/site/lab', exist_ok=True)
open(ROOT + '/site/lab/index.html', 'w').write(lab)
print('lab built')
# the controls lab: four lessons for the new controls, its own saves
import subprocess; subprocess.run(['node', ROOT + '/ctrl/split.js'], check=True); subprocess.run(['node', ROOT + '/ctrl/compose.js'], check=True, capture_output=True)
game_lv = open(ROOT + '/ctrl/levels_game.js').read()   # the full game: the lessons, each followed by many levels
ctrl_lv = open(ROOT + '/ctrl/levels_lab.js').read()   # the Lab: the lessons up to the finale
i18n = '\n<script>' + open(ROOT + '/lab/i18n.js').read() + open(ROOT + '/lab/de.js').read() + open(ROOT + '/ctrl/de.js').read() + '</script>'
ctrl_head = head0.replace('<title>Eddy</title>', '<title>Eddy Lab</title>').replace('<!--MANIFEST-->',
  '<link rel="icon" href="../icon-192.png">\n<link rel="apple-touch-icon" href="../icon-192.png">\n<script>window.EDDY_NS = "ctrl:"; window.EDDY_LAB = 1; window.EDDY_CTRL = 1;</script>' + i18n)
ctrl = page(ctrl_head, ctrl_lv)
open(ROOT + '/ctrl/index.html', 'w').write(ctrl)
os.makedirs(ROOT + '/site/ctrl', exist_ok=True)
open(ROOT + '/site/ctrl/index.html', 'w').write(ctrl)
# one file per product for its live and its dev/ folder, so a release ships the tested dev file byte for byte. In a dev/ folder it saves under its own prefix (never touching the live page's progress or tuning), gets no manifest or offline cache, and finds the icons one folder further up
def deploy(html, ns, dev_ns):
  dp = r'<script>window.EDDY_DEVPAGE = /\/dev\/(index\.html)?$/.test(location.pathname); window.EDDY_NS = EDDY_DEVPAGE ? "%s" : "%s"; if (EDDY_DEVPAGE) { document.title += " dev"; document.querySelector("link[rel=manifest]").remove(); document.querySelectorAll("link[rel*=icon]").forEach(l => l.href = "../" + l.getAttribute("href")); }' % (dev_ns, ns)
  out = re.sub(r'/\*TEST\*/.*?/\*/TEST\*/', '', html, flags=re.S).replace('<script>window.EDDY_NS = "%s";' % ns, dp, 1)
  assert dp in out, 'the dev page would share the live saves'
  return out
ctrl_deploy = deploy(ctrl.replace('<link rel="icon" href="../icon-192.png">', '<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="../icon-192.png">', 1).replace('</head>', '<script>if("serviceWorker" in navigator && location.protocol==="https:" && !window.EDDY_DEVPAGE) addEventListener("load",()=>navigator.serviceWorker.register("../sw.js").catch(()=>{}));</script>\n</head>', 1), 'ctrl:', 'dev:')
open(ROOT + '/ctrl/deploy.html', 'w').write(ctrl_deploy)   # the Lab as /lab/ and /lab/dev/ on the site
print('ctrl built')
# the full game: the Lab's lessons and all the chapters after them, at the site's root, with its own saves
game_head = head0.replace('<!--MANIFEST-->', '<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<link rel="apple-touch-icon" href="icon-192.png">\n<script>window.EDDY_NS = "game:"; window.EDDY_LAB = 1; window.EDDY_CTRL = 1; window.EDDY_GAME = 1;</script>\n<script>' + open(ROOT + '/lab/i18n.js').read() + open(ROOT + '/lab/de.js').read() + open(ROOT + '/ctrl/de.js').read() + '</script>\n<script>if("serviceWorker" in navigator && location.protocol==="https:" && !window.EDDY_DEVPAGE) addEventListener("load",()=>navigator.serviceWorker.register("sw.js").catch(()=>{}));</script>')
game = page(game_head, game_lv)
os.makedirs(ROOT + '/game', exist_ok=True)
open(ROOT + '/game/index.html', 'w').write(game)
open(ROOT + '/game/deploy.html', 'w').write(deploy(game, 'game:', 'gamedev:'))   # the game as / and /dev/ on the site
print('game built')
# the recording page (docs/rec-plan.md): the Lab plus src/rec/, which goes inside the engine's block so it reads the engine's state directly. No manifest or offline cache
rec_head = ctrl_head.replace(i18n, '').replace('<title>Eddy Lab</title>', '<title>Eddy Rec</title>').replace('window.EDDY_NS = "ctrl:"; window.EDDY_LAB = 1; window.EDDY_CTRL = 1;', 'window.EDDY_NS = "rec:"; window.EDDY_LAB = 1; window.EDDY_CTRL = 1; window.EDDY_REC = 1;')   # no i18n: German is for the game's players, not the research (Marius)
assert ctrl_lv.rstrip().endswith(']')
rec_lv = ctrl_lv.rstrip()[:-1].rstrip() + ',\n' + open(ROOT + '/rec/levels.js').read() + ']'
rec = page(rec_head, rec_lv).replace(tail, '\n' + ''.join(open(ROOT + '/rec/' + f).read() for f in ['xdf.js', 'rec.js', 'heart.js', 'eog.js', 'brain.js', 'ble.js', 'face.js', 'gaze.js', 'lsl.js', 'pulse.js', 'demo.js', 'session.js', 'sim.js']) + tail)
assert 'window.REC = ' in rec
os.makedirs(ROOT + '/rec', exist_ok=True)
open(ROOT + '/rec/index.html', 'w').write(rec)
open(ROOT + '/rec/deploy.html', 'w').write(deploy(rec, 'rec:', 'recdev:').replace('document.querySelector("link[rel=manifest]").remove(); ', ''))   # /rec/ and /rec/dev/ on the site
print('rec built')
