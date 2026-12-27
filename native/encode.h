// The encoder's host side: buffers, stream headers, launches, and the finished H.264
#pragma once
#include "gpu.h"
#include "pack.h"
#include <algorithm>
#include <atomic>
#include <thread>
#include <mutex>
#include <condition_variable>
#include <immintrin.h>
struct Job {
  u32 lane, type, d, d0, d1, n, r0, r1, w, file, hlen, span, l0, p0, tier, pad;
  u32 hdr[4];
};
struct Cfg {
  DP src, pl, act, ds, list, count, mv, mt, lev, nz, pm, inf, bits, len, row, cursor, jobs, same, prog, lastq, note;
  int lanes;
  u8 fine[5][5];
  float ease;
  int poor, plain, tune[12];
};
struct Piece {
  int first, n, scene, num = 0, root = 0;
  bool more = false;
}; // scene: number of its scene; more: the scene has several pieces; root: the piece the scene starts with; num: how many frames that others build on come before it in the scene
struct BitW {
  std::vector<u8> b;
  int n = 0;
  void put(int l, u32 v) {
    for (int i = l - 1; i >= 0; i--) {
      if (!(n & 7)) b.push_back(0);
      if (v >> i & 1) b.back() |= 128 >> (n & 7);
      n++;
    }
  }
  void ue(u32 v) {
    v++;
    int k = 0;
    while (v >> (k + 1)) k++;
    put(k, 0);
    put(k + 1, v);
  }
  void se(int v) { ue(v > 0 ? 2 * v - 1 : -2 * v); }
};
struct Encoder {
  static const size_t SRC = 12;
  static inline int W, H, MBS, SP, HP;
  static inline size_t LANE, DSB, SRCB;
  static void sized() {
    W = COLS * 16;
    H = ROWS * 16;
    MBS = TILES;
    SP = W + 64;
    HP = H + 64;
    LANE = 4ull * SP * HP + (size_t)SP * (H / 2 + 32);
    DSB = (size_t)(W / 4 + 32) * (H / 4 + 32);
    SRCB = (size_t)W * H * 3 / 2;
  }
  static const int PB = 8;
  u32 top[2] = {};
  DP syms, spots;
  u16 *symsTo[PB];
  u32 room[PB], *spotsTo[PB];
  std::atomic<int> packedSteps{ 0 }; // the card lists what is to be written, threads of the processor pack it; up to PB steps lie in between
  // Four queues: one draws ahead (blink.cpp), one codes the frames that build on each other, one the frames in between, one lists the symbols. A step leaves what is to be listed in a set of its own; marks[step % 16] tells the queues how far the others are
  static const int SETS = 5;
  struct Set {
    DP lev, nz, pm, inf;
  } set[SETS];
  struct Mark {
    void *coded, *listed;
  } marks[16];
  void *far_, *mid, *listing;
  Gpu &g;
  Cfg c{};
  int lanes;
  size_t outWords;
  std::vector<Piece> P;
  static const int between = 3, lag = 4, delay = 2;
  int roots = 0, rounds = getenv("BLINK_ROUNDS") ? atoi(getenv("BLINK_ROUNDS")) : 1;
  bool firm = getenv("BLINK_FIRM") != 0;
  int calm[8] = {
    1, 1, 2, 2, 2, 2, 2, 2
  }; // calm: how many looks without a change around it make a block stop   // lag: how many steps the drawing has to be ahead
  std::vector<int> at;
  Job *jobs;
  int frames;
  Packer pack;
  static std::vector<Piece> cut(const std::vector<int> &starts, int total, int most) {
    std::vector<Piece> p;
    for (size_t i = 0; i < starts.size(); i++) {
      int a = starts[i], b = i + 1 < starts.size() ? starts[i + 1] : total, k = (b - a + most - 1) / most;
      for (int j = 0; j < k; j++) {
        int u = a + (b - a) * j / k, v = a + (b - a) * (j + 1) / k;
        if (v > u) p.push_back({ u, v - u, (int)i });
      }
    }
    std::stable_sort(p.begin(), p.end(), [](const Piece &a, const Piece &b) { return a.n > b.n; });
    return p;
  } // the longest first: then the pieces still running at any step are the first ones
  Encoder(Gpu &g, const std::vector<Piece> &p, int frames, int qp, int qpi, size_t outMB = 256) : g(g), P(p), frames(frames) {
    auto opt = [](const char *n, double d) {
      const char *e = getenv(n);
      return e ? atof(e) : d;
    };
    if (const char *e = getenv("BLINK_CALM")) {
      rounds = (int)strlen(e);
      for (int i = 0; i < rounds && i < 8; i++) calm[i] = e[i] - 48;
    }
    lanes = c.lanes = (int)P.size();
    {
      const int still = (int)opt("BLINK_STILL", 5), b = (int)opt("BLINK_BQ", 8), m = (int)opt("BLINK_MQ", 6), f = (int)opt("BLINK_FQ", qpi + 4),
                v[5][3] = {
                  { qpi, qpi, qpi }, { qp, qp - still, qp }, { qp + b, qp + b, qp + b }, { qp + m, qp + m - (int)opt("BLINK_MS", 0), qp + m }, { f, f, f }
                };
      for (int i = 0; i < 5; i++)
        for (int k = 0; k < 3; k++) c.fine[i][k < 2 ? k : 3] = std::clamp(v[i][k], 8, 51);
      const int poor = (int)opt("BLINK_PQ", 2);
      for (int i = 0; i < 5; i++) c.fine[i][2] = c.fine[i][0];
      for (int i = 2; i < 4; i++) c.fine[i][2] = std::min<int>(c.fine[i][0], std::clamp(qp + poor, 8, 51));
    }
    c.ease = (float)opt("BLINK_EASE", 1.5);
    c.poor = (int)opt("BLINK_POOR", 768);
    c.plain = (int)opt("BLINK_PLAIN", 1024);
    {
      const int d[12] = { 32, 50, 64, 24, 16, 20, 32, 8, 3, 1200, 2, 400 };
      for (int i = 0; i < 12; i++) c.tune[i] = (int)opt(("BLINK_T" + std::to_string(i)).c_str(), d[i]);
    }
    c.fine[1][2] = std::clamp(qp + (int)opt("BLINK_PP", 0), 8, 51);
    for (int i = 0; i < 5; i++) c.fine[i][4] = std::min<int>(c.fine[i][2], std::clamp(qp + (int)opt("BLINK_SQ", -7), 8, 51));
    size_t L = lanes;
    c.ds = g.mem(16 * L * DSB);
    c.mv = g.mem(14 * L * MBS * 4);
    c.mt = g.mem(L * MBS * 4);
    c.pl = g.mem(5 * L * LANE);
    c.act = g.mem(7 * L * MBS);
    c.list = g.mem(2 * L * MBS * 4);
    c.count = g.mem(4096);
    for (auto &a : set) {
      a.lev = g.mem(L * MBS * 800);
      a.nz = g.mem(L * MBS * 24);
      a.pm = g.mem(L * MBS * 16);
      a.inf = g.mem(L * MBS * 4);
    }
    for (auto &m : marks) {
      cuEventCreate(&m.coded, 2);
      cuEventCreate(&m.listed, 2);
    }
    const bool one = getenv("BLINK_ONE");
    far_ = one ? g.st : g.stream(Gpu::turn(1));
    mid = one ? g.st : g.stream(Gpu::turn(2));
    listing = one ? g.st : g.stream(Gpu::turn(3));
    c.bits = g.mem(L * MBS * 512);
    c.note = g.mem(L * MBS * 512);
    c.len = g.mem(L * MBS * 2);
    c.row = g.mem(L * ROWS * 16);
    {
      const u32 more = Gpu::more(1);
      u32 *s = g.pinned<u32>(520 * PB);
      for (int i = 0; i < PB; i++) {
        room[i] = (i ? 8 * 1048576 + L * 393216 : 8 * 1048576 + L * 1572864) * more;
        spotsTo[i] = s + 520 * i;
      }
    }
    lap("  a first pinned piece");
    syms = g.mem(room[0] * 2ull);
    spots = g.mem(4 * 520);
    {
      const int q[5] = { c.fine[0][3], c.fine[1][3], c.fine[2][3], c.fine[3][3], c.fine[4][3] };
      pack.begins(q);
    }
    outWords = outMB << 18;
    c.cursor = g.mem(16);
    c.prog = g.mem(L * ROWS * 4);
    c.lastq = g.mem(L * ROWS * 4);
    where.resize(frames);
    size.resize(frames);
    c.jobs = g.mem(frames * sizeof(Job));
    jobs = g.pinned<Job>(frames);
    int most = 0;
    for (auto &q : P) most = std::max(most, q.n);
    int n = 0;
    at.push_back(0);
    // step 0: the first frame; then, with three frames in between: 4, 2, 1, 3, 8, 6, 5, 7 ...; what is left at the end of a piece: 3, 2, 1 or 2, 1 or 1
    {
      std::vector<int> o(lanes);
      for (int i = 0; i < lanes; i++) o[i] = i;
      std::sort(o.begin(), o.end(), [&](int a, int b) { return P[a].first < P[b].first; });
      int num = 0;
      for (int i = 0; i < lanes; i++) {
        Piece &p = P[o[i]];
        const bool go = i && P[o[i - 1]].scene == p.scene;
        if (!go) num = 0;
        p.root = go ? P[o[i - 1]].root : o[i];
        p.num = num;
        if (go) P[p.root].more = p.more = true;
        const int r = p.n - 1;
        num += 1 + r / 4 * 2 + (r % 4 > 1 ? 2 : r % 4);
      }
    }
    std::vector<int> turn(lanes);
    for (int i = 0; i < lanes; i++) turn[i] = i;
    std::stable_partition(turn.begin(), turn.end(), [&](int l) { return P[l].root == l; });
    roots = 0;
    for (int l = 0; l < lanes; l++) roots += P[l].root == l; // step 0: first the first pictures of the scenes, then those built from them
    for (int k = 0; k < most; k++) {
      for (int l_ = 0; l_ < lanes; l_++)
        if (const int l = k ? l_ : turn[l_]; k < P[l].n) {
          Job &j = jobs[n++];
          memset(&j, 0, sizeof j);
          const bool go = P[l].root != l;
          j.lane = j.l0 = l;
          j.n = P[l].n;
          j.file = P[l].first + k;
          int num = k, reach = 0;
          if (!k) {
            if (go) {
              j.type = 1;
              j.l0 = P[l].root;
            }
          } else {
            const int a = (k - 1) / 4, q = (k - 1) % 4, z = 4 * a, len = std::min(4, (int)j.n - 1 - z), A = a % 3, B = (a + 1) % 3, M = 3 + (a & 1);
            if (q == 0) {
              j.type = 1;
              j.d = z + len;
              j.d0 = z;
              j.r0 = A;
              j.w = B;
              num = 2 * a + 1;
              reach = a > 0;
            } else if (q == 1) {
              j.type = 3;
              j.d = z + (len == 2 ? 1 : 2);
              j.d0 = z;
              j.d1 = z + len;
              j.r0 = A;
              j.r1 = B;
              j.w = M;
              j.span = len;
              num = 2 * a + 2;
            } else if (q == 2) {
              j.type = 2;
              j.d = z + 1;
              j.d0 = z;
              j.d1 = z + 2;
              j.r0 = A;
              j.r1 = M;
              j.w = 5;
              j.span = 2;
              num = 2 * a + 3;
            } else {
              j.type = 2;
              j.d = z + 3;
              j.d0 = z + 2;
              j.d1 = z + 4;
              j.r0 = M;
              j.r1 = B;
              j.w = 6;
              j.span = 4;
              num = 2 * a + 3;
            }
          }
          static const int T[4] = { 7, 5, 6, 6 };
          j.p0 = j.d0;
          j.tier = !k && go ? 4 : j.type;
          BitW w;
          w.ue(0);
          w.ue(T[j.type]);
          w.ue(0);
          w.put(8, P[l].num + num & 255);
          if (!j.type) w.ue(P[l].scene & 1);
          w.put(8, 2 * (P[l].first - P[P[l].root].first + j.d) & 255);
          if (!j.type)
            w.put(2, 0);
          else if (j.type == 1) {
            w.put(1, 0);
            if (!k) {
              w.put(1, 1);
              w.ue(2);
              w.ue(0);
              w.ue(3);
            } else
              w.put(1, reach);
            if (reach) {
              w.ue(0);
              w.ue(1);
              w.ue(3);
            }
            if (reach && P[l].more) {
              w.put(1, 1);
              if (k == 5 && !go) {
                w.ue(4);
                w.ue(1);
                w.ue(3);
                w.ue(2);
                w.ue(0);
              }
              w.ue(1);
              w.ue(0);
              w.ue(0);
            } else
              w.put(1, 0);
          } else {
            w.put(1, 1);
            w.put(3, 0);
            if (j.type == 3) w.put(1, 0);
          }
          if (j.type) w.ue(0);
          w.se(c.fine[j.tier][3] - 26);
          w.ue(1);
          while (w.n & 7) w.put(1, 1);
          j.hlen = w.n;
          for (size_t i = 0; i < w.b.size(); i++) j.hdr[i >> 2] |= (u32)w.b[i] << (24 - 8 * (i & 3));
        }
      at.push_back(n);
    }
    for (int k = 0; k < most; k++)
      for (int i = at[k]; i < at[k + 1]; i++) stepOf.push_back(k);
    toPack = std::vector<std::atomic<int>>(most);
    // enough for nearly every film is taken at once; for the rest there are only addresses, and memory as soon as a frame comes to lie there
    bodySize = outWords * 4 + frames * 64ull;
    body = (u8 *)VirtualAlloc(0, bodyMost, MEM_RESERVE, PAGE_READWRITE);
    if (!body || !VirtualAlloc(body, bodySize, MEM_COMMIT, PAGE_READWRITE)) die("memory for the finished film");
    ready.resize(at.size());
    for (auto &e : ready) cuEventCreate(&e, 1);
    cuMemcpyHtoD_v2(c.jobs, jobs, frames * sizeof(Job));
    guard();
  }
  // the finished code comes back step by step while the card works on; every frame then lies in body, ready for the file, as length + unit
  std::vector<void *> ready;
  std::atomic<int> issued{ 0 };
  std::thread collector;
  u8 *body = 0;
  size_t bodySize = 0;
  static constexpr size_t bodyMost = 64ull << 30;
  std::vector<int> stepOf;
  FILE *stat = getenv("BLINK_STAT") ? fopen(getenv("BLINK_STAT"), "w") : 0; // BLINK_STAT=<file>: what the bits of every frame are spent on
  std::vector<u64> where;
  std::vector<u32> size;
  std::atomic<size_t> filled{ 0 };
  std::vector<std::thread> crew;
  std::atomic<int> nextFrame{ 0 }, ready_{ 0 }, over{ 0 };
  std::atomic<u32> lack{ 0 };  // so many times the usual room is needed for the symbols of one step
  std::vector<std::atomic<int>> toPack;
  std::mutex pm;
  std::condition_variable pcv;
  // the room for the lists of step i; made one after the other while the first frames are being drawn
  std::atomic<int> lists{ 0 };
  void list(int i) {
    symsTo[i] = g.pinned<u16>(room[i]);
    lists.store(i + 1, std::memory_order_release);
  }
  void one(int i, std::vector<u32> &w) {
    const int k = stepOf[i];
    const u32 *spot = spotsTo[k % PB], *t = spot + (i - at[k]) * 4;
    const Job &j = jobs[i];
    const size_t n = pack.frame(j.hdr, j.hlen, j.tier, j.type >= 2, symsTo[k % PB] + t[1], t[0], w);
    if (stat) {
      double c[12] = {};
      int m[12] = {};
      pack.spent(j.tier, j.type >= 2, symsTo[k % PB] + t[1], t[0], c, m);
      std::lock_guard<std::mutex> l(pm);
      fprintf(stat, "%d %d %d %d", P[j.lane].first + j.d, j.type, j.tier, (int)n);
      for (int i = 0; i < 11; i++) fprintf(stat, " %.0f:%d", c[i] / 8, m[i]);
      fprintf(stat, "\n");
    }
    const size_t from = filled.fetch_add(n + n / 2 + 64);
    if (const size_t to = from + n + n / 2 + 64; to > bodySize && (to > bodyMost || !VirtualAlloc(body + from, to - from, MEM_COMMIT, PAGE_READWRITE)))
      die("there is not enough memory for a film this big");
    u8 *a = body + from, *o;
    a[4] = j.type == 2 ? 0x01 : j.type == 3 ? 0x41 : j.type ? 0x61 : 0x65;
    o = Packer::escape(a + 5, w.data(), n);
    const u32 z = (u32)(o - a);
    where[j.file] = from;
    size[j.file] = z;
    const u32 v = _byteswap_ulong(z - 4);
    memcpy(a, &v, 4);
    if (--toPack[k] == 0) done(k);
  }
  void done(int) {
    int k = packedSteps.load();
    while (k < nsteps() && toPack[k].load() == 0 && packedSteps.compare_exchange_strong(k, k + 1)) k++;
  }
  void work() {
    std::vector<u32> w;
    for (;;) {
      int i = nextFrame.load();
      if (i >= frames) return;
      if (i >= ready_.load(std::memory_order_acquire)) {
        std::unique_lock<std::mutex> l(pm);
        pcv.wait(l, [&] { return nextFrame.load() < ready_.load() || nextFrame.load() >= frames || over; });
        if (over) return;
        continue;
      }
      if (nextFrame.compare_exchange_strong(i, i + 1)) {
        one(i, w);
        if (i + 1 == frames) {
          std::lock_guard<std::mutex> l(pm);
          pcv.notify_all();
        }
      }
    }
  }
  // a run that gets nowhere for 20 seconds ends itself: a stuck launch would hold the whole card. watched: 0 nothing to watch, else it counts on with every finished step
  std::atomic<int> watched{ 0 };
  void guard() {
    std::thread([this] {
      int was = 0, still = 0;
      for (;;) {
        Sleep(1000);
        const int w = watched;
        still = w && w == was ? still + 1 : 0;
        was = w;
        if (still >= 20) {
          fprintf(stderr, "FAILED: the card has been stuck for 20 seconds\n");
          fflush(stderr);
          TerminateProcess(GetCurrentProcess(), 3);
        }
      }
    }).detach();
  }
  void collect() {
    if (!getenv("BLINK_MEEK")) SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
    cuCtxSetCurrent(g.ctx);
    watched = 1;
    for (int k = 0; k < nsteps(); k++) {
      watched++;
      while (issued.load(std::memory_order_acquire) <= k) {
        if (issued < 0) {
          std::lock_guard<std::mutex> l(pm);
          over = 1;
          pcv.notify_all();
          return;
        }
        Sleep(0);
      }
      int e = cuEventSynchronize(ready[k]);
      if (e) die("a kernel failed", e);
      const u32 *spot = spotsTo[k % PB];
      if (spot[513] & 2) die("the card was too slow: another program probably holds most of its memory. Try again later, or with fewer pieces at once: --most 400");
      top[k ? 1 : 0] = std::max(top[k ? 1 : 0], spot[512]);
      if (spot[512] > room[k % PB]) { // nothing was written, but how much there is is known: the film is begun again with that much room
        std::lock_guard<std::mutex> l(pm);
        lack = (u32)((spot[512] + (room[k % PB] / Gpu::more(1)) - 1ull) / (room[k % PB] / Gpu::more(1)));
        over = 1;
        pcv.notify_all();
        watched = 0;
        return;
      }
      {
        std::lock_guard<std::mutex> l(pm);
        ready_ = at[k + 1];
      }
      pcv.notify_all();
    }
    watched = 0;
  }
  // the file is opened and its memory made ready while the card still draws; the end only copies and cuts it to length
  struct Sheet {
    std::string path;
    HANDLE h = INVALID_HANDLE_VALUE, m = 0;
    u8 *q = 0;
    u64 room = 0;
    std::thread t;
  } sheet;
  static bool stays(HANDLE h) {
    FILE_DISPOSITION_INFO_EX i = { FILE_DISPOSITION_FLAG_ON_CLOSE | FILE_DISPOSITION_FLAG_DO_NOT_DELETE };
    return SetFileInformationByHandle(h, FileDispositionInfoEx, &i, sizeof i);
  }
  void lay(const char *path) {
    drop();
    sheet.path = path;
    sheet.t = std::thread([this] {
      Sheet &s = sheet;
      // until the film is whole, its file goes away with the program, however that ends. Where a disk cannot take this back, it is an ordinary file
      s.h = CreateFileA(s.path.c_str(), GENERIC_READ | GENERIC_WRITE | DELETE, 0, 0, CREATE_ALWAYS, FILE_FLAG_DELETE_ON_CLOSE, 0);
      // (the mark can be taken off only once: the first file is there to ask the disk, the second one to write in)
      const bool asked = s.h != INVALID_HANDLE_VALUE && stays(s.h);
      if (s.h != INVALID_HANDLE_VALUE) CloseHandle(s.h);
      s.h = CreateFileA(s.path.c_str(), GENERIC_READ | GENERIC_WRITE | DELETE, 0, 0, CREATE_ALWAYS, asked ? FILE_FLAG_DELETE_ON_CLOSE : 0, 0);
      if (s.h == INVALID_HANDLE_VALUE) return;
      s.room = 65536 + frames * 6144ull;
      s.m = CreateFileMappingA(s.h, 0, PAGE_READWRITE, (DWORD)(s.room >> 32), (DWORD)s.room, 0);
      s.q = s.m ? (u8 *)MapViewOfFile(s.m, FILE_MAP_WRITE, 0, 0, s.room) : 0;
      if (s.q)
        for (u64 i = 0; i < s.room; i += 4096) ((volatile u8 *)s.q)[i] = 0;
    });
  }
  void drop(u64 length = 0) {
    Sheet &s = sheet;
    if (s.t.joinable()) s.t.join();
    if (s.q) UnmapViewOfFile(s.q);
    if (s.m) CloseHandle(s.m);
    if (s.h != INVALID_HANDLE_VALUE) {
      if (length) {
        LARGE_INTEGER z;
        z.QuadPart = (LONGLONG)length;
        SetFilePointerEx(s.h, z, 0, FILE_BEGIN);
        SetEndOfFile(s.h);
        stays(s.h);
      }
      CloseHandle(s.h);
    }
    s.q = 0;
    s.m = 0;
    s.h = INVALID_HANDLE_VALUE;
    s.room = 0;
  }
  // the file: what stands in front, then every frame in its order; weave = pairs (frame, bytes): so many bytes of the sound go before that frame
  bool save(const char *path, const void *head, size_t nh, const u8 *sound, size_t ns, const int *weave, size_t pairs) {
    std::vector<u64> to(frames + 1);
    to[0] = nh;
    std::vector<u64> song(pairs);
    u64 heard = 0;
    size_t k = 0;
    for (int f = 0; f < frames; f++) {
      if (k < pairs && weave[2 * k] == f) {
        song[k] = to[f];
        to[f] += weave[2 * k + 1];
        heard += weave[2 * k++ + 1];
      }
      to[f + 1] = to[f] + size[f];
    }
    if (k != pairs || heard != ns) return false;
    u64 all = to[frames];
    if (sheet.t.joinable()) sheet.t.join();
    const bool laid = sheet.q && sheet.path == path && all <= sheet.room;
    if (!laid) drop();
    HANDLE h = laid ? sheet.h : CreateFileA(path, GENERIC_READ | GENERIC_WRITE, 0, 0, CREATE_ALWAYS, 0, 0);
    if (h == INVALID_HANDLE_VALUE) return false;
    HANDLE m = laid ? sheet.m : CreateFileMappingA(h, 0, PAGE_READWRITE, (DWORD)(all >> 32), (DWORD)all, 0);
    u8 *q = laid ? sheet.q : m ? (u8 *)MapViewOfFile(m, FILE_MAP_WRITE, 0, 0, all) : 0;
    if (!q) {
      if (m) CloseHandle(m);
      CloseHandle(h);
      return false;
    }
    memcpy(q, head, nh);
    for (size_t i = 0, from = 0; i < pairs; from += weave[2 * i++ + 1]) memcpy(q + song[i], sound + from, weave[2 * i + 1]);
    const int T = 8;
    std::vector<std::thread> v;
    int f = 0;
    for (int t = 0; t < T; t++) {
      int a = f;
      u64 stop = nh + (to[frames] - nh) * (t + 1) / T;
      while (f < frames && (to[f] < stop || t == T - 1)) f++;
      v.emplace_back([this, a, b = f, q, &to] {
        for (int i = a; i < b; i++) memcpy(q + to[i], body + where[i], size[i]);
      });
    }
    for (auto &x : v) x.join();
    if (laid) {
      drop(all);
      return true;
    }
    UnmapViewOfFile(q);
    CloseHandle(m);
    CloseHandle(h);
    return true;
  }
  int nsteps() { return (int)at.size() - 1; }
  void begin() {
    issued = 0;
    filled = 0;
    nextFrame = 0;
    ready_ = 0;
    over = 0;
    packedSteps = 0;
    for (int k = 0; k < nsteps(); k++) toPack[k] = at[k + 1] - at[k];
    static const int T = getenv("BLINK_PACK") ? atoi(getenv("BLINK_PACK")) : 6;
    for (int i = 0; i < T; i++) crew.emplace_back([this] { work(); });
    collector = std::thread([this] { collect(); });
    cuMemsetD8Async(c.cursor, 0, 16, g.st);
    cuMemsetD8Async(c.count, 0, 4096, g.st);
    cuMemsetD8Async(c.prog, 0, lanes * 480ull, g.st);
  }
  void wait(void *q, void *mark) {
    if (far_ != mid) cuStreamWaitEvent(q, mark, 0);
  }
  void afterStep(void *q, int k) {
    const int p = k ? k - (k - 1) % 4 : 0;
    wait(q, marks[p % 16].coded);
    if (k > 1) wait(q, marks[(p < k ? k : k - 1) % 16].coded);
  } // q goes on when everything up to step k is coded
  void alike(int k) {
    if (k && !getenv("BLINK_NOSAME")) g.run("k_same", (u64)(at[k + 1] - at[k]) * MBS * 32, 256, c, k, at[k + 1] - at[k], 0);
  }
  void step(int k) {
    const int j = at[k], n = at[k + 1] - j, b = k % PB, type = jobs[j].type, q = k ? (k - 1) % 4 : 0;
    const u64 N = n, M = N * MBS * 32;
    Set &a = set[q ? q - 1 : 3 + ((k + 3) / 4 & 1)];
    Cfg c = this->c;
    c.lev = a.lev;
    c.nz = a.nz;
    c.pm = a.pm;
    c.inf = a.inf;
    g.st = q ? mid : far_;
    if (!q) {
      if (k >= 5) wait(far_, marks[(k - 5) % 16].listed);
    } else {
      c.list += (u64)lanes * MBS * 4;
      if (q == 1) wait(mid, marks[(k - 1) % 16].coded);
      if (k > 4) wait(mid, marks[(k - 4) % 16].listed);
    }
    g.mark(q ? "mid" : "far", k);
    g.run("k_small", N * DSB, 256, c, j, n);
    auto whole = [&](int j, int n, bool all) {
      const u64 N = n;
      g.run("k_pad", N * (2 * 32 * (SP / 4) + H * 16 + 32 * (SP / 4) + H / 2 * 16), 256, c, j, n);
      g.run("k_half", N * (SP / 16) * (HP / 16) * 32, 256, c, j, n, (int)all);
    };
    auto onward = [&](int j, int n, int i) {
      const u64 N = n, M = N * MBS * 32;
      g.run("k_static", M, 256, c, j, n, i);
      g.run("k_motion", M, 256, c, j, i);
      for (int q = 0; q < rounds * (firm ? 4 : 1); q++) g.run("k_smooth", M, 256, c, j, i, firm ? q & 3 : -calm[q]);
      g.run("k_choose", M, 256, c, j, i);
      g.run("k_code", M, 256, c, j, i);
      g.run("k_keep", M, 256, c, j, n);
      g.run("k_intra", N * ROWS * 64, 64, c, j, n, k);
      whole(j, n, false);
    };
    if (!k) {
      const u64 I = roots;
      g.run("k_modes", I * MBS * 32, 256, c, j, roots);
      g.run("k_intra", I * ROWS * 64, 64, c, j, roots, k);
      whole(j, roots, true);
      if (n > roots) {
        const int r = n - roots;
        g.run("k_same", (u64)r * MBS * 32, 256, c, 0, r, j + roots);
        onward(j + roots, r, 1001);
      }
    } else if (type >= 2) {
      g.run("k_static", M, 256, c, j, n, k);
      g.run("k_motion2", M, 256, c, j, k);
      for (int q = 0; q < (type == 2 ? std::min(rounds, c.tune[10]) : rounds) * (firm ? 4 : 1); q++)
        g.run("k_smooth2", M, 256, c, j, k, firm ? q & 3 : -calm[q]);
      g.run("k_code2", M, 256, c, j, k);
      if (type == 3) {
        g.run("k_keep2", M, 256, c, j, n);
        whole(j, n, true);
      }
    } else
      onward(j, n, k);
    if (k >= PB)
      while (packedSteps.load(std::memory_order_acquire) <= k - PB) Sleep(0); // the lists of that step are still being packed
    while (lists.load(std::memory_order_acquire) <= std::min(b, k)) Sleep(0);
    g.mark("coded", k);
    cuEventRecord(marks[k % 16].coded, g.st);
    g.st = listing;
    wait(listing, marks[k % 16].coded);
    g.mark("list", k);
    g.run("k_last", N * ROWS * 32, 32, c, j, n);
    g.run("k_count", N * MBS, 256, c, j, n);
    g.run("k_sum", N * ROWS, ROWS, c, j, n, spots);
    g.run("k_spot", N, 32, c, j, n, spots, room[b]);
    g.run("k_list", N * ROWS * 32, 32, c, j, n, spots, syms, room[b]);
    g.run("k_give", 16384, 256, spots, syms, room[b], (DP)spotsTo[b], (DP)symsTo[b], c.cursor);
    g.mark("listed", k);
    cuEventRecord(ready[k], g.st);
    cuEventRecord(marks[k % 16].listed, listing);
    issued.store(k + 1, std::memory_order_release);
  }
  std::vector<u8> head(bool pps) {
    BitW w;
    if (!pps) {
      w.put(8, 0x67);
      w.put(8, 100);
      w.put(8, 0);
      w.put(8, 42);
      w.ue(0);
      w.ue(1);
      w.ue(0);
      w.ue(0);
      w.put(2, 0);
      w.ue(4);
      w.ue(0);
      w.ue(4);
      w.ue(between + 1);
      w.put(1, 0);
      w.ue(COLS - 1);
      w.ue(ROWS - 1);
      w.put(1, 1);
      w.put(1, 1);
      {
        const int r = (W - PICW) / 2, b = (H - PICH) / 2;
        w.put(1, r || b);
        if (r || b) {
          w.ue(0);
          w.ue(r);
          w.ue(0);
          w.ue(b);
        }
      }
      w.put(1, 1);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 1);
      w.put(3, 5);
      w.put(1, 0);
      w.put(1, 1);
      w.put(8, 1);
      w.put(8, 1);
      w.put(8, 1);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 1);
      w.put(1, 1);
      w.ue(0);
      w.ue(0);
      w.ue(10);
      w.ue(10);
      w.ue(delay);
      w.ue(1 + between);
      w.put(1, 1);
    } else {
      w.put(8, 0x68);
      w.ue(0);
      w.ue(0);
      w.put(1, 1);
      w.put(1, 0);
      w.ue(0);
      w.ue(0);
      w.ue(0);
      w.put(1, 0);
      w.put(2, 0);
      w.se(0);
      w.se(0);
      w.se(-c.tune[8]);
      w.put(1, 1);
      w.put(1, 0);
      w.put(1, 0);
      w.put(1, 1);
    }
    return esc(w.b.data(), w.b.size());
  }
  static std::vector<u8> esc(const u8 *s, size_t n) {
    std::vector<u8> o;
    o.reserve(n + n / 64 + 8);
    int z = 0;
    for (size_t i = 0; i < n; i++) {
      if (z >= 2 && s[i] <= 3) {
        o.push_back(3);
        z = 0;
      }
      o.push_back(s[i]);
      z = s[i] ? 0 : z + 1;
    }
    return o;
  }
  void finish() {
    collector.join();
    for (auto &t : crew) t.join();
    crew.clear();
    if (stat) fflush(stat);
  }
};
