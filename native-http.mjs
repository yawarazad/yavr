// HTTP for native programs and the standalone CLI. toolchain/build.py copies
// this text into a C++ file, so it stays within the subset both languages share.
// toolchain/source-http.mjs follows the same rules for the Node.js launcher.
//
// The service listens on this computer only and answers one request at a time.
// It reads up to 64 connections side by side, so a slow client cannot hold up
// the others. Malformed and oversized requests never reach the program.
export const httpRuntime = String.raw`
typedef struct { char *name, *value; } y_pair;
typedef struct {
  char *method, *path, *body;
  y_pair *query, *headers;
  size_t queries, header_count;
} y_request;
typedef struct { int64_t status; char *type, *body; } y_response;
static char http_problem[600];
static const char *http_about(const char *before, const char *url, const char *after) {
  snprintf(http_problem, sizeof(http_problem), "%s%.500s%s", before, url, after);
  return http_problem;
}
static void http_pairs_free(y_pair *pairs, size_t count) {
  for (size_t i = 0; i < count; i++) { free(pairs[i].name); free(pairs[i].value); }
  free(pairs);
}
static void http_request_free(y_request *r) {
  free(r->method); free(r->path); free(r->body);
  http_pairs_free(r->query, r->queries);
  http_pairs_free(r->headers, r->header_count);
  memset(r, 0, sizeof(*r));
}
#if defined(__wasm__)
static const char *http_next(int64_t port, y_request *out) {
  (void)port; (void)out;
  return "HTTP is unavailable here";
}
static const char *http_reply(int64_t status, const char *type, const char *body) {
  (void)status; (void)type; (void)body;
  return "No request is waiting for an answer";
}
static const char *http_fetch(const char *method, const char *url, const y_pair *headers,
                              size_t count, const char *body, y_response *out) {
  (void)method; (void)url; (void)headers; (void)count; (void)body; (void)out; (void)http_about;
  return "HTTP is unavailable here";
}
static void http_fetch_all(const char *const *urls, size_t count, y_response *out, char **problems) {
  (void)urls; (void)out;
  for (size_t i = 0; i < count; i++) problems[i] = strdup("HTTP is unavailable here");
}
#else
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <wchar.h>
#define poll WSAPoll
#define MSG_NOSIGNAL 0
#define SHUT_WR SD_SEND
#define strcasecmp _stricmp
typedef ULONG nfds_t;
static int http_interrupted(void) { return WSAGetLastError() == WSAEINTR; }
static int http_again(void) { return WSAGetLastError() == WSAEWOULDBLOCK; }
static void http_close(int fd) { closesocket((SOCKET)fd); }
static void http_prepare(int fd) {
  u_long on = 1;
  ioctlsocket((SOCKET)fd, FIONBIO, &on);
  SetHandleInformation((HANDLE)(SOCKET)fd, HANDLE_FLAG_INHERIT, 0);
}
static int http_sockets(void) {
  static int ready;
  WSADATA about;
  if (!ready) ready = !WSAStartup(MAKEWORD(2, 2), &about);
  return ready;
}
#else
#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <signal.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
static int http_interrupted(void) { return errno == EINTR; }
static int http_again(void) { return errno == EAGAIN || errno == EWOULDBLOCK; }
static void http_close(int fd) { close(fd); }
static void http_prepare(int fd) {
  fcntl(fd, F_SETFD, FD_CLOEXEC);
  fcntl(fd, F_SETFL, O_NONBLOCK);
}
static int http_sockets(void) { return 1; }
#endif
enum { HTTP_CONNECTIONS = 64, HTTP_HEAD = 16384, HTTP_BODY = 1048576, HTTP_FIELDS = 100,
       HTTP_SECONDS = 10, HTTP_TOGETHER = 8 };
typedef struct {
  int fd, draining;
  char *data;
  size_t size, room;
  double deadline;
} y_connection;
static y_connection http_open[HTTP_CONNECTIONS];
static size_t http_count;
static int http_listener = -1, http_pending = -1, http_headless;
static int64_t http_port;

static double http_now(void) {
#ifdef _WIN32
  return (double)GetTickCount64() / 1000;
#else
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (double)t.tv_sec + (double)t.tv_nsec / 1e9;
#endif
}
static void *http_memory(void *old, size_t size) {
  void *p = realloc(old, size ? size : 1);
  if (!p) { fputs("Allocation failed\n", stderr); exit(3); }
  return p;
}
static char *http_copy(const char *s, size_t size) {
  char *out = (char *)http_memory(NULL, size + 1);
  if (size) memcpy(out, s, size);
  out[size] = 0;
  return out;
}
static int http_text(const char *data, size_t size) {
  const unsigned char *s = (const unsigned char *)data;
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
static int http_token(const char *s, size_t size) {
  for (size_t i = 0; i < size; i++) {
    unsigned char c = (unsigned char)s[i];
    if (!((c >= '0' && c <= '9') || ((c | 32) >= 'a' && (c | 32) <= 'z') ||
          (c && strchr("!#$%&'*+-.^_|~", c)) || c == 96)) return 0;
  }
  return size > 0;
}
static int http_hex(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  c = (char)(c | 32);
  return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}
// Undo percent encoding. Return NULL if the result is not text.
static char *http_decode(const char *s, size_t size, int plus) {
  char *out = (char *)http_memory(NULL, size + 1);
  size_t n = 0;
  for (size_t i = 0; i < size; i++) {
    char c = s[i];
    if (c == '%') {
      int a = size - i > 2 ? http_hex(s[i+1]) : -1, b = size - i > 2 ? http_hex(s[i+2]) : -1;
      if (a < 0 || b < 0) { free(out); return NULL; }
      c = (char)(a * 16 + b);
      i += 2;
    } else if (c == '+' && plus) c = ' ';
    out[n++] = c;
  }
  if (!http_text(out, n)) { free(out); return NULL; }
  out[n] = 0;
  return out;
}
static void http_add(y_pair **pairs, size_t *count, char *name, char *value) {
  *pairs = (y_pair *)http_memory(*pairs, (*count + 1) * sizeof(y_pair));
  (*pairs)[*count].name = name;
  (*pairs)[(*count)++].value = value;
}
static int http_climbs(const char *path) {
  for (const char *s = path; (s = strstr(s, "..")); s += 2)
    if ((s == path || s[-1] == '/') && (!s[2] || s[2] == '/')) return 1;
  return 0;
}
// 0 means more data is needed, 1 a complete request and anything else the
// status that refuses it.
static int http_parse(const char *data, size_t size, y_request *out) {
  size_t head = 0;
  while (head + 4 <= size && memcmp(data + head, "\r\n\r\n", 4)) head++;
  if (head + 4 > size) return size > HTTP_HEAD ? 431 : 0;
  if (head > HTTP_HEAD) return 431;
  const char *end = data + head, *s = data;
  const char *line = (const char *)memchr(s, '\r', head + 1);
  const char *gap = (const char *)memchr(s, ' ', (size_t)(line - s));
  if (!gap || gap == s || gap - s > 16) return 400;
  for (const char *p = s; p < gap; p++) if (*p < 'A' || *p > 'Z') return 400;
  const char *target = gap + 1;
  gap = (const char *)memchr(target, ' ', (size_t)(line - target));
  if (!gap || *target != '/' || line - gap != 9 || memcmp(gap, " HTTP/1.", 8) ||
      (gap[8] != '0' && gap[8] != '1')) return 400;
  int modern = gap[8] == '1', hosted = 0;
  for (const char *p = target; p < gap; p++) if (*p < 33 || *p > 126) return 400;
  const char *mark = (const char *)memchr(target, '?', (size_t)(gap - target));
  out->method = http_copy(s, (size_t)(target - 1 - s));
  out->path = http_decode(target, (size_t)((mark ? mark : gap) - target), 0);
  if (!out->path || http_climbs(out->path)) return 400;
  while (mark && mark < gap) {
    const char *from = mark + 1;
    mark = (const char *)memchr(from, '&', (size_t)(gap - from));
    const char *stop = mark ? mark : gap;
    if (stop == from) continue;
    const char *equals = (const char *)memchr(from, '=', (size_t)(stop - from));
    char *name = http_decode(from, (size_t)((equals ? equals : stop) - from), 1);
    char *value = equals ? http_decode(equals + 1, (size_t)(stop - equals - 1), 1) : http_copy("", 0);
    if (!name || !value || out->queries >= HTTP_FIELDS) { free(name); free(value); return 400; }
    http_add(&out->query, &out->queries, name, value);
  }
  size_t length = 0;
  int sized = 0;
  for (s = line + 2; s < end + 2; s = line + 2) {
    line = s;
    while (line[0] != '\r' || line[1] != '\n') line++;
    const char *colon = (const char *)memchr(s, ':', (size_t)(line - s));
    if (!colon || !http_token(s, (size_t)(colon - s)) || out->header_count >= HTTP_FIELDS) return 400;
    const char *from = colon + 1, *to = line;
    while (from < to && (*from == ' ' || *from == '\t')) from++;
    while (to > from && (to[-1] == ' ' || to[-1] == '\t')) to--;
    if (!http_text(from, (size_t)(to - from))) return 400;
    for (const char *p = from; p < to; p++)
      if (((unsigned char)*p < 32 && *p != '\t') || *p == 127) return 400;
    char *name = http_copy(s, (size_t)(colon - s));
    for (char *p = name; *p; p++) if (*p >= 'A' && *p <= 'Z') *p = (char)(*p + 32);
    size_t old = 0;
    while (old < out->header_count && strcmp(out->headers[old].name, name)) old++;
    if (old < out->header_count) {
      int single = !strcmp(name, "host") || !strcmp(name, "content-length");
      free(name);
      if (single) return 400;
      size_t had = strlen(out->headers[old].value), more = (size_t)(to - from);
      char *joined = (char *)http_memory(out->headers[old].value, had + more + 3);
      memcpy(joined + had, ", ", 2);
      memcpy(joined + had + 2, from, more);
      joined[had + 2 + more] = 0;
      out->headers[old].value = joined;
      continue;
    }
    http_add(&out->headers, &out->header_count, name, http_copy(from, (size_t)(to - from)));
    if (!strcmp(name, "host")) hosted = 1;
    if (!strcmp(name, "transfer-encoding")) return 501;
    if (!strcmp(name, "content-length")) {
      sized = 1;
      if (from == to || to - from > 15) return 400;
      for (const char *p = from; p < to; p++) {
        if (*p < '0' || *p > '9') return 400;
        length = length * 10 + (size_t)(*p - '0');
      }
    }
  }
  if (modern && !hosted) return 400;
  if (sized && length > HTTP_BODY) return 413;
  if (size - head - 4 < length) return 0;
  if (!http_text(end + 4, length)) return 400;
  out->body = http_copy(end + 4, length);
  return 1;
}
static void http_send_all(int fd, const char *data, size_t size) {
  double deadline = http_now() + HTTP_SECONDS;
  while (size) {
    ptrdiff_t n = send(fd, data, size > 1048576 ? 1048576 : (int)size, MSG_NOSIGNAL);
    if (n > 0) { data += n; size -= (size_t)n; continue; }
    if (n < 0 && http_interrupted()) continue;
    double left = deadline - http_now();
    if (n == 0 || !http_again() || left <= 0) return;
    struct pollfd wait;
    memset(&wait, 0, sizeof(wait));
    wait.fd = fd;
    wait.events = POLLOUT;
    poll(&wait, 1, (int)(left * 1000) + 1);
  }
}
static void http_write(int fd, int64_t status, const char *type, const char *body, int headless) {
  char head[512];
  size_t size = strlen(body);
  int empty = status == 204 || status == 304;
  int n = empty
    ? snprintf(head, sizeof(head), "HTTP/1.1 %d \r\nConnection: close\r\n\r\n", (int)status)
    : snprintf(head, sizeof(head),
        "HTTP/1.1 %d \r\nContent-Type: %s%s\r\nContent-Length: %zu\r\nConnection: close\r\n\r\n",
        (int)status, type,
        !strncmp(type, "text/", 5) && !strstr(type, "charset") ? "; charset=utf-8" : "", size);
  http_send_all(fd, head, (size_t)n);
  if (!empty && !headless) http_send_all(fd, body, size);
}
// Connections stay in the order they arrived, so that nobody waits for ever.
static void http_forget(size_t i) {
  free(http_open[i].data);
  http_count--;
  memmove(&http_open[i], &http_open[i + 1], (http_count - i) * sizeof(*http_open));
}
static void http_drop(size_t i) {
  http_close(http_open[i].fd);
  http_forget(i);
}
// Refuse a request, then read what the client is still sending for a moment.
// Closing at once could discard the answer before the client sees it.
static void http_refuse(size_t i, int status) {
  y_connection *c = &http_open[i];
  http_write(c->fd, status, "text/plain", status == 413 ? "Request too large\n" :
    status == 431 ? "Headers too large\n" : status == 408 ? "Request timed out\n" :
    status == 501 ? "Send a Content-Length\n" : "Bad request\n", 0);
  shutdown(c->fd, SHUT_WR);
  c->draining = 1;
  c->deadline = http_now() + 1;
}
static int http_setup(int64_t port) {
  if (!http_sockets()) return 0;
  int fd = (int)socket(AF_INET, SOCK_STREAM, 0), on = 1;
  if (fd < 0) return 0;
  struct sockaddr_in address;
  memset(&address, 0, sizeof(address));
  address.sin_family = AF_INET;
  address.sin_port = htons((uint16_t)port);
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  http_prepare(fd);
#ifdef _WIN32
  // Here SO_REUSEADDR would let another program take the same port.
  setsockopt(fd, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char *)&on, sizeof(on));
#else
  setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, sizeof(on));
#endif
  if (bind(fd, (struct sockaddr *)&address, sizeof(address)) || listen(fd, 128)) {
    http_close(fd);
    return 0;
  }
  http_listener = fd;
  http_port = port;
  return 1;
}
// Read one connection. 1 means that out holds a complete request.
static int http_read(size_t i, y_request *out) {
  y_connection *c = &http_open[i];
  for (int turn = 0; turn < 64; turn++) {
    char chunk[16384];
    ptrdiff_t n = recv(c->fd, chunk, sizeof(chunk), 0);
    if (n < 0 && http_interrupted()) continue;
    if (n < 0 && http_again()) return 0;
    if (n <= 0) { http_drop(i); return 0; }
    if (c->draining) continue;
    if (c->room - c->size < (size_t)n)
      c->data = (char *)http_memory(c->data, c->room = c->size * 2 + (size_t)n);
    memcpy(c->data + c->size, chunk, (size_t)n);
    c->size += (size_t)n;
    int state = http_parse(c->data, c->size, out);
    if (state == 1) return 1;
    http_request_free(out);
    if (state) { http_refuse(i, state); return 0; }
  }
  return 0;
}
static const char *http_reply(int64_t status, const char *type, const char *body) {
  if (http_pending < 0) return "No request is waiting for an answer";
  if (status < 200 || status > 599) return "Use a status from 200 to 599";
  size_t size = strlen(type);
  int valid = size > 0 && size <= 200;
  for (size_t i = 0; i < size; i++) if (type[i] < 32 || type[i] > 126) valid = 0;
  if (!valid) return "Use a content type such as text/plain";
  http_write(http_pending, status, type, body, http_headless);
  http_close(http_pending);
  http_pending = -1;
  return NULL;
}
static const char *http_next(int64_t port, y_request *out) {
  memset(out, 0, sizeof(*out));
  if (http_pending >= 0) http_reply(500, "text/plain", "No answer\n");
  if (port < 1 || port > 65535) return "Use a port from 1 to 65535";
  if (http_listener < 0 && !http_setup(port)) {
    snprintf(http_problem, sizeof(http_problem), "Cannot listen on port %d", (int)port);
    return http_problem;
  }
  if (port != http_port) {
    snprintf(http_problem, sizeof(http_problem), "Already listening on port %d", (int)http_port);
    return http_problem;
  }
  for (;;) {
    struct pollfd watch[HTTP_CONNECTIONS + 1];
    double now = http_now(), wake = now + 3600;
    for (size_t i = http_count; i-- > 0;) {
      y_connection *c = &http_open[i];
      if (c->deadline <= now) {
        if (c->draining || !c->size) { http_drop(i); continue; }
        http_refuse(i, 408);
      }
      if (c->deadline < wake) wake = c->deadline;
    }
    size_t count = http_count;
    for (size_t i = 0; i < count; i++) {
      watch[i].fd = http_open[i].fd;
      watch[i].events = POLLIN;
      watch[i].revents = 0;
    }
    watch[count].fd = count < HTTP_CONNECTIONS ? http_listener : -1;
    watch[count].events = POLLIN;
    watch[count].revents = 0;
    if (poll(watch, (nfds_t)count + 1, (int)((wake - now) * 1000) + 1) < 0) continue;
    if (watch[count].revents)
      while (http_count < HTTP_CONNECTIONS) {
        int fd = (int)accept(http_listener, NULL, NULL);
        if (fd < 0) break;
        http_prepare(fd);
        y_connection *c = &http_open[http_count++];
        memset(c, 0, sizeof(*c));
        c->fd = fd;
        c->deadline = http_now() + HTTP_SECONDS;
      }
    // The oldest goes first. Reading can drop a connection, which moves the
    // later ones down.
    for (size_t k = 0, i = 0; k < count; k++) {
      size_t before = http_count;
      if (watch[k].revents && http_read(i, out)) {
        http_pending = http_open[i].fd;
        http_headless = !strcmp(out->method, "HEAD");
        http_forget(i);
        return NULL;
      }
      if (http_count == before) i++;
    }
  }
}
static void http_option(FILE *file, const char *name, const char *value) {
  fprintf(file, "%s = \"", name);
  for (const char *s = value; *s; s++) {
    if (*s == '\n') fputs("\\n", file);
    else if (*s == '\r') fputs("\\r", file);
    else if (*s == '\t') fputs("\\t", file);
    else { if (*s == '"' || *s == '\\') fputc('\\', file); fputc(*s, file); }
  }
  fputs("\"\n", file);
}
// curl supplies certificates, proxies and HTTP/2. Its options travel through a
// pipe, which keeps tokens out of the process list.
#ifdef _WIN32
typedef HANDLE y_process;
#else
typedef pid_t y_process;
#endif
typedef struct { y_process pid; int fd; char *data; size_t used, room, which; } y_transfer;
// Start curl with a pipe to its input and one from its output.
static FILE *http_curl(y_transfer *out) {
#ifdef _WIN32
  HANDLE in[2], back[2];
  wchar_t program[MAX_PATH + 16], command[] = L"curl -q -K -";
  UINT size = GetSystemDirectoryW(program, MAX_PATH);
  // Windows has its own curl. A program in the current folder is never used.
  if (!size || size >= MAX_PATH) return NULL;
  wcscpy(program + size, L"\\curl.exe");
  if (!CreatePipe(&in[0], &in[1], NULL, 0)) return NULL;
  if (!CreatePipe(&back[0], &back[1], NULL, 0)) { CloseHandle(in[0]); CloseHandle(in[1]); return NULL; }
  SECURITY_ATTRIBUTES shared = {sizeof(shared), NULL, TRUE};
  HANDLE quiet = CreateFileW(L"NUL", GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &shared, OPEN_EXISTING, 0, NULL);
  SetHandleInformation(in[0], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
  SetHandleInformation(back[1], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
  STARTUPINFOW start;
  PROCESS_INFORMATION made;
  memset(&start, 0, sizeof(start));
  start.cb = sizeof(start);
  start.dwFlags = STARTF_USESTDHANDLES;
  start.hStdInput = in[0];
  start.hStdOutput = back[1];
  start.hStdError = quiet;
  BOOL ok = CreateProcessW(program, command, NULL, NULL, TRUE, CREATE_NO_WINDOW, NULL, NULL, &start, &made);
  CloseHandle(in[0]); CloseHandle(back[1]); CloseHandle(quiet);
  if (!ok) { CloseHandle(in[1]); CloseHandle(back[0]); return NULL; }
  CloseHandle(made.hThread);
  out->pid = made.hProcess;
  out->fd = _open_osfhandle((intptr_t)back[0], _O_RDONLY | _O_BINARY);
  return _fdopen(_open_osfhandle((intptr_t)in[1], _O_BINARY), "wb");
#else
  int in[2], back[2];
  if (pipe(in)) return NULL;
  if (pipe(back)) { close(in[0]); close(in[1]); return NULL; }
  for (int i = 0; i < 2; i++) { fcntl(in[i], F_SETFD, FD_CLOEXEC); fcntl(back[i], F_SETFD, FD_CLOEXEC); }
  fflush(NULL);
  pid_t pid = fork();
  if (!pid) {
    int quiet = open("/dev/null", O_WRONLY);
    dup2(in[0], 0); dup2(back[1], 1); dup2(quiet, 2);
    signal(SIGPIPE, SIG_DFL);
    execlp("curl", "curl", "-q", "-K", "-", (char *)NULL);
    _exit(127);
  }
  close(in[0]); close(back[1]);
  if (pid < 0) { close(in[1]); close(back[0]); return NULL; }
  out->pid = pid;
  out->fd = back[0];
  return fdopen(in[1], "w");
#endif
}
// The exit code of curl, or -1.
static int http_finished(y_transfer *t) {
#ifdef _WIN32
  DWORD code = 1;
  _close(t->fd);
  WaitForSingleObject(t->pid, INFINITE);
  GetExitCodeProcess(t->pid, &code);
  CloseHandle(t->pid);
  return (int)code;
#else
  int status;
  close(t->fd);
  while (waitpid(t->pid, &status, 0) < 0 && errno == EINTR) {}
  return WIFEXITED(status) ? WEXITSTATUS(status) : -1;
#endif
}
static const char *http_begin(const char *method, const char *url, const y_pair *headers,
                              size_t count, const char *body, y_transfer *out) {
  memset(out, 0, sizeof(*out));
  int get = !method, typed = 0;
  if (get) method = "GET";
  if (strcmp(method, "GET") && strcmp(method, "POST") && strcmp(method, "PUT") &&
      strcmp(method, "PATCH") && strcmp(method, "DELETE"))
    return "Use GET, POST, PUT, PATCH or DELETE";
  size_t size = strlen(url), prefix = !strncmp(url, "http://", 7) ? 7 : !strncmp(url, "https://", 8) ? 8 : 0;
  int valid = prefix && size > prefix;
  for (size_t i = 0; i < size; i++) if (url[i] < 33 || url[i] > 126) valid = 0;
  if (!valid) return "Use an http or https address without spaces";
  for (size_t i = 0; i < count; i++) {
    if (!http_token(headers[i].name, strlen(headers[i].name))) return "Check the names of the request headers";
    for (const char *s = headers[i].value; *s; s++)
      if ((unsigned char)*s < 32 || *s == 127) return "Check the values of the request headers";
    if (!strcasecmp(headers[i].name, "content-type")) typed = 1;
  }
#ifndef _WIN32
  struct sigaction ignore, before;
  memset(&ignore, 0, sizeof(ignore));
  ignore.sa_handler = SIG_IGN;
#endif
  FILE *config = http_curl(out);
  if (!config) return http_about("Cannot reach ", url, "");
#ifndef _WIN32
  sigaction(SIGPIPE, &ignore, &before);
#endif
  fputs("silent\ngloboff\nproto = \"=http,https\"\nproto-redir = \"=http,https\"\nconnect-timeout = 10\n"
        "max-time = 30\nmax-filesize = 16777216\nheader = \"Expect:\"\n"
        "write-out = \"\\n%{http_code} %{content_type}\"\n", config);
  http_option(config, "url", url);
  if (get) fputs("location\nmax-redirs = 5\n", config);
  else http_option(config, "request", method);
  for (size_t i = 0; i < count; i++) {
    fputs("header = \"", config);
    fputs(headers[i].name, config);
    // curl spells a header with an empty value using a semicolon.
    fputs(*headers[i].value ? ": " : ";", config);
    for (const char *s = headers[i].value; *s; s++) {
      if (*s == '"' || *s == '\\') fputc('\\', config);
      fputc(*s, config);
    }
    fputs("\"\n", config);
  }
  if (!get && (*body || (strcmp(method, "GET") && strcmp(method, "DELETE")))) {
    if (!typed) fputs("header = \"Content-Type: text/plain; charset=utf-8\"\n", config);
    http_option(config, "data-raw", body);
  }
  fclose(config);
#ifndef _WIN32
  sigaction(SIGPIPE, &before, NULL);
#endif
  return NULL;
}
// Read what has arrived. Answer 0 once everything has.
static int http_more(y_transfer *t) {
  if (t->room - t->used < 4096)
    t->data = (char *)http_memory(t->data, t->room = t->room ? t->room * 2 : 16384);
  ptrdiff_t n = read(t->fd, t->data + t->used, t->room - t->used - 1);
  if (n > 0) t->used += (size_t)n;
  return n > 0 || (n < 0 && errno == EINTR);
}
static const char *http_end(const char *url, y_transfer *t, y_response *out) {
  char *data = t->data;
  size_t used = t->used;
  int code = http_finished(t);
  const char *problem = NULL;
  size_t tail = used;
  while (tail && data[tail-1] != '\n') tail--;
  if (code == 127) problem = "Install curl to use HTTP";
  else if (code == 28) problem = http_about("Timed out waiting for ", url, "");
  else if (code == 60) problem = http_about("Cannot verify the certificate of ", url, "");
  else if (code == 63) problem = http_about("", url, " sent more than 16 MiB");
  else if (code || !tail) problem = http_about("Cannot reach ", url, "");
  else if (!http_text(data, used)) problem = http_about("", url, " did not send UTF-8 text");
  if (!problem) {
    data[used] = 0;
    out->status = atoi(data + tail);
    const char *type = strchr(data + tail, ' ');
    out->type = http_copy(type ? type + 1 : "", type ? strlen(type + 1) : 0);
    out->body = http_copy(data, tail - 1);
  }
  free(data);
  return problem;
}
static const char *http_fetch(const char *method, const char *url, const y_pair *headers,
                              size_t count, const char *body, y_response *out) {
  y_transfer t;
  memset(out, 0, sizeof(*out));
  const char *problem = http_begin(method, url, headers, count, body, &t);
  if (problem) return problem;
  while (http_more(&t)) {}
  return http_end(url, &t, out);
}
// Fetch several addresses side by side. Each has a response or a problem.
static void http_fetch_all(const char *const *urls, size_t count, y_response *out, char **problems) {
  y_transfer active[HTTP_TOGETHER];
  size_t busy = 0, next = 0;
  while (next < count || busy) {
    while (busy < HTTP_TOGETHER && next < count) {
      memset(&out[next], 0, sizeof(*out));
      const char *problem = http_begin(NULL, urls[next], NULL, 0, "", &active[busy]);
      problems[next] = problem ? http_copy(problem, strlen(problem)) : NULL;
      if (!problem) active[busy++].which = next;
      next++;
    }
#ifdef _WIN32
    // Pipes cannot be watched together here. The others keep running while one
    // is read.
    if (!busy) continue;
    while (http_more(&active[0])) {}
    size_t done = active[0].which;
    const char *failed = http_end(urls[done], &active[0], &out[done]);
    if (failed) problems[done] = http_copy(failed, strlen(failed));
    active[0] = active[--busy];
#else
    struct pollfd fds[HTTP_TOGETHER];
    for (size_t i = 0; i < busy; i++) {
      fds[i].fd = active[i].fd;
      fds[i].events = POLLIN;
      fds[i].revents = 0;
    }
    if (!busy || poll(fds, (nfds_t)busy, -1) < 0) continue;
    for (size_t i = busy; i--;) {
      if (!fds[i].revents || http_more(&active[i])) continue;
      size_t k = active[i].which;
      const char *problem = http_end(urls[k], &active[i], &out[k]);
      if (problem) problems[k] = http_copy(problem, strlen(problem));
      active[i] = active[--busy];
    }
#endif
  }
}
#endif
`;
// Move values between the C runtime above and a program's own maps.
export const httpValues = String.raw`
static YMap http_map(const y_pair *pairs, size_t count, int line) {
  YMap map = {0};
  for (size_t i = 0; i < count; i++) {
    const char *value = copy_span(pairs[i].value, strlen(pairs[i].value), line);
    map = map_set(map, copy_span(pairs[i].name, strlen(pairs[i].name), line), &value, sizeof(value), line);
  }
  return map;
}
static const char *http_exchange(const char *method, const char *url, YMap headers,
                                 const char *body, y_response *out, int line) {
  y_pair *pairs = NULL;
  if (headers.length) {
    const YNode **nodes = map_order(headers, line);
    pairs = malloc((size_t)headers.length * sizeof(*pairs));
    if (!pairs) fault(line, "Allocation failed");
    for (int64_t i = 0; i < headers.length; i++) {
      pairs[i].name = (char *)nodes[i]->key;
      pairs[i].value = *(char *const *)nodes[i]->value;
    }
  }
  const char *problem = http_fetch(method, url, pairs, (size_t)headers.length, body, out);
  free(pairs);
  return problem;
}
`;
