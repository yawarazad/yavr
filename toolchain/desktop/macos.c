/* The window around every YAVR app on macOS. app-window.mjs puts this program
   into an application folder with the page beside it, so building an app needs
   no compiler. Apple's libraries are found when it starts, because their
   headers come only with Xcode. */
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pwd.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

typedef struct { double x, y, width, height; } Rect;
typedef void *Id;
static Id (*get_class)(const char *);
static Id (*selector)(const char *);
static Id (*new_class)(Id, const char *, size_t);
static signed char (*add_method)(Id, Id, void *, const char *);
static signed char (*add_protocol)(Id, Id);
static Id (*get_protocol)(const char *);
static void (*register_class)(Id);
static void *send_message;
/* Call a method with the types it has. */
#define SEND(result, object, name, types, ...) \
  ((result(*) types)send_message)((Id)(object), selector(name), ##__VA_ARGS__)
#define GET(object, name) SEND(Id, object, name, (Id, Id))
#define PUT(object, name, value) SEND(void, object, name, (Id, Id, Id), (Id)(value))
#define SET(object, name, number) SEND(void, object, name, (Id, Id, long), number)

static Id app, window, view, host;
static int ready, leaving;
static char folder[PATH_MAX], saved[PATH_MAX + 32];

static Id text(const char *s) { return SEND(Id, get_class("NSString"), "stringWithUTF8String:", (Id, Id, const char *), s); }
static const char *plain(Id s) { return s ? SEND(const char *, s, "UTF8String", (Id, Id)) : NULL; }
static Id make(const char *name) { return GET(GET(get_class(name), "alloc"), "init"); }
static Id label(void) {
  return SEND(Id, GET(get_class("NSBundle"), "mainBundle"), "objectForInfoDictionaryKey:", (Id, Id, Id), text("CFBundleName"));
}
static void stop(const char *problem) {
  fprintf(stderr, "%s\n", problem);
  if (app) {
    Id alert = make("NSAlert");
    PUT(alert, "setMessageText:", label());
    PUT(alert, "setInformativeText:", text(problem));
    SEND(void, app, "activateIgnoringOtherApps:", (Id, Id, signed char), 1);
    SEND(long, alert, "runModal", (Id, Id));
  }
  exit(1);
}
static void path(char *out, size_t size, const char *a, const char *b) {
  if ((size_t)snprintf(out, size, "%s%s", a, b) >= size) stop("The path is too long.");
}
static void folders(const char *to) {
  char part[PATH_MAX];
  path(part, sizeof part, to, "");
  for (char *p = part + 1; *p; p++) if (*p == '/') { *p = 0; mkdir(part, 0700); *p = '/'; }
  if (mkdir(part, 0700) && errno != EEXIST) stop("Cannot create its folder.");
}
/* Replace the saved text completely or not at all. */
static int save(const char *data) {
  char fresh[PATH_MAX + 64];
  size_t size = strlen(data);
  path(fresh, sizeof fresh, saved, ".new");
  unlink(fresh);
  int fd = open(fresh, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0600);
  if (fd < 0) return 0;
  while (size) {
    ssize_t n = write(fd, data, size);
    if (n < 0) { if (errno == EINTR) continue; break; }
    data += n;
    size -= (size_t)n;
  }
  int good = !size && !fsync(fd);
  if (close(fd)) good = 0;
  if (good && !rename(fresh, saved)) return 1;
  unlink(fresh);
  return 0;
}
/* The whole file as text, or NULL with errno set. */
static char *slurp(const char *from) {
  FILE *f = fopen(from, "rb");
  if (!f) return NULL;
  char *data = NULL;
  size_t used = 0, room = 0;
  for (;;) {
    if (used + 1 >= room) {
      char *more = realloc(data, room = room ? room * 2 : 65536);
      if (!more) stop("Out of memory.");
      data = more;
    }
    size_t n = fread(data + used, 1, room - used - 1, f);
    used += n;
    if (!n) break;
  }
  int bad = ferror(f);
  fclose(f);
  data[used] = 0;
  if (bad) { free(data); errno = EIO; return NULL; }
  if (strlen(data) != used || !text(data)) stop("The saved data is damaged. It was left as it is.");
  return data;
}
static void run(const char *code) {
  SEND(void, view, "evaluateJavaScript:completionHandler:", (Id, Id, Id, Id), text(code), NULL);
}
/* Answer a request to quit that waited for the page to save. */
static void finish(Id self, Id command) {
  (void)self; (void)command;
  if (leaving != 1) return;
  leaving = 2;
  SEND(void, app, "replyToApplicationShouldTerminate:", (Id, Id, signed char), 1);
}
static signed char yes(Id self, Id command, Id sender) { (void)self; (void)command; (void)sender; return 1; }
/* The page sends s and the text to save, or q when it has saved everything. */
static void message(Id self, Id command, Id manager, Id sent) {
  (void)command; (void)manager;
  const char *s = plain(GET(GET(sent, "body"), "description"));
  if (s && *s == 's' && !save(s + 1)) run("yavrHost.failed()");
  if (s && *s == 'q') finish(self, NULL);
}
static unsigned long quitting(Id self, Id command, Id sender) {
  (void)command; (void)sender;
  if (!ready || leaving) return 1;
  leaving = 1;
  run("yavrHost.leave()");
  /* Also while AppKit waits in another mode. */
  Id modes = SEND(Id, get_class("NSArray"), "arrayWithObject:", (Id, Id, Id), text("kCFRunLoopCommonModes"));
  SEND(void, self, "performSelector:withObject:afterDelay:inModes:", (Id, Id, Id, Id, double, Id),
       selector("finish"), NULL, 1.0, modes);
  return 2;
}
/* Closing the window quits, so that there is one way to save. */
static signed char closing(Id self, Id command, Id sender) {
  (void)self; (void)command; (void)sender;
  PUT(app, "terminate:", NULL);
  return 0;
}
static void loaded(Id self, Id command, Id web, Id navigation) {
  (void)self; (void)command; (void)web; (void)navigation;
  ready = 1;
}
static void crashed(Id self, Id command, Id web) {
  (void)self; (void)command; (void)web;
  stop("The page stopped. Your last save is still there.");
}
/* Only the app's own page may open here, and only once. */
struct block { void *kind; int flags, reserved; void (*invoke)(struct block *, long); };
static void decide(Id self, Id command, Id web, Id action, struct block *answer) {
  (void)self; (void)command; (void)web; (void)action;
  answer->invoke(answer, !ready);
}
static void titled(Id self, Id command, Id key, Id object, Id change, void *context) {
  (void)self; (void)command; (void)key; (void)change; (void)context;
  const char *title = plain(GET(object, "title"));
  if (title && *title) PUT(window, "setTitle:", text(title));
}
static void entry(Id menu, const char *title, const char *action, const char *key) {
  SEND(Id, menu, "addItemWithTitle:action:keyEquivalent:", (Id, Id, Id, Id, Id), text(title), selector(action), text(key));
}
static Id submenu(Id bar, const char *title) {
  Id item = make("NSMenuItem");
  Id menu = SEND(Id, GET(get_class("NSMenu"), "alloc"), "initWithTitle:", (Id, Id, Id), text(title));
  PUT(bar, "addItem:", item);
  PUT(item, "setSubmenu:", menu);
  return menu;
}
/* Copying, pasting and quitting with the keyboard work through these menus. */
static void menus(void) {
  char quit[1000], hide[1000];
  const char *name = plain(label());
  snprintf(quit, sizeof quit, "Quit %s", name ? name : "");
  snprintf(hide, sizeof hide, "Hide %s", name ? name : "");
  Id bar = make("NSMenu"), menu = submenu(bar, "");
  entry(menu, hide, "hide:", "h");
  entry(menu, quit, "terminate:", "q");
  menu = submenu(bar, "Edit");
  entry(menu, "Undo", "undo:", "z");
  entry(menu, "Redo", "redo:", "Z");
  entry(menu, "Cut", "cut:", "x");
  entry(menu, "Copy", "copy:", "c");
  entry(menu, "Paste", "paste:", "v");
  entry(menu, "Select All", "selectAll:", "a");
  menu = submenu(bar, "Window");
  entry(menu, "Minimize", "performMiniaturize:", "m");
  entry(menu, "Close", "performClose:", "w");
  PUT(app, "setMainMenu:", bar);
}
static void places(const char *id) {
  char base[PATH_MAX];
  const char *home = getenv("HOME");
  if (!home || *home != '/') {
    struct passwd *me = getpwuid(getuid());
    home = me ? me->pw_dir : NULL;
  }
  if (!home) stop("Cannot find your home folder.");
  path(base, sizeof base, home, "/Library/Application Support/yavr-apps/");
  path(folder, sizeof folder, base, id);
  folders(folder);
  path(saved, sizeof saved, folder, "/saved.txt");
}
/* The saved text goes in before the page runs. */
static char *prepared(void) {
  char *data = slurp(saved);
  if (!data) {
    if (errno != ENOENT) stop("Cannot read the saved data. It was left as it is.");
    data = calloc(1, 1);
  }
  char *script = data ? malloc(strlen(data) * 6 + 64) : NULL, *out = script;
  if (!script) stop("Out of memory.");
  out += sprintf(out, "window.yavrHost={saved:\"");
  for (char *p = data; *p; p++) {
    unsigned char c = (unsigned char)*p;
    if (c < 32 || c == '"' || c == '\\' || c == '<') out += sprintf(out, "\\u%04x", c);
    else *out++ = *p;
  }
  strcpy(out, "\"};");
  free(data);
  return script;
}
static int load(void) {
  void *objc = dlopen("/usr/lib/libobjc.A.dylib", RTLD_NOW);
#define FIND(name, symbol) *(void **)&name = dlsym(objc, symbol); if (!name) return 0;
  if (!objc) return 0;
  FIND(get_class, "objc_getClass") FIND(selector, "sel_registerName") FIND(send_message, "objc_msgSend")
  FIND(new_class, "objc_allocateClassPair") FIND(register_class, "objc_registerClassPair")
  FIND(add_method, "class_addMethod") FIND(add_protocol, "class_addProtocol") FIND(get_protocol, "objc_getProtocol")
  return dlopen("/System/Library/Frameworks/AppKit.framework/AppKit", RTLD_NOW) &&
         dlopen("/System/Library/Frameworks/WebKit.framework/WebKit", RTLD_NOW);
}
static Id delegate(void) {
  static const struct { const char *name; void *call; const char *types; } methods[] = {
    {"finish", (void *)finish, "v@:"},
    {"applicationShouldTerminateAfterLastWindowClosed:", (void *)yes, "c@:@"},
    {"applicationSupportsSecureRestorableState:", (void *)yes, "c@:@"},
    {"applicationShouldTerminate:", (void *)quitting, "Q@:@"},
    {"windowShouldClose:", (void *)closing, "c@:@"},
    {"userContentController:didReceiveScriptMessage:", (void *)message, "v@:@@"},
    {"webView:didFinishNavigation:", (void *)loaded, "v@:@@"},
    {"webView:decidePolicyForNavigationAction:decisionHandler:", (void *)decide, "v@:@@@?"},
    {"webViewWebContentProcessDidTerminate:", (void *)crashed, "v@:@"},
    {"observeValueForKeyPath:ofObject:change:context:", (void *)titled, "v@:@@@^v"},
  };
  static const char *protocols[] = {"NSApplicationDelegate", "NSWindowDelegate", "WKScriptMessageHandler", "WKNavigationDelegate"};
  Id kind = new_class(get_class("NSObject"), "YavrHost", 0);
  for (size_t i = 0; i < sizeof methods / sizeof *methods; i++)
    add_method(kind, selector(methods[i].name), methods[i].call, methods[i].types);
  for (size_t i = 0; i < sizeof protocols / sizeof *protocols; i++)
    if (get_protocol(protocols[i])) add_protocol(kind, get_protocol(protocols[i]));
  register_class(kind);
  return make("YavrHost");
}
int main(void) {
  if (!load()) { fprintf(stderr, "Cannot load WebKit.\n"); return 1; }
  make("NSAutoreleasePool");
  app = GET(get_class("NSApplication"), "sharedApplication");
  SET(app, "setActivationPolicy:", 0);
  Id bundle = GET(get_class("NSBundle"), "mainBundle");
  const char *id = plain(GET(bundle, "bundleIdentifier")), *resources = plain(GET(bundle, "resourcePath"));
  if (!id || !resources) stop("Open the app from its folder.");
  char from[PATH_MAX];
  path(from, sizeof from, resources, "/app.html");
  char *page = slurp(from);
  if (!page) stop("This app is not complete.");
  places(id);
  char *script = prepared();
  host = delegate();
  PUT(app, "setDelegate:", host);
  menus();

  Id settings = make("WKWebViewConfiguration");
  PUT(settings, "setWebsiteDataStore:", GET(get_class("WKWebsiteDataStore"), "nonPersistentDataStore"));
  Id manager = GET(settings, "userContentController");
  SEND(void, manager, "addScriptMessageHandler:name:", (Id, Id, Id, Id), host, text("yavr"));
  PUT(manager, "addUserScript:",
      SEND(Id, GET(get_class("WKUserScript"), "alloc"), "initWithSource:injectionTime:forMainFrameOnly:",
           (Id, Id, Id, long, signed char), text(script), 0, 1));
  Rect frame = {0, 0, 480, 760};
  window = SEND(Id, GET(get_class("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:",
                (Id, Id, Rect, unsigned long, unsigned long, signed char), frame, 15, 2, 0);
  SEND(void, window, "setReleasedWhenClosed:", (Id, Id, signed char), 0);
  view = SEND(Id, GET(get_class("WKWebView"), "alloc"), "initWithFrame:configuration:", (Id, Id, Rect, Id), frame, settings);
  PUT(view, "setNavigationDelegate:", host);
  SEND(void, view, "addObserver:forKeyPath:options:context:", (Id, Id, Id, Id, unsigned long, void *), host, text("title"), 0, NULL);
  PUT(window, "setTitle:", label());
  PUT(window, "setDelegate:", host);
  PUT(window, "setContentView:", view);
  PUT(window, "makeFirstResponder:", view);
  GET(window, "center");
  SEND(Id, view, "loadHTMLString:baseURL:", (Id, Id, Id, Id), text(page), NULL);
  free(page);
  free(script);
  PUT(window, "makeKeyAndOrderFront:", NULL);
  SEND(void, app, "activateIgnoringOtherApps:", (Id, Id, signed char), 1);
  GET(app, "run");
  return 0;
}
