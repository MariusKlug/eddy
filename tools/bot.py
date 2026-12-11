"""Playtest bot: searches tool setups and swipe sequences per Lab level, headless on the real GPU.
bot.py search <level names,...> <evals per level> [tier] [ink]           -> tools/bot_out/ink<ink>/<level>.jsonl and best.json
bot.py replay <level names,...> <runs> <tiers,...> [inks,...] [plan ink]  -> how often the best plan (found at plan ink) solves per tier and ink
bot.py try <level name> '<json list of plans>' <runs> [ink]              -> hand-written plans, tier 2
bot.py log <feedback text or action-log json> <level name> [attempt, default last] [runs]  -> a player's logged attempt, at its own ink
ink = source power, the Lab's "Ink per source" (tune.ink), default 1.
Tools go in through inkTest.place (same objects the game makes), swipes are real pointer drags at real-time speed;
only the waiting between actions runs fast (inkTest.turbo)."""
import asyncio, json, math, os, random, re, sys, time, pathlib
from playwright.async_api import async_playwright

URL = pathlib.Path(__file__).resolve().parent.parent.joinpath('src', 'ink_test.html').as_uri()
OUT = pathlib.Path(__file__).resolve().parent / 'bot_out'
WORKERS, T_MAX = 4, int(os.environ.get('EDDY_TMAX', 120))   # EDDY_TMAX: level seconds before a run gives up
INIT = "localStorage.setItem('eddy-lang', 'en'); for (const n of ['', 'ctrl:']) { localStorage.setItem(n + 'eddy-q', '%d'); localStorage.setItem(n + 'eddy-phys', '0'); localStorage.setItem(n + 'eddy-speed', 'off');localStorage.setItem(n + 'eddy-tune', JSON.stringify({ink: %g, ...%s})); }"   # EDDY_TUNE='{"macn": 2}' adds tuning
BOT_JS = r"""
window.__bot = {
  sched: null, last: -1,
  dis() { document.querySelectorAll('button').forEach(x => { if (x.offsetParent && /^(Got it|OK|Skip|Start|Continue|Close)/.test(x.textContent.trim())) x.click(); });
    const pc = document.getElementById('parcard'); if (pc && !pc.hidden) pc.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); },
  tapGates() { const g = (inkTest.L.obs || []).filter(o => o.gate); return g.map((o, i) => o.gate === 'tap' ? i : -1).filter(i => i >= 0); },
  gates() { const s = this.sched; if (!s) return; const k = Math.floor((__eddy.levelTime - s.phase) / s.per + 100) % s.sets.length; if (k === this.last) return; this.last = k;
    this.tapGates().forEach((gi, j) => __eddy.setGate(gi, s.sets[k][j])); },
  load(i) { inkTest.turbo = 0; this.sched = null; this.last = -1; __eddy.loadLevel(i); },
  until(t, ms) { return new Promise(r => { inkTest.turbo = 16; let n = 0; const t0 = performance.now();
    const f = () => { if (++n % 15 === 0) this.dis(); this.gates();
      if (__eddy.levelTime >= t || __eddy.done || performance.now() - t0 > ms) { inkTest.turbo = 0; r(); } else requestAnimationFrame(f); };
    requestAnimationFrame(f); }); },
  state() { return { t: __eddy.levelTime, done: __eddy.done, f: __eddy.goals.map(g => g.fill), score: __eddy.score, strokes: __eddy.strokes, lit: __eddy.lit, steps: __eddy.steps }; },
  spots(step) { const L = inkTest.L, W = L.w || 10, H = L.h || 20, a = []; for (let x = step / 2; x < W; x += step) for (let y = step / 2; y < H; y += step) if (inkTest.valid(x, y)) a.push([+x.toFixed(2), +y.toFixed(2)]); return a; },
};
(function tick() { if (window.__bot && window.__eddy) __bot.gates(); requestAnimationFrame(tick); })();
"""


