// The graphics driver and its run-time compiler, loaded by hand: no toolkit is installed on this PC and none is needed
#pragma once
#define NOMINMAX
#include <windows.h>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <map>
#include <chrono>
#include <algorithm>
#include <atomic>
typedef unsigned char u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef uint64_t u64;
typedef unsigned long long DP;
inline double now() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
// BLINK_LAPS=1: how long each part of the opening takes
inline void lap(const char *w) {
  static const bool on = getenv("BLINK_LAPS") != 0;
  static double t = now();
  if (!on) return;
  const double n = now();
  printf("  %-28s %6.1f ms\n", w, n - t);
  t = n;
}
[[noreturn]] inline void die(const char *w, int c = 0) {
  fflush(stdout);
  fprintf(stderr, "FAILED: %s (%d)\n", w, c);
  fflush(stderr);
  ExitProcess(1);
}
#define CU(R, N, A)              \
  typedef R(__stdcall *N##_t) A; \
  inline N##_t N;
CU(int, cuInit, (u32))
CU(int, cuStreamCreateWithPriority, (void **, u32, int)) CU(int, cuCtxGetStreamPriorityRange, (int *, int *)) CU(int, cuDeviceGet, (int *, int))
    CU(int, cuDeviceGetAttribute, (int *, int, int)) CU(int, cuCtxCreate_v2, (void **, u32, int)) CU(int, cuCtxSetCurrent, (void *)) CU(int, cuCtxDestroy_v2, (void *))
        CU(int, cuModuleLoadData, (void **, const void *)) CU(int, cuModuleGetFunction, (void **, void *, const char *)) CU(int, cuMemAlloc_v2, (DP *, size_t))
            CU(int, cuMemFree_v2, (DP)) CU(int, cuMemcpyHtoD_v2, (DP, const void *, size_t)) CU(int, cuMemcpyDtoH_v2, (void *, DP, size_t))
                CU(int, cuMemcpyHtoDAsync_v2, (DP, const void *, size_t, void *)) CU(int, cuMemcpyDtoHAsync_v2, (void *, DP, size_t, void *))
                    CU(int, cuMemGetInfo_v2, (size_t *, size_t *)) CU(int, cuMemsetD8Async, (DP, u8, size_t, void *)) CU(int, cuMemHostAlloc, (void **, size_t, u32)) CU(int, cuStreamCreate, (void **, u32))
                        CU(int, cuStreamSynchronize, (void *)) CU(int, cuLaunchKernel, (void *, u32, u32, u32, u32, u32, u32, u32, void *, void **, void **))
                            CU(int, cuCtxSynchronize, ()) CU(int, cuFuncGetAttribute, (int *, int, void *)) CU(int, cuEventCreate, (void **, u32))
                                CU(int, cuEventRecord, (void *, void *)) CU(int, cuEventSynchronize, (void *))
                                    CU(int, cuEventElapsedTime_v2, (float *, void *, void *)) CU(int, cuStreamWaitEvent, (void *, void *, u32))
                                        CU(int, cuTexObjectCreate, (u64 *, const void *, const void *, const void *)) CU(int, cuTexObjectDestroy, (u64))
                                            CU(int, cuMemcpy2D_v2, (const void *)) struct Gpu {
  void *ctx = 0, *mod = 0, *st = 0;
  std::map<std::string, void *> fn;
  std::map<std::string, std::pair<std::vector<double>, size_t>> prof;
  bool timed = false;
  std::map<std::string, std::vector<u64>> size;
  void open() {
    HMODULE h = LoadLibraryA("nvcuda.dll");
    if (!h) die("no graphics driver");
#define G(N) \
  if (!(N = (N##_t)GetProcAddress(h, #N))) die(#N);
    G(cuInit)
    G(cuStreamCreateWithPriority) G(cuCtxGetStreamPriorityRange) G(cuDeviceGet) G(cuDeviceGetAttribute) G(cuCtxCreate_v2) G(cuCtxSetCurrent) G(cuCtxDestroy_v2) G(cuModuleLoadData)
        G(cuModuleGetFunction) G(cuMemAlloc_v2) G(cuMemFree_v2) G(cuMemcpyHtoD_v2) G(cuMemcpyDtoH_v2) G(cuMemcpyHtoDAsync_v2) G(cuMemcpyDtoHAsync_v2)
            G(cuMemGetInfo_v2) G(cuMemsetD8Async) G(cuMemHostAlloc) G(cuStreamCreate) G(cuStreamSynchronize) G(cuLaunchKernel) G(cuCtxSynchronize) G(cuFuncGetAttribute)
                G(cuEventCreate) G(cuEventRecord) G(cuEventSynchronize) G(cuEventElapsedTime_v2) G(cuStreamWaitEvent) G(cuTexObjectCreate) G(cuTexObjectDestroy)
                    G(cuMemcpy2D_v2) lap("driver file");
    int d, e;
    e = cuInit(0);
    lap("cuInit");
    if (e || (e = cuDeviceGet(&d, 0)) || (e = cuCtxCreate_v2(&ctx, 0, d)) || (e = cuStreamCreate(&st, 0))) die("opening the card", e);
    size_t all = 0;
    cuMemGetInfo_v2(&room, &all);
    awake = true;
  }
  // BLINK_ROOM=<drawings>,<symbols>: so many times the usual room for them; one number stands for both
  static u32 more(int what) {
    const char *e = getenv("BLINK_ROOM"), *c = e ? strchr(e, ',') : 0;
    return e ? std::max(1, atoi(what && c ? c + 1 : e)) : 1;
  }
  static std::string text(const std::string &f) {
    FILE *h = fopen(f.c_str(), "rb");
    if (!h) die(("cannot read " + f).c_str());
    std::string s;
    char b[65536];
    size_t n;
    while ((n = fread(b, 1, sizeof b, h))) s.append(b, n);
    fclose(h);
    return s;
  }
  // The code for the card is made once for a kind of card and a size of film and then kept in kernels/, under the fingerprint of its source
  static std::string code(const std::string &dir, const std::vector<std::string> &files, const std::string &nvrtc, const std::string &arch, int w, int h) {
    std::string src = "#define PICW " + std::to_string(w) + "\n#define PICH " + std::to_string(h) + "\n";
    if (const char *x = getenv("BLINK_DEF")) src += std::string("#define ") + x + " 1\n";
    for (auto &f : files) {
      std::string t = text(dir + "/" + f);
      size_t p = t.find("#include \"tables.h\"");
      if (p != std::string::npos) t.replace(p, 19, text(dir + "/tables.h"));
      src += t + "\n";
    }
    const char *most = getenv("BLINK_MAXR");
    if (most) src += std::string("// ") + most;
    u64 hash = 1469598103934665603ull;
    for (char c : src)
      if (c != '\r') hash = (hash ^ (u8)c) * 1099511628211ull;
    char nm[128];
    sprintf(nm, "/kernels/%dx%d-%s-%08x.cubin", w, h, arch.c_str(), (u32)(hash ^ hash >> 32));
    const std::string path = dir + nm;
    if (FILE *f = fopen(path.c_str(), "rb")) {
      fclose(f);
      return text(path);
    }
    HMODULE r = 0;
    if (nvrtc.size()) {
      SetDllDirectoryA(nvrtc.substr(0, nvrtc.find_last_of("/\\")).c_str());
      r = LoadLibraryExA(nvrtc.c_str(), 0, LOAD_WITH_ALTERED_SEARCH_PATH);
    }
    if (!r) {
      fprintf(stderr,
              "blinkreel: there is no ready-made code for this card (%s) and this size (%d x %d). NVIDIA's compiler can make it once: install the CUDA "
              "toolkit, or set BLINK_NVRTC to an nvrtc64_*.dll\n",
              arch.c_str(), w, h);
      fflush(stderr);
      ExitProcess(1);
    }
    typedef int(__stdcall * A)(void **, const char *, const char *, int, const char *const *, const char *const *);
    typedef int(__stdcall * B)(void *, int, const char *const *);
    typedef int(__stdcall * C)(void *, size_t *);
    typedef int(__stdcall * D)(void *, char *);
    void *p;
    const std::string kind = "--gpu-architecture=" + arch, mr = std::string("--maxrregcount=") + (most ? most : "0");
    const char *o[] = { kind.c_str(), "--std=c++17", "-default-device", "--use_fast_math", mr.c_str() };
    ((A)GetProcAddress(r, "nvrtcCreateProgram"))(&p, src.c_str(), "blink.cu", 0, 0, 0);
    int e = ((B)GetProcAddress(r, "nvrtcCompileProgram"))(p, most ? 5 : 4, o);
    size_t n = 0;
    ((C)GetProcAddress(r, "nvrtcGetProgramLogSize"))(p, &n);
    std::string log(n, 0);
    ((D)GetProcAddress(r, "nvrtcGetProgramLog"))(p, &log[0]);
    if (e || n > 2 && getenv("BLINK_LOG")) fprintf(stderr, "%.6000s\n", log.c_str());
    if (e) die("compiling", e);
    ((C)GetProcAddress(r, "nvrtcGetCUBINSize"))(p, &n);
    std::string bin(n, 0);
    ((D)GetProcAddress(r, "nvrtcGetCUBIN"))(p, &bin[0]);
    CreateDirectoryA((dir + "/kernels").c_str(), 0);
    if (FILE *f = fopen(path.c_str(), "wb")) {
      fwrite(bin.data(), 1, n, f);
      fclose(f);
    }
    return bin;
  }
  void load(const std::string &dir, const std::vector<std::string> &files, const std::string &nvrtc, int w, int h) {
    int d, major = 12, minor = 0;
    cuDeviceGet(&d, 0);
    cuDeviceGetAttribute(&major, 75, d);
    cuDeviceGetAttribute(&minor, 76, d);
    const std::string bin = code(dir, files, nvrtc, "sm_" + std::to_string(major) + std::to_string(minor), w, h);
    lap("reading the kernels");
    fn.clear();
    int e = cuModuleLoadData(&mod, bin.data());
    if (e) die("loading the kernels", e);
    lap("loading the kernels");
  }
  size_t taken = 0, room = 0;  // bytes of card memory: what we have, and what was free when we came
  std::atomic<bool> awake{ false };
  DP mem(size_t n) {
    DP p;
    int e = cuMemAlloc_v2(&p, n);
    if (e) {
      fprintf(stderr, "%.0f MB\n", n / 1e6);
      die("card memory", e);
    }
    taken += n;
    return p;
  }
  template <class T> T *pinned(size_t n) {
    void *p;
    int e = cuMemHostAlloc(&p, n * sizeof(T), 0);
    if (e) die("pinned memory", e);
    return (T *)p;
  }
  // rows of RGBA pixels in card memory, readable through the card's own picture units: soft (in between pixels), as numbers from 0 to 1
  u64 picture(DP p, size_t w, size_t h, size_t pitch) {
    struct {
      int type;
      union {
        struct {
          DP at;
          int format;
          u32 channels;
          size_t w, h, pitch;
        } p;
        int all[32];
      } r;
      u32 flags;
    } a;
    memset(&a, 0, sizeof a);
    a.type = 3;
    a.r.p = { p, 1, 4, w, h, pitch };
    struct {
      int edge[3], filter;
      u32 flags, aniso;
      int mip;
      float m[3], border[4];
      int rest[12];
    } t;
    memset(&t, 0, sizeof t);
    t.edge[0] = t.edge[1] = t.edge[2] = 1;
    t.filter = 1;
    u64 o;
    int e = cuTexObjectCreate(&o, &a, &t, 0);
    if (e) die("a picture for the card", e);
    return o;
  }
  // first: 0 the most urgent queue, then 1, 2 ... as far as the card tells them apart
  // BLINK_ORDER: the urgency of drawing, key pictures, pictures in between, lists
  static int turn(int i) {
    static const char *o = getenv("BLINK_ORDER") ? getenv("BLINK_ORDER") : "0120";
    return o[i] - 48;
  }
  void *stream(int first = 9) {
    void *q;
    int lo = 0, hi = 0;
    cuCtxGetStreamPriorityRange(&lo, &hi);
    if (getenv("BLINK_SAY") && first == 0) printf("priorities %d to %d\n", lo, hi);
    int e = cuStreamCreateWithPriority(&q, 0, std::min(lo, hi + first));
    if (e) die("a second queue", e);
    return q;
  }
  // BLINK_LINE=1: a timeline of both queues, without holding either of them up
  struct Mark {
    void *e;
    const char *w;
    int k;
    double host;
  };
  std::vector<Mark> marks;
  bool line = getenv("BLINK_LINE") != 0;
  void mark(const char *w, int k) {
    if (!line) return;
    Mark m{ 0, w, k, now() };
    cuEventCreate(&m.e, 0);
    cuEventRecord(m.e, st);
    marks.push_back(m);
  }
  void timeline() {
    if (!line || marks.empty()) return;
    cuCtxSynchronize();
    FILE *f = fopen(getenv("BLINK_LINE"), "w");
    for (auto &m : marks) {
      float t = 0;
      cuEventElapsedTime_v2(&t, marks[0].e, m.e);
      fprintf(f, "%s %d %.4f %.4f\n", m.w, m.k, t, m.host - marks[0].host);
    }
    fclose(f);
    marks.clear();
  }
  void sync() {
    int e = cuStreamSynchronize(st);
    if (e) die("a kernel failed", e);
  }
  template <class... X> void run(const char *k, u64 threads, u32 block, X... x) {
    void *&f = fn[k];
    if (!f) {
      int e = cuModuleGetFunction(&f, mod, k);
      if (e) die(k, e);
      if (getenv("BLINK_REGS")) {
        int r, m;
        cuFuncGetAttribute(&r, 4, f);
        cuFuncGetAttribute(&m, 3, f);
        printf("%s: %d registers, %d bytes local\n", k, r, m);
      }
    }
    void *a[] = { (void *)&x... };
    double t = 0;
    if (timed) {
      sync();
      t = now();
    }
    int e = cuLaunchKernel(f, (u32)((threads + block - 1) / block), 1, 1, block, 1, 1, 0, st, a, 0);
    if (e) die(k, e);
    if (timed) {
      if (int e = cuStreamSynchronize(st)) die(k, e);
      auto &q = prof[k];
      t = now() - t;
      if (q.second == q.first.size()) {
        q.first.push_back(t);
        size[k].push_back(threads / block);
      } else
        q.first[q.second] = std::min(q.first[q.second], t);
      q.second++;
    }
  }
  void again() {
    for (auto &k : prof) k.second.second = 0;
  } // the next repeat: each launch keeps its best time, so other work on the card does not count
  void report(double frames) {
    if (const char *o = getenv("BLINK_LOG")) {
      FILE *w = fopen(o, "w");
      for (auto &k : prof)
        for (size_t i = 0; i < k.second.first.size(); i++) fprintf(w, "%s %zu %llu %.4f\n", k.first.c_str(), i, size[k.first][i], k.second.first[i]);
      fclose(w);
    }
    double all = 0;
    for (auto &k : prof) {
      double t = 0;
      for (double x : k.second.first) t += x;
      all += t;
      printf("  %-10s %7.2f ms in %3zu launches, %.4f per frame\n", k.first.c_str(), t, k.second.first.size(), t / frames);
    }
    printf("  together   %7.2f ms = %.4f ms per frame\n", all, all / frames);
  }
};
