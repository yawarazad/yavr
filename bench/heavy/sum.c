// Add up a list of a million numbers, many times.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
int main(int argc, char **argv) {
  int64_t *list = malloc(1000000 * sizeof(*list)), t = 0;
  for (int64_t i = 0; i < 1000000; i++) list[i] = i;
  int rounds = atoi(argv[1]);
  for (int r = 0; r < rounds; r++)
    for (int64_t i = 0; i < 1000000; i++) t += list[i] % 7;
  printf("%lld\n", (long long)t);
}
