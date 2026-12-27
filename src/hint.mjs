// Runs the fitting programs a TrueType font carries (one for the font, one per size, one per letter), the way Chrome does for upright text: points may move up and down only.
// new Fitter(font).glyph(letter, size) gives the letter's contours [[x, y, on], ...] in pixels, y upwards, points in the order of Face.outline().
// All arithmetic is in whole numbers, 1/64 pixel for places, 1/16384 for directions, 1/65536 for scales.
const mulFix = (a, b) => {
  const p = Math.abs(a) * Math.abs(b), r = Math.floor((p + 32768) / 65536);
  return (a < 0) !== (b < 0) ? -r : r;
};
const divFix = (a, b) => {
  if (!b) return 0x7fffffff;
  const r = Math.floor((Math.abs(a) * 65536 + Math.floor(Math.abs(b) / 2)) / Math.abs(b));
  return (a < 0) !== (b < 0) ? -r : r;
};
const mulDiv = (a, b, c) => {
  if (!c) return 0x7fffffff;
  const r = Math.floor((Math.abs(a) * Math.abs(b) + Math.floor(Math.abs(c) / 2)) / Math.abs(c));
  return ((a < 0) !== (b < 0)) !== (c < 0) ? -r : r;
};
const mul14 = (a, b) => {
  const p = a * b;
  return Math.floor((p + 0x2000 + (p < 0 ? -1 : 0)) / 16384);
}, dot14 = (ax, ay, bx, by) => {
  const p = ax * bx + ay * by;
  return Math.floor((p + 0x2000 + (p < 0 ? -1 : 0)) / 16384);
};
const pixRound = (v) => Math.floor((v + 32) / 64) * 64, pixFloor = (v) => Math.floor(v / 64) * 64, pixCeil = (v) => Math.ceil(v / 64) * 64;
class Zone {
  constructor(n) {
    this.n = n;
    for (const k of ["ox", "oy", "x", "y", "ux", "uy"]) this[k] = new Float64Array(n);
    this.t = new Uint8Array(n);
    this.on = new Uint8Array(n);
    this.ends = [];
  }
  copy() {
    const z = new Zone(this.n);
    for (const k of ["ox", "oy", "x", "y", "ux", "uy", "t", "on"]) z[k].set(this[k]);
    return z;
  }
}
const START = () => ({
  rp0: 0,
  rp1: 0,
  rp2: 0,
  px: 16384,
  py: 0,
  dx: 16384,
  dy: 0,
  fx: 16384,
  fy: 0,
  loop: 1,
  min: 64,
  round: 1,
  flip: true,
  cut: 68,
  swc: 0,
  sw: 0,
  db: 9,
  ds: 3,
  ctl: 0,
  z0: 1,
  z1: 1,
  z2: 1
});

