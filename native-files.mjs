// Folders, waiting and dates for native programs. toolchain/build.py copies
// filesRuntime into the standalone CLI, so it stays valid in C and C++.
export const filesRuntime = String.raw`
typedef struct { char *name; const char *kind; int64_t size, modified; } y_file;
static void files_free(y_file *items, size_t count) {
  for (size_t i = 0; i < count; i++) free(items[i].name);
  free(items);
}
#ifdef _WIN32
static int files_info(const char *path, y_file *out) { (void)path; (void)out; return 1; }
static int files_list(const char *path, y_file **out, size_t *count) {
  (void)path; *out = NULL; *count = 0;
  return 1;
}
static int files_make(const char *path) { (void)path; return 1; }
static int files_move(const char *from, const char *to) { (void)from; (void)to; return 1; }
static int files_delete(const char *path) { (void)path; return 1; }
static void files_sleep(int64_t seconds) { (void)seconds; }
#else
#include <dirent.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
static char *files_copy(const char *a, const char *b, const char *c) {
  size_t x = strlen(a), y = strlen(b), z = strlen(c);
  char *out = (char *)malloc(x + y + z + 1);
  if (!out) { fputs("Allocation failed\n", stderr); exit(3); }
  memcpy(out, a, x); memcpy(out + x, b, y); memcpy(out + x + y, c, z + 1);
  return out;
}
// Links are reported as links. Following them could lead a program in circles.
static int files_info(const char *path, y_file *out) {
  struct stat s;
  if (lstat(path, &s)) return 1;
  out->kind = S_ISREG(s.st_mode) ? "file" : S_ISDIR(s.st_mode) ? "folder"
    : S_ISLNK(s.st_mode) ? "link" : "other";
  out->size = S_ISREG(s.st_mode) ? (int64_t)s.st_size : 0;
  out->modified = (int64_t)s.st_mtime;
  size_t end = strlen(path);
  while (end > 1 && path[end-1] == '/') end--;
  size_t start = end;
  while (start && path[start-1] != '/') start--;
  if (start == end) start = 0;
  out->name = files_copy(path + start, "", "");
  out->name[end - start] = 0;
  return 0;
}
static int files_order(const void *a, const void *b) {
  return strcmp(((const y_file *)a)->name, ((const y_file *)b)->name);
}
// 1 means the folder cannot be read and 2 that a name is not UTF-8 text.
static int files_list(const char *path, y_file **out, size_t *count) {
  DIR *dir = opendir(path);
  size_t room = 0;
  int problem = 0;
  *out = NULL;
  *count = 0;
  if (!dir) return 1;
  for (;;) {
    errno = 0;
    struct dirent *item = readdir(dir);
    if (!item) { if (errno) problem = 1; break; }
    if (!strcmp(item->d_name, ".") || !strcmp(item->d_name, "..")) continue;
    if (!files_text((const unsigned char *)item->d_name, strlen(item->d_name))) { problem = 2; break; }
    if (*count == room) {
      y_file *more = (y_file *)realloc(*out, (room = room ? room * 2 : 32) * sizeof(y_file));
      if (!more) { fputs("Allocation failed\n", stderr); exit(3); }
      *out = more;
    }
    char *full = files_copy(path, "/", item->d_name);
    // A file can disappear between listing and looking.
    if (!files_info(full, *out + *count)) (*count)++;
    free(full);
  }
  closedir(dir);
  if (problem) { files_free(*out, *count); *out = NULL; *count = 0; return problem; }
  if (*count) qsort(*out, *count, sizeof(y_file), files_order);
  return 0;
}
static int files_make(const char *path) {
  char *part = files_copy(path, "", "");
  size_t size = strlen(part);
  struct stat s;
  for (size_t i = 1; i <= size; i++)
    if (part[i] == '/' || !part[i]) {
      char kept = part[i];
      part[i] = 0;
      mkdir(part, 0777);
      part[i] = kept;
    }
  int ok = size && !stat(path, &s) && S_ISDIR(s.st_mode);
  free(part);
  return !ok;
}
// 2 means that something is already there. Moving never replaces a file.
static int files_move(const char *from, const char *to) {
  struct stat s;
  if (lstat(from, &s)) return 1;
  if (!lstat(to, &s)) return 2;
  return rename(from, to) != 0;
}
static int files_delete(const char *path) {
  struct stat s;
  if (lstat(path, &s)) return 1;
  return (S_ISDIR(s.st_mode) ? rmdir(path) : unlink(path)) != 0;
}
static void files_sleep(int64_t seconds) {
  struct timespec left = {(time_t)seconds, 0};
  while (nanosleep(&left, &left) && errno == EINTR) {}
}
#endif
`;
export const filesValues = String.raw`
static const char *files_problem(int code, const char *before, const char *path, int line) {
  return code == 2 ? join_text(path, " contains a name that is not UTF-8 text", line)
                   : join_text(before, path, line);
}
`;
// The proleptic Gregorian calendar in UTC, from year 1 to 9999.
export const timeRuntime = String.raw`
#include <time.h>
typedef struct { int64_t part[6]; } y_date;
static int64_t time_days(int64_t year, int64_t month, int64_t day) {
  year -= month <= 2;
  int64_t era = (year >= 0 ? year : year - 399) / 400, of_era = year - era * 400;
  int64_t of_year = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1;
  return era * 146097 + of_era * 365 + of_era / 4 - of_era / 100 + of_year - 719468;
}
static int64_t time_checked(int64_t t, int line) {
  if (t < INT64_C(-62135596800) || t > INT64_C(253402300799))
    fault(line, "Use a time from year 1 to 9999");
  return t;
}
static y_date time_date(int64_t t, int line) {
  time_checked(t, line);
  int64_t days = t / 86400, rest = t % 86400;
  if (rest < 0) { rest += 86400; days--; }
  days += 719468;
  int64_t era = (days >= 0 ? days : days - 146096) / 146097, of_era = days - era * 146097;
  int64_t year = (of_era - of_era / 1460 + of_era / 36524 - of_era / 146096) / 365;
  int64_t of_year = of_era - (365 * year + year / 4 - year / 100);
  int64_t shifted = (5 * of_year + 2) / 153;
  int64_t month = shifted < 10 ? shifted + 3 : shifted - 9;
  return (y_date){{year + era * 400 + (month <= 2), month, of_year - (153 * shifted + 2) / 5 + 1,
                   rest / 3600, rest / 60 % 60, rest % 60}};
}
static int time_make(y_date d, int64_t *out) {
  const int64_t *p = d.part;
  static const int lengths[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (p[0] < 1 || p[0] > 9999 || p[1] < 1 || p[1] > 12) return 0;
  int leap = p[1] == 2 && p[0] % 4 == 0 && (p[0] % 100 || p[0] % 400 == 0);
  if (p[2] < 1 || p[2] > lengths[p[1]-1] + leap || p[3] < 0 || p[3] > 23 ||
      p[4] < 0 || p[4] > 59 || p[5] < 0 || p[5] > 59) return 0;
  *out = time_days(p[0], p[1], p[2]) * 86400 + p[3] * 3600 + p[4] * 60 + p[5];
  return 1;
}
static const char *time_digits(const char *s, int count, int64_t *out) {
  *out = 0;
  while (s && count--) {
    if (*s < '0' || *s > '9') return NULL;
    *out = *out * 10 + (*s++ - '0');
  }
  return s;
}
static int time_parse(const char *s, int64_t *out) {
  y_date d = {{0, 0, 0, 0, 0, 0}};
  int64_t shift = 0;
  s = time_digits(s, 4, &d.part[0]);
  if (!s || *s != '-' || !(s = time_digits(s + 1, 2, &d.part[1]))) return 0;
  if (*s != '-' || !(s = time_digits(s + 1, 2, &d.part[2]))) return 0;
  if (*s) {
    if ((*s != ' ' && *s != 'T') || !(s = time_digits(s + 1, 2, &d.part[3]))) return 0;
    if (*s != ':' || !(s = time_digits(s + 1, 2, &d.part[4]))) return 0;
    if (*s == ':' && !(s = time_digits(s + 1, 2, &d.part[5]))) return 0;
    if (*s == 'Z') s++;
    else if (*s == '+' || *s == '-') {
      int64_t hours, minutes, sign = *s == '-' ? 1 : -1;
      if (!(s = time_digits(s + 1, 2, &hours)) || *s != ':' ||
          !(s = time_digits(s + 1, 2, &minutes)) || hours > 23 || minutes > 59) return 0;
      shift = sign * (hours * 3600 + minutes * 60);
    }
  }
  if (*s || !time_make(d, out)) return 0;
  *out += shift;
  return *out >= INT64_C(-62135596800) && *out <= INT64_C(253402300799);
}
static const char *time_text(int64_t t, int line) {
  y_date d = time_date(t, line);
  char *out = allocate(20, line);
  static const int widths[] = {4, 2, 2, 2, 2, 2};
  char *at = out;
  for (int i = 0; i < 6; i++) {
    int64_t n = d.part[i];
    for (int k = widths[i]; k--; n /= 10) at[k] = (char)('0' + n % 10);
    at += widths[i];
    *at++ = "-- ::"[i];
  }
  at[-1] = 0;
  return out;
}
static int64_t time_weekday(int64_t t, int line) {
  time_checked(t, line);
  int64_t days = t / 86400 - (t % 86400 < 0);
  return ((days + 3) % 7 + 7) % 7 + 1;
}
// Seconds to add to a UTC time to show it on this computer's clock.
static int64_t time_offset(int64_t t, int line) {
  time_checked(t, line);
  time_t at = (time_t)t;
  struct tm *local = localtime(&at);
  if (!local) return 0;
  return time_days(local->tm_year + INT64_C(1900), local->tm_mon + 1, local->tm_mday) * 86400 +
         local->tm_hour * 3600 + local->tm_min * 60 + local->tm_sec - t;
}
`;
