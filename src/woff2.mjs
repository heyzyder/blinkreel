// Opens a woff2 font: its tables, and the letters' outlines, which that format stores in a shape of its own. Gives { T, W, wide }: W[letter] = { c: contours of [x, y, on] } or { parts: composite record }, wide: the advances if they were packed too
import zlib from "node:zlib";
const TAGS =
    "cmap head hhea hmtx maxp name OS/2 post cvt  fpgm glyf loca prep CFF  VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG  sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
        .match(/.{4}(?: |$)/g)
        .map((t) => t.slice(0, 4));
export function woff2(b) {
  const n = b.readUInt16BE(12), packed = b.readUInt32BE(20);
  let p = 48;
  const num = () => {
    let v = 0;
    for (let i = 0; i < 5; i++) {
      const c = b[p++];
      v = v * 128 + (c & 127);
      if (!(c & 128)) return v;
    }
    throw new Error("woff2: a length is broken");
  }, dir = [];
  for (let i = 0; i < n; i++) {
    const f = b[p++];
    let tag = TAGS[f & 63];
    if ((f & 63) === 63) {
      tag = b.toString("latin1", p, p + 4);
      p += 4;
    }
    const v = f >> 6, len = num(), moved = tag === "glyf" || tag === "loca" ? v !== 3 : v !== 0;
    dir.push({ tag, moved, len: moved ? num() : len });
  }
  const all = zlib.brotliDecompressSync(b.subarray(p, p + packed)), T = {};
  let at = 0, W = null, wide = null;
  for (const d of dir) {
    const t = all.subarray(at, at + d.len);
    at += d.len;
    if (d.tag === "glyf" && d.moved)
      W = letters(t);
    else if (d.tag === "hmtx" && d.moved)
      wide = t.subarray(1);
    else if (!(d.tag === "loca" && d.moved))
      T[d.tag] = t;
  }
  return { T, W, wide };
}
function letters(t) {
  const n = t.readUInt16BE(4);
  let at = 36;
  const part = (i) => {
    const len = t.readUInt32BE(8 + i * 4), s = { b: t.subarray(at, at + len), p: 0 };
    at += len;
    return s;
  }, [nc, np, fl, gl, co, , pr] = [0, 1, 2, 3, 4, 5, 6].map(part), code = (n) => pr.b.subarray(pr.p, pr.p += n), short = (s) => {
    const c = s.b[s.p++];
    if (c === 253) {
      s.p += 2;
      return s.b.readUInt16BE(s.p - 2);
    }
    return c === 255 ? 253 + s.b[s.p++] : c === 254 ? 506 + s.b[s.p++] : c;
  }, W = [];
  for (let g = 0; g < n; g++) {
    const k = nc.b.readInt16BE(nc.p);
    nc.p += 2;
    if (!k) {
      W.push(null);
      continue;
    }
    if (k < 0) {
      const a = co.p;
      let f, text = 0;
      do {
        f = co.b.readUInt16BE(co.p);
        co.p += 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0);
        text |= f & 256;
      } while (f & 32);
      W.push({ parts: co.b.subarray(a, co.p), ins: text ? code(short(gl)) : null });
      continue;
    }
    const ends = [];
    for (let i = 0; i < k; i++) ends.push(short(np));
    let x = 0, y = 0;
    const c = [], all = [];
    for (const m of ends) {
      const q = [];
      for (let i = 0; i < m; i++) {
        const F = fl.b[fl.p++], f = F & 127, B = gl.b, a = gl.p, S = (s, v) => s & 1 ? v : -v;
        let dx = 0, dy = 0;
        if (f < 10) {
          dy = S(f, ((f & 14) << 7) + B[a]);
          gl.p += 1;
        } else if (f < 20) {
          dx = S(f, (((f - 10) & 14) << 7) + B[a]);
          gl.p += 1;
        } else if (f < 84) {
          const u = f - 20;
          dx = S(f, 1 + (u & 48) + (B[a] >> 4));
          dy = S(f >> 1, 1 + ((u & 12) << 2) + (B[a] & 15));
          gl.p += 1;
        } else if (f < 120) {
          const u = f - 84;
          dx = S(f, 1 + (Math.floor(u / 12) << 8) + B[a]);
          dy = S(f >> 1, 1 + ((u % 12 >> 2) << 8) + B[a + 1]);
          gl.p += 2;
        } else if (f < 124) {
          dx = S(f, (B[a] << 4) + (B[a + 1] >> 4));
          dy = S(f >> 1, ((B[a + 1] & 15) << 8) + B[a + 2]);
          gl.p += 3;
        } else {
          dx = S(f, (B[a] << 8) + B[a + 1]);
          dy = S(f >> 1, (B[a + 2] << 8) + B[a + 3]);
          gl.p += 4;
        }
        x += dx;
        y += dy;
        q.push([x, y, F & 128 ? 0 : 1]);
      }
      all.push(q);
      if (q.length > 1) c.push(q);
    }
    W.push({ c, all, ins: code(short(gl)) });
  }
  return W;
}
