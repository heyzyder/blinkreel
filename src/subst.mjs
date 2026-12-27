// The letter exchanges a font asks for (its GSUB table): joined letters, and other forms of a letter beside certain neighbours. Gives a function (letters, joined) => letters
export function subst(f, t) {
  const u = (o) => t.readUInt16BE(o);
  if (!t) return (g) => g;
  const SL = u(4), FL = u(6), LL = u(8);
  let sc = null;
  for (const want of ["latn", "DFLT"])
    for (let i = 0; i < u(SL) && sc === null; i++)
      if (t.toString("latin1", SL + 2 + i * 6, SL + 6 + i * 6) === want) sc = SL + u(SL + 6 + i * 6);
  if (sc === null || !u(sc)) return (g) => g;
  const lang = sc + u(sc), by = {};
  const add = (i) => {
    const o = FL + 2 + i * 6, tag = t.toString("latin1", o, o + 4), q = FL + u(o + 4);
    for (let j = 0; j < u(q + 2); j++) (by[tag] ||= []).push(u(q + 4 + j * 2));
  };
  if (u(lang + 2) !== 65535) add(u(lang + 2));
  for (let i = 0; i < u(lang + 4); i++) add(u(lang + 6 + i * 2));
  const L = new Map(), look = (i) => {
    let r = L.get(i);
    if (!r) {
      const o = LL + u(LL + 2 + i * 2), ty = u(o);
      r = [];
      for (let j = 0; j < u(o + 4); j++) {
        let s = o + u(o + 6 + j * 2), k = ty;
        if (k === 7) {
          k = u(s + 2);
          s += t.readUInt32BE(s + 4);
        }
        r.push(sub(k, s));
      }
      L.set(i, r);
    }
    return r;
  };
  const cov = (o) => f.cover(t, o), kl = (o) => f.klass(t, o), list = (o, n) => Array.from({ length: n }, (_, i) => u(o + i * 2)),
        recs = (o, n) => Array.from({ length: n }, (_, i) => [u(o + i * 4), u(o + 2 + i * 4)]);
  const chain = (g, p, back, inp, fwd, rec) => {
    if (p + inp.length + fwd.length > g.length || back.length > p) return -1;
    for (let i = 0; i < inp.length; i++)
      if (!inp[i](g[p + i])) return -1;
    for (let i = 0; i < back.length; i++)
      if (!back[i](g[p - 1 - i])) return -1;
    for (let i = 0; i < fwd.length; i++)
      if (!fwd[i](g[p + inp.length + i])) return -1;
    let end = p + inp.length;
    for (const [at, l] of rec) {
      const n = g.length;
      one(look(l), g, p + at);
      end += g.length - n;
    }
    return Math.max(end, p + 1);
  };
  const rules = (s, at, make) => {
    const o = u(at);
    if (!o) return [];
    const q = s + o;
    return list(q + 2, u(q)).map((r) => make(q + r));
  }, is = (v) => (x) => x === v, inK = (m, v) => (x) => (m.get(x) || 0) === v, inC = (m) => (x) => m.has(x);
  function sub(ty, s) {
    const F = u(s);
    if (ty === 1) {
      const c = cov(s + u(s + 2));
      return (g, p) => {
        const i = c.get(g[p]);
        if (i === undefined) return -1;
        g[p] = F === 1 ? (g[p] + t.readInt16BE(s + 4)) & 65535 : u(s + 6 + i * 2);
        return p + 1;
      };
    }
    if (ty === 2) {
      const c = cov(s + u(s + 2));
      return (g, p) => {
        const i = c.get(g[p]);
        if (i === undefined) return -1;
        const o = s + u(s + 6 + i * 2), r = list(o + 2, u(o));
        g.splice(p, 1, ...r);
        return p + r.length;
      };
    }
    if (ty === 4) {
      const c = cov(s + u(s + 2));
      return (g, p) => {
        const i = c.get(g[p]);
        if (i === undefined) return -1;
        const o = s + u(s + 6 + i * 2);
        for (let j = 0; j < u(o); j++) {
          const q = o + u(o + 2 + j * 2), k = u(q + 2);
          if (p + k > g.length) continue;
          let m = 1;
          while (m < k && g[p + m] === u(q + 2 + m * 2)) m++;
          if (m === k) {
            g.splice(p, k, u(q));
            return p + 1;
          }
        }
        return -1;
      };
    }
    if (ty === 5 || ty === 6) {
      const six = ty === 6;
      if (F === 3) {
        let o = s + 2;
        const part = () => {
          const n = u(o), r = list(o + 2, n).map((x) => inC(cov(s + x)));
          o += 2 + n * 2;
          return r;
        };
        let b = [], i, w = [], r;
        if (six) {
          b = part();
          i = part();
          w = part();
          r = recs(o + 2, u(o));
        } else {
          const n = u(o), k = u(o + 2);
          i = list(o + 4, n).map((x) => inC(cov(s + x)));
          r = recs(o + 4 + n * 2, k);
        }
        return (g, p) => chain(g, p, b, i, w, r);
      }
      const c = cov(s + u(s + 2)), kb = F === 2 && six ? kl(s + u(s + 4)) : null, ki = F === 2 ? kl(s + u(s + (six ? 6 : 4))) : null,
            kf = F === 2 && six ? kl(s + u(s + 8)) : null,
            from = s +
          (F === 1 ? 4 :
               six ? 10 :
                     6),
            T = (m) => F === 1 ? is : (v) => inK(m, v);
      const read = (o) => {
        let b = [], w = [], i, r;
        if (six) {
          let n = u(o);
          b = list(o + 2, n).map(T(kb));
          o += 2 + n * 2;
          n = u(o);
          i = list(o + 2, n - 1).map(T(ki));
          o += n * 2;
          n = u(o);
          w = list(o + 2, n).map(T(kf));
          o += 2 + n * 2;
          r = recs(o + 2, u(o));
        } else {
          const n = u(o);
          i = list(o + 4, n - 1).map(T(ki));
          r = recs(o + 2 + n * 2, u(o + 2));
        }
        return [b, i, w, r];
      }, sets = list(from + 2, u(from)).map((_, i) => rules(s, from + 2 + i * 2, read)), any = () => true;
      return (g, p) => {
        const i = c.get(g[p]);
        if (i === undefined) return -1;
        for (const [b, q, w, r] of sets[F === 1 ? i : ki.get(g[p]) || 0] || []) {
          const e = chain(g, p, b, [any, ...q], w, r);
          if (e >= 0) return e;
        }
        return -1;
      };
    }
    return () => -1;
  }
  const one = (l, g, p) => {
    for (const s of l) {
      const e = s(g, p);
      if (e >= 0) return e;
    }
    return -1;
  }, run = (tags, g) => {
    for (const i of [...new Set(tags.flatMap((x) => by[x] || []))].sort((a, b) => a - b)) {
      const l = look(i);
      for (let p = 0; p < g.length;) {
        const e = one(l, g, p);
        p = e >= 0 ? e : p + 1;
      }
    }
  };
  return (g, joined) => {
    const r = [...g];
    run(["ccmp"], r);
    run(joined ? ["rlig", "rclt", "calt", "clig", "liga"] : ["rlig", "rclt"], r);
    return r;
  };
}
