// XDF 1.0 chunks (spec: https://github.com/sccn/xdf/wiki/Specifications). The recorder stores chunks as they come and joins them at the end.
const XDF = (() => {
  const enc = new TextEncoder();
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xml = o => Object.entries(o).map(([k, v]) => Array.isArray(v) ? v.map(e => `<${k}>${typeof e === 'object' ? xml(e) : esc(e)}</${k}>`).join('')
    : v && typeof v === 'object' ? `<${k}>${xml(v)}</${k}>` : `<${k}>${esc(v)}</${k}>`).join('');
  const SIZE = { float32: 4, double64: 8, int32: 4, int16: 2 };
  function chunk(tag, body) {
    const n = body.length + 2, lb = n < 256 ? 1 : 4, out = new Uint8Array(1 + lb + n), dv = new DataView(out.buffer);
    out[0] = lb; if (lb === 1) out[1] = n; else dv.setUint32(1, n, true);
    dv.setUint16(1 + lb, tag, true); out.set(body, 3 + lb); return out;
  }
  function withId(id, bytes) { const b = new Uint8Array(4 + bytes.length); new DataView(b.buffer).setUint32(0, id, true); b.set(bytes, 4); return b; }
  const info = o => enc.encode('<?xml version="1.0"?><info>' + xml(o) + '</info>');
  return {
    magic: () => enc.encode('XDF:'),
    fileHeader: (o = {}) => chunk(1, info({ version: '1.0', ...o })),
    // s: { id, name, type, rate, format, source, channels: [{ label, unit, type }], desc? }
    streamHeader: s => chunk(2, withId(s.id, info({ name: s.name, type: s.type, channel_count: s.channels.length, nominal_srate: s.rate, channel_format: s.format,
      source_id: s.source || 'eddy-' + s.name, version: '1.1', created_at: 0, uid: s.uid, session_id: 'default', hostname: 'browser',
      desc: { ...(s.desc || {}), channels: { channel: s.channels } } }))),
    samples(s, ts, vals) {   // every sample carries its timestamp
      const n = ts.length, str = s.format === 'string';
      const bytes = str ? vals.map(v => v.map(x => enc.encode(x))) : null;
      const per = str ? 0 : 9 + SIZE[s.format] * s.channels.length;
      let len = 4 + 5 + (str ? bytes.reduce((a, v) => a + 9 + v.reduce((b, x) => b + 5 + x.length, 0), 0) : per * n);
      const b = new Uint8Array(len), dv = new DataView(b.buffer);
      dv.setUint32(0, s.id, true); b[4] = 4; dv.setUint32(5, n, true);
      let o = 9;
      const put = { float32: (o, x) => dv.setFloat32(o, x, true), double64: (o, x) => dv.setFloat64(o, x, true), int32: (o, x) => dv.setInt32(o, x, true), int16: (o, x) => dv.setInt16(o, x, true) }[s.format];
      for (let i = 0; i < n; i++) {
        b[o] = 8; dv.setFloat64(o + 1, ts[i], true); o += 9;
        if (str) for (const x of bytes[i]) { b[o] = 4; dv.setUint32(o + 1, x.length, true); b.set(x, o + 5); o += 5 + x.length; }
        else { const v = vals[i], w = SIZE[s.format]; for (let c = 0; c < v.length; c++, o += w) put(o, v[c]); }
      }
      return chunk(3, b);
    },
    // one-channel string streams named in `names` from a file this recorder wrote (every sample stamped): { name: [[t, text]] }
    read(buf, names) {
      const dv = new DataView(buf), dec = new TextDecoder(), id = {}, out = {};
      const len = o => { const k = dv.getUint8(o); return [k === 1 ? dv.getUint8(o + 1) : k === 4 ? dv.getUint32(o + 1, true) : Number(dv.getBigUint64(o + 1, true)), o + 1 + k]; };
      if (dec.decode(new Uint8Array(buf, 0, 4)) !== 'XDF:') throw Error('Not an XDF file.');
      for (let o = 4; o < buf.byteLength;) {
        const [n, c] = len(o), tag = dv.getUint16(c, true), sid = dv.getUint32(c + 2, true); o = c + n;
        if (tag === 2) { const nm = /<name>(.*?)<\/name>/.exec(dec.decode(new Uint8Array(buf, c + 6, n - 6)))[1]; if (names.includes(nm)) out[id[sid] = nm] = []; }
        if (tag !== 3 || !id[sid]) continue;
        let [k, p] = len(c + 6); const r = out[id[sid]];
        for (; k > 0; k--) { const t = dv.getFloat64(p + 1, true), [m, s] = len(p + 9); r.push([t, dec.decode(new Uint8Array(buf, s, m))]); p = s + m; }
      }
      return out;
    },
    footer: (s, first, last, count) => chunk(6, withId(s.id, info({ first_timestamp: first ?? 0, last_timestamp: last ?? 0, sample_count: count, clock_offsets: '' }))),
  };
})();
if (typeof module !== 'undefined') module.exports = XDF;
