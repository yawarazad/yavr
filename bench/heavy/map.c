// Count text keys in an open-addressing table written for this one job.
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { char *key; int64_t count; } entry;
static uint64_t hash(const char *s) {
  uint64_t h = 14695981039346656037u;
  for (; *s; s++) h = (h ^ (unsigned char)*s) * 1099511628211u;
  return h;
}
int main(int argc, char **argv) {
  int64_t n = atoll(argv[1]), length = 0;
  size_t room = 16;
  entry *table = calloc(room, sizeof(entry));
  for (int64_t i = 0; i < n; i++) {
    char key[24];
    sprintf(key, "%lld", (long long)(i * 7919 % 50000));
    size_t at = hash(key) & (room - 1);
    while (table[at].key && strcmp(table[at].key, key)) at = (at + 1) & (room - 1);
    if (!table[at].key) {
      table[at].key = strdup(key);
      length++;
    }
    table[at].count++;
    if ((size_t)length * 2 > room) {
      entry *old = table;
      size_t old_room = room;
      table = calloc(room *= 2, sizeof(entry));
      for (size_t k = 0; k < old_room; k++)
        if (old[k].key) {
          at = hash(old[k].key) & (room - 1);
          while (table[at].key) at = (at + 1) & (room - 1);
          table[at] = old[k];
        }
      free(old);
    }
  }
  printf("%lld\n", (long long)length);
}
