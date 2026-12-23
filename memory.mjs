// The native runtime collects only at compiler-inserted safe points. Calls
// can therefore allocate into a partially built result without a moving heap.
export const memoryRuntime = String.raw`
typedef struct allocation {
  struct allocation *next;
  size_t size;
  unsigned marked, pinned;
  max_align_t data[];
} allocation;
typedef void (*YTrace)(const void *);
typedef struct YRoot {
  const struct YRoot *parent;
  const void *address;
  YTrace trace;
} YRoot;

static allocation *blocks;
enum { MIN_GROWTH = 512 * 1024 };
static size_t heap_bytes, next_gc = MIN_GROWTH;
static int cleanup_registered;
static uintptr_t *text_roots;
static size_t text_count, text_capacity;

static void release_all(void) {
  free(text_roots);
  while (blocks) {
    allocation *old = blocks;
    blocks = old->next;
    free(old);
  }
}
static void *allocate(size_t bytes, int line) {
  if (bytes > SIZE_MAX - sizeof(allocation) ||
      heap_bytes > SIZE_MAX - sizeof(allocation) - bytes)
    fault(line, "Allocation size overflow");
  if (!cleanup_registered) {
    if (atexit(release_all)) fault(line, "Cannot register cleanup");
    cleanup_registered = 1;
  }
  allocation *block = malloc(sizeof(*block) + bytes);
  if (!block) fault(line, "Allocation failed");
  *block = (allocation){.next=blocks, .size=bytes};
  blocks = block;
  heap_bytes += sizeof(*block) + bytes;
  return block->data;
}
// Only list storage, map nodes, payloads and traversal arrays use this
// path. These pointers always refer to the start of a managed allocation.
static allocation *header(const void *data) {
  return (allocation *)((const unsigned char *)data - offsetof(allocation, data));
}
static int mark_block(const void *data) {
  if (!data || header(data)->marked) return 0;
  header(data)->marked = 1;
  return 1;
}
// The command input cache must remain available for a later args() or lines().
static void *permanent(size_t bytes, int line) {
  void *data = allocate(bytes, line);
  header(data)->pinned = 1;
  return data;
}
// Text can point inside a buffer (split, words, trim), into argv or at a
// literal. Never read a header before a text pointer. Sort the live addresses
// once, then check whether each unmarked block contains any of them.
static void trace_text(const void *address) {
  if (text_count == text_capacity) {
    if (text_capacity > SIZE_MAX / sizeof(uintptr_t) / 2)
      fault(0, "Too many text references");
    text_capacity = text_capacity ? text_capacity * 2 : 64;
    void *values = realloc(text_roots, text_capacity * sizeof(uintptr_t));
    if (!values) fault(0, "Allocation failed");
    text_roots = values;
  }
  text_roots[text_count++] = (uintptr_t)*(const char *const *)address;
}
static int address_order(const void *left, const void *right) {
  uintptr_t a = *(const uintptr_t *)left, b = *(const uintptr_t *)right;
  return (a > b) - (a < b);
}
static int has_text(const allocation *block) {
  uintptr_t start = (uintptr_t)block->data;
  size_t lo = 0, hi = text_count;
  while (lo < hi) {
    size_t mid = lo + (hi - lo) / 2;
    if (text_roots[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  return lo < text_count && text_roots[lo] - start < block->size;
}
static void collect(const YRoot *roots) {
  if (!blocks) return;
  text_count = 0;
  for (const YRoot *r = roots; r; r = r->parent) {
    if (r->trace) r->trace(r->address);
    else mark_block(r->address);
  }
  if (text_roots && text_count > 1)
    qsort(text_roots, text_count, sizeof(*text_roots), address_order);
  allocation **link = &blocks;
  while (*link) {
    allocation *block = *link;
    if (block->pinned || block->marked || has_text(block)) {
      block->marked = 0;
      link = &block->next;
    } else {
      *link = block->next;
      heap_bytes -= sizeof(*block) + block->size;
      free(block);
    }
  }
  // Drop oversized scratch storage when the working set shrinks.
  if (text_capacity > 64 && text_count < text_capacity / 4) {
    free(text_roots);
    text_roots = NULL;
    text_capacity = 0;
  }
  size_t growth = heap_bytes > MIN_GROWTH ? heap_bytes : MIN_GROWTH;
  next_gc = growth > SIZE_MAX - heap_bytes ? SIZE_MAX : heap_bytes + growth;
}
static inline void gc_poll(const YRoot *roots) {
#ifndef YAVR_GC_STRESS
  if (heap_bytes < next_gc) return;
#endif
  collect(roots);
}
`;
