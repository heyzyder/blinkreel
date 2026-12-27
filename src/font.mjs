// Reads the films' own web fonts (woff) and turns text into outlines, spaced the way the browser spaces it
import fs from "node:fs";
import v8 from "node:v8";
import path from "node:path";
import zlib from "node:zlib";
import {createHash} from "node:crypto";
import {woff2} from "./woff2.mjs";
import {subst} from "./subst.mjs";
import {Fitter} from "./hint.mjs";
import {union} from "./union.mjs";
class Face {
  // light: a font known from the store; it is only read if a letter is missing there
  constructor(file, light) {
    this.file = file;
    if (light)
      Object.assign(this, light);
    else
      this.load();
  }
  load() {
    const file = this.file, b = fs.readFileSync(file), kind = b.toString("latin1", 0, 4);
    let T = {};
    if (kind === "wOF2") {
      const w = woff2(b);
      T = w.T;
      this.W = w.W;
      this.wide = w.wide;
      if (T.fvar) throw new Error("a font of changing weight: " + file);
    } else if (kind !== "wOFF") {
      const n = b.readUInt16BE(4);
      for (let i = 0; i < n; i++) {
        const o = 12 + i * 16, at = b.readUInt32BE(o + 8);
        T[b.toString("latin1", o, o + 4)] = b.subarray(at, at + b.readUInt32BE(o + 12));
      }
    } else
      for (let i = 0, n = b.readUInt16BE(12); i < n; i++) {
        const o = 44 + i * 20, tag = b.toString("latin1", o, o + 4), at = b.readUInt32BE(o + 4), cl = b.readUInt32BE(o + 8), ol = b.readUInt32BE(o + 12),
              raw = b.subarray(at, at + cl);
        T[tag] = cl < ol ? zlib.inflateSync(raw) : raw;
      }
    this.T = T;
    const h = T.head;
    this.upem = h.readUInt16BE(18);
    this.long = h.readInt16BE(50);
    this.nh = T.hhea.readUInt16BE(34);
    this.asc = T.hhea.readInt16BE(4);
    this.desc = -T.hhea.readInt16BE(6);
    const o2 = T["OS/2"];
    this.tyA = o2 ? o2.readInt16BE(68) : 0;
    this.tyD = o2 ? -o2.readInt16BE(70) : 0;
    if (!(this.tyA > 0 && this.tyA + this.tyD > 0)) {
      this.tyA = this.asc;
      this.tyD = this.desc;
    }
    this.n = T.maxp.readUInt16BE(4);
    this.map = this.cmap();
    this.G = new Map();
    this.kern = this.gpos();
    this.whole = !!(h.readUInt16BE(16) & 8);
    this.fits = this.whole || !!(T.fpgm && T.fpgm.length);
    this.sub = subst(this, this.T.GSUB);
  }
  cmap() {
    const c = this.T.cmap, m = new Map(), n = c.readUInt16BE(2);
    let best = -1;
    for (let i = 0; i < n; i++) {
      const o = c.readUInt32BE(4 + i * 8 + 4), f = c.readUInt16BE(o);
      if (f === 12) {
        best = o;
        break;
      }
      if (f === 4) best = o;
    }
    const o = best;
    if (c.readUInt16BE(o) === 12) {
      const g = c.readUInt32BE(o + 12);
      for (let i = 0; i < g; i++) {
        const a = c.readUInt32BE(o + 16 + i * 12), z = c.readUInt32BE(o + 20 + i * 12), s = c.readUInt32BE(o + 24 + i * 12);
        for (let k = a; k <= z; k++) m.set(k, s + k - a);
      }
    } else {
      const k = c.readUInt16BE(o + 6) / 2;
      for (let i = 0; i < k; i++) {
        const end = c.readUInt16BE(o + 14 + i * 2), st = c.readUInt16BE(o + 16 + k * 2 + i * 2), d = c.readInt16BE(o + 16 + k * 4 + i * 2),
              ro = o + 16 + k * 6 + i * 2, r = c.readUInt16BE(ro);
        for (let u = st; u <= end && u < 65535; u++) {
          let g = r ? c.readUInt16BE(ro + r + (u - st) * 2) : u;
          if (g) g = (g + d) & 65535;
          if (g) m.set(u, g);
        }
      }
    }
    return m;
  }
  adv(g) { return this.wide ? this.wide.readUInt16BE(Math.min(g, this.nh - 1) * 2) : this.T.hmtx.readUInt16BE(Math.min(g, this.nh - 1) * 4); }
  outline(g) {
    let r = this.G.get(g);
    if (!r) {
      r = [];
      this.shape(g, 1, 0, 0, 1, 0, 0, r);
      if (!this.fits) r = union(r);
      this.G.set(g, r);
    }
    return r;
  }  // contours of [x, y, on]
  shape(g, a, b, c, d, e, f, out) {
    let p, n, B;
    if (this.W) {
      const w = this.W[g];
      if (!w) return;
      if (w.c) {
        for (const k of w.c) out.push(k.map((q) => [a * q[0] + c * q[1] + e, b * q[0] + d * q[1] + f, q[2]]));
        return;
      }
      B = w.parts;
      p = 0;
      n = -1;
    } else {
      const L = this.T.loca, o = this.long ? L.readUInt32BE(g * 4) : L.readUInt16BE(g * 2) * 2,
            z = this.long ? L.readUInt32BE(g * 4 + 4) : L.readUInt16BE(g * 2 + 2) * 2;
      if (o === z) return;
      B = this.T.glyf;
      p = o;
      n = B.readInt16BE(p);
      p += 10;
    }
    if (n >= 0) {
      const end = [];
      for (let i = 0; i < n; i++, p += 2) end.push(B.readUInt16BE(p));
      p += 2 + B.readUInt16BE(p);
      const N = n ? end[n - 1] + 1 : 0, F = [];
      while (F.length < N) {
        const v = B[p++];
        F.push(v);
        if (v & 8) {
          let r = B[p++];
          while (r--) F.push(v);
        }
      }
      const X = [], Y = [];
      let v = 0;
      for (const q of F) {
        if (q & 2)
          v += q & 16 ? B[p++] : -B[p++];
        else if (!(q & 16)) {
          v += B.readInt16BE(p);
          p += 2;
        }
        X.push(v);
      }
      v = 0;
      for (const q of F) {
        if (q & 4)
          v += q & 32 ? B[p++] : -B[p++];
        else if (!(q & 32)) {
          v += B.readInt16BE(p);
          p += 2;
        }
        Y.push(v);
      }
      let s = 0;
      for (const t of end) {
        const k = [];
        for (let i = s; i <= t; i++) k.push([a * X[i] + c * Y[i] + e, b * X[i] + d * Y[i] + f, F[i] & 1]);
        s = t + 1;
        if (k.length > 1) out.push(k);
      }
    } else
      for (;;) {
        const fl = B.readUInt16BE(p), gi = B.readUInt16BE(p + 2);
        p += 4;
        let x, y, A = 1, C = 0, D = 0, E = 1;
        if (fl & 1) {
          x = B.readInt16BE(p);
          y = B.readInt16BE(p + 2);
          p += 4;
        } else {
          x = B.readInt8(p);
          y = B.readInt8(p + 1);
          p += 2;
        }
        const q = () => {
          const v = B.readInt16BE(p) / 16384;
          p += 2;
          return v;
        };
        if (fl & 8)
          A = E = q();
        else if (fl & 64) {
          A = q();
          E = q();
        } else if (fl & 128) {
          A = q();
          C = q();
          D = q();
          E = q();
        }
        this.shape(gi, a * A + c * C, b * A + d * C, a * D + c * E, b * D + d * E, a * x + c * y + e, b * x + d * y + f, out);
        if (!(fl & 32)) break;
      }
  }
  // a letter as the file has it, for the fitting programs: { c: all contours, ins: its program } or { parts: composite record, ins }
  raw(g) {
    if (this.W) {
      const w = this.W[g];
      return w ? w.parts ? w : { c: w.all, ins: w.ins } : null;
    }
    const L = this.T.loca, o = this.long ? L.readUInt32BE(g * 4) : L.readUInt16BE(g * 2) * 2,
          z = this.long ? L.readUInt32BE(g * 4 + 4) : L.readUInt16BE(g * 2 + 2) * 2;
    if (o === z) return null;
    const B = this.T.glyf;
    let p = o + 10;
    const n = B.readInt16BE(o);
    if (n < 0) {
      const a = p;
      let f, t = 0;
      do {
        f = B.readUInt16BE(p);
        p += 4 + (f & 1 ? 4 : 2) + (f & 8 ? 2 : f & 64 ? 4 : f & 128 ? 8 : 0);
        t |= f & 256;
      } while (f & 32);
      return { parts: B.subarray(a, p), ins: t ? B.subarray(p + 2, p + 2 + B.readUInt16BE(p)) : null };
    }
    const end = [];
    for (let i = 0; i < n; i++, p += 2) end.push(B.readUInt16BE(p));
    const k = B.readUInt16BE(p), ins = B.subarray(p + 2, p + 2 + k);
    p += 2 + k;
    const N = n ? end[n - 1] + 1 : 0, F = [];
    while (F.length < N) {
      const v = B[p++];
      F.push(v);
      if (v & 8) {
        let r = B[p++];
        while (r--) F.push(v);
      }
    }
    const X = [], Y = [];
    let v = 0;
    for (const q of F) {
      if (q & 2)
        v += q & 16 ? B[p++] : -B[p++];
      else if (!(q & 16)) {
        v += B.readInt16BE(p);
        p += 2;
      }
      X.push(v);
    }
    v = 0;
    for (const q of F) {
      if (q & 4)
        v += q & 32 ? B[p++] : -B[p++];
      else if (!(q & 32)) {
        v += B.readInt16BE(p);
        p += 2;
      }
      Y.push(v);
    }
    let s = 0;
    return {
      c: end.map((t) => {
        const q = [];
        for (; s <= t; s++) q.push([X[s], Y[s], F[s] & 1]);
        return q;
      }),
      ins
    };
  }
  cover(t, o) {
    const m = new Map(), f = t.readUInt16BE(o), n = t.readUInt16BE(o + 2);
    if (f === 1)
      for (let i = 0; i < n; i++) m.set(t.readUInt16BE(o + 4 + i * 2), i);
    else
      for (let i = 0; i < n; i++) {
        const a = t.readUInt16BE(o + 4 + i * 6), z = t.readUInt16BE(o + 6 + i * 6), s = t.readUInt16BE(o + 8 + i * 6);
        for (let g = a; g <= z; g++) m.set(g, s + g - a);
      }
    return m;
  }
  klass(t, o) {
    const m = new Map(), f = t.readUInt16BE(o);
    if (f === 1) {
      const s = t.readUInt16BE(o + 2), n = t.readUInt16BE(o + 4);
      for (let i = 0; i < n; i++) m.set(s + i, t.readUInt16BE(o + 6 + i * 2));
    } else {
      const n = t.readUInt16BE(o + 2);
      for (let i = 0; i < n; i++) {
        const a = t.readUInt16BE(o + 4 + i * 6), z = t.readUInt16BE(o + 6 + i * 6), c = t.readUInt16BE(o + 8 + i * 6);
        for (let g = a; g <= z; g++) m.set(g, c);
      }
    }
    return m;
  }
  look(t, tag) {
    if (!t) return [];
    const fl = t.readUInt16BE(6), ll = t.readUInt16BE(8), n = t.readUInt16BE(fl), S = new Set();
    for (let i = 0; i < n; i++)
      if (t.toString("latin1", fl + 2 + i * 6, fl + 6 + i * 6) === tag) {
        const o = fl + t.readUInt16BE(fl + 6 + i * 6), k = t.readUInt16BE(o + 2);
        for (let j = 0; j < k; j++) S.add(t.readUInt16BE(o + 4 + j * 2));
      }
    return [...S].sort((a, b) => a - b).map((i) => {
      const o = ll + t.readUInt16BE(ll + 2 + i * 2);
      let ty = t.readUInt16BE(o);
      const c = t.readUInt16BE(o + 4), subs = [];
      for (let j = 0; j < c; j++) {
        let s = o + t.readUInt16BE(o + 6 + j * 2);
        if (tag === "kern" && ty === 9 || tag === "liga" && ty === 7) {
          const e = t.readUInt16BE(s + 2);
          s += t.readUInt32BE(s + 4);
          subs.push([e, s]);
        } else
          subs.push([ty, s]);
      }
      return subs;
    });
  }
  gpos() {
    const t = this.T.GPOS, L = this.look(t, "kern");
    if (!L.length) {
      const m = this.pairs();
      return (a, b) => m.get(a * 65536 + b) || 0;
    }
    const pop = (v) => {
      let c = 0;
      for (; v; v &= v - 1) c++;
      return c;
    };
    const subs = L.map((l) => l.filter(([ty]) => ty === 2).map(([, s]) => {
      const f = t.readUInt16BE(s), cov = this.cover(t, s + t.readUInt16BE(s + 2)), v1 = t.readUInt16BE(s + 4), v2 = t.readUInt16BE(s + 6),
            sz = 2 * (pop(v1) + pop(v2)), ax = v1 & 4 ? 2 * pop(v1 & 3) : -1;
      if (f === 1) {
        const P = [];
        const n = t.readUInt16BE(s + 8);
        for (let i = 0; i < n; i++) {
          const o = s + t.readUInt16BE(s + 10 + i * 2), m = new Map(), k = t.readUInt16BE(o);
          for (let j = 0; j < k; j++) {
            const q = o + 2 + j * (2 + sz);
            m.set(t.readUInt16BE(q), ax < 0 ? 0 : t.readInt16BE(q + 2 + ax));
          }
          P.push(m);
        }
        return (a, b) => {
          const i = cov.get(a);
          return i === undefined ? undefined : P[i].get(b);
        };
      }
      const c1 = this.klass(t, s + t.readUInt16BE(s + 8)), c2 = this.klass(t, s + t.readUInt16BE(s + 10)), n2 = t.readUInt16BE(s + 14);
      return (a, b) => {
        if (!cov.has(a)) return undefined;
        const o = s + 16 + ((c1.get(a) || 0) * n2 + (c2.get(b) || 0)) * sz;
        return ax < 0 ? 0 : t.readInt16BE(o + ax);
      };
    }));
    const memo = new Map();
    return (a, b) => {
      const k = a * 65536 + b;
      let v = memo.get(k);
      if (v === undefined) {
        v = 0;
        for (const l of subs)
          for (const f of l) {
            const x = f(a, b);
            if (x !== undefined) {
              v += x;
              break;
            }
          }
        memo.set(k, v);
      }
      return v;
    };
  }
  // the older table of pair distances, for fonts without the newer one
  pairs() {
    const t = this.T.kern, m = new Map();
    if (!t || t.readUInt16BE(0)) return m;
    let o = 4;
    for (let i = 0; i < t.readUInt16BE(2); i++) {
      const c = t.readUInt16BE(o + 4);
      if ((c & 7) === 1 && c >> 8 === 0) {
        const n = t.readUInt16BE(o + 6);
        for (let k = 0, q = o + 14; k < n; k++, q += 6) {
          const id = t.readUInt32BE(q);
          m.set(id, (m.get(id) || 0) + t.readInt16BE(q + 4));
        }
      }
      o += t.readUInt16BE(o + 2);
    }
    return m;
  }
}
const faces = [], cache = new Map(), spec = new Map(), laid = new Map();
export function addCss(file) {
  const s = fs.readFileSync(file, "utf8"), dir = file.replace(/[^/\\]*$/, "");
  for (const m of s.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const g = (k) => (new RegExp(k + "\\s*:\\s*([^;]+)").exec(m[1]) || [])[1]?.trim(),
          u = [...m[1].matchAll(/url\(([^)]+)\)/g)].map((x) => dir + x[1].replace(/["']/g, "")).find((x) => /\.(woff2?|ttf|otf)$/i.test(x) && fs.existsSync(x));
    if (!u) continue;
    const f = u;
    if (faces.some((x) => x.f === f)) continue;
    const ur = g("unicode-range");
    faces.push({
      f,
      family: g("font-family").replace(/["']/g, "").toLowerCase(),
      weight: +g("font-weight") || 400,
      italic: g("font-style") === "italic",
      range: ur ? ur.split(",").map((r) => {
        const [a, b] = r.trim().replace(/^U\+/i, "").split("-");
        return [parseInt(a.replace(/\?/g, "0"), 16), parseInt((b || a).replace(/\?/g, "F"), 16)];
      }) :
                  null
    });
    laid.clear();
    spec.clear();
    store = null;
  }
}
export function addFace(file, family, d = {}) {
  const w = String(d.weight ?? 400), n = w === "normal" ? 400 : w === "bold" ? 700 : +w;
  if (n !== n) throw new Error("a font of changing weight: " + family);
  family = family.replace(/["']/g, "").toLowerCase();
  if (faces.some((x) => x.f === file && x.family === family)) return;
  faces.push({ f: file, family, weight: n, italic: d.style === "italic", range: null });
  laid.clear();
  spec.clear();
  store = null;
}
// a letter the film's own fonts lack comes from where Chrome on Windows takes it: its standard font, Times New Roman, else Segoe UI Symbol for the signs listed here (asked from Chrome itself), made bolder if need be
const
    SIGNS =
        "2196-2199 21a9-21aa 2328 232b-232f 23cf-23db 23e1-23e8 23ed-23ef 23f1-23f2 23f4-23ff 2425-2426 2440-244a 24c2 2596-259f 25b6 25c0 25fb-25fc 2600-2613 2616-261c 261e-2639 263d-263f 2641 2643-2647 2654-265f 2661-2662 2664 2667-2669 266c-266e 2670-267e 2680-2692 2694-26a0 26a2-26a9 26ac-26bc 26bf-26c3 26c6-26cd 26cf-26d3 26d5-26e9 26eb-26f1 26f4 26f6-26f8 26fb-26fc 26fe-2704 2706-2709 270e-2727 2729-274b 274d 274f-2752 2756 2758-2794 2798-27af 27b1-27be 2934-2935 2b00-2b1a 2b1d-2b4f 2b51-2b54 2b56-2b73 2b76-2b95 2b97-2bfd 2bff"
            .split(" ")
            .map((r) => r.split("-").map((x) => parseInt(x, 16))),
    WIN = (process.env.WINDIR || "C:/Windows") + "/Fonts/";
function borrowed(u, q) {
  const t = WIN + ["times", "timesbd", "timesi", "timesbi"][(q.w >= 600 ? 1 : 0) + (q.italic ? 2 : 0)] + ".ttf", f = face({ f: t });
  f.away = true;
  if (f.map.has(u)) return f;
  if (SIGNS.some(([a, b]) => u >= a && u <= (b ?? a))) {
    const k = "signs" + (q.w >= 600 ? "+" : "");
    let s = cache.get(k);
    if (!s) {
      cache.set(k, s = new Face(WIN + "seguisym.ttf"));
      s.away = true;
      s.bolder = q.w >= 600;
    } else if (!s.T)
      s.load();
    if (s.map.has(u)) return s;
  }
  return null;
}
// Skia's artificial bold: the outline with a line of this width around it
function bolder(c, size) {
  const h = size * (size <= 9 ? 1 / 24 : size >= 36 ? 1 / 32 : 1 / 24 + (size - 9) / 27 * (1 / 32 - 1 / 24)) / 2, out = [];
  let area = 0;
  const L = c.map((k) => {
    const v = [];
    for (const s of k) { v.push(s); }
    let a = 0;
    for (let i = 0; i < v.length; i++) {
      const p = v[i], q = v[(i + 1) % v.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    area += a;
    return v;
  });
  const add = (P) => {
    let a = 0;
    for (let i = 0; i < P.length; i++) {
      const p = P[i], q = P[(i + 1) % P.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    if (Math.abs(a) > 1e-9) out.push(a * area < 0 ? P.reverse() : P);
  };
  for (const v of L) {
    const k = v.filter((p, i) => {
      const q = v[(i + 1) % v.length];
      return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6;
    }),
          N = k.map((p, i) => {
            const q = k[(i + 1) % k.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
            return [-(q[1] - p[1]) / l * h, (q[0] - p[0]) / l * h];
          });
    k.forEach((p, i) => {
      const q = k[(i + 1) % k.length], m = N[i];
      add([[p[0] + m[0], p[1] + m[1]], [q[0] + m[0], q[1] + m[1]], [q[0] - m[0], q[1] - m[1]], [p[0] - m[0], p[1] - m[1]]]);
      let a = m, b = N[(i + 1) % k.length];
      const x = a[0] * b[1] - a[1] * b[0];
      if (x > 0) {
        a = [-a[0], -a[1]];
        b = [-b[0], -b[1]];
      }
      const e = 1 + (a[0] * b[0] + a[1] * b[1]) / (h * h), P = [[q[0], q[1]], [q[0] + a[0], q[1] + a[1]]];
      if (e > .125) P.push([q[0] + (a[0] + b[0]) / e, q[1] + (a[1] + b[1]) / e]);
      P.push([q[0] + b[0], q[1] + b[1]]);
      add(P);
    });
  }
  return out;
}
const face = (e) => {
  let f = cache.get(e.f);
  if (!f)
    cache.set(e.f, f = new Face(e.f));
  else if (!f.T)
    f.load();
  return f;
};
// The store: the laid out lines and fitted letters of a film, one small file per film and set of fonts, so that a fresh process need not unpack fonts and build letters again in every thread.
// A line is found by its exact font, spacing and words; other font files or another version of this code never match.
let store = null, fresh = 0;
const mark = (f) => {
  const s = fs.statSync(f);
  return s.size + "-" + s.mtimeMs;
};
function fetch_() {
  store = false;
  if (!film || process.env.BLINK_NOSTORE) return;
  const h = createHash("sha1");
  for (const f of ["font.mjs", "subst.mjs", "woff2.mjs", "hint.mjs", "union.mjs"]) h.update(mark(path.join(import.meta.dirname, f)));
  h.update(film + JSON.stringify(faces));
  store = path.join(import.meta.dirname, "../cache/letters", h.digest("hex").slice(0, 20) + ".bin");
  let d;
  try {
    d = v8.deserialize(fs.readFileSync(store));
    if (d.faces.some((f) => mark(f.file) !== f.mark)) return;
  } catch { return; }
  const F = d.faces.map((f) => {
    let x = cache.get(f.key);
    if (!x) cache.set(f.key, x = new Face(f.file, f.light));
    return x;
  });
  for (const [k, r] of d.lines) {
    const G = r.GL;
    for (let i = 3; i < G.length; i += 5) G[i] = F[G[i]];
    laid.set(k, r);
  }
  for (const [f, m] of d.fits) fits.set(F[f].id ??= ++ids, m);
}
let film = null;
export const forFilm = (f) => {
  film = path.resolve(f);
  store = null;
};
// what this thread had to build itself, to be joined with what the others built and written down when the film is finished
export function built() {
  if (!fresh || !store) return null;
  const K = [...cache], at = new Map(K.map(([, f], i) => [f, i])), byId = new Map(K.map(([, f], i) => [f.id, i]));
  return {
    store,
    faces:
        K.map(([key, f]) => ({ key, file: f.file, mark: mark(f.file), light: { upem: f.upem, fits: f.fits, whole: f.whole, away: f.away, bolder: f.bolder } })),
    lines: [...laid].map(([k, r]) => {
      const { was, ...q } = r;
      return [k, {...q, GL: q.GL.map((v, i) => i % 5 === 3 ? at.get(v) : v) }];
    }),
    fits: [...fits].filter(([id]) => byId.has(id)).map(([id, m]) => [byId.get(id), m])
  };
}
export function join(all) {
  const by = new Map();
  for (const a of all)
    if (a) (by.get(a.store) || by.set(a.store, []).get(a.store)).push(a);
  for (const [file, L] of by) {
    const F = new Map(), faces = [], lines = new Map(), ft = new Map();
    for (const a of L) {
      const n = a.faces.map((f) => {
        let i = F.get(f.key);
        if (i === undefined) {
          F.set(f.key, i = faces.length);
          faces.push(f);
        }
        return i;
      });
      for (const [k, r] of a.lines)
        if (!lines.has(k)) {
          for (let i = 3; i < r.GL.length; i += 5) r.GL[i] = n[r.GL[i]];
          lines.set(k, r);
        }
      for (const [f, m] of a.fits) {
        let t = ft.get(n[f]);
        if (!t) ft.set(n[f], t = new Map());
        for (const [k, r] of m) t.set(k, r);
      }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + ".new", v8.serialize({ faces, lines: [...lines], fits: [...ft] }));
    fs.renameSync(file + ".new", file);
  }
}
export const lines = () => [...laid].map(([k, r]) => [k, r.width]), known = () => faces;
const hundredths = (v) => Math.fround(Math.floor(Math.fround(Math.fround(v) * 100)) / 100);  // Chrome cuts font sizes to hundredths, twice
export function parse(font) {
  let r = spec.get(font);
  if (r) return r;
  const m = /^(?:(italic|oblique|normal)\s+)?(?:(bold|bolder|normal|\d+)\s+)?([\d.]+)px\s+(.+)$/.exec(font);
  if (!m) throw new Error("font not understood: " + font);
  const w = m[2] === "bold"                   ? 700 :
      m[2] === undefined || m[2] === "normal" ? 400 :
                                                +m[2] || 700,
        it = m[1] === "italic", fam = m[4].split(",").map((x) => x.trim().replace(/["']/g, "").toLowerCase());
  let list = null;
  for (const f of fam) {
    const c = faces.filter((x) => x.family === f);
    if (c.length) {
      const ws = [...new Set(c.map((x) => x.weight))].sort((a, b) => a - b),
            pick = w >= 500 ? ws.find((x) => x >= w) ?? ws[ws.length - 1] : [...ws].reverse().find((x) => x <= w) ?? ws[0],
            st = c.filter((x) => x.weight === pick);
      list = st.filter((x) => x.italic === it);
      if (!list.length) list = st;
      if (w >= 600 && pick < 600) list.fake = true;
      break;
    }
  }
  r = { size: hundredths(hundredths(+m[3])), list, fam, w, italic: it };
  spec.set(font, r);
  return r;
}
// a contour as short straight lines
const straight = (c) => {
  const n = c.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = c[i], a = c[(i + n - 1) % n], b = c[(i + 1) % n];
    if (p[2]) {
      out.push([p[0], p[1]]);
      continue;
    }
    const s = a[2] ? a : [(a[0] + p[0]) / 2, (a[1] + p[1]) / 2], e = b[2] ? b : [(b[0] + p[0]) / 2, (b[1] + p[1]) / 2];
    for (let k = a[2] ? 1 : 0; k < 8; k++) {
      const t = k / 8;
      out.push([(1 - t) * (1 - t) * s[0] + 2 * t * (1 - t) * p[0] + t * t * e[0], (1 - t) * (1 - t) * s[1] + 2 * t * (1 - t) * p[1] + t * t * e[1]]);
    }
  }
  return out;
};
// Chrome shapes each word on its own: no pair distance and no exchange reaches over a space
// a contour as drawing commands, y downwards: 0 start, 1 line, 2 curve, 4 close
function trace(c, V, s) {
  const n = c.length, P = (j) => c[(j + n) % n];
  let st = c.findIndex((p) => p[2]);
  let sx, sy;
  if (st < 0) {
    st = 0;
    sx = (P(0)[0] + P(-1)[0]) / 2;
    sy = (P(0)[1] + P(-1)[1]) / 2;
    st = -1;
  } else {
    sx = P(st)[0];
    sy = P(st)[1];
  }
  V.push(0, sx * s, -sy * s);
  for (let j = 1; j <= n; j++) {
    const p = P(st + j);
    if (p[2])
      V.push(1, p[0] * s, -p[1] * s);
    else {
      const z = P(st + j + 1);
      let ex, ey;
      if (z[2]) {
        ex = z[0];
        ey = z[1];
        j++;
      } else {
        ex = (p[0] + z[0]) / 2;
        ey = (p[1] + z[1]) / 2;
      }
      if (st < 0 && j >= n) {
        ex = sx;
        ey = sy;
      }
      V.push(2, p[0] * s, -p[1] * s, ex * s, -ey * s);
    }
  }
  V.push(4);
}
// the line laid out once per font, spacing and words: width and the outlines in pixels, baseline at 0
export function lay(font, str, spacing) {
  if (store === null) fetch_();
  const key = font + "|" + spacing + "|" + str;
  let r = laid.get(key);
  if (r) return r;
  fresh++;
  const q = parse(font);
  if (!q.list) throw new Error("no such font here: " + font);
  if (q.list.fake) throw new Error("this font would need artificial bold: " + font);
  const g = [];
  let main = face(q.list[0]);
  for (const ch of str.replace(/[\t\n\v\f\r]/g, " ")) {
    const u = ch.codePointAt(0);
    let e = null;
    for (const x of q.list)
      if ((!x.range || x.range.some(([a, b]) => u >= a && u <= b)) && face(x).map.has(u)) {
        e = x;
        break;
      }
    if (!e)
      for (const x of q.list)
        if (face(x).map.has(u)) {
          e = x;
          break;
        }
    const f = e ? face(e) : borrowed(u, q);
    if (!f) throw new Error(`no letter for U+${u.toString(16)} in ${font}`);
    g.push({ f, i: f.map.get(u), sp: u === 32 });
  }
  for (let i = 0; i < g.length;) {
    let j = i;
    while (j < g.length && g[j].f === g[i].f && !g[j].sp && !g[i].sp) j++;
    if (j === i) {
      i++;
      continue;
    }
    const f = g[i].f, to = f.away ? null : f.sub(g.slice(i, j).map((x) => x.i), !spacing);
    if (to) {
      g.splice(i, j - i, ...to.map((x) => ({ f, i: x })));
      j = i + to.length;
    }
    i = j;
  }
  let x = 0;
  const V = [];
  let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9;
  const S = (f) => q.size / f.upem;
  const GL = [];
  g.forEach(({ f, i, sp }, k) => {
    const s = S(f), v0 = V.length, flat = [];
    let gx0 = 1e9, gy0 = 1e9, gx1 = -1e9, gy1 = -1e9;
    for (const c of f.outline(i)) {
      trace(c, V, s);
      if (f.bolder) flat.push(c);
      for (const p of c) {
        gx0 = Math.min(gx0, p[0] * s);
        gx1 = Math.max(gx1, p[0] * s);
        gy0 = Math.min(gy0, -p[1] * s);
        gy1 = Math.max(gy1, -p[1] * s);
      }
    }
    if (gx1 >= gx0) {
      const o = q.size * .0011;
      bx0 = Math.min(bx0, x + Math.floor(gx0 - .25));
      bx1 = Math.max(bx1, x + Math.ceil(gx1 + .25));
      by0 = Math.min(by0, -Math.ceil(-gy0 - o));
      by1 = Math.max(by1, Math.ceil(gy1 - o));
    }
    if (flat.length)
      for (const P of bolder(flat.map((c) => straight(c).map(([X, Y]) => [X * s, -Y * s])), q.size)) {
        P.forEach(([X, Y], j) => V.push(j ? 1 : 0, X, Y));
        V.push(4);
      }
    if (V.length > v0) GL.push(v0, V.length, x, f, i);
    x += f.adv(i) * s + spacing;
    const nx = g[k + 1];
    if (nx && nx.f === f && !nx.sp && !sp) x += f.kern(i, nx.i) * s;
  });
  // Chrome keeps these heights in 1/64 pixels: the part above the line and the font size are rounded, the part below is what is left
  const m = main, sc = q.size / m.upem, up = Math.round(m.tyA / (m.tyA + m.tyD) * q.size * 64) / 64, low = Math.round(q.size * 64) / 64 - up;
  r = {
    width: x,
    V: new Float64Array(V),
    GL,
    asc: Math.round(m.asc * sc),
    desc: Math.round(m.desc * sc),
    mid: (up - low) / 2,
    up,
    low,
    box: [bx0, by0, bx1, by1]
  };
  laid.set(key, r);
  return r;
}
// the font as the plain file Windows can read
export function sfnt(f) {
  const T = f.T, tags = Object.keys(T).sort(), n = tags.length;
  let at = 12 + n * 16, e = Math.floor(Math.log2(n));
  const h = Buffer.alloc(at), out = [h];
  h.writeUInt32BE(T["CFF "] ? 0x4f54544f : 0x00010000, 0);
  h.writeUInt16BE(n, 4);
  h.writeUInt16BE(16 << e, 6);
  h.writeUInt16BE(e, 8);
  h.writeUInt16BE(n * 16 - (16 << e), 10);
  tags.forEach((t, i) => {
    const b = T[t], o = 12 + i * 16, p = Buffer.alloc((b.length + 3) & ~3);
    b.copy(p);
    let s = 0;
    for (let k = 0; k < p.length; k += 4) s = (s + p.readUInt32BE(k)) >>> 0;
    h.write(t, o, "latin1");
    h.writeUInt32BE(s, o + 4);
    h.writeUInt32BE(at, o + 8);
    h.writeUInt32BE(b.length, o + 12);
    out.push(p);
    at += p.length;
  });
  return Buffer.concat(out);
}
export const faceFor = (font, ch) => {
  const q = parse(font), u = ch.codePointAt(0);
  for (const x of q.list)
    if ((!x.range || x.range.some(([a, b]) => u >= a && u <= b)) && face(x).map.has(u)) return { f: face(x), g: face(x).map.get(u) };
};
// Letters that stand upright are fitted to whole pixel lines by the programs in their font (hint.mjs), as Chrome does it: only their heights change. Gives the fitted height (downwards, in pixels) of every place in the letter's commands.
// A font can ask for whole sizes; then only the heights follow the whole size, the widths keep the exact one.
let ids = 0;
const fits = new Map();
export function fit(f, i, size) {
  const key = f.id ??= ++ids;
  let m = fits.get(key);
  if (!m) fits.set(key, m = new Map());
  const p = f.whole ? Math.max(1, Math.round(size)) * 64 : Math.floor(size * 64 + .5), k = p * 65536 + i;
  let r = m.get(k);
  if (r) return r;
  fresh++;
  if (!f.T) f.load();
  const V = [], O = [];
  for (const c of (f.fitter ??= new Fitter(f)).glyph(i, p / 64)) trace(c, V, 1);
  for (const c of f.outline(i)) trace(c, O, 1);
  if (V.length !== O.length) throw new Error("a fitted letter has other points: " + f.file);
  const Y = [];
  for (let j = 0; j < V.length;) {
    const q = V[j++];
    if (q !== O[j - 1]) throw new Error("a fitted letter has other lines: " + f.file);
    for (let n = q === 4 ? 0 : q < 2 ? 1 : q; n--; j += 2) Y.push(V[j + 1]);
  }
  r = new Float64Array(Y);
  m.set(k, r);
  return r;
}
