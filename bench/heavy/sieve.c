// Count primes. This version knows the size of its array in advance.
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  int64_t n = atoll(argv[1]), count = 0;
  bool *flags = malloc((size_t)n);
  for (int64_t i = 0; i < n; i++) flags[i] = true;
  for (int64_t i = 2; i < n; i++)
    if (flags[i]) {
      count++;
      for (int64_t j = i * i; j < n; j += i) flags[j] = false;
    }
  printf("%lld\n", (long long)count);
}
