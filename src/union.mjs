// Letters made of parts that lie over each other, as one outline. The card adds up the areas of the parts, so two edges in the same place would darken the half covered pixels of an edge twice.
// contours: [[x, y, on], ...] in font units, curves of three points. Gives the same contours back if nothing overlaps, or if the pieces do not join up again.
const at = (p, t) => {
  if (p.length === 2) return [p[0][0] + (p[1][0] - p[0][0]) * t, p[0][1] + (p[1][1] - p[0][1]) * t];
  const u = 1 - t;
  return [u * u * p[0][0] + 2 * u * t * p[1][0] + t * t * p[2][0], u * u * p[0][1] + 2 * u * t * p[1][1] + t * t * p[2][1]];
};
const cut = (p, a, b) => {
  if (p.length === 2) return [at(p, a), at(p, b)];
  const m = (s, t) =>
      [(1 - s) * (1 - t) * p[0][0] + ((1 - s) * t + s * (1 - t)) * p[1][0] + s * t * p[2][0],
       (1 - s) * (1 - t) * p[0][1] + ((1 - s) * t + s * (1 - t)) * p[1][1] + s * t * p[2][1]];
  return [m(a, a), m(a, b), m(b, b)];
};
const N = 24, near = (a, b, e) => Math.abs(a[0] - b[0]) <= e && Math.abs(a[1] - b[1]) <= e;
export function union(contours) {
  const S = [], poly = [];
  for (const c of contours) {
    const P = [];
    c.forEach((p, i) => {
      const q = c[(i + 1) % c.length];
      P.push(p);
      if (!p[2] && !q[2]) P.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, 1]);
    });
    const n = P.length, s = P.findIndex((p) => p[2]);
    if (s < 0) return contours;
    const L = [];
    for (let j = 0; j < n;) {
      const a = P[(s + j) % n], b = P[(s + j + 1) % n];
      let p;
      if (b[2]) {
        p = [a, b];
        j++;
      } else {
        p = [a, b, P[(s + j + 2) % n]];
        j += 2;
      }
      if (near(p[0], p[p.length - 1], 1e-9) && p.length === 2) continue;
      S.push({ p, cuts: [0, 1] });
      for (let k = 0; k < (p.length === 2 ? 1 : N); k++) L.push(at(p, p.length === 2 ? 0 : k / N));
    }
    poly.push(L);
  }
  for (const s of S) {
    s.q = [];
    const n = s.p.length === 2 ? 1 : N;
    for (let k = 0; k <= n; k++) s.q.push(at(s.p, k / n));
    s.b = [Math.min(...s.q.map((v) => v[0])), Math.min(...s.q.map((v) => v[1])), Math.max(...s.q.map((v) => v[0])), Math.max(...s.q.map((v) => v[1]))];
  }
  // where pieces meet or run along each other
  let met = false;
  for (let i = 0; i < S.length; i++)
    for (let j = i + 1; j < S.length; j++) {
      const a = S[i], b = S[j];
      if (a.b[0] > b.b[2] + .01 || b.b[0] > a.b[2] + .01 || a.b[1] > b.b[3] + .01 || b.b[1] > a.b[3] + .01) continue;
      const A = a.q.length - 1, B = b.q.length - 1;
      for (let k = 0; k < A; k++)
        for (let l = 0; l < B; l++) {
          const [x0, y0] = a.q[k], [x1, y1] = a.q[k + 1], [u0, v0] = b.q[l], [u1, v1] = b.q[l + 1], dx = x1 - x0, dy = y1 - y0, ex = u1 - u0, ey = v1 - v0,
                     det = dx * ey - dy * ex, la = dx * dx + dy * dy, lb = ex * ex + ey * ey;
          if (!la || !lb) continue;
          if (Math.abs(det) < 1e-9 * Math.sqrt(la * lb)) {
            if (Math.abs((u0 - x0) * dy - (v0 - y0) * dx) > .02 * Math.sqrt(la)) continue;
            for (const [u, v] of [[u0, v0], [u1, v1]]) {
              const t = ((u - x0) * dx + (v - y0) * dy) / la;
              if (t > 1e-6 && t < 1 - 1e-6) a.cuts.push((k + t) / A), met = true;
            }
            for (const [x, y] of [[x0, y0], [x1, y1]]) {
              const t = ((x - u0) * ex + (y - v0) * ey) / lb;
              if (t > 1e-6 && t < 1 - 1e-6) b.cuts.push((l + t) / B), met = true;
            }
            continue;
          }
          const t = ((u0 - x0) * ey - (v0 - y0) * ex) / det, r = ((u0 - x0) * dy - (v0 - y0) * dx) / det;
          if (t < -1e-6 || t > 1 + 1e-6 || r < -1e-6 || r > 1 + 1e-6) continue;
          const T = (k + t) / A, U = (l + r) / B, et = T < 1e-5 || T > 1 - 1e-5, eu = U < 1e-5 || U > 1 - 1e-5;
          if (et && eu) continue;
          met = true;
          if (!et) a.cuts.push(T);
          if (!eu) b.cuts.push(U);
        }
    }
  if (!met) return contours;
  const turns = (x, y) => {
    let w = 0;
    for (const L of poly)
      for (let i = 0, n = L.length; i < n; i++) {
        const [a, b] = L[i], [c, d] = L[(i + 1) % n];
        if (b <= y ? d > y && (c - a) * (y - b) - (x - a) * (d - b) > 0 : d <= y && (c - a) * (y - b) - (x - a) * (d - b) < 0) w += b <= y ? 1 : -1;
      }
    return w;
  };
  const nodes = [], node = (p) => {
    let i = nodes.findIndex((q) => near(p, q, .08));
    if (i < 0) i = nodes.push(p) - 1;
    return i;
  }, out = [], seen = new Map();
  let gone = false;
  for (const s of S) {
    const T = [...new Set(s.cuts)].sort((a, b) => a - b);
    for (let i = 0; i + 1 < T.length; i++) {
      if (T[i + 1] - T[i] < 1e-5) continue;
      const p = cut(s.p, T[i], T[i + 1]), a = node(p[0]), b = node(p[p.length - 1]);
      if (a === b && (p.length === 2 || Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]) < .2)) continue;
      const m = at(p, .5), d0 = at(p, .49), d1 = at(p, .51), l = Math.hypot(d1[0] - d0[0], d1[1] - d0[1]) || 1, nx = -(d1[1] - d0[1]) / l * .3,
            ny = (d1[0] - d0[0]) / l * .3;
      if (!turns(m[0] + nx, m[1] + ny) === !turns(m[0] - nx, m[1] - ny)) {
        gone = true;
        continue;
      }
      const key = a + ">" + b, o = seen.get(key);
      if (o && o.some((q) => near(q, m, .3))) {
        gone = true;
        continue;
      }
      if (o)
        o.push(m);
      else
        seen.set(key, [m]);
      out.push({ a, b, p });
    }
  }
  if (!gone) return contours;
  const from = new Map();
  for (const e of out) (from.get(e.a) || from.set(e.a, []).get(e.a)).push(e);
  const R = [];
  for (const e0 of out) {
    if (e0.used) continue;
    const c = [];
    let e = e0;
    for (;;) {
      e.used = true;
      c.push([...nodes[e.a], 1]);
      if (e.p.length === 3) c.push([...e.p[1], 0]);
      if (e.b === e0.a) break;
      const next = (from.get(e.b) || []).filter((q) => !q.used);
      if (!next.length) return contours;
      const [ux, uy] = [nodes[e.b][0] - e.p[e.p.length - 2][0], nodes[e.b][1] - e.p[e.p.length - 2][1]];
      e = next.length === 1 ?
          next[0] :
          next.map(
                  (q) =>
                      [Math.atan2(ux * (q.p[1][1] - q.p[0][1]) - uy * (q.p[1][0] - q.p[0][0]), ux * (q.p[1][0] - q.p[0][0]) + uy * (q.p[1][1] - q.p[0][1])), q])
              .sort((a, b) => a[0] - b[0])[0][1];
    }
    if (c.length > 1) R.push(c);
  }
  return R;
}
