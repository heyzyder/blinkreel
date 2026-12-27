// H.264 encoder in the card's compute cores: the same step of many film pieces ("lanes") at once. 1080x1920 (68x120 blocks), 4:2:0, CABAC. Order of coding: 0, then 4, 2, 1, 3, then 8, 6, 5, 7 ...: a frame far ahead first, then the one in the middle from both sides, then the two in between (B frames).
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef short i16;
typedef unsigned long long u64;
#define TAB static __constant__ const
#include "tables.h"
#define MW COLS // the size comes from raster.cu, which stands in front of this text
#define MH ROWS
#define MBS (MW * MH)
#define W STRIDE
#define H TALL
#define PD 32
#define SP (W + 2 * PD)
#define HP (H + 2 * PD)
#define PLANE (SP * HP)
#define CROWS (H / 2 + 32)
#define LANE (4 * PLANE + SP * CROWS)
#define SRCB (W * (H + H / 2))
#define DW (W / 4)
#define DH (H / 4)
#define DP 16
#define DS (DW + 2 * DP)
#define DSB (DS * (DH + 2 * DP))
#define LEV 400
#define MBW 128
#define SRC 12
struct Job {
  u32 lane, type, d, d0, d1, n, r0, r1, w, file, hlen, span, l0, p0, tier, pad;
  u32 hdr[4];
}; // type 0: first frame of a piece, 1: built from an earlier one, 2: from both sides, 3: the same, and others are built from it. span: over how many frames the motion of picture r1 goes. l0, p0: the piece and place of reference 0; that is another piece for the first frame of one that goes on within a scene: it starts from the first picture of the scene. tier: which row of fine it takes d, d0, d1: places of the frame and its references in the piece (of n frames); r0, r1, w: the picture buffers that hold them
#define PBUF \
  3 // picture buffers for frames that are built from the one before; two more follow for the middle frames, and two without a picture for the frames in between
struct Cfg {
  u8 *src, *pl, *act, *ds;
  u32 *list, *count;
  i16 *mv, *mt;
  i16 *lev;
  u8 *nz, *pm;
  u32 *inf, *bits;
  u16 *len;
  u32 *row, *cursor;
  Job *jobs;
  u8 *same;
  u32 *prog, *lastq;
  u16 *note;
  int lanes;
  u8 fine[5][5];
  float ease;
  int poor, plain, tune[12];
};
#define KERNEL extern "C" __global__ void
#define NOMV (-32768)
// How fine a block is coded. The drawing runs ahead, so it is known whether a block will stand still next: then its quality lasts, and it is coded finer. act: 0 a block that did not change (4 in the first frame of a piece: the other picture buffer has never held it), 2 one that stands still next, 1 any other
#define FI __device__ __forceinline__
template <class T> FI T cl(T v, T a, T b) { return v < a ? a : v > b ? b : v; }
FI int px(int v) { return v < 0 ? 0 : v > 255 ? 255 : v; }
TAB u8 ZZ[16] = { 0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15 };
TAB int MF[6][3] = { { 13107, 5243, 8066 }, { 11916, 4660, 7490 }, { 10082, 4194, 6554 }, { 9362, 3647, 5825 }, { 8192, 3355, 5243 }, { 7282, 2893, 4559 } };
TAB int DQ[6][3] = { { 10, 16, 13 }, { 11, 18, 14 }, { 13, 20, 16 }, { 14, 23, 18 }, { 16, 25, 20 }, { 18, 29, 23 } };
TAB u8 QC[52] = { 0,  1,  2,  3,  4,  5,  6,  7,  8,  9,  10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
                  26, 27, 28, 29, 29, 30, 31, 32, 32, 33, 34, 34, 35, 35, 36, 36, 37, 37, 37, 38, 38, 38, 39, 39, 39, 39 };
TAB u8 R0_[4] = { 0, 2, 3, 1 }, IZ[16] = { 0, 1, 5, 6, 2, 4, 7, 12, 3, 8, 11, 13, 9, 10, 14, 15 };
TAB u8 R0[16] = { 0, 1, 1, 1, 0, 1, 1, 1, 2, 3, 3, 3, 0, 1, 1, 1 }, R1[16] = { 0, 0, 1, 0, 2, 2, 3, 2, 2, 2, 3, 2, 2, 2, 3, 2 };
FI int cls(int p) {
  int x = p & 1, y = (p >> 2) & 1;
  return x & y ? 1 : x | y ? 2 : 0;
}
FI int bx(int i) { return (i & 1) | (i >> 1 & 2); }
FI int by(int i) { return (i >> 1 & 1) | (i >> 2 & 2); }
FI int blk(int x, int y) { return (x & 1) | (y & 1) << 1 | (x >> 1) << 2 | (y >> 1) << 3; }
FI u32 ld4(const u8 *p) {
  u64 a = (u64)p;
  const u32 *w = (const u32 *)(a & ~3ull);
  return __funnelshift_r(w[0], w[1], (u32)(a & 3) * 8);
}
FI u32 avg4(u32 a, u32 b) { return (a | b) - (((a ^ b) & 0xfefefefeu) >> 1); }
FI u8 *pic(const Cfg &c, const Job &J, u32 r) { return c.pl + ((u64)r * c.lanes + J.lane) * LANE; }
FI u8 *luma(const Cfg &c, const Job &J, u32 r) { return pic(c, J, r) + PD * SP + PD; }
FI u8 *chroma(const Cfg &c, const Job &J, u32 r) { return pic(c, J, r) + 4 * (u64)PLANE + 16 * SP + PD; }
FI const u8 *srcp(const Cfg &c, const Job &J) { return c.src + (u64)(J.d % SRC * c.lanes + J.lane) * SRCB; }
FI const u8 *samep(const Cfg &c, const Job &J, u32 d) { return c.same + (u64)(d % SRC * c.lanes + J.lane) * MBS; }
FI u8 *dsp(const Cfg &c, const Job &J, u32 d) { return c.ds + (u64)(d % 16 * c.lanes + J.lane) * DSB; }
FI int colourqp(const Cfg &c, int qp) { return QC[max(qp - c.tune[8], 0)]; } // colour is coded this much finer than brightness (the PPS says so too)
// reference 0, wherever it lies
FI u8 *pic0(const Cfg &c, const Job &J) { return c.pl + ((u64)J.r0 * c.lanes + J.l0) * LANE; }
FI u8 *luma0(const Cfg &c, const Job &J) { return pic0(c, J) + PD * SP + PD; }
FI u8 *chroma0(const Cfg &c, const Job &J) { return pic0(c, J) + 4 * (u64)PLANE + 16 * SP + PD; }
FI u8 *act0(const Cfg &c, const Job &J) { return c.act + (u64)(J.r0 * c.lanes + J.l0) * MBS; }
// the motion of a picture buffer's frame, list 0: from the frame before, list 1: from the one after; act: which blocks changed
FI i16 *mvp(const Cfg &c, const Job &J, u32 r, int l) { return c.mv + (u64)((r * 2 + l) * c.lanes + J.lane) * MBS * 2; }
FI u8 *actp(const Cfg &c, const Job &J, u32 r) { return c.act + (u64)(r * c.lanes + J.lane) * MBS; }
FI u32 qpel(const u8 *b, int x, int y, int mx, int my) {
  int q = (my & 3) << 2 | (mx & 3);
  const u8 *o = b + ((my >> 2) + y) * SP + (mx >> 2) + x;
  u32 a = ld4(o + R0[q] * (u64)PLANE + ((my & 3) == 3 ? SP : 0));
  return q & 5 ? avg4(a, ld4(o + R1[q] * (u64)PLANE + ((mx & 3) == 3))) : a;
}
TAB u8 LAM[52] = { 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,  1,  1,  1,  1,  1,  1,  1,  1,  1,  2,  2,  2,  2,  3,  3,  3,
                   4, 4, 4, 5, 6, 6, 7, 8, 9, 10, 11, 13, 14, 16, 18, 20, 23, 25, 29, 32, 36, 40, 45, 51, 57, 64 };
FI int lam(int qp) { return LAM[qp]; }
FI int sebits(int v) {
  u32 k = v > 0 ? 2 * v : 1 - 2 * v;
  return 63 - 2 * __clz(k);
}
FI int med(int a, int b, int c) { return max(min(a, b), min(max(a, b), c)); }
FI int zz(int i) { return (int)(0xFEB7ADC963258410ull >> 4 * i) & 15; } // ZZ for places known while compiling: no table to read
FI void hada(int *e) {
  for (int k = 0; k < 2; k++)
    for (int i = 0; i < 4; i++) {
      int *p = e + (k ? i : i * 4), s = k ? 4 : 1, a = p[0] + p[3 * s], b = p[s] + p[2 * s], c = p[s] - p[2 * s], d = p[0] - p[3 * s];
      p[0] = a + b;
      p[s] = d + c;
      p[2 * s] = a - b;
      p[3 * s] = d - c;
    }
}
FI void fdct(int *d) {
  for (int k = 0; k < 2; k++)
    for (int i = 0; i < 4; i++) {
      int *p = d + (k ? i : i * 4), s = k ? 4 : 1, a = p[0] + p[3 * s], b = p[s] + p[2 * s], c = p[s] - p[2 * s], e = p[0] - p[3 * s];
      p[0] = a + b;
      p[s] = 2 * e + c;
      p[2 * s] = a - b;
      p[3 * s] = e - 2 * c;
    }
}
FI void idct(int *d) {
  for (int k = 0; k < 2; k++)
    for (int i = 0; i < 4; i++) {
      int *p = d + (k ? i : i * 4), s = k ? 4 : 1, a = p[0] + p[2 * s], b = p[0] - p[2 * s], c = (p[s] >> 1) - p[3 * s], e = p[s] + (p[3 * s] >> 1);
      p[0] = a + e;
      p[s] = b + c;
      p[2 * s] = b - c;
      p[3 * s] = a - e;
    }
  for (int i = 0; i < 16; i++) d[i] = (d[i] + 32) >> 6;
}
FI int satd4(const int *r) {
  int d[16], s = 0;
  for (int i = 0; i < 4; i++) {
    int a = r[i * 4] + r[i * 4 + 1], b = r[i * 4] - r[i * 4 + 1], c = r[i * 4 + 2] + r[i * 4 + 3], e = r[i * 4 + 2] - r[i * 4 + 3];
    d[i * 4] = a + c;
    d[i * 4 + 1] = b + e;
    d[i * 4 + 2] = a - c;
    d[i * 4 + 3] = b - e;
  }
  for (int i = 0; i < 4; i++) {
    int a = d[i] + d[i + 4], b = d[i] - d[i + 4], c = d[i + 8] + d[i + 12], e = d[i + 8] - d[i + 12];
    s += abs(a + c) + abs(b + e) + abs(a - c) + abs(b - e);
  }
  return s >> 1;
}
FI int quant(int v, int m, int f, int q) {
  int l = (abs(v) * m + f) >> q;
  l = min(l, 2000);
  return v < 0 ? -l : l;
}

