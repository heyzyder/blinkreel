// A Canvas 2D without a browser: the drawing calls of a film, running in a Node thread.
// Nothing is drawn here. Every call becomes numbers in a frame packet (see docs/PACKET.md).
import zlib from "node:zlib";
import {fit, lay, parse} from "./font.mjs";
const FIT = !process.env.BLINK_NOFIT;
export class Unsupported extends Error {}
const no =
          (why) => {
            throw new Unsupported(why);
          },
      OPS = {
        "source-over": 0,
        multiply: 1,
        screen: 2,
        lighter: 3,
        "destination-over": 4,
        "destination-out": 5,
        "source-atop": 6,
        "source-in": 7,
        overlay: 8,
        lighten: 9,
        darken: 10,
        "soft-light": 11,
        "hard-light": 12,
        copy: 14,
        "destination-in": 15,
        "source-out": 16,
        "destination-atop": 17,
        xor: 18
      },
      DS = 56, TAU = Math.PI * 2;
// ---- the packet being written
export const B = {
  P: new Float64Array(1 << 21),
  C: new Float64Array(1 << 14),
  G: new Float64Array(1 << 14),
  X: new Float64Array(1 << 14),
  D: new Float64Array(DS << 13),
  L: new Float64Array(1 << 12),
  LI: new Float64Array(1 << 13)
};
export const N = {
  P: 0,
  C: 4,
  G: 0,
  X: 0,
  D: 0,
  L: 0,
  LI: 0
};
export const images = [];
let epoch = 0, P = B.P, D = B.D;
const touched = new Set();
const room = (k, n) => {
  if (N[k] + n > B[k].length) {
    const b = new Float64Array(B[k].length * 2);
    b.set(B[k]);
    B[k] = b;
    if (k === "P") P = b;
    if (k === "D") D = b;
  }
};
// the colour names of CSS, each with its six digits
const NAMES = { transparent: "rgba(0,0,0,0)", none: null };
for (const w of `alicebluef0f8ff antiquewhitefaebd7 aqua00ffff aquamarine7fffd4 azuref0ffff beigef5f5dc bisqueffe4c4 black000000 blanchedalmondffebcd blue0000ff blueviolet8a2be2 browna52a2a
burlywooddeb887 cadetblue5f9ea0 chartreuse7fff00 chocolated2691e coralff7f50 cornflowerblue6495ed cornsilkfff8dc crimsondc143c cyan00ffff darkblue00008b darkcyan008b8b
darkgoldenrodb8860b darkgraya9a9a9 darkgreen006400 darkgreya9a9a9 darkkhakibdb76b darkmagenta8b008b darkolivegreen556b2f darkorangeff8c00 darkorchid9932cc darkred8b0000
darksalmone9967a darkseagreen8fbc8f darkslateblue483d8b darkslategray2f4f4f darkslategrey2f4f4f darkturquoise00ced1 darkviolet9400d3 deeppinkff1493 deepskyblue00bfff dimgray696969
dimgrey696969 dodgerblue1e90ff firebrickb22222 floralwhitefffaf0 forestgreen228b22 fuchsiaff00ff gainsborodcdcdc ghostwhitef8f8ff goldffd700 goldenroddaa520 gray808080 green008000
greenyellowadff2f grey808080 honeydewf0fff0 hotpinkff69b4 indianredcd5c5c indigo4b0082 ivoryfffff0 khakif0e68c lavendere6e6fa lavenderblushfff0f5 lawngreen7cfc00 lemonchiffonfffacd
lightblueadd8e6 lightcoralf08080 lightcyane0ffff lightgoldenrodyellowfafad2 lightgrayd3d3d3 lightgreen90ee90 lightgreyd3d3d3 lightpinkffb6c1 lightsalmonffa07a lightseagreen20b2aa
lightskyblue87cefa lightslategray778899 lightslategrey778899 lightsteelblueb0c4de lightyellowffffe0 lime00ff00 limegreen32cd32 linenfaf0e6 magentaff00ff maroon800000
mediumaquamarine66cdaa mediumblue0000cd mediumorchidba55d3 mediumpurple9370db mediumseagreen3cb371 mediumslateblue7b68ee mediumspringgreen00fa9a mediumturquoise48d1cc
mediumvioletredc71585 midnightblue191970 mintcreamf5fffa mistyroseffe4e1 moccasinffe4b5 navajowhiteffdead navy000080 oldlacefdf5e6 olive808000 olivedrab6b8e23 orangeffa500
orangeredff4500 orchidda70d6 palegoldenrodeee8aa palegreen98fb98 paleturquoiseafeeee palevioletreddb7093 papayawhipffefd5 peachpuffffdab9 perucd853f pinkffc0cb plumdda0dd
powderblueb0e0e6 purple800080 rebeccapurple663399 redff0000 rosybrownbc8f8f royalblue4169e1 saddlebrown8b4513 salmonfa8072 sandybrownf4a460 seagreen2e8b57 seashellfff5ee
siennaa0522d silverc0c0c0 skyblue87ceeb slateblue6a5acd slategray708090 slategrey708090 snowfffafa springgreen00ff7f steelblue4682b4 tand2b48c teal008080 thistled8bfd8 tomatoff6347
turquoise40e0d0 violetee82ee wheatf5deb3 whiteffffff whitesmokef5f5f5 yellowffff00 yellowgreen9acd32`.split(/\s/)) NAMES[w.slice(0, -6)] = "#" + w.slice(-6);
const colours = new Map();
// "rgb(12,34,56)" and "rgba(12,34,56,0.5)", the usual spellings, read by hand; anything else gives undefined
function plain(s) {
  const four = s.charCodeAt(3) === 97;
  let i = four ? 5 : 4;
  if (s.charCodeAt(i - 1) !== 40 || s.charCodeAt(0) !== 114 || s.charCodeAt(1) !== 103 || s.charCodeAt(2) !== 98) return;
  const v = [0, 0, 0, 1];
  for (let k = 0; k < 3; k++) {
    let n = 0, d = 0, c;
    while ((c = s.charCodeAt(i++)) >= 48 && c <= 57) {
      n = n * 10 + c - 48;
      d++;
    }
    if (!d || d > 3 || n > 255 || c !== (k < 2 || four ? 44 : 41)) return;
    v[k] = n / 255;
  }
  if (four) {
    if (s.charCodeAt(s.length - 1) !== 41) return;
    const a = +s.slice(i, -1);
    if (!(a >= 0 && a <= 1)) return;
    v[3] = a;
  } else if (i !== s.length)
    return;
  return v;
}
const SAY = process.env.BLINK_TEXT ? new RegExp(process.env.BLINK_TEXT) : null;  // BLINK_TEXT=<pattern>: say exactly where matching texts are drawn
export function colour(s) {
  let c = colours.get(s);
  if (c !== undefined) return c;
  if (typeof s === "string" && (c = plain(s))) {
    if (colours.size > 50000) colours.clear();
    colours.set(s, c);
    return c;
  }
  let t = String(s).trim().toLowerCase();
  if (t in NAMES) t = NAMES[t];
  c = null;
  let m;
  if (t === null)
    c = null;
  else if ((m = /^#([0-9a-f]{3,8})$/.exec(t)) && [3, 4, 6, 8].includes(m[1].length)) {
    const h = m[1].length < 6 ? [...m[1]].map((x) => x + x).join("") : m[1];
    c = [0, 2, 4, 6].map((i) => i < h.length ? parseInt(h.slice(i, i + 2), 16) / 255 : 1);
  } else if (m = /^rgba?\(([^)]*)\)$/.exec(t)) {
    const v = m[1].split(/[\s,/]+/).filter(Boolean);
    if (v.length >= 3) {
      const q = (x) => Math.round(Math.min(255, Math.max(0, x.endsWith("%") ? parseFloat(x) * 2.55 : parseFloat(x)))) / 255;
      c = [q(v[0]), q(v[1]), q(v[2]), v[3] === undefined ? 1 : Math.min(1, Math.max(0, v[3].endsWith("%") ? parseFloat(v[3]) / 100 : parseFloat(v[3])))];
      if (c.some((x) => x !== x)) c = null;
    }
  } else if (m = /^hsla?\(([^)]*)\)$/.exec(t)) {
    const v = m[1].split(/[\s,/]+/).filter(Boolean).map(parseFloat), h = ((v[0] % 360) + 360) % 360, S = v[1] / 100, l = v[2] / 100, a = S * Math.min(l, 1 - l),
          f = (n) => {
            const k = (n + h / 30) % 12;
            return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) / 255;
          };
    c = [f(0), f(8), f(4), v[3] ?? 1];
  } else
    no("colour " + s);
  if (colours.size > 50000) colours.clear();
  colours.set(s, c);
  return c;
}
class Grad {
  constructor(k, v) {
    this.k = k;
    this.v = v;
    this.s = [];
    this.e = -1;
  }
  addColorStop(o, c) {
    const q = colour(c);
    if (q) {
      this.s.push([+o, ...q]);
      this.s.sort((a, b) => a[0] - b[0]);
      this.e = -1;
    }
  }
  put() {
    if (this.e === epoch) return this.at;
    const n = 8 + this.s.length * 5;
    room("G", n);
    const G = B.G;
    let i = this.at = N.G;
    G[i++] = this.k;
    for (const x of this.v) G[i++] = x;
    G[i++] = this.s.length;
    for (const s of this.s)
      for (const x of s) G[i++] = x;
    N.G = i;
    this.e = epoch;
    return this.at;
  }
}
class Pattern {
  constructor(src, rep) {
    this.src = src;
    this.rep = rep;
    this.m = null;
  }
  setTransform(m) { this.m = m; }
}
class Mat {
  constructor(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) {
    if (Array.isArray(a)) [a, b, c, d, e, f] = a;
    this.a = a;
    this.b = b;
    this.c = c;
    this.d = d;
    this.e = e;
    this.f = f;
  }
  get m11() { return this.a; }
  get m12() { return this.b; }
  get m21() { return this.c; }
  get m22() { return this.d; }
  get m41() { return this.e; }
  get m42() { return this.f; }
  multiply(o) {
    return new Mat(
        this.a * o.a + this.c * o.b, this.b * o.a + this.d * o.b, this.a * o.c + this.c * o.d, this.b * o.c + this.d * o.d,
        this.a * o.e + this.c * o.f + this.e, this.b * o.e + this.d * o.f + this.f);
  }
  inverse() {
    const q = this.a * this.d - this.b * this.c;
    return new Mat(this.d / q, -this.b / q, -this.c / q, this.a / q, (this.c * this.f - this.d * this.e) / q, (this.b * this.e - this.a * this.f) / q);
  }
  translate(x, y = 0) { return this.multiply(new Mat(1, 0, 0, 1, x, y)); }
  scale(x, y = x) { return this.multiply(new Mat(x, 0, 0, y)); }
  rotate(d) {
    const r = d * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
    return this.multiply(new Mat(c, s, -s, c));
  }
  transformPoint(p) { return { x: this.a * p.x + this.c * p.y + this.e, y: this.b * p.x + this.d * p.y + this.f }; }
}
// ---- shapes: the same code writes a context's current path (device pixels) and a Path2D (its own space)
const ok = (...v) => {
  for (const x of v)
    if (!(x - x === 0)) return false;
  return true;
};
function arcArgs(a0, a1, ccw) {
  if (!ccw) {
    if (a1 - a0 >= TAU)
      a1 = a0 + TAU;
    else if (a1 < a0)
      a1 = a0 + ((a1 - a0) % TAU + TAU) % TAU;
  } else {
    if (a0 - a1 >= TAU)
      a1 = a0 - TAU;
    else if (a1 > a0)
      a1 = a0 - ((a0 - a1) % TAU + TAU) % TAU;
  }
  return a1;
}
class Shape {
  rect(x, y, w, h) {
    if (!ok(x, y, w, h)) return;
    this.moveTo(x, y);
    this.lineTo(x + w, y);
    this.lineTo(x + w, y + h);
    this.lineTo(x, y + h);
    this.closePath();
  }
  arc(x, y, r, a0, a1, ccw = false) { this.ellipse(x, y, r, r, 0, a0, a1, ccw); }
  roundRect(x, y, w, h, r = 0) {
    if (!ok(x, y, w, h)) return;
    let q = (Array.isArray(r) ? r : [r]).map((v) => typeof v === "object" ? [v.x, v.y] : [v, v]);
    if (q.length === 1)
      q = [q[0], q[0], q[0], q[0]];
    else if (q.length === 2)
      q = [q[0], q[1], q[0], q[1]];
    else if (q.length === 3)
      q = [q[0], q[1], q[2], q[1]];
    if (w < 0) {
      x += w;
      w = -w;
      q = [q[1], q[0], q[3], q[2]];
    }
    if (h < 0) {
      y += h;
      h = -h;
      q = [q[3], q[2], q[1], q[0]];
    }
    const s = Math.min(1, w / (q[0][0] + q[1][0] || 1e-9), h / (q[1][1] + q[2][1] || 1e-9), w / (q[2][0] + q[3][0] || 1e-9), h / (q[3][1] + q[0][1] || 1e-9));
    if (s < 1) q = q.map((v) => [v[0] * s, v[1] * s]);
    const [a, b, c, d] = q, H = Math.PI / 2;
    this.moveTo(x + a[0], y);
    this.lineTo(x + w - b[0], y);
    if (b[0]) this.ellipse(x + w - b[0], y + b[1], b[0], b[1], 0, -H, 0);
    this.lineTo(x + w, y + h - c[1]);
    if (c[0]) this.ellipse(x + w - c[0], y + h - c[1], c[0], c[1], 0, 0, H);
    this.lineTo(x + d[0], y + h);
    if (d[0]) this.ellipse(x + d[0], y + h - d[1], d[0], d[1], 0, H, Math.PI);
    this.lineTo(x, y + a[1]);
    if (a[0]) this.ellipse(x + a[0], y + a[1], a[0], a[1], 0, Math.PI, Math.PI * 1.5);
    this.closePath();
  }
  arcTo(x1, y1, x2, y2, r) {
    if (!ok(x1, y1, x2, y2, r)) return;
    const p = this.last();
    if (!p) return this.moveTo(x1, y1);
    const ax = p[0] - x1, ay = p[1] - y1, bx = x2 - x1, by = y2 - y1, la = Math.hypot(ax, ay), lb = Math.hypot(bx, by), cr = ax * by - ay * bx;
    if (!la || !lb || !r || Math.abs(cr) < 1e-9 * la * lb) return this.lineTo(x1, y1);
    const co = (ax * bx + ay * by) / (la * lb), t = r / Math.tan(Math.acos(Math.max(-1, Math.min(1, co))) / 2), sx = x1 + ax / la * t, sy = y1 + ay / la * t,
          ex = x1 + bx / lb * t, ey = y1 + by / lb * t, sg = cr > 0 ? 1 : -1, cx = sx - ay / la * r * -sg * -1 * -1, cy = sy + ax / la * r * -sg * -1 * -1;
    const C1 = [sx + ay / la * r * -sg, sy - ax / la * r * -sg];
    const a0 = Math.atan2(sy - C1[1], sx - C1[0]), a1 = Math.atan2(ey - C1[1], ex - C1[0]);
    this.lineTo(sx, sy);
    this.arc(C1[0], C1[1], r, a0, a1, sg > 0);
  }
}
// the path language of SVG ("M10 10h80v80z"); like a browser it stops at the first thing it does not understand and keeps what came before
const SVG = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7 };
function svg(d, p) {
  const letter = /[\s,]*([a-z])/iy, number = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy, flag = /[\s,]*([01])/y;
  let i = 0, c = "", was = "", x = 0, y = 0, sx = 0, sy = 0, hx = 0, hy = 0;  // where we are, where this piece began, the last handle
  const read = (r) => {
    r.lastIndex = i;
    const m = r.exec(d);
    if (m) i = r.lastIndex;
    return m?.[1];
  };
  for (;;) {
    const l = read(letter);
    if (l)
      c = l;
    else if (c === "M" || c === "m")
      c = c === "M" ? "L" : "l";  // more numbers after a move are lines
    const k = c.toUpperCase(), n = SVG[k], v = [];
    if (k === "Z" && l && was) {
      p.closePath();
      x = sx;
      y = sy;
      was = k;
      continue;
    }
    if (!n || !was && k !== "M") return;
    for (let j = 0; j < n; j++) {
      const w = read(k === "A" && (j === 3 || j === 4) ? flag : number);
      if (w === undefined) return;
      v.push(+w);
    }
    if (c !== k) {
      if (k === "H")
        v[0] += x;
      else if (k === "V")
        v[0] += y;
      else
        for (let j = k === "A" ? 5 : 0; j < n; j += 2) {
          v[j] += x;
          v[j + 1] += y;
        }
    }
    if (was === "Z" && k !== "M") p.moveTo(x, y);
    const smooth = k === "S" && "CS".includes(was) || k === "T" && "QT".includes(was), rx = smooth ? 2 * x - hx : x, ry = smooth ? 2 * y - hy : y;
    const ex = k === "H" ? v[0] : k === "V" ? x : v[n - 2], ey = k === "H" ? y : v[n - 1];
    if (k === "M") {
      p.moveTo(ex, ey);
      sx = ex;
      sy = ey;
    } else if (k === "C")
      p.bezierCurveTo(...v);
    else if (k === "S")
      p.bezierCurveTo(rx, ry, ...v);
    else if (k === "Q")
      p.quadraticCurveTo(...v);
    else if (k === "T")
      p.quadraticCurveTo(rx, ry, ex, ey);
    else if (k === "A" && v[0] && v[1])
      bow(p, x, y, ...v);
    else
      p.lineTo(ex, ey);
    [hx, hy] = k === "C" ? [v[2], v[3]] : k === "S" || k === "Q" ? [v[0], v[1]] : k === "T" ? [rx, ry] : [ex, ey];
    x = ex;
    y = ey;
    was = k;
  }
}
// an SVG arc from (x, y) to (X, Y) as a piece of an ellipse around its centre
function bow(p, x, y, a, b, turn, large, sweep, X, Y) {
  if (x === X && y === Y) return;
  a = Math.abs(a);
  b = Math.abs(b);
  const f = turn * Math.PI / 180, c = Math.cos(f), s = Math.sin(f), dx = (x - X) / 2, dy = (y - Y) / 2, u = c * dx + s * dy, w = c * dy - s * dx, big = Math.sqrt((u / a) ** 2 + (w / b) ** 2);
  if (big > 1) {
    a *= big;
    b *= big;
  }
  const q = (a * w) ** 2 + (b * u) ** 2, k = Math.sqrt(Math.max(0, ((a * b) ** 2 - q) / q)) * (large === sweep ? -1 : 1), m = k * a * w / b, o = -k * b * u / a;
  p.ellipse(c * m - s * o + (x + X) / 2, s * m + c * o + (y + Y) / 2, a, b, f, Math.atan2((w - o) / b, (u - m) / a), Math.atan2((-w - o) / b, (-u - m) / a), !sweep);
}
class Path2 extends Shape {
  constructor(o) {
    super();
    this.v = o instanceof Path2 ? o.v.slice() : [];
    this.q = null;
    if (typeof o === "string") svg(o, this);
  }
  last() { return this.q; }
  moveTo(x, y) {
    if (ok(x, y)) {
      this.v.push(0, x, y);
      this.q = [x, y];
    }
  }
  lineTo(x, y) {
    if (ok(x, y)) {
      this.v.push(this.q ? 1 : 0, x, y);
      this.q = [x, y];
    }
  }
  quadraticCurveTo(a, b, x, y) {
    if (ok(a, b, x, y)) {
      if (!this.q) this.moveTo(a, b);
      this.v.push(2, a, b, x, y);
      this.q = [x, y];
    }
  }
  bezierCurveTo(a, b, c, d, x, y) {
    if (ok(a, b, c, d, x, y)) {
      if (!this.q) this.moveTo(a, b);
      this.v.push(3, a, b, c, d, x, y);
      this.q = [x, y];
    }
  }
  closePath() { this.v.push(4); }
  ellipse(x, y, rx, ry, rot, a0, a1, ccw = false) {
    if (!ok(x, y, rx, ry, rot, a0, a1)) return;
    a1 = arcArgs(a0, a1, ccw);
    const c = Math.cos(rot), s = Math.sin(rot);
    this.v.push(5, x, y, rx * c, rx * s, -ry * s, ry * c, a0, a1);
    this.q = [x + rx * c * Math.cos(a1) - ry * s * Math.sin(a1), y + rx * s * Math.cos(a1) + ry * c * Math.sin(a1)];
  }
  addPath(p, m) {
    const t = m || { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, X = (x, y) => t.a * x + t.c * y + t.e, Y = (x, y) => t.b * x + t.d * y + t.f, v = p.v;
    for (let i = 0; i < v.length;) {
      const k = v[i++];
      this.v.push(k);
      if (k === 4) continue;
      if (k === 5) {
        const [x, y, a, b, c, d, u, w] = v.slice(i, i + 8);
        this.v.push(X(x, y), Y(x, y), t.a * a + t.c * b, t.b * a + t.d * b, t.a * c + t.c * d, t.b * c + t.d * d, u, w);
        i += 8;
        continue;
      }
      for (let n = k < 2 ? 1 : k; n--; i += 2) this.v.push(X(v[i], v[i + 1]), Y(v[i], v[i + 1]));
    }
    this.q = p.q && [X(...p.q), Y(...p.q)];
  }
}
// ---- canvases: what was drawn on each since it was last wiped
class Canvas {
  constructor() {
    this.w = 300;
    this.h = 150;
    this.id = "";
    this.style = {};
    this.x = null;
    this.wipe();
    this.saved = null;
    this.scratch = false;
    this.img = null;
  }
  get width() { return this.w; }
  set width(v) {
    this.w = v | 0;
    this.wipe();
    this.saved = null;
    this.scratch = false;
    this.img = null;
    if (this.x) this.x.reset();
  }
  get height() { return this.h; }
  set height(v) {
    this.h = v | 0;
    this.wipe();
    this.saved = null;
    this.scratch = false;
    this.img = null;
    if (this.x) this.x.reset();
  }
  wipe() {
    this.ops = [];
    this.e = epoch;
    this.base = -1;
    this.froz = -1;
    this.empty = true;
  }
  getContext(k, o) {
    if (k !== "2d") no("canvas kind " + k);
    return this.x || (this.x = new Ctx(this, o));
  }
  toDataURL() { return ""; }
  remove() {}
  addEventListener() {}
  begin() {
    if (this.e !== epoch) {
      const had = !this.empty;
      this.ops = [];
      this.base = -1;
      this.froz = -1;
      this.e = epoch;
      if (had) {
        if (!this.saved) no("a canvas is used again without its content being wiped");
        this.base = emit(this.saved);
      }
    }
    touched.add(this);
  }
  freeze() {
    this.begin();
    if (this.img) return -2;
    if (this.froz >= 0) return this.froz;
    if (this.empty) return -1;
    if (!this.ops.length && this.base >= 0) return this.froz = this.base;
    return this.froz = layer(this.w, this.h, this.ops, this.base);
  }
  add(d) {
    this.begin();
    if (this.img) no("drawing over a raw picture");
    if (this.froz >= 0) {
      this.base = this.froz;
      this.ops = [];
      this.froz = -1;
    }
    this.ops.push(d);
    this.empty = false;
  }
}
function layer(w, h, ops, base) {
  room("L", 8);
  room("LI", ops.length);
  const s = N.LI;
  for (const d of ops) B.LI[N.LI++] = d;
  const i = N.L;
  B.L.fill(0, i, i + 8);
  B.L[i] = w;
  B.L[i + 1] = h;
  B.L[i + 2] = s;
  B.L[i + 3] = N.LI;
  B.L[i + 4] = base;
  N.L += 8;
  return i / 8;
}
// a picture made once and used in later frames travels along as a private copy of its drawings
function save(li, memo = new Map()) {
  if (li < 0) return null;
  let r = memo.get(li);
  if (r) return r;
  const L = B.L, o = li * 8, out = { w: L[o], h: L[o + 1], base: save(L[o + 4], memo), d: [], e: -1, at: -1 };
  memo.set(li, out);
  const clip = (c) => c ? { p: P.slice(B.C[c * 4], B.C[c * 4 + 1]), r: B.C[c * 4 + 2], up: clip(B.C[c * 4 + 3]) } : null;
  for (let k = L[o + 2]; k < L[o + 3]; k++) {
    const d = B.LI[k] * DS, v = D.slice(d, d + DS), q = { v, p: P.slice(v[1], v[2]), c: clip(v[4]) };
    if (v[7] === 1) {
      const g = v[12];
      q.g = B.G.slice(g, g + 8 + B.G[g + 7] * 5);
    }
    if (v[28]) q.dash = B.X.slice(v[27], v[27] + v[28]);
    if (v[0] === 4) q.x = B.X.slice(v[52], v[52] + 27);
    if ((v[0] === 3 || v[0] === 4 || v[7] === 2) && v[39] === 0) q.s = save(v[38], memo);
    out.d.push(q);
  }
  return out;
}
function emit(s) {
  if (s.e === epoch) return s.at;
  const base = s.base ? emit(s.base) : -1, ids = [];
  const put = (k, a) => {
    room(k, a.length);
    const i = N[k];
    B[k].set(a, i);
    N[k] += a.length;
    return i;
  }, clip = (c) => {
    if (!c) return 0;
    const up = clip(c.up), a = put("P", c.p);
    return put("C", [a, a + c.p.length, c.r, up]) / 4;
  };
  for (const q of s.d) {
    const v = q.v, src = q.s ? emit(q.s) : v[38], a = put("P", q.p), c = clip(q.c), g = q.g ? put("G", q.g) : v[12], u = q.dash ? put("X", q.dash) : v[27],
          x = q.x ? put("X", q.x) : v[52], d = put("D", v);
    D[d + 1] = a;
    D[d + 2] = a + q.p.length;
    D[d + 4] = c;
    D[d + 12] = g;
    D[d + 27] = u;
    D[d + 38] = src;
    D[d + 52] = x;
    ids.push(d / DS);
  }
  s.at = layer(s.w, s.h, ids, base);
  s.e = epoch;
  return s.at;
}
// ---- the 2D context
class State {
  copy(o) {
    this.a = o.a;
    this.b = o.b;
    this.c = o.c;
    this.d = o.d;
    this.e = o.e;
    this.f = o.f;
    this.fs = o.fs;
    this.ss = o.ss;
    this.lw = o.lw;
    this.cap = o.cap;
    this.join = o.join;
    this.ml = o.ml;
    this.ga = o.ga;
    this.op = o.op;
    this.fl = o.fl;
    this.sb = o.sb;
    this.sx = o.sx;
    this.sy = o.sy;
    this.sc = o.sc;
    this.font = o.font;
    this.ta = o.ta;
    this.tb = o.tb;
    this.ls = o.ls;
    this.sm = o.sm;
    this.clip = o.clip;
    this.dash = o.dash;
    this.dof = o.dof;
    this.ce = o.ce;
    return this;
  }
  constructor(o) {
    {
      this.a = 1;
      this.b = 0;
      this.c = 0;
      this.d = 1;
      this.e = 0;
      this.f = 0;
      this.fs = "#000000";
      this.ss = "#000000";
      this.lw = 1;
      this.cap = "butt";
      this.join = "miter";
      this.ml = 10;
      this.ga = 1;
      this.op = "source-over";
      this.fl = "none";
      this.sb = 0;
      this.sx = 0;
      this.sy = 0;
      this.sc = "rgba(0, 0, 0, 0)";
      this.font = "10px sans-serif";
      this.ta = "start";
      this.tb = "alphabetic";
      this.ls = "0px";
      this.sm = true;
      this.clip = 0;
      this.dash = [];
      this.dof = 0;
      this.ce = 0;
    }
    if (o) Object.assign(this, o);
  }
}
const sheets = [];
let sheetE = -1, sheetN = 0;
const filters = new Map();
function filter(s) {
  let f = filters.get(s);
  if (f) return f;
  f = { blur: 0, con: 1, sat: 1 };
  for (const m of s.matchAll(/([a-z-]+)\(([^)]*)\)/g)) {
    const v = parseFloat(m[2]) / (m[2].includes("%") ? 100 : 1);
    if (m[1] === "blur")
      f.blur = v;
    else if (m[1] === "contrast")
      f.con = v;
    else if (m[1] === "saturate")
      f.sat = v;
    else
      no("filter " + s);
  }
  filters.set(s, f);
  return f;
}
class Ctx extends Shape {
  constructor(c, o) {
    super();
    this.canvas = c;
    this.o = o || {};
    this.reset();
  }
  reset() {
    if (!this.free) this.free = [];
    this.s = new State();
    this.st = [];
    this.ps = this.pe = 0;
    this.u = null;
  }
  getContextAttributes() { return { willReadFrequently: !!this.o.willReadFrequently, alpha: this.o.alpha !== false }; }
  save() {
    const o = this.s;
    this.st.push(o);
    this.s = (this.free.pop() || new State()).copy(o);
  }
  restore() {
    if (this.st.length) {
      this.free.push(this.s);
      this.s = this.st.pop();
    }
  }
  // a move, turn or stretch by something that is no number is passed over, as the canvas standard says
  translate(x, y) {
    if (x + y - (x + y) !== 0) return;
    const s = this.s;
    s.e += s.a * x + s.c * y;
    s.f += s.b * x + s.d * y;
  }
  scale(x, y) {
    if (x + y - (x + y) !== 0) return;
    const s = this.s;
    s.a *= x;
    s.b *= x;
    s.c *= y;
    s.d *= y;
  }
  rotate(r) {
    if (r - r !== 0) return;
    const s = this.s, c = Math.cos(r), n = Math.sin(r), a = s.a, b = s.b;
    s.a = a * c + s.c * n;
    s.b = b * c + s.d * n;
    s.c = s.c * c - a * n;
    s.d = s.d * c - b * n;
  }
  transform(a, b, c, d, e, f) {
    if (!ok(a, b, c, d, e, f)) return;
    const s = this.s, A = s.a, B1 = s.b, C = s.c, D1 = s.d;
    s.a = A * a + C * b;
    s.b = B1 * a + D1 * b;
    s.c = A * c + C * d;
    s.d = B1 * c + D1 * d;
    s.e += A * e + C * f;
    s.f += B1 * e + D1 * f;
  }
  setTransform(a, b, c, d, e, f) {
    const s = this.s;
    if (a && typeof a === "object") {
      s.a = a.a;
      s.b = a.b;
      s.c = a.c;
      s.d = a.d;
      s.e = a.e;
      s.f = a.f;
    } else if (a === undefined) {
      s.a = s.d = 1;
      s.b = s.c = s.e = s.f = 0;
    } else if (ok(a, b, c, d, e, f)) {
      s.a = a;
      s.b = b;
      s.c = c;
      s.d = d;
      s.e = e;
      s.f = f;
    }
  }
  resetTransform() { this.setTransform(); }
  getTransform() {
    const s = this.s;
    return new Mat(s.a, s.b, s.c, s.d, s.e, s.f);
  }
  get fillStyle() { return this.s.fs; }
  set fillStyle(v) {
    if (typeof v === "string") {
      if (colour(v)) this.s.fs = v;
    } else if (v instanceof Grad || v instanceof Pattern)
      this.s.fs = v;
  }
  get strokeStyle() { return this.s.ss; }
  set strokeStyle(v) {
    if (typeof v === "string") {
      if (colour(v)) this.s.ss = v;
    } else if (v instanceof Grad || v instanceof Pattern)
      this.s.ss = v;
  }
  get lineWidth() { return this.s.lw; }
  set lineWidth(v) {
    v = +v;
    if (v > 0 && v < Infinity) this.s.lw = v;
  }
  get lineCap() { return this.s.cap; }
  set lineCap(v) {
    if (v === "butt" || v === "round" || v === "square") this.s.cap = v;
  }
  get lineJoin() { return this.s.join; }
  set lineJoin(v) {
    if (v === "miter" || v === "round" || v === "bevel") this.s.join = v;
  }
  get miterLimit() { return this.s.ml; }
  set miterLimit(v) {
    v = +v;
    if (v > 0 && v < Infinity) this.s.ml = v;
  }
  get globalAlpha() { return this.s.ga; }
  set globalAlpha(v) {
    v = +v;
    if (v >= 0 && v <= 1) this.s.ga = v;
  }
  get globalCompositeOperation() { return this.s.op; }
  set globalCompositeOperation(v) {
    if (v in OPS)
      this.s.op = v;
    else
      no("blend " + v);
  }
  get filter() { return this.s.fl; }
  set filter(v) {
    v = String(v);
    if (v !== "none") filter(v);
    this.s.fl = v;
  }
  get shadowBlur() { return this.s.sb; }
  set shadowBlur(v) {
    v = +v;
    if (v >= 0 && v < Infinity) this.s.sb = v;
  }
  get shadowOffsetX() { return this.s.sx; }
  set shadowOffsetX(v) {
    if (ok(+v)) this.s.sx = +v;
  }
  get shadowOffsetY() { return this.s.sy; }
  set shadowOffsetY(v) {
    if (ok(+v)) this.s.sy = +v;
  }
  get shadowColor() { return this.s.sc; }
  set shadowColor(v) {
    if (colour(v)) this.s.sc = v;
  }
  get font() { return this.s.font; }
  set font(v) { this.s.font = v; }
  get textAlign() { return this.s.ta; }
  set textAlign(v) { this.s.ta = v; }
  get textBaseline() { return this.s.tb; }
  set textBaseline(v) { this.s.tb = v; }
  get letterSpacing() { return this.s.ls; }
  set letterSpacing(v) {
    if (/^-?[\d.]+px$/.test(v))
      this.s.ls = v;
    else if (parseFloat(v))
      no("letter spacing " + v);
  }
  get imageSmoothingEnabled() { return this.s.sm; }
  set imageSmoothingEnabled(v) { this.s.sm = !!v; }
  get imageSmoothingQuality() { return "low"; }
  set imageSmoothingQuality(v) {}
  get lineDashOffset() { return this.s.dof; }
  set lineDashOffset(v) {
    if (ok(+v)) this.s.dof = +v;
  }
  setLineDash(a) {
    if (a.every((v) => v >= 0 && v < Infinity)) this.s.dash = a.length % 2 ? [...a, ...a] : [...a];
  }
  getLineDash() { return [...this.s.dash]; }
  // the current path lies in one stretch of P; it moves to the end when something else was written in between
  at(n) {
    room("P", n + (this.pe !== N.P ? this.pe - this.ps : 0));
    if (this.pe !== N.P) {
      const k = this.pe - this.ps;
      if (this.pt === epoch && k)
        P.copyWithin(N.P, this.ps, this.pe);
      else if (k)
        no("a path from an earlier frame");
      this.ps = N.P;
      N.P += k;
    }
    this.pt = epoch;
  }
  beginPath() {
    this.ps = this.pe = N.P;
    this.pt = epoch;
    this.u = null;
  }
  last() {
    const u = this.u, s = this.s;
    if (!u) return null;
    const q = s.a * s.d - s.b * s.c, x = u[0] - s.e, y = u[1] - s.f;
    return [(s.d * x - s.c * y) / q, (s.a * y - s.b * x) / q];
  }
  moveTo(x, y) {
    if (!(x - x === 0 && y - y === 0)) return;
    this.at(3);
    const s = this.s;
    let i = N.P;
    P[i++] = 0;
    const X = P[i++] = s.a * x + s.c * y + s.e, Y = P[i++] = s.b * x + s.d * y + s.f;
    this.pe = N.P = i;
    this.u = [X, Y];
  }
  lineTo(x, y) {
    if (!(x - x === 0 && y - y === 0)) return;
    this.at(3);
    const s = this.s;
    let i = N.P;
    P[i++] = this.u ? 1 : 0;
    const X = P[i++] = s.a * x + s.c * y + s.e, Y = P[i++] = s.b * x + s.d * y + s.f;
    this.pe = N.P = i;
    if (this.u) {
      this.u[0] = X;
      this.u[1] = Y;
    } else
      this.u = [X, Y];
  }
  quadraticCurveTo(c, d, x, y) {
    if (!ok(c, d, x, y)) return;
    if (!this.u) this.moveTo(c, d);
    this.at(5);
    const s = this.s;
    let i = N.P;
    P[i++] = 2;
    P[i++] = s.a * c + s.c * d + s.e;
    P[i++] = s.b * c + s.d * d + s.f;
    this.u[0] = P[i++] = s.a * x + s.c * y + s.e;
    this.u[1] = P[i++] = s.b * x + s.d * y + s.f;
    this.pe = N.P = i;
  }
  bezierCurveTo(c, d, g, h, x, y) {
    const z = c + d + g + h + x + y;
    if (!(z - z === 0)) return;
    if (!this.u) this.moveTo(c, d);
    this.at(7);
    const s = this.s;
    let i = N.P;
    P[i++] = 3;
    P[i++] = s.a * c + s.c * d + s.e;
    P[i++] = s.b * c + s.d * d + s.f;
    P[i++] = s.a * g + s.c * h + s.e;
    P[i++] = s.b * g + s.d * h + s.f;
    this.u[0] = P[i++] = s.a * x + s.c * y + s.e;
    this.u[1] = P[i++] = s.b * x + s.d * y + s.f;
    this.pe = N.P = i;
  }
  closePath() {
    if (!this.u) return;
    this.at(1);
    P[N.P++] = 4;
    this.pe = N.P;
  }
  ellipse(x, y, rx, ry, rot, a0, a1, ccw = false) {
    if (!ok(x, y, rx, ry, rot, a0, a1)) return;
    if (rx < 0 || ry < 0) throw new RangeError("negative radius");
    a1 = arcArgs(a0, a1, ccw);
    this.at(9);
    const s = this.s, c = rot ? Math.cos(rot) : 1, n = rot ? Math.sin(rot) : 0, p = rx * c, q = rx * n, v = -ry * n, w = ry * c;
    let i = N.P;
    P[i++] = 5;
    const X = P[i++] = s.a * x + s.c * y + s.e, Y = P[i++] = s.b * x + s.d * y + s.f, ux = P[i++] = s.a * p + s.c * q, uy = P[i++] = s.b * p + s.d * q,
          vx = P[i++] = s.a * v + s.c * w, vy = P[i++] = s.b * v + s.d * w;
    P[i++] = a0;
    P[i++] = a1;
    this.pe = N.P = i;
    const C = Math.cos(a1), S = Math.sin(a1);
    this.u = [X + ux * C + vx * S, Y + uy * C + vy * S];
  }
  use(p) {
    const u = this.u, ps = this.ps, pe = this.pe, s = this.s, v = p.v;
    const from = N.P;
    room("P", v.length);
    let i = N.P;
    for (let j = 0; j < v.length;) {
      const k = v[j++];
      P[i++] = k;
      if (k === 4) continue;
      if (k === 5) {
        const x = v[j], y = v[j + 1];
        P[i++] = s.a * x + s.c * y + s.e;
        P[i++] = s.b * x + s.d * y + s.f;
        for (let q = j + 2; q < j + 6; q += 2) {
          P[i++] = s.a * v[q] + s.c * v[q + 1];
          P[i++] = s.b * v[q] + s.d * v[q + 1];
        }
        P[i++] = v[j + 6];
        P[i++] = v[j + 7];
        j += 8;
        continue;
      }
      for (let n = k < 2 ? 1 : k; n--; j += 2) {
        P[i++] = s.a * v[j] + s.c * v[j + 1] + s.e;
        P[i++] = s.b * v[j] + s.d * v[j + 1] + s.f;
      }
    }
    N.P = i;
    return [from, i];
  }
  // ---- every painting call ends here
  rec(kind, a, b, rule) {
    room("D", DS);
    const s = this.s, o = N.D;
    D.fill(0, o, o + DS);
    D[o] = kind;
    D[o + 1] = a;
    D[o + 2] = b;
    D[o + 3] = rule;
    if (s.clip && s.ce !== epoch) no("a clip from an earlier frame");
    D[o + 4] = s.clip;
    D[o + 5] = OPS[s.op];
    D[o + 6] = s.ga;
    D[o + 44] = s.sm ? 1 : 0;
    D[o + 45] = D[o + 46] = 1;
    if (s.fl !== "none") {
      const f = filter(s.fl);
      D[o + 30] = f.blur;
      D[o + 45] = f.con;
      D[o + 46] = f.sat;
    }
    if (s.sb > 0 || s.sx || s.sy) {
      const c = colour(s.sc);
      if (c[3] > 0) {
        D[o + 31] = Math.min(s.sb / 2, 128);
        D[o + 32] = s.sx;
        D[o + 33] = s.sy;
        D[o + 34] = c[0];
        D[o + 35] = c[1];
        D[o + 36] = c[2];
        D[o + 37] = c[3];
      }
    }
    N.D += DS;
    this.canvas.add(o / DS);
    return o;
  }
  inv(o, p, q, r, t, u, v) {
    const z = p * t - q * r;
    D[o + 13] = t / z;
    D[o + 14] = -q / z;
    D[o + 15] = -r / z;
    D[o + 16] = p / z;
    D[o + 17] = (r * v - t * u) / z;
    D[o + 18] = (q * u - p * v) / z;
  }
  paint(o, v) {
    const s = this.s;
    if (typeof v === "string") {
      const c = colour(v);
      D[o + 8] = c[0];
      D[o + 9] = c[1];
      D[o + 10] = c[2];
      D[o + 11] = c[3];
    } else if (v instanceof Grad) {
      D[o + 7] = 1;
      D[o + 12] = v.put();
      this.inv(o, s.a, s.b, s.c, s.d, s.e, s.f);
    } else {
      if (v.rep && v.rep !== "repeat") no("pattern " + v.rep);
      D[o + 7] = 2;
      const m = v.m ? new Mat(s.a, s.b, s.c, s.d, s.e, s.f).multiply(v.m) : s;
      this.inv(o, m.a, m.b, m.c, m.d, m.e, m.f);
      source(o, v.src);
      D[o + 42] = v.src.width;
      D[o + 43] = v.src.height;
    }
  }
  span(p) {
    if (p instanceof Path2) return this.use(p);
    if (this.pe > this.ps && this.pt !== epoch) no("a path from an earlier frame");
    return [this.ps, this.pe];
  }
  fill(p, r) {
    if (typeof p === "string") r = p;
    const [a, b] = this.span(p);
    if (b > a) this.paint(this.rec(1, a, b, r === "evenodd" ? 1 : 0), this.s.fs);
  }
  pen(o) {
    const s = this.s;
    D[o + 19] = s.lw;
    D[o + 20] = s.cap === "butt" ? 0 : s.cap === "round" ? 1 : 2;
    D[o + 21] = s.join === "miter" ? 0 : s.join === "round" ? 1 : 2;
    D[o + 22] = s.ml;
    D[o + 23] = s.a;
    D[o + 24] = s.b;
    D[o + 25] = s.c;
    D[o + 26] = s.d;
    if (s.dash.length) {
      room("X", s.dash.length);
      D[o + 27] = N.X;
      D[o + 28] = s.dash.length;
      D[o + 29] = s.dof;
      for (const v of s.dash) B.X[N.X++] = v;
    }
    this.paint(o, s.ss);
  }
  stroke(p) {
    const [a, b] = this.span(p);
    if (b > a) this.pen(this.rec(2, a, b, 0));
  }
  box(x, y, w, h) {
    room("P", 13);
    const s = this.s, i0 = N.P;
    let i = i0;
    const q = (k, u, v) => {
      P[i++] = k;
      P[i++] = s.a * u + s.c * v + s.e;
      P[i++] = s.b * u + s.d * v + s.f;
    };
    q(0, x, y);
    q(1, x + w, y);
    q(1, x + w, y + h);
    q(1, x, y + h);
    P[i++] = 4;
    N.P = i;
    return i0;
  }
  fillRect(x, y, w, h) {
    if (!ok(x, y, w, h) || !w || !h) return;
    const a = this.box(x, y, w, h);
    this.paint(this.rec(1, a, N.P, 0), this.s.fs);
  }
  strokeRect(x, y, w, h) {
    if (!ok(x, y, w, h)) return;
    const a = this.box(x, y, w, h);
    this.pen(this.rec(2, a, N.P, 0));
  }
  clearRect(x, y, w, h) {
    if (!ok(x, y, w, h) || !w || !h) return;
    const s = this.s, c = this.canvas;
    if (!s.clip && !s.b && !s.c && s.a * x + s.e <= 0 && s.d * y + s.f <= 0 && s.a * (x + w) + s.e >= c.w && s.d * (y + h) + s.f >= c.h) {
      if (c.saved) {
        c.saved = null;
        c.scratch = true;
      }
      c.img = null;
      c.wipe();
      touched.add(c);
      return;
    }
    c.begin();
    if (c.empty) return;
    const a = this.box(x, y, w, h), k = this.s;
    this.s = new State({...k, ga: 1, fl: "none", sb: 0, sx: 0, sy: 0 });
    const o = this.rec(1, a, N.P, 0);
    this.s = k;
    D[o + 5] = 13;
    D[o + 11] = 1;
  }
  clip(p, r) {
    if (typeof p === "string") r = p;
    const [a, b] = this.span(p), s = this.s;
    room("C", 4);
    const i = N.C;
    B.C[i] = a;
    B.C[i + 1] = b;
    B.C[i + 2] = r === "evenodd" ? 1 : 0;
    if (s.clip && s.ce !== epoch) no("a clip from an earlier frame");
    B.C[i + 3] = s.clip;
    N.C += 4;
    s.clip = i / 4;
    s.ce = epoch;
  }
  drawImage(im, ...v) {
    const iw = im.naturalWidth || im.width, ih = im.naturalHeight || im.height;
    let sx = 0, sy = 0, sw = iw, sh = ih, dx, dy, dw = iw, dh = ih;
    if (v.length === 2)
      [dx, dy] = v;
    else if (v.length === 4)
      [dx, dy, dw, dh] = v;
    else
      [sx, sy, sw, sh, dx, dy, dw, dh] = v;
    if (!ok(sx, sy, sw, sh, dx, dy, dw, dh) || !sw || !sh || !dw || !dh) return 0;
    let li = 0;
    if (im instanceof Canvas && !im.img) {
      li = im.freeze();
      if (li === -1) {
        if (OPS[this.s.op] < 7) return 0;
        no("an empty picture with blend " + this.s.op);
      }
    }
    const a = this.box(dx, dy, dw, dh), o = this.rec(3, a, N.P, 0), s = this.s, kx = dw / sw, ky = dh / sh;
    if (im instanceof Canvas && !im.img) {
      D[o + 38] = li;
      D[o + 39] = 0;
    } else
      source(o, im);
    D[o + 40] = Math.max(0, Math.min(sx, sx + sw));
    D[o + 41] = Math.max(0, Math.min(sy, sy + sh));
    D[o + 42] = Math.min(iw, Math.max(sx, sx + sw));
    D[o + 43] = Math.min(ih, Math.max(sy, sy + sh));
    const X = dx - sx * kx, Y = dy - sy * ky;
    this.inv(o, s.a * kx, s.b * kx, s.c * ky, s.d * ky, s.a * X + s.c * Y + s.e, s.b * X + s.d * Y + s.f);
    return o + 1;
  }
  words(str, x, y) {
    const s = this.s, l = lay(s.font, String(str), parseFloat(s.ls) || 0),
          X = x -
        (s.ta === "center"                      ? l.width / 2 :
             s.ta === "right" || s.ta === "end" ? l.width :
                                                  0),
          Y = y +
        (s.tb === "middle"          ? l.mid :
             s.tb === "top"         ? l.up :
             s.tb === "hanging"     ? l.asc * .8 :
             s.tb === "bottom"      ? -l.low :
             s.tb === "ideographic" ? -l.desc :
                                      0);
    return [l, X, Y];
  }
  // Chrome's letters stand on whole pixel lines and at quarter pixels along the line; tilted ones at quarter pixels both ways
  letters(str, x, y, line = false) {
    if (!ok(x, y)) return null;
    const [l, X, Y] = this.words(str, x, y);
    if (!l.V.length) return null;
    if (SAY && SAY.test(str))
      process.stderr.write(`#T ${str}|${this.s.font}|${this.s.tb} ${this.s.ta}|y ${y} mid ${l.mid}|m ${
              [this.s.a, this.s.b, this.s.c, this.s.d, this.s.e, this.s.f].join(' ')}|line ${this.s.d * Y + this.s.f} x ${this.s.a * X + this.s.e}\n`);
    const v = l.V, s = this.s, GL = l.GL;
    room("P", v.length);
    const from = N.P;
    let i = from;
    const m = l.was;
    if (m && m.X === X && m.Y === Y && m.a === s.a && m.b === s.b && m.c === s.c && m.d === s.d && m.e === s.e && m.f === s.f && m.line === line) {
      P.set(m.P, i);
      N.P = i + m.P.length;
      this.big = m.big;
      return from;
    }
    const fs = parse(s.font).size, big = Math.sqrt(Math.abs(s.a * s.d - s.b * s.c)) * fs > 256, up = !s.b && !s.c && s.d > 0;
    this.big = big;
    for (let g = 0; g < GL.length; g += 5) {
      let e = s.a * (X + GL[g + 2]) + s.c * Y + s.e, f = s.b * (X + GL[g + 2]) + s.d * Y + s.f;
      const F = GL[g + 3], w = FIT && up && !big && !line && F.fits && !F.away ? fit(F, GL[g + 4], s.d * fs) : null;
      let h = 0;
      if (!big) {
        e = Math.floor(e * 4 + 0.5) / 4;
        f = up ? Math.floor(f + 0.5) : Math.floor(f * 4 + 0.5) / 4;
      }
      for (let j = GL[g]; j < GL[g + 1];) {
        const k = v[j++];
        P[i++] = k;
        if (k === 4) continue;
        for (let n = k < 2 ? 1 : k; n--; j += 2) {
          P[i++] = s.a * v[j] + s.c * v[j + 1] + e;
          P[i++] = w ? w[h++] + f : s.b * v[j] + s.d * v[j + 1] + f;
        }
      }
    }
    N.P = i;
    if (m && m.once === epoch - 1 || m && m.P)
      l.was = { X, Y, a: s.a, b: s.b, c: s.c, d: s.d, e: s.e, f: s.f, line, big, P: P.slice(from, i) };
    else
      l.was = { once: epoch };
    return from;
  }
  // how light the letters are decides how much Chrome lifts or darkens their edges
  tone(o, v) {
    if (this.big || typeof v !== "string") return;
    const c = colour(v), q = Math.pow(.2126 * Math.pow(c[0], 2.2) + .7152 * Math.pow(c[1], 2.2) + .0722 * Math.pow(c[2], 2.2), 1 / 2.2),
          i = Math.round(q * 255) >> 5;
    D[o + 53] = 1 + (i << 5 | i << 2 | i >> 1);
  }
  // Chrome blurs the shadow of every letter by itself and lays them over each other: about how many letters share a place of the glow
  crowd(o, t) {
    if (!(D[o + 31] > 0)) return;
    const s = this.s, l = lay(s.font, String(t), parseFloat(s.ls) || 0), n = l.GL.length / 5;
    if (n > 1) D[o + 54] = 3.545 * D[o + 31] * n / (l.width * Math.sqrt(Math.abs(s.a * s.d - s.b * s.c)) || 1);
  }
  fillText(t, x, y, w) {
    if (w !== undefined) no("text with a largest width");
    const a = this.letters(t, x, y);
    if (a !== null) {
      const o = this.rec(1, a, N.P, 0);
      this.paint(o, this.s.fs);
      this.tone(o, this.s.fs);
      this.crowd(o, t);
    }
  }
  strokeText(t, x, y, w) {
    if (w !== undefined) no("text with a largest width");
    const a = this.letters(t, x, y, true);
    if (a !== null) {
      const o = this.rec(2, a, N.P, 0);
      this.pen(o);
      this.tone(o, this.s.ss);
      this.crowd(o, t);
    }
  }
  measureText(t) {
    const [l, X, Y] = this.words(t, 0, 0), b = l.V.length ? l.box : [0, 0, 0, 0];
    return {
      width: l.width,
      actualBoundingBoxLeft: -(X + b[0]),
      actualBoundingBoxRight: X + b[2],
      actualBoundingBoxAscent: -(Y + b[1]),
      actualBoundingBoxDescent: Y + b[3],
      fontBoundingBoxAscent: l.asc - Y,
      fontBoundingBoxDescent: l.desc + Y,
      emHeightAscent: l.up - Y,
      emHeightDescent: l.low + Y
    };
  }
  createLinearGradient(a, b, c, d) {
    if (!ok(a, b, c, d)) throw new TypeError("non-finite");
    return new Grad(1, [a, b, 0, c, d, 0]);
  }
  createRadialGradient(a, b, r, c, d, q) {
    if (!ok(a, b, r, c, d, q)) throw new TypeError("non-finite");
    return new Grad(2, [a, b, r, c, d, q]);
  }
  createConicGradient() { no("a conic gradient"); }
  createPattern(c, r) { return new Pattern(c, r); }
  createImageData(w, h) {
    if (typeof w === "object") ({ width: w, height: h } = w);
    return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
  }
  putImageData(d, x, y) {
    const c = this.canvas;
    if (x || y || d.width !== c.w || d.height !== c.h) no("raw pixels into a part of a canvas");
    c.wipe();
    c.empty = false;
    c.img = image(c.w, c.h, d.data.slice());
  }
  getImageData() { no("reading pixels back"); }
  isPointInPath() { no("asking whether a point is in a path"); }
  isPointInStroke() { no("asking whether a point is in a line"); }
  // ---- the comic look's shaded figure as one drawing
  sheet() {
    if (sheetE !== epoch) {
      sheetE = epoch;
      sheetN = 0;
    }
    let c = sheets[sheetN];
    if (!c) c = sheets[sheetN] = new Canvas();
    sheetN++;
    if (c.w !== this.canvas.w || c.h !== this.canvas.h) {
      c.w = this.canvas.w;
      c.h = this.canvas.h;
    }
    c.wipe();
    c.saved = null;
    c.img = null;
    c.scratch = true;
    const x = c.getContext("2d");
    x.reset();
    return x;
  }
  tint(o, c, a) {
    D[o - 1 + 47] = 1;
    D[o - 1 + 48] = c[0];
    D[o - 1 + 49] = c[1];
    D[o - 1 + 50] = c[2];
    D[o - 1 + 51] = a;
  }
  figure(F, b, v) {
    const li = F.freeze();
    if (li < 0) return;
    room("X", 27);
    const a = N.X;
    for (const q of v) B.X[N.X++] = q;
    if (N.X - a !== 27) no("shading numbers");
    const k = this.s;
    this.s = new State({...k, a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    const p = this.box(...b), o = this.rec(4, p, N.P, 0);
    this.s = k;
    D[o + 38] = li;
    D[o + 52] = a;
  }
}
function source(o, im) {
  if (im instanceof Canvas) {
    if (im.img) {
      D[o + 38] = im.img.id;
      D[o + 39] = 1;
    } else {
      const l = im.freeze();
      if (l < 0) no("a pattern from an empty canvas");
      D[o + 38] = l;
    }
  } else if (im && im.pic) {
    D[o + 38] = im.pic.id;
    D[o + 39] = 1;
  } else
    no("a picture that is not loaded");
}
function image(w, h, rgba) {
  const m = { id: images.length, width: w, height: h, rgba };
  images.push(m);
  return m;
}
function png(b) {
  let p = 8, w, h, bit, type, pal = null, tr = null;
  const z = [];
  while (p < b.length) {
    const n = b.readUInt32BE(p), t = b.toString("latin1", p + 4, p + 8), d = b.subarray(p + 8, p + 8 + n);
    if (t === "IHDR") {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      bit = d[8];
      type = d[9];
      if (bit !== 8 || d[12]) no("this kind of PNG");
    } else if (t === "PLTE")
      pal = d;
    else if (t === "tRNS")
      tr = d;
    else if (t === "IDAT")
      z.push(d);
    p += 12 + n;
  }
  const c = [1, 0, 3, 1, 2, 0, 4][type], r = zlib.inflateSync(Buffer.concat(z)), s = w * c, o = Buffer.alloc(s * h), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const f = r[y * (s + 1)];
    for (let x = 0; x < s; x++) {
      const v = r[y * (s + 1) + 1 + x], A = x >= c ? o[y * s + x - c] : 0, U = y ? o[(y - 1) * s + x] : 0, Q = x >= c && y ? o[(y - 1) * s + x - c] : 0;
      let q = 0;
      if (f === 1)
        q = A;
      else if (f === 2)
        q = U;
      else if (f === 3)
        q = (A + U) >> 1;
      else if (f === 4) {
        const e = A + U - Q, i = Math.abs(e - A), j = Math.abs(e - U), k = Math.abs(e - Q);
        q = i <= j && i <= k ? A : j <= k ? U : Q;
      }
      o[y * s + x] = v + q;
    }
  }
  for (let i = 0; i < w * h; i++) {
    const k = i * c;
    let R, G, B2, a = 255;
    if (type === 3) {
      const j = o[k];
      R = pal[j * 3];
      G = pal[j * 3 + 1];
      B2 = pal[j * 3 + 2];
      a = tr && j < tr.length ? tr[j] : 255;
    } else if (c <= 2) {
      R = G = B2 = o[k];
      if (c === 2) a = o[k + 1];
    } else {
      R = o[k];
      G = o[k + 1];
      B2 = o[k + 2];
      if (c === 4) a = o[k + 3];
    }
    out[i * 4] = R;
    out[i * 4 + 1] = G;
    out[i * 4 + 2] = B2;
    out[i * 4 + 3] = a;
  }
  return image(w, h, out);
}
// ---- what the film loader needs
export {Canvas, Ctx, Path2, Mat, image, png};
// one frame: everything that was written for the last one is forgotten, except canvases the film keeps
export async function record(main, draw) {
  if (!epoch) keep();  // what the film drew while it was loaded and in setup()
  epoch++;
  N.P = 0;
  N.C = 4;
  N.G = N.X = N.D = N.L = N.LI = 0;
  touched.clear();
  main.wipe();
  if (main.x) main.x.reset();
  await draw(main.getContext("2d"));
  const root = main.freeze();
  if (root * 8 + 8 !== N.L || root < 0) layer(main.w, main.h, [], root);
  keep();
  return N;
}
// canvases drawn now may be used in later frames
function keep() {
  const nl = N.L, ni = N.LI;
  for (const c of touched)
    if (!c.main && !c.scratch && !c.saved && !c.empty && !c.img && c.e === epoch) {
      const l = c.freeze();
      c.saved = save(l);
    }
  N.L = nl;
  N.LI = ni;
}
