// Handles from C libraries. A handle is a managed block holding the C pointer.
// While it is open it stays pinned and listed, so the program can close
// whatever is left when it ends, newest first.
export const foreignRuntime = String.raw`
#ifdef _WIN32
#error "C libraries need Linux"
#endif
#include <dlfcn.h>
typedef struct y_handle {
  void *raw;
  void (*close)(void *);
  struct y_handle *older, *newer;
} y_handle;
static y_handle *newest;
static int foreign_line;
static void handle_close(y_handle *h) {
  void *raw = h->raw;
  if (!raw) return;
  h->raw = NULL;
  if (h->newer) h->newer->older = h->older;
  else newest = h->older;
  if (h->older) h->older->newer = h->newer;
  header(h)->pinned = 0;
  h->close(raw);
}
static void handles_end(void) {
  while (newest) handle_close(newest);
}
static y_handle *handle_new(void *raw, void *close) {
  y_handle *h = allocate(sizeof(*h), foreign_line);
  *h = (y_handle){.raw=raw, .close=(void (*)(void *))close, .older=newest};
  if (newest) newest->newer = h;
  newest = h;
  header(h)->pinned = 1;
  before_release = handles_end;
  return h;
}
static void trace_handle(const void *address) {
  mark_block(*(void *const *)address);
}
static _Noreturn void foreign_fault(const char *name, const char *problem) {
  char message[400];
  snprintf(message, sizeof(message), "%.200s%.180s", name, problem);
  fault(foreign_line, message);
}
static void *handle_raw(const y_handle *h, const char *type) {
  if (!h->raw) foreign_fault(type, " is already closed");
  return h->raw;
}
static int32_t foreign_int(int64_t n, const char *name) {
  if (n < INT32_MIN || n > INT32_MAX) foreign_fault(name, " does not fit in Int32");
  return (int32_t)n;
}
static const char *foreign_text(const char *s, const char *name) {
  if (!s) foreign_fault(name, " returned no text");
  size_t n = strlen(s);
  if (!valid_text((const unsigned char *)s, n)) foreign_fault(name, " returned text that is not UTF-8");
  return copy_span(s, n, foreign_line);
}
static void *foreign_symbol(const char *library, const char *name) {
  void *file = dlopen(library, RTLD_NOW | RTLD_LOCAL);
  if (!file) foreign_fault("Cannot load ", library);
  void *symbol = dlsym(file, name);
  if (!symbol) foreign_fault(name, " is missing from the C library");
  return symbol;
}
`;
