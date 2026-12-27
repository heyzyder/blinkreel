// own.node: the whole way from a film's drawings to its video, inside one Node process.
// Script workers call next() for a frame number, run the film's code for it and hand the numbers over with put(); one thread here feeds the card.
// Frames come in this order: the first frame of every piece of the film, then the second of every piece, and so on: the encoder codes all pieces side by side.
#include "raster.h"
#include "encode.h"
#include <thread>
#include <mutex>
#include <condition_variable>
#include <unordered_map>
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_cbi__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
#define API(name, ...)                  \
  typedef int (*F_##name)(__VA_ARGS__); \
  static F_##name p_##name;
API(napi_create_function, napi_env, const char *, size_t, napi_callback, void *, napi_value *)
API(napi_set_named_property, napi_env, napi_value, const char *, napi_value)
    API(napi_get_cb_info, napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **)
        API(napi_get_value_int32, napi_env, napi_value, int32_t *)
            API(napi_get_typedarray_info, napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *)
                API(napi_get_value_string_utf8, napi_env, napi_value, char *, size_t, size_t *) API(napi_create_int32, napi_env, int32_t, napi_value *)
                    API(napi_create_string_utf8, napi_env, const char *, size_t, napi_value *) API(napi_get_undefined, napi_env, napi_value *)
                        API(napi_create_buffer_copy, napi_env, size_t, const void *, void **, napi_value *) API(napi_create_object, napi_env, napi_value *)
                            API(napi_create_double, napi_env, double, napi_value *) static const std::vector<std::string> KERNELS = { "raster.cu", "enc.cu" };
struct Engine {
  // the first of four queues on the card draws ahead; the encoder has the others
  static const int RING = 12, SRC = Encoder::SRC;
  Gpu g;
  Raster *R = 0;
  Encoder *E = 0;
  Batch ring[RING];
  void *ev[RING], *drawing;
  int frames = 0, steps = 0, lanes = 0;
  std::vector<int> order, batchOf, posOf;
  std::atomic<int> nextIdx{ 0 };
  std::vector<std::atomic<int>> left;
  int freed = 0;
  std::string bad;
  std::mutex m;
  std::condition_variable cv;
  std::thread th;
  double t0 = 0, waitMs = 0, cardMs = 0, endMs = 0;
  std::unordered_map<u64, int> pics;
  std::vector<int> laneOf;
  std::unique_ptr<Sig[]> sigs;
  // the driver takes 0.12 s to wake up: it begins with the program, while the script threads are still being made
  std::thread early;
  static void sized(int w, int h) {
    PICW = w;
    PICH = h;
    COLS = (w + 15) / 16;
    ROWS = (h + 15) / 16;
    TILES = COLS * ROWS;
    Encoder::sized();
  }
  // w, h: the size the film will probably have; if it turns out to be another one, its code is loaded after all
  void ahead(const std::string &dir, const std::string &rtc, int w, int h) {
    if (early.joinable()) {
      if (w == PICW && h == PICH) return;
      early.join();
      sized(w, h);
      early = std::thread([this, dir, rtc] {
        cuCtxSetCurrent(g.ctx);
        g.load(dir, KERNELS, rtc, PICW, PICH);
      });
      return;
    }
    sized(w, h);
    early = std::thread([this, dir, rtc] {
      lap("");
      g.open();
      lap("workspace");
      g.load(dir, KERNELS, rtc, PICW, PICH);
    });
  }
  // pictures the script threads brought; the thread that feeds the card takes them over
  struct Late {
    int w, h;
    std::vector<u8> px;
  };
  std::vector<Late> late;
  void take() {
    std::vector<Late> v;
    {
      std::lock_guard<std::mutex> l(m);
      v.swap(late);
    }
    for (auto &p : v) R->image(p.w, p.h, p.px.data());
  }
  // "room a,b": the film can be drawn, but has to be begun again with BLINK_ROOM=a,b
  static std::string wants(u32 drawings, u32 symbols) {
    return std::max(drawings, symbols) > 64 ? "there is too much fine detail in it at one moment" : "room " + std::to_string(drawings) + "," + std::to_string(symbols);
  }
  void fail(const std::string &s) {
    std::lock_guard<std::mutex> l(m);
    if (bad.empty()) bad = s;
    cv.notify_all();
  }
  // The script threads need little to begin: the order of the frames and blocks of memory to write drawings into. The rest of the card's set-up goes on beside them; it is ready before the first drawings are.
  std::vector<int> from;
  bool made = false;
  std::thread maker;
  static double need(int lanes) { return 9e8 + lanes * (4e7 + 1.7e8 * TILES / 8160); } // bytes of card memory, measured
  void open(const std::string &dir, const std::string &rtc, int n, const std::vector<int> &starts, int most, int qp, int qpi, int w, int h) {
    ahead(dir, rtc, w, h);
    frames = n;
    // the more pieces are coded side by side the faster, but every one of them takes memory; if the card has not enough left, they become fewer and longer
    while (!g.awake) Sleep(0);
    std::vector<Piece> P = Encoder::cut(starts, n, most);
    while (P.size() > 1 && need((int)P.size()) > g.room * .9 && most < n) P = Encoder::cut(starts, n, most = most * 5 / 4);
    lanes = (int)P.size();
    steps = 0;
    for (auto &p : P) steps = std::max(steps, p.n);
    order.resize(n);
    batchOf.resize(n);
    posOf.resize(n);
    laneOf.resize(n);
    sigs.reset(new Sig[16 * lanes]);
    left = std::vector<std::atomic<int>>(steps);
    int i = 0;
    from.push_back(0);
    for (int k = 0; k < steps; k++) {
      for (int l = 0; l < lanes && k < P[l].n; l++, i++) {
        const int f = P[l].first + k;
        order[i] = f;
        batchOf[f] = k;
        posOf[f] = laneOf[f] = l;
      }
      from.push_back(i);
    }
    R = new Raster(g, false);
    R->s.direct = !getenv("BLINK_NV12");
    maker = std::thread([this, P, qp, qpi] {
      early.join();
      cuCtxSetCurrent(g.ctx);
      lap("driver and kernels");
      const size_t room = (2000000 + lanes * 1250000ull) * Gpu::more(0);
      auto block = [&](int i) {
        R->open(ring[i], lanes, room);
        {
          std::lock_guard<std::mutex> l(m);
          rings = i + 1;
        }
        cv.notify_all();
      };
      for (int i = 0; i < 3; i++) block(i);
      lap("the first blocks");
      R->setup();
      lap("drawing memory");
      Encoder *c = new Encoder(g, P, frames, qp, qpi);
      lap("coding memory");
      c->c.src = g.mem((u64)SRC * lanes * Encoder::SRCB);
      c->c.same = R->s.same = g.mem((u64)SRC * lanes * TILES);
      R->s.side = g.mem((u64)lanes * TILES * 64);
      R->homes(lanes);
      drawing = g.st = getenv("BLINK_ONE") ? g.st : g.stream(Gpu::turn(0));
      for (auto &e : ev) cuEventCreate(&e, 0);
      c->list(0);
      lap("queues and card memory");
      {
        std::lock_guard<std::mutex> l(m);
        E = c;
        made = true;
      }
      cv.notify_all();
      for (int i = 1; i < RING; i++) {
        if (i > 2) block(i);
        if (i < Encoder::PB) c->list(i);
      }
      lap("room for drawings and lists");
      if (getenv("BLINK_LAPS")) printf("  %d pieces, %.0f MB of card memory taken, %.0f MB were free\n", lanes, g.taken / 1e6, g.room / 1e6);
    });
  }
  std::string out;
  int rings = 0; // so many of the blocks for drawings exist already: the rest is made while the first frames are being drawn
  // the notes about a frame; those of the frame before it, if they are ready
  Sig *sig(int f) { return &sigs[(u64)(batchOf[f] % 16) * lanes + laneOf[f]]; }
  const Sig *before(int f) {
    if (!batchOf[f] || getenv("BLINK_ALL")) return 0;
    Sig *s = &sigs[(u64)((batchOf[f] - 1) % 16) * lanes + laneOf[f]];
    return s->frame.load(std::memory_order_acquire) == f - 1 ? s : 0;
  }
  void begin() {
    for (int i = 0; i < 16 * lanes; i++) sigs[i].frame = -1;
    g.timed = getenv("BLINK_TIMED") != 0;
    g.again();
    replay = !tape.empty();
    nextIdx = replay ? frames : 0;
    freed = 0;
    waitMs = cardMs = 0;
    shown = drawn = 0;
    for (int k = 0; k < steps; k++) left[k] = replay ? 0 : from[k + 1] - from[k];
    for (int i = 0; i < RING && i < steps; i++) R->reset(ring[i], from[i + 1] - from[i]);
    t0 = now();
    th = std::thread([this] { loop(); });
  }
  // BLINK_TAPE=1: the first run is recorded and later runs only replay it, to time the card alone
  std::vector<std::unique_ptr<Batch>> tape;
  bool replay = false;
  void record(const Batch &b) {
    auto t = std::make_unique<Batch>();
    t->n = b.n;
    t->f = b.f;
    t->used = b.used.load();
    t->host = g.pinned<u8>(t->used);
    memcpy(t->host, b.host, t->used);
    tape.push_back(std::move(t));
  }
  const bool says = getenv("BLINK_WAIT") != 0; // BLINK_WAIT=1: says where the card had to wait for drawings
  void loop() {
    if (!getenv("BLINK_MEEK")) SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST); /* one thread feeds the whole card */
    {
      std::unique_lock<std::mutex> l(m);
      cv.wait(l, [&] { return made; });
    }
    cuCtxSetCurrent(g.ctx);
    if (out.size()) E->lay(out.c_str());
    g.st = E->far_;
    E->begin();
    if (steps > 1000) die("too many steps");
    for (int k = 0; k < steps; k++) {
      {
        double a = now();
        std::unique_lock<std::mutex> l(m);
        cv.wait(l, [&] { return left[k] == 0 || !bad.empty(); });
        if (E->lack && bad.empty()) {
          bad = wants(Gpu::more(0), E->lack);
          cv.notify_all();
        }
        if (!bad.empty()) {
          E->issued = -1;
          E->finish();
          return;
        }
        waitMs += now() - a;
        if (says && now() - a > .5) printf("step %d (%d frames) waited %.1f at %.1f\n", k, E->at[k + 1] - E->at[k], now() - a, now() - t0);
      }
      Batch &r = ring[k % RING];
      if (getenv("BLINK_TAPE") && !replay) record(r);
      if (replay) tape[k]->dev = r.dev;
      Batch &b = replay ? *tape[k] : r;
      topDraw = std::max<size_t>(topDraw, b.used);
      g.st = drawing;
      if (const int need = k - SRC + E->delay; need >= 0) E->afterStep(g.st, need); // the last step that uses the frame whose place this one takes
      take();
      g.mark("draw", k);
      R->draw(b, E->c.src, k % SRC * lanes);
      E->alike(k);
      g.mark("drawn", k);
      cuEventRecord(ev[k % RING], g.st);
      if (getenv("BLINK_RAW")) raw(k);
      if (getenv("BLINK_SUM")) sum(k);
      cuStreamWaitEvent(E->far_, ev[k % RING], 0);
      auto code = [&](int i) { E->step(i); };
      const int L = E->lag;
      if (k >= L) code(k - L);
      if (k == steps - 1)
        for (int i = std::max(0, k - L + 1); i <= k; i++) code(i);
      if (k >= 1) {
        double a = now();
        int e = cuEventSynchronize(ev[(k - 1) % RING]);
        if (e) die("a kernel failed", e);
        cardMs += now() - a;
        if (k - 1 + RING < steps) R->reset(ring[(k - 1) % RING], E->at[k + RING] - E->at[k - 1 + RING]);
        {
          std::lock_guard<std::mutex> l(m);
          freed = k;
        }
        cv.notify_all();
      }
    }
    double a = now();
    E->finish();
    endMs = now() - a;
    if (E->lack) fail(wants(Gpu::more(0), E->lack));
    if (getenv("BLINK_ROOMS"))
      printf("ROOMS lanes %d steps %d drawings %.2f MB of %.0f, symbols %.2f M and %.2f M\n", lanes, steps, topDraw / 1e6, ring[0].cap / 1e6, E->top[0] / 1e6,
             E->top[1] / 1e6);
    g.timeline();
  }
  size_t topDraw = 0;
  // BLINK_RAW=<file>: the finished drawings themselves (nv12, the width of the film, whole blocks high), to judge the coding by; BLINK_SUM=<file>: only a fingerprint of every one, to compare two ways of drawing
  void sum(int k) {
    static std::vector<u64> all(frames);
    cuEventSynchronize(ev[k % RING]);
    std::vector<u8> a(Encoder::SRCB);
    for (int l = 0; l < from[k + 1] - from[k]; l++) {
      cuMemcpyDtoH_v2(a.data(), E->c.src + (u64)(k % SRC * lanes + l) * Encoder::SRCB, a.size());
      u64 h = 1469598103934665603ull;
      for (int y = 0; y < Encoder::H * 3 / 2; y++)
        for (int x = 0; x < PICW - 7; x += 8) h = (h ^ *(const u64 *)&a[(size_t)y * Encoder::W + x]) * 1099511628211ull, h ^= h >> 29;
      all[order[from[k] + l]] = h;
    }
    if (k == steps - 1) {
      FILE *f = fopen(getenv("BLINK_SUM"), "w");
      for (int i = 0; i < frames; i++) fprintf(f, "%d %016llx\n", i, (unsigned long long)all[i]);
      fclose(f);
    }
  }
  void raw(int k) {
    static HANDLE h = CreateFileA(getenv("BLINK_RAW"), GENERIC_WRITE, 0, 0, CREATE_ALWAYS, 0, 0);
    cuEventSynchronize(ev[k % RING]);
    const size_t F = (size_t)PICW * (Encoder::H * 3 / 2);
    std::vector<u8> a(Encoder::SRCB), b(F);
    for (int l = 0; l < E->at[k + 1] - E->at[k]; l++) {
      cuMemcpyDtoH_v2(a.data(), E->c.src + (u64)(k % SRC * lanes + l) * Encoder::SRCB, a.size());
      for (int y = 0; y < Encoder::H * 3 / 2; y++) memcpy(&b[(size_t)y * PICW], &a[(size_t)y * Encoder::W], PICW);
      LARGE_INTEGER p;
      p.QuadPart = (LONGLONG)(order[E->at[k] + l] * F);
      SetFilePointerEx(h, p, 0, FILE_BEGIN);
      DWORD n;
      WriteFile(h, b.data(), (DWORD)F, &n, 0);
    }
  }
  void rest() {
    kept = R->store.masks;
    soft = R->store.tiles;
    R->store.clear();
  }
  u32 kept = 0, soft = 0;
  std::atomic<u64> shown{ 0 }, drawn{ 0 };
  int next() {
    int i = nextIdx++;
    if (i >= frames) return -1;
    int f = order[i], k = batchOf[f];
    std::unique_lock<std::mutex> l(m);
    cv.wait(l, [&] { return k < freed + RING && (k >= RING || k < rings) || !bad.empty(); });
    return bad.empty() ? f : -1;
  }
};
static Engine *E = 0;
static bool g_last() {
  static int n = 0;
  const char *v = getenv("BLINK_TIMED");
  return v && ++n == atoi(v);
}
static thread_local Geom *geo = 0;
static thread_local std::vector<int> mine;
static size_t args(napi_env e, napi_callback_info in, napi_value *v, size_t n) {
  p_napi_get_cb_info(e, in, &n, v, 0, 0);
  return n;
}
static int num(napi_env e, napi_value v) {
  int32_t x = 0;
  p_napi_get_value_int32(e, v, &x);
  return x;
}
static std::string str(napi_env e, napi_value v) {
  char b[1024];
  size_t n = 0;
  p_napi_get_value_string_utf8(e, v, b, sizeof b, &n);
  return std::string(b, n);
}
template <class T> static T *arr(napi_env e, napi_value v, size_t *len = 0) {
  void *p = 0;
  size_t n = 0;
  p_napi_get_typedarray_info(e, v, 0, &n, &p, 0, 0);
  if (len) *len = n;
  return (T *)p;
}
static napi_value none(napi_env e) {
  napi_value u;
  p_napi_get_undefined(e, &u);
  return u;
}
static napi_value say(napi_env e, const std::string &s) {
  napi_value u;
  p_napi_create_string_utf8(e, s.c_str(), s.size(), &u);
  return u;
}
static napi_value Open(napi_env e, napi_callback_info in) {
  napi_value v[9];
  args(e, in, v, 9);
  size_t n;
  int *s = arr<int>(e, v[3], &n);
  const int w = num(e, v[7]), h = num(e, v[8]);
  if (!E) E = new Engine();
  E->open(str(e, v[0]), str(e, v[1]), num(e, v[2]), std::vector<int>(s, s + n), num(e, v[4]), num(e, v[5]), num(e, v[6]), w, h);
  return none(e);
}
static napi_value Ahead(napi_env e, napi_callback_info in) {
  napi_value v[4];
  args(e, in, v, 4);
  E = new Engine();
  E->ahead(str(e, v[0]), str(e, v[1]), num(e, v[2]), num(e, v[3]));
  return none(e);
}
// makes the code for one kind of card and one size without needing that card
static napi_value Compile(napi_env e, napi_callback_info in) {
  napi_value v[5];
  args(e, in, v, 5);
  Gpu::code(str(e, v[0]), KERNELS, str(e, v[1]), str(e, v[2]), num(e, v[3]), num(e, v[4]));
  return none(e);
}
static napi_value Begin(napi_env e, napi_callback_info in) {
  napi_value v[1] = {};
  args(e, in, v, 1);
  E->out = str(e, v[0]);
  E->begin();
  return none(e);
}
static napi_value Next(napi_env e, napi_callback_info) {
  napi_value r;
  p_napi_create_int32(e, E->next(), &r);
  return r;
}
// image(width, height, rgba): the worker's next picture; the same picture from another worker is kept once
static napi_value Image(napi_env e, napi_callback_info in) {
  napi_value v[3];
  args(e, in, v, 3);
  int w = num(e, v[0]), h = num(e, v[1]);
  size_t n;
  const u8 *p = arr<u8>(e, v[2], &n);
  u64 k = 1469598103934665603ull ^ ((u64)w << 32 | (u32)h);
  for (size_t i = 0; i < n; i++) k = (k ^ p[i]) * 1099511628211ull;
  std::lock_guard<std::mutex> l(E->m);
  auto f = E->pics.find(k);
  if (f == E->pics.end()) {
    E->late.push_back({ w, h, std::vector<u8>(p, p + n) });
    f = E->pics.emplace(k, (int)E->pics.size()).first;
  }
  mine.push_back(f->second);
  return none(e);
}
// put(frame, counts, P, C, G, X, D, L, LI): turns the numbers of a frame into work lists for the card
static napi_value Put(napi_env e, napi_callback_info in) {
  napi_value v[9];
  args(e, in, v, 9);
  int f = num(e, v[0]);
  if (!geo) geo = new Geom(); // the script threads never speak to the driver: it lets in one at a time, and they would all wait there
  const u32 *c = arr<u32>(e, v[1]);
  Packet p;
  p.nP = c[0];
  p.nC = c[1];
  p.nG = c[2];
  p.nX = c[3];
  p.nD = c[4];
  p.nL = c[5];
  p.nLI = c[6];
  const double **q[] = { &p.P, &p.C, &p.G, &p.X, &p.D, &p.L, &p.LI };
  for (int i = 0; i < 7; i++) *q[i] = arr<double>(e, v[2 + i]);
  geo->store = &E->R->store;
  geo->batch = E->batchOf[f];
  geo->now = E->sig(f);
  geo->now->frame = -1;
  geo->was = E->before(f);
  geo->pics = mine.data();
  geo->direct = E->R->s.direct;
  if (!geo->frame(p)) {
    std::string s = "frame " + std::to_string(f) + ": " + geo->bad;
    E->fail(s);
    return say(e, s);
  }
  for (auto &d : geo->D)
    if ((d.op & 15) >= 2 && d.op >> 15 & 1) d.src = mine[d.src];
  int k = E->batchOf[f];
  geo->now->frame.store(f, std::memory_order_release);
  if (!E->R->put(E->ring[k % Engine::RING], E->posOf[f], *geo, (k ? (k - 1) % Engine::SRC * E->lanes + E->laneOf[f] : 0) | (u32)E->laneOf[f] << 16)) {
    const std::string s = Engine::wants(Gpu::more(0) * 2, Gpu::more(1));
    E->fail(s);
    return say(e, s);
  }
  if (const char *o = getenv("BLINK_TILES")) {
    std::lock_guard<std::mutex> l(E->m);
    static FILE *w = fopen(o, "w");
    fprintf(w, "%d", f);
    for (size_t y = 0; y < geo->show.size(); y++)
      for (int x = 0; x < COLS; x++)
        if (geo->show[y].at(x)) fprintf(w, " %d", (int)(y * COLS + x));
    fprintf(w, "\n");
    fflush(w);
  } // the squares that had to be drawn again, frame by frame
  {
    u64 a = 0, b = 0;
    for (auto &r : geo->show) a += r.count();
    for (int l = 0; l < geo->levels; l++)
      for (auto &v : geo->T[l]) b += v.size();
    E->shown += a;
    E->drawn += b;
  }
  if (--E->left[k] == 0) {
    { std::lock_guard<std::mutex> l(E->m); }
    E->cv.notify_all();
  }
  return none(e);
}
// finish(): waits for the card; gives { sizes: bytes of every frame as length + unit, first: frame numbers that start a piece, head, waited, card, end }
static napi_value Finish(napi_env e, napi_callback_info) {
  E->th.join();
  E->rest();
  if (g_last()) E->g.report(E->frames);
  napi_value o, x;
  p_napi_create_object(e, &o);
  if (!E->bad.empty()) {
    p_napi_set_named_property(e, o, "bad", say(e, E->bad));
    return o;
  }
  std::vector<u8> h;
  auto unit = [](u8 *w, const std::vector<u8> &b) {
    u32 n = _byteswap_ulong((u32)b.size());
    memcpy(w, &n, 4);
    memcpy(w + 4, b.data(), b.size());
    return w + 4 + b.size();
  };
  std::vector<int> first;
  for (auto &p : E->E->P) first.push_back(p.first);
  std::sort(first.begin(), first.end());
  auto a = E->E->head(false), b = E->E->head(true);
  h.resize(a.size() + b.size() + 8);
  unit(unit(h.data(), a), b);
  auto buf = [&](const char *k, const void *p, size_t n) {
    p_napi_create_buffer_copy(e, n, p, 0, &x);
    p_napi_set_named_property(e, o, k, x);
  };
  buf("sizes", E->E->size.data(), E->E->size.size() * 4);
  buf("first", first.data(), first.size() * 4);
  buf("head", h.data(), h.size());
  auto dbl = [&](const char *k, double d) {
    p_napi_create_double(e, d, &x);
    p_napi_set_named_property(e, o, k, x);
  };
  dbl("waited", E->waitMs);
  dbl("card", E->cardMs);
  dbl("end", E->endMs);
  dbl("pieces", E->lanes);
  std::vector<int> later(E->frames);
  for (int k = 0; k < E->steps; k++)
    for (int i = E->E->at[k]; i < E->E->at[k + 1]; i++) {
      const Job &j = E->E->jobs[i];
      later[j.file] = (int)j.d - k + E->E->delay;
    }
  std::vector<int> key;
  for (int f : first)
    for (auto &p : E->E->P)
      if (p.first == f) key.push_back(&E->E->P[p.root] == &p);
  buf("key", key.data(), key.size() * 4);
  buf("later", later.data(), later.size() * 4);
  dbl("delay", E->E->delay);
  dbl("steps", E->steps);
  dbl("kept", E->kept);
  dbl("soft", E->soft);
  dbl("shown", (double)E->shown);
  dbl("drawn", (double)E->drawn);
  return o;
}
// save(path, head, sound, weave): writes the file: head, then the pictures in their order; weave = [frame, bytes ..]: so many bytes of the sound go before that picture
static napi_value Save(napi_env e, napi_callback_info in) {
  napi_value v[4];
  args(e, in, v, 4);
  size_t a, b, c;
  const u8 *h = arr<u8>(e, v[1], &a), *t = arr<u8>(e, v[2], &b);
  const int *w = arr<int>(e, v[3], &c);
  return E->E->save(str(e, v[0]).c_str(), h, a, t, b, w, c / 2) ? none(e) : say(e, "the file could not be written");
}
// drop(): lets go of an unfinished file
static napi_value Drop(napi_env e, napi_callback_info) {
  E->E->drop();
  return none(e);
}
// free(): gives the card back; nothing can be drawn after it
static napi_value Free(napi_env e, napi_callback_info) {
  E->E->drop();
  if (E->maker.joinable()) E->maker.join();
  cuCtxSetCurrent(E->g.ctx);
  cuCtxSynchronize();
  cuCtxDestroy_v2(E->g.ctx);
  return none(e);
}
// quit(code): the file is closed; tidying up threads and card memory one by one would take longer than the film did, Windows takes them all back at once
static napi_value Quit(napi_env e, napi_callback_info in) {
  napi_value v[1];
  args(e, in, v, 1);
  fflush(stdout);
  fflush(stderr);
  TerminateProcess(GetCurrentProcess(), num(e, v[0]));
  return none(e);
}
extern "C" __declspec(dllexport) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  HMODULE h = GetModuleHandleA(0);
#define GET(N)                          \
  p_##N = (F_##N)GetProcAddress(h, #N); \
  if (!p_##N) die(#N);
  GET(napi_create_function)
  GET(napi_set_named_property) GET(napi_get_cb_info) GET(napi_get_value_int32) GET(napi_get_typedarray_info) GET(napi_get_value_string_utf8)
      GET(napi_create_int32) GET(napi_create_string_utf8) GET(napi_get_undefined) GET(napi_create_buffer_copy) GET(napi_create_object)
          GET(napi_create_double) struct {
    const char *n;
    napi_callback f;
  } all[] = { { "open", Open }, { "begin", Begin }, { "next", Next }, { "image", Image }, { "put", Put },        { "finish", Finish },
              { "save", Save }, { "quit", Quit },   { "drop", Drop }, { "free", Free }, { "ahead", Ahead }, { "compile", Compile } };
  for (auto &x : all) {
    napi_value f;
    p_napi_create_function(env, x.n, (size_t)-1, x.f, 0, &f);
    p_napi_set_named_property(env, exports, x.n, f);
  }
  return exports;
}