// ---- quarter-size copy of the source, for the wide motion search
KERNEL k_small(Cfg c, int j0, int n) {
  int i = blockIdx.x * blockDim.x + threadIdx.x, j = i / DSB;
  if (j >= n) return;
  int p = i % DSB, x = cl(p % DS - DP, 0, DW - 1), y = cl(p / DS - DP, 0, DH - 1);
  const Job &J = c.jobs[j0 + j];
  const u8 *s = srcp(c, J) + (y * 4) * W + x * 4;
  int t = 8;
  for (int k = 0; k < 4; k++) {
    u32 w = *(const u32 *)(s + k * W);
    t += (w & 255) + (w >> 8 & 255) + (w >> 16 & 255) + (w >> 24);
  }
  dsp(c, J, J.d)[p] = t >> 4;
}
FI bool okmv(int mx, int my, int x, int y) {
  int X = x * 16 + (mx >> 2), Y = y * 16 + (my >> 2);
  return X >= -22 && Y >= -22 && X <= W + 5 && Y <= H + 5;
}
FI int mbqp(const Cfg &c, const Job &J, int mb) { return c.fine[J.tier][actp(c, J, J.w)[mb] - 1]; }
FI int stays(const Cfg &c, const Job &J, int mb) { return J.d + 1 < J.n && samep(c, J, J.d + 1)[mb] ? 1 : 0; }
struct Blk {
  const u8 *s, *r;
  int x, y, t;
};
// is a prediction good enough to leave it at that? Yes if in every 4x4 patch the difference is below what rounding would drop anyway. a, b: this thread's 8 pixels, twice 4
FI int slack(const Cfg &c, int qp) { return (int)(c.ease * exp2f((qp - 4) / 6.f)); }
FI bool fine4(int t, u32 a, u32 b, int most) {
  u32 v = a | b << 16;
  v += __shfl_sync(0xffffffffu, v, t ^ 2);
  v += __shfl_sync(0xffffffffu, v, t ^ 4);
  return !__any_sync(0xffffffffu, (v & 65535) > most || (v >> 16) > most);
}
// -1: good enough, else how far off it is in all
FI int worth(const Blk &b, int mx, int my, int most) {
  int row = b.t >> 1, h = (b.t & 1) * 8;
  const u32 *s = (const u32 *)(b.s + row * W + h);
  const u32 u = __vsadu4(s[0], qpel(b.r, b.x * 16 + h, b.y * 16 + row, mx, my)), v = __vsadu4(s[1], qpel(b.r, b.x * 16 + h + 4, b.y * 16 + row, mx, my));
  return fine4(b.t, u, v, most) ? -1 : (int)__reduce_add_sync(0xffffffffu, u + v);
}
FI int worth2(const Blk &b, const u8 *q, int mx, int my, int nx, int ny, int most) {
  int row = b.t >> 1, h = (b.t & 1) * 8, X = b.x * 16 + h, Y = b.y * 16 + row;
  const u32 *s = (const u32 *)(b.s + row * W + h);
  const u32 u = __vsadu4(s[0], avg4(qpel(b.r, X, Y, mx, my), qpel(q, X, Y, nx, ny))),
            v = __vsadu4(s[1], avg4(qpel(b.r, X + 4, Y, mx, my), qpel(q, X + 4, Y, nx, ny)));
  return fine4(b.t, u, v, most) ? -1 : (int)__reduce_add_sync(0xffffffffu, u + v);
}
FI int cost2(const Blk &b, const u8 *q, int mx, int my, int nx, int ny) {
  int row = b.t >> 1, h = (b.t & 1) * 8, X = b.x * 16 + h, Y = b.y * 16 + row;
  const u32 *s = (const u32 *)(b.s + row * W + h);
  int v = __vsadu4(s[0], avg4(qpel(b.r, X, Y, mx, my), qpel(q, X, Y, nx, ny))) + __vsadu4(s[1], avg4(qpel(b.r, X + 4, Y, mx, my), qpel(q, X + 4, Y, nx, ny)));
  return __reduce_add_sync(0xffffffffu, v);
}
FI int cost(const Blk &b, int mx, int my) {
  int row = b.t >> 1, h = (b.t & 1) * 8;
  const u32 *s = (const u32 *)(b.s + row * W + h);
  int v = __vsadu4(s[0], qpel(b.r, b.x * 16 + h, b.y * 16 + row, mx, my)) + __vsadu4(s[1], qpel(b.r, b.x * 16 + h + 4, b.y * 16 + row, mx, my));
  return __reduce_add_sync(0xffffffffu, v);
}
// how far the 256 points of a block lie from their middle: small where the drawing is one even colour or a soft run of colour
FI int spreadof(const Blk &b) {
  const int row = b.t >> 1, h = (b.t & 1) * 8;
  const u32 *s = (const u32 *)(b.s + row * W + h);
  const u32 m = (__reduce_add_sync(0xffffffffu, __vsadu4(s[0], 0) + __vsadu4(s[1], 0)) + 128 >> 8) * 0x01010101u;
  return __reduce_add_sync(0xffffffffu, __vsadu4(s[0], m) + __vsadu4(s[1], m));
}
// ---- which blocks of the frame to come are the same as before? (The drawing knows most of them already; the rest is compared here, so that the answer never depends on timing)
KERNEL k_same(Cfg c, int d_, int n, int j0) {
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31, j = g / MBS;
  if (j >= n) return;
  int mb = g % MBS, x = mb % MW, y = mb / MW;
  const u64 now = d_ ? d_ % SRC * c.lanes + j : c.jobs[j0 + j].lane, was = d_ ? (d_ - 1) % SRC * c.lanes + j : c.jobs[j0 + j].l0;
  u8 &known = c.same[now * MBS + mb];
  if (known) return;
  const u8 *a = c.src + now * SRCB, *b = c.src + was * SRCB;
  u32 d = 0;
  for (int i = t; i < 96; i += 32) {
    u64 p = i < 64 ? (u64)(y * 16 + (i >> 2)) * W + x * 16 + (i & 3) * 4 : (u64)(H + y * 8 + ((i - 64) >> 2)) * W + x * 16 + (i & 3) * 4;
    d |= *(const u32 *)(a + p) ^ *(const u32 *)(b + p);
  }
  if (!__ballot_sync(0xffffffffu, d != 0) && !t) known = 1;
}
// ---- only blocks that changed go on the list; the rest keep their picture and cost nothing
KERNEL k_static(Cfg c, int j0, int n, int k) {
  int w0 = threadIdx.x >> 5, g = blockIdx.x * (blockDim.x >> 5) + w0, t = threadIdx.x & 31, j = g / MBS;
  __shared__ u32 on[8];
  if (threadIdx.x < 8) on[threadIdx.x] = 0;
  __syncthreads();
  if (j < n) {
    int mb = g % MBS;
    const Job &J = c.jobs[j0 + j];
    bool diff = false;
    for (u32 d = J.d ? J.d0 + 1 : 0, e = J.type >= 2 ? J.d1 : J.d; d <= e; d++) diff |= !samep(c, J, d)[mb];
    u64 id = (u64)J.lane * MBS + mb;
    if (!t) {
      actp(c, J, J.w)[mb] = diff ? 1 + stays(c, J, mb) : J.d ? 0 : 4;
      on[w0] = diff ? (u32)j << 16 | mb | 1u << 31 : 0;
    }
    if (!diff) {
      if (t < 2) {
        mvp(c, J, J.w, 0)[mb * 2 + t] = 0;
        if (J.type >= 2)
          mvp(c, J, J.w, 1)[mb * 2 + t] = 0;
        else
          c.mt[id * 2 + t] = 0;
      }
      if (t < 6) *(u32 *)(c.nz + id * 24 + t * 4) = 0;
      if (!t) c.inf[id] = 1u << 31;
    }
  }
  __syncthreads();
  if (!threadIdx.x) {
    int m = 0;
    for (int i = 0; i < 8; i++) m += on[i] >> 31;
    if (m) {
      u32 at = atomicAdd(c.count + k, m);
      for (int i = 0; i < 8; i++)
        if (on[i]) c.list[at++] = on[i] & 0x7fffffffu;
    }
  }
}
#define LISTED                                                                \
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31; \
  if (g >= c.count[k]) return;                                                \
  u32 e_ = c.list[g];                                                         \
  int mb = e_ & 65535, x = mb % MW, y = mb / MW;                              \
  const Job &J = c.jobs[j0 + (e_ >> 16)]
