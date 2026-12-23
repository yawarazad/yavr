// Lists are values. Appending to the newest copy of a list reuses spare room
// in its storage, which no older copy can see because each keeps its length.
export const collectionRuntime = String.raw`
static size_t list_bytes(int64_t count, size_t width, int line) {
  if ((uint64_t)count > (SIZE_MAX / 2) / (width ? width : 1))
    fault(line, "Allocation size overflow");
  return (size_t)count * width;
}
static SLOW void *list_extend(const void *items, int64_t length, int64_t extra, size_t width, int line) {
  if (!extra) return (void *)items;
  int64_t total = length + extra;
  if (length) {
    allocation *old = header(items);
    if (old->used == length && list_bytes(total, width, line) <= old->size) {
      old->used = total;
      return (void *)items;
    }
  }
  int64_t room = length ? total + length : total < 4 ? 4 : total;
  void *copy = allocate(list_bytes(room, width, line), line);
  if (length) memcpy(copy, items, (size_t)length * width);
  header(copy)->used = total;
  return copy;
}
// Take one more place in storage that only the asking variable can see.
static inline int list_room(const void *items, int64_t length, size_t width) {
  allocation *block = header(items);
  if (((size_t)length + 1) * width > block->size) return 0;
  block->used = length + 1;
  return 1;
}
// Add to a text that a variable holds. The variable owns its storage while
// own is set, which then keeps the length plus one.
static inline void text_add(const char **text, uint64_t *own, const char *more, int line) {
  size_t size = *own ? (size_t)*own - 1 : strlen(*text), extra = strlen(more);
  if (!*own || size + extra >= header(*text)->size) {
    char *room = allocate((*own ? 2 * (size + extra) : size + extra) + 1, line);
    memcpy(room, *text, size);
    memcpy(room + size, more, extra + 1);
    *text = room;
  } else memcpy((char *)*text + size, more, extra + 1);
  *own = size + extra + 1;
}
static SLOW void *list_copy(const void *items, int64_t length, size_t width, int line) {
  void *copy = allocate(list_bytes(length, width, line), line);
  if (length) memcpy(copy, items, (size_t)length * width);
  return copy;
}
static int64_t clamp(int64_t i, int64_t size) {
  return i < 0 ? 0 : i > size ? size : i;
}
typedef int (*YCompare)(const void *, const void *);
static int cmp_int(const void *a, const void *b) {
  int64_t x = *(const int64_t *)a, y = *(const int64_t *)b;
  return (x > y) - (x < y);
}
static int cmp_float(const void *a, const void *b) {
  double x = *(const double *)a, y = *(const double *)b;
  return (x > y) - (x < y);
}
// UTF-8 bytes sort in code point order.
static int cmp_text(const void *a, const void *b) {
  return strcmp(*(const char *const *)a, *(const char *const *)b);
}
// A stable merge sort of positions. The caller copies elements in this order.
static int64_t *sort_order(const void *keys, int64_t length, size_t width, YCompare compare, int line) {
  size_t bytes = list_bytes(length, sizeof(int64_t), line);
  int64_t *from = allocate(bytes, line), *to = allocate(bytes, line);
  const char *base = keys;
  for (int64_t i = 0; i < length; i++) from[i] = i;
  for (int64_t run = 1; run < length; run *= 2) {
    for (int64_t start = 0; start < length; start += 2 * run) {
      int64_t mid = start + run < length ? start + run : length;
      int64_t end = mid + run < length ? mid + run : length;
      int64_t a = start, b = mid;
      for (int64_t k = start; k < end; k++) {
        int left = b >= end || (a < mid &&
          compare(base + (size_t)from[a] * width, base + (size_t)from[b] * width) <= 0);
        to[k] = left ? from[a++] : from[b++];
      }
    }
    int64_t *swap = from; from = to; to = swap;
  }
  return from;
}
`;
// Text by code point, and the entry script's access to files and input.
export const textRuntime = String.raw`
static const char *text_at(const char *s, int64_t count) {
  while (count > 0 && *s) {
    s++;
    while ((*s & 192) == 128) s++;
    count--;
  }
  return s;
}
static const char *slice_text(const char *s, int64_t from, int64_t to, int line) {
  if (from < 0) from = 0;
  if (to <= from) return "";
  const char *start = text_at(s, from), *end = text_at(start, to - from);
  return copy_span(start, (size_t)(end - start), line);
}
static text_parts text_chars(const char *s, int line) {
  int64_t count = text_len(s, 0), n = 0;
  if (!count) return (text_parts){0, NULL};
  char *out = allocate(strlen(s) + (size_t)count, line);
  const char **items = allocate((size_t)count * sizeof(*items), line);
  while (*s) {
    const char *end = text_at(s, 1);
    items[n++] = out;
    memcpy(out, s, (size_t)(end - s));
    out += end - s;
    *out++ = 0;
    s = end;
  }
  return (text_parts){count, items};
}
// Keep letters, digits and - . _ ~ and write every other byte as %XX.
static const char *url_encode(const char *s, int line) {
  char *out = allocate(strlen(s) * 3 + 1, line), *end = out;
  for (; *s; s++) {
    unsigned char c = (unsigned char)*s;
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
        c == '-' || c == '.' || c == '_' || c == '~') *end++ = *s;
    else {
      *end++ = '%';
      *end++ = "0123456789ABCDEF"[c >> 4];
      *end++ = "0123456789ABCDEF"[c & 15];
    }
  }
  *end = 0;
  return out;
}
static int valid_text(const unsigned char *s, size_t size) {
  for (size_t i = 0; i < size;) {
    unsigned char c = s[i];
    if (!c) return 0;
    if (c < 128) { i++; continue; }
    size_t width = c < 194 || c > 244 ? 0 : c < 224 ? 2 : c < 240 ? 3 : 4;
    if (!width || size - i < width) return 0;
    if ((c == 224 && s[i+1] < 160) || (c == 237 && s[i+1] >= 160) ||
        (c == 240 && s[i+1] < 144) || (c == 244 && s[i+1] >= 144)) return 0;
    for (size_t k = 1; k < width; k++) if ((s[i+k] & 192) != 128) return 0;
    i += width;
  }
  return 1;
}
static int read_file(const char *path, const char **out, int line) {
  FILE *file = open_file(path, "rb");
  if (file) {
    size_t size, ok;
    char *data = read_all(file, &size, line);
    ok = !ferror(file);
    fclose(file);
    if (ok) {
      ok = valid_text((unsigned char *)data, size);
      *out = ok ? copy_span(data, size, line) : join_text(path, " is not UTF-8 text", line);
      free(data);
      return (int)ok;
    }
    free(data);
  }
  *out = join_text("Cannot read ", path, line);
  return 0;
}
static int write_file(const char *path, const char *text, const char **out, int line) {
  FILE *file = open_file(path, "wb");
  if (file) {
    size_t size = strlen(text);
    int ok = fwrite(text, 1, size, file) == size;
    if (!fclose(file) && ok) return 1;
  }
  *out = join_text("Cannot write ", path, line);
  return 0;
}
static int read_line(const char **out, int line) {
  static char *buf;
  static size_t room;
  size_t size = 0;
  int ch;
  fflush(stdout);
  if (line_values) return 0;
  while ((ch = getchar()) != EOF && ch != '\n') {
    if (!ch) fault(line, "Expected text without NUL bytes");
    if (size == room) {
      buf = realloc(buf, room = room ? room * 2 : 128);
      if (!buf) fault(line, "Allocation failed");
    }
    buf[size++] = (char)ch;
  }
  if (ferror(stdin)) fault(line, "Cannot read standard input");
  if (ch == EOF && !size) return 0;
  if (size && buf[size-1] == '\r') size--;
  *out = copy_span(size ? buf : "", size, line);
  return 1;
}
`;
