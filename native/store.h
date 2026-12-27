// What stood still is drawn once: finished edge masks of drawings and finished soft shadows stay on the card for the whole film.
// A drawing is kept when it is met for the second time. It may be used by batches from the one that makes it onwards, because the card works through the batches in order.
#pragma once
#include <atomic>
#include <mutex>
#include <memory>
#include <deque>
#include <vector>
#include <cstdint>
#include <immintrin.h>
struct Hash {
  __m128i s, t;
  Hash() : s(_mm_set_epi64x(0x9E3779B97F4A7C15ll, 0x243F6A8885A308D3ll)), t(_mm_set_epi64x(0x13198A2E03707344ll, 0x452821E638D01377ll)) {}
  void block(__m128i v) {
    s = _mm_aesenc_si128(_mm_xor_si128(s, v), t);
    t = _mm_add_epi64(t, s);
  }
  void add(const double *a, size_t n) {
    for (; n >= 2; n -= 2, a += 2) block(_mm_loadu_si128((const __m128i *)a));
    if (n) block(_mm_castpd_si128(_mm_load_sd(a)));
  }
  void add(double a, double b = 0) { block(_mm_castpd_si128(_mm_set_pd(b, a))); }
  void end(uint64_t &a, uint64_t &b) {
    block(t);
    block(t);
    a = _mm_cvtsi128_si64(s) | 1;
    b = _mm_extract_epi64(s, 1);
  }
};
// a row of tiles as bits, at most 128 of them (2048 pixels)
struct Bits {
  uint64_t a = 0, b = 0;
  bool any() const { return a | b; }
  int count() const { return (int)(_mm_popcnt_u64(a) + _mm_popcnt_u64(b)); }
  bool at(int x) const { return (x < 64 ? a >> x : b >> (x - 64)) & 1; }
  Bits operator&(const Bits &o) const { return { a & o.a, b & o.b }; }
  Bits operator|(const Bits &o) const { return { a | o.a, b | o.b }; }
  Bits operator^(const Bits &o) const { return { a ^ o.a, b ^ o.b }; }
  Bits operator~() const { return { ~a, ~b }; }
  void operator|=(const Bits &o) {
    a |= o.a;
    b |= o.b;
  }
  void operator&=(const Bits &o) {
    a &= o.a;
    b &= o.b;
  }
  bool operator==(const Bits &o) const { return a == o.a && b == o.b; }
  Bits up() const { return { a << 1, b << 1 | a >> 63 }; }
  Bits down() const { return { a >> 1 | b << 63, b >> 1 }; }
  int below(int x) const {
    return x < 64 ? (int)_mm_popcnt_u64(a & ((1ull << x) - 1)) : (int)(_mm_popcnt_u64(a) + _mm_popcnt_u64(b & ((1ull << (x - 64)) - 1)));
  }
  int first() const { return a ? (int)_tzcnt_u64(a) : 64 + (int)_tzcnt_u64(b); }
  int last() const { return b ? 127 - (int)_lzcnt_u64(b) : 63 - (int)_lzcnt_u64(a); }
  void set(int x) {
    if (x < 64)
      a |= 1ull << x;
    else
      b |= 1ull << (x - 64);
  }
  void eight(int p, uint64_t m) {
    if (p < 64) {
      a |= m << p;
      if (p > 56) b |= m >> (64 - p);
    } else
      b |= m << (p - 64);
  }
  static uint64_t low(int n) { return n <= 0 ? 0 : n >= 64 ? ~0ull : (1ull << n) - 1; }
  static Bits span(int x0, int x1) { return { low(x1) & ~low(x0), low(x1 - 64) & ~low(x0 - 64) }; }
  template <class F> void each(F f) const {
    for (uint64_t m = a; m; m &= m - 1) f((int)_tzcnt_u64(m));
    for (uint64_t m = b; m; m &= m - 1) f(64 + (int)_tzcnt_u64(m));
  }
};
struct Kept {
  int batch = 0, x0 = 0, y0 = 0, w = 0, h = 0;
  uint32_t at = 0;
  std::vector<uint32_t> t;
  std::vector<Bits> F, Q;
}; // F, Q: for each row the tiles covered completely and in part; t, for each tile: 0 nothing, 1 all of it, else 2 + the mask's number
// places rectangles of tiles side by side on shelves; at: x | y << 12
struct Shelves {
  int wide = 0, high = 0;
  struct S {
    int y, h, x;
  };
  std::vector<S> s;
  void clear(int w) {
    wide = w;
    high = 0;
    s.clear();
  }
  uint32_t put(int w, int h) {
    S *b = 0;
    for (auto &q : s)
      if (q.h >= h && q.x + w <= wide && q.h <= 2 * h + 2 && (!b || q.h < b->h)) b = &q;
    if (!b) {
      s.push_back({ high, h, 0 });
      high += h;
      b = &s.back();
    }
    uint32_t at = (uint32_t)b->x | (uint32_t)b->y << 12;
    b->x += w;
    return at;
  }
};
struct Store {
  Shelves soft;
  int softCap = 0;
  bool room(int w, int h, uint32_t &at) {
    std::lock_guard<std::mutex> l(m);
    if (soft.high + h > softCap) return false;
    at = soft.put(w, h);
    tiles += w * h;
    return true;
  }
  static const int SIZE = 1 << 19;
  struct Slot {
    std::atomic<uint64_t> a;
    std::atomic<uint64_t> b;
    std::atomic<int> state, first;
    std::atomic<Kept *> k;
  };
  std::unique_ptr<Slot[]> t{ new Slot[SIZE]() };
  std::atomic<uint32_t> masks{ 0 }, tiles{ 0 };
  uint32_t maskCap = 0;
  std::mutex m;
  std::deque<Kept> all;
  void clear() {
    memset((void *)t.get(), 0, sizeof(Slot) * SIZE);
    masks = 0;
    tiles = 0;
    soft.clear(2048);
    all.clear();
  }
  // what: 0 draw it as usual, 1 use k, 2 make it now and hand it in with done()
  Kept *look(uint64_t a, uint64_t b, int batch, int &what, Slot *&s) {
    what = 0;
    for (uint32_t i = (uint32_t)(a >> 20), n = 0; n < 32; i++, n++) {
      s = &t[i & (SIZE - 1)];
      uint64_t v = s->a.load(std::memory_order_acquire);
      if (!v) {
        if (s->a.compare_exchange_strong(v, a)) {
          s->first = batch;
          s->b.store(b, std::memory_order_release);
          return 0;
        }
      }
      if (v != a) continue;
      if (s->b.load(std::memory_order_acquire) != b) return 0;
      int st = s->state.load(std::memory_order_acquire);
      if (st == 2) {
        Kept *k = s->k;
        if (k && k->batch <= batch) {
          what = 1;
          return k;
        }
        return 0;
      }
      if (st == 0 && s->first < batch) {
        int z = 0;
        if (s->state.compare_exchange_strong(z, 1)) what = 2;
      }
      return 0;
    }
    return 0;
  }
  Kept *fresh(int batch) {
    std::lock_guard<std::mutex> l(m);
    all.emplace_back();
    all.back().batch = batch;
    return &all.back();
  }
  void done(Slot *s, Kept *k) {
    s->k = k;
    s->state.store(2, std::memory_order_release);
  }
};
