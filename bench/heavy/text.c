// Build a text, then count its letters, words and parts without storing them.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc, char **argv) {
  long n = atol(argv[1]), size = 0, room = 16, letters = 0, words = 0, parts = 1;
  char *s = malloc((size_t)room);
  *s = 0;
  for (long i = 0; i < n; i++) {
    if (size + 4 > room) s = realloc(s, (size_t)(room *= 2));
    memcpy(s + size, "ab ", 4);
    size += 3;
  }
  for (char *p = s; *p; p++) {
    letters += (*p & 192) != 128;
    parts += *p == 'a';
    words += *p != ' ' && (p == s || p[-1] == ' ');
  }
  printf("%ld %ld %ld\n", letters, words, parts);
}
