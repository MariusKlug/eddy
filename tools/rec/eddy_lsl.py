# LSL relay for the Eddy Rec page: an LSL outlet for every stream the page sends over a local websocket.
# Page time (performance.now) goes to the LSL clock by a ping every 2 s; the smallest (answer arrival - page time)
# in the last 30 s sets the offset. Turn on "LSL" in the page's panel; it finds this on ws://127.0.0.1:8765.
# usage: python eddy_lsl.py   (needs pylsl and websockets)
import asyncio, json, sys, numpy as np, pylsl, websockets

PORT = 8765


async def page(ws):
    outs, best = {}, []   # uid -> (outlet, is string); [(offset, at)]
    print('page connected')

    async def pinger():
        k = 0
        while True:
            await ws.send(json.dumps({'ping': k})); k += 1
            await asyncio.sleep(2)
    task = asyncio.create_task(pinger())
    try:
        async for msg in ws:
            m = json.loads(msg)
            if 'pong' in m:
                # the page answers only when its main thread is free, so the wait is on the way in; the way back is a
                # fraction of a ms, and the smallest (arrival - page time) has the least of it
                t1 = pylsl.local_clock()
                best[:] = [b for b in best if b[1] > t1 - 30] + [(t1 - m['t'], t1)]
            elif 's' in m:
                s = m['s']; fmt = pylsl.cf_string if s['format'] == 'string' else pylsl.cf_float32
                info = pylsl.StreamInfo(s['name'], s['type'], len(s['channels']), s['rate'], fmt, s['uid'])
                chs = info.desc().append_child('channels')
                for c in s['channels']:
                    ch = chs.append_child('channel')
                    for k in ('label', 'unit', 'type'):
                        if c.get(k): ch.append_child_value(k, str(c[k]))
                for k, v in s['desc'].items(): info.desc().append_child_value(k, v if isinstance(v, str) else json.dumps(v))
                info.desc().append_child_value('clock', 'page performance.now() mapped to the LSL clock by the relay (lower envelope of ping answers)')
                outs[s['uid']] = (pylsl.StreamOutlet(info), s['format'] == 'string'); print('stream', s['name'], len(s['channels']), 'channels')
            elif 'd' in m:
                o, txt = outs[m['d']]; off = min(best)[0]
                ts = [t + off for t in m['t']]
                o.push_chunk(m['v'] if txt else np.array(m['v'], dtype=np.float32), ts)   # null (NaN in the page) becomes nan
    except websockets.ConnectionClosed:
        pass
    finally:
        task.cancel(); outs.clear()   # outlets close; a reconnecting page makes them again under the same source ids
        print('page gone')


async def main():
    async with websockets.serve(page, '127.0.0.1', PORT, max_size=2 ** 24):
        print(f'Eddy LSL relay on ws://127.0.0.1:{PORT}, LSL {pylsl.library_version()}')
        await asyncio.Future()

if __name__ == '__main__':
    sys.stdout.reconfigure(line_buffering=True)
    asyncio.run(main())
