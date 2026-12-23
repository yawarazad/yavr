// Built with -DCHECKED it stops on overflow, as YAVR does.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#ifdef CHECKED
static int64_t mul(int64_t a, int64_t b) { int64_t r; if (__builtin_mul_overflow(a, b, &r)) abort(); return r; }
static int64_t add(int64_t a, int64_t b) { int64_t r; if (__builtin_add_overflow(a, b, &r)) abort(); return r; }
#else
#define mul(a, b) ((a) * (b))
#define add(a, b) ((a) + (b))
#endif
int main(int argc, char **argv) {
  int64_t n = atoll(argv[1]), t = 0;
  for (int64_t i = 0; i < n; i++) {
    int64_t x = add(mul(i, 73), 19) % 256;
    if (x >= 128) t = add(t, x);
  }
  printf("%lld\n", (long long)t);
}
