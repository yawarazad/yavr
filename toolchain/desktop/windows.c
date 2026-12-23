/* The window around every YAVR app on Windows. app-window.mjs adds the page, the
   label and the id to the end of this program, so building an app needs no
   compiler. The page is shown by WebView2, which is part of Windows 11 and is
   on most computers with Windows 10. */
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Only the calls used here, by their fixed position in each interface. */
typedef struct { void **calls; } Object;
#define CALL(object, position, types, ...) \
  ((HRESULT(STDMETHODCALLTYPE *) types)((Object *)(object))->calls[position])((void *)(object), ##__VA_ARGS__)
enum { ENV_CREATE_CONTROLLER = 3 };
enum { CONTROLLER_PUT_BOUNDS = 6, CONTROLLER_MOVE_FOCUS = 12, CONTROLLER_MOVED = 23, CONTROLLER_CLOSE = 24,
       CONTROLLER_GET_VIEW = 25, CONTROLLER2_PUT_COLOR = 27 };
enum { VIEW_GET_SETTINGS = 3, VIEW_NAVIGATE_TO_STRING = 6, VIEW_ADD_STARTING = 7, VIEW_ADD_COMPLETED = 15,
       VIEW_ADD_FAILED = 25, VIEW_ADD_SCRIPT = 27, VIEW_EXECUTE = 29, VIEW_ADD_MESSAGE = 34,
       VIEW_ADD_NEW_WINDOW = 44, VIEW_ADD_TITLE = 46, VIEW_GET_TITLE = 48 };
enum { SETTINGS_PUT_STATUS_BAR = 10, SETTINGS_PUT_DEV_TOOLS = 12, SETTINGS_PUT_MENUS = 14 };
enum { MESSAGE_GET_TEXT = 5, STARTING_PUT_CANCEL = 8, NEW_WINDOW_PUT_HANDLED = 6 };

enum { ON_ENVIRONMENT, ON_CONTROLLER, ON_SCRIPT, ON_MESSAGE, ON_STARTING, ON_COMPLETED, ON_TITLE, ON_NEW_WINDOW,
       ON_FAILED, HANDLERS };
static const GUID kinds[HANDLERS] = {
  {0x4e8a3389, 0xc9d8, 0x4bd2, {0xb6, 0xb5, 0x12, 0x4f, 0xee, 0x6c, 0xc1, 0x4d}},
  {0x6c4819f3, 0xc9b7, 0x4260, {0x81, 0x27, 0xc9, 0xf5, 0xbd, 0xe7, 0xf6, 0x8c}},
  {0xb99369f3, 0x9b11, 0x47b5, {0xbc, 0x6f, 0x8e, 0x78, 0x95, 0xfc, 0xea, 0x17}},
  {0x57213f19, 0x00e6, 0x49fa, {0x8e, 0x07, 0x89, 0x8e, 0xa0, 0x1e, 0xcb, 0xd2}},
  {0x9adbe429, 0xf36d, 0x432b, {0x9d, 0xdc, 0xf8, 0x88, 0x1f, 0xbd, 0x76, 0xe3}},
  {0xd33a35bf, 0x1c49, 0x4f98, {0x93, 0xab, 0x00, 0x6e, 0x05, 0x33, 0xfe, 0x1c}},
  {0xf5f2b923, 0x953e, 0x4042, {0x9f, 0x95, 0xf3, 0xa1, 0x18, 0xe1, 0xaf, 0xd4}},
  {0xd4c185fe, 0xc81c, 0x4989, {0x97, 0xaf, 0x2d, 0x3f, 0xa7, 0xab, 0x56, 0x51}},
  {0x79e0aea4, 0x990b, 0x42d9, {0xaa, 0x1d, 0x0f, 0xcc, 0x2e, 0x5b, 0xc7, 0xf1}},
};
static const GUID controller2 = {0xc979903e, 0xd4ca, 0x4228, {0x92, 0xeb, 0x47, 0xee, 0x3f, 0xa9, 0x6e, 0xab}};
typedef struct { void **calls; int kind; } Handler;

static wchar_t *label, *page, *script, name[200], folder[MAX_PATH + 300], saved[MAX_PATH + 320];
static HWND window;
static Object *controller, *view;
static int ready, leaving, flushed, dark;

static void stop(const wchar_t *problem) {
  MessageBoxW(window, problem, label ? label : L"YAVR", MB_ICONERROR);
  ExitProcess(1);
}
static void *memory(size_t size) {
  void *p = calloc(1, size);
  if (!p) stop(L"Out of memory.");
  return p;
}
static wchar_t *wide(const char *text, size_t size) {
  int n = size ? MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, (int)size, NULL, 0) : 0;
  if (size && !n) return NULL;
  wchar_t *out = memory(((size_t)n + 1) * sizeof *out);
  if (n) MultiByteToWideChar(CP_UTF8, 0, text, (int)size, out, n);
  return out;
}
/* The whole file, or NULL. */
static char *slurp(const wchar_t *from, size_t *size) {
  HANDLE file = CreateFileW(from, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  LARGE_INTEGER length;
  if (file == INVALID_HANDLE_VALUE) return NULL;
  if (!GetFileSizeEx(file, &length) || length.QuadPart > 1 << 30) { CloseHandle(file); return NULL; }
  char *data = memory((size_t)length.QuadPart + 1);
  DWORD got = 0;
  BOOL good = ReadFile(file, data, (DWORD)length.QuadPart, &got, NULL) && got == length.QuadPart;
  CloseHandle(file);
  if (!good) { free(data); return NULL; }
  *size = got;
  return data;
}
/* Replace the saved text completely or not at all. */
static int save(const wchar_t *text) {
  wchar_t fresh[MAX_PATH + 330];
  int size = WideCharToMultiByte(CP_UTF8, 0, text, -1, NULL, 0, NULL, NULL);
  if (!size) return 0;
  char *data = memory((size_t)size);
  WideCharToMultiByte(CP_UTF8, 0, text, -1, data, size, NULL, NULL);
  swprintf(fresh, sizeof fresh / sizeof *fresh, L"%ls.new", saved);
  HANDLE file = CreateFileW(fresh, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
  if (file == INVALID_HANDLE_VALUE) { free(data); return 0; }
  DWORD done = 0;
  BOOL good = WriteFile(file, data, (DWORD)size - 1, &done, NULL) && done == (DWORD)size - 1 && FlushFileBuffers(file);
  free(data);
  if (!CloseHandle(file)) good = 0;
  if (good && MoveFileExW(fresh, saved, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) return 1;
  DeleteFileW(fresh);
  return 0;
}
/* The end of this program: page, label, id, their three sizes and a mark. */
static void contents(void) {
  wchar_t self[32768];
  size_t size = 0;
  uint32_t sizes[3];
  if (!GetModuleFileNameW(NULL, self, 32768)) stop(L"Cannot read the app.");
  char *data = slurp(self, &size);
  if (!data || size < 20 || memcmp(data + size - 8, "YAVRAPP1", 8)) stop(L"This app is not complete.");
  memcpy(sizes, data + size - 20, 12);
  size_t all = (size_t)sizes[0] + sizes[1] + sizes[2];
  if (all > size - 20) stop(L"This app is not complete.");
  char *at = data + size - 20 - all;
  page = wide(at, sizes[0]);
  label = wide(at + sizes[0], sizes[1]);
  wchar_t *id = wide(at + sizes[0] + sizes[1], sizes[2]);
  if (!page || !label || !id || wcslen(id) > 150) stop(L"This app is not complete.");
  wcscpy(name, id);
  free(id);
  free(data);
}
static void places(void) {
  PWSTR local;
  if (FAILED(SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, NULL, &local)) || wcslen(local) > MAX_PATH)
    stop(L"Cannot find your folder for app data.");
  swprintf(folder, sizeof folder / sizeof *folder, L"%ls\\yavr-apps", local);
  CoTaskMemFree(local);
  CreateDirectoryW(folder, NULL);
  wcscat(folder, L"\\");
  wcscat(folder, name);
  if (!CreateDirectoryW(folder, NULL) && GetLastError() != ERROR_ALREADY_EXISTS) stop(L"Cannot create its folder.");
  swprintf(saved, sizeof saved / sizeof *saved, L"%ls\\saved.txt", folder);
}
/* The saved text goes in before the page runs. */
static void prepare(void) {
  static const wchar_t before[] =
    L"window.webkit={messageHandlers:{yavr:{postMessage:t=>chrome.webview.postMessage(t)}}};window.yavrHost={saved:\"";
  size_t size = 0;
  char *data = slurp(saved, &size);
  if (!data && GetFileAttributesW(saved) != INVALID_FILE_ATTRIBUTES)
    stop(L"Cannot read the saved data. It was left as it is.");
  wchar_t *text = wide(data ? data : "", size);
  if (!text || (data && strlen(data) != size)) stop(L"The saved data is damaged. It was left as it is.");
  free(data);
  script = memory((wcslen(text) * 6 + 200) * sizeof *script);
  wcscpy(script, before);
  wchar_t *out = script + wcslen(script);
  for (wchar_t *p = text; *p; p++)
    if (*p < 32 || *p == '"' || *p == '\\' || *p == '<' || *p == 0x2028 || *p == 0x2029)
      out += swprintf(out, 7, L"\\u%04x", *p);
    else *out++ = *p;
  wcscpy(out, L"\"};");
  free(text);
}
static void fit(void) {
  RECT inside;
  if (!controller) return;
  GetClientRect(window, &inside);
  CALL(controller, CONTROLLER_PUT_BOUNDS, (void *, RECT), inside);
}
static void run(const wchar_t *code) { if (view) CALL(view, VIEW_EXECUTE, (void *, LPCWSTR, void *), code, NULL); }
static void needed(void) {
  if (MessageBoxW(window, L"This app needs Microsoft Edge WebView2, which is part of Windows 11 and free for Windows 10.\n\n"
                  L"Open Microsoft\x2019s download page?", label, MB_ICONINFORMATION | MB_YESNO) == IDYES)
    ShellExecuteW(NULL, L"open", L"https://go.microsoft.com/fwlink/p/?LinkId=2124703", NULL, NULL, SW_SHOWNORMAL);
  ExitProcess(1);
}

static HRESULT STDMETHODCALLTYPE query(Handler *self, REFIID id, void **out) {
  static const GUID unknown = {0, 0, 0, {0xC0, 0, 0, 0, 0, 0, 0, 0x46}};
  if (!out) return E_POINTER;
  int same = IsEqualGUID(id, &unknown) || IsEqualGUID(id, &kinds[self->kind]);
  *out = same ? self : NULL;
  return same ? S_OK : E_NOINTERFACE;
}
/* The handlers last as long as the program. */
static ULONG STDMETHODCALLTYPE hold(Handler *self) { (void)self; return 1; }
static HRESULT STDMETHODCALLTYPE invoke(Handler *self, void *first, void *second);
static void *handler_calls[] = {(void *)query, (void *)hold, (void *)hold, (void *)invoke};
static Handler handlers[HANDLERS];

static void listen_to(int position, int kind) {
  int64_t token;
  CALL(view, position, (void *, void *, int64_t *), &handlers[kind], &token);
}
static void open_page(Object *made) {
  Object *settings = NULL, *colored = NULL;
  controller = made;
  CALL(controller, 1, (void *));
  if (FAILED(CALL(controller, CONTROLLER_GET_VIEW, (void *, void **), (void **)&view)) || !view)
    stop(L"Cannot open the window.");
  if (SUCCEEDED(CALL(controller, 0, (void *, REFIID, void **), &controller2, (void **)&colored)) && colored) {
    /* Alpha, red, green and blue, lowest byte first. */
    uint32_t color = dark ? 0x121212FF : 0xFFFFFFFF;
    CALL(colored, CONTROLLER2_PUT_COLOR, (void *, uint32_t), color);
  }
  if (SUCCEEDED(CALL(view, VIEW_GET_SETTINGS, (void *, void **), (void **)&settings)) && settings) {
    CALL(settings, SETTINGS_PUT_STATUS_BAR, (void *, BOOL), FALSE);
    CALL(settings, SETTINGS_PUT_DEV_TOOLS, (void *, BOOL), FALSE);
  }
  listen_to(VIEW_ADD_MESSAGE, ON_MESSAGE);
  listen_to(VIEW_ADD_STARTING, ON_STARTING);
  listen_to(VIEW_ADD_COMPLETED, ON_COMPLETED);
  listen_to(VIEW_ADD_TITLE, ON_TITLE);
  listen_to(VIEW_ADD_NEW_WINDOW, ON_NEW_WINDOW);
  listen_to(VIEW_ADD_FAILED, ON_FAILED);
  fit();
  CALL(view, VIEW_ADD_SCRIPT, (void *, LPCWSTR, void *), script, &handlers[ON_SCRIPT]);
}
static HRESULT STDMETHODCALLTYPE invoke(Handler *self, void *first, void *second) {
  HRESULT result = (HRESULT)(intptr_t)first;
  LPWSTR text = NULL;
  switch (self->kind) {
    case ON_ENVIRONMENT:
      if (FAILED(result) || !second) needed();
      if (FAILED(CALL(second, ENV_CREATE_CONTROLLER, (void *, HWND, void *), window, &handlers[ON_CONTROLLER])))
        stop(L"Cannot open the window.");
      break;
    case ON_CONTROLLER:
      if (FAILED(result) || !second) stop(L"Cannot open the window.");
      open_page(second);
      break;
    case ON_SCRIPT:
      if (FAILED(result) || FAILED(CALL(view, VIEW_NAVIGATE_TO_STRING, (void *, LPCWSTR), page)))
        stop(L"Cannot open the page.");
      break;
    case ON_MESSAGE:
      /* The page sends s and the text to save, or q when it has saved everything. */
      if (FAILED(CALL(second, MESSAGE_GET_TEXT, (void *, LPWSTR *), &text)) || !text) break;
      if (*text == 's' && !save(text + 1)) run(L"yavrHost.failed()");
      if (*text == 'q') {
        flushed = 1;
        if (leaving) PostMessageW(window, WM_APP, 0, 0);
      }
      CoTaskMemFree(text);
      break;
    case ON_STARTING:
      /* Only the app's own page may open here, and only once. */
      if (ready) CALL(second, STARTING_PUT_CANCEL, (void *, BOOL), TRUE);
      break;
    case ON_COMPLETED:
      if (!ready) CALL(controller, CONTROLLER_MOVE_FOCUS, (void *, int), 0);
      ready = 1;
      break;
    case ON_TITLE:
      if (SUCCEEDED(CALL(view, VIEW_GET_TITLE, (void *, LPWSTR *), &text)) && text) {
        if (*text && wcscmp(text, L"about:blank")) SetWindowTextW(window, text);
        CoTaskMemFree(text);
      }
      break;
    case ON_NEW_WINDOW:
      CALL(second, NEW_WINDOW_PUT_HANDLED, (void *, BOOL), TRUE);
      break;
    case ON_FAILED: {
      int why = 0;
      CALL(second, 3, (void *, int *), &why);
      /* The browser or the page has gone. Helpers restart by themselves. */
      if (why <= 1) stop(L"The page stopped. Your last save is still there.");
    }
  }
  return S_OK;
}
static LRESULT CALLBACK events(HWND w, UINT message, WPARAM a, LPARAM b) {
  switch (message) {
    case WM_SIZE: fit(); return 0;
    case WM_MOVE: if (controller) CALL(controller, CONTROLLER_MOVED, (void *)); return 0;
    case WM_SETFOCUS: if (controller) CALL(controller, CONTROLLER_MOVE_FOCUS, (void *, int), 0); return 0;
    case WM_DPICHANGED: {
      RECT *r = (RECT *)b;
      SetWindowPos(w, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
      return 0;
    }
    case WM_CLOSE:
      if (!ready || leaving) { DestroyWindow(w); return 0; }
      leaving = 1;
      run(L"yavrHost.leave()");
      SetTimer(w, 1, 1000, NULL);
      return 0;
    case WM_APP: case WM_TIMER: DestroyWindow(w); return 0;
    case WM_QUERYENDSESSION: flushed = 0; if (ready) run(L"yavrHost.leave()"); return TRUE;
    case WM_ENDSESSION:
      /* Windows is closing. Give the page a moment to save. */
      for (ULONGLONG end = GetTickCount64() + 1000; a && ready && !flushed && GetTickCount64() < end;) {
        MSG m;
        while (PeekMessageW(&m, NULL, 0, 0, PM_REMOVE)) DispatchMessageW(&m);
        MsgWaitForMultipleObjects(0, NULL, FALSE, 20, QS_ALLINPUT);
      }
      return 0;
    case WM_DESTROY:
      if (controller) CALL(controller, CONTROLLER_CLOSE, (void *));
      PostQuitMessage(0);
      return 0;
  }
  return DefWindowProcW(w, message, a, b);
}
/* Where the installed WebView2 is. Its installer writes this down. */
static int installed(wchar_t *out, size_t room) {
#define PRODUCT L"{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  static const wchar_t state[] = L"SOFTWARE\\Microsoft\\EdgeUpdate\\ClientState\\" PRODUCT;
  static const wchar_t client[] = L"SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\" PRODUCT;
  HKEY roots[] = {HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER};
  for (int i = 0; i < 2; i++) {
    wchar_t text[MAX_PATH], base[MAX_PATH];
    DWORD size = sizeof text;
    if (!RegGetValueW(roots[i], state, L"EBWebView", RRF_RT_REG_SZ | RRF_SUBKEY_WOW6432KEY, NULL, text, &size)) {
      swprintf(out, room, L"%ls\\EBWebView\\x64\\EmbeddedBrowserWebView.dll", text);
      if (GetFileAttributesW(out) != INVALID_FILE_ATTRIBUTES) return 1;
    }
    size = sizeof text;
    if (!RegGetValueW(roots[i], client, L"pv", RRF_RT_REG_SZ | RRF_SUBKEY_WOW6432KEY, NULL, text, &size) &&
        GetEnvironmentVariableW(i ? L"LOCALAPPDATA" : L"ProgramFiles(x86)", base, MAX_PATH)) {
      swprintf(out, room, L"%ls\\Microsoft\\EdgeWebView\\Application\\%ls\\EBWebView\\x64\\EmbeddedBrowserWebView.dll",
               base, text);
      if (GetFileAttributesW(out) != INVALID_FILE_ATTRIBUTES) return 1;
    }
  }
  return 0;
}
static FARPROC find(const wchar_t *library, const char *function) {
  HMODULE module = LoadLibraryW(library);
  return module ? GetProcAddress(module, function) : NULL;
}
int WINAPI wWinMain(HINSTANCE program, HINSTANCE unused, PWSTR arguments, int show) {
  (void)unused; (void)arguments;
  contents();
  /* Opening the app again brings its window to the front. */
  CreateMutexW(NULL, FALSE, name);
  if (GetLastError() == ERROR_ALREADY_EXISTS) {
    HWND other = FindWindowW(name, NULL);
    if (other) {
      if (IsIconic(other)) ShowWindow(other, SW_RESTORE);
      SetForegroundWindow(other);
    }
    return 0;
  }
  places();
  prepare();
  /* Sharp text on every screen. */
  BOOL (WINAPI *aware)(HANDLE) = (void *)find(L"user32.dll", "SetProcessDpiAwarenessContext");
  if (aware) aware((HANDLE)-4);
  DWORD light = 1, size = sizeof light;
  RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
               L"AppsUseLightTheme", RRF_RT_REG_DWORD, NULL, &light, &size);
  dark = !light;
  if (FAILED(CoInitializeEx(NULL, COINIT_APARTMENTTHREADED))) stop(L"Cannot start.");
  WNDCLASSEXW kind;
  memset(&kind, 0, sizeof kind);
  kind.cbSize = sizeof kind;
  kind.lpfnWndProc = events;
  kind.hInstance = program;
  kind.hCursor = LoadCursorW(NULL, IDC_ARROW);
  kind.hIcon = LoadIconW(program, MAKEINTRESOURCEW(1));
  kind.hbrBackground = CreateSolidBrush(dark ? RGB(18, 18, 18) : RGB(255, 255, 255));
  kind.lpszClassName = name;
  RegisterClassExW(&kind);
  HDC screen = GetDC(NULL);
  int dots = GetDeviceCaps(screen, LOGPIXELSY);
  ReleaseDC(NULL, screen);
  RECT room;
  SystemParametersInfoW(SPI_GETWORKAREA, 0, &room, 0);
  int width = MulDiv(496, dots, 96), height = MulDiv(799, dots, 96);
  if (height > room.bottom - room.top) height = room.bottom - room.top;
  window = CreateWindowExW(0, name, label, WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, width, height, NULL, NULL,
                           program, NULL);
  if (!window) stop(L"Cannot open the window.");
  RECT placed;
  GetWindowRect(window, &placed);
  if (placed.bottom > room.bottom)
    SetWindowPos(window, NULL, placed.left, room.bottom - height, 0, 0, SWP_NOSIZE | SWP_NOZORDER);
  HRESULT (WINAPI *paint)(HWND, DWORD, const void *, DWORD) = (void *)find(L"dwmapi.dll", "DwmSetWindowAttribute");
  BOOL darkened = dark;
  if (paint) paint(window, 20, &darkened, sizeof darkened);
  ShowWindow(window, show);
  for (int i = 0; i < HANDLERS; i++) handlers[i] = (Handler){handler_calls, i};
  wchar_t library[2 * MAX_PATH + 100], data[MAX_PATH + 320];
  if (!installed(library, sizeof library / sizeof *library)) needed();
  HRESULT (STDMETHODCALLTYPE *create)(BOOLEAN, int, PCWSTR, void *, void *) =
    (void *)find(library, "CreateWebViewEnvironmentWithOptionsInternal");
  swprintf(data, sizeof data / sizeof *data, L"%ls\\web", folder);
  if (!create || FAILED(create(TRUE, 0, data, NULL, &handlers[ON_ENVIRONMENT]))) needed();
  MSG message;
  while (GetMessageW(&message, NULL, 0, 0) > 0) {
    TranslateMessage(&message);
    DispatchMessageW(&message);
  }
  return 0;
}