#define AROUND st > 2 ? q != 4 : q & 1 // the places tried around the best one so far: all eight while the steps are big, then only the four beside it
// ---- motion: wide search at quarter size, then exact search down to a quarter pixel. One warp of 32 threads per block
KERNEL k_motion(Cfg c, int j0, int k) {
  LISTED;
  int L = (lam(mbqp(c, J, mb)) * c.tune[7] >> 3);
  Blk B = { srcp(c, J) + y * 16 * W + x * 16, luma0(c, J), x, y, t };
  int bm = 1 << 30, X = 0, Y = 0;
  const i16 *pw = c.mv + ((u64)(J.r0 * 2 * c.lanes + J.l0) * MBS + mb) * 2;
  const int pv[2] = { pw[0] == NOMV ? 0 : pw[0], pw[0] == NOMV ? 0 : pw[1] };
  auto tryit = [&](int mx, int my) {
    if (!okmv(mx, my, x, y)) return;
    int v = cost(B, mx, my) + L * (sebits(mx - pv[0]) + sebits(my - pv[1]));
    if (v < bm) {
      bm = v;
      X = mx;
      Y = my;
    }
  };
  tryit(0, 0);
  if (pv[0] | pv[1]) tryit(pv[0], pv[1]);
  if (bm > c.tune[9]) {
    const u8 *a = dsp(c, J, J.d) + (y * 4 - 2 + DP) * DS + x * 4 - 2 + DP,
             *b = c.ds + (u64)(J.p0 % 16 * c.lanes + J.l0) * DSB + (y * 4 - 2 + DP) * DS + x * 4 - 2 + DP;
    u32 A[16];
    for (int i = 0; i < 16; i++) A[i] = ld4(a + (i >> 1) * DS + (i & 1) * 4);
    u32 best = 0xffffffffu;
    for (int q = t; q < 289; q += 32) {
      int dx = q % 17 - 8, dy = q / 17 - 8;
      u32 s = 0;
      for (int i = 0; i < 16; i++) s += __vsadu4(A[i], ld4(b + ((i >> 1) + dy) * DS + (i & 1) * 4 + dx));
      s = s * 4 + 2 * (abs(dx) + abs(dy));
      best = min(best, s << 9 | q);
    }
    best = __reduce_min_sync(0xffffffffu, best);
    int q0 = best & 511;
    tryit((q0 % 17 - 8) * 16, (q0 / 17 - 8) * 16);
  }
  if (bm > c.tune[11])
    for (int st = bm > 256 ? 8 : 2; st; st >>= 1) {
      int ox = X, oy = Y;
      for (int q = 0; q < 9; q++)
        if (AROUND) tryit(ox + (q % 3 - 1) * st, oy + (q / 3 - 1) * st);
    }
  const int sm = bm > c.poor && spreadof(B) < c.plain;
  if (!t) {
    i16 *o = mvp(c, J, J.w, 0) + mb * 2;
    o[0] = X;
    o[1] = Y;
    if (bm > c.poor && actp(c, J, J.w)[mb] == 1) actp(c, J, J.w)[mb] = sm ? 5 : 3;
  }
}
// what a decoder expects the motion to be, from the blocks left, above and above right. NOMV: a block built from its neighbours, it has no motion
FI void predv(int2 A, int2 B, int2 C, bool a, bool b, int &px_, int &py_, int &sx, int &sy) {
  const bool ra = a && A.x != NOMV, rb = b && B.x != NOMV, rc = b && C.x != NOMV;
  if (!ra) A.x = A.y = 0;
  if (!rb) B.x = B.y = 0;
  if (!rc) C.x = C.y = 0;
  if (!b) {
    px_ = A.x;
    py_ = A.y;
  } else if (ra + rb + rc == 1) {
    px_ = ra ? A.x : rb ? B.x : C.x;
    py_ = ra ? A.y : rb ? B.y : C.y;
  } else {
    px_ = med(A.x, B.x, C.x);
    py_ = med(A.y, B.y, C.y);
  }
  if (!a || !b || ra && !(A.x | A.y) || rb && !(B.x | B.y))
    sx = sy = 0;
  else {
    sx = px_;
    sy = py_;
  }
}
FI int2 mvat(const i16 *m) {
  const u32 v = *(const volatile u32 *)m;
  return make_int2((i16)(v & 65535), (i16)(v >> 16));
}
FI void predmv(const i16 *m, int x, int y, int &px_, int &py_, int &sx, int &sy) {
  const bool a = x > 0, b = y > 0;
  const int2 z = make_int2(0, 0);
  predv(a ? mvat(m - 2) : z, b ? mvat(m - 2 * MW) : z, b ? mvat(x < MW - 1 ? m - 2 * MW + 2 : m - 2 * MW - 2) : z, a, b, px_, py_, sx, sy);
}
// the motion around a block: left, above, above right (at the edge: above left), right, below. The whole warp sees what its first thread read
struct Near {
  int2 v[5];
  bool a, b;
  FI bool look(const i16 *m, int x, int y, bool first) {
    bool other = first;
    a = x > 0;
    b = y > 0;
    const int at[5] = { -1, -MW, x < MW - 1 ? 1 - MW : -1 - MW, 1, MW };
    const bool on[5] = { a, b, b, x < MW - 1, y < MH - 1 };
    for (int i = 0; i < 5; i++) {
      u32 w = on[i] ? *(const volatile u32 *)(m + 2 * at[i]) : 0x8000u;
      w = __shfl_sync(0xffffffffu, w, 0);
      const int2 n = make_int2((i16)(w & 65535), (i16)(w >> 16));
      if (!first && (n.x != v[i].x || n.y != v[i].y)) other = true;
      v[i] = n;
    }
    return other;
  }
  FI void pred(int &px_, int &py_, int &sx, int &sy) const { predv(v[0], v[1], v[2], a, b, px_, py_, sx, sy); }
  FI bool used() const { return a && v[0].x != NOMV || b && (v[1].x != NOMV || v[2].x != NOMV); }
};
// ---- let every block take over a neighbour's motion where that costs less in total
// Within one launch every block keeps looking at its neighbours and chooses again when one of them has changed. (turn 0-3: only one block in four, one look; slower, but with the same result every time. For tests)
#define TURN (turn >= 0 && (x + 2 * y & 3) != turn)
#ifndef LOOKS
#define LOOKS 8
#endif
FI u32 mvw(int a, int b) { return (u32)(a & 65535) | (u32)b << 16; }
KERNEL k_smooth(Cfg c, int j0, int k, int turn) {
  LISTED;
  if (TURN) return;
  const int qp = mbqp(c, J, mb), L = (lam(qp) * c.tune[7] >> 3), most = slack(c, qp);
  i16 *w = mvp(c, J, J.w, 0) + mb * 2;
  int2 own = mvat(w);
  const Blk B = { srcp(c, J) + y * 16 * W + x * 16, luma0(c, J), x, y, t };
  Near N;
  int kn = 0, calm = 0;
  u32 kv[12];
  int kc[12];
  auto known = [&](int mx, int my) {
    const u32 v = mvw(mx, my);
    for (int i = 0; i < min(kn, 12); i++)
      if (kv[i] == v) return kc[i];
    const int r = okmv(mx, my, x, y) ? worth(B, mx, my, most) : 1 << 28;
    kv[kn % 12] = v;
    kc[kn++ % 12] = r;
    return r;
  }; // -1: good enough to take as it is
  for (int q = 0; q < (turn < 0 ? LOOKS : 1) && calm < -turn; q++) {
    if (!N.look(w, x, y, !q)) {
      calm++;
      continue;
    }
    calm = 0;
    int px_, py_, sx, sy;
    N.pred(px_, py_, sx, sy);
    int X = sx, Y = sy, bm = known(sx, sy);
    if (bm >= 0) {
      auto add = [&](int mx, int my) {
        if (mx == NOMV || mx == sx && my == sy) return;
        const int v = max(known(mx, my), 0) + L * (2 + sebits(mx - px_) + sebits(my - py_));
        if (v < bm) {
          bm = v;
          X = mx;
          Y = my;
        }
      };
      add(own.x, own.y);
      add(px_, py_);
      for (int i = 0; i < 5; i++)
        if (i != 2) add(N.v[i].x, N.v[i].y);
    }
    if (X != own.x || Y != own.y) {
      own.x = X;
      own.y = Y;
      if (!t) *(volatile u32 *)w = mvw(X, Y);
    }
  }
  __syncwarp();
  if (!t) *(u32 *)(c.mt + ((u64)J.lane * MBS + mb) * 2) = mvw(own.x, own.y); // what k_choose reckons with, while it changes the motion itself
}
// ---- frames between two others. rests: does the picture after this one stand still here?
FI bool rests(const Cfg &c, const Job &J, int mb) {
  const i16 *o = mvp(c, J, J.r1, 0) + mb * 2;
  if (o[0] == NOMV && J.r1 >= PBUF) o = mvp(c, J, J.r1, 1) + mb * 2;
  return o[0] != NOMV && abs(o[0]) <= 1 && abs(o[1]) <= 1;
}
FI void straightn(const Near &m, const Near &q, bool still, int2 &e0, int2 &e1) {
  const bool a = m.used(), b = q.used();
  if (!a && !b) {
    e0 = e1 = make_int2(0, 0);
    return;
  }
  int px_, py_, sx, sy;
  e0 = e1 = make_int2(NOMV, 0);
  if (a) {
    m.pred(px_, py_, sx, sy);
    e0 = still ? make_int2(0, 0) : make_int2(px_, py_);
  }
  if (b) {
    q.pred(px_, py_, sx, sy);
    e1 = still ? make_int2(0, 0) : make_int2(px_, py_);
  }
}
FI void straight(const Cfg &c, const Job &J, const i16 *m, const i16 *q, int x, int y, int mb, i16 *e0, i16 *e1) {
  auto used = [&](const i16 *m) { return x && m[-2] != NOMV || y && (m[-2 * MW] != NOMV || (x < MW - 1 ? m[2 - 2 * MW] : m[-2 - 2 * MW]) != NOMV); };
  bool a = used(m), b = used(q);
  if (!a && !b) {
    e0[0] = e0[1] = e1[0] = e1[1] = 0;
    return;
  }
  const bool still = rests(c, J, mb);
  int px_, py_, sx, sy;
  e0[0] = e1[0] = NOMV;
  e0[1] = e1[1] = 0;
  if (a) {
    predmv(m, x, y, px_, py_, sx, sy);
    e0[0] = still ? 0 : px_;
    e0[1] = still ? 0 : py_;
  }
  if (b) {
    predmv(q, x, y, px_, py_, sx, sy);
    e1[0] = still ? 0 : px_;
    e1[1] = still ? 0 : py_;
  }
}
KERNEL k_motion2(Cfg c, int j0, int k) {
  LISTED;
  const int L = (lam(mbqp(c, J, mb)) * c.tune[7] >> 3);
  const u8 *s = srcp(c, J) + y * 16 * W + x * 16;
  const i16 *o = mvp(c, J, J.r1, 0) + mb * 2;
  const int td = J.d1 - J.d0, tb = J.d - J.d0, vx = o[0] == NOMV ? 0 : o[0], vy = o[0] == NOMV ? 0 : o[1], ox = vx * td / (int)J.span,
            oy = vy * td / (int)J.span, gx = vx * tb / (int)J.span, gy = vy * tb / (int)J.span;
  int bm[2], X[2], Y[2];
  u32 A[16];
  bool got = false;
  {
    const Blk B = { s, luma0(c, J), x, y, t };
    const u8 *r1 = luma(c, J, J.r1);
    const int most = slack(c, mbqp(c, J, mb));
    const bool m = (gx | gy | ox | oy) != 0 && okmv(gx, gy, x, y) && okmv(gx - ox, gy - oy, x, y), a = m && worth2(B, r1, gx, gy, gx - ox, gy - oy, most) < 0;
    if (a || worth2(B, r1, 0, 0, 0, 0, most) < 0) {
      __syncwarp();
      if (!t) {
        i16 *w = mvp(c, J, J.w, 0) + mb * 2, *z = mvp(c, J, J.w, 1) + mb * 2;
        w[0] = a ? gx : 0;
        w[1] = a ? gy : 0;
        z[0] = a ? gx - ox : 0;
        z[1] = a ? gy - oy : 0;
      }
      return;
    }
  } // the middle of the motion, or of no motion, is good enough: done
  for (int l = 0; l < 2; l++) {
    Blk B = { s, luma(c, J, l ? J.r1 : J.r0), x, y, t };
    const int hx = l ? gx - ox : gx, hy = l ? gy - oy : gy;
    int m = 1 << 30, U = 0, V = 0;
    auto tryit = [&](int mx, int my) {
      if (!okmv(mx, my, x, y)) return;
      int v = cost(B, mx, my) + L * (sebits(mx - hx) + sebits(my - hy));
      if (v < m) {
        m = v;
        U = mx;
        V = my;
      }
    };
    tryit(0, 0);
    if (hx | hy) tryit(hx, hy);
    if (m > c.tune[9]) {
      const u8 *a = dsp(c, J, J.d) + (y * 4 - 2 + DP) * DS + x * 4 - 2 + DP, *b = dsp(c, J, l ? J.d1 : J.d0) + (y * 4 - 2 + DP) * DS + x * 4 - 2 + DP;
      if (!got)
        for (int i = 0; i < 16; i++) A[i] = ld4(a + (i >> 1) * DS + (i & 1) * 4);
      got = true;
      u32 best = 0xffffffffu;
      for (int q = t; q < 289; q += 32) {
        int dx = q % 17 - 8, dy = q / 17 - 8;
        u32 z = 0;
        for (int i = 0; i < 16; i++) z += __vsadu4(A[i], ld4(b + ((i >> 1) + dy) * DS + (i & 1) * 4 + dx));
        z = z * 4 + 2 * (abs(dx) + abs(dy));
        best = min(best, z << 9 | q);
      }
      best = __reduce_min_sync(0xffffffffu, best);
      int q0 = best & 511;
      tryit((q0 % 17 - 8) * 16, (q0 / 17 - 8) * 16);
    }
    if (m > c.tune[11])
      for (int st = m > 256 ? 8 : 2; st; st >>= 1) {
        int a = U, b = V;
        for (int q = 0; q < 9; q++)
          if (AROUND) tryit(a + (q % 3 - 1) * st, b + (q / 3 - 1) * st);
      }
    bm[l] = m + 3 * L;
    X[l] = U;
    Y[l] = V;
  }
  Blk B = { s, luma0(c, J), x, y, t };
  const u8 *r1 = luma(c, J, J.r1);
  int v = cost2(B, r1, X[0], Y[0], X[1], Y[1]) + L * (6 + sebits(X[0] - gx) + sebits(Y[0] - gy) + sebits(X[1] - gx + ox) + sebits(Y[1] - gy + oy));
  bool both = v <= min(bm[0], bm[1]);
  if (okmv(gx, gy, x, y) && okmv(gx - ox, gy - oy, x, y)) {
    const int u = cost2(B, r1, gx, gy, gx - ox, gy - oy) + 6 * L;
    if (u <= min(v, min(bm[0], bm[1]))) {
      both = true;
      X[0] = gx;
      Y[0] = gy;
      X[1] = gx - ox;
      Y[1] = gy - oy;
    }
  }
  if (min(both ? min(v, (int)(1 << 29)) : 1 << 30, min(bm[0], bm[1])) > c.poor) {
    const int sm = spreadof(B) < c.plain;
    if (!t) actp(c, J, J.w)[mb] = sm ? 5 : 3;
  } // nothing fits here (a fade, something new): coded finer, and finest where the drawing is even and nothing would hide a fault
  if (!t)
    for (int l = 0; l < 2; l++) {
      i16 *w = mvp(c, J, J.w, l) + mb * 2;
      const bool on = both || (l ? bm[1] < bm[0] : bm[0] <= bm[1]);
      w[0] = on ? X[l] : NOMV;
      w[1] = on ? Y[l] : 0;
    }
}
KERNEL k_smooth2(Cfg c, int j0, int k, int turn) {
  LISTED;
  if (TURN) return;
  const int qp = mbqp(c, J, mb), L = (lam(qp) * c.tune[7] >> 3), most = slack(c, qp);
  i16 *w = mvp(c, J, J.w, 0) + mb * 2, *z = mvp(c, J, J.w, 1) + mb * 2;
  int2 m0 = mvat(w), m1 = mvat(z);
  const bool still = rests(c, J, mb);
  const Blk B0 = { srcp(c, J) + y * 16 * W + x * 16, luma0(c, J), x, y, t }, B1 = { B0.s, luma(c, J, J.r1), x, y, t };
  Near N, Q;
  int kn = 0, calm = 0;
  u32 ku[12], kv[12];
  int kc[12];
  auto known = [&](int2 a, int2 b) {
    const u32 u = mvw(a.x, a.y), v = mvw(b.x, b.y);
    for (int i = 0; i < min(kn, 12); i++)
      if (ku[i] == u && kv[i] == v) return kc[i];
    const bool A = a.x != NOMV, E = b.x != NOMV;
    int r = 1 << 28;
    if ((A || E) && (!A || okmv(a.x, a.y, x, y)) && (!E || okmv(b.x, b.y, x, y)))
      r = A && E ? worth2(B0, B1.r, a.x, a.y, b.x, b.y, most) : A ? worth(B0, a.x, a.y, most) : worth(B1, b.x, b.y, most);
    ku[kn % 12] = u;
    kv[kn % 12] = v;
    kc[kn++ % 12] = r;
    return r;
  };
  for (int q = 0; q < (turn < 0 ? LOOKS : 1) && calm < -turn; q++) {
    const bool c0 = N.look(w, x, y, !q), c1 = Q.look(z, x, y, !q);
    if (!c0 && !c1) {
      calm++;
      continue;
    }
    calm = 0;
    int2 e0, e1;
    straightn(N, Q, still, e0, e1);
    int px_, py_, qx, qy, sx, sy;
    N.pred(px_, py_, sx, sy);
    Q.pred(qx, qy, sx, sy);
    int2 X = e0, Y = e1;
    int bm = known(e0, e1);
    if (bm >= 0) {
      auto add = [&](int2 a, int2 b) {
        const bool A = a.x != NOMV, E = b.x != NOMV;
        if (!A && !E || a.x == e0.x && a.y == e0.y && b.x == e1.x && b.y == e1.y) return;
        const int s =
            max(known(a, b), 0) + L * ((A && E ? 6 : 3) + (A ? sebits(a.x - px_) + sebits(a.y - py_) : 0) + (E ? sebits(b.x - qx) + sebits(b.y - qy) : 0));
        if (s < bm) {
          bm = s;
          X = a;
          Y = b;
        }
      };
      add(m0, m1);
      for (int i = 0; i < 5; i++)
        if (i != 2) add(N.v[i], Q.v[i]);
    }
    if (bm >= 1 << 28) { X = Y = make_int2(0, 0); }
    if (X.x != m0.x || X.y != m0.y || Y.x != m1.x || Y.y != m1.y) {
      m0 = X;
      m1 = Y;
      if (!t) {
        *(volatile u32 *)w = mvw(X.x, X.y);
        *(volatile u32 *)z = mvw(Y.x, Y.y);
      }
    }
  }
}
TAB u8 DEC[16] = { 3, 2, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
FI int decim(const i16 *l, int from) {
  int s = 0, i = 15;
  while (i >= from && !l[i]) i--;
  while (i >= from) {
    if (abs(l[i]) > 1) return 9;
    int r = 0;
    i--;
    while (i >= from && !l[i]) {
      i--;
      r++;
    }
    s += DEC[r];
  }
  return s;
}
// ---- code one block of a moving frame: predict, transform, round, rebuild exactly what the viewer's decoder will show
template <bool TWO> FI void code(const Cfg &c, int j0, int k) {
  LISTED;
  u64 id = (u64)J.lane * MBS + mb;
  const i16 *mv = mvp(c, J, J.w, 0) + mb * 2, *nv = TWO ? mvp(c, J, J.w, 1) + mb * 2 : 0;
  if (!TWO && mv[0] == NOMV) return;
  const bool u0 = mv[0] != NOMV, u1 = TWO && nv[0] != NOMV;
  const int mx = mv[0], my = mv[1], nx = TWO ? nv[0] : 0, ny = TWO ? nv[1] : 0;
  int qp = mbqp(c, J, mb), qc = colourqp(c, qp), q = t < 16 ? qp : qc, qb = 15 + q / 6, f = (1 << qb) / 96 * c.tune[TWO ? 5 : 4];
  const u8 *s = srcp(c, J);
  int d[16], P[16];
  i16 l[16];
  int nn = 0, dc = 0, C = t >= 20, X = 0, Y = 0;
  for (int i = 0; i < 16; i++) {
    d[i] = 0;
    P[i] = 0;
    l[i] = 0;
  }
  if (t < 16) {
    X = x * 16 + bx(t) * 4;
    Y = y * 16 + by(t) * 4;
    const u8 *r = luma0(c, J), *r1 = TWO ? luma(c, J, J.r1) : 0;
    for (int i = 0; i < 4; i++) {
      u32 a = *(const u32 *)(s + (Y + i) * W + X), p = !TWO || u0 ? qpel(r, X, Y + i, mx, my) : 0;
      if (u1) {
        const u32 p1 = qpel(r1, X, Y + i, nx, ny);
        p = u0 ? avg4(p, p1) : p1;
      }
      for (int k = 0; k < 4; k++) {
        P[i * 4 + k] = p >> 8 * k & 255;
        d[i * 4 + k] = (int)(a >> 8 * k & 255) - P[i * 4 + k];
      }
    }
  } else if (t < 24) {
    int b = t & 3;
    X = x * 8 + (b & 1) * 4;
    Y = y * 8 + (b >> 1) * 4;
    const u8 *a = s + (H + Y) * W + X * 2 + C;
    auto side = [&](const u8 *pic_, int mx, int my, int *o) {
      const u8 *r = pic_ + (Y + (my >> 3)) * SP + (X + (mx >> 3)) * 2 + C;
      const int u = mx & 7, v = my & 7;
      for (int i = 0; i < 4; i++)
        for (int k = 0; k < 4; k++) {
          const u8 *e = r + i * SP + k * 2;
          o[i * 4 + k] = ((8 - u) * (8 - v) * e[0] + u * (8 - v) * e[2] + (8 - u) * v * e[SP] + u * v * e[SP + 2] + 32) >> 6;
        }
    };
    if (!TWO || u0) side(chroma0(c, J), mx, my, P);
    if (u1) {
      int Q[16];
      side(chroma(c, J, J.r1), nx, ny, Q);
      for (int i = 0; i < 16; i++) P[i] = u0 ? (P[i] + Q[i] + 1) >> 1 : Q[i];
    }
    for (int i = 0; i < 4; i++)
      for (int k = 0; k < 4; k++) d[i * 4 + k] = a[i * W + k * 2] - P[i * 4 + k];
  }
  int sum = 0;
  for (int i = 0; i < 16; i++) sum += abs(d[i]);
  const bool plain = t < 24 ? sum * 4 * MF[q % 6][t < 16] + f < 1 << qb : true;
  const bool work = __any_sync(0xffffffffu, !plain); // all 32 threads have to ask
  if (t < 24 && work) {
    fdct(d);
    dc = d[0];
    for (int i = t < 16 ? 0 : 1; i < 16; i++) {
      int z = ZZ[i];
      l[i] = quant(d[z], MF[q % 6][cls(z)], f, qb);
    }
  }
  int sc = t < 24 ? decim(l, t < 16 ? 0 : 1) : 0, cb = 0, cc = 0;
  u32 m8 = 0xfu << (t & 28);
  int s8 = __reduce_add_sync(m8, sc), keep = t < 16 && s8 >= 4;
  {
    int all = __reduce_add_sync(0xffffu | (0xffffu << 16), t < 16 && keep ? sc : 0);
    if (all < 6) keep = 0;
  }
  int kc = __reduce_add_sync(0xffffffffu, t >= 16 && t < 24 ? sc : 0) >= 7;
  if (t >= 16 && t < 24)
    keep = kc;
  else if (t >= 16)
    keep = 0;
  if (!keep)
    for (int i = 0; i < 16; i++) l[i] = 0;
  for (int i = 0; i < 16; i++) nn += l[i] != 0;
  u32 any = __ballot_sync(0xffffffffu, nn > 0);
  for (int i = 0; i < 4; i++)
    if (any >> (i * 4) & 15) cb |= 1 << i;
  // the four averages of each colour plane are coded together
  int e[4];
  for (int i = 0; i < 4; i++) e[i] = __shfl_sync(0xffffffffu, dc, 16 + (t & 4) + i);
  int h0 = e[0] + e[1] + e[2] + e[3], h1 = e[0] - e[1] + e[2] - e[3], h2 = e[0] + e[1] - e[2] - e[3], h3 = e[0] - e[1] - e[2] + e[3],
      hh = (t & 3) == 0   ? h0
           : (t & 3) == 1 ? h1
           : (t & 3) == 2 ? h2
                          : h3,
      ld = 0;
  if (t >= 16 && t < 24) ld = quant(hh, MF[qc % 6][0], 2 * f, qb + 1);
  int o[4];
  for (int i = 0; i < 4; i++) o[i] = __shfl_sync(0xffffffffu, ld, 16 + (t & 4) + i);
  u32 dcb = __ballot_sync(0xffffffffu, ld != 0);
  const bool dcs = dcb != 0, dcu = dcb >> 16 & 15, dcv = dcb >> 20 & 15;
  cc = any >> 16 & 255 ? 2 : dcs ? 1 : 0;
  if (t < 24) {
    u8 *z = c.nz + id * 24 + t;
    *z = nn;
    i16 *w = c.lev + id * LEV + t * 16;
    if (nn)
      for (int i = 0; i < 16; i++) w[i] = l[i];
    if (t >= 16 && cc) c.lev[id * LEV + 384 + (t - 16)] = ld;
    if (!TWO || J.type == 3) {
      for (int i = 0; i < 16; i++) d[i] = 0;
      if (nn)
        for (int i = t < 16 ? 0 : 1; i < 16; i++) {
          int z2 = ZZ[i];
          d[z2] = l[i] * DQ[q % 6][cls(z2)] << (q / 6);
        }
      if (t >= 16 && cc) {
        int b = t & 3, v = b == 0   ? o[0] + o[1] + o[2] + o[3]
                           : b == 1 ? o[0] - o[1] + o[2] - o[3]
                           : b == 2 ? o[0] + o[1] - o[2] - o[3]
                                    : o[0] - o[1] - o[2] + o[3];
        d[0] = ((v * DQ[qc % 6][0]) << (qc / 6)) >> 1;
      }
      if (nn || t >= 16 && cc) idct(d);
      if (t < 16) {
        u8 *r = luma(c, J, J.w) + Y * SP + X;
        for (int i = 0; i < 4; i++) {
          u32 v = 0;
          for (int k = 0; k < 4; k++) v |= (u32)px(P[i * 4 + k] + d[i * 4 + k]) << 8 * k;
          *(u32 *)(r + i * SP) = v;
        }
      } else {
        u8 *r = chroma(c, J, J.w) + Y * SP + X * 2 + C;
        for (int i = 0; i < 4; i++)
          for (int k = 0; k < 4; k++) r[i * SP + k * 2] = px(P[i * 4 + k] + d[i * 4 + k]);
      }
    }
  }
  if (!t) {
    int coded, more = 0;
    if (TWO) {
      i16 e0[2], e1[2];
      straight(c, J, mv, nv, x, y, mb, e0, e1);
      const bool as = e0[0] == mx && (!u0 || e0[1] == my) && e1[0] == nx && (!u1 || e1[1] == ny);
      coded = cb || cc || !as;
      more = (u0 | u1 << 1) << 11 | as << 13;
    } else {
      int px_, py_, sx, sy;
      predmv(mv, x, y, px_, py_, sx, sy);
      coded = cb || cc || mx != sx || my != sy;
    }
    c.inf[id] = cb | cc << 4 | coded << 8 | more | qp << 16 | (cc && dcu ? 1 << 23 : 0) | (cc && dcv ? 1 << 24 : 0);
  }
}
KERNEL k_code(Cfg c, int j0, int k) { code<false>(c, j0, k); }
KERNEL k_code2(Cfg c, int j0, int k) { code<true>(c, j0, k); }
// ---- a block that did not change now, but did in the last picture this one is built from, is taken over from there (two picture buffers take turns)
KERNEL k_keep(Cfg c, int j0, int n) {
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31, j = g / MBS;
  if (j >= n) return;
  const int mb = g % MBS, x = mb % MW, y = mb / MW;
  const Job &J = c.jobs[j0 + j];
  if (actp(c, J, J.w)[mb] & 3 || J.d && !(actp(c, J, (J.w + 1) % PBUF)[mb] | actp(c, J, (J.w + 2) % PBUF)[mb])) return;
  const u8 *a = luma0(c, J) + y * 16 * SP + x * 16, *b = chroma0(c, J) + y * 8 * SP + x * 16;
  u8 *A = luma(c, J, J.w) + y * 16 * SP + x * 16, *B = chroma(c, J, J.w) + y * 8 * SP + x * 16;
  for (int i = t; i < 64; i += 32) {
    const int o = (i >> 2) * SP + (i & 3) * 4;
    *(u32 *)(A + o) = *(const u32 *)(a + o);
  }
  const int o = (t >> 2) * SP + (t & 3) * 4;
  *(u32 *)(B + o) = *(const u32 *)(b + o);
}
// the same for a frame between two others that is built upon: such a block is the middle of both
KERNEL k_keep2(Cfg c, int j0, int n) {
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31, j = g / MBS;
  if (j >= n) return;
  const int mb = g % MBS, x = mb % MW, y = mb / MW;
  const Job &J = c.jobs[j0 + j];
  if (actp(c, J, J.w)[mb]) return;
  const int p = y * 16 * SP + x * 16, q = y * 8 * SP + x * 16;
  const u8 *a = luma0(c, J) + p, *b = luma(c, J, J.r1) + p, *a2 = chroma0(c, J) + q, *b2 = chroma(c, J, J.r1) + q;
  u8 *A = luma(c, J, J.w) + p, *B = chroma(c, J, J.w) + q;
  for (int i = t; i < 64; i += 32) {
    const int o = (i >> 2) * SP + (i & 3) * 4;
    *(u32 *)(A + o) = avg4(*(const u32 *)(a + o), *(const u32 *)(b + o));
  }
  const int o = (t >> 2) * SP + (t & 3) * 4;
  *(u32 *)(B + o) = avg4(*(const u32 *)(a2 + o), *(const u32 *)(b2 + o));
}
// ---- first frame of a piece: every block is predicted from its finished neighbours, so the card works along slanted lines through the picture
FI int i4p(int m, int x, int y, const int *e, int av) {
#define F3(a, b, c) (((a) + 2 * (b) + (c) + 2) >> 2)
#define F2(a, b) (((a) + (b) + 1) >> 1)
  int k;
  switch (m) {
  case 0:
    return e[5 + x];
  case 1:
    return e[3 - y];
  case 2: {
    int T = e[5] + e[6] + e[7] + e[8], L = e[0] + e[1] + e[2] + e[3];
    return av == 3 ? (T + L + 4) >> 3 : av == 1 ? (T + 2) >> 2 : av == 2 ? (L + 2) >> 2 : 128;
  }
  case 3:
    k = x + y;
    return k == 6 ? (e[11] + 3 * e[12] + 2) >> 2 : F3(e[5 + k], e[6 + k], e[7 + k]);
  case 4:
    k = 4 + x - y;
    return F3(e[k - 1], e[k], e[k + 1]);
  case 5: {
    int z = 2 * x - y;
    k = x - (y >> 1);
    return z == -1 ? F3(e[3], e[4], e[5]) : z < -1 ? F3(e[4 - y], e[5 - y], e[6 - y]) : z & 1 ? F3(e[3 + k], e[4 + k], e[5 + k]) : F2(e[4 + k], e[5 + k]);
  }
  case 6: {
    int z = 2 * y - x;
    k = y - (x >> 1);
    return z == -1 ? F3(e[3], e[4], e[5]) : z < -1 ? F3(e[4 + x], e[3 + x], e[2 + x]) : z & 1 ? F3(e[5 - k], e[4 - k], e[3 - k]) : F2(e[4 - k], e[3 - k]);
  }
  case 7:
    k = x + (y >> 1);
    return y & 1 ? F3(e[5 + k], e[6 + k], e[7 + k]) : F2(e[5 + k], e[6 + k]);
  default: {
    int z = x + 2 * y;
    k = y + (x >> 1);
    return z > 5 ? e[0] : z == 5 ? (e[1] + 3 * e[0] + 2) >> 2 : z & 1 ? F3(e[3 - k], e[2 - k], e[1 - k]) : F2(e[3 - k], e[2 - k]);
  }
  }
}
// The best predictions are picked beforehand for all blocks at once, from the frame itself in place of the finished neighbours: 9 costs for each small block, then the best whole-block and colour way
template <int M> FI int way(const int *e, const int *o, int av) {
  int r[16];
  for (int i = 0; i < 16; i++) r[i] = o[i] - i4p(M, i & 3, i >> 2, e, av);
  return satd4(r);
}
FI int ways(const Cfg &c, const Job &J, u64 id, int x, int y, int t, int L) {
  const u8 *s = srcp(c, J);
  int av = (y > 0) | (x > 0) << 1, tr = y > 0 && x < MW - 1;
  u16 *out = (u16 *)(c.bits + id * MBW);
  int v16[4] = { 0, 0, 0, 0 }, vc[4] = { 0, 0, 0, 0 }, m9 = 0;
  if (t < 16) {
    const u8 *p = s + (u64)(y * 16) * W + x * 16;
    int X = bx(t) * 4, Y = by(t) * 4, a4 = (Y > 0 || av & 1) | (X > 0 || av & 2 ? 2 : 0),
        tro = !((1 << 3 | 1 << 7 | 1 << 11 | 1 << 13 | 1 << 15) >> t & 1) && (t == 5 ? tr : Y > 0 || av & 1), o[16], e[13];
    const u8 *q = p + Y * W + X;
    for (int i = 0; i < 4; i++) {
      u32 w = *(const u32 *)(q + i * W);
      for (int k = 0; k < 4; k++) o[i * 4 + k] = w >> 8 * k & 255;
      e[3 - i] = a4 & 2 ? q[i * W - 1] : 128;
    }
    bool cor = a4 == 3 && (av == 3 || X && Y || X && av & 1 || Y && av & 2);
    u32 w = a4 & 1 ? *(const u32 *)(q - W) : 0x80808080u, w2 = tro ? *(const u32 *)(q - W + 4) : (w >> 24) * 0x01010101u;
    for (int k = 0; k < 4; k++) {
      e[5 + k] = w >> 8 * k & 255;
      e[9 + k] = w2 >> 8 * k & 255;
    }
    e[4] = cor ? q[-W - 1] : 128;
    out += t * 16;
    const int no = 65535;
    {
      out[0] = a4 & 1 ? way<0>(e, o, a4) : no;
      out[1] = a4 & 2 ? way<1>(e, o, a4) : no;
      out[2] = way<2>(e, o, a4);
      out[3] = a4 & 1 ? way<3>(e, o, a4) : no;
      out[4] = cor ? way<4>(e, o, a4) : no;
      out[5] = cor ? way<5>(e, o, a4) : no;
      out[6] = cor ? way<6>(e, o, a4) : no;
      out[7] = a4 & 1 ? way<7>(e, o, a4) : no;
      out[8] = a4 & 2 ? way<8>(e, o, a4) : no;
      m9 = 65535;
      int w9 = 0;
      for (int i = 0; i < 9; i++)
        if (out[i] < m9) {
          m9 = out[i];
          w9 = i;
        }
      out[12] = m9;
      out[13] = w9;
    }
    int T[17], F[16], sT = 0, sL = 0, pH = 0, pV = 0;
    for (int i = 0; i < 17; i++) T[i] = av & 1 && (i || av & 2) ? p[-W - 1 + i] : 128;
    for (int i = 0; i < 16; i++) {
      F[i] = av & 2 ? p[i * W - 1] : 128;
      sT += T[1 + i];
      sL += F[i];
    }
    int D = av == 3 ? (sT + sL + 16) >> 5 : av == 1 ? (sT + 8) >> 4 : av == 2 ? (sL + 8) >> 4 : 128;
    for (int i = 0; i < 8; i++) {
      pH += (i + 1) * (T[9 + i] - T[7 - i]);
      pV += (i + 1) * (F[8 + i] - (i == 7 ? T[0] : F[6 - i]));
    }
    int pa = 16 * (F[15] + T[16]), pb = (5 * pH + 32) >> 6, pc = (5 * pV + 32) >> 6, r[16];
    for (int m = 0; m < 4; m++) {
      for (int i = 0; i < 16; i++) {
        int u = X + (i & 3), v = Y + (i >> 2);
        r[i] = o[i] - (m == 0   ? (int)p[u - W * (av & 1)]
                       : m == 1 ? (int)p[(long long)v * W - (av >> 1 & 1)]
                       : m == 2 ? D
                                : px((pa + pb * (u - 7) + pc * (v - 7) + 16) >> 5));
      }
      v16[m] = satd4(r);
    }
  } else if (t < 24) {
    int b = t & 3, C = t >> 2 & 1, X = (b & 1) * 4, Y = (b >> 1) * 4, tt[9], ll[8], o[16], r[16], q1 = 0, q2 = 0;
    const u8 *p = s + (u64)(H + y * 8) * W + x * 16 + C;
    for (int i = 0; i < 9; i++) tt[i] = av & 1 && (i || av & 2) ? p[-W - 2 + i * 2] : 128;
    for (int i = 0; i < 8; i++) ll[i] = av & 2 ? p[i * W - 2] : 128;
    const int *T = tt + 1;
    for (int i = 0; i < 16; i++) o[i] = p[(Y + (i >> 2)) * W + (X + (i & 3)) * 2];
    for (int i = 0; i < 4; i++) {
      q1 += (i + 1) * (T[4 + i] - T[2 - i]);
      q2 += (i + 1) * (ll[4 + i] - (i == 3 ? T[-1] : ll[2 - i]));
    }
    int ca = 16 * (ll[7] + T[7]), cb = (34 * q1 + 32) >> 6, cc = (34 * q2 + 32) >> 6, U[4], V[4], s1 = 0, s2 = 0;
    for (int i = 0; i < 4; i++) {
      U[i] = X ? T[4 + i] : T[i];
      V[i] = Y ? ll[4 + i] : ll[i];
      s1 += U[i];
      s2 += V[i];
    }
    bool ta = av & 1, la = av & 2, dg = b == 0 || b == 3;
    int dv = ta && la && dg ? (s1 + s2 + 4) >> 3 : ta && (b == 1 || dg || !la) ? (s1 + 2) >> 2 : la ? (s2 + 2) >> 2 : 128;
    for (int m = 0; m < 4; m++) {
      for (int i = 0; i < 16; i++)
        r[i] = o[i] - (m == 0 ? dv : m == 1 ? V[i >> 2] : m == 2 ? U[i & 3] : px((ca + cb * (X + (i & 3) - 3) + cc * (Y + (i >> 2) - 3) + 16) >> 5));
      vc[m] = satd4(r);
    }
  }
  int b16 = 1 << 30, m16 = 2, bc = 1 << 30, mc = 0;
  for (int m = 0; m < 4; m++) {
    int v = __reduce_add_sync(0xffffffffu, v16[m]) + L * 3, u = __reduce_add_sync(0xffffffffu, vc[m]) + L * (m ? 3 : 1);
    if (!(m == 0 && !(av & 1) || m == 1 && !(av & 2) || m == 3 && av != 3) && v < b16) {
      b16 = v;
      m16 = m;
    }
    if (!(m == 1 && !(av & 2) || m == 2 && !(av & 1) || m == 3 && av != 3) && u < bc) {
      bc = u;
      mc = m;
    }
  }
  if (!t) {
    out = (u16 *)(c.bits + id * MBW);
    out[9] = min(b16, 65535);
    out[10] = m16;
    out[11] = mc;
  }
  return min(b16, __reduce_add_sync(0xffffffffu, t < 16 ? m9 : 0) + c.tune[2] * L); // about what the block costs this way
}
KERNEL k_modes(Cfg c, int j0, int n) {
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31, j = g / MBS;
  if (j >= n) return;
  int mb = g % MBS;
  const Job &J = c.jobs[j0 + j];
  u64 id = (u64)J.lane * MBS + mb;
  const int st = stays(c, J, mb);
  if (!t) actp(c, J, J.w)[mb] = 1 + st;
  ways(c, J, id, mb % MW, mb / MW, t, lam(c.fine[0][st]));
}
// ---- moving frames: where the motion fits badly (a fade, something new), a block built from its neighbours can cost less
KERNEL k_choose(Cfg c, int j0, int k) {
  LISTED;
  u64 id = (u64)J.lane * MBS + mb;
  i16 *m = mvp(c, J, J.w, 0) + mb * 2;
  const int L = lam(mbqp(c, J, mb)), mx = m[0], my = m[1];
  int v = 0;
  if (t < 16) {
    int r[16], X = x * 16 + bx(t) * 4, Y = y * 16 + by(t) * 4;
    const u8 *s = srcp(c, J), *p = luma0(c, J);
    for (int i = 0; i < 4; i++) {
      u32 a = *(const u32 *)(s + (Y + i) * W + X), b = qpel(p, X, Y + i, mx, my);
      for (int q = 0; q < 4; q++) r[i * 4 + q] = (int)(a >> 8 * q & 255) - (int)(b >> 8 * q & 255);
    }
    v = satd4(r);
  }
  v = __reduce_add_sync(0xffffffffu, v);
  if (v <= c.tune[0] * L) return;
  int a, b, sx, sy;
  predmv(c.mt + id * 2, x, y, a, b, sx, sy);
  if (mx != sx || my != sy) v += L * (2 + sebits(mx - a) + sebits(my - b));
  if (ways(c, J, id, x, y, t, L) + c.tune[1] * L < v) {
    __syncwarp();
    if (!t) m[0] = m[1] = NOMV;
  }
}
TAB u32 PT[144] = { 17749,   18022,   18295,   18568,   17749,   18022,   18295,   18568,   17749,   18022,   18295,   18568,   17749,   18022,   18295,
                    18568,   17203,   17203,   17203,   17203,   16930,   16930,   16930,   16930,   16657,   16657,   16657,   16657,   16384,   16384,
                    16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,   16384,
                    16384,   16384,   16384,   1185637, 1185910, 1186183, 1186456, 1185910, 1186183, 1186456, 1186729, 1186183, 1186456, 1186729, 1187002,
                    1186456, 1186729, 1187002, 203979,  1185091, 1185364, 1185637, 1185910, 1184818, 1185091, 1185364, 1185637, 1184545, 1184818, 1185091,
                    1185364, 1184272, 1184545, 1184818, 1185091, 140372,  140645,  140918,  141191,  1185091, 1185364, 1185637, 1185910, 1184818, 140372,
                    140645,  140918,  1184545, 1185091, 1185364, 1185637, 140340,  1185091, 1184854, 1185127, 140067,  1184308, 140340,  1185091, 139794,
                    1184035, 140067,  1184308, 139521,  1183762, 139794,  1184035, 140645,  140918,  141191,  141464,  1185637, 1185910, 1186183, 1186456,
                    140918,  141191,  141464,  141737,  1185910, 1186183, 1186456, 1186729, 140067,  1184035, 139794,  1183762, 139794,  1183762, 139521,
                    200705,  139521,  200705,  16384,   16384,   16384,   16384,   16384,   16384 };
// the small blocks of a big one in ten steps: at step q the blocks with x + 2 y = q, at most two. half: which of them; on: whether there is one
FI int pair(int q, int half, bool &on) {
  const int y = (q < 4 ? 0 : (q - 2) >> 1) + half;
  on = y <= min(3, q >> 1);
  const int z = on ? y : y - half;
  return blk(q - 2 * z, z);
}
// What a block needs lies on the desk of its thread block before work on it starts: reading piece by piece from far away took ten times as long as the arithmetic. e, ce: right edge of the block done last
struct Desk {
  u32 K[128], S[64], C[32], a, b;
  int X[32], dcs[16];
  i16 lv[256];
  u8 R[21 * 17], T[24], Lf[16], md[16], pn[8], tc[20], lc[16], e[16], ce[16];
};
FI void row_luma(const Cfg &c, const Job &J, int x, int y, int t, Desk &D, int qp, bool beside) {
  const int mb = y * MW + x;
  const u64 id = (u64)J.lane * MBS + mb;
  const int av = (y > 0) | (x > 0) << 1, tr = y > 0 && x < MW - 1;
  u8 *r = luma(c, J, J.w) + y * 16 * SP + x * 16;
  if (t < 21) {
    const u8 v = !(av & 1) ? 128 : t < 17 || tr ? r[-SP - 1 + t] : r[-SP + 15];
    D.T[t] = v;
    D.R[t] = v;
  }
  if (t < 16) {
    const u8 v = !(av & 2) ? 128 : beside ? D.e[t] : r[t * SP - 1];
    D.Lf[t] = v;
    D.R[21 * (t + 1)] = v;
  }
  if (t < 8) {
    const bool up = t > 3;
    int v = 255;
    if (!up && beside)
      v = D.md[blk(3, t)];
    else if (av >> !up & 1) {
      const u8 *pm = c.pm + id * 16;
      v = up ? pm[-16 * MW + blk(t - 4, 3)] : pm[-16 + blk(3, t)];
      if (J.type && mvp(c, J, J.w, 0)[(mb - (up ? MW : 1)) * 2] != NOMV) v = 2;
    }
    D.pn[t] = v;
  }
  const int qb = 15 + qp / 6, f = (1 << qb) / 96 * c.tune[6], L = lam(qp);
  __syncwarp();
  const u16 *K = (const u16 *)D.K;
  const u8 *S = (const u8 *)D.S;
  const int b16 = K[9], m16 = K[10];
  int b4 = 0;
  bool hope;
  // which way each small block goes: its best one, or the one its neighbours suggest, which is cheaper to say
  {
    const u16 *k = K + (t & 15) * 16;
    const int X = bx(t & 15), Y = by(t & 15), best = (k[12] + 4 * L) << 4 | k[13];
    hope = (int)__reduce_add_sync(0xffffffffu, t < 16 ? k[12] + L : 0) + c.tune[3] * L < b16;
    if (hope)
      for (int q = 0; q < 7; q++) {
        if (t < 16 && X + Y == q) {
          const int pA = X ? D.md[blk(X - 1, Y)] : D.pn[Y], pB = Y ? D.md[blk(X, Y - 1)] : D.pn[4 + X], pp = pA == 255 || pB == 255 ? 2 : min(pA, pB),
                    v = min(best, (k[pp] + L) << 4 | pp);
          D.md[t] = v & 15;
          b4 = v >> 4;
        }
        __syncwarp();
      }
  }
  b4 = __reduce_add_sync(0xffffffffu, b4) + c.tune[3] * L;
  const bool small = hope && b4 < b16;
  int nn = 0, cb = 0;
  i16 *w = c.lev + id * LEV + t * 16;
  // sixteen small blocks, two at a time where possible; four threads share a block: columns, then rows, then columns again
  if (small) {
    const int col = t & 3;
    const bool odd = col & 1;
    const int m0 = MF[qp % 6][odd ? 2 : 0], m1 = MF[qp % 6][odd ? 1 : 2], d0 = DQ[qp % 6][odd ? 2 : 0] << (qp / 6), d1 = DQ[qp % 6][odd ? 1 : 2] << (qp / 6),
              z0 = IZ[col * 4], z1 = IZ[col * 4 + 1], z2 = IZ[col * 4 + 2], z3 = IZ[col * 4 + 3];
    const u32 NOTR = 1 << 3 | 1 << 7 | 1 << 11 | 1 << 13 | 1 << 15;
    int *XX = D.X + (t >> 2 & 1) * 16;
    for (int st = 0; st < 10; st++) {
      bool on;
      const int b = pair(st, t >> 2 & 1, on), bX = bx(b), bY = by(b);
      on = on && t < 8;
      u8 *o = D.R + 21 * (bY * 4 + 1) + bX * 4 + 1;
      int p[4], v[4];
      if (on) {
        const int m = D.md[b], lim = !(NOTR >> b & 1) && (b == 5 ? tr : bY > 0 || av & 1) ? 7 : 3;
        if (m == 2) {
          const int a4 = (bY > 0 || av & 1) | (bX > 0 || av & 2 ? 2 : 0), T4 = o[-21] + o[-20] + o[-19] + o[-18], L4 = o[-1] + o[20] + o[41] + o[62];
          p[0] = p[1] = p[2] = p[3] = a4 == 3 ? (T4 + L4 + 4) >> 3 : a4 == 1 ? (T4 + 2) >> 2 : a4 == 2 ? (L4 + 2) >> 2 : 128;
        } else {
          auto E = [&](int k) { return (int)o[k < 4 ? (3 - k) * 21 - 1 : min(k - 5, lim) - 21]; };
#pragma unroll
          for (int i = 0; i < 4; i++) {
            const u32 q = PT[m * 16 + i * 4 + col];
            p[i] = (E(q & 15) * (int)(q >> 12 & 15) + E(q >> 4 & 15) * (int)(q >> 16 & 15) + E(q >> 8 & 15) * (int)(q >> 20 & 15) + 2) >> 2;
          }
        }
        const u8 *so = S + (bY * 4) * 16 + bX * 4 + col;
        for (int i = 0; i < 4; i++) v[i] = so[i * 16] - p[i];
        const int A = v[0] + v[3], B = v[1] + v[2], C = v[1] - v[2], E = v[0] - v[3];
        XX[col] = A + B;
        XX[4 + col] = 2 * E + C;
        XX[8 + col] = A - B;
        XX[12 + col] = E - 2 * C;
      }
      __syncwarp();
      if (on) {
        const int *q = XX + col * 4;
        const int a0 = q[0], a1 = q[1], a2 = q[2], a3 = q[3], A = a0 + a3, B = a1 + a2, C = a1 - a2, E = a0 - a3;
        const int l0 = quant(A + B, m0, f, qb), l1 = quant(2 * E + C, m1, f, qb), l2 = quant(A - B, m0, f, qb), l3 = quant(E - 2 * C, m1, f, qb);
        i16 *lv = D.lv + b * 16;
        lv[z0] = l0;
        lv[z1] = l1;
        lv[z2] = l2;
        lv[z3] = l3;
        const int g0 = l0 * d0, g1 = l1 * d1, g2 = l2 * d0, g3 = l3 * d1, F = g0 + g2, G = g0 - g2, P = (g1 >> 1) - g3, Q = g1 + (g3 >> 1);
        int *u = XX + col * 4;
        u[0] = F + Q;
        u[1] = G + P;
        u[2] = G - P;
        u[3] = F - Q;
      }
      __syncwarp();
      if (on) {
        const int g0 = XX[col], g1 = XX[4 + col], g2 = XX[8 + col], g3 = XX[12 + col], F = g0 + g2 + 32, G = g0 - g2 + 32, P = (g1 >> 1) - g3,
                  Q = g1 + (g3 >> 1);
        u8 *u = o + col;
        u[0] = px(p[0] + ((F + Q) >> 6));
        u[21] = px(p[1] + ((G + P) >> 6));
        u[42] = px(p[2] + ((G - P) >> 6));
        u[63] = px(p[3] + ((F - Q) >> 6));
      }
      __syncwarp();
    }
    if (t < 16) {
      for (int i = 0; i < 16; i++) {
        int l = D.lv[t * 16 + i];
        w[i] = l;
        nn += l != 0;
      }
      D.e[t] = D.R[21 * (t + 1) + 16];
    }
    u32 any = __ballot_sync(0xffffffffu, nn > 0);
    for (int i = 0; i < 4; i++)
      if (any >> i * 4 & 15) cb |= 1 << i;
    for (int i = t; i < 64; i += 32) {
      u32 v = 0;
      const u8 *o = D.R + 21 * ((i >> 2) + 1) + (i & 3) * 4 + 1;
      for (int k = 0; k < 4; k++) v |= (u32)o[k] << 8 * k;
      *(u32 *)(r + (i >> 2) * SP + (i & 3) * 4) = v;
    }
  } else {
    const u8 *T = D.T, *Lf = D.Lf;
    int *dcs = D.dcs;
    int sT = 0, sL = 0, pH = 0, pV = 0, d[16];
    if (m16 > 1) {
      for (int i = 0; i < 16; i++) {
        sT += T[1 + i];
        sL += Lf[i];
      }
      for (int i = 0; i < 8; i++) {
        pH += (i + 1) * (T[9 + i] - T[7 - i]);
        pV += (i + 1) * (Lf[8 + i] - (i == 7 ? T[0] : Lf[6 - i]));
      }
    }
    int DC = av == 3   ? (sT + sL + 16) >> 5
             : av == 1 ? (sT + 8) >> 4
             : av == 2 ? (sL + 8) >> 4
                       : 128,
        pa = 16 * (Lf[15] + T[16]), pb = (5 * pH + 32) >> 6, pc = (5 * pV + 32) >> 6;
    auto P16 = [&](int m, int X, int Y) {
      return m == 0 ? (int)T[1 + X] : m == 1 ? (int)Lf[Y] : m == 2 ? DC : px((pa + pb * (X - 7) + pc * (Y - 7) + 16) >> 5);
    };
    const int X = bx(t & 15) * 4, Y = by(t & 15) * 4;
    i16 l[16];
#pragma unroll
    for (int i = 0; i < 16; i++) {
      l[i] = 0;
      d[i] = S[(Y + (i >> 2)) * 16 + X + (i & 3)] - P16(m16, X + (i & 3), Y + (i >> 2));
    }
    fdct(d);
    if (t < 16) dcs[Y + X / 4] = d[0];
#pragma unroll
    for (int i = 1; i < 16; i++) {
      const int z = zz(i);
      l[i] = quant(d[z], MF[qp % 6][cls(z)], f, qb);
      nn += l[i] != 0;
    }
    u32 any = __ballot_sync(0xffffffffu, nn > 0);
    if (any) cb = 15;
    __syncwarp();
    {
      const int h = t & 15, hx = h & 3, hy = h >> 2;
      auto had = [&](int v) {
        auto two = [&](int v, int k, int at) {
          const int u = __shfl_sync(0xffffffffu, v, t ^ 3 * k), a = at < 2 ? v + u : u - v, w = __shfl_sync(0xffffffffu, a, t ^ k);
          return at == 0 ? a + w : at == 1 ? w - a : at == 2 ? w - a : a + w;
        };
        return two(two(v, 1, hx), 4, hy);
      }; // comes out in the order 0 2 3 1
      const int fz = (R0_[hy] * 4) + R0_[hx], l1 = quant((had(dcs[h]) + 1) >> 1, MF[qp % 6][0], 2 * f, qb + 1);
      __syncwarp();
      if (t < 16) {
        D.lv[IZ[fz]] = l1;
        dcs[fz] = l1;
      }
      __syncwarp();
      const int v = had(dcs[h]), v0 = DQ[qp % 6][0] * 16;
      __syncwarp();
      if (t < 16) dcs[fz] = qp >= 36 ? (v * v0) << (qp / 6 - 6) : (v * v0 + (1 << (5 - qp / 6))) >> (6 - qp / 6);
    }
    __syncwarp();
    if (t < 16) {
      d[0] = dcs[Y + X / 4];
#pragma unroll
      for (int i = 1; i < 16; i++) {
        const int z = zz(i);
        d[z] = l[i] * DQ[qp % 6][cls(z)] << (qp / 6);
        w[i] = l[i];
      }
      idct(d);
#pragma unroll
      for (int i = 0; i < 4; i++) {
        u32 v = 0;
        for (int k = 0; k < 4; k++) v |= (u32)px(P16(m16, X + k, Y + i) + d[i * 4 + k]) << 8 * k;
        *(u32 *)(r + (Y + i) * SP + X) = v;
        if (X == 12) D.e[Y + i] = v >> 24;
      }
      w[0] = D.lv[t]; /* place 0 of block t holds the t-th coded average */
    }
  }
  const u32 dcl = small ? 0 : __ballot_sync(0xffffffffu, t < 16 && D.lv[t] != 0);
  if (t < 16) {
    c.nz[id * 24 + t] = nn;
    if (!small) D.md[t] = 2;
    c.pm[id * 16 + t] = D.md[t];
  }
  if (!t) D.a = cb | 1 << 8 | (small ? 1 : 2) << 9 | m16 << 11 | qp << 16 | (dcl ? 1 << 22 : 0);
}
// colour: one of four predictions for both planes
FI void row_colour(const Cfg &c, const Job &J, int x, int y, int t, Desk &D, int qp, int mc, bool beside) {
  const u64 id = (u64)J.lane * MBS + y * MW + x;
  const int av = (y > 0) | (x > 0) << 1;
  u8 *rc = chroma(c, J, J.w) + y * 8 * SP + x * 16;
  const u8 *C8 = (const u8 *)D.C;
  if (t < 18) D.tc[t] = av & 1 ? rc[-SP - 2 + t] : 128;
  if (t < 16) D.lc[t] = !(av & 2) ? 128 : beside ? D.ce[t] : rc[(t >> 1) * SP - 2 + (t & 1)];
  __syncwarp();
  const int qc = colourqp(c, qp);
  int C = t >> 2 & 1, b = t & 3, X = (b & 1) * 4, Y = (b >> 1) * 4, q1 = 0, q2 = 0, d[16];
  auto tt = [&](int i) { return (int)D.tc[2 + i * 2 + C]; };
  auto ll = [&](int i) { return (int)D.lc[i * 2 + C]; };
  if (mc == 3)
    for (int i = 0; i < 4; i++) {
      q1 += (i + 1) * (tt(4 + i) - tt(2 - i));
      q2 += (i + 1) * (ll(4 + i) - (i == 3 ? tt(-1) : ll(2 - i)));
    }
  int ca = 16 * (ll(7) + tt(7)), cbb = (34 * q1 + 32) >> 6, ccc = (34 * q2 + 32) >> 6, s1 = tt(X) + tt(X + 1) + tt(X + 2) + tt(X + 3),
      s2 = ll(Y) + ll(Y + 1) + ll(Y + 2) + ll(Y + 3);
  bool ta = av & 1, la = av & 2, diagb = b == 0 || b == 3;
  int dv = ta && la && diagb ? (s1 + s2 + 4) >> 3 : ta && (b == 1 || diagb || !la) ? (s1 + 2) >> 2 : la ? (s2 + 2) >> 2 : 128;
  auto PC = [&](int xx, int yy) {
    return mc == 0 ? dv : mc == 1 ? ll(Y + yy) : mc == 2 ? tt(X + xx) : px((ca + cbb * (X + xx - 3) + ccc * (Y + yy - 3) + 16) >> 5);
  };
  int qb2 = 15 + qc / 6, f2 = (1 << qb2) / 96 * c.tune[6], n2 = 0, dc = 0, ld = 0;
  i16 l[16];
  if (t < 8) {
#pragma unroll
    for (int i = 0; i < 16; i++) d[i] = C8[(Y + (i >> 2)) * 16 + (X + (i & 3)) * 2 + C] - PC(i & 3, i >> 2);
    fdct(d);
    dc = d[0];
#pragma unroll
    for (int i = 1; i < 16; i++) {
      const int z = zz(i);
      l[i] = quant(d[z], MF[qc % 6][cls(z)], f2, qb2);
      n2 += l[i] != 0;
    }
  }
  auto four = [&](int v) {
    int e[4];
    for (int i = 0; i < 4; i++) e[i] = __shfl_sync(0xffffffffu, v, (t & 28) + i);
    return b == 0 ? e[0] + e[1] + e[2] + e[3] : b == 1 ? e[0] - e[1] + e[2] - e[3] : b == 2 ? e[0] + e[1] - e[2] - e[3] : e[0] - e[1] - e[2] + e[3];
  };
  const int hh = four(dc);
  if (t < 8) ld = quant(hh, MF[qc % 6][0], 2 * f2, qb2 + 1);
  const int v = four(ld);
  const u32 dcb = __ballot_sync(0xffffffffu, ld != 0);
  const int cc = __ballot_sync(0xffffffffu, n2 > 0) ? 2 : dcb ? 1 : 0;
  if (t < 8) {
    c.nz[id * 24 + 16 + t] = n2;
    c.lev[id * LEV + 384 + t] = ld;
    i16 *w2 = c.lev + id * LEV + (16 + t) * 16;
#pragma unroll
    for (int i = 1; i < 16; i++) {
      w2[i] = l[i];
      const int z = zz(i);
      d[z] = l[i] * DQ[qc % 6][cls(z)] << (qc / 6);
    }
    d[0] = ((v * DQ[qc % 6][0]) << (qc / 6)) >> 1;
    idct(d);
#pragma unroll
    for (int i = 0; i < 16; i++) {
      const int o = px(PC(i & 3, i >> 2) + d[i]);
      rc[(Y + (i >> 2)) * SP + (X + (i & 3)) * 2 + C] = o;
      if ((i & 3) == 3 && X) D.ce[(Y + (i >> 2)) * 2 + C] = o;
    }
  }
  if (!t) D.b = cc << 4 | mc << 13 | (cc && dcb & 15 ? 1 << 23 : 0) | (cc && dcb & 240 ? 1 << 24 : 0);
}
// Every thread block works along one row of one frame, one half on brightness, one on colour, and waits wherever the row above is not two blocks ahead yet. prog: how far a row is, counted on from step to step. While it works on a block, the next one is already on its way
KERNEL k_intra(Cfg c, int j0, int n, int k) {
  const int g = blockIdx.x, wp = threadIdx.x >> 5, t = threadIdx.x & 31, j = g % n, y = g / n;
  if (y >= MH) return;
  const Job J = c.jobs[j0 + j];
  i16 *row = mvp(c, J, J.w, 0) + y * MW * 2;
  u32 todo[4];
  for (int i = 0; i < 4; i++) {
    int x = i * 32 + t;
    todo[i] = __ballot_sync(0xffffffffu, x < MW && (!J.type || row[x * 2] == NOMV));
  }
  volatile u32 *prog = c.prog + (u64)J.lane * MH + y;
  const u32 base = (u32)(k + 1) << 8;
  auto next = [&](int x) {
    while (x < MW) {
      u32 v = (x >> 5 == 0 ? todo[0] : x >> 5 == 1 ? todo[1] : x >> 5 == 2 ? todo[2] : todo[3]) >> (x & 31);
      if (v) return x + __ffs(v) - 1;
      x = (x | 31) + 1;
    }
    return MW;
  };
  __shared__ Desk D;
  const u8 *s = srcp(c, J);
  u32 f0 = 0, f1 = 0, f2 = 0, f3 = 0, f4 = 0, f5 = 0;
  int fq = 0, last = -1, x = next(0);
  auto fetch = [&](int x) {
    const u32 *w = c.bits + ((u64)J.lane * MBS + y * MW + x) * MBW;
    if (!wp) {
      f0 = w[t];
      f1 = w[t + 32];
      f2 = w[t + 64];
      f3 = w[t + 96];
      const u8 *so = s + (u64)(y * 16) * W + x * 16 + (t & 3) * 4;
      f4 = *(const u32 *)(so + (t >> 2) * W);
      f5 = *(const u32 *)(so + ((t >> 2) + 8) * W);
    } else {
      f0 = *(const u32 *)(s + (H + y * 8 + (t >> 2)) * W + x * 16 + (t & 3) * 4);
      f1 = w[5] >> 16;
    }
    fq = mbqp(c, J, y * MW + x);
  };
  if (x < MW) fetch(x);
  for (;;) {
    __threadfence();
    __syncthreads();
    if (!wp && !t) {
      *prog = base + x;
      if (last >= 0) {
        c.inf[(u64)J.lane * MBS + y * MW + last] = D.a | D.b;
        if (!J.type) row[last * 2] = row[last * 2 + 1] = NOMV;
      }
    }
    if (x >= MW) return;
    if (!wp) {
      D.K[t] = f0;
      D.K[t + 32] = f1;
      D.K[t + 64] = f2;
      D.K[t + 96] = f3;
      D.S[t] = f4;
      D.S[t + 32] = f5;
    } else
      D.C[t] = f0;
    const int qp = fq, mc = f1, x2 = next(x + 1);
    const bool beside = last >= 0 && last == x - 1;
    if (x2 < MW) fetch(x2);
    if (!wp && !t && y) {
      const u32 need = base + min(x + 2, MW);
      const long long since = clock64(); // about a second: a card that has to fetch its memory from the PC is slow, but Windows restarts a driver that hangs for two
      while (prog[-1] < need)
        if (clock64() - since > 2500000000ll || *(volatile u32 *)(c.cursor + 1) & 2) {
          atomicOr(c.cursor + 1, 2u);
          break;
        }
    }
    __threadfence();
    __syncthreads();
    if (!wp)
      row_luma(c, J, x, y, t, D, qp, beside);
    else
      row_colour(c, J, x, y, t, D, qp, mc, beside);
    last = x;
    x = x2;
  }
}
// ---- edges of the finished picture, repeated outwards; then the half-pixel pictures for the next step's motion
FI bool rim(int p, int rows, int h, int &x, int &y) {
  const int B = SP / 4;
  if (p < 2 * rows * B) {
    x = p % B * 4 - PD;
    y = p / B;
    y = y < rows ? y - rows : y - rows + h;
    return true;
  }
  p -= 2 * rows * B;
  if (p >= h * (PD / 2)) return false;
  y = p / (PD / 2);
  int q = p % (PD / 2);
  x = q < PD / 4 ? q * 4 - PD : W + (q - PD / 4) * 4;
  return true;
}
#define RIML (2 * PD * (SP / 4) + H * (PD / 2))
#define RIMC (PD * (SP / 4) + H / 2 * (PD / 2))
KERNEL k_pad(Cfg c, int j0, int n) {
  int i = blockIdx.x * blockDim.x + threadIdx.x, j = i / (RIML + RIMC);
  if (j >= n) return;
  int p = i % (RIML + RIMC), x, y;
  const Job &J = c.jobs[j0 + j];
  u8 *b = pic(c, J, J.w);
  if (p < RIML) {
    rim(p, PD, H, x, y);
    b += PD * SP + PD;
    const u8 *s = b + cl(y, 0, H - 1) * SP;
    *(u32 *)(b + y * SP + x) = x < 0 ? s[0] * 0x01010101u : x >= W ? s[W - 1] * 0x01010101u : *(const u32 *)(s + x);
  } else {
    rim(p - RIML, PD / 2, H / 2, x, y);
    b += 4 * (u64)PLANE + 16 * SP + PD;
    const u8 *s = b + cl(y, 0, H / 2 - 1) * SP;
    *(u32 *)(b + y * SP + x) = x < 0 ? *(const u16 *)s * 0x10001u : x >= W ? *(const u16 *)(s + W - 2) * 0x10001u : *(const u32 *)(s + x);
  }
}
// 16x16 cells of the widened picture; a cell is worked out again only if a block in or beside it changed
KERNEL k_half(Cfg c, int j0, int n, int all) {
  const int CX = SP / 16, CY = HP / 16;
  int g = (blockIdx.x * blockDim.x + threadIdx.x) >> 5, t = threadIdx.x & 31, j = g / (CX * CY);
  if (j >= n) return;
  int cell = g % (CX * CY), cx = cell % CX, cy = cell / CX;
  const Job &J = c.jobs[j0 + j];
  if (!all) {
    const u8 *a = actp(c, J, 0), *b = actp(c, J, 1), *d = actp(c, J, 2);
    int f = !J.d;
    for (int q = 0; q < 9; q++) {
      const int m = cl(cy - PD / 16 + q / 3 - 1, 0, MH - 1) * MW + cl(cx - PD / 16 + q % 3 - 1, 0, MW - 1);
      f |= a[m] | b[m] | d[m];
    }
    if (!f) return;
  }
  for (int q = t; q < 64; q += 32) {
    int x = cx * 16 + (q & 3) * 4, y = cy * 16 + (q >> 2);
    if (x < 4 || x >= SP - 4 || y < 4 || y >= HP - 4) continue;
    u8 *b = pic(c, J, J.w) + y * SP + x;
    int v[9], r[9];
    for (int k = 0; k < 9; k++) v[k] = 0;
    for (int k = 0; k < 6; k++) {
      const u32 *w = (const u32 *)(b + (k - 2) * SP) - 1;
      u32 a = w[0], e = w[1], f = w[2];
      int o[9] = { (int)(a >> 16 & 255), (int)(a >> 24), (int)(e & 255),      (int)(e >> 8 & 255), (int)(e >> 16 & 255),
                   (int)(e >> 24),       (int)(f & 255), (int)(f >> 8 & 255), (int)(f >> 16 & 255) };
      int m = k == 0 || k == 5 ? 1 : k == 1 || k == 4 ? -5 : 20;
      for (int q = 0; q < 9; q++) {
        v[q] += m * o[q];
        if (k == 2) r[q] = o[q];
      }
    }
    u32 A = 0, B = 0, D = 0;
    for (int q = 0; q < 4; q++) {
      A |= (u32)px((r[q] - 5 * r[q + 1] + 20 * r[q + 2] + 20 * r[q + 3] - 5 * r[q + 4] + r[q + 5] + 16) >> 5) << 8 * q;
      B |= (u32)px((v[q + 2] + 16) >> 5) << 8 * q;
      D |= (u32)px((v[q] - 5 * v[q + 1] + 20 * v[q + 2] + 20 * v[q + 3] - 5 * v[q + 4] + v[q + 5] + 512) >> 10) << 8 * q;
    }
    *(u32 *)(b + PLANE) = A;
    *(u32 *)(b + 2 * (u64)PLANE) = B;
    *(u32 *)(b + 3 * (u64)PLANE) = D;
  }
}
// a block that did not change is skipped, unless its neighbours move: then it has to say that it stands still. A block names its fineness as the step from the last one that named it. lastq: that one in every row, 0 if the row has none
FI bool names(u32 f) { return !(f >> 31) && ((f & 63) || (f >> 9 & 3) == 2); }
KERNEL k_last(Cfg c, int j0, int n) {
  int g = blockIdx.x, t = threadIdx.x, j = g / MH;
  if (j >= n) return;
  const Job &J = c.jobs[j0 + j];
  const u64 r = (u64)J.lane * MH + g % MH;
  int v = 0;
  for (int x = t; x < MW; x += 32) {
    u32 f = c.inf[r * MW + x];
    if (f >> 31) {
      const int y = g % MH, mb = y * MW + x;
      const i16 *m = mvp(c, J, J.w, 0) + mb * 2;
      if (J.type >= 2) {
        i16 a[2], b[2];
        straight(c, J, m, mvp(c, J, J.w, 1) + mb * 2, x, y, mb, a, b);
        f = a[0] | a[1] | b[0] | b[1] ? 256 | 3 << 11 : 0;
      } else {
        int a, b, sx, sy;
        predmv(m, x, y, a, b, sx, sy);
        f = sx | sy ? 256 : 0;
      }
      c.inf[r * MW + x] = f;
    }
    if (names(f)) v = (x + 1) << 6 | (f >> 16 & 63);
  }
  v = __reduce_max_sync(0xffffffffu, v);
  if (!t) c.lastq[r] = v & 63;
}
FI int qpstep(const Cfg &c, const Job &J, u64 id, int x, int y, u32 f) {
  const int q = f >> 16 & 63;
  for (int i = 1; i <= x; i++) {
    u32 h = c.inf[id - i];
    if (names(h)) return q - (int)(h >> 16 & 63);
  }
  const u32 *l = c.lastq + (u64)J.lane * MH + y;
  for (int i = 1; i <= y; i++)
    if (l[-i]) return q - (int)l[-i];
  return q - c.fine[J.tier][3];
}
// ---- the arithmetic coder (CABAC). First every block lists its symbols, all blocks at once: how many, then where, then the symbols themselves. Then one thread per frame packs them, many frames side by side.
// a symbol: context | bin << 10; or 0x4000 | n << 8 | v: n plain bits; or 0xc000 | n: n skipped blocks in a row. ENDS: the "was that the last block?" bin, sent before every block but the first
#define ENDS 276
#define NONE (1u << 31)
#define NOTE 256 // so many symbols of a block are noted while they are counted; the few blocks with more are worked out twice
struct Syms {
  u16 *o;
  int n, most;
  FI void put(int ctx, int bin) {
    if (n < most) o[n] = ctx | bin << 10;
    n++;
  }
  FI void plain(int k, u32 v) {
    if (n < most) o[n] = 0x4000 | k << 8 | v;
    n++;
  }
  FI void golomb(int k, u32 v) {
    int m = 0;
    while (v >= 1u << k) {
      v -= 1u << k;
      k++;
      m++;
    }
    for (; m >= 8; m -= 8) plain(8, 255);
    plain(m + 1, (1 << (m + 1)) - 2);
    for (; k > 8; k -= 8) plain(8, v >> (k - 8) & 255);
    if (k) plain(k, v & ((1 << k) - 1));
  }
};
FI void block(Syms &s, const i16 *l, int from, int to, int cat, int inc) {
  static const __device__ u8 SO[5] = { 0, 15, 29, 44, 47 }, AO[5] = { 0, 10, 20, 30, 39 };
  int last = to - 1;
  while (last >= from && !l[last]) last--;
  const int cb = 85 + cat * 4 + inc;
  if (last < from) {
    s.put(cb, 0);
    return;
  }
  s.put(cb, 1);
  for (int i = from; i < to - 1; i++) {
    const int q = i - from, u = cat == 3 ? min(q, 2) : q;
    const bool on = l[i] != 0;
    s.put(105 + SO[cat] + u, on);
    if (on) {
      s.put(166 + SO[cat] + u, i == last);
      if (i == last) break;
    }
  }
  int e1 = 0, g1 = 0;
  for (int i = last; i >= from; i--) {
    if (!l[i]) continue;
    const int v = abs(l[i]) - 1, b = 227 + AO[cat];
    s.put(b + (g1 ? 0 : min(4, 1 + e1)), v > 0);
    if (v > 0) {
      const int cx = b + 5 + min(4 - (cat == 3), g1);
      for (int k = 1; k < min(v, 14); k++) s.put(cx, 1);
      if (v < 14)
        s.put(cx, 0);
      else
        s.golomb(0, v - 14);
      g1++;
    } else
      e1++;
    s.plain(1, l[i] < 0);
  }
}
FI bool skipped(u32 f) { return !(f >> 8 & 1); }
FI bool intra(u32 f) { return f >> 9 & 3; }
FI void mvd(const i16 *m, int x, int y, int &a, int &b) {
  int px_, py_, sx, sy;
  predmv(m, x, y, px_, py_, sx, sy);
  a = m[0] - px_;
  b = m[1] - py_;
}
FI void mvsym(Syms &s, int base, int v, int sum) {
  const int a = abs(v);
  s.put(base + (sum > 2) + (sum > 32), a > 0);
  if (!a) return;
  for (int i = 1; i < min(a, 9); i++) s.put(base + min(2 + i, 6), 1);
  if (a < 9)
    s.put(base + min(2 + a, 6), 0);
  else
    s.golomb(3, a - 9);
  s.plain(1, v < 0);
}
FI void whole(Syms &s, int c0, int c1, int c2, int c3, int c4, int c5, int cb, int cc, int way) {
  s.put(c0, 1);
  s.put(ENDS, 0);
  s.put(c1, cb != 0);
  s.put(c2, cc != 0);
  if (cc) s.put(c3, cc > 1);
  s.put(c4, way >> 1);
  s.put(c5, way & 1);
}
FI void symbols(const Cfg &c, const Job &J, Syms &s, int mb) {
  const int x = mb % MW, y = mb / MW;
  const u64 id = (u64)J.lane * MBS + mb;
  const u32 f = c.inf[id], A = x ? c.inf[id - 1] : NONE, B = y ? c.inf[id - MW] : NONE;
  const int cb = f & 15, cc = f >> 4 & 3, kind = f >> 9 & 3;
  const bool a = !(A >> 31), b = !(B >> 31);
  if (J.type) {
    const int inc = (a && !skipped(A)) + (b && !skipped(B)), cx = J.type >= 2 ? 24 : 11;
    if (skipped(f)) {
      if (inc) {
        s.put(ENDS, 0);
        s.put(cx + inc, 1);
      }
      return;
    }
    s.put(ENDS, 0);
    s.put(cx + inc, 0);
  } else
    s.put(ENDS, 0);
  const i16 *l = c.lev + id * LEV;
  const u8 *z = c.nz + id * 24;
  const i16 *m = mvp(c, J, J.w, 0) + mb * 2;
  if (J.type >= 2) {
    const u32 D = 1u << 13;
    const bool d = f & D;
    s.put(27 + (a && !skipped(A) && !(A & D)) + (b && !skipped(B) && !(B & D)), !d);
    if (!d) {
      const int use = f >> 11 & 3;
      s.put(30, use == 3);
      if (use == 3) {
        s.put(31, 0);
        s.put(32, 0);
        s.put(32, 0);
        s.put(32, 0);
      } else
        s.put(32, use == 2);
      for (int l = 0; l < 2; l++)
        if (use >> l & 1) {
          const i16 *q = l ? mvp(c, J, J.w, 1) + mb * 2 : m;
          int u, v, ax = 0, ay = 0, bx_ = 0, by_ = 0;
          mvd(q, x, y, u, v);
          if (a && !skipped(A) && !(A & D) && A >> (11 + l) & 1) mvd(q - 2, x - 1, y, ax, ay);
          if (b && !skipped(B) && !(B & D) && B >> (11 + l) & 1) mvd(q - 2 * MW, x, y - 1, bx_, by_);
          mvsym(s, 40, u, abs(ax) + abs(bx_));
          mvsym(s, 47, v, abs(ay) + abs(by_));
        }
    }
  } else if (!kind) {
    s.put(14, 0);
    s.put(15, 0);
    s.put(16, 0);
    int u, v, ax = 0, ay = 0, bx_ = 0, by_ = 0;
    mvd(m, x, y, u, v);
    if (a && !skipped(A) && !intra(A)) mvd(m - 2, x - 1, y, ax, ay);
    if (b && !skipped(B) && !intra(B)) mvd(m - 2 * MW, x, y - 1, bx_, by_);
    mvsym(s, 40, u, abs(ax) + abs(bx_));
    mvsym(s, 47, v, abs(ay) + abs(by_));
  } else {
    if (J.type) s.put(14, 1);
    const int way = f >> 11 & 3, colour = f >> 13 & 3;
    if (!J.type) {
      const int inc = (a && (A >> 9 & 3) != 1) + (b && (B >> 9 & 3) != 1);
      if (kind == 1)
        s.put(3 + inc, 0);
      else
        whole(s, 3 + inc, 6, 7, 8, 9, 10, cb, cc, way);
    } else if (kind == 1)
      s.put(17, 0);
    else
      whole(s, 17, 18, 19, 19, 20, 20, cb, cc, way);
    if (kind == 1) {
      const u8 *pm = c.pm + id * 16;
      const bool il = !J.type || intra(A), iu = !J.type || intra(B);
      for (int k = 0; k < 16; k++) {
        int X = bx(k), Y = by(k),
            P = X   ? pm[blk(X - 1, Y)]
                : x ? il ? pm[-16 + blk(3, Y)] : 2
                    : 255,
            Q = Y   ? pm[blk(X, Y - 1)]
                : y ? iu ? pm[-16 * MW + blk(X, 3)] : 2
                    : 255,
            p = P == 255 || Q == 255 ? 2 : min(P, Q), v = pm[k];
        if (v == p)
          s.put(68, 1);
        else {
          v = v < p ? v : v - 1;
          s.put(68, 0);
          s.put(69, v & 1);
          s.put(69, v >> 1 & 1);
          s.put(69, v >> 2);
        }
      }
    }
    const int inc = (a && intra(A) && A >> 13 & 3) + (b && intra(B) && B >> 13 & 3);
    s.put(64 + inc, colour > 0);
    if (colour) {
      s.put(67, colour > 1);
      if (colour > 1) s.put(67, colour > 2);
    }
  }
  if (kind != 2) {
    const int ca = a ? A & 15 : 15, cu = b ? B & 15 : 15;
    auto off = [](int v, int i) { return !(v >> i & 1); };
    s.put(73 + off(ca, 1) + 2 * off(cu, 2), cb & 1);
    s.put(73 + off(cb, 0) + 2 * off(cu, 3), cb >> 1 & 1);
    s.put(73 + off(ca, 3) + 2 * off(cb, 0), cb >> 2 & 1);
    s.put(73 + off(cb, 2) + 2 * off(cb, 1), cb >> 3);
    const int ka = a ? A >> 4 & 3 : 0, ku = b ? B >> 4 & 3 : 0;
    s.put(77 + (ka > 0) + 2 * (ku > 0), cc > 0);
    if (cc) s.put(81 + (ka > 1) + 2 * (ku > 1), cc > 1);
  }
  if (!names(f)) return;
  {
    int d = qpstep(c, J, id, x, y, f), v = d > 0 ? 2 * d - 1 : -2 * d, k = 0;
    if (mb) {
      const u32 p = c.inf[id - 1];
      const int px_ = x ? x - 1 : MW - 1, py_ = x ? y : y - 1;
      k = names(p) && qpstep(c, J, id - 1, px_, py_, p);
    }
    for (; v; v--) {
      s.put(60 + k, 1);
      k = 2 + (k >> 1);
    }
    s.put(60 + k, 0);
  }
  const int none = kind ? 1 : 0;
  auto near4 = [&](int X, int Y) {
    int p = X ? z[blk(X - 1, Y)] != 0 : x ? z[-24 + blk(3, Y)] != 0 : none, q = Y ? z[blk(X, Y - 1)] != 0 : y ? z[-24 * MW + blk(X, 3)] != 0 : none;
    return p + 2 * q;
  };
  if (kind == 2) {
    i16 d[16];
    for (int k = 0; k < 16; k++) d[k] = l[k * 16];
    block(s, d, 0, 16, 0, (a ? A >> 22 & 1 : none) + 2 * (b ? B >> 22 & 1 : none));
  }
  static const __device__ i16 O[16] = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 };
  for (int k = 0; k < 16; k++)
    if (cb >> (k >> 2) & 1) block(s, z[k] ? l + k * 16 : O, kind == 2, 16, kind == 2 ? 1 : 2, near4(bx(k), by(k)));
  if (cc)
    for (int k = 0; k < 2; k++) block(s, l + 384 + k * 4, 0, 4, 3, (a ? A >> (23 + k) & 1 : none) + 2 * (b ? B >> (23 + k) & 1 : none));
  if (cc == 2)
    for (int k = 0; k < 8; k++) {
      const int q = 16 + (k & 4), X = k & 1, Y = k >> 1 & 1;
      const int p = X ? z[q + Y * 2] != 0 : x ? z[-24 + q + Y * 2 + 1] != 0 : none, r = Y ? z[q + X] != 0 : y ? z[-24 * MW + q + 2 + X] != 0 : none;
      block(s, z[16 + k] ? l + (16 + k) * 16 : O, 1, 16, 4, p + 2 * r);
    }
}
KERNEL k_count(Cfg c, int j0, int n) {
  int i = blockIdx.x * blockDim.x + threadIdx.x, j = i / MBS;
  if (j >= n) return;
  const Job &J = c.jobs[j0 + j];
  const u64 id = (u64)J.lane * MBS + i % MBS;
  Syms s = { c.note + id * NOTE, 0, NOTE };
  symbols(c, J, s, i % MBS);
  c.len[id] = s.n;
}
// rows: how many symbols, and how many skipped blocks at their two ends; then where every row begins; then where every block begins
KERNEL k_sum(Cfg c, int j0, int n, u32 *spot) {
  int i = blockIdx.x * blockDim.x + threadIdx.x, j = i / MH;
  if (!i) spot[4 * 128] = 0;
  if (j >= n) return;
  const Job &J = c.jobs[j0 + j];
  const u64 at = (u64)J.lane * MH + i % MH;
  const u16 *l = c.len + at * MW;
  u32 lead = 0, run = 0, sum = 0, any = 0;
  for (int x = 0; x < MW; x++) {
    if (!l[x]) {
      run++;
      continue;
    }
    if (!any) {
      lead = run;
      any = 1;
    } else
      sum += run > 0;
    sum += l[x];
    run = 0;
  }
  u32 *r = c.row + at * 4;
  r[0] = any;
  r[1] = lead;
  r[2] = run;
  r[3] = sum;
}
KERNEL k_spot(Cfg c, int j0, int n, u32 *spot, u32 room) {
  int j = blockIdx.x * blockDim.x + threadIdx.x;
  if (j >= n) return;
  const Job &J = c.jobs[j0 + j];
  u32 *r = c.row + (u64)J.lane * MH * 4;
  u32 pos = 0, run = 0;
  for (int y = 0; y < MH; y++, r += 4) {
    u32 any = r[0], lead = r[1], tail = r[2], sum = r[3];
    r[1] = run;
    r[2] = pos;
    if (!any) {
      run += MW;
      continue;
    }
    pos += (run + lead > 0) + sum;
    run = tail;
  }
  spot[j * 4] = pos + (run > 0);
  spot[j * 4 + 2] = pos;
  spot[j * 4 + 3] = run;
  const u32 all = (pos + 1 + 7) & ~7u, at = atomicAdd(spot + 4 * 128, all);
  spot[j * 4 + 1] = at;
  if (at + all > room) atomicOr(c.cursor + 1, 4u);
}
KERNEL k_list(Cfg c, int j0, int n, const u32 *spot, u16 *syms, u32 room) {
  int g = blockIdx.x, t = threadIdx.x, j = g % n, y = g / n;
  if (y >= MH || spot[4 * 128] > room) return;
  const Job &J = c.jobs[j0 + j];
  const u64 at = (u64)J.lane * MH + y;
  const u32 *r = c.row + at * 4;
  u16 *o = syms + spot[j * 4 + 1];
  if (y == MH - 1 && !t && spot[j * 4 + 3]) o[spot[j * 4 + 2]] = 0xc000 | spot[j * 4 + 3];
  if (!r[0]) return;
  __shared__ u32 w[MW + 28];
  for (int x = t; x < MW; x += 32) w[x] = c.len[at * MW + x];
  __syncthreads();
  if (!t) {
    u32 pos = r[2], run = r[1];
    for (int x = 0; x < MW; x++) {
      const u32 k = w[x];
      w[x] = 0xffffffffu;
      if (!k) {
        run++;
        continue;
      }
      if (run) o[pos++] = 0xc000 | run;
      run = 0;
      w[x] = pos;
      pos += k;
    }
  }
  __syncthreads();
  for (int x = t; x < MW; x += 32)
    if (w[x] != 0xffffffffu) {
      const int k = c.len[at * MW + x];
      if (k <= NOTE) {
        const u16 *q = c.note + (at * MW + x) * NOTE;
        u16 *z = o + w[x];
        for (int i = 0; i < k; i++) z[i] = q[i];
      } else {
        Syms s = { o + w[x], 0, 1 << 30 };
        symbols(c, J, s, y * MW + x);
      }
    }
}
// the lists go to the PC's memory: the packing itself is one long chain per frame, which a processor thread does 20 times faster than a thread of the card
KERNEL k_give(const u32 *spot, const uint4 *syms, u32 room, u32 *spotTo, uint4 *to, const u32 *cursor) {
  u32 i = blockIdx.x * blockDim.x + threadIdx.x;
  if (i < 512)
    spotTo[i] = spot[i];
  else if (i < 516)
    spotTo[i] = i < 513 ? spot[i] : cursor[1];
  const u32 all = min(spot[512], room) + 7 >> 3;
  for (u32 k = i; k < all; k += gridDim.x * blockDim.x) to[k] = syms[k];
}
