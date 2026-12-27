// Puts the work lists of many frames into one block of memory, sends it to the card in one go and draws all frames there.
// Use: Raster r(gpu); Batch b; r.open(b, frames, bytes); r.reset(b, frames); any threads: r.put(b, i, geom); then one thread: r.draw(b, memory for NV12 frames, first slot).
#pragma once
#include "gpu.h"
#include "geom.h"
#include <atomic>
struct CImg {
  u64 at;
  int w, h;
};
struct CBase {
  u32 seg, cmd, draw, g, lay, tile, blur, pool, last, masks, show, was, home, pad[3];
}; // where a frame's lists begin, in steps of 16 bytes; pool: the frame's place in the picture memory, in tiles, x | y << 12
struct CRun {
  u32 upto, frame, first, pad;
};
struct CBlur {
  u32 src, dst, g, dir, x, y, r, pad;
};
struct Scene {
  DP data, pool, imgs, out, mask, keep;
  u64 poolPic, keepPic;
  DP same, side, home;
  u64 homePic;
  u32 slot, direct;
};
struct Batch {
  static const int MOST = 128;
  static const size_t HEAD = 1 << 18;
  u8 *host = 0;
  DP dev = 0;
  size_t cap = 0;
  std::atomic<size_t> used{ 0 };
  int n = 0;
  struct Fr {
    CBase b;
    u32 pool, masks;
    int levels;
    u32 tf[Geom::MAXLEV][Geom::CLS], tn[Geom::MAXLEV][Geom::CLS], bf[Geom::MAXLEV], bn[Geom::MAXLEV];
  };
  std::vector<Fr> f;
};
struct Raster {
  static const int WIDE = 32768;
  static const size_t ROW = 16ull * WIDE * 4; // the picture memory: rows of 32768 pixels, i.e. 2048 tiles
  static const int ACROSS = 2048 / Geom::STRIP;
  void homes(int lanes) {
    int rows = (lanes + ACROSS - 1) / ACROSS * Geom::HIGH;
    s.home = g.mem(rows * ROW);
    s.homePic = g.picture(s.home, WIDE, rows * 16, WIDE * 4);
  } // a strip for every piece of the film, for layers that stay
  Gpu &g;
  Scene s{};
  size_t poolCap = 0;
  std::vector<CImg> img;
  bool fresh = true;
  Store store;
  Raster(Gpu &g, bool now = true) : g(g) {
    store.maskCap = 1 << 20;
    store.softCap = 128;
    store.clear();
    if (now) setup();
  }
  void setup() {
    s.imgs = g.mem(256 * sizeof(CImg));
    s.mask = g.mem((size_t)store.maskCap * 256);
    s.keep = g.mem((size_t)store.softCap * ROW);
    s.keepPic = g.picture(s.keep, WIDE, store.softCap * 16, WIDE * 4);
    sending = g.stream(0);
    cuEventCreate(&sent, 0);
  }
  void open(Batch &b, int most, size_t bytes) {
    b.f.resize(Batch::MOST);
    if (most > Batch::MOST) die("too many frames at once", most);
    b.cap = Batch::HEAD + bytes;
    b.host = g.pinned<u8>(b.cap);
    b.dev = g.mem(b.cap);
  }
  void reset(Batch &b, int n) {
    b.n = n;
    b.used = Batch::HEAD;
  }
  // a picture used by the film; colours are multiplied by their cover first
  void image(int w, int h, const u8 *rgba) {
    if (img.size() == 256) die("too many pictures");
    size_t n = (size_t)w * h;
    size_t pt = ((size_t)w * 4 + 255) & ~(size_t)255;
    std::vector<u8> px(pt * h);
    for (size_t k = 0; k < n; k++) {
      const u8 *q = rgba + k * 4;
      u8 *z = &px[k / w * pt + k % w * 4];
      for (int c = 0; c < 3; c++) z[c] = (u8)((q[c] * q[3] + 127) / 255);
      z[3] = q[3];
    }
    DP d = g.mem(px.size());
    cuMemcpyHtoD_v2(d, px.data(), px.size());
    img.push_back({ g.picture(d, w, h, pt), w, h });
    fresh = true;
  }
  // false: the block is full
  bool put(Batch &b, int i, const Geom &q, u32 was = 0) {
    Batch::Fr &f = b.f[i];
    size_t at = 0, o[9];
    f.masks = (u32)q.K.size();
    auto part = [&](int k, size_t bytes) {
      o[k] = at;
      at += (bytes + 15) & ~(size_t)15;
    };
    size_t nt = 0, nb = 0;
    f.levels = q.levels;
    f.pool = q.pool;
    for (int l = 0; l < q.levels; l++) {
      u32 *n = f.tn[l];
      for (int c = 0; c < Geom::CLS; c++) {
        n[c] = (u32)q.T[l][c].size();
        f.tf[l][c] = (u32)nt;
        nt += n[c];
      }
      f.bf[l] = (u32)nb;
      for (auto &x : q.B[l]) nb += (size_t)x.w * x.h;
      f.bn[l] = (u32)nb - f.bf[l];
    }
    part(0, q.S.size() * sizeof(Seg));
    part(1, q.I.size() * sizeof(Step));
    part(2, q.D.size() * sizeof(GDraw));
    part(3, q.G.size() * 4);
    part(4, q.L.size() * sizeof(Lay));
    part(5, nt * sizeof(Tile));
    part(6, nb * sizeof(CBlur));
    part(7, q.K.size() * sizeof(MaskJob));
    part(8, q.show.size() * sizeof(Bits));
    size_t p = b.used.fetch_add(at);
    if (p + at > b.cap) return false;
    u8 *h = b.host + p;
    auto cp = [&](int k, const auto &v) {
      if (v.size()) memcpy(h + o[k], v.data(), v.size() * sizeof(v[0]));
    };
    cp(0, q.S);
    cp(1, q.I);
    cp(2, q.D);
    cp(3, q.G);
    cp(4, q.L);
    cp(7, q.K);
    cp(8, q.show);
    u8 *t = h + o[5];
    CBlur *bl = (CBlur *)(h + o[6]);
    for (int l = 0; l < q.levels; l++) {
      for (auto &v : q.T[l])
        if (v.size()) {
          memcpy(t, v.data(), v.size() * sizeof(Tile));
          t += v.size() * sizeof(Tile);
        }
      for (auto &x : q.B[l])
        for (int y = 0; y < x.h; y++)
          for (int u = 0; u < x.w; u++) *bl++ = { x.src, x.dst, x.g, x.dir, (u32)(x.x + u), (u32)(x.y + y), x.r, 0 };
    }
    u32 z[9];
    for (int k = 0; k < 9; k++) z[k] = (u32)((p + o[k]) >> 4);
    f.b = { z[0],
            z[1],
            z[2],
            z[3],
            z[4],
            z[5],
            z[6],
            0,
            (u32)q.last,
            z[7],
            z[8],
            was,
            (was >> 16) % ACROSS * Geom::STRIP | (was >> 16) / ACROSS * Geom::HIGH << 12,
            { 0, 0, 0 } };
    return true;
  }
  // the lists travel in a queue of their own, while the batch before is still being drawn
  void *sending = 0, *sent = 0;
  void send(Batch &b) {
    size_t n = b.used;
    if (getenv("BLINK_COPY")) {
      int e = cuMemcpyHtoDAsync_v2(b.dev, b.host, n, sending);
      if (e) die("sending to the card", e);
    } else {
      void *q = g.st;
      g.st = sending;
      g.run("k_fetch", std::min<u64>(n >> 4, FETCH), 256, (DP)b.host, b.dev, (u32)((n + 15) >> 4));
      g.st = q;
    }
    cuEventRecord(sent, sending);
    cuStreamWaitEvent(g.st, sent, 0);
  }
  u64 FETCH = getenv("BLINK_FETCH") ? atoi(getenv("BLINK_FETCH")) : 16384;
  void draw(Batch &b, DP out, u32 slot = 0) {
    const int ST = 2048 / Geom::STRIP;
    u32 tall[ST] = {}, pool = 0;
    int levels = 0;
    CBase *base = (CBase *)b.host;
    for (int i = 0; i < b.n; i++) {
      int z = (int)(std::min_element(tall, tall + ST) - tall);
      b.f[i].b.pool = (u32)(z * Geom::STRIP) | tall[z] << 12;
      tall[z] += b.f[i].pool;
      pool = std::max(pool, tall[z]);
      levels = std::max(levels, b.f[i].levels);
      base[i] = b.f[i].b;
    }
    struct Go {
      int kind;
      u32 run, n, count;
    };
    std::vector<Go> go;
    CRun *r = (CRun *)(b.host + b.n * sizeof(CBase));
    CRun *end = (CRun *)(b.host + Batch::HEAD);
    // Every launch costs about 11 microseconds before it draws anything. So a few tiles of one class go along in the launch of another class that can draw them too
    static const std::vector<double> few = [] {
      std::vector<double> v = { 20000, 1e9, 5000, 1500, 8000, 1e9, 4000, 12000, 3000 };
      if (const char *e = getenv("BLINK_FEW")) {
        v.clear();
        for (char *p = (char *)e; *p;) {
          v.push_back(strtod(p, &p));
          while (*p == ',') p++;
        }
      }
      return v;
    }();
    for (int l = -1; l < levels; l++) {
      u32 cnt[12] = {};
      int to[12];
      for (int c = 0; c < 12; c++) to[c] = c;
      for (int i = 0; i < b.n; i++) {
        Batch::Fr &f = b.f[i];
        if (l < 0)
          cnt[11] += f.masks;
        else if (l < f.levels) {
          for (int c = 0; c < 10; c++) cnt[c] += f.tn[l][c];
          cnt[10] += f.bn[l];
        }
      }
      auto join = [&](int c, int t) {
        to[c] = t;
        cnt[t] += cnt[c];
        cnt[c] = 0;
      };
      for (int e = 0; e < 10; e += 5)
        for (int c = 0; c < 4; c++)
          if (cnt[e + c] && cnt[e + c] < few[e / 5 * 4 + c])
            for (int t = c + 1; t < 5; t++)
              if (cnt[e + t]) {
                join(e + c, e + t);
                break;
              }
      for (int c = 0; c < 5; c++)
        if (cnt[c] && cnt[c] < few[8])
          for (int t = c; t < 5; t++)
            if (cnt[5 + t]) {
              join(c, 5 + t);
              break;
            }
      for (int t = 0; t < 12; t++) {
        if (!cnt[t]) continue;
        Go k{ t, (u32)(((u8 *)r - b.host) >> 4), 0, 0 };
        for (int c = 0; c < 12; c++) {
          int z = c;
          while (to[z] != z) z = to[z];
          if (z != t) continue;
          for (int i = 0; i < b.n; i++) {
            Batch::Fr &f = b.f[i];
            if (l >= f.levels) continue;
            u32 n = c == 11 ? (l < 0 ? f.masks : 0) : l < 0 ? 0 : c < 10 ? f.tn[l][c] : f.bn[l];
            if (!n) continue;
            if (r == end) die("too many launches at once");
            k.count += n;
            *r++ = { k.count, (u32)i, c == 11 ? 0 : c < 10 ? f.tf[l][c] : f.bf[l], 0 };
            k.n++;
          }
        }
        go.push_back(k);
      }
    }
    if (fresh) {
      cuMemcpyHtoD_v2(s.imgs, img.data(), img.size() * sizeof(CImg));
      fresh = false;
    }
    if (pool > poolCap) {
      g.sync();
      if (s.pool) {
        cuTexObjectDestroy(s.poolPic);
        cuMemFree_v2(s.pool);
      }
      poolCap = std::min(pool + pool / 4, 65000u / 16);
      if (pool > poolCap) die("too many pictures in one batch");
      s.pool = g.mem(poolCap * ROW);
      s.poolPic = g.picture(s.pool, WIDE, poolCap * 16, WIDE * 4);
    }
    send(b);
    g.mark("sent", (int)(b.used >> 10));
    s.data = b.dev;
    s.out = out;
    s.slot = slot;
    static const char *name[] = { "k_tile0", "k_tile1", "k_tile2", "k_tile3", "k_tile4", "k_edge0",
                                  "k_edge1", "k_edge2", "k_edge3", "k_edge4", "k_blur",  "k_mask" };
    static const int per[] = { 32, 32, 32, 64, 64, 32, 64, 64, 64, 64, 64, 32 };
    for (auto &k : go) g.run(name[k.kind], (u64)k.count * per[k.kind], per[k.kind], s, k.run, k.n, k.count);
    if (out && s.direct)
      g.run("k_join", (u64)b.n * TILES * 32, 256, s);
    else if (out)
      g.run("k_nv12", (u64)b.n * TILES * 32, 256, s, slot);
  }
};
