// One frame packet (CONTRACT.md) becomes small work lists for the card: 16x16 tiles, each with the few line pieces that cross it.
// A Geom belongs to one thread and is used again for every frame, so it stops asking for memory after the first few.
#pragma once
#include <cstdint>
#include <cstring>
#include <cmath>
#include <vector>
#include <algorithm>
#include "store.h"
static int PICW = 1080, PICH = 1920, COLS = 68, ROWS = 120,
           TILES = 8160; // the size of the film, also in blocks of 16 x 16 pixels; set once, before anything else
typedef unsigned char u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef int8_t i8;
typedef int16_t i16;
// ---- what the card reads (raster.cu has the same layouts)
struct Seg {
  u16 x0, y0, x1, y1;
}; // a line inside one tile, 2047 steps per pixel; top bit of x0/x1: this end lies on the tile's left edge
struct Step {
  u32 a, b;
}; // seg | n << 20, draw | back << 16 | fl << 24; fl: 1 evenodd, 2 clip, 4 covered completely, 8 letters, 16 a kept mask (a: its number)
struct Tile {
  u32 cmd, out;
  u16 n, frame;
  i16 x, y;
}; // n: steps | finished picture << 11 | class << 12 (0 plain colours, 1 also gradients and blends, 2 also upright soft pictures, 3 also shaded figures and shadows, 4 everything; + 5: with edges); out: its place in the picture memory, x | y << 12; x, y: in tiles
struct Lay {
  int x0, y0, w, h;
  u32 at;
}; // in tiles; at: its place in the picture memory in tiles, x | y << 12
struct alignas(16) GDraw {
  u32 op;
  float alpha;
  u32 src, ex;
  float c[4], m[6], con, sat, r[4], t[4];
  u32 ss, pad, no[2];
};
struct Blur {
  u32 src, dst, g, dir, r;
  u16 x, y, w, h;
};
struct MaskJob {
  u32 a, b, out, pad;
}; // a mask to be made and kept: seg | n << 20, back | fl << 8 | lightness << 16; blur g: where its weights are, r: how many to each side
static const u32 KEPT = 1u << 31, HOME = 1u << 30, NOWHERE = ~0u; // in Lay.at: this layer lies in the memory that is kept
enum { K_COLOUR, K_GRAD, K_PIC, K_PATTERN, K_FIG };               // op: kind | blend << 4 | smooth << 12 | tint << 13 | filter << 14 | from an image << 15
struct Packet {
  const double *P, *C, *G, *X, *D, *L, *LI;
  u32 nP, nC, nG, nX, nD, nL, nLI;
};
// what a frame was made of, kept until the next frame of the same piece has been compared with it: for every drawing its fingerprint, the layer it reads and the tiles it can touch
struct Box {
  short x0, y0, x1, y1;
};
struct Sig {
  std::atomic<int> frame{ -1 };
  std::vector<int> at, W, H, src;
  std::vector<u64> h;
  std::vector<Box> b;
  // layers that stay on the card from frame to frame: where each lies in its piece's own strip, which of its tiles are up to date, and which show anything
  std::vector<u32> place;
  std::vector<std::vector<Bits>> have, occ;
  Shelves home;
};
struct Geom {
  static constexpr float TOL = 0.06f;
  static float env(const char *n, float v) {
    const char *e = getenv(n);
    return e ? (float)atof(e) : v;
  }
  float SP0 = env("SP0", 0.13f), SP1 = env("SP1", 0.37f), CO = env("CO", 1.0f), GA = env("GA", 2.2f);
  static const int DS = 56, MAXLEV = 24, CLS = 10, STRIP = 136;
  struct Pt {
    float x, y;
  };
  struct Node {
    float x, y, ax, ay, bx, by;
    bool smooth, tight = false;
  };
  struct Clip {
    int sign = 0;
    Hash hash;
    float hull[4];
    int state = 0, x0, y0, w, h;
    std::vector<Step> t;
    std::vector<Bits> F, Q;
  };
  struct Entry {
    Bits keep, sp;
    u32 first, full;
    int next;
  };
  struct Ref {
    int d, mode;
    u32 lay;
    float k;
    int bx[4];
  }; // one drawing in one row of tiles: where it shows, and which of these tiles need more than one plain step
  Packet p;
  const char *bad = 0;
  std::vector<Seg> S;
  std::vector<Step> I;
  std::vector<GDraw> D;
  std::vector<float> G;
  std::vector<Lay> L;
  std::vector<Tile> T[MAXLEV][CLS];
  std::vector<Blur> B[MAXLEV];
  u32 pool = 0;
  Shelves room;
  int levels = 0, last = 0;
  std::vector<MaskJob> K;
  Store *store = 0;
  int batch = 0;
  // ---- working memory
  std::vector<Pt> pts, R;
  std::vector<int> cs;
  std::vector<Node> nd, dn;
  std::vector<Entry> en;
  std::vector<int> head;
  std::vector<Bits> shut, cF, cQ, wide;
  std::vector<u32> sx;
  std::vector<Step> ss;
  std::vector<const Entry *> le;
  std::vector<u8> cls, exact;
  std::vector<int> cnt, bk;
  std::vector<u32> tk;
  std::vector<Bits> cE;
  int obx = 0;
  struct Row {
    Step s[96];
  };
  std::vector<Row> fan_;
  u8 fn[64];
  std::vector<u32> pt, off;
  std::vector<Seg> ps;
  std::vector<Clip> clips;
  std::vector<int> li, lev;
  std::vector<std::vector<Bits>> occ;
  std::vector<Ref> refs;
  int nclip = 0;
  // ---- only what changed: tiles that differ from the frame before (dirty), tiles that have to be drawn for them (need), tiles the encoder gets anew (show)
  const Sig *was = 0;
  Sig *now = 0;
  const int *pics = 0;
  std::vector<std::vector<Bits>> dirty, need;
  std::vector<Bits> show;
  const std::vector<Bits> *want = 0;
  std::vector<u8> same_;
  u32 stay = NOWHERE;
  const std::vector<Bits> *ask = 0;
  std::vector<Bits> askV, askH, askA;
  static const int HIGH = 288; // HIGH: tile rows of a piece's strip
  static void hull(const double *a, const double *e, float *q) {
    float x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    auto pt = [&](double u, double v, double r, double s) {
      x0 = std::min(x0, (float)(u - r));
      x1 = std::max(x1, (float)(u + r));
      y0 = std::min(y0, (float)(v - s));
      y1 = std::max(y1, (float)(v + s));
    };
    while (a < e) {
      int v = (int)*a++;
      if (v == 4) continue;
      if (v == 5) {
        pt(a[0], a[1], std::fabs(a[2]) + std::fabs(a[4]), std::fabs(a[3]) + std::fabs(a[5]));
        a += 8;
        continue;
      }
      for (int n = v < 2 ? 1 : v; n--; a += 2) pt(a[0], a[1], 0, 0);
    }
    q[0] = x0;
    q[1] = y0;
    q[2] = x1;
    q[3] = y1;
  }
  const Clip &sign(int i) {
    Clip &c = clips[i];
    if (c.sign) return c;
    c.sign = 1;
    const double *q = p.C + i * 4;
    c.hash = Hash();
    c.hash.add(p.P + (size_t)q[0], (size_t)(q[1] - q[0]));
    c.hash.add(q[2], 7);
    hull(p.P + (size_t)q[0], p.P + (size_t)q[1], c.hull);
    return c;
  }
  u64 finger(const double *d) {
    Hash h;
    double t[DS];
    memcpy(t, d, sizeof t);
    t[1] = d[2] - d[1];
    t[2] = t[4] = t[12] = t[27] = t[52] = 0;
    if ((d[0] == 3 || d[7] == 2) && d[39] == 1 && pics) t[38] = pics[(int)d[38]];
    h.add(t, DS);
    h.add(p.P + (size_t)d[1], (size_t)(d[2] - d[1]));
    for (int c = (int)d[4]; c; c = (int)p.C[c * 4 + 3]) {
      const Clip &q = sign(c);
      h.block(q.hash.s);
      h.block(q.hash.t);
    }
    if (d[7] == 1) {
      const double *g = p.G + (size_t)d[12];
      h.add(g, 8 + 5 * (size_t)g[7]);
    }
    if (d[28] > 0) h.add(p.X + (size_t)d[27], (size_t)d[28]);
    if (d[0] == 4) h.add(p.X + (size_t)d[52], 27);
    u64 a, b;
    h.end(a, b);
    return a ^ b * 0x9E3779B97F4A7C15ull;
  }
  static float reach(float s) {
    int k = 1;
    while (s / k > 4) k *= 2;
    return 3 * s + 4 * k + 2;
  } // how far a blur carries, in pixels
  Box touch(const double *d, int nw, int nh) {
    float q[4];
    hull(p.P + (size_t)d[1], p.P + (size_t)d[2], q);
    float m = d[53] > 0 ? 1.f : 0;
    if (d[0] == 2) {
      double A = d[23] * d[23] + d[24] * d[24], C = d[25] * d[25] + d[26] * d[26], O = d[23] * d[25] + d[24] * d[26],
             l = (A + C) / 2 + std::sqrt((A - C) * (A - C) / 4 + O * O);
      m += (float)(d[19] / 2 * std::sqrt(l) * (d[21] == 0 ? std::max(d[22], 1.5) : 1.5)) + 1;
    }
    q[0] -= m;
    q[1] -= m;
    q[2] += m;
    q[3] += m;
    if (d[30] > 0) {
      float r = reach((float)d[30]);
      q[0] -= r;
      q[1] -= r;
      q[2] += r;
      q[3] += r;
    }
    if (d[37] > 0) {
      float r = reach((float)d[31]), x = (float)d[32], y = (float)d[33];
      q[0] = std::min(q[0], q[0] + x - r);
      q[2] = std::max(q[2], q[2] + x + r);
      q[1] = std::min(q[1], q[1] + y - r);
      q[3] = std::max(q[3], q[3] + y + r);
    }
    for (int c = (int)d[4]; c; c = (int)p.C[c * 4 + 3]) {
      const Clip &k = sign(c);
      q[0] = std::max(q[0], k.hull[0]);
      q[1] = std::max(q[1], k.hull[1]);
      q[2] = std::min(q[2], k.hull[2]);
      q[3] = std::min(q[3], k.hull[3]);
    }
    if (!(q[0] <= q[2]) || !(q[1] <= q[3])) return { 0, 0, 0, 0 };
    auto lo = [](float v, int n) { return (short)std::min(std::max((int)std::floor(std::max(v, -1e6f) / 16), 0), n); };
    auto hi = [](float v, int n) { return (short)std::min(std::max((int)std::floor(std::min(v, 1e6f) / 16) + 1, 0), n); };
    return { lo(q[0], nw), lo(q[1], nh), hi(q[2], nw), hi(q[3], nh) };
  }
  static void fill(std::vector<Bits> &v, const Box &b) {
    if (b.x0 >= b.x1) return;
    Bits m = Bits::span(b.x0, b.x1);
    for (int y = b.y0; y < b.y1; y++) v[y] |= m;
  }
  static bool meets(const std::vector<Bits> &v, const Box &b) {
    if (b.x0 >= b.x1) return false;
    Bits m = Bits::span(b.x0, b.x1);
    for (int y = b.y0; y < b.y1; y++)
      if ((v[y] & m).any()) return true;
    return false;
  }
  static bool some(const std::vector<Bits> &v) {
    for (auto &b : v)
      if (b.any()) return true;
    return false;
  }
  // tiles of layer a that go with the marked tiles of layer b, seen through drawing d; back: from the drawing to what it reads
  void carry(const double *d, const Box &bx, const std::vector<Bits> &a, std::vector<Bits> &b, int bw, bool back) {
    const Bits all = Bits::span(0, bw), in = Bits::span(bx.x0, bx.x1);
    if (bx.x0 >= bx.x1) return;
    auto whole = [&] {
      if (back)
        for (auto &r : b) r |= all;
      else
        fill(b, bx);
    };
    if (back ? !meets(a, bx) : !some(a)) return;
    if (d[37] > 0) return whole();
    const double haze = d[30] > 0 ? reach((float)d[30]) : 0;
    if (d[0] == 4 && !haze) {
      const double *x = p.X + (size_t)d[52];
      double r = std::fabs(x[21]);
      for (int i = 0; i < 6; i++) r = std::max(r, std::fabs(x[i]));
      int e = (int)std::ceil((r + 1) / 16);
      for (int y = 0; y < (int)a.size(); y++) {
        Bits m = a[y];
        if (back) m = y >= bx.y0 && y < bx.y1 ? m & in : Bits();
        if (!m.any()) continue;
        Bits l = m, q = m;
        for (int i = 0; i < e; i++) {
          l = l.up();
          q = q.down();
          m |= l;
          m |= q;
        }
        m &= back ? all : in;
        for (int v = std::max(y - e, back ? 0 : (int)bx.y0); v <= y + e && v < (back ? (int)b.size() : (int)bx.y1); v++) b[v] |= m;
      }
      return;
    }
    double m0 = d[13], m3 = d[16], m4 = d[17], m5 = d[18];
    if (d[0] == 4 && haze) return whole();
    if (d[0] != 3 || d[14] != 0 || d[15] != 0 || m0 == 0 || m3 == 0) return whole();
    auto lo = [](double v) { return (int)std::floor(std::min(std::max(v, -1e6), 1e6) / 16); };
    auto hi = [](double v) { return (int)std::ceil(std::min(std::max(v, -1e6), 1e6) / 16); };
    for (int y = back ? bx.y0 : 0; y < (back ? bx.y1 : (int)a.size()); y++) {
      Bits m = back ? a[y] & in : a[y];
      if (!m.any()) continue;
      double x0 = m.first() * 16., x1 = m.last() * 16. + 16, y0 = y * 16., y1 = y0 + 16, u0, u1, v0, v1;
      if (back) {
        u0 = (x0 - haze) * m0 + m4;
        u1 = (x1 + haze) * m0 + m4;
        v0 = (y0 - haze) * m3 + m5;
        v1 = (y1 + haze) * m3 + m5;
      } else {
        u0 = (x0 - 1.5 - m4) / m0;
        u1 = (x1 + 1.5 - m4) / m0;
        v0 = (y0 - 1.5 - m5) / m3;
        v1 = (y1 + 1.5 - m5) / m3;
      }
      if (u0 > u1) std::swap(u0, u1);
      if (v0 > v1) std::swap(v0, v1);
      if (!back) {
        u0 -= haze;
        u1 += haze;
        v0 -= haze;
        v1 += haze;
      }
      if (back) {
        auto in = [](double &a, double &b, double l, double h) {
          a = std::max(std::min(a - 1.5, h - 1), l);
          b = std::min(std::max(b + 1.5, l + 1), h);
        };
        in(u0, u1, d[40], d[42]);
        in(v0, v1, d[41], d[43]);
      }
      Bits w = Bits::span(std::max(lo(u0), 0), std::max(std::min(hi(u1), bw), 0));
      w &= back ? all : in;
      for (int v = std::max(lo(v0), back ? 0 : (int)bx.y0); v < hi(v1) && v < (back ? (int)b.size() : (int)bx.y1); v++) b[v] |= w;
    }
  }
  // compares the frame with the one before it and works out which tiles of every layer have to be drawn
  void compare(int n) {
    now->at.assign(1, 0);
    now->W.clear();
    now->H.clear();
    now->src.clear();
    now->h.clear();
    now->b.clear();
    if ((int)dirty.size() < n) {
      dirty.resize(n);
      need.resize(n);
      same_.resize(n);
    }
    for (int i = 0; i < n; i++) {
      const double *l = p.L + i * 8;
      int W = (int)l[0], H = (int)l[1], nw = (W + 15) >> 4, nh = (H + 15) >> 4;
      std::vector<Bits> &dt = dirty[i];
      dt.assign(nh, {});
      need[i].assign(nh, {});
      const int
          wn = was ? (int)was->W.size() : 0,
          o = i == n - 1 ? wn - 1
              : i < wn - 1
                  ? i
                  : -1; /* the picture itself (the last layer) is compared with the picture, a side layer with the side layer of its number, whatever their count */
      bool old = o >= 0 && was->W[o] == W && was->H[o] == H;
      same_[i] = old;
      if (!old)
        for (auto &r : dt) r = Bits::span(0, nw);
      int q = old ? was->at[o] : 0, end = old ? was->at[o + 1] : 0;
      for (size_t j = (size_t)l[2]; j < (size_t)l[3]; j++) {
        const double *d = p.D + (size_t)p.LI[j] * DS;
        u64 h = finger(d);
        int src = (d[0] >= 3 || d[7] == 2) && d[39] == 0 ? (int)d[38] : -1, z = q;
        while (z < end && z < q + 24 && was->h[z] != h) z++;
        Box b;
        if (z < end && was->h[z] == h) {
          b = was->b[z];
          for (; q < z; q++) fill(dt, was->b[q]);
          q++;
          if (src >= 0) carry(d, b, dirty[src], dt, nw, false);
        } else {
          b = touch(d, nw, nh);
          if (old) fill(dt, b);
        }
        now->h.push_back(h);
        now->src.push_back(src);
        now->b.push_back(b);
      }
      for (; q < end; q++) fill(dt, was->b[q]);
      now->at.push_back((int)now->h.size());
      now->W.push_back(W);
      now->H.push_back(H);
    }
    int nw = (now->W[n - 1] + 15) >> 4;
    const Bits all = Bits::span(0, nw);
    show = dirty[n - 1];
    if (direct)
      need[n - 1] = show;
    else
      for (size_t y = 0; y < show.size(); y++) {
        show[y] = (show[y] | show[y].up()) & all;
        need[n - 1][y] = show[y] | show[y].down();
      } // a tile's colour also looks at its left neighbour
    now->place.assign(n, NOWHERE);
    if ((int)now->have.size() < n) {
      now->have.resize(n);
      now->occ.resize(n);
    }
    if (was)
      now->home = was->home;
    else
      now->home.clear(STRIP);
    for (int i = n; i--;) {
      const double *l = p.L + i * 8;
      if (direct && i < n - 1) {
        std::vector<Bits> &nd = need[i], &hv = now->have[i];
        const int lw = (now->W[i] + 15) >> 4, lh = (int)nd.size();
        bool old = same_[i] && was->place[i] != NOWHERE;
        u32 at = old ? was->place[i] : NOWHERE;
        if (!old && some(nd)) {
          Shelves t = now->home;
          at = t.put(lw, lh);
          if (t.high <= HIGH)
            now->home = t;
          else
            at = NOWHERE;
        }
        now->place[i] = at;
        hv.assign(lh, {});
        if (at != NOWHERE)
          for (int y = 0; y < lh; y++) {
            Bits k = old ? was->have[i][y] & ~dirty[i][y] : Bits();
            nd[y] &= ~k;
            hv[y] = k | nd[y];
          }
      }
      if (some(need[i]))
        for (int j = now->at[i]; j < now->at[i + 1]; j++)
          if (int s = now->src[j]; s >= 0)
            carry(p.D + (size_t)p.LI[(size_t)l[2] + j - now->at[i]] * DS, now->b[j], need[i], need[s], (now->W[s] + 15) >> 4, true);
    }
  }
  bool direct = false;  // finished tiles go straight into the encoder's format and find the colours of their left neighbour on the card
  int bx0, by0, bw, bh; // the tiles being filled
  // ---- curves to lines
  static int parts(float dd, float tol) { return std::max(1, (int)std::ceil(std::sqrt(dd / tol))); }
  void go(float x, float y) { pts.push_back({ x, y }); }
  void flat(const double *a, const double *e, float k) {
    pts.clear();
    cs.clear();
    float sx = 0, sy = 0, x = 0, y = 0;
    bool open = false;
    auto start = [&](float u, float v) {
      cs.push_back((int)pts.size());
      go(u, v);
      sx = u;
      sy = v;
      open = true;
    };
    while (a < e) {
      int v = (int)*a++;
      if (v == 0) {
        x = (float)a[0] * k;
        y = (float)a[1] * k;
        a += 2;
        start(x, y);
        continue;
      }
      if (v == 4) {
        x = sx;
        y = sy;
        open = false;
        continue;
      }
      if (v != 5 && !open) start(x, y);
      if (v == 1) {
        x = (float)a[0] * k;
        y = (float)a[1] * k;
        a += 2;
        go(x, y);
      } else if (v == 2) {
        float cx = (float)a[0] * k, cy = (float)a[1] * k, ex = (float)a[2] * k, ey = (float)a[3] * k;
        a += 4;
        int n = parts(0.25f * std::hypot(x - 2 * cx + ex, y - 2 * cy + ey), TOL);
        for (int i = 1; i < n; i++) {
          float t = (float)i / n, u = 1 - t;
          go(u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey);
        }
        go(ex, ey);
        x = ex;
        y = ey;
      } else if (v == 3) {
        float ax = (float)a[0] * k, ay = (float)a[1] * k, bx = (float)a[2] * k, by = (float)a[3] * k, ex = (float)a[4] * k, ey = (float)a[5] * k;
        a += 6;
        int n = parts(0.75f * std::max(std::hypot(x - 2 * ax + bx, y - 2 * ay + by), std::hypot(ax - 2 * bx + ex, ay - 2 * by + ey)), TOL);
        for (int i = 1; i < n; i++) {
          float t = (float)i / n, u = 1 - t, c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t;
          go(c0 * x + c1 * ax + c2 * bx + c3 * ex, c0 * y + c1 * ay + c2 * by + c3 * ey);
        }
        go(ex, ey);
        x = ex;
        y = ey;
      } else {
        float cx = (float)a[0] * k, cy = (float)a[1] * k, ux = (float)a[2] * k, uy = (float)a[3] * k, vx = (float)a[4] * k, vy = (float)a[5] * k;
        double a0 = a[6], a1 = a[7];
        a += 8;
        float r = std::max(std::hypot(ux, uy), std::hypot(vx, vy));
        int n = arcs(r, (float)std::fabs(a1 - a0));
        double st = (a1 - a0) / n;
        float c = (float)std::cos(a0), s = (float)std::sin(a0), dc = (float)std::cos(st), ds = (float)std::sin(st);
        float px = cx + ux * c + vx * s, py = cy + uy * c + vy * s;
        if (!open)
          start(px, py);
        else
          go(px, py);
        for (int i = 1; i <= n; i++) {
          float q = c * dc - s * ds;
          s = s * dc + c * ds;
          c = q;
          if (i == n) {
            c = (float)std::cos(a1);
            s = (float)std::sin(a1);
          }
          go(cx + ux * c + vx * s, cy + uy * c + vy * s);
        }
        x = pts.back().x;
        y = pts.back().y;
      }
    }
  }
  static int arcs(float r, float ang, float tol = TOL) {
    if (r <= tol) return std::max(1, (int)std::ceil(ang / 1.6f));
    return std::max(1, (int)std::ceil(ang / (2 * std::acos(1 - tol / r)) - 1e-4f));
  }
  // ---- pens: the middle line with its directions, then both sides
  float hw, ml, tol;
  int cap, join;
  double M[4], V[4];
  bool sq, dot;
  float dstep, sharp, tiny; // tiny: a line shorter than 1/4096 pixel has no direction of its own (rounding only), Chrome passes over it too
  void side(Node &n, float tx, float ty, bool out) {
    float l = std::hypot(tx, ty);
    if (l > 0) {
      tx /= l;
      ty /= l;
    }
    if (out) {
      n.bx = ty;
      n.by = -tx;
    } else {
      n.ax = ty;
      n.ay = -tx;
    }
  }
  void leg(float x, float y, float t0x, float t0y, float t1x, float t1y) {
    side(nd.back(), t0x, t0y, true);
    Node n{ x, y, 0, 0, 0, 0, false };
    side(n, t1x, t1y, false);
    nd.push_back(n);
  }
  // where a curve turns more between two of its points than an arc of the pen may, the pen turns round on the spot, whatever the corners look like
  void bend(const Node &z) {
    const Node q = nd.back();
    if (q.bx * z.ax + q.by * z.ay < sharp) {
      Node m{ q.x, q.y, q.bx, q.by, z.ax, z.ay, false };
      m.tight = true;
      nd.push_back(m);
    }
  }
  void mid(float x, float y, float tx, float ty, bool first, float fx, float fy) {
    if (first) side(nd.back(), fx, fy, true);
    Node n{ x, y, 0, 0, 0, 0, true };
    side(n, tx, ty, false);
    n.bx = n.ax;
    n.by = n.ay;
    bend(n);
    nd.push_back(n);
  }
  void put(float x, float y, bool r = false) {
    if (sq) {
      float X = (float)(M[0] * x + M[2] * y), Y = (float)(M[1] * x + M[3] * y);
      x = X;
      y = Y;
    }
    (r ? R : pts).push_back({ x, y });
  }
  void fan(float px, float py, float nx, float ny, float ang, bool r) {
    int n = std::max(1, (int)std::ceil(std::fabs(ang) / dstep - 1e-3f));
    float dc = std::cos(ang / n), ds = std::sin(ang / n), c = nx, s = ny;
    for (int i = 1; i < n; i++) {
      float q = c * dc - s * ds;
      s = c * ds + s * dc;
      c = q;
      put(px + c * hw, py + s * hw, r);
    }
  }
  void corner(const Node &n) {
    float px = n.x, py = n.y, d = n.ax * n.bx + n.ay * n.by, cr = n.ax * n.by - n.ay * n.bx;
    if (n.smooth || d > 0.99995f) {
      put(px + n.bx * hw, py + n.by * hw);
      put(px - n.bx * hw, py - n.by * hw, true);
      return;
    }
    bool o = cr < 0;
    float g = o ? -1.f : 1.f, ax = n.ax * g, ay = n.ay * g, bx = n.bx * g, by = n.by * g;
    put(px + ax * hw, py + ay * hw, o);
    if (join == 1 || n.tight)
      fan(px, py, ax, ay, std::atan2(ax * by - ay * bx, d), o);
    else if (join == 0 && std::sqrt(std::max(0.f, (1 + d) / 2)) * ml >= 1) {
      float q = hw / (1 + d);
      put(px + (ax + bx) * q, py + (ay + by) * q, o);
    }
    put(px + bx * hw, py + by * hw, o);
    put(px - ax * hw, py - ay * hw, !o);
    put(px, py, !o);
    put(px - bx * hw, py - by * hw, !o);
  }
  void sweep(std::vector<Node> &n, bool closed) {
    size_t N = n.size();
    if (N < 2) return;
    R.clear();
    cs.push_back((int)pts.size());
    if (closed) {
      for (auto &q : n) corner(q);
      cs.push_back((int)pts.size());
      for (size_t i = R.size(); i--;) pts.push_back(R[i]);
      return;
    }
    Node &a = n[0], &z = n[N - 1];
    put(a.x + a.bx * hw, a.y + a.by * hw);
    put(a.x - a.bx * hw, a.y - a.by * hw, true);
    for (size_t i = 1; i + 1 < N; i++) corner(n[i]);
    put(z.x + z.ax * hw, z.y + z.ay * hw);
    float tx = -z.ay, ty = z.ax;
    if (cap == 1)
      fan(z.x, z.y, z.ax, z.ay, 3.14159265f, false);
    else if (cap == 2) {
      put(z.x + (z.ax + tx) * hw, z.y + (z.ay + ty) * hw);
      put(z.x + (tx - z.ax) * hw, z.y + (ty - z.ay) * hw);
    }
    put(z.x - z.ax * hw, z.y - z.ay * hw);
    for (size_t i = R.size(); i--;) pts.push_back(R[i]);
    tx = -a.by;
    ty = a.bx;
    if (cap == 1)
      fan(a.x, a.y, -a.bx, -a.by, 3.14159265f, false);
    else if (cap == 2) {
      put(a.x + (-a.bx - tx) * hw, a.y + (-a.by - ty) * hw);
      put(a.x + (a.bx - tx) * hw, a.y + (a.by - ty) * hw);
    }
  }
  const double *da;
  int dnum;
  float dpos, dk;
  void finish(bool closed, float sx, float sy) {
    if (nd.empty()) return;
    Node &z = nd.back();
    if (closed && (nd.size() < 2 ? z.x != sx || z.y != sy : (z.x - sx) * (z.x - sx) + (z.y - sy) * (z.y - sy) > tiny))
      leg(sx, sy, sx - z.x, sy - z.y, sx - z.x, sy - z.y);
    if (nd.size() < 2) {
      if (dot && cap && !dnum) {
        float x = nd[0].x, y = nd[0].y;
        std::vector<Node> &n = dn;
        n.clear();
        Node q{ x, y, 0, -1, 0, -1, false };
        n.push_back(q);
        n.push_back(q);
        sweep(n, false);
      }
      nd.clear();
      return;
    }
    if (closed) {
      nd[0].ax = nd.back().ax;
      nd[0].ay = nd.back().ay;
    }
    if (!dnum) {
      if (closed) nd.pop_back();
      sweep(nd, closed);
      nd.clear();
      return;
    }
    float tot = 0;
    for (int i = 0; i < dnum; i++) tot += (float)da[i] * dk;
    if (!(tot > 0)) {
      if (closed) nd.pop_back();
      sweep(nd, closed);
      nd.clear();
      return;
    }
    float at = std::fmod(dpos, tot);
    if (at < 0) at += tot;
    int i = 0;
    while (at >= (float)da[i] * dk) {
      at -= (float)da[i] * dk;
      i = (i + 1) % dnum;
    }
    float left = (float)da[i] * dk - at;
    bool on = !(i & 1);
    dn.clear();
    if (on) { dn.push_back(nd[0]); }
    for (size_t j = 0; j + 1 < nd.size(); j++) {
      const Node &a = nd[j], &b = nd[j + 1];
      float len = std::hypot(b.x - a.x, b.y - a.y), q = 0;
      while (len - q > left) {
        q += left;
        float t = len > 0 ? q / len : 0, nx = a.bx + (b.ax - a.bx) * t, ny = a.by + (b.ay - a.by) * t, l = std::hypot(nx, ny);
        if (l > 0) {
          nx /= l;
          ny /= l;
        }
        Node m{ a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, nx, ny, nx, ny, true };
        if (on) {
          dn.push_back(m);
          sweep(dn, false);
          dn.clear();
        } else {
          dn.clear();
          dn.push_back(m);
        }
        on = !on;
        i = (i + 1) % dnum;
        left = (float)da[i] * dk;
        if (left <= 0 && tot < 1e-3f) break;
      }
      left -= len - q;
      if (on) dn.push_back(b);
    }
    if (on) sweep(dn, false);
    nd.clear();
  }
  void pen(const double *a, const double *e, const double *d, float k) {
    pts.clear();
    cs.clear();
    nd.clear();
    M[0] = d[23] * k;
    M[1] = d[24] * k;
    M[2] = d[25] * k;
    M[3] = d[26] * k;
    double A = M[0] * M[0] + M[1] * M[1], C = M[2] * M[2] + M[3] * M[3], O = M[0] * M[2] + M[1] * M[3], det = M[0] * M[3] - M[1] * M[2];
    if (std::fabs(det) < 1e-12) return;
    sq = std::fabs(A - C) > 1e-5 * A || std::fabs(O) > 1e-5 * A;
    float sc = (float)std::sqrt(sq ? std::max(A, C) : A);
    hw = (float)d[19] / 2 * (sq ? 1 : sc);
    cap = (int)d[20];
    join = (int)d[21];
    ml = (float)d[22];
    tol = sq ? TOL / sc : TOL;
    tiny = 1.f / 4096 / (sq ? sc : 1);
    tiny *= tiny;
    dstep = hw > tol ? 2 * std::acos(1 - tol / hw) : 1.6f;
    sharp = std::cos(std::min(1.5f * dstep, 1.f));
    V[0] = M[3] / det;
    V[1] = -M[1] / det;
    V[2] = -M[2] / det;
    V[3] = M[0] / det;
    dnum = (int)d[28];
    da = p.X + (int)d[27];
    dk = sq ? 1 : sc;
    dpos = (float)d[29] * dk;
    float sx = 0, sy = 0, x = 0, y = 0;
    bool open = false;
    dot = false;
    auto X = [&](double u, double v) { return sq ? (float)((V[0] * u + V[2] * v) * k) : (float)(u * k); };
    auto Y = [&](double u, double v) { return sq ? (float)((V[1] * u + V[3] * v) * k) : (float)(v * k); };
    auto start = [&](float u, float v) {
      nd.clear();
      nd.push_back({ u, v, 0, 0, 0, 0, false });
      sx = u;
      sy = v;
      open = true;
      dot = false;
    };
    while (a < e) {
      int v = (int)*a++;
      if (v == 0) {
        if (open) finish(false, sx, sy);
        x = X(a[0], a[1]);
        y = Y(a[0], a[1]);
        a += 2;
        start(x, y);
        continue;
      }
      if (v == 4) {
        if (open) {
          dot = true;
          finish(true, sx, sy);
        }
        x = sx;
        y = sy;
        open = false;
        continue;
      }
      if (v != 5 && !open) start(x, y);
      if (v == 1) {
        float ex = X(a[0], a[1]), ey = Y(a[0], a[1]);
        a += 2;
        float dx = ex - x, dy = ey - y;
        if (dx * dx + dy * dy > tiny) {
          leg(ex, ey, dx, dy, dx, dy);
          x = ex;
          y = ey;
        } else
          dot = true;
      } else if (v == 2 || v == 3) {
        float c[8];
        c[0] = x;
        c[1] = y;
        if (v == 3)
          for (int i = 0; i < 3; i++) {
            c[2 + 2 * i] = X(a[2 * i], a[2 * i + 1]);
            c[3 + 2 * i] = Y(a[2 * i], a[2 * i + 1]);
          }
        else {
          float qx = X(a[0], a[1]), qy = Y(a[0], a[1]), ex = X(a[2], a[3]), ey = Y(a[2], a[3]);
          c[2] = x + (qx - x) * 2 / 3;
          c[3] = y + (qy - y) * 2 / 3;
          c[4] = ex + (qx - ex) * 2 / 3;
          c[5] = ey + (qy - ey) * 2 / 3;
          c[6] = ex;
          c[7] = ey;
        }
        a += v == 3 ? 6 : 4;
        curve(c);
        x = c[6];
        y = c[7];
      } else {
        float cx = X(a[0], a[1]), cy = Y(a[0], a[1]), ux = X(a[2], a[3]), uy = Y(a[2], a[3]), vx = X(a[4], a[5]), vy = Y(a[4], a[5]);
        double a0 = a[6], a1 = a[7];
        a += 8;
        float c = (float)std::cos(a0), s = (float)std::sin(a0), px = cx + ux * c + vx * s, py = cy + uy * c + vy * s;
        if (!open)
          start(px, py);
        else {
          float dx = px - x, dy = py - y;
          if (dx * dx + dy * dy > tiny) leg(px, py, dx, dy, dx, dy);
        }
        float ang = (float)std::fabs(a1 - a0), r = std::max(std::hypot(ux, uy), std::hypot(vx, vy)), g = a1 >= a0 ? 1.f : -1.f;
        if (ang < 1e-6f || r < 1e-6f) {
          dot = true;
          x = px;
          y = py;
          continue;
        }
        int n = std::max(arcs(r + hw, ang, tol), (int)std::ceil(ang / 0.7f));
        double st = (a1 - a0) / n;
        float dc = (float)std::cos(st), ds = (float)std::sin(st), fx = g * (-ux * s + vx * c), fy = g * (-uy * s + vy * c);
        for (int i = 1; i <= n; i++) {
          float q = c * dc - s * ds;
          s = s * dc + c * ds;
          c = q;
          if (i == n) {
            c = (float)std::cos(a1);
            s = (float)std::sin(a1);
          }
          float qx = cx + ux * c + vx * s, qy = cy + uy * c + vy * s, tx = g * (-ux * s + vx * c), ty = g * (-uy * s + vy * c);
          if (i < n)
            mid(qx, qy, tx, ty, i == 1, fx, fy);
          else if (n == 1)
            leg(qx, qy, fx, fy, tx, ty);
          else {
            Node m{ qx, qy, 0, 0, 0, 0, false };
            side(m, tx, ty, false);
            bend(m);
            nd.push_back(m);
          }
          x = qx;
          y = qy;
        }
      }
    }
    if (open) finish(false, sx, sy);
  }
  void curve(const float *c) {
    float ax = c[2] - c[0], ay = c[3] - c[1], bx = c[4] - c[2], by = c[5] - c[3], gx = c[6] - c[4], gy = c[7] - c[5], e = 1e-10f;
    auto L2 = [](float x, float y) { return x * x + y * y; };
    float sx = ax, sy = ay, zx = gx, zy = gy;
    if (L2(sx, sy) < e) {
      sx = c[4] - c[0];
      sy = c[5] - c[1];
      if (L2(sx, sy) < e) {
        sx = c[6] - c[0];
        sy = c[7] - c[1];
      }
    }
    if (L2(zx, zy) < e) {
      zx = c[6] - c[2];
      zy = c[7] - c[3];
      if (L2(zx, zy) < e) {
        zx = c[6] - c[0];
        zy = c[7] - c[1];
      }
    }
    if (L2(sx, sy) < e && L2(zx, zy) < e) {
      dot = true;
      return;
    }
    auto turn = [&](float ux, float uy, float vx, float vy) {
      return L2(ux, uy) < e || L2(vx, vy) < e ? 0.f : std::fabs(std::atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    };
    float w = turn(sx, sy, bx, by) + turn(bx, by, zx, zy);
    int n =
        std::max(parts(0.75f * std::max(std::hypot(bx - ax, by - ay), std::hypot(gx - bx, gy - by)), tol), (int)std::ceil(1.5f * w / std::min(dstep, 0.7f)));
    if (n > 400) n = 400;
    for (int i = 1; i < n; i++) {
      float t = (float)i / n, u = 1 - t, c0 = u * u * u, c1 = 3 * u * u * t, c2 = 3 * u * t * t, c3 = t * t * t, tx = u * u * ax + 2 * u * t * bx + t * t * gx,
            ty = u * u * ay + 2 * u * t * by + t * t * gy;
      if (L2(tx, ty) < 1e-12f) {
        tx = c[6] - c[0];
        ty = c[7] - c[1];
      }
      mid(c0 * c[0] + c1 * c[2] + c2 * c[4] + c3 * c[6], c0 * c[1] + c1 * c[3] + c2 * c[5] + c3 * c[7], tx, ty, i == 1, sx, sy);
    }
    if (n == 1)
      leg(c[6], c[7], sx, sy, zx, zy);
    else {
      Node m{ c[6], c[7], 0, 0, 0, 0, false };
      side(m, zx, zy, false);
      bend(m);
      nd.push_back(m);
    }
  }
  // ---- lines to tiles
  static float mix(float v, float a, float b) { return a < b ? std::min(std::max(v, a), b) : std::min(std::max(v, b), a); }
  void piece(int r, int c, float x0, float y0, float x1, float y1, int f) {
    int k = (r - by0) * bw + c - bx0;
    const float Q = 2047;
    u16 X0 = (u16)(x0 * Q + .5f), Y0 = (u16)(y0 * Q + .5f), X1 = (u16)(x1 * Q + .5f), Y1 = (u16)(y1 * Q + .5f);
    if (Y0 == Y1 && !f) return;
    if (f & 1) X0 |= 0x8000;
    if (f & 2) X1 |= 0x8000;
    ps.push_back({ X0, Y0, X1, Y1 });
    pt.push_back(k);
    if (!cnt[k]++) {
      tk.push_back(k);
      cQ[r - by0].set(c - bx0 + obx);
    }
  }
  void turn(int r, int c, int by) {
    u32 k = (u32)(r * bw + c);
    if (!bk[k]) tk.push_back(k);
    bk[k] += by;
    cE[r].set(c + obx);
  }
  void row(int r, float xa, float ya, float xb, float yb, int ka, int kb) {
    int e0 = bx0, e1 = bx0 + bw;
    float top = r * 16.f;
    ya -= top;
    yb -= top;
    if (ka == kb) {
      if (ka >= e0 && ka < e1) piece(r, ka, xa - ka * 16.f, ya, xb - ka * 16.f, yb, 0);
      return;
    }
    float s = (yb - ya) / (xb - xa), x = xa, y = ya;
    int k = ka, f = 0;
    if (kb > ka) {
      if (k < e0 - 1) k = std::min(kb, e0 - 1);
      for (; k < kb && k < e1; k++) {
        float X = (k + 1) * 16.f, yn = mix(ya + (X - xa) * s, ya, yb);
        if (k >= e0) piece(r, k, x - k * 16.f, y, 16, yn, f);
        x = X;
        y = yn;
        f = 1;
      }
      if (k == kb && k >= e0 && k < e1) piece(r, k, x - k * 16.f, y, xb - k * 16.f, yb, f);
    } else {
      if (k > e1) k = std::max(kb, e1);
      for (; k > kb && k >= e0; k--) {
        float X = k * 16.f, yn = mix(ya + (X - xa) * s, ya, yb);
        if (k < e1) piece(r, k, x - k * 16.f, y, 0, yn, 2);
        x = X;
        y = yn;
      }
      if (k == kb && k >= e0 && k < e1) piece(r, k, x - k * 16.f, y, xb - k * 16.f, yb, 0);
    }
  }
  void line(float x0, float y0, float x1, float y1) {
    const float q = 1 / 16.f;
    int r0 = (int)std::floor(y0 * q), r1 = (int)std::floor(y1 * q), t0 = by0, t1 = by0 + bh;
    if ((r0 < t0 && r1 < t0) || (r0 >= t1 && r1 >= t1)) return;
    int c0 = (int)std::floor(x0 * q), c1 = (int)std::floor(x1 * q), e1 = bx0 + bw;
    if (c0 >= e1 && c1 >= e1) return;
    if (r0 == r1) {
      if (c0 < bx0 && c1 < bx0) return;
      row(r0, x0, y0, x1, y1, c0, c1);
      return;
    }
    float s = (x1 - x0) / (y1 - y0);
    auto at = [&](int r) { return mix(x0 + (r * 16.f - y0) * s, x0, x1); };
    if (r1 > r0) {
      int r = std::max(r0, t0 - 1);
      float x = r == r0 ? x0 : at(r), y = r == r0 ? y0 : r * 16.f;
      int c = (int)std::floor(x * q);
      for (; r < r1 && r < t1; r++) {
        float X = at(r + 1), Y = (r + 1) * 16.f;
        int k = (int)std::floor(X * q);
        if (r >= t0) row(r, x, y, X, Y, c, k);
        if (r + 1 >= t0 && r + 1 < t1 && k + 1 < e1) turn(r + 1 - t0, std::max(k + 1, bx0) - bx0, 1);
        x = X;
        y = Y;
        c = k;
      }
      if (r == r1 && r >= t0 && r < t1) row(r, x, y, x1, y1, c, c1);
    } else {
      int r = std::min(r0, t1);
      float x = r == r0 ? x0 : at(r + 1), y = r == r0 ? y0 : (r + 1) * 16.f;
      int c = (int)std::floor(x * q);
      for (; r > r1 && r >= t0; r--) {
        float X = at(r), Y = r * 16.f;
        int k = (int)std::floor(X * q);
        if (r < t1) {
          row(r, x, y, X, Y, c, k);
          if (k + 1 < e1) turn(r - t0, std::max(k + 1, bx0) - bx0, -1);
        }
        x = X;
        y = Y;
        c = k;
      }
      if (r == r1 && r >= t0 && r < t1) row(r, x, y, x1, y1, c, c1);
    }
  }
  bool bin(int x0, int y0, int x1, int y1, int ox) {
    float a = 1e9, b = 1e9, c = -1e9, d = -1e9;
    for (auto &q : pts) {
      a = std::min(a, q.x);
      b = std::min(b, q.y);
      c = std::max(c, q.x);
      d = std::max(d, q.y);
    }
    if (!(a <= c) || !(b <= d)) return false;
    x0 = std::max(x0, (int)std::floor(std::max(a, -1e6f) / 16));
    y0 = std::max(y0, (int)std::floor(std::max(b, -1e6f) / 16));
    x1 = std::min(x1, (int)std::floor(std::min(c, 1e6f) / 16) + 1);
    y1 = std::min(y1, (int)std::floor(std::min(d, 1e6f) / 16) + 1);
    if (x0 >= x1 || y0 >= y1) return false;
    bx0 = x0;
    by0 = y0;
    bw = x1 - x0;
    bh = y1 - y0;
    size_t n = (size_t)bw * bh;
    for (u32 k : tk) cnt[k] = bk[k] = 0;
    tk.clear();
    if (cnt.size() < n) {
      cnt.resize(n * 2);
      bk.resize(n * 2);
      off.resize(n * 2);
    }
    cQ.assign(bh, {});
    cE.assign(bh, {});
    obx = bx0 - ox;
    ps.clear();
    pt.clear();
    for (size_t i = 0; i < cs.size(); i++) {
      int s = cs[i], e = i + 1 < cs.size() ? cs[i + 1] : (int)pts.size();
      if (e - s < 2) continue;
      Pt q = pts[e - 1];
      for (int j = s; j < e; j++) {
        Pt r = pts[j];
        line(q.x, q.y, r.x, r.y);
        q = r;
      }
    }
    return true;
  }
  // from the turns noted in bk: the tiles covered completely, and for the others how often the outline goes round their left edge
  void rows(bool eo) {
    cF.assign(bh, {});
    for (int r = 0; r < bh; r++) {
      Bits e = cE[r] | cQ[r];
      if (!e.any()) continue;
      int w = 0, from = -1, *b = &bk[(size_t)r * bw] - obx;
      e.each([&](int x) {
        if (from >= 0) {
          cF[r] |= Bits::span(from, x);
          from = -1;
        }
        bool part = cQ[r].at(x);
        if (cE[r].at(x)) w += b[x];
        if (part) {
          if (!b[x]) tk.push_back((u32)(r * bw + x - obx));
          b[x] = w;
        }
        if (in(w, eo)) from = part ? x + 1 : x;
      });
      if (from >= 0 && from < bw + obx) cF[r] |= Bits::span(from, bw + obx);
    }
  }
  void drop() {
    for (size_t i = 0; i < ps.size(); i++) {
      u32 &o = off[pt[i]];
      if (o != ~0u) S[o++] = ps[i];
    }
  }
  // Chrome smooths letters sideways: four copies a little apart, counted as a quarter each
  void spread() {
    const float O[3] = { SP0, -SP1, SP1 };
    size_t n = pts.size(), m = cs.size();
    for (int k = 0; k < 3; k++)
      for (size_t i = 0; i < m; i++) cs.push_back(cs[i] + (int)(n * (k + 1)));
    pts.resize(n * 4);
    for (int k = 0; k < 3; k++)
      for (size_t i = 0; i < n; i++) pts[n * (k + 1) + i] = { pts[i].x + O[k], pts[i].y };
    for (size_t i = 0; i < n; i++) pts[i].x -= SP0;
  }
  // the outline in pts, cut into tiles for good: its masks are made once, before this batch is drawn
  Kept *keep(Store::Slot *sl, int ox, int oy, int nw, int nh, bool eo, int tone) {
    if (!bin(ox, oy, ox + nw, oy + nh, 0)) {
      Kept *k = store->fresh(batch);
      store->done(sl, k);
      return k;
    }
    u32 n = 0;
    for (u32 i : tk) {
      int c = cnt[i];
      if (c > 4095 || S.size() + ps.size() >= 1 << 20) return 0;
      n += c > 0;
    }
    u32 at = store->masks.fetch_add(n);
    if (at + n > store->maskCap) return 0;
    Kept *k = store->fresh(batch);
    k->x0 = bx0;
    k->y0 = by0;
    k->w = bw;
    k->h = bh;
    rows(eo);
    k->F = cF;
    k->Q = cQ;
    k->t.assign((size_t)bw * bh, 0);
    u32 to = (u32)S.size();
    for (int r = 0; r < bh; r++)
      cQ[r].each([&](int x) {
        size_t i = (size_t)r * bw + x - bx0;
        K.push_back({ to | (u32)cnt[i] << 20, (u32)(u8)(i8)bk[i] | (u32)((eo ? 1 : 0) | (tone > 0 ? 8 : 0)) << 8 | (u32)std::max(tone - 1, 0) << 16, at, 0 });
        off[i] = to;
        to += cnt[i];
        k->t[i] = at++;
      });
    S.resize(to);
    drop();
    store->done(sl, k);
    return k;
  }
  // the part of a kept drawing that lies here
  bool take(const Kept &k, int x0, int y0, int x1, int y1) {
    x0 = std::max(x0, k.x0);
    y0 = std::max(y0, k.y0);
    x1 = std::min(x1, k.x0 + k.w);
    y1 = std::min(y1, k.y0 + k.h);
    if (x0 >= x1 || y0 >= y1) return false;
    bx0 = x0;
    by0 = y0;
    bw = x1 - x0;
    bh = y1 - y0;
    Bits m = Bits::span(x0, x1);
    cF.resize(bh);
    cQ.resize(bh);
    for (int y = 0; y < bh; y++) {
      cF[y] = k.F[y + y0 - k.y0] & m;
      cQ[y] = k.Q[y + y0 - k.y0] & m;
    }
    return true;
  }
  // an upright rectangle that covers every tile it touches (what sticks out over the layer's own size does not count)
  bool whole(int x0, int y0, int x1, int y1, int ox, float W, float H) {
    size_t n = pts.size();
    if (cs.size() != 1 || n < 4 || n > 5 || (n == 5 && (pts[4].x != pts[0].x || pts[4].y != pts[0].y))) return false;
    const Pt *q = pts.data();
    if (!(q[0].x == q[1].x && q[2].x == q[3].x && q[1].y == q[2].y && q[3].y == q[0].y) &&
        !(q[0].y == q[1].y && q[2].y == q[3].y && q[1].x == q[2].x && q[3].x == q[0].x))
      return false;
    float a = std::min(q[0].x, q[2].x), c = std::max(q[0].x, q[2].x), b = std::min(q[0].y, q[2].y), d = std::max(q[0].y, q[2].y);
    if (c >= W) c = 1e6f;
    if (d >= H) d = 1e6f;
    x0 = std::max(x0, (int)std::floor(std::max(a, -1e6f) / 16));
    y0 = std::max(y0, (int)std::floor(std::max(b, -1e6f) / 16));
    x1 = std::min(x1, (int)std::ceil(std::min(c, 1e6f) / 16));
    y1 = std::min(y1, (int)std::ceil(std::min(d, 1e6f) / 16));
    if (x0 >= x1 || y0 >= y1 || a > x0 * 16 || b > y0 * 16 || c < x1 * 16 || d < y1 * 16) return false;
    bx0 = x0;
    by0 = y0;
    bw = x1 - x0;
    bh = y1 - y0;
    ps.clear();
    cF.assign(bh, Bits::span(x0 - ox, x1 - ox));
    cQ.assign(bh, {});
    return true;
  }
  static bool in(int back, bool eo) { return eo ? back & 1 : back != 0; }
  // ---- clips, worked out once per frame and then looked up
  Clip &clip(int i, int W, int H) {
    Clip &c = clips[i];
    if (c.state) return c;
    const double *q = p.C + i * 4;
    flat(p.P + (size_t)q[0], p.P + (size_t)q[1], 1);
    c.state = 1;
    if (!bin(0, 0, (W + 15) >> 4, (H + 15) >> 4, 0)) {
      c.x0 = c.y0 = c.w = c.h = 0;
      return c;
    }
    bool eo = q[2] == 1;
    c.x0 = bx0;
    c.y0 = by0;
    c.w = bw;
    c.h = bh;
    rows(eo);
    c.F = cF;
    c.Q = cQ;
    c.t.resize((size_t)bw * bh);
    u32 to = (u32)S.size();
    for (int r = 0; r < bh; r++)
      cQ[r].each([&](int x) {
        size_t k = (size_t)r * bw + x - bx0;
        c.t[k] = { to | (u32)cnt[k] << 20, (u32)(u8)(i8)bk[k] << 16 | (u32)(2 | (eo ? 1 : 0)) << 24 };
        off[k] = to;
        to += cnt[k];
        if (cnt[k] > 4095 || to >= 1 << 20) bad = "a clip with too many lines in one tile";
      });
    S.resize(to);
    drop();
    return c;
  }
  // ---- one layer: its drawings from the top down, so that hidden ones cost nothing
  void raster(const std::vector<Ref> &rf, int L0, int W, int H, float k, int ox, int oy, int nw, int nh, int level) { // ox.. nh: the layer's tiles
    if (nw > 128) {
      bad = "a layer wider than 2048 pixels";
      return;
    }
    head.assign(nh, -1);
    shut.assign(nh, {});
    en.clear();
    sx.clear();
    ss.clear();
    int open = nw * nh, rx0 = ox, ry0 = oy, rx1 = ox + nw, ry1 = oy + nh;
    if (want) {
      Bits e;
      open = 0;
      rx0 = 0;
      ry0 = nh;
      ry1 = 0;
      for (int y = 0; y < nh; y++) {
        const Bits &w = (*want)[y];
        shut[y] = ~w;
        open += w.count();
        if (w.any()) {
          e |= w;
          ry0 = std::min(ry0, y);
          ry1 = y + 1;
        }
      }
      if (e.any()) {
        rx0 = ox + e.first();
        rx1 = ox + e.last() + 1;
      }
      ry0 += oy;
      ry1 += oy;
    }
    for (size_t j = rf.size(); j-- && open;) {
      const Ref &r = rf[j];
      const double *d = p.D + (size_t)r.d * DS;
      int x0 = rx0, y0 = ry0, x1 = rx1, y1 = ry1, ch[16], nc = 0;
      GDraw g;
      memset(&g, 0, sizeof g);
      int blend = (int)d[5];
      bool opaque = false, fig = false;
      if (r.mode != 3)
        for (int c = (int)d[4]; c; c = (int)p.C[c * 4 + 3]) {
          if (nc == 16) {
            bad = "clips nested too deep";
            return;
          }
          ch[nc++] = c;
          Clip &q = clip(c, W, H);
          x0 = std::max(x0, q.x0);
          y0 = std::max(y0, q.y0);
          x1 = std::min(x1, q.x0 + q.w);
          y1 = std::min(y1, q.y0 + q.h);
        }
      if (x0 >= x1 || y0 >= y1) continue;
      if (blend == 13) blend = 5;
      if (blend == 7 || blend >= 14) {
        bad = "a blend that also changes what it does not cover";
        return;
      }
      bool eo = false;
      Kept *kept = 0;
      g.alpha = r.mode == 3 ? 1.f : (float)d[6];
      if (!(g.alpha > 0)) continue;
      u32 op = blend << 4;
      if (r.mode == 1 || r.mode == 2) { // the finished blur of a drawing (1) or of its shadow (2)
        const Lay &q = L[r.lay];
        pts.clear();
        cs.assign(1, 0);
        float a = r.bx[0] * 1.f, b = r.bx[1] * 1.f, c = r.bx[2] * 1.f, e = r.bx[3] * 1.f;
        go(a, b);
        go(c, b);
        go(c, e);
        go(a, e);
        g.src = r.lay;
        g.m[0] = g.m[3] = 1 / r.k;
        op |= K_PIC | (r.k != 1 ? 1 << 12 : 0);
        g.r[0] = q.x0 * 16.f;
        g.r[1] = q.y0 * 16.f;
        g.r[2] = (q.x0 + q.w) * 16.f;
        g.r[3] = (q.y0 + q.h) * 16.f;
        g.ss = 1;
        if (r.mode == 2) {
          op |= 1 << 13;
          g.con = (float)std::max(d[54], 1.);
          for (int i = 0; i < 4; i++) g.t[i] = (float)d[34 + i];
          g.m[4] = -(float)d[32] / r.k;
          g.m[5] = -(float)d[33] / r.k;
        } else if (d[45] != 1 || d[46] != 1) {
          op |= 1 << 14;
          g.con = (float)d[45];
          g.sat = (float)d[46];
        }
      } else {
        const double *a = p.P + (size_t)d[1], *e = p.P + (size_t)d[2];
        int kind = (int)d[0], paint = (int)d[7];
        eo = kind != 2 && d[3] == 1;
        Store::Slot *sl = 0;
        int what = 0;
        if (store && !r.mode && kind <= 2 && e - a > (kind == 2 ? 6 : 24)) {
          Hash h;
          h.add(a, e - a);
          h.add(d[0], d[3]);
          h.add(nw * 65536. + nh, d[53]);
          if (kind == 2) {
            h.add(d + 19, 8);
            h.add(d[28], d[29]);
            if (d[28] > 0) h.add(p.X + (size_t)d[27], (size_t)d[28]);
          }
          u64 u, v;
          h.end(u, v);
          kept = store->look(u, v, batch, what, sl);
        }
        if (!kept) {
          if (kind == 2)
            pen(a, e, d, k);
          else
            flat(a, e, k);
          if (r.mode == 3 && trims) crop(k);
          if (d[53] > 0 && !linear) spread();
          if (what == 2) kept = keep(sl, ox, oy, nw, nh, eo, (int)d[53]);
        }
        if (kind == 4) {
          fig = true;
          op |= K_FIG;
          g.src = li[(int)d[38]];
          while (G.size() & 3) G.push_back(0);
          g.ex = (u32)G.size();
          const double *x = p.X + (size_t)d[52];
          for (int i = 0; i < 27; i++) G.push_back((float)x[i]);
          for (int i = 0; i < 12; i++) {
            double q = i / 12. * 3.14159265358979323846 * 2;
            G.push_back((float)std::floor(std::cos(q) * x[21] + .5));
            G.push_back((float)std::floor(std::sin(q) * x[21] + .5));
          }
        } else if (kind == 3 || paint == 2) {
          op |= kind == 3 ? K_PIC : K_PATTERN;
          if (d[39] == 1) {
            op |= 1 << 15;
            g.src = (u32)d[38];
          } else
            g.src = li[(int)d[38]];
          for (int i = 0; i < 6; i++) g.m[i] = (float)(d[13 + i] * (i < 4 ? 1 / k : 1));
          for (int i = 0; i < 4; i++) g.r[i] = (float)d[40 + i];
          if (d[44] == 1) op |= 1 << 12;
          if (d[47] == 1) {
            op |= 1 << 13;
            for (int i = 0; i < 4; i++) g.t[i] = (float)d[48 + i];
          }
          if (d[45] != 1 || d[46] != 1) {
            op |= 1 << 14;
            g.con = (float)d[45];
            g.sat = (float)d[46];
          }
          g.ss = (u32)std::max(1.f, std::round(1 / k));
        } else if (paint == 1) {
          const double *q = p.G + (size_t)d[12];
          int m = (int)q[7];
          if (!m) continue;
          op |= K_GRAD;
          bool full = q[0] == 1 || (q[1] == q[4] && q[2] == q[5]);
          for (int i = 0; i < m; i++)
            if (q[12 + i * 5] < 1) full = false;
          opaque = full && g.alpha >= 1 && !blend;
          double mt[6];
          for (int i = 0; i < 6; i++) {
            mt[i] = d[13 + i] * (i < 4 ? 1 / k : 1);
            g.m[i] = (float)mt[i];
          }
          if (!grad(q, m, mt, g)) continue;
          if (d[45] != 1 || d[46] != 1) {
            op |= 1 << 14;
            g.con = (float)d[45];
            g.sat = (float)d[46];
          }
        } else {
          for (int i = 0; i < 4; i++) g.c[i] = (float)d[8 + i];
          if (!(g.c[3] > 0)) continue;
          opaque = g.alpha * g.c[3] >= 1 && !blend;
          if (d[45] != 1 || d[46] != 1) {
            op |= 1 << 14;
            g.con = (float)d[45];
            g.sat = (float)d[46];
          }
        }
      }
      bool text = r.mode != 1 && r.mode != 2 && d[53] > 0 && !linear;
      if (text) g.pad = (u32)d[53] - 1;
      if (kept) {
        if (!take(*kept, x0, y0, x1, y1)) continue;
      } else if (!whole(x0, y0, x1, y1, ox, loose ? W - 1e-4f : 1e9f, loose ? H - 1e-4f : 1e9f)) {
        if (!bin(x0, y0, x1, y1, ox)) continue;
        rows(eo);
      }
      if (opaque) op |= 1 << 16;
      g.op = op;
      u32 gi = (u32)D.size();
      bool used = false;
      if (fig) {
        int e = (int)std::ceil(G[g.ex + 21] / 16);
        const std::vector<Bits> &oc = occ[g.src];
        wide.assign(bh, {});
        for (int y = 0; y < bh; y++) {
          Bits m;
          for (int v = std::max(y + by0 - e, 0); v <= y + by0 + e && v < (int)oc.size(); v++) m |= oc[v];
          Bits l = m, r = m;
          for (int i = 0; i < e; i++) {
            l = l.up();
            r = r.down();
            m |= l;
            m |= r;
          }
          wide[y] = m;
        }
      }
      // row by row: the tiles where it shows, and the steps of those that are not simply covered
      u32 to = (u32)S.size();
      const u32 fl = (u32)((eo ? 1 : 0) | (text ? 8 : 0)) << 24, full = gi | 4u << 24;
      for (int y = 0; y < bh; y++) {
        const int Y = y + by0;
        Bits m = (cF[y] | cQ[y]) & ~shut[Y - oy], sp = cQ[y];
        for (int c = 0; c < nc; c++) {
          const Clip &q = clips[ch[c]];
          m &= q.F[Y - q.y0] | q.Q[Y - q.y0];
          sp |= q.Q[Y - q.y0];
        }
        if (fig) m &= wide[y];
        sp &= m;
        const size_t at = (size_t)y * bw - (bx0 - ox);
        if (!kept) (cQ[y] & ~m).each([&](int x) { off[at + x] = ~0u; });
        if (!m.any()) continue;
        used = true;
        en.push_back({ m, sp, (u32)sx.size(), full, head[Y - oy] });
        head[Y - oy] = (int)en.size() - 1;
        sp.each([&](int x) {
          sx.push_back((u32)ss.size());
          for (int c = nc; c--;) {
            const Clip &q = clips[ch[c]];
            if (q.Q[Y - q.y0].at(x)) ss.push_back(q.t[(size_t)(Y - q.y0) * q.w + x - q.x0]);
          }
          if (!cQ[y].at(x))
            ss.push_back({ 0, full });
          else if (kept)
            ss.push_back({ kept->t[(size_t)(Y - kept->y0) * kept->w + x - kept->x0], gi | 16u << 24 });
          else {
            size_t i = at + x;
            if (cnt[i] > 4095 || bk[i] > 127 || bk[i] < -127) bad = "too many lines in one tile";
            off[i] = to;
            ss.push_back({ to | (u32)cnt[i] << 20, gi | (u32)(u8)(i8)bk[i] << 16 | fl });
            to += cnt[i];
          }
        });
        if (opaque) {
          Bits f = m & ~sp;
          shut[Y - oy] |= f;
          open -= f.count();
        }
      }
      if (!used) continue;
      int kd = op & 15, bl = op >> 4 & 255;
      cls.resize(gi + 1);
      cls[gi] = kd == 3 || op & 0x4000 || bl > 2 ? 4
                : kd == 4                        ? 3
                : kd == 2                        ? (g.ss <= 1 && g.m[1] == 0 && g.m[2] == 0 &&
                                     (op >> 12 & 1 || (g.m[0] == 1 && g.m[3] == 1 && g.m[4] == std::floor(g.m[4]) && g.m[5] == std::floor(g.m[5])))
                                                        ? (op & 0x2000 ? 3 : 2)
                                                        : 3)
                : kd == 1                        ? (G[g.ex] == 3 || G[g.ex + 1] > 3 ? 4 : 1)
                : bl                             ? 1
                                                 : 0;
      D.push_back(g);
      if (to >= 1 << 20 || D.size() >= 65535) {
        bad = "too many lines in one frame";
        return;
      }
      if (!kept) {
        S.resize(to);
        drop();
      }
    }
    // tiles beside each other with the same drawings share one list
    std::vector<Bits> &O = occ[L0];
    O.assign(nh, {});
    Bits every;
    int ty0 = nh, ty1 = 0;
    for (int y = 0; y < nh; y++) {
      for (int i = head[y]; i >= 0; i = en[i].next) O[y] |= en[i].keep;
      if (O[y].any()) {
        every |= O[y];
        ty0 = std::min(ty0, y);
        ty1 = y + 1;
      }
    }
    int tx0 = 0, tx1 = 1;
    if ((L0 == final || stay != NOWHERE) && want) {
      tx0 = rx0;
      tx1 = rx1;
      ty0 = ry0;
      ty1 = std::max(ry1, ry0 + 1);
      if (ty0 >= nh) {
        ty0 = 0;
        ty1 = 1;
      }
    } else if (L0 == final) {
      ty0 = 0;
      tx1 = nw;
      ty1 = nh;
    } else if (!every.any()) {
      ty0 = 0;
      ty1 = 1;
    } else {
      tx0 = every.first();
      tx1 = every.last() + 1;
    }
    Lay &o = L[L0];
    o = { tx0 + ox, ty0 + oy, tx1 - tx0, ty1 - ty0, 0 };
    if (stay != NOWHERE)
      o = { 0, 0, nw, nh, stay | HOME };
    else
      o.at = L0 == final && direct ? 0 : room.put(o.w, o.h);
    const u32 to0 = stay != NOWHERE ? o.at + tx0 + ((u32)ty0 << 12) : o.at;
    sx.push_back((u32)ss.size());
    Tile q{ 0, 0, 0, 0, 0, 0 };
    const Bits in = Bits::span(tx0 + 1, tx1);
    for (int y = ty0; y < ty1; y++) {
      q.y = (i16)(y + oy);
      q.out = to0 + ((u32)(y - ty0) << 12);
      Bits cutAt;
      le.clear();
      for (int i = head[y]; i >= 0; i = en[i].next) {
        const Entry &e = en[i];
        le.push_back(&e);
        cutAt |= (e.keep ^ e.keep.up()) | e.sp | e.sp.up();
      }
      const Bits w = want ? (*want)[y] : ~Bits();
      if (!w.any()) continue;
      cutAt |= w ^ w.up();
      cutAt &= in;
      // the usual case: at most 64 stretches; every drawing adds itself to those it covers
      {
        Bits st = cutAt;
        st.set(tx0);
        const int ns = st.count(), nl = (int)le.size();
        int more = 0;
        for (const Entry *e : le) {
          int k = e->sp.count();
          if (k) more += (int)(sx[e->first + k] - sx[e->first]) - k;
        }
        if (ns <= 64 && nl + more <= 96) {
          if (fan_.size() < 64) fan_.resize(64);
          memset(fn, 0, ns);
          u8 kt[64] = {}, eg[64] = {};
          const int low = (int)_mm_popcnt_u64(st.a);
          auto pick = [&](const Bits &b) { return _pext_u64(b.a, st.a) | (low < 64 ? _pext_u64(b.b, st.b) << low : 0); };
          for (const Entry *e : le) {
            u64 k = pick(e->keep), sp = e->sp.any() ? pick(e->sp) : 0;
            const u8 c = cls[e->full & 65535];
            const Step f{ 0, e->full };
            for (u64 m = k & ~sp; m; m &= m - 1) {
              int z = (int)_tzcnt_u64(m);
              fan_[z].s[fn[z]++] = f;
              if (c > kt[z]) kt[z] = c;
            }
            if (sp) {
              const u32 *u = &sx[e->first];
              for (; sp; sp &= sp - 1, u++) {
                int z = (int)_tzcnt_u64(sp);
                for (u32 i = u[0]; i < u[1]; i++) fan_[z].s[fn[z]++] = ss[i];
                if (c > kt[z]) kt[z] = c;
                eg[z] = 5;
              }
            }
          }
          int z = 0, a = -1;
          auto go = [&](int b) {
            if (a >= 0) {
              if (w.at(a)) {
                const int k = fn[z - 1], c = kt[z - 1] + eg[z - 1];
                size_t at = I.size();
                q.cmd = (u32)at;
                q.n = (u16)(k | c << 12 | (L0 == final ? 2048 : 0));
                I.insert(I.end(), fan_[z - 1].s, fan_[z - 1].s + k);
                auto &V = T[level][c];
                at = V.size();
                V.resize(at + b - a);
                for (Tile *t = &V[at]; a < b; a++, q.out++) {
                  q.x = (i16)(a + ox);
                  *t++ = q;
                }
              } else
                q.out += b - a;
            }
            a = b;
            z++;
          };
          st.each(go);
          go(tx1);
          continue;
        }
      }
      for (int a = tx0; a < tx1;) {
        int b = tx1;
        if (cutAt.any()) {
          b = cutAt.first();
          if (cutAt.a)
            cutAt.a &= cutAt.a - 1;
          else
            cutAt.b &= cutAt.b - 1;
        }
        if (!w.at(a)) {
          q.out += b - a;
          a = b;
          continue;
        }
        q.cmd = (u32)I.size();
        int kt = 0, eg = 0;
        for (const Entry *e : le) {
          if (!e->keep.at(a)) continue;
          kt = std::max(kt, (int)cls[e->full & 65535]);
          if (e->sp.at(a)) {
            eg = 5;
            const u32 *u = &sx[e->first + e->sp.below(a)];
            for (u32 i = u[0]; i < u[1]; i++) I.push_back(ss[i]);
          } else
            I.push_back({ 0, e->full });
        }
        size_t k = I.size() - q.cmd;
        if (k >= 1 << 11) bad = "too many drawings in one tile";
        kt += eg;
        q.n = (u16)(k | kt << 12 | (L0 == final ? 2048 : 0));
        auto &V = T[level][kt];
        size_t at = V.size();
        V.resize(at + b - a);
        for (Tile *t = &V[at]; a < b; a++, q.out++) {
          q.x = (i16)(a + ox);
          *t++ = q;
        }
      }
    }
  }
  // a gradient, worked out as far as possible: how t follows from the pixel, then a base and a slope for every stretch between two stops
  bool grad(const double *q, int m, const double *M, GDraw &g) {
    while (G.size() & 3) G.push_back(0);
    g.ex = (u32)G.size();
    double h[16] = {}, x0 = q[1], y0 = q[2], r0 = q[3], dx = q[4] - x0, dy = q[5] - y0, dr = q[6] - r0;
    h[1] = m;
    if (q[0] == 1) {
      double l = dx * dx + dy * dy;
      if (l == 0) return false;
      h[0] = 1;
      h[4] = (M[0] * dx + M[1] * dy) / l;
      h[5] = (M[2] * dx + M[3] * dy) / l;
      h[6] = ((M[4] - x0) * dx + (M[5] - y0) * dy) / l;
    } else if (dx == 0 && dy == 0) {
      if (dr == 0) return false;
      h[0] = 2;
      h[4] = M[0];
      h[5] = M[2];
      h[6] = M[4] - x0;
      h[7] = 1 / dr;
      h[8] = M[1];
      h[9] = M[3];
      h[10] = M[5] - y0;
      h[11] = -r0 / dr;
    } else {
      h[0] = 3;
      for (int i = 0; i < 6; i++) h[4 + i] = q[1 + i];
    }
    for (int i = 0; i < 3; i++) h[12 + i] = i < m ? q[8 + i * 5] : 1e30;
    for (double v : h) G.push_back((float)v);
    g.src = (u32)h[0] | (u32)m << 8;
    for (int i = 0; i < 4; i++) {
      g.c[i] = (float)h[4 + i];
      g.r[i] = (float)h[8 + i];
    }
    for (int i = 0; i < 3; i++) g.t[i] = (float)h[12 + i]; // the card finds the main numbers in the drawing itself
    for (int i = 0; i <= m; i++) {
      const double *a = q + 8 + std::max(i - 1, 0) * 5, *b = q + 8 + std::min(i, m - 1) * 5;
      double w = b[0] - a[0], k[4], c[4];
      for (int j = 0; j < 4; j++) {
        k[j] = w > 0 ? (b[1 + j] - a[1 + j]) / w : 0;
        c[j] = a[1 + j] - k[j] * a[0];
      }
      for (double v : c) G.push_back((float)v);
      for (double v : k) G.push_back((float)v);
    }
    for (int i = 3; i < m; i++) G.push_back((float)q[8 + i * 5]);
    return true;
  }
  int final = -1;
  bool loose = false; // loose: what lies beyond the layer's size is never looked at
  int layer(int level) {
    L.push_back({});
    if (occ.size() < L.size()) occ.resize(L.size() + 8);
    lev.push_back(level);
    levels = std::max(levels, level + 1);
    if (levels > MAXLEV) {
      bad = "pictures nested too deep";
      levels = MAXLEV;
      return -1;
    }
    return (int)L.size() - 1;
  }
  int height(const double *d) { return (d[0] >= 3 || d[7] == 2) && d[39] == 0 ? lev[li[(int)d[38]]] + 1 : 0; }
  bool linear = false; // the letters of a shadow keep their plain cover
  // Chrome (without a graphics card, as in today's render) blurs the glow of a plain upright rectangle with a true bell curve, of every other shape with three averages in a row, below 2 pixels with a short table
  static bool upright(const double *a, const double *e, double sigma) {
    if (e - a < 12 || e - a > 17 || a[0] != 0) return false;
    double x[5], y[5];
    int n = 0;
    while (a < e) {
      int v = (int)*a++;
      if (v == 4) continue;
      if (v > 1 || n > 4) return false;
      x[n] = a[0];
      y[n++] = a[1];
      a += 2;
    }
    if (n == 5 && (x[4] != x[0] || y[4] != y[0])) return false;
    if (n < 4) return false;
    for (int i = 0; i < 4; i++) {
      int j = (i + 1) & 3, k = (i + 2) & 3;
      if (x[i] == x[j] ? y[j] != y[k] : y[i] == y[j] ? x[j] != x[k] : true) return false;
    }
    const double pad = 3 + 2 * (int)(std::ceil(6 * sigma) / 2), xa = std::min(x[0], x[2]), xb = std::max(x[0], x[2]), ya = std::min(y[0], y[2]),
                 yb = std::max(y[0], y[2]);
    return std::ceil(xb) - std::floor(xa) >= pad && std::ceil(yb) - std::floor(ya) >= pad;
  }
  static int three(double sigma, int s, double *w) { // weights from the middle outwards (at most 12), not yet adding up to 1; gives how many to each side
    if (sigma < 2) {
      double x = sigma * sigma / 2;
      int n = 0;
      for (; n < 6; n++) {
        double t = 1, v = 0;
        for (int i = 1; i <= n; i++) t *= x / i;
        for (int k = 0; k < 30; k++) {
          v += t;
          t *= x * x / ((k + 1.) * (k + 1 + n));
        }
        v *= std::exp(-sigma * sigma);
        if (n && v * 255 < 3) break;
        w[n] = v;
      }
      return n - 1;
    }
    int b = (int)(sigma * 1.879971205598733 + .5), c = b | 1;
    if (s == 1) {
      double v[32] = { 1 };
      int n = 1;
      for (int l : { b, b, c }) {
        double o[32] = {};
        for (int i = 0; i < n; i++)
          for (int j = 0; j < l; j++) o[i + j] += v[i];
        n += l - 1;
        memcpy(v, o, sizeof v);
      }
      for (int i = 0; i <= n / 2; i++) w[i] = v[n / 2 + i];
      return n / 2;
    }
    double var = (2. * (b * b - 1.) + c * c - 1.) / 12 / s / s - .25, l = 2 * std::sqrt(var);
    int n = 0;
    for (; n <= 12; n++) {
      double u = n / l;
      if (u >= 1.5) break;
      w[n] = u < .5 ? .75 - u * u : .5 * (1.5 - u) * (1.5 - u);
    }
    return n - 1;
  }
  // of a shape with a very wide glow Chrome only sees the part up to 128 pixels outside the visible box
  float trim[4];
  bool trims = false;
  std::vector<Pt> cpt;
  std::vector<int> ccs;
  void crop(float k) {
    const float x0 = trim[0] * k, y0 = trim[1] * k, x1 = trim[2] * k, y1 = trim[3] * k;
    bool all = true;
    for (auto &q : pts) all &= q.x >= x0 && q.x <= x1 && q.y >= y0 && q.y <= y1;
    if (all) return;
    cpt.clear();
    ccs.clear();
    auto in = [&](float x, float y) { cpt.push_back({ std::min(std::max(x, x0), x1), std::min(std::max(y, y0), y1) }); };
    for (size_t c = 0; c < cs.size(); c++) {
      const size_t b = cs[c], e = c + 1 < cs.size() ? cs[c + 1] : pts.size();
      ccs.push_back((int)cpt.size());
      for (size_t i = b; i < e; i++) {
        const Pt p = pts[i], q = pts[i + 1 < e ? i + 1 : b];
        in(p.x, p.y);
        float t[4];
        int n = 0;
        auto cut = [&](float a, float z, float l) {
          if ((a < l) != (z < l)) t[n++] = (l - a) / (z - a);
        };
        cut(p.x, q.x, x0);
        cut(p.x, q.x, x1);
        cut(p.y, q.y, y0);
        cut(p.y, q.y, y1);
        std::sort(t, t + n);
        for (int j = 0; j < n; j++) in(p.x + (q.x - p.x) * t[j], p.y + (q.y - p.y) * t[j]);
      }
    }
    pts.swap(cpt);
    cs.swap(ccs);
  }
  // a blurred copy of one drawing: drawn alone, small when the blur is wide, then blurred both ways
  bool soft(int di, float sigma, bool shadow, int W, int H, Ref &r, int &lv) {
    const double *d = p.D + (size_t)di * DS;
    int s = 1;
    while (sigma / s > 4) s *= 2;
    float k = 1.f / s, dx = shadow ? (float)d[32] : 0, dy = shadow ? (float)d[33] : 0;
    int m = (int)std::ceil(sigma * 3) + 2 * s;
    int X0 = -m, Y0 = -m, X1 = W + m, Y1 = H + m;
    Store::Slot *sl = 0;
    int what = 0;
    auto ref = [&](const Lay &v, u32 lay, int l0) {
      r.d = di;
      r.mode = shadow ? 2 : 1;
      r.lay = lay;
      r.k = (float)s;
      int cell = 16 * s;
      r.bx[0] = (int)(v.x0 * cell + std::floor(dx));
      r.bx[1] = (int)(v.y0 * cell + std::floor(dy));
      r.bx[2] = (int)((v.x0 + v.w) * cell + std::ceil(dx));
      r.bx[3] = (int)((v.y0 + v.h) * cell + std::ceil(dy));
      lv = std::max(lv, l0 + 3);
    };
    if (store && d[0] <= 2 && d[7] == 0) {
      Hash h;
      h.add(p.P + (size_t)d[1], (size_t)(d[2] - d[1]));
      h.add(d[0], d[3]);
      h.add(W * 65536. + H, d[53]);
      h.add(sigma, shadow);
      h.add(dx, dy);
      if (shadow && sigma > 42)
        for (int c = (int)d[4]; c; c = (int)p.C[c * 4 + 3]) {
          const Clip &q = sign(c);
          h.add(q.hull[0], q.hull[1]);
          h.add(q.hull[2], q.hull[3]);
        }
      h.add(d + 8, 4);
      h.add(d[45], d[46]);
      if (d[0] == 2) {
        h.add(d + 19, 8);
        h.add(d[28], d[29]);
        if (d[28] > 0) h.add(p.X + (size_t)d[27], (size_t)d[28]);
      }
      u64 u, v;
      h.end(u, v);
      if (Kept *q = store->look(u, v, batch, what, sl)) {
        if (!q->w) return false;
        int lay = layer(2);
        L[lay] = { q->x0, q->y0, q->w, q->h, q->at | KEPT };
        ref(L[lay], (u32)lay, 0);
        return true;
      }
    }
    if (d[0] == 2)
      pen(p.P + (size_t)d[1], p.P + (size_t)d[2], d, 1);
    else
      flat(p.P + (size_t)d[1], p.P + (size_t)d[2], 1);
    float a = 1e9, b = 1e9, c = -1e9, e = -1e9;
    for (auto &q : pts) {
      a = std::min(a, q.x);
      b = std::min(b, q.y);
      c = std::max(c, q.x);
      e = std::max(e, q.y);
    }
    if (!(a <= c)) return false;
    X0 = (int)std::max<float>((float)X0 - std::fabs(dx), std::floor(a) - m);
    Y0 = (int)std::max<float>((float)Y0 - std::fabs(dy), std::floor(b) - m);
    X1 = (int)std::min<float>((float)X1 + std::fabs(dx), std::ceil(c) + m);
    Y1 = (int)std::min<float>((float)Y1 + std::fabs(dy), std::ceil(e) + m);
    if (X0 >= X1 || Y0 >= Y1) return false;
    int cell = 16 * s, tx = (int)std::floor((float)X0 / cell), ty = (int)std::floor((float)Y0 / cell), tw = (int)std::ceil((float)X1 / cell) - tx,
        th = (int)std::ceil((float)Y1 / cell) - ty, l0 = height(d), A = layer(l0), Bm = layer(l0 + 1), Cc = layer(l0 + 2);
    if (bad) return false;
    std::vector<Ref> one(1);
    one[0].d = di;
    one[0].mode = 3;
    loose = false;
    linear = shadow;
    float var = sigma * sigma * k * k - (s > 1 ? 1.f / 12 + 1.f / 6 : 0);
    float sg = std::sqrt(std::max(var, 0.01f));
    double w[14];
    int g = (int)std::ceil(3 * sg);
    const bool box = shadow && !(d[0] < 2 && d[53] == 0 && upright(p.P + (size_t)d[1], p.P + (size_t)d[2], sigma));
    if (box) g = three(sigma, s, w);
    const int e0 = (g + 15) >> 4;
    if ((trims = box && sigma > 42)) {
      float v[4] = { 0, 0, (float)W, (float)H };
      for (int c = (int)d[4]; c; c = (int)p.C[c * 4 + 3]) {
        const Clip &q = sign(c);
        v[0] = std::max(v[0], std::floor(q.hull[0]));
        v[1] = std::max(v[1], std::floor(q.hull[1]));
        v[2] = std::min(v[2], std::ceil(q.hull[2]));
        v[3] = std::min(v[3], std::ceil(q.hull[3]));
      }
      trim[0] = v[0] - dx - 128;
      trim[1] = v[1] - dy - 128;
      trim[2] = std::max(v[2] - dx + 128, trim[0]);
      trim[3] = std::max(v[3] - dy + 128, trim[1]);
    }
    // of a blurred picture only the tiles are made that somebody looks at: askV after the second pass, askH after the first (more rows), askA before (more columns too)
    const bool part = ask && d[0] == 3 && !shadow;
    if (part) {
      askV.assign(th, {});
      askH.assign(th, {});
      askA.assign(th, {});
      const int mg = s > 1 ? s + 1 : 0;
      auto at = [&](int v) { return (v < 0 ? v - cell + 1 : v) / cell; };
      for (int y = 0; y < (int)ask->size(); y++) {
        const Bits m = (*ask)[y];
        if (!m.any()) continue;
        Bits z;
        if (s == 1 && tx <= 0) {
          z = m;
          for (int i = tx; i; i++) z = z.up();
        } else
          m.each([&](int x) { z |= Bits::span(std::max(at(x * 16 - mg) - tx, 0), std::max(at(x * 16 + 15 + mg) - tx + 1, 0)); });
        for (int v = std::max(at(y * 16 - mg) - ty, 0); v <= at(y * 16 + 15 + mg) - ty && v < th; v++) askV[v] |= z;
      }
      const Bits in = Bits::span(0, tw);
      for (int y = 0; y < th; y++) {
        askV[y] &= in;
        for (int v = std::max(y - e0, 0); v <= y + e0 && v < th; v++) askH[v] |= askV[y];
      }
      for (int y = 0; y < th; y++) {
        Bits m = askH[y], l = m, r = m;
        for (int i = 0; i < e0; i++) {
          l = l.up();
          r = r.down();
          m |= l;
          m |= r;
        }
        askA[y] = m & in;
      }
      want = &askA;
    }
    raster(one, A, W, H, k, tx, ty, tw, th, l0);
    trims = false;
    want = 0;
    linear = false;
    Lay q = L[A];
    Lay h = { std::max(tx, q.x0 - e0), q.y0, 0, q.h, 0 };
    h.w = std::min(tx + tw, q.x0 + q.w + e0) - h.x0;
    h.at = room.put(h.w, h.h);
    L[Bm] = h;
    Lay v = { h.x0, std::max(ty, q.y0 - e0), h.w, 0, 0 };
    v.h = std::min(ty + th, q.y0 + q.h + e0) - v.y0;
    u32 at;
    if (what == 2 && store->room(v.w, v.h, at)) {
      v.at = at | KEPT;
      Kept *q = store->fresh(batch);
      q->x0 = v.x0;
      q->y0 = v.y0;
      q->w = v.w;
      q->h = v.h;
      q->at = at;
      store->done(sl, q);
    } else
      v.at = room.put(v.w, v.h);
    L[Cc] = v; // weights in steps of 1/65536 that add up to exactly 1
    while (G.size() & 3) G.push_back(0);
    const u32 gw = (u32)G.size();
    const int rr = std::min(12, g);
    {
      if (!box)
        for (int i = 0; i <= rr; i++) w[i] = std::exp(-.5 * i * i / ((double)sg * sg));
      double all = w[0];
      u32 q[16] = {}, rest = 65536;
      for (int i = 1; i <= rr; i++) all += 2 * w[i];
      for (int i = 1; i <= rr; i++) {
        q[i] = (u32)(w[i] / all * 65536 + .5);
        rest -= 2 * q[i];
      }
      q[0] = rest;
      G.resize(gw + 16);
      memcpy(&G[gw], q, 64);
    }
    auto pass = [&](int lv, int from, int to, u32 dir, const std::vector<Bits> &ak) {
      const Lay z = L[to];
      if (!part) {
        B[lv].push_back({ (u32)from, (u32)to, gw, dir, (u32)rr, 0, 0, (u16)z.w, (u16)z.h });
        return;
      }
      const Bits in = Bits::span(z.x0 - tx, z.x0 - tx + z.w);
      for (int y = 0; y < z.h; y++) {
        Bits m = ak[y + z.y0 - ty] & in, b = m & ~m.up(), e = m & ~m.down();
        int st[64], n = 0;
        b.each([&](int x) { st[n++] = x; });
        n = 0;
        e.each([&](int x) {
          B[lv].push_back({ (u32)from, (u32)to, gw, dir, (u32)rr, (u16)(st[n] + tx - z.x0), (u16)y, (u16)(x + 1 - st[n]), 1 });
          n++;
        });
      }
    };
    pass(l0 + 1, A, Bm, 0, askH);
    pass(l0 + 2, Bm, Cc, 1, askV);
    ref(v, Cc, l0);
    return true;
  }
  // the whole frame; false: something here is not covered (bad says what)
  bool frame(const Packet &q) {
    p = q;
    bad = 0;
    S.clear();
    K.clear();
    I.clear();
    D.clear();
    G.clear();
    L.clear();
    lev.clear();
    room.clear(STRIP);
    levels = 0;
    final = -1;
    for (auto &v : T)
      for (auto &t : v) t.clear();
    cls.clear();
    for (auto &b : B) b.clear();
    size_t nc = p.nC / 4;
    if (clips.size() < nc) clips.resize(nc + 16);
    for (size_t i = 0; i < nc; i++) clips[i].state = clips[i].sign = 0;
    int n = p.nL / 8;
    li.assign(n, -1);
    exact.assign(n, 0);
    for (const double *d = p.D, *e = d + p.nD; d < e; d += DS)
      if ((d[0] == 4 || d[7] == 2) && d[39] == 0) exact[(int)d[38]] = 1;
    if (now) {
      for (int i = 0; i < n; i++)
        if (p.L[i * 8] > 2048) {
          bad = "a layer wider than 2048 pixels";
          return false;
        }
      compare(n);
    } else
      show.assign(ROWS, Bits::span(0, COLS));
    for (int i = 0; i < n; i++) {
      const double *l = p.L + i * 8;
      int W = (int)l[0], H = (int)l[1], lv = 0;
      if (l[4] >= 0) {
        bad = "a layer that starts from another";
        return false;
      }
      std::vector<Ref> &rf = refs;
      rf.clear();
      stay = now ? now->place[i] : NOWHERE;
      if (now && !some(need[i])) {
        int me = layer(0);
        li[i] = me;
        occ[me].clear();
        if (stay != NOWHERE) {
          L[me] = { 0, 0, (W + 15) >> 4, (H + 15) >> 4, stay | HOME };
          if (same_[i]) occ[me] = was->occ[i];
          now->occ[i] = occ[me];
          stay = NOWHERE;
          continue;
        }
        if (i == n - 1) final = me;
        L[me] = { 0, 0, 1, 1, room.put(1, 1) };
        continue;
      }
      want = 0;
      const u32 st = stay;
      stay = NOWHERE;
      ask = now ? &need[i] : 0;
      for (size_t j = (size_t)l[2]; j < (size_t)l[3]; j++) {
        int di = (int)p.LI[j];
        const double *d = p.D + (size_t)di * DS;
        if (now && !meets(need[i], now->b[now->at[i] + j - (size_t)l[2]])) continue;
        if (d[37] > 0) {
          if (d[30] > 0) {
            bad = "a shadow on a blurred drawing";
            return false;
          }
          Ref r;
          if (d[31] <= 0) {
            bad = "a hard shadow";
            return false;
          }
          if (soft(di, (float)d[31], true, W, H, r, lv)) rf.push_back(r);
          if (bad) return false;
        }
        if (d[30] > 0) {
          Ref r;
          if (soft(di, (float)d[30], false, W, H, r, lv)) rf.push_back(r);
          if (bad) return false;
        } else {
          rf.push_back({ di, 0 });
          lv = std::max(lv, height(d));
        }
      }
      int me = layer(lv);
      if (bad) return false;
      li[i] = me;
      if (i == n - 1) final = me;
      loose = !exact[i];
      want = now ? &need[i] : 0;
      stay = st;
      raster(rf, me, W, H, 1, 0, 0, (W + 15) >> 4, (H + 15) >> 4, lv);
      stay = NOWHERE;
      if (bad) return false;
      if (st != NOWHERE) {
        if (same_[i] && was->occ[i].size() == occ[me].size())
          for (size_t y = 0; y < occ[me].size(); y++) occ[me][y] |= was->occ[i][y] & ~need[i][y];
        now->occ[i] = occ[me];
      }
    }
    last = li[n - 1];
    pool = room.high;
    return !bad;
  }
};