class Worker:
    async def start(self, pw, tier, ink):
        self.b = await pw.chromium.launch(args=['--use-angle=d3d11', '--enable-gpu', '--disable-gpu-vsync', '--disable-frame-rate-limit'])
        # pixel ratio 2 gives a phone's 5 ink px per cell; at 1, auto water detail caps it at 3, which weakened Realistic's low drains 3× (7 Dec)
        ctx = await self.b.new_context(viewport={'width': 411, 'height': 860}, device_scale_factor=float(os.environ.get('EDDY_DPR', 2)))
        await ctx.add_init_script(INIT % (tier, ink, os.environ.get('EDDY_TUNE', '{}')))
        self.pg = await ctx.new_page(); self.errs = []
        self.pg.on('pageerror', lambda e: self.errs.append(str(e)[:200]))
        await self.pg.goto(URL); await self.pg.wait_for_timeout(1500)
        await self.pg.evaluate(BOT_JS)
        for _ in range(8): await self.pg.evaluate('__bot.dis()'); await self.pg.wait_for_timeout(200)
        while not await self.pg.evaluate('!!window.inkTest && !!inkTest.place'): await self.pg.evaluate('__bot.dis()'); await self.pg.wait_for_timeout(200)
        return self

    async def ready(self, li):   # load the level and dismiss its cards until the water runs
        pg = self.pg; await pg.evaluate(f'__bot.load({li})')
        s0, t0 = await pg.evaluate('__eddy.steps'), time.time()
        while True:
            await pg.evaluate('__bot.dis()'); await asyncio.sleep(.15)
            s = await pg.evaluate('__eddy.steps')
            if s - s0 > 6: return
            if time.time() - t0 > 8:
                btn = await pg.evaluate("[...document.querySelectorAll('button')].filter(x=>x.offsetParent).map(x=>x.textContent.trim()).filter(Boolean)")
                raise RuntimeError(f'water held on level {li}: buttons {btn}')

    async def swipe(self, s):
        pg = self.pg; await pg.evaluate('__bot.dis()')   # the help panel opens by itself and would catch the swipe
        a = await pg.evaluate('([x, y]) => inkTest.toCss(x, y)', [s['x0'], s['y0']])
        b = await pg.evaluate('([x, y]) => inkTest.toCss(x, y)', [s['x1'], s['y1']])
        await pg.mouse.move(*a); await pg.mouse.down()
        n, t0 = max(4, int(s['d'] / .016)), time.perf_counter()
        for i in range(1, n + 1):
            dt = t0 + s['d'] * i / n - time.perf_counter()
            if dt > 0: await asyncio.sleep(dt)
            await pg.mouse.move(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
        await pg.mouse.up()

    async def path(self, w):   # a logged swipe: [[x, y, level time], ...], replayed at its own pace
        pg = self.pg; await pg.evaluate('__bot.dis()')
        css = await pg.evaluate('w => w.map(([x, y]) => inkTest.toCss(x, y))', w)
        await pg.mouse.move(*css[0]); await pg.mouse.down(); t0 = time.perf_counter()
        for (x, y), p in zip(css[1:], w[1:]):
            dt = t0 + p[2] - w[0][2] - time.perf_counter()
            if dt > 0: await asyncio.sleep(dt)
            await pg.mouse.move(x, y)
        await pg.mouse.up()

    async def run(self, li, plan, shot=None):
        pg = self.pg; await self.ready(li)
        if plan.get('tools'): await pg.evaluate('p => { __bot.placed = []; p.forEach(t => { inkTest.place(t.type, t.x, t.y, t.a, t.p); __bot.placed.push(inkTest.lastTool); }); }', plan['tools'])
        if plan.get('sched'): await pg.evaluate('s => { __bot.sched = s; __bot.last = -1; }', plan['sched'])
        mx, st, ms = None, None, 60000
        def take(st):
            nonlocal mx; mx = st['f'] if mx is None else [max(a, b) for a, b in zip(mx, st['f'])]
        # a move {t, k, x?, y?, a?, p?} changes placed tool k, as a player dragging it would; 'ev' is one attempt from the game's action log
        for s in sorted(plan.get('swipes', []) + plan.get('moves', []) + plan.get('ev', []), key=lambda s: s['t']):
            await pg.evaluate(f'__bot.until({s["t"]}, {ms})'); st = await pg.evaluate('__bot.state()'); take(st)
            if st['done']: break
            if 'k' in s: await pg.evaluate('m => Object.assign(__bot.placed[m.k], Object.fromEntries(Object.entries(m).filter(([k]) => "xyap".includes(k))))', s)
            elif 's' in s: await self.path(s['s'])
            elif 'tools' in s: await pg.evaluate('''e => { const a = inkTest.tools(); a.length = 0; e.tools.forEach(t => a.push({ ...t, lock: !!t.lock, pad: null }));
              const ob = inkTest.L.obs || []; ob.filter(o => o.gate).forEach((o, j) => { if (o.gate === 'tap' || o.gate.tap) __eddy.setGate(j, e.gates.includes(ob.indexOf(o))); }); }''', s)
            else: await self.swipe(s)
        while True:
            st = await pg.evaluate('__bot.state()'); take(st)
            if st['done'] or st['t'] >= T_MAX or (st['t'] > 70 and max(mx or [0]) < .05): break
            await pg.evaluate(f'__bot.until({st["t"] + 5}, {ms})')
        if shot: await pg.screenshot(path=shot)
        return {'done': st['done'], 't': round(st['t'], 1), 'score': st['score'], 'strokes': st['strokes'], 'lit': st['lit'], 'maxf': [round(v, 3) for v in mx or []], 'errs': self.errs[-2:]}


def level_info(L):
    gates = [o for o in L.get('obs', []) if o.get('gate')]
    cyc = next((s for s in L['src'] if s.get('cyc')), None)
    return {'W': L.get('w', 10), 'H': L.get('h', 20), 'tools': L.get('tools', {}), 'zones': L.get('zones') or [], 'par': L.get('par'),
            'ntap': sum(1 for o in gates if o['gate'] == 'tap'), 'goalxy': [(g['x'], g['y']) for g in L['goals']], 'per': cyc['per'] if cyc else None, 'ncyc': len(cyc['cyc']) if cyc else 0, 'ngoal': len(L['goals'])}


def rnd_tool(kind, spots):
    x, y = random.choice(spots)
    return {'type': kind, 'x': x, 'y': y, 'a': random.uniform(-math.pi, math.pi), 'p': round(random.uniform(.3, 2), 2)}


def rnd_swipe(info, t):   # a player swipes roughly toward a ring, from anywhere in a frame
    z = random.choice(info['zones']); cl = lambda v, a, b: min(b, max(a, v))
    x0, y0 = z['x'] + random.random() * z['w'], z['y'] + random.random() * z['h']
    g = random.choice(info['goalxy']); a = math.atan2(g[1] - y0, g[0] - x0) + random.gauss(0, .8); n = random.uniform(1.5, 6)
    x1, y1 = cl(x0 + n * math.cos(a), z['x'], z['x'] + z['w']), cl(y0 + n * math.sin(a), z['y'], z['y'] + z['h'])
    return {'t': round(t, 1), 'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'd': round(random.uniform(.15, .6), 2)}


def rnd_plan(info, spots):
    p = {'tools': [rnd_tool(k, spots) for k, n in info['tools'].items() for _ in range(n) if random.random() < .9]}
    if info['zones'] and not info['tools'] or info['zones'] and random.random() < .3:
        k, ts = random.randint(1, min(16, 2 * int(info['par'] if not info['tools'] else 4))), [random.uniform(1, 8)]
        while len(ts) < k: ts.append(ts[-1] + random.uniform(.8, 6))
        p['swipes'] = [rnd_swipe(info, t) for t in ts]
    if info['ntap']:
        n = info['ncyc'] or 2
        p['sched'] = {'per': info['per'] or random.choice([4, 6, 8, 12]), 'phase': round(random.uniform(0, info['per'] or 8), 1),
                      'sets': [[random.random() < .5 for _ in range(info['ntap'])] for _ in range(n)]}
    return p


def mutate(plan, info, spots):
    p = json.loads(json.dumps(plan)); W, H = info['W'], info['H']
    for t in p.get('tools', []):
        if random.random() < .5:
            x, y = t['x'] + random.gauss(0, .8), t['y'] + random.gauss(0, .8)
            t['x'], t['y'] = min(spots, key=lambda s: (s[0] - x) ** 2 + (s[1] - y) ** 2)
        if random.random() < .5: t['a'] += random.gauss(0, .4)
        if random.random() < .6: t['p'] = round(min(2, max(.1, t['p'] + random.gauss(-.05, .25))), 2)
    if p.get('tools') and random.random() < .1: p['tools'].pop(random.randrange(len(p['tools'])))
    have = {k: sum(1 for t in p.get('tools', []) if t['type'] == k) for k in info['tools']}
    for k, n in info['tools'].items():
        if have[k] < n and random.random() < .15: p['tools'].append(rnd_tool(k, spots))
    if 'swipes' in p:
        for s in p['swipes']:
            if random.random() < .4: s['t'] = round(max(.5, s['t'] + random.gauss(0, 2)), 1)
            if random.random() < .4:
                z = next((z for z in info['zones'] if z['x'] <= s['x0'] <= z['x'] + z['w'] and z['y'] <= s['y0'] <= z['y'] + z['h']), info['zones'][0])
                cl = lambda v, a, b: min(b, max(a, v))
                for kx, ky in (('x0', 'y0'), ('x1', 'y1')):
                    s[kx] = cl(s[kx] + random.gauss(0, .8), z['x'], z['x'] + z['w']); s[ky] = cl(s[ky] + random.gauss(0, .8), z['y'], z['y'] + z['h'])
            if random.random() < .2: s['d'] = round(min(.8, max(.1, s['d'] + random.gauss(0, .1))), 2)
        if random.random() < .15 and len(p['swipes']) > 1: p['swipes'].pop(random.randrange(len(p['swipes'])))
        if random.random() < .15: p['swipes'].append(rnd_swipe(info, random.uniform(.5, 40)))
    if 'sched' in p:
        s = p['sched']
        if random.random() < .4: s['phase'] = round(s['phase'] + random.gauss(0, 1), 1)
        if random.random() < .3: j, k = random.randrange(len(s['sets'])), random.randrange(info['ntap']); s['sets'][j][k] = not s['sets'][j][k]
        if not info['per'] and random.random() < .2: s['per'] = max(2, s['per'] + random.choice([-2, 2]))
    return p


def fitness(r, info):
    if r['done']:
        cost = r['strokes'] if info['zones'] and not info['tools'] else r['score']
        return 1000 - 200 * cost / info['par'] - r['t'] / 2
    return 100 * sum(r['maxf']) / max(1, len(r['maxf'])) + 5 * (r['lit'] or 0)


async def search(pw, names, budget, tier, ink):
    out = OUT / f'ink{ink:g}'; out.mkdir(parents=True, exist_ok=True)
    ws = await asyncio.gather(*[Worker().start(pw, tier, ink) for _ in range(WORKERS)])
    assert await ws[0].pg.evaluate('JSON.parse(localStorage.getItem("ctrl:eddy-tune")).ink') == ink
    levels = json.loads(await ws[0].pg.evaluate("JSON.stringify(__eddy.LEVELS.map(l => ({ name: l.name, w: l.w, h: l.h, tools: l.tools, zones: l.zones, par: l.par, obs: l.obs, src: l.src, goals: l.goals })))"))
    best = json.loads((out / 'best.json').read_text()) if (out / 'best.json').exists() else {}
    for name in names:
        li = next(i for i, l in enumerate(levels) if l['name'] == name); info = level_info(levels[li])
        await ws[0].ready(li); spots = await ws[0].pg.evaluate('__bot.spots(0.35)')
        pop, log, n0, t0 = [], open(out / f'{name}.jsonl', 'a'), budget // 3, time.time()
        if name in best: pop.append((best[name]['fit'], best[name]['plan']))
        async def work(w):
            while len(pop) < budget + (name in best):
                ranked = sorted(pop, key=lambda e: -e[0])
                plan = rnd_plan(info, spots) if len(pop) < n0 or random.random() < .15 else mutate(random.choice(ranked[:6])[1], info, spots)
                pop.append((-1e9, plan))   # reserve the slot so workers stop at the budget
                try: r = await w.run(li, plan)
                except Exception as e: r = {'done': False, 'maxf': [0], 'lit': 0, 'err': str(e)[:200]}
                f = fitness(r, info); pop[pop.index((-1e9, plan))] = (f, plan)
                log.write(json.dumps({'fit': round(f, 1), 'r': r, 'plan': plan}) + '\n'); log.flush()
        await asyncio.gather(*[work(w) for w in ws])
        f, plan = max(pop, key=lambda e: e[0]); best[name] = {'fit': round(f, 1), 'plan': plan}
        (out / 'best.json').write_text(json.dumps(best, indent=1))
        solved = sum(1 for e in pop if e[0] > 500)
        print(f'ink {ink:g} {name}: best fit {f:.0f}, {solved}/{len(pop)} runs solved, {time.time() - t0:.0f} s', flush=True)
    for w in ws: await w.b.close()


async def replay(pw, names, runs, tiers, inks, plan_ink):
    src = OUT / f'ink{plan_ink:g}'; best = json.loads((src / 'best.json').read_text())
    for tier in tiers:
        for ink in inks:
            ws = await asyncio.gather(*[Worker().start(pw, tier, ink) for _ in range(WORKERS)])
            names_i = json.loads(await ws[0].pg.evaluate('JSON.stringify(__eddy.LEVELS.map(l => l.name))'))
            for name in names:
                li = names_i.index(name); jobs = list(range(runs)); res = []
                async def work(w):
                    while jobs:
                        k = jobs.pop(); res.append(await w.run(li, best[name]['plan'], shot=str(src / f'{name}_t{tier}_ink{ink:g}.png') if k == 0 else None))
                await asyncio.gather(*[work(w) for w in ws])
                ok = [r for r in res if r['done']]
                print(f'plan ink {plan_ink:g}, tier {tier}, ink {ink:g}, {name}: solved {len(ok)}/{len(res)}, time {[r["t"] for r in ok]}, score {sorted(set(round(r["score"], 2) for r in ok))}, maxf {[r["maxf"] for r in res if not r["done"]]}', flush=True)
            for w in ws: await w.b.close()


async def trial(pw, name, plans, runs, ink):
    ws = await asyncio.gather(*[Worker().start(pw, 2, ink) for _ in range(WORKERS)])
    li = json.loads(await ws[0].pg.evaluate('JSON.stringify(__eddy.LEVELS.map(l => l.name))')).index(name)
    if os.environ.get('EDDY_PRE'):   # try a level change without rebuilding, e.g. EDDY_PRE='L.zones[0].h = 13'
        for w in ws: await w.pg.evaluate(f'(L => {{ {os.environ["EDDY_PRE"]} }})(__eddy.LEVELS[{li}])')
    jobs = [(k, p, j) for k, p in enumerate(plans) for j in range(runs)]; res = {k: [] for k in range(len(plans))}
    async def work(w):
        while jobs: k, p, j = jobs.pop(); res[k].append(await w.run(li, p, shot=str(OUT / f'try_{name}_{k}.png') if j == 0 else None))
    await asyncio.gather(*[work(w) for w in ws])
    for k, rs in res.items(): print(f'{name} plan {k} ink {ink:g}: solved {sum(r["done"] for r in rs)}/{len(rs)}, time {[r["t"] for r in rs if r["done"]]}, strokes {[r["strokes"] for r in rs]}, maxf {[r["maxf"] for r in rs]}', flush=True)
    for w in ws: await w.b.close()


async def fromlog(pw, path, name, k, runs):
    s = re.sub(r'\[part \d+/\d+ [^\]]*\]\n', '', pathlib.Path(path).read_text(encoding='utf-8'))   # the form gets a long export in parts; paste them in order
    i = s.find('=== Action log')
    att = json.JSONDecoder().raw_decode(s[s.find('{', i):] if i >= 0 else s)[0][name][k]
    print(f'{name} attempt {k}: {att["at"]}, ink {att["ink"]:g}, fade {att["fade"]:g}, solved {att.get("solved", "no")}, {len(att["ev"])} events', flush=True)
    await trial(pw, name, [{'ev': att['ev']}], runs, att['ink'])


async def main():
    a = sys.argv
    async with async_playwright() as pw:
        if a[1] == 'try': await trial(pw, a[2], json.loads(a[3]), int(a[4]), float(a[5]) if len(a) > 5 else 1)
        elif a[1] == 'log': await fromlog(pw, a[2], a[3], int(a[4]) if len(a) > 4 else -1, int(a[5]) if len(a) > 5 else 4)
        elif a[1] == 'search': await search(pw, a[2].split(','), int(a[3]), int(a[4]) if len(a) > 4 else 2, float(a[5]) if len(a) > 5 else 1)
        else: await replay(pw, a[2].split(','), int(a[3]), [int(t) for t in a[4].split(',')], [float(v) for v in a[5].split(',')] if len(a) > 5 else [1], float(a[6]) if len(a) > 6 else 1)

if __name__ == '__main__': asyncio.run(main())