// one run of a program. M: the machine (font, size, tables), code: the bytes, zone: the letter's points or null, where: "font", "size" or "letter"
function run(M, code, zone, where, composite = false) {
  const g = where === "letter" && !(M.gs.ctl & 2) ? {...M.gs } : START();
  if (where === "letter") g.ctl = M.gs.ctl;
  const S = [], tw = M.tw, cvt = M.cvt, st = M.store, pt = zone || new Zone(0), scale = M.scale;
  let calm = !(g.ctl & 4), ix = false, iy = false, steps = 0, per = 64, phase = 0, thresh = 0, fp = 0;
  const zp = (k) => k ? pt : tw;
  let z0 = zp(g.z0), z1 = zp(g.z1), z2 = zp(g.z2);
  const fdp = () => {
    fp = Math.round((g.px * g.fx + g.py * g.fy) / 16384);
    if (Math.abs(fp) < 0x400) fp = 16384;
  };
  fdp();
  const proj = (x, y) => g.px === 16384 ? x :
      g.py === 16384                    ? y :
                                          dot14(x, y, g.px, g.py),
        dual = (x, y) => g.dx === 16384 ? x :
      g.dy === 16384                    ? y :
                                          dot14(x, y, g.dx, g.dy);
  const move = (z, p, d) => {
    if (p >= z.n) return;
    if (g.fx) {
      if (!calm) z.x[p] += mulDiv(d, g.fx, fp);
      z.t[p] |= 1;
    }
    if (g.fy) {
      if (!(calm && ix && iy)) z.y[p] += fp === 16384 && g.fy === 16384 ? d : mulDiv(d, g.fy, fp);
      z.t[p] |= 2;
    }
  };
  const shift = (p, dx, dy, touch) => {
    if (p >= z2.n) return;
    if (g.fx) {
      if (!calm) z2.x[p] += dx;
      if (touch) z2.t[p] |= 1;
    }
    if (g.fy) {
      if (!(calm && ix && iy)) z2.y[p] += dy;
      if (touch) z2.t[p] |= 2;
    }
  };
  const sround = (v, grid) => {
    per = [grid / 2, grid, grid * 2, grid][v >> 6 & 3];
    phase = [0, per / 4, per / 2, per * 3 / 4][v >> 4 & 3];
    thresh = v & 15 ? ((v & 15) - 4) * per / 8 : per - 1;
    per = Math.floor(per);
    phase = Math.floor(phase);
    thresh = Math.floor(thresh);
  };
  const rnd = (d) => {
    const s = d < 0 ? -1 : 1, a = Math.abs(d);
    let r;
    switch (g.round) {
      case 0:
        r = pixFloor(a) + 32;
        break;
      case 1:
        r = pixRound(a);
        break;
      case 2:
        r = Math.floor((a + 16) / 32) * 32;
        break;
      case 3:
        r = pixFloor(a);
        break;
      case 4:
        r = pixCeil(a);
        break;
      case 5:
        return d;
      default:
        r = Math.floor((a - phase + thresh) / per) * per + phase;
        if (r < 0) r = phase;
    }
    return r < 0 ? 0 : s * r;
  };
  const line = (za, a, zb, b, org, turn) => {
    let x = org ? za.ox[a] - zb.ox[b] : za.x[a] - zb.x[b], y = org ? za.oy[a] - zb.oy[b] : za.y[a] - zb.y[b];
    if (!x && !y) {
      x = 16384;
      turn = false;
    }
    if (turn) [x, y] = [-y, x];
    const l = Math.hypot(x, y);
    return [Math.round(x / l * 16384), Math.round(y / l * 16384)];
  };
  const popN = () => {
    const n = g.loop, a = [];
    for (let i = 0; i < n; i++) a.push(S.pop() ?? 0);
    g.loop = 1;
    return a;
  };
  const frames = [];
  let ip = 0;
  const skipPush = (o) => o === 0x40 ? 1 + code[ip++] - 0 : 0;
  void skipPush;
  const next = () => {
    const o = code[ip++];
    if (o === 0x40)
      ip += 1 + code[ip];
    else if (o === 0x41)
      ip += 1 + code[ip] * 2;
    else if (o >= 0xb0 && o <= 0xb7)
      ip += o - 0xaf;
    else if (o >= 0xb8 && o <= 0xbf)
      ip += (o - 0xb7) * 2;
    return o;
  };  // steps over one instruction
  const delta = (o) => {
    const n = S.pop(), base = g.db + (o === 0x71 || o === 0x74 ? 16 : o === 0x72 || o === 0x75 ? 32 : 0), P = M.ppem;
    for (let i = 0; i < n; i++) {
      const a = S.pop(), b = S.pop();
      if ((b >> 4 & 15) + base !== P) continue;
      let v = (b & 15) - 8;
      if (v >= 0) v++;
      v *= 1 << (6 - g.ds);
      if (o >= 0x73 && o <= 0x75)
        cvt[a] += v;
      else if (a < z0.n) {
        if (calm) {
          if (!(ix && iy) && (composite && g.fy || z0.t[a] & 2)) move(z0, a, v);
        } else
          move(z0, a, v);
      }
    }
  };
  const iup = (yAxis) => {
    if (calm) {
      if (ix && iy) return;
      if (yAxis)
        iy = true;
      else
        ix = true;
    }
    const cur = yAxis ? pt.y : pt.x, org = yAxis ? pt.oy : pt.ox, uns = yAxis ? pt.uy : pt.ux, bit = yAxis ? 2 : 1;
    const between = (p1, p2, a, b) => {
      if (p1 > p2) return;
      let u1 = uns[a], u2 = uns[b];
      if (u1 > u2) {
        [a, b] = [b, a];
        [u1, u2] = [u2, u1];
      }
      const o1 = org[a], o2 = org[b], c1 = cur[a], c2 = cur[b], d1 = c1 - o1, d2 = c2 - o2, k = c1 === c2 || u1 === u2 ? null : divFix(c2 - c1, u2 - u1);
      for (let i = p1; i <= p2; i++) {
        const x = org[i];
        cur[i] = x <= o1 ? x + d1 : x >= o2 ? x + d2 : k === null ? c1 : c1 + mulFix(uns[i] - u1, k);
      }
    };
    let s = 0;
    for (const e of pt.ends) {
      let p = s;
      while (p <= e && !(pt.t[p] & bit)) p++;
      if (p <= e) {
        const first = p;
        let last = p;
        for (p++; p <= e; p++)
          if (pt.t[p] & bit) {
            between(last + 1, p - 1, last, p);
            last = p;
          }
        if (last === first) {
          const d = cur[last] - org[last];
          if (d)
            for (let i = s; i <= e; i++)
              if (i !== last) cur[i] += d;
        } else {
          between(last + 1, e, last, first);
          between(s, first - 1, last, first);
        }
      }
      s = e + 1;
    }
  };
  for (;;) {
    if (ip >= code.length) {
      if (!frames.length) break;
      throw new Error("a fitting program runs out of its function");
    }
    if (++steps > 1e6) throw new Error("a fitting program does not end");
    const o = code[ip++];
    if (o >= 0xe0) {
      let c = S.pop();
      const p = S.pop();
      let d = c < 0 || c >= cvt.length ? 0 : cvt[c];
      if (Math.abs(d - g.sw) < g.swc) d = d >= 0 ? g.sw : -g.sw;
      if (!g.z1) {
        tw.ox[p] = z0.ox[g.rp0] + mul14(d, g.fx);
        tw.oy[p] = z0.oy[g.rp0] + mul14(d, g.fy);
        tw.x[p] = tw.ox[p];
        tw.y[p] = tw.oy[p];
      }
      const od = dual(z1.ox[p] - z0.ox[g.rp0], z1.oy[p] - z0.oy[g.rp0]), cd = proj(z1.x[p] - z0.x[g.rp0], z1.y[p] - z0.y[g.rp0]);
      if (g.flip && (od < 0) !== (d < 0)) d = -d;
      if (o & 4) {
        if (g.z0 === g.z1 && Math.abs(d - od) > g.cut) d = od;
        d = rnd(d);
      }
      if (o & 8) {
        if (od >= 0) {
          if (d < g.min) d = g.min;
        } else if (d > -g.min)
          d = -g.min;
      }
      move(z1, p, d - cd);
      g.rp1 = g.rp0;
      if (o & 16) g.rp0 = p;
      g.rp2 = p;
      continue;
    }
    if (o >= 0xc0) {
      const p = S.pop();
      let od = !g.z0 || !g.z1 ? dual(z1.ox[p] - z0.ox[g.rp0], z1.oy[p] - z0.oy[g.rp0]) : mulFix(dual(z1.ux[p] - z0.ux[g.rp0], z1.uy[p] - z0.uy[g.rp0]), scale);
      if (Math.abs(od - g.sw) < g.swc) od = od >= 0 ? g.sw : -g.sw;
      let d = o & 4 ? rnd(od) : od;
      if (o & 8) {
        if (od >= 0) {
          if (d < g.min) d = g.min;
        } else if (d > -g.min)
          d = -g.min;
      }
      move(z1, p, d - proj(z1.x[p] - z0.x[g.rp0], z1.y[p] - z0.y[g.rp0]));
      g.rp1 = g.rp0;
      g.rp2 = p;
      if (o & 16) g.rp0 = p;
      continue;
    }
    if (o >= 0xb8) {
      for (let n = o - 0xb7; n--; ip += 2) S.push((code[ip] << 8 | code[ip + 1]) << 16 >> 16);
      continue;
    }
    if (o >= 0xb0) {
      for (let n = o - 0xaf; n--;) S.push(code[ip++]);
      continue;
    }
    switch (o) {
      case 0x00:
      case 0x01:
        g.px = g.dx = g.fx = o & 1 ? 16384 : 0;
        g.py = g.dy = g.fy = o & 1 ? 0 : 16384;
        fdp();
        break;
      case 0x02:
      case 0x03:
        g.px = g.dx = o & 1 ? 16384 : 0;
        g.py = g.dy = o & 1 ? 0 : 16384;
        fdp();
        break;
      case 0x04:
      case 0x05:
        g.fx = o & 1 ? 16384 : 0;
        g.fy = o & 1 ? 0 : 16384;
        fdp();
        break;
      case 0x06:
      case 0x07: {
        const a = S.pop(), b = S.pop();
        [g.px, g.py] = line(z1, b, z2, a, false, o & 1);
        g.dx = g.px;
        g.dy = g.py;
        fdp();
        break;
      }
      case 0x08:
      case 0x09: {
        const a = S.pop(), b = S.pop();
        [g.fx, g.fy] = line(z1, b, z2, a, false, o & 1);
        fdp();
        break;
      }
      case 0x0a:
      case 0x0b: {
        const y = S.pop() << 16 >> 16, x = S.pop() << 16 >> 16, l = Math.hypot(x, y) || 1, X = Math.round(x / l * 16384), Y = Math.round(y / l * 16384);
        if (o & 1) {
          g.fx = X;
          g.fy = Y;
        } else {
          g.px = g.dx = X;
          g.py = g.dy = Y;
        }
        fdp();
        break;
      }
      case 0x0c:
        S.push(g.px, g.py);
        break;
      case 0x0d:
        S.push(g.fx, g.fy);
        break;
      case 0x0e:
        g.fx = g.px;
        g.fy = g.py;
        fdp();
        break;
      case 0x0f: {
        const b1 = S.pop(), b0 = S.pop(), a1 = S.pop(), a0 = S.pop(), p = S.pop(), dbx = z0.x[b1] - z0.x[b0], dby = z0.y[b1] - z0.y[b0],
              dax = z1.x[a1] - z1.x[a0], day = z1.y[a1] - z1.y[a0], dx = z0.x[b0] - z1.x[a0], dy = z0.y[b0] - z1.y[a0], ds = dax * -dby + day * dbx,
              dp = dax * dbx + day * dby;
        z2.t[p] |= 3;
        if (19 * Math.abs(ds) > Math.abs(dp)) {
          const v = (dx * -dby + dy * dbx) / ds;
          z2.x[p] = z1.x[a0] + Math.round(v * dax);
          z2.y[p] = z1.y[a0] + Math.round(v * day);
        } else {
          z2.x[p] = Math.trunc((z1.x[a0] + z1.x[a1] + z0.x[b0] + z0.x[b1]) / 4);
          z2.y[p] = Math.trunc((z1.y[a0] + z1.y[a1] + z0.y[b0] + z0.y[b1]) / 4);
        }
        break;
      }
      case 0x10:
        g.rp0 = S.pop();
        break;
      case 0x11:
        g.rp1 = S.pop();
        break;
      case 0x12:
        g.rp2 = S.pop();
        break;
      case 0x13:
        g.z0 = S.pop();
        z0 = zp(g.z0);
        break;
      case 0x14:
        g.z1 = S.pop();
        z1 = zp(g.z1);
        break;
      case 0x15:
        g.z2 = S.pop();
        z2 = zp(g.z2);
        break;
      case 0x16:
        g.z0 = g.z1 = g.z2 = S.pop();
        z0 = z1 = z2 = zp(g.z0);
        break;
      case 0x17:
        g.loop = Math.min(S.pop(), 65535);
        break;
      case 0x18:
        g.round = 1;
        break;
      case 0x19:
        g.round = 0;
        break;
      case 0x1a:
        g.min = S.pop();
        break;
      case 0x1b: {
        let n = 1;
        while (n) {
          const q = next();
          if (q === 0x58)
            n++;
          else if (q === 0x59)
            n--;
          else if (q === undefined)
            throw new Error("an if without its end");
        }
        break;
      }
      case 0x1c: {
        const v = S.pop();
        ip += v - 1;
        break;
      }
      case 0x1d:
        g.cut = S.pop();
        break;
      case 0x1e:
        g.swc = S.pop();
        break;
      case 0x1f:
        g.sw = mulFix(S.pop(), scale);
        break;
      case 0x20:
        S.push(S[S.length - 1]);
        break;
      case 0x21:
        S.pop();
        break;
      case 0x22:
        S.length = 0;
        break;
      case 0x23: {
        const a = S.pop(), b = S.pop();
        S.push(a, b);
        break;
      }
      case 0x24:
        S.push(S.length);
        break;
      case 0x25: {
        const k = S.pop();
        S.push(k > 0 && k <= S.length ? S[S.length - k] : 0);
        break;
      }
      case 0x26: {
        const k = S.pop();
        if (k > 0 && k <= S.length) S.push(S.splice(S.length - k, 1)[0]);
        break;
      }
      case 0x27: {
        const a = S.pop(), b = S.pop(), d = Math.trunc(proj(z0.x[a] - z1.x[b], z0.y[a] - z1.y[b]) / 2);
        move(z1, b, d);
        move(z0, a, -d);
        break;
      }
      case 0x29: {
        const p = S.pop();
        if (p < z0.n) z0.t[p] &= ~((g.fx ? 1 : 0) | (g.fy ? 2 : 0));
        break;
      }
      case 0x2a:
      case 0x2b: {
        const f = S.pop(), n = o === 0x2a ? S.pop() : 1, F = M.fn[f];
        if (!F) throw new Error("a fitting program calls a function that is not there");
        if (n > 0) {
          if (frames.length > 200) throw new Error("fitting functions call each other without end");
          frames.push([code, ip, F, n]);
          code = F[0];
          ip = F[1];
        }
        break;
      }
      case 0x2c: {
        const f = S.pop();
        M.fn[f] = [code, ip];
        for (let q; (q = next()) !== 0x2d;)
          if (q === undefined) throw new Error("a function without its end");
        break;
      }
      case 0x2d: {
        const f = frames[frames.length - 1];
        if (--f[3] > 0)
          ip = f[2][1];
        else {
          frames.pop();
          code = f[0];
          ip = f[1];
        }
        break;
      }
      case 0x89: {
        S.pop();
        for (let q; (q = next()) !== 0x2d;)
          if (q === undefined) break;
        break;
      }
      case 0x2e:
      case 0x2f: {
        const p = S.pop();
        if (p >= z0.n) break;
        const c = proj(z0.x[p], z0.y[p]);
        move(z0, p, o & 1 ? rnd(c) - c : 0);
        g.rp0 = g.rp1 = p;
        break;
      }
      case 0x30:
      case 0x31:
        iup(!(o & 1));
        break;
      case 0x32:
      case 0x33: {
        const z = o & 1 ? z0 : z1, r = o & 1 ? g.rp1 : g.rp2, d = proj(z.x[r] - z.ox[r], z.y[r] - z.oy[r]), dx = mulDiv(d, g.fx, fp), dy = mulDiv(d, g.fy, fp);
        for (const p of popN()) shift(p, dx, dy, true);
        break;
      }
      case 0x34:
      case 0x35:
      case 0x36:
      case 0x37: {
        const c = S.pop(), z = o & 1 ? z0 : z1, r = o & 1 ? g.rp1 : g.rp2, d = proj(z.x[r] - z.ox[r], z.y[r] - z.oy[r]), dx = mulDiv(d, g.fx, fp),
              dy = mulDiv(d, g.fy, fp), a = o < 0x36 && c ? z2.ends[c - 1] + 1 : 0,
              b = o < 0x36 ? (z2.ends[c] ?? z2.n - 1) + 1 :
            !g.z2          ? z2.n :
            z2.ends.length ? z2.ends[z2.ends.length - 1] + 1 :
                             0;
        for (let p = a; p < b; p++)
          if (!(z === z2 && p === r)) shift(p, dx, dy, o < 0x36);
        break;
      }
      case 0x38: {
        const v = S.pop(), dx = mul14(v, g.fx), dy = mul14(v, g.fy), low = !g.z0 || !g.z1 || !g.z2;
        for (const p of popN())
          if (p < z2.n) {
            if (calm) {
              if (low || !(ix && iy) && (composite && g.fy || z2.t[p] & 2)) shift(p, 0, dy, true);
            } else
              shift(p, dx, dy, true);
          }
        break;
      }
      case 0x39: {
        const low = !g.z0 || !g.z1 || !g.z2, X = (z) => low ? z.ox : z.ux, Y = (z) => low ? z.oy : z.uy, bx = X(z0)[g.rp1], by = Y(z0)[g.rp1], cx = z0.x[g.rp1],
              cy = z0.y[g.rp1], bad = g.rp1 >= z0.n || g.rp2 >= z1.n, or = bad ? 0 : dual(X(z1)[g.rp2] - bx, Y(z1)[g.rp2] - by),
              cr = bad ? 0 : proj(z1.x[g.rp2] - cx, z1.y[g.rp2] - cy);
        for (const p of popN()) {
          if (p >= z2.n) continue;
          const od = dual(X(z2)[p] - bx, Y(z2)[p] - by), cd = proj(z2.x[p] - cx, z2.y[p] - cy);
          move(z2, p, (!od ? 0 : or ? mulDiv(od, cr, or) : low ? od : mulFix(od, scale)) - cd);
        }
        break;
      }
      case 0x3a:
      case 0x3b: {
        const d = S.pop(), p = S.pop();
        if (p >= z1.n) break;
        if (!g.z1) {
          z1.ox[p] = z0.ox[g.rp0] + mulDiv(d, g.fx, fp);
          z1.oy[p] = z0.oy[g.rp0] + mulDiv(d, g.fy, fp);
          z1.x[p] = z1.ox[p];
          z1.y[p] = z1.oy[p];
        }
        move(z1, p, d - proj(z1.x[p] - z0.x[g.rp0], z1.y[p] - z0.y[g.rp0]));
        g.rp1 = g.rp0;
        g.rp2 = p;
        if (o & 1) g.rp0 = p;
        break;
      }
      case 0x3c:
        for (const p of popN())
          if (p < z1.n) move(z1, p, -proj(z1.x[p] - z0.x[g.rp0], z1.y[p] - z0.y[g.rp0]));
        break;
      case 0x3d:
        g.round = 2;
        break;
      case 0x3e:
      case 0x3f: {
        const c = S.pop(), p = S.pop();
        let d = cvt[c] ?? 0;
        if (!g.z0) {
          z0.ox[p] = mul14(d, g.fx);
          z0.oy[p] = mul14(d, g.fy);
          z0.x[p] = z0.ox[p];
          z0.y[p] = z0.oy[p];
        }
        if (p >= z0.n) break;
        const od = proj(z0.x[p], z0.y[p]);
        if (o & 1) {
          if (Math.abs(d - od) > g.cut) d = od;
          d = rnd(d);
        }
        move(z0, p, d - od);
        g.rp0 = g.rp1 = p;
        break;
      }
      case 0x40: {
        for (let n = code[ip++]; n--;) S.push(code[ip++]);
        break;
      }
      case 0x41: {
        for (let n = code[ip++]; n--; ip += 2) S.push((code[ip] << 8 | code[ip + 1]) << 16 >> 16);
        break;
      }
      case 0x42: {
        const v = S.pop(), i = S.pop();
        st[i] = v;
        break;
      }
      case 0x43:
        S.push(st[S.pop()] ?? 0);
        break;
      case 0x44: {
        const v = S.pop(), i = S.pop();
        if (i < cvt.length) cvt[i] = v;
        break;
      }
      case 0x45:
        S.push(cvt[S.pop()] ?? 0);
        break;
      case 0x70: {
        const v = S.pop(), i = S.pop();
        if (i < cvt.length) cvt[i] = mulFix(v, scale);
        break;
      }
      case 0x46:
      case 0x47: {
        const p = S.pop();
        S.push(p >= z2.n ? 0 : o & 1 ? dual(z2.ox[p], z2.oy[p]) : proj(z2.x[p], z2.y[p]));
        break;
      }
      case 0x48: {
        const v = S.pop(), p = S.pop();
        if (p >= z2.n) break;
        move(z2, p, v - proj(z2.x[p], z2.y[p]));
        if (!g.z2) {
          z2.ox[p] = z2.x[p];
          z2.oy[p] = z2.y[p];
        }
        break;
      }
      case 0x49:
      case 0x4a: {
        const k = S.pop(), l = S.pop();
        S.push(
            o & 1              ? proj(z0.x[l] - z1.x[k], z0.y[l] - z1.y[k]) :
                !g.z0 || !g.z1 ? dual(z0.ox[l] - z1.ox[k], z0.oy[l] - z1.oy[k]) :
                                 mulFix(dual(z0.ux[l] - z1.ux[k], z0.uy[l] - z1.uy[k]), scale));
        break;
      }
      case 0x4b:
        S.push(M.ppem);
        break;
      case 0x4c:
        S.push(M.ppem * 64);
        break;
      case 0x4d:
        g.flip = true;
        break;
      case 0x4e:
        g.flip = false;
        break;
      case 0x4f:
        S.pop();
        break;
      case 0x50: {
        const b = S.pop(), a = S.pop();
        S.push(a < b ? 1 : 0);
        break;
      }
      case 0x51: {
        const b = S.pop(), a = S.pop();
        S.push(a <= b ? 1 : 0);
        break;
      }
      case 0x52: {
        const b = S.pop(), a = S.pop();
        S.push(a > b ? 1 : 0);
        break;
      }
      case 0x53: {
        const b = S.pop(), a = S.pop();
        S.push(a >= b ? 1 : 0);
        break;
      }
      case 0x54: {
        const b = S.pop(), a = S.pop();
        S.push(a === b ? 1 : 0);
        break;
      }
      case 0x55: {
        const b = S.pop(), a = S.pop();
        S.push(a !== b ? 1 : 0);
        break;
      }
      case 0x56:
        S.push((rnd(S.pop()) & 127) === 64 ? 1 : 0);
        break;
      case 0x57:
        S.push((rnd(S.pop()) & 127) === 0 ? 1 : 0);
        break;
      case 0x58:
        if (!S.pop()) {
          let n = 1;
          for (;;) {
            const q = next();
            if (q === 0x58)
              n++;
            else if (q === 0x59) {
              if (!--n) break;
            } else if (q === 0x1b && n === 1)
              break;
            else if (q === undefined)
              throw new Error("an if without its end");
          }
        }
        break;
      case 0x59:
        break;
      case 0x5a: {
        const b = S.pop(), a = S.pop();
        S.push(a && b ? 1 : 0);
        break;
      }
      case 0x5b: {
        const b = S.pop(), a = S.pop();
        S.push(a || b ? 1 : 0);
        break;
      }
      case 0x5c:
        S.push(S.pop() ? 0 : 1);
        break;
      case 0x5d:
      case 0x71:
      case 0x72:
      case 0x73:
      case 0x74:
      case 0x75:
        delta(o);
        break;
      case 0x5e:
        g.db = S.pop();
        break;
      case 0x5f:
        g.ds = S.pop();
        break;
      case 0x60: {
        const b = S.pop();
        S.push(S.pop() + b | 0);
        break;
      }
      case 0x61: {
        const b = S.pop();
        S.push(S.pop() - b | 0);
        break;
      }
      case 0x62: {
        const b = S.pop(), a = S.pop();
        if (!b) throw new Error("a fitting program divides by nothing");
        S.push(Math.trunc(a * 64 / b));
        break;
      }
      case 0x63: {
        const b = S.pop();
        S.push(mulDiv(S.pop(), b, 64));
        break;
      }
      case 0x64:
        S.push(Math.abs(S.pop()));
        break;
      case 0x65:
        S.push(-S.pop() || 0);
        break;
      case 0x66:
        S.push(pixFloor(S.pop()));
        break;
      case 0x67:
        S.push(pixCeil(S.pop()));
        break;
      case 0x68:
      case 0x69:
      case 0x6a:
      case 0x6b:
        S.push(rnd(S.pop()));
        break;
      case 0x6c:
      case 0x6d:
      case 0x6e:
      case 0x6f:
        break;
      case 0x76:
        sround(S.pop(), 64);
        g.round = 6;
        break;
      case 0x77:
        sround(S.pop(), 0x2d41 / 256);
        g.round = 6;
        break;
      case 0x78: {
        const c = S.pop(), v = S.pop();
        if (c) ip += v - 1;
        break;
      }
      case 0x79: {
        const c = S.pop(), v = S.pop();
        if (!c) ip += v - 1;
        break;
      }
      case 0x7a:
        g.round = 5;
        break;
      case 0x7c:
        g.round = 4;
        break;
      case 0x7d:
        g.round = 3;
        break;
      case 0x7e:
      case 0x7f:
        S.pop();
        break;
      case 0x80:
        for (const p of popN())
          if (!(calm && ix && iy) && p < pt.n) pt.on[p] ^= 1;
        break;
      case 0x81:
      case 0x82: {
        const b = S.pop(), a = S.pop();
        if (!(calm && ix && iy))
          for (let p = a; p <= b && p < pt.n; p++) pt.on[p] = o === 0x81 ? 1 : 0;
        break;
      }
      case 0x85:
      case 0x8d:
        S.pop();
        break;
      case 0x86:
      case 0x87: {
        const a = S.pop(), b = S.pop();
        [g.dx, g.dy] = line(z1, b, z2, a, true, o & 1);
        [g.px, g.py] = line(z1, b, z2, a, false, o & 1);
        fdp();
        break;
      }
      case 0x88: {
        const k = S.pop();
        let v = 0;
        if (k & 1) v = 40;
        if (k & 32) v |= 1 << 12;
        if (k & 64) v |= 1 << 13;
        if (k & 1024) v |= 1 << 17;
        if (k & 2048) v |= 1 << 18;
        if (k & 4096) v |= 1 << 19;
        S.push(v);
        break;
      }
      case 0x8a: {
        const a = S.pop(), b = S.pop(), c = S.pop();
        S.push(b, a, c);
        break;
      }
      case 0x8b: {
        const b = S.pop();
        S.push(Math.max(S.pop(), b));
        break;
      }
      case 0x8c: {
        const b = S.pop();
        S.push(Math.min(S.pop(), b));
        break;
      }
      case 0x8e: {
        const k = S.pop(), v = S.pop();
        if (k < 1 || k > 3) break;
        const f = 1 << (k - 1);
        if (v && v !== f) break;
        if (where === "size")
          g.ctl = g.ctl & ~f | v;
        else if (where === "letter" && k === 3)
          calm = v !== 4;
        break;
      }
      default:
        throw new Error("a fitting instruction that does not exist: " + o);
    }
  }
  return g;
}
export class Fitter {
  // whole: sizes go to whole pixels first (what the font can ask for)
  constructor(F) {
    const T = F.T;
    this.F = F;
    const m = T.maxp;
    this.nt = m.readUInt16BE(16);
    this.ns = m.readUInt16BE(18);
    const c = T["cvt "];
    this.raw = [];
    if (c)
      for (let i = 0; i + 1 < c.length; i += 2) this.raw.push(c.readInt16BE(i));
    this.sizes = new Map();
    this.fn = {};
    const M = { fn: this.fn, tw: new Zone(this.nt + 4), cvt: [], store: [], scale: 0, ppem: 0, gs: START() };
    if (T.fpgm) run(M, T.fpgm, null, "font");
  }
  size(px) {
    const p = Math.floor(px * 64 + .5);
    let M = this.sizes.get(p);
    if (M) return M;
    const scale = divFix(p, this.F.upem), k = Math.floor(scale / 64);
    M = {
      fn: {...this.fn },
      tw: new Zone(this.nt + 4),
      cvt: this.raw.map((v) => mulFix(v * 64, k)),
      store: new Array(this.ns).fill(0),
      scale,
      ppem: Math.floor((p + 32) / 64),
      gs: START()
    };
    const prep = this.F.T.prep;
    if (prep && prep.length) {
      const g = run(M, prep, null, "size"), d = START();
      for (const q of ["rp0", "rp1", "rp2", "px", "py", "dx", "dy", "fx", "fy", "loop", "z0", "z1", "z2"]) g[q] = d[q];
      M.gs = g;
    }
    this.sizes.set(p, M);
    return M;
  }
  // the points of a letter before anything is done to them: { c: contours, ins } or { parts, ins }
  glyph(i, px) {
    const M = this.size(px), z = this.fit(i, M), out = [];
    if (!z) return out;
    let s = 0;
    for (const e of z.ends) {
      const q = [];
      for (let k = s; k <= e; k++) q.push([z.x[k] / 64, z.y[k] / 64, z.on[k]]);
      s = e + 1;
      if (q.length > 1) out.push(q);
    }
    return out;
  }
  hint(z, ins, M, composite) {
    if (!ins || !ins.length || M.gs.ctl & 1) return;
    const m = {...M, fn: M.fn, tw: M.tw.copy(), cvt: M.cvt.slice(), store: M.store.slice() };
    run(m, ins, z, "letter", composite);
  }
  fit(i, M, deep = 0) {
    if (deep > 8) throw new Error("letters made of each other");
    const r = this.F.raw(i);
    if (!r) return null;
    if (r.c) {
      let n = 0;
      for (const c of r.c) n += c.length;
      const z = new Zone(n + 4);
      let k = 0;
      for (const c of r.c) {
        for (const [x, y, on] of c) {
          z.ux[k] = x;
          z.uy[k] = y;
          z.on[k] = on;
          k++;
        }
        z.ends.push(k - 1);
      }
      z.ux[n + 1] = this.F.adv(i);
      for (let j = 0; j < z.n; j++) {
        z.x[j] = z.ox[j] = mulFix(z.ux[j], M.scale);
        z.y[j] = z.oy[j] = mulFix(z.uy[j], M.scale);
      }
      z.x[n + 1] = pixRound(z.x[n + 1]);
      this.hint(z, r.ins, M, false);
      return z;
    }
    const B = r.parts, all = [];
    let p = 0, fl;
    do {
      fl = B.readUInt16BE(p);
      const gi = B.readUInt16BE(p + 2);
      p += 4;
      let x, y;
      if (fl & 1) {
        x = B.readInt16BE(p);
        y = B.readInt16BE(p + 2);
        p += 4;
      } else {
        x = B.readInt8(p);
        y = B.readInt8(p + 1);
        p += 2;
      }
      if (!(fl & 2)) throw new Error("letter parts joined by points");
      const q = () => {
        const v = B.readInt16BE(p) / 16384;
        p += 2;
        return v;
      };
      let a = 1, b = 0, c = 0, d = 1;
      if (fl & 8)
        a = d = q();
      else if (fl & 64) {
        a = q();
        d = q();
      } else if (fl & 128) {
        a = q();
        b = q();
        c = q();
        d = q();
      }
      const z = this.fit(gi, M, deep + 1);
      if (!z) continue;
      const X = mulFix(x, M.scale);
      let Y = mulFix(y, M.scale);
      if (fl & 4) Y = pixRound(Y);
      for (let j = 0; j < z.n - 4; j++) {
        const u = z.x[j], v = z.y[j];
        if (fl & 200) {
          z.x[j] = Math.round(a * u + c * v);
          z.y[j] = Math.round(b * u + d * v);
        }
        z.x[j] += X;
        z.y[j] += Y;
      }
      all.push(z);
    } while (fl & 32);
    let n = 0;
    for (const z of all) n += z.n - 4;
    const o = new Zone(n + 4);
    let k = 0;
    for (const z of all) {
      for (const e of z.ends) o.ends.push(e + k);
      for (let j = 0; j < z.n - 4; j++, k++) {
        o.x[k] = z.x[j];
        o.y[k] = z.y[j];
        o.on[k] = z.on[j];
      }
    }
    for (let j = 0; j < o.n; j++) {
      o.ux[j] = o.ox[j] = o.x[j];
      o.uy[j] = o.oy[j] = o.y[j];
    }
    this.hint(o, r.ins, M, true);
    return o;
  }
}
