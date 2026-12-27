// Draws the tiles that geom.h prepared, many frames at once, and turns finished frames into the encoder's picture format
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
struct __align__(8) Seg {
  u16 x0, y0, x1, y1;
};
struct __align__(8) Step {
  u32 a, b;
};
struct __align__(16) Tile {
  u32 cmd, out;
  u16 n, frame;
  short x, y;
};
struct Lay {
  int x0, y0, w, h;
  u32 at;
};
struct __align__(16) GDraw {
  u32 op;
  float alpha;
  u32 src, ex;
  float c[4], m[6], con, sat, r[4], t[4];
  u32 ss, pad, no[2];
};
struct __align__(16) Blur {
  u32 src, dst, g, dir, x, y, r, pad;
};
struct __align__(16) Img {
  cudaTextureObject_t t;
  int w, h;
};
struct __align__(16) Base {
  u32 seg, cmd, draw, g, lay, tile, blur, pool, last, masks, show, was, home, pad[3];
};
struct __align__(16) MaskJob {
  u32 a, b, out, pad;
};
struct __align__(16) Run {
  u32 upto, frame, first, pad;
};
// the size of the film: the program puts PICW and PICH in front of this text; blocks of 16 x 16 pixels, lines of whole blocks
#ifndef PICW
#define PICW 1080
#define PICH 1920
#endif
#define COLS ((PICW + 15) / 16)
#define ROWS ((PICH + 15) / 16)
#define TILES (COLS * ROWS)
#define STRIDE (COLS * 16)
#define TALL (ROWS * 16)
#define FULL ((u64)STRIDE * TALL * 3 / 2)
#define HALFCOL (PICW % 16 == 8) // the last column of blocks is only half in the picture: the other half repeats the edge
// the picture memory: rows of 32768 pixels; layers lie in it as rectangles
struct Scene {
  const u8 *data;
  u32 *pool;
  const Img *imgs;
  u8 *out;
  u8 *mask;
  u32 *keep;
  cudaTextureObject_t poolPic, keepPic;
  u8 *same;
  u64 *side;
  u32 *home;
  cudaTextureObject_t homePic;
  u32 slot, direct;
  template <class T> __device__ __forceinline__ const T *at(u32 p) const { return (const T *)(data + (u64)p * 16); }
};
// the lists of all frames lie one frame after the other: which frame does number g belong to, and which one is it there?
__device__ __forceinline__ u32 find(const Run *r, u32 n, u32 g, u32 &frame) {
  u32 a = 0, b = n - 1;
  while (a < b) {
    u32 m = (a + b) >> 1;
    if (r[m].upto > g)
      b = m;
    else
      a = m + 1;
  }
  frame = r[a].frame;
  return r[a].first + g - (a ? r[a - 1].upto : 0);
}
__device__ __forceinline__ float cl(float v, float a, float b) { return fminf(fmaxf(v, a), b); }
__device__ __forceinline__ float4 operator*(float4 a, float b) { return make_float4(a.x * b, a.y * b, a.z * b, a.w * b); }
__device__ __forceinline__ float4 operator+(float4 a, float4 b) { return make_float4(a.x + b.x, a.y + b.y, a.z + b.z, a.w + b.w); }
// bytes to numbers without the slow converter: 2^23 + n has n in its last bits
__device__ __forceinline__ float u2f(u32 b) { return __int_as_float(0x4B000000u | b) - 8388608.f; }
__device__ __forceinline__ float b2f(u32 b) { return __int_as_float(0x4B000000u | (b & 255)) - 8388608.f; }
__device__ __forceinline__ float4 un(u32 c) { return make_float4(b2f(c), b2f(c >> 8), b2f(c >> 16), b2f(c >> 24)) * (1.f / 255); }
__device__ __forceinline__ u32 f2b(float v) { return (__float_as_int(cl(v, 0, 1) * 255 + 8388608.f)) & 255; }
__device__ __forceinline__ u32 pack(float4 v) { return f2b(v.x) | f2b(v.y) << 8 | f2b(v.z) << 16 | f2b(v.w) << 24; }
// Chrome's correction of letter edges for light and dark letters
__device__ float lift(float a, float src, float co, float ga) {
  float dst = 1 - src, ls = powf(src, ga), ld = powf(dst, ga);
  a += (1 - a) * co * ld * a;
  if (fabsf(dst - src) < 1.f / 256) return a;
  return cl((powf(ls * a + ld * (1 - a), 1 / ga) - dst) / (src - dst), 0, 1);
}
// exact area of a thread's pixels under all line pieces of a tile. A thread draws N pixels side by side, so all of a piece but the last few sums is worked out once
#define EACH _Pragma("unroll") for (int j = 0; j < N; j++)
template <int N> __device__ __forceinline__ void cover(const Seg *s, int n, int back, int fl, float px, float py, float p, float *A) {
  const float Q = 1.f / 2047;
  float all = back;
  EACH A[j] = 0;
  for (int i = 0; i < n; i++) {
    u64 w = *(const u64 *)(s + i);
    u32 X0 = (u32)w & 0xffff, Y0 = (u32)w >> 16, X1 = (u32)(w >> 32) & 0xffff, Y1 = (u32)(w >> 48);
    float y0 = u2f(Y0) * Q - py, y1 = u2f(Y1) * Q - py, a = cl(y0, 0, 1), b = cl(y1, 0, 1), d = b - a;
    if (X0 & 0x8000) all -= 1 - a;
    if (X1 & 0x8000) all += 1 - b;
    if (d == 0) continue;
    float x0 = u2f(X0 & 0x7fff) * Q - px, k = (u2f(X1 & 0x7fff) * Q - px - x0) / (y1 - y0), u = x0 + (a - y0) * k, v = x0 + (b - y0) * k,
          lo = fminf(u, v) + 192.f - 192.f - 1.f / 16384, hi = fmaxf(u, v) + 192.f - 192.f + 1.f / 16384,
          z = d / (hi - lo); // both on a grid of 1/65536, so that a pixel right of the line gets exactly d
    EACH {
      float l = fminf(lo - j, 1.f), e = fminf(hi - j, 1.f), c = fmaxf(e, 0.f), f = fmaxf(l, 0.f);
      A[j] += z * (e - l - 0.5f * (c - f) * (c + f));
    }
  }
  EACH A[j] += all;
  if (fl & 8) {
    EACH {
      float a = floorf(fminf(fabsf(A[j]) * .25f, 1.f) * 255 + .5f) * (1.f / 255);
      A[j] = a > 0 && a < 1 ? lift(a, p, 1.f, 2.2f) : a;
    }
  } else if (fl & 1) {
    EACH A[j] = fabsf(A[j] - 2 * roundf(0.5f * A[j]));
  } else {
    EACH A[j] = fminf(fabsf(A[j]), 1.f);
  }
}
// where a layer's first pixel is stored: in the frame's own part of the picture memory or among what is kept
__device__ __forceinline__ u32 *where(const Scene &s, u32 at, u32 pool) {
  u32 x = at & 4095, y = at >> 12 & 0x3ffff;
  if (!(at >> 31)) {
    x += pool & 4095;
    y += pool >> 12;
  }
  return (at >> 31 ? s.keep : s.pool) + ((u64)y << 19) + x * 16;
}
// a picture to read from. at(u, v): u, v as in the layer, the middle of its first pixel is .5; in between pixels the card's picture units mix the four neighbours; around the picture there is nothing
struct Src {
  cudaTextureObject_t t;
  float ox, oy, lx, hx, ly, hy;
  __device__ __forceinline__ float4 raw(float u, float v) const {
    return tex2D<float4>(t, u + 49152.f - 49152.f + ox, v + 49152.f - 49152.f + oy);
  } // on the 1/256 grid of the picture units first, so that the result does not depend on where in the memory the picture lies
  __device__ __forceinline__ float inx(float u, float &c) const {
    c = cl(u, lx, hx);
    return fmaxf(1 - fabsf(u - c), 0.f);
  }
  __device__ __forceinline__ float iny(float v, float &c) const {
    c = cl(v, ly, hy);
    return fmaxf(1 - fabsf(v - c), 0.f);
  }
  __device__ __forceinline__ float4 at(float u, float v) const {
    float a, b, w = inx(u, a) * iny(v, b);
    return raw(a, b) * w;
  }
};
__device__ __forceinline__ Src layer(const Scene &s, const Base &b, u32 i) {
  Lay l = s.at<Lay>(b.lay)[i];
  u32 x = l.at & 4095, y = l.at >> 12 & 0x3ffff;
  Src q;
  if (l.at >> 31)
    q.t = s.keepPic;
  else if (l.at >> 30) {
    q.t = s.homePic;
    x += b.home & 4095;
    y += b.home >> 12;
  } else {
    q.t = s.poolPic;
    x += b.pool & 4095;
    y += b.pool >> 12;
  }
  q.ox = ((int)x - l.x0) * 16.f;
  q.oy = ((int)y - l.y0) * 16.f;
  q.lx = l.x0 * 16 + .5f;
  q.hx = (l.x0 + l.w) * 16 - .5f;
  q.ly = l.y0 * 16 + .5f;
  q.hy = (l.y0 + l.h) * 16 - .5f;
  return q;
}
__device__ __forceinline__ Src image(const Img &m) {
  Src q;
  q.t = m.t;
  q.ox = q.oy = 0;
  q.lx = q.ly = .5f;
  q.hx = m.w - .5f;
  q.hy = m.h - .5f;
  return q;
}
// the same layer read straight from memory, for whole pixels: many times what the picture units manage
struct Raw {
  const u32 *p;
  int x0, y0, w, h;
  __device__ __forceinline__ bool in(int x, int y) const { return (u32)(x - x0) < (u32)w && (u32)(y - y0) < (u32)h; }
  __device__ __forceinline__ const u32 *at(int x, int y) const { return p + ((long long)(y - y0) << 15) + (x - x0); }
  __device__ __forceinline__ float alpha(int x, int y) const { return in(x, y) ? b2f(((const u8 *)at(x, y))[3]) * (1.f / 255) : 0.f; }
  __device__ __forceinline__ uint4 four(int x, int y) const { return in(x, y) ? *(const uint4 *)at(x, y) : make_uint4(0, 0, 0, 0); }
};
__device__ __forceinline__ Raw bare(const Scene &s, const Base &b, u32 i) {
  Lay l = s.at<Lay>(b.lay)[i];
  const bool hm = l.at >> 30 == 1;
  const u32 in = l.at >> 31 ? 0 : hm ? b.home : b.pool, x = (l.at & 4095) + (in & 4095), y = (l.at >> 12 & 0x3ffff) + (in >> 12);
  Raw r;
  r.p = (l.at >> 31 ? s.keep : hm ? s.home : s.pool) + ((u64)y << 19) + x * 16;
  r.x0 = l.x0 * 16;
  r.y0 = l.y0 * 16;
  r.w = l.w * 16;
  r.h = l.h * 16;
  return r;
}
__device__ __forceinline__ int wrap(int v, int n) {
  v %= n;
  return v < 0 ? v + n : v;
}
__device__ float4 pick(const Src &q, const GDraw &d, float x, float y) {
  bool rep = (d.op & 15) == 3, soft = d.op >> 12 & 1;
  float u = d.m[0] * x + d.m[2] * y + d.m[4], v = d.m[1] * x + d.m[3] * y + d.m[5];
  if (rep) {
    int w = (int)d.r[2], h = (int)d.r[3];
    auto p = [&](int i, int j) { return q.at(wrap(i, w) + .5f, wrap(j, h) + .5f); };
    if (!soft) return p((int)floorf(u), (int)floorf(v));
    u -= .5f;
    v -= .5f;
    int i = (int)floorf(u), j = (int)floorf(v);
    float f = u - i, g = v - j;
    return (p(i, j) * (1 - f) + p(i + 1, j) * f) * (1 - g) + (p(i, j + 1) * (1 - f) + p(i + 1, j + 1) * f) * g;
  }
  if (!soft) return q.at(cl(floorf(u), floorf(d.r[0]), ceilf(d.r[2]) - 1) + .5f, cl(floorf(v), floorf(d.r[1]), ceilf(d.r[3]) - 1) + .5f);
  return q.at(cl(u, d.r[0] + .5f, d.r[2] - .5f), cl(v, d.r[1] + .5f, d.r[3] - .5f));
}
#define NAN __int_as_float(0x7fc00000)
__device__ float wide(const float *e, const GDraw &d, float x, float y) {
  float u = d.m[0] * x + d.m[2] * y + d.m[4], v = d.m[1] * x + d.m[3] * y + d.m[5], r0 = e[2], dx = e[3] - e[0], dy = e[4] - e[1], dr = e[5] - r0,
        px = u - e[0], py = v - e[1], t;
  float a = dx * dx + dy * dy - dr * dr, b = px * dx + py * dy + r0 * dr, c = px * px + py * py - r0 * r0;
  if (fabsf(a) < 1e-9f) {
    if (b == 0) return NAN;
    t = c / (2 * b);
  } else {
    float q = b * b - a * c;
    if (q < 0) return NAN;
    q = sqrtf(q);
    float t0 = (b + q) / a, t1 = (b - q) / a;
    t = fmaxf(t0, t1);
    if (r0 + t * dr < 0) t = fminf(t0, t1);
  }
  return r0 + t * dr < 0 ? NAN : t;
}
// a shaded figure in one go: cel shadow, rim light, key light and ink line from the figure's own outline (same sums as engine/lit.js)
template <int N> __device__ __forceinline__ void figure(const Raw &q, const float *e, int X, int Y, const float *cov, float4 *out) {
  float n[N];
  bool out1 = false;
  const float A = e[26]; /* a fading figure (A below 1) lets the ink under it show through everywhere, not only at its edge */
  const uint4 c4 = q.four(X, Y);
  const u32 c[4] = { c4.x, c4.y, c4.z, c4.w };
  EACH {
    out[j] = cov[j] > 0 ? un(c[j]) : make_float4(0, 0, 0, 0);
    n[j] = 1;
    if (cov[j] > 0 && out[j].w * A < 1) out1 = true;
  }
  for (int k = 0; k < 3; k++) {
    const float *c = e + 6 + k * 4;
    float hr = c[0], hg = c[1], hb = c[2], ha = c[3];
    if (!(ha > 0)) continue;
    const int dx = X - (int)e[k * 2], dy = Y - (int)e[k * 2 + 1];
    EACH {
      float a = out[j].w;
      if (a > 0) {
        float s = a * (1 - q.alpha(dx + j, dy)) * ha, r = 1 - s, sa = s * a;
        out[j].x = hr * sa + out[j].x * r;
        out[j].y = hg * sa + out[j].y * r;
        out[j].z = hb * sa + out[j].z * r;
      }
    }
  }
  const float ir = e[18], ig = e[19], ib = e[20];
  if (out1 && e[21] > 0)
    for (int i = 0; i < 12; i++) {
      const int dx = X - (int)e[27 + i * 2], dy = Y - (int)e[28 + i * 2];
      EACH if (cov[j] > 0 && out[j].w * A < 1) n[j] *= 1 - q.alpha(dx + j, dy);
    }
  EACH {
    float b = out[j].w * A, k = (1 - n[j]) * A * (1 - b);
    out[j] = make_float4(out[j].x * A + ir * k, out[j].y * A + ig * k, out[j].z * A + ib * k, b + k);
  }
}
__device__ __forceinline__ float chan(int m, float s, float d, float sa, float da) {
  float r;
  switch (m) {
  case 1:
    return s * d + s * (1 - da) + d * (1 - sa);
  case 2:
    return s + d - s * d;
  case 8:
    r = 2 * d <= da ? 2 * s * d : sa * da - 2 * (da - d) * (sa - s);
    break;
  case 9:
    r = fmaxf(s * da, d * sa);
    break;
  case 10:
    r = fminf(s * da, d * sa);
    break;
  case 12:
    r = 2 * s <= sa ? 2 * s * d : sa * da - 2 * (da - d) * (sa - s);
    break;
  default: {
    float cs = sa > 0 ? s / sa : 0, cd = da > 0 ? d / da : 0, g = cd <= .25f ? ((16 * cd - 12) * cd + 4) * cd : sqrtf(cd);
    r = sa * da * (cs <= .5f ? cd - (1 - 2 * cs) * cd * (1 - cd) : cd + (2 * cs - 1) * (g - cd));
  }
  }
  return r + s * (1 - da) + d * (1 - sa);
}
__device__ float4 blend(int m, float4 s, float4 d) {
  switch (m) {
  case 0:
    return s + d * (1 - s.w);
  case 3:
    return make_float4(fminf(s.x + d.x, 1.f), fminf(s.y + d.y, 1.f), fminf(s.z + d.z, 1.f), fminf(s.w + d.w, 1.f));
  case 4:
    return d + s * (1 - d.w);
  case 5:
    return d * (1 - s.w);
  case 6:
    return make_float4(s.x * d.w + d.x * (1 - s.w), s.y * d.w + d.y * (1 - s.w), s.z * d.w + d.z * (1 - s.w), d.w);
  default:
    return make_float4(chan(m, s.x, d.x, s.w, d.w), chan(m, s.y, d.y, s.w, d.w), chan(m, s.z, d.z, s.w, d.w), s.w + d.w - s.w * d.w);
  }
}
// ---- one tile per warp
__device__ __forceinline__ u32 lum(u32 c) { return (u32)(16.5f + (219.f / 255) * (.2126f * b2f(c) + .7152f * b2f(c >> 8) + .0722f * b2f(c >> 16))); }
__device__ __forceinline__ u32 chroma(float R, float G, float B) {
  float Y = .2126f * R + .7152f * G + .0722f * B;
  return (u32)(128.5f + (224.f / 255) * (B - Y) / 1.8556f) | (u32)(128.5f + (224.f / 255) * (R - Y) / 1.5748f) << 8;
}
// a tile of the finished picture goes straight into the encoder's format. Colour sits at the left column of every 2x2 block (weights 1/4 1/2 1/4 over three columns, two rows);
// for its first column a tile needs the last one of the tile to its left, which may be older: both leave what the other needs in s.side, and k_nv12 joins them
template <int N> __device__ __forceinline__ void finish(const Scene &s, const Base &b, u32 fr, const Tile &t, int th, int px, int py, const float4 *o) {
  const int per = 16 / N, me = th & 31, row0 = me & ~(per - 1);
  u32 w[N], v[N];
  EACH w[j] = pack(o[j]);
  if (HALFCOL && t.x == COLS - 1) {
    u32 e = __shfl_sync(0xffffffffu, w[7 % N], row0 + 7 / N);
    if (px >= 8) { EACH w[j] = e; }
  }
  u8 *O = s.out + (u64)(s.slot + fr) * FULL;
  const int x = t.x * 16 + px, y = t.y * 16 + py;
  for (int j = 0; j < N; j += 4) *(u32 *)(O + y * STRIDE + x + j) = lum(w[j]) | lum(w[j + 1]) << 8 | lum(w[j + 2]) << 16 | lum(w[j + 3]) << 24;
  EACH v[j] = __shfl_sync(0xffffffffu, w[j], me ^ per);
  u32 lw = __shfl_sync(0xffffffffu, w[N - 1], px ? me - 1 : me), lv = __shfl_sync(0xffffffffu, v[N - 1], px ? me - 1 : me),
      zw = __shfl_sync(0xffffffffu, w[N - 1], row0 + per - 1), zv = __shfl_sync(0xffffffffu, v[N - 1], row0 + per - 1);
  if (py & 1) return;
  if (!px) {
    lw = w[0];
    lv = v[0];
  }
  auto sum = [](u32 a, u32 b, int k) { return (a >> k & 255) + (b >> k & 255); };
  for (int j = 0; j < N; j += 4) {
    u32 z = 0;
    for (int i = 0; i < 4; i += 2) {
      u32 a = i + j ? w[i + j - 1] : lw, c = i + j ? v[i + j - 1] : lv;
      float q[3];
      for (int k = 0; k < 3; k++) q[k] = .125f * u2f(sum(a, c, k * 8) + sum(w[i + j + 1], v[i + j + 1], k * 8)) + .25f * u2f(sum(w[i + j], v[i + j], k * 8));
      z |= chroma(q[0], q[1], q[2]) << 8 * i;
    }
    *(u32 *)(O + STRIDE * (TALL + y / 2) + x + j) = z;
  }
  if (!px) {
    u64 e = 0;
    for (int k = 0; k < 3; k++) e |= (u64)(2 * sum(w[0], v[0], k * 8) + sum(w[1], v[1], k * 8)) << 11 * k | (u64)sum(zw, zv, k * 8) << (33 + 9 * k);
    s.side[((u64)(b.was >> 16) * TILES + t.y * COLS + t.x) * 8 + (py >> 1)] = e;
  }
}
__device__ __forceinline__ float4 tone(const GDraw &d, float4 v) {
  if (v.w > 0) {
    float q = v.w, r = v.x / q, g = v.y / q, e = v.z / q;
    r = cl((r - .5f) * d.con + .5f, 0, 1);
    g = cl((g - .5f) * d.con + .5f, 0, 1);
    e = cl((e - .5f) * d.con + .5f, 0, 1);
    float z = d.sat, R = (.213f + .787f * z) * r + (.715f - .715f * z) * g + (.072f - .072f * z) * e,
          G = (.213f - .213f * z) * r + (.715f + .285f * z) * g + (.072f - .072f * z) * e,
          B = (.213f - .213f * z) * r + (.715f - .715f * z) * g + (.072f + .928f * z) * e;
    v = make_float4(cl(R, 0, 1) * q, cl(G, 0, 1) * q, cl(B, 0, 1) * q, q);
  }
  return v;
}
// the glow of many letters: each was blurred by itself and laid over the others (con: how many share a place)
__device__ __forceinline__ float crowd(const GDraw &d, float a) { return d.con > 1 ? 1 - powf(fmaxf(1 - a / d.con, 0.f), d.con) : a; }
// KIND: 0 plain colours, 1 also gradients (straight or round, up to 3 stops), multiply and screen, 2 also upright soft pictures, 3 also shaded figures, tinted, turned and shrunk pictures, 4 everything. EDGE: some step covers its pixels only in part.
// Everything that is the same for a whole step is decided once per step; the loops over the pixels only do sums
template <int N, int KIND, bool EDGE> __device__ __forceinline__ void tiles(const Scene &s, u32 run, u32 runs, u32 count) {
  const int TH = 256 / N;
  u32 g = (blockIdx.x * blockDim.x + threadIdx.x) / TH;
  if (g >= count) return;
  int th = threadIdx.x % TH;
  u32 fr, nr = find(s.at<Run>(run), runs, g, fr);
  Base b = s.at<Base>(0)[fr];
  Tile t = s.at<Tile>(b.tile)[nr];
  int px = th % (16 / N) * N, py = th / (16 / N), X = t.x * 16 + px, Y = t.y * 16 + py;
  float4 o[N], v[N];
  float mask[N], a[N];
  EACH {
    o[j] = make_float4(0, 0, 0, 0);
    mask[j] = 1;
    a[j] = 1;
  }
  bool masked = false;
  const Step *c = s.at<Step>(b.cmd) + t.cmd;
  const Seg *seg = s.at<Seg>(b.seg);
#define COV(j) (EDGE ? a[j] : 1.f)
  // the next step and the head of its drawing are fetched while the current one is painted
  const int n = t.n & 0x07ff;
  const GDraw *all = s.at<GDraw>(b.draw);
  auto head = [&](const Step &k) { return *(const uint4 *)&all[k.b & 65535]; };
  auto step = [&](int i) {
    const uint2 v = *(const uint2 *)&c[i];
    Step k;
    k.a = v.x;
    k.b = v.y;
    return k;
  };
  Step k, nk;
  uint4 h, nh;
  k.a = k.b = 0;
  if (n) k = step(0);
  h = head(k);
  for (int i = 0; i < n; i++, k = nk, h = nh) {
    nk = step(min(i + 1, n - 1));
    nh = head(nk);
    int fl = k.b >> 24;
    const GDraw &d = all[k.b & 65535];
    const float al = __int_as_float(h.y);
    const u32 ex = h.w;
    auto row = [&](const float *f) { return *(const float4 *)f; };
    if (EDGE) {
      if (fl & 4) {
        EACH a[j] = 1;
      } else if (fl & 16) {
        const u32 *m = (const u32 *)(s.mask + (u64)k.a * 256 + py * 16 + px);
        u32 w[N / 4];
        for (int j = 0; j < N / 4; j++) w[j] = m[j];
        EACH a[j] = b2f(w[j >> 2] >> 8 * (j & 3)) * (1.f / 255);
      } else {
        cover<N>(seg + (k.a & 0xfffff), k.a >> 20, (signed char)(k.b >> 16 & 255), fl, px, py, d.pad * (1.f / 255), a);
        EACH a[j] = (a[j] * 255 + 12582912.f - 12582912.f) * (1.f / 255);
      }
      if (masked) { EACH a[j] *= mask[j]; }
      if (fl & 2) {
        EACH mask[j] = a[j];
        masked = true;
        continue;
      }
      if (masked) {
        masked = false;
        EACH mask[j] = 1;
      }
      float any = 0;
      EACH any += a[j];
      if (any <= 0) continue;
    }
    const u32 op = h.x;
    int kind = op & 15, bl = KIND ? op >> 4 & 255 : 0;
    // Painting S over o is o * A + B for all three common blends: normal A = 1 - a, B = S; multiply A = 1 - a + S, B = S * (1 - o.w); screen A = 1 - S, B = S.
    // So the sums need no branches, and each pixel is finished before the next one starts
    const bool easy = KIND < 4 || bl <= 2;
    const float g0 = KIND && bl == 2 ? 0.f : 1.f, g1 = !KIND || bl == 0 ? 0.f : bl == 1 ? -1.f : 1.f, g2 = KIND && bl == 1 ? 1.f : 0.f;
    auto paint = [&](int j, float x, float y, float z, float w) {
      float p = 1 - g0 * w, f = KIND ? 1 - g2 * o[j].w : 1.f;
      o[j].w = o[j].w * (1 - w) + w;
      if (KIND) {
        o[j].x = o[j].x * (p - g1 * x) + x * f;
        o[j].y = o[j].y * (p - g1 * y) + y * f;
        o[j].z = o[j].z * (p - g1 * z) + z * f;
      } else {
        o[j].x = o[j].x * p + x;
        o[j].y = o[j].y * p + y;
        o[j].z = o[j].z * p + z;
      }
    };
    if (kind == 0) {
      const float4 dc = row(d.c);
      float q = dc.w * al, x = dc.x * q, y = dc.y * q, z = dc.z * q;
      if (easy) {
        EACH {
          float e = COV(j);
          paint(j, x * e, y * e, z * e, q * e);
        }
        continue;
      }
      EACH {
        float e = COV(j);
        v[j] = make_float4(x * e, y * e, z * e, q * e);
      }
    } else if (KIND >= 1 && kind == 1) {
      const float4 *H = (const float4 *)(s.at<float>(b.g) + ex);
      const float4 h1 = row(d.c), h2 = row(d.r), h3 = row(d.t), *C = H + 4;
      const int gt = h.z & 255, m = h.z >> 8;
      float x = X + .5f, y = Y + .5f, T[N];
      if (gt == 1) {
        float t0 = h1.x * x + h1.y * y + h1.z;
        EACH T[j] = t0 + h1.x * j;
      } else if (gt == 2) {
        float t0 = h1.x * x + h1.y * y + h1.z, t1 = h2.x * x + h2.y * y + h2.z;
        EACH {
          float u = t0 + h1.x * j, w = t1 + h2.x * j;
          T[j] = sqrtf(u * u + w * w) * h1.w + h2.w;
        }
      } else if (KIND == 4) {
        EACH T[j] = wide((const float *)(H + 1), d, x + j, y);
      }
      auto part = [&](float tt) {
        int i = (tt >= h3.x) + (tt >= h3.y) + (tt >= h3.z);
        if (KIND == 4 && i == 3 && m > 3) {
          const float *Q = (const float *)(C + 2 * m + 2);
          while (i < m && Q[i - 3] <= tt) i++;
        }
        return i;
      };
      int was = part(T[0]);
      float4 c0 = C[2 * was], c1 = C[2 * was + 1];
      bool one = part(T[N - 1]) == was && gt != 3 && (gt == 1 || was == part(T[N / 2]));
      auto col = [&](int j, float4 &r) {
        if (!one) {
          int i = part(T[j]);
          if (i != was) {
            was = i;
            c0 = C[2 * i];
            c1 = C[2 * i + 1];
          }
        }
        float w = (c0.w + c1.w * T[j]) * (al * COV(j));
        if (KIND == 4 && gt == 3 && T[j] != T[j]) w = 0;
        r = make_float4((c0.x + c1.x * T[j]) * w, (c0.y + c1.y * T[j]) * w, (c0.z + c1.z * T[j]) * w, w);
      };
      if (easy) {
        EACH {
          float4 r;
          col(j, r);
          paint(j, r.x, r.y, r.z, r.w);
        }
        continue;
      }
      EACH col(j, v[j]);
    } else if (KIND >= 2) {
      const Src q = op >> 15 & 1 ? image(s.imgs[h.z]) : layer(s, b, h.z);
      if (KIND == 3 && kind == 2 && (d.ss > 1 || d.m[1] != 0 || d.m[2] != 0 || !(op >> 12 & 1))) {
        const int n = max((int)d.ss, 1);
        const float e = 1.f / n, z = al * e * e;
        const bool tint = op >> 13 & 1, soft = op >> 12 & 1;
        const float x0 = soft ? d.r[0] + .5f : floorf(d.r[0]), x1 = soft ? d.r[2] - .5f : ceilf(d.r[2]) - 1, y0 = soft ? d.r[1] + .5f : floorf(d.r[1]),
                    y1 = soft ? d.r[3] - .5f : ceilf(d.r[3]) - 1;
        EACH {
          float4 r = make_float4(0, 0, 0, 0);
          if (COV(j) > 0)
            for (int k = 0; k < n; k++)
              for (int i = 0; i < n; i++) {
                const float x = X + j + (i + .5f) * e, y = Y + (k + .5f) * e;
                float u = d.m[0] * x + d.m[2] * y + d.m[4], v = d.m[1] * x + d.m[3] * y + d.m[5];
                if (!soft) {
                  u = floorf(u);
                  v = floorf(v);
                }
                u = cl(u, x0, x1);
                v = cl(v, y0, y1);
                if (!soft) {
                  u += .5f;
                  v += .5f;
                }
                r = r + q.at(u, v);
              }
          if (tint) r.w = crowd(d, r.w);
          r = r * (z * COV(j));
          if (tint) {
            float c = r.w * d.t[3];
            r = make_float4(d.t[0] * c, d.t[1] * c, d.t[2] * c, c);
          }
          paint(j, r.x, r.y, r.z, r.w);
        }
        continue;
      }
      if (KIND <= 3 && kind == 2 || kind == 2 && d.ss <= 1 && op >> 12 & 1 && d.m[1] == 0 && d.m[2] == 0) {
        const float4 ma = row(d.m), mb = row(d.m + 4), dr = row(d.r);
        float yy, w = al * q.iny(cl(ma.w * (Y + .5f) + mb.y, dr.y + .5f, dr.w - .5f), yy), m0 = ma.x, u0 = m0 * (X + .5f) + mb.x, lo = dr.x + .5f,
                  hi = dr.z - .5f;
        if (easy && !(KIND >= 3 && op >> 13 & 1) && !(KIND == 4 && op >> 14 & 1)) {
          EACH {
            float x, wx = q.inx(cl(u0 + m0 * j, lo, hi), x) * (w * COV(j));
            float4 r = q.raw(x, yy);
            paint(j, r.x * wx, r.y * wx, r.z * wx, r.w * wx);
          }
          continue;
        }
        EACH {
          float x, wx = q.inx(cl(u0 + m0 * j, lo, hi), x);
          v[j] = q.raw(x, yy) * (wx * w * COV(j));
        }
        if (KIND >= 3 && op >> 13 & 1) {
          float z = d.t[3], r = d.t[0] * z, g = d.t[1] * z, e = d.t[2] * z;
          EACH {
            float c = crowd(d, v[j].w);
            v[j] = make_float4(r * c, g * c, e * c, z * c);
          }
        }
      } else {
        if (KIND >= 3 && kind == 4)
          figure<N>(bare(s, b, h.z), s.at<float>(b.g) + ex, X, Y, a, v);
        else if (KIND == 4) {
          int n = max((int)d.ss, 1);
          EACH {
            v[j] = make_float4(0, 0, 0, 0);
            if (COV(j) > 0)
              for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++) v[j] = v[j] + pick(q, d, X + j + (x + .5f) / n, Y + (y + .5f) / n);
            v[j] = v[j] * (1.f / (n * n));
          }
          if (op >> 13 & 1) {
            EACH {
              float c = crowd(d, v[j].w) * d.t[3];
              v[j] = make_float4(d.t[0] * c, d.t[1] * c, d.t[2] * c, c);
            }
          }
        }
        EACH v[j] = v[j] * (al * COV(j));
      }
      if (KIND == 4 && op >> 14 & 1) { EACH v[j] = tone(d, v[j]); }
    }
    if (easy) {
      EACH paint(j, v[j].x, v[j].y, v[j].z, v[j].w);
    } else if (KIND == 4) {
      EACH o[j] = blend(bl, v[j], o[j]);
    }
  }
  if (s.direct && t.n >> 11 & 1) {
    finish<N>(s, b, fr, t, th, px, py, o);
    return;
  }
  const bool hm = t.out >> 30;
  const u32 in = hm ? b.home : b.pool;
  u32 *w = (hm ? s.home : s.pool) + ((u64)(((in >> 12) + (t.out >> 12 & 0x3ffff)) * 16 + py) << 15) + ((in & 4095) + (t.out & 4095)) * 16 + px;
  for (int j = 0; j < N; j += 4) *(uint4 *)(w + j) = make_uint4(pack(o[j]), pack(o[j + 1]), pack(o[j + 2]), pack(o[j + 3]));
}
#define KERNEL(NAME, N, KIND, EDGE) \
  extern "C" __global__ void NAME(Scene s, u32 run, u32 runs, u32 count) { tiles<N, KIND, EDGE>(s, run, runs, count); }
