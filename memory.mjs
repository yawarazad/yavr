// The native runtime collects only at compiler-inserted safe points. Calls
// can therefore allocate into a partially built result without a moving heap.
export const memoryRuntime = String.raw`
// Keep one copy of the less common paths. Copies in each caller slow the build.
#define SLOW __attribute__((noinline))
typedef struct allocation {
  struct allocation *next;
  size_t size;
  // List storage counts the elements written so far. Other blocks keep 0.
  int64_t used;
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
// Values can nest without limit. Visit them from a list, not by recursion.
typedef struct { YTrace visit; const void *address; } YWork;
static YWork *work;
static size_t work_count, work_capacity;

static void gc_push(YTrace visit, const void *address) {
  if (work_count == work_capacity) {
    work_capacity = work_capacity ? work_capacity * 2 : 64;
    work = work_capacity > SIZE_MAX / sizeof(*work) ? NULL : realloc(work, work_capacity * sizeof(*work));
    if (!work) fault(0, "Allocation failed");
  }
  work[work_count++] = (YWork){visit, address};
}
static void (*before_release)(void);
static void release_all(void) {
  // Handles from C libraries close first, while their values still exist.
  if (before_release) before_release();
  free(text_roots);
  free(work);
  while (blocks) {
    allocation *old = blocks;
    blocks = old->next;
    free(old);
  }
}
static SLOW void *allocate(size_t bytes, int line) {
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
static int64_t list_used(const void *items, int64_t length) {
  int64_t used = header(items)->used;
  return used > length ? used : length;
}
// A function value starts with its captured values, which start with a visitor.
static void trace_fn(const void *address) {
  const void *env = *(const void *const *)address;
  if (mark_block(env)) gc_push(*(const YTrace *)env, env);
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
static SLOW void collect(const YRoot *roots) {
  if (!blocks) return;
  text_count = 0;
  for (const YRoot *r = roots; r; r = r->parent) {
    if (r->trace) r->trace(r->address);
    else mark_block(r->address);
    while (work_count) {
      YWork next = work[--work_count];
      next.visit(next.address);
    }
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
// Calls may nest until the stack is nearly full. Programs ask for up to 64 MiB
// and keep a quarter of what they get for the C library and the collector.
export const stackRuntime = String.raw`
// The YAVR command links Windows programs with a stack this large.
#ifndef YAVR_STACK
#ifdef _WIN32
#define YAVR_STACK (1024 * 1024)
#else
#define YAVR_STACK (64 * 1024 * 1024)
#endif
#endif
static uintptr_t stack_floor;
#define GUARD(line) \
  if ((uintptr_t)__builtin_frame_address(0) < stack_floor) fault(line, "Recursion limit exceeded")
static void stack_init(void) {
  uintptr_t here = (uintptr_t)__builtin_frame_address(0);
  size_t size = YAVR_STACK;
#ifdef __APPLE__
  // The size is fixed before a program starts.
  size = pthread_get_stacksize_np(pthread_self());
#elif !defined(_WIN32) && !defined(__wasm__)
  struct rlimit limit;
  if (getrlimit(RLIMIT_STACK, &limit)) size = 4 * 1024 * 1024;
  else {
    if (limit.rlim_cur != RLIM_INFINITY && limit.rlim_cur < size) {
      struct rlimit more = limit;
      more.rlim_cur = limit.rlim_max == RLIM_INFINITY || limit.rlim_max > size ? size : limit.rlim_max;
      if (!setrlimit(RLIMIT_STACK, &more)) limit = more;
    }
    if (limit.rlim_cur != RLIM_INFINITY && limit.rlim_cur < size) size = limit.rlim_cur;
  }
#endif
  size -= size / 4;
  stack_floor = here > size ? here - size : 1;
}
`;
