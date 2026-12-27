// The last step of the video code: the arithmetic coder (CABAC). The card has listed the symbols of every frame; one processor thread per frame turns them into bits.
// a symbol: context | bin << 10; or 0x4000 | n << 8 | v: n plain bits; or 0xc000 | n: n skipped blocks in a row. Context 276 is the "was that the last block?" bin, sent before every block but the first; its state never moves
#pragma once
#include "cabac.h"
#include <algorithm>
#include <vector>
#include <cstring>
#include <immintrin.h>
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef unsigned long long u64;
struct Packer {
  u8 start[5][464];
  u32 less[128];
  u8 next[256];                // less: the four possible sizes of the less likely part, next: state after the more likely bin, 128 on after the less likely one
  void begins(const int *qp) { // of first frames, frames built from an earlier one, from both sides, from both sides and built upon
    for (int i = 0; i < 128; i++) {
      const int st = i >> 1, m = i & 1;
      memcpy(&less[i], LPS + st * 4, 4);
      next[i] = st == 63 ? i : std::min(st + 1, 62) << 1 | m;
      next[128 + i] = LESS[st] << 1 | (st ? m : !m);
    }
    for (int a = 0; a < 5; a++)
      for (int i = 0; i < 464; i++) {
        const int q = qp[a];
        if (i >= 460) {
          start[a][i] = 0;
          continue;
        }
        const signed char *e = a ? CTX_P[i] : CTX_I[i];
        const int p = std::clamp((e[0] * q >> 4) + e[1], 1, 126);
        start[a][i] = p < 64 ? (63 - p) << 1 : (p - 64) << 1 | 1;
      }
    for (auto &a : start) a[276] = 126;
  }
  // gives the number of bytes; the words in w have their first bit on top
  size_t frame(const u32 *hdr, u32 hlen, int tier, bool two, const u16 *s, u32 count, std::vector<u32> &w) const {
    if (w.size() < count / 4 + 256) w.resize(count / 4 + 256 + count / 16);
    u32 *o = w.data();
    alignas(64) u8 cx[464];
    memcpy(cx, start[tier], 464);
    const int skip = two ? 24 : 11;
    u64 low = 0;
    u32 range = 510;
    int bits = 0;
    // low holds 9 open bits and, above them, those waiting to be written; a carry runs back through what is written already
#define WORD                                \
  if (bits >= 32) {                         \
    bits -= 32;                             \
    const u64 v = low >> (9 + bits);        \
    low &= (512ull << bits) - 1;            \
    if (v >> 32)                            \
      for (u32 *b = o - 1; ++*b == 0; b--); \
    *o++ = (u32)v;                          \
  }
    for (u32 k = 0; k < hlen; k += 8) {
      low = (low >> 9 << 8 | (hdr[k >> 5] >> (24 - (k & 31)) & 255)) << 9;
      bits += 8;
      WORD
    }
    const u16 *const end = s + count;
    int first = 0;
    if (s < end) {
      if (*s == 276)
        s++;
      else if (*s >= 0xc000)
        first = 1;
    }
#define CODE(K, BIN)                                                                                       \
  {                                                                                                        \
    const u32 t = cx[K], l = less[t] >> (range >> 3 & 24) & 255, a = range - l, m = 0 - ((t & 1) ^ (BIN)); \
    cx[K] = next[t | m & 128];                                                                             \
    low += a & m;                                                                                          \
    u32 r = a ^ ((a ^ l) & m);                                                                             \
    const int z = (int)_lzcnt_u32(r) - 23;                                                                 \
    range = r << z;                                                                                        \
    low <<= z;                                                                                             \
    bits += z;                                                                                             \
    WORD                                                                                                   \
  }
    for (; s < end; s++) {
      const u32 v = *s;
      if (v < 0x4000) CODE(v & 1023, v >> 10) else if (v < 0xc000) {
          const int k = v >> 8 & 15;
          low = (low << k) + (u64)range * (v & 255);
          bits += k;
          WORD
        }
      else
        for (int k = v & 0x3fff; k > 0; k--) {
          if (first)
            first = 0;
          else
            CODE(276, 0) CODE(skip, 1)
        }
    }
    range -= 2;
    low += range;
    low <<= 7;
    bits += 7;
    WORD low = (low >> 7 | 1) << 9;
    bits += 2;
    WORD const int rest = bits;
    low <<= 32 - rest;
    bits = 32;
    WORD return (size_t)(o - w.data()) * 4 - (32 - rest) / 8;
#undef CODE
#undef WORD
  }
  // what the bits are spent on: whole-bit costs by kind of symbol (for looking into, not used in a normal run)
  void spent(int tier, bool two, const u16 *s, u32 count, double *c, int *n) const {
    u8 cx[464];
    memcpy(cx, start[tier], 464);
    auto kind = [](int k) {
      return k < 11    ? 1
             : k < 14  ? 0
             : k < 21  ? 1
             : k < 24  ? 1
             : k < 27  ? 0
             : k < 36  ? 1
             : k < 54  ? 2
             : k < 60  ? 9
             : k < 64  ? 3
             : k < 70  ? 4
             : k < 85  ? 5
             : k < 105 ? 6
             : k < 227 ? 7
             : k < 276 ? 8
                       : 9;
    };
    auto one = [&](int k, int b) {
      const u32 t = cx[k];
      const double l = (LPS[(t >> 1) * 4 + 1] + LPS[(t >> 1) * 4 + 2]) / 2. / 380, m = (t & 1) != (u32)b;
      cx[k] = next[t | (m ? 128 : 0)];
      c[kind(k)] -= log2(m ? l : 1 - l);
      n[kind(k)]++;
    };
    for (u32 i = 0; i < count; i++) {
      const u32 v = s[i];
      if (v < 0x4000) {
        if ((v & 1023) != 276) one(v & 1023, v >> 10);
      } else if (v < 0xc000) {
        c[10] += v >> 8 & 15;
        n[10]++;
      } else
        for (int k = v & 0x3fff; k > 0; k--) one(two ? 24 : 11, 1);
    }
  }
  // no three bytes in a row may look like the start of a unit
  static u8 *escape(u8 *o, const u32 *s, size_t n) {
    const __m256i turn = _mm256_setr_epi8(3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12, 3, 2, 1, 0, 7, 6, 5, 4, 11, 10, 9, 8, 15, 14, 13, 12);
    int z = 0;
    size_t i = 0;
    while (i < n) {
      __m256i x = _mm256_shuffle_epi8(_mm256_loadu_si256((const __m256i *)((const u8 *)s + i)), turn);
      u32 m = _mm256_movemask_epi8(_mm256_cmpeq_epi8(x, _mm256_setzero_si256()));
      if (i + 32 <= n && !(m & m >> 1) && z < 2 && !(z && m & 1)) {
        _mm256_storeu_si256((__m256i *)o, x);
        o += 32;
        i += 32;
        z = m >> 31;
        continue;
      }
      u8 b[32];
      _mm256_storeu_si256((__m256i *)b, x);
      size_t e = std::min<size_t>(32, n - i);
      for (size_t k = 0; k < e; k++) {
        if (z >= 2 && b[k] <= 3) {
          *o++ = 3;
          z = 0;
        }
        *o++ = b[k];
        z = b[k] ? 0 : z + 1;
      }
      i += e;
    }
    return o;
  }
};