KERNEL(k_tile0, 8, 0, false)
KERNEL(k_tile1, 8, 1, false) KERNEL(k_tile2, 8, 2, false) KERNEL(k_tile3, 4, 3, false) KERNEL(k_tile4, 4, 4, false) KERNEL(k_edge0, 8, 0, true)
    KERNEL(k_edge1, 4, 1, true) KERNEL(k_edge2, 4, 2, true) KERNEL(k_edge3, 4, 3, true) KERNEL(k_edge4, 4, 4, true)
    // the mask of one tile, to be kept
    extern "C" __global__ void k_mask(Scene s, u32 run, u32 runs, u32 count) {
  u32 g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5;
  if (g >= count) return;
  int th = threadIdx.x & 31, px = (th & 1) * 8, py = th >> 1;
  u32 fr, nr = find(s.at<Run>(run), runs, g, fr);
  Base b = s.at<Base>(0)[fr];
  MaskJob m = s.at<MaskJob>(b.masks)[nr];
  float a[8];
  cover<8>(s.at<Seg>(b.seg) + (m.a & 0xfffff), m.a >> 20, (signed char)(m.b & 255), m.b >> 8 & 255, px, py, (m.b >> 16) * (1.f / 255), a);
  u32 v[2];
  for (int j = 0; j < 2; j++) v[j] = f2b(a[j * 4]) | f2b(a[j * 4 + 1]) << 8 | f2b(a[j * 4 + 2]) << 16 | f2b(a[j * 4 + 3]) << 24;
  *(uint2 *)(s.mask + (u64)m.out * 256 + py * 16 + px) = make_uint2(v[0], v[1]);
}
// one direction of a blur (at most 12 pixels to each side), four pixels per thread, in whole numbers: weights add up to 65536
extern "C" __global__ void k_blur(Scene s, u32 run, u32 runs, u32 count) {
  u32 g = (blockIdx.x * blockDim.x + threadIdx.x) >> 6;
  if (g >= count) return;
  const int th = threadIdx.x & 63, px = (th & 3) * 4, py = th >> 2;
  u32 fr, nr = find(s.at<Run>(run), runs, g, fr);
  Base b = s.at<Base>(0)[fr];
  Blur t = s.at<Blur>(b.blur)[nr];
  const Raw q = bare(s, b, t.src), o = bare(s, b, t.dst);
  const u32 *W = (const u32 *)(s.at<float>(b.g) + t.g);
  const int x = o.x0 + (int)t.x * 16 + px, y = o.y0 + (int)t.y * 16 + py, r = t.r;
  const u32 M = 0xff00ffu, R0 = t.dir ? 256 : 32768;
  u32 A[4], B[4], C[4], D[4];
#define FOUR _Pragma("unroll") for (int j = 0; j < 4; j++)
  auto one = [&](int j, u32 c, u32 w) {
    A[j] = (c & 255) * w + R0;
    B[j] = (c >> 8 & 255) * w + R0;
    C[j] = (c >> 16 & 255) * w + R0;
    D[j] = (c >> 24) * w + R0;
  };
  auto two = [&](int j, u32 a, u32 b, u32 w) {
    u32 e = (a & M) + (b & M), f = (a >> 8 & M) + (b >> 8 & M);
    A[j] += (e & 0xffff) * w;
    C[j] += (e >> 16) * w;
    B[j] += (f & 0xffff) * w;
    D[j] += (f >> 16) * w;
  };
  if (!t.dir) {
    u32 P[28];
#pragma unroll
    for (int i = 0; i < 7; i++) {
      uint4 v = i == 3 || r > (i < 3 ? 8 - i * 4 : i * 4 - 16) ? q.four(x + i * 4 - 12, y) : make_uint4(0, 0, 0, 0);
      P[i * 4] = v.x;
      P[i * 4 + 1] = v.y;
      P[i * 4 + 2] = v.z;
      P[i * 4 + 3] = v.w;
    }
    FOUR one(j, P[12 + j], W[0]);
#pragma unroll
    for (int k = 1; k <= 12; k++) {
      if (k > r) break;
      const u32 w = W[k];
      FOUR two(j, P[12 + j - k], P[12 + j + k], w);
    }
  } else {
    uint4 v = q.four(x, y);
    {
      const u32 w = W[0], c[4] = { v.x, v.y, v.z, v.w };
      FOUR one(j, c[j], w);
    }
    for (int k = 1; k <= r; k++) {
      const u32 w = W[k];
      uint4 a = q.four(x, y - k), e = q.four(x, y + k);
      two(0, a.x, e.x, w);
      two(1, a.y, e.y, w);
      two(2, a.z, e.z, w);
      two(3, a.w, e.w, w);
    }
  }
  u32 z[4];
  FOUR z[j] = A[j] >> 16 | B[j] >> 16 << 8 | C[j] >> 16 << 16 | D[j] >> 16 << 24;
  *(uint4 *)o.at(x, y) = make_uint4(z[0], z[1], z[2], z[3]);
}
// tiles that did not change are copied from the frame before; the others:
// brightness, and colour sitting at the left column of every 2x2 block (weights 1/4 1/2 1/4 over three columns, two rows). One warp per tile, 4x2 pixels per thread
extern "C" __global__ void k_join(Scene s) {
  u32 g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5;
  const int th = threadIdx.x & 31;
  const u32 f = g / TILES;
  const int tile = g % TILES, tx = tile % COLS, ty = tile / COLS;
  Base b = s.at<Base>(0)[f];
  const u64 *w = s.at<u64>(b.show) + ty * 2;
  const bool fresh = w[tx >> 6] >> (tx & 63) & 1, left = tx && w[(tx - 1) >> 6] >> ((tx - 1) & 63) & 1;
  if (!th) s.same[(u64)(s.slot + f) * TILES + tile] = !(fresh || left);
  u8 *o = s.out + (u64)(s.slot + f) * FULL;
  const u8 *p = s.out + (u64)(b.was & 65535) * FULL;
  const u64 to = (u64)(TALL + ty * 8 + (th >> 2)) * STRIDE + tx * 16 + (th & 3) * 4;
  u32 c = 0;
  if (!fresh) {
    for (int i = th; i < 64; i += 32) {
      u64 q = (u64)(ty * 16 + (i >> 2)) * STRIDE + tx * 16 + (i & 3) * 4;
      *(u32 *)(o + q) = *(const u32 *)(p + q);
    }
    c = *(const u32 *)(p + to);
  }
  if ((fresh || left) && tx && !(th & 3)) {
    const u64 *e = s.side + ((u64)(b.was >> 16) * TILES + tile) * 8 + (th >> 2);
    const u64 a = e[0], l = e[-8];
    float q[3];
    for (int k = 0; k < 3; k++) q[k] = .125f * u2f((u32)(a >> 11 * k & 2047) + (u32)(l >> (33 + 9 * k) & 511));
    const u32 z = chroma(q[0], q[1], q[2]);
    if (fresh)
      *(u16 *)(o + to) = z;
    else
      c = (c & 0xffff0000u) | z;
  }
  if (!fresh) *(u32 *)(o + to) = c;
}
extern "C" __global__ void k_nv12(Scene s, u32 slot0) {
  u32 g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5;
  int th = threadIdx.x & 31;
  u32 f = g / TILES;
  int tile = g % TILES, tx = tile % COLS, ty = tile / COLS, cx = (th & 3) * 4, cy = (th >> 2) * 2;
  Base b = s.at<Base>(0)[f];
  Lay l = s.at<Lay>(b.lay)[b.last];
  u8 *o = s.out + (u64)(slot0 + f) * FULL;
  const bool fresh = s.at<u64>(b.show)[ty * 2 + (tx >> 6)] >> (tx & 63) & 1;
  if (!th && s.same) s.same[(u64)(slot0 + f) * TILES + tile] = !fresh;
  if (!fresh) {
    const u8 *p = s.out + (u64)(b.was & 65535) * FULL;
    for (int i = th; i < 96; i += 32) {
      u64 q = i < 64 ? (u64)(ty * 16 + (i >> 2)) * STRIDE + tx * 16 + (i & 3) * 4 : (u64)(TALL + ty * 8 + ((i - 64) >> 2)) * STRIDE + tx * 16 + (i & 3) * 4;
      *(u32 *)(o + q) = *(const u32 *)(p + q);
    }
    return;
  }
  const u32 *P = where(s, l.at, b.pool) + ((long long)((ty - l.y0) * 16 + cy) << 15) + (tx - l.x0) * 16 + cx;
  const int NX = 32768;
  uint4 r0 = *(const uint4 *)P, r1 = *(const uint4 *)(P + NX);
  u32 a0, a1;
  if (cx || tx) {
    a0 = P[-1];
    a1 = P[NX - 1];
  } else {
    a0 = r0.x;
    a1 = r1.x;
  }
  if (HALFCOL && tx == COLS - 1 && cx >= 8) {
    u32 e0 = P[7 - cx], e1 = P[NX + 7 - cx];
    a0 = e0;
    a1 = e1;
    r0 = make_uint4(e0, e0, e0, e0);
    r1 = make_uint4(e1, e1, e1, e1);
  }
  auto col = [&](u32 u, u32 v) { return make_float3(b2f(u) + b2f(v), b2f(u >> 8) + b2f(v >> 8), b2f(u >> 16) + b2f(v >> 16)); };
  auto lum = [&](u32 c) { return (u32)(16.5f + (219.f / 255) * (.2126f * b2f(c) + .7152f * b2f(c >> 8) + .0722f * b2f(c >> 16))); };
  float3 q[5] = { col(a0, a1), col(r0.x, r1.x), col(r0.y, r1.y), col(r0.z, r1.z), col(r0.w, r1.w) };
  int x = tx * 16 + cx, y = ty * 16 + cy;
  *(u32 *)(o + y * STRIDE + x) = lum(r0.x) | lum(r0.y) << 8 | lum(r0.z) << 16 | lum(r0.w) << 24;
  *(u32 *)(o + (y + 1) * STRIDE + x) = lum(r1.x) | lum(r1.y) << 8 | lum(r1.z) << 16 | lum(r1.w) << 24;
  u32 z = 0;
  for (int i = 0; i < 2; i++) {
    float3 u = q[i * 2], v = q[i * 2 + 1], w = q[i * 2 + 2];
    float R = .125f * (u.x + w.x) + .25f * v.x, G = .125f * (u.y + w.y) + .25f * v.y, B = .125f * (u.z + w.z) + .25f * v.z,
          Y = .2126f * R + .7152f * G + .0722f * B;
    z |= ((u32)(128.5f + (224.f / 255) * (B - Y) / 1.8556f) | (u32)(128.5f + (224.f / 255) * (R - Y) / 1.5748f) << 8) << 16 * i;
  }
  *(u32 *)(o + STRIDE * (TALL + y / 2) + x) = z;
}
// the card fetches a batch's lists from the PC's memory itself: the copy unit would do the same, but each change between computing and copying holds everything up for almost half a millisecond
extern "C" __global__ void k_fetch(const uint4 *from, uint4 *to, u32 n) {
  for (u32 i = blockIdx.x * blockDim.x + threadIdx.x; i < n; i += gridDim.x * blockDim.x) to[i] = from[i];
}
// fast sums
