// The same recursion as fib.yavr.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
static int64_t fib(int64_t n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
int main(int argc, char **argv) {
  printf("%lld\n", (long long)fib(atoi(argv[1])));
}
