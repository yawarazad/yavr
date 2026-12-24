// Native, synchronous host for the same checked frontend used by the website.
// Only the bundled code runs as JavaScript. User source is data for the parser.
#include <algorithm>
#include <cerrno>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <random>
#include <stdexcept>
#include <string>
#include <vector>
#ifdef _WIN32
#define NOMINMAX
#include <winsock2.h>
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <poll.h>
#include <pthread.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#include <signal.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
#endif
#include "quickjs.h"
#include "bundle.h"

namespace fs = std::filesystem;
using std::string;
using std::runtime_error;
static int result = 2;
#include "web.hpp"
#ifdef __linux__
#include "targets.hpp"
#endif

static JSValue js(JSContext *ctx, const string &s) {
    return JS_NewStringLen(ctx, s.data(), s.size());
}
static string utf8(JSContext *ctx, JSValueConst v) {
    size_t len;
    const char *p = JS_ToCStringLen(ctx, &len, v);
    if (!p) throw runtime_error("Cannot convert to UTF-8");
    string s(p, len);
    JS_FreeCString(ctx, p);
    return s;
}
#ifdef _WIN32
static fs::path setting(const wchar_t *name) {
    const wchar_t *value = _wgetenv(name);
    return value ? fs::path(value) : fs::path();
}
#endif
static string compiler() {
#ifdef _WIN32
    const auto cc = setting(L"CC").u8string();
    if (!cc.empty()) return cc;
    return "gcc";
#else
    const char *cc = std::getenv("CC");
    return cc && *cc ? cc : "cc";
#endif
}
// Programs come only from PATH, never from the current folder.
static fs::path findProgram(fs::path cc) {
#ifdef _WIN32
    if (cc.extension() != ".exe") cc += ".exe";
    const char sep = ';';
#else
    const char sep = ':';
#endif
    auto usable = [](const fs::path &p) {
        std::error_code ec;
        if (!fs::is_regular_file(p, ec)) return false;
#ifdef _WIN32
        return true;
#else
        return access(p.c_str(), X_OK) == 0;
#endif
    };
    if (cc.has_parent_path()) return usable(cc) ? fs::absolute(cc) : fs::path{};
#ifdef _WIN32
    const string dirs = setting(L"PATH").u8string();
#else
    const char *path = std::getenv("PATH");
    const string dirs = path ? path : "";
#endif
    for (size_t start=0; start<dirs.size();) {
        size_t end=dirs.find(sep, start);
        auto dir=dirs.substr(start, end-start);
        if (!dir.empty()) {
            auto p=fs::u8path(dir)/cc;
            if (usable(p)) return fs::absolute(p);
        }
        if (end==string::npos) break;
        start=end+1;
    }
    return {};
}
static fs::path findCompiler() { return findProgram(fs::u8path(compiler())); }

#ifdef _WIN32
// Quote one word the way that Windows programs read their command line.
static std::wstring quoted(const std::wstring &word) {
    std::wstring out=L"\"";
    size_t slashes=0;
    for (wchar_t c:word) {
        if (c==L'\\') {slashes++;continue;}
        out.append(c==L'"'?slashes*2+1:slashes,L'\\');
        slashes=0;
        out+=c;
    }
    return out.append(slashes*2,L'\\')+L"\"";
}
static BOOL WINAPI keepWaiting(DWORD event) { return event==CTRL_C_EVENT || event==CTRL_BREAK_EVENT; }
// Run a program and wait. With a string, collect its output and hide its messages.
static DWORD launch(const fs::path &program,const std::vector<std::wstring> &args,string *output=nullptr) {
    std::wstring line=quoted(program.wstring());
    for (const auto &arg:args) line+=L" "+quoted(arg);
    STARTUPINFOW start{};
    PROCESS_INFORMATION made{};
    start.cb=sizeof(start);
    HANDLE out[2]{},quiet=nullptr;
    if (output) {
        SECURITY_ATTRIBUTES shared{sizeof(shared),nullptr,TRUE};
        if (!CreatePipe(&out[0],&out[1],nullptr,0)) throw runtime_error("Cannot start "+program.u8string());
        SetHandleInformation(out[1],HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT);
        quiet=CreateFileW(L"NUL",GENERIC_READ|GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,&shared,OPEN_EXISTING,0,nullptr);
        start.dwFlags=STARTF_USESTDHANDLES;
        start.hStdInput=start.hStdError=quiet;
        start.hStdOutput=out[1];
    } else {
        // Pass on redirected files and pipes as well as the console.
        start.dwFlags=STARTF_USESTDHANDLES;
        HANDLE *own[]={&start.hStdInput,&start.hStdOutput,&start.hStdError};
        const DWORD names[]={STD_INPUT_HANDLE,STD_OUTPUT_HANDLE,STD_ERROR_HANDLE};
        for (int i=0;i<3;i++) {
            *own[i]=GetStdHandle(names[i]);
            SetHandleInformation(*own[i],HANDLE_FLAG_INHERIT,HANDLE_FLAG_INHERIT);
        }
        // Ctrl+C belongs to the program. Its exit code still comes back.
        SetConsoleCtrlHandler(keepWaiting,TRUE);
    }
    const BOOL ok=CreateProcessW(program.c_str(),line.data(),nullptr,nullptr,TRUE,0,nullptr,nullptr,&start,&made);
    if (output) {CloseHandle(out[1]);CloseHandle(quiet);}
    DWORD code=1;
    if (ok) {
        if (output) {
            char chunk[16384];
            DWORD n=0;
            while (ReadFile(out[0],chunk,sizeof(chunk),&n,nullptr) && n) output->append(chunk,n);
        }
        WaitForSingleObject(made.hProcess,INFINITE);
        GetExitCodeProcess(made.hProcess,&code);
        CloseHandle(made.hThread);
        CloseHandle(made.hProcess);
    }
    if (output) CloseHandle(out[0]);
    else SetConsoleCtrlHandler(keepWaiting,FALSE);
    if (!ok) throw runtime_error("Cannot start "+program.u8string());
    return code;
}
#endif

struct Scratch {
    fs::path dir;
    Scratch() {
        std::random_device rnd;
        for (int i=0;i<16;i++) {
            dir=fs::temp_directory_path()/("yavr-"+std::to_string(rnd())+"-"+std::to_string(rnd()));
#ifdef _WIN32
            if (fs::create_directory(dir)) return;
#else
            if (::mkdir(dir.c_str(),0700)==0) return;
            if (errno!=EEXIST) break;
#endif
        }
        throw runtime_error("Cannot create a temporary build directory");
    }
    ~Scratch() {
        std::error_code ec;
        if (!dir.empty()) fs::remove_all(dir,ec);
    }
};
static void writeNew(const fs::path &path, const string &text) {
#ifdef _WIN32
    FILE *file=_wfopen(path.c_str(),L"wbx");
#else
    FILE *file=std::fopen(path.c_str(),"wbx");
#endif
    if (!file) throw runtime_error("Cannot create "+path.u8string());
    size_t count=std::fwrite(text.data(),1,text.size(),file);
    if (std::fclose(file) || count!=text.size()) throw runtime_error("Write failed");
}
static void compile(const string &code, const fs::path &output, bool library) {
    if (fs::exists(fs::symlink_status(output)))
        throw runtime_error("Output exists. Choose a new name with -o.");
    auto cc=findCompiler();
    if (cc.empty()) throw runtime_error("Install GCC or Clang or set CC to its path to use build.");
#ifdef __linux__
    targets::Interrupts watch;
#endif
    Scratch temp;
    const auto source=temp.dir/"program.c";
    writeNew(source,code);
    // The compiler receives an argument vector, never a shell command.
#ifdef _WIN32
    const auto target=temp.dir/"program.exe";
    if (launch(cc,{L"-std=c11",L"-O3",L"-static",L"-municode",L"-DYAVR_STACK=67108864",
                   L"-Wl,--stack,67108864",source.wstring(),L"-lm",L"-lws2_32",L"-o",target.wstring()})) throw runtime_error("C compilation failed. Use MinGW-w64 GCC.");
#else
    const auto target=temp.dir/"program";
    pid_t pid=fork();
    if (pid<0) throw runtime_error("Cannot start compiler");
    if (!pid) {
#ifdef __linux__
        setpgid(0,0);
        signal(SIGINT,SIG_DFL); signal(SIGTERM,SIG_DFL);
#endif
        if (library)
            execl(cc.c_str(),cc.c_str(),"-std=c11","-O3","-shared","-fPIC",source.c_str(),"-o",target.c_str(),(char*)nullptr);
        else
#ifdef __APPLE__
            execl(cc.c_str(),cc.c_str(),"-std=c11","-O3",source.c_str(),"-Wl,-stack_size,0x4000000","-o",target.c_str(),(char*)nullptr);
#else
            execl(cc.c_str(),cc.c_str(),"-std=c11","-O3",source.c_str(),"-lm","-ldl","-o",target.c_str(),(char*)nullptr);
#endif
        _exit(127);
    }
#ifdef __linux__
    targets::awaitCompiler(pid);
#else
    int status=0;
    pid_t waited;
    do {waited=waitpid(pid,&status,0);} while (waited<0 && errno==EINTR);
    if (waited!=pid || !WIFEXITED(status) || WEXITSTATUS(status)!=0)
        throw runtime_error("C compilation failed");
#endif
#endif
    fs::copy_file(target,output);
}

#ifndef _WIN32
[[noreturn]] static void become(const fs::path &program,const std::vector<string> &args) {
    std::vector<char*> argv{const_cast<char*>(program.c_str())};
    for (const auto &arg:args) argv.push_back(const_cast<char*>(arg.c_str()));
    argv.push_back(nullptr);
    // The other program starts with the usual signals.
    sigset_t none;
    sigemptyset(&none);
    sigprocmask(SIG_SETMASK,&none,nullptr);
    execv(program.c_str(),argv.data());
    throw runtime_error("Cannot start "+program.string());
}
#endif
// Build a program once, keep it in the user's cache and become it. Windows
// cannot replace a running program, so there it runs beside this one.
static int runNative(const string &code,const std::vector<string> &args) {
#ifdef _WIN32
    const auto base=setting(L"LOCALAPPDATA");
    if (base.empty()) throw runtime_error("Set LOCALAPPDATA to run a native program.");
    const fs::path dir=base/"yavr";
    const string ending=".exe";
    const auto pid=GetCurrentProcessId();
    auto runnable=[](const fs::path &p){std::error_code e;return fs::is_regular_file(p,e);};
#else
    const string ending;
    const auto pid=getpid();
    auto runnable=[](const fs::path &p){return access(p.c_str(),X_OK)==0;};
    const char *cache=getenv("XDG_CACHE_HOME"),*home=getenv("HOME");
    if (!(cache && *cache) && !(home && *home)) throw runtime_error("Set HOME to run a native program.");
    const fs::path dir=(cache && *cache?fs::path(cache):fs::path(home)/".cache")/"yavr";
#endif
    std::error_code ec;
#ifdef _WIN32
    fs::create_directories(dir,ec);
    if (!fs::is_directory(dir)) throw runtime_error("Cannot create "+dir.u8string());
#else
    fs::create_directories(dir.parent_path(),ec);
    if (::mkdir(dir.c_str(),0700) && errno!=EEXIST) throw runtime_error("Cannot create "+dir.string());
#endif
    // The name only has to find the program. The kept source decides.
    uint64_t a=UINT64_C(14695981039346656037),b=UINT64_C(88172645463325252);
    for (unsigned char c:code) {a=(a^c)*UINT64_C(1099511628211);b=(b+c)*UINT64_C(6364136223846793005)+1;}
    char name[33];
    snprintf(name,sizeof(name),"%016llx%016llx",(unsigned long long)a,(unsigned long long)b);
    const auto program=dir/(name+ending),kept=dir/(string(name)+".c");
    auto slurp=[](const fs::path &path){
        std::ifstream file(path,std::ios::binary);
        return string((std::istreambuf_iterator<char>(file)),std::istreambuf_iterator<char>());
    };
    if (!runnable(program) || slurp(kept)!=code) {
        const string own=".new-"+std::to_string(pid);
        const auto binary=dir/(name+own+ending),source=dir/(name+own+".c");
        fs::remove(binary,ec);fs::remove(source,ec);
        try {
            compile(code,binary,false);
            writeNew(source,code);
            fs::rename(binary,program);
            fs::rename(source,kept);
        } catch (...) {
            fs::remove(binary,ec);fs::remove(source,ec);
            throw;
        }
        // Keep the newest hundred programs.
        std::vector<std::pair<fs::file_time_type,fs::path>> all;
        for (const auto &item:fs::directory_iterator(dir,ec)) {
            const auto file=item.path().filename().string();
            if (file.size()==34 && file.find_first_not_of("0123456789abcdef")==32 && file.substr(32)==".c")
                all.emplace_back(fs::last_write_time(item.path(),ec),item.path());
        }
        std::sort(all.rbegin(),all.rend());
        for (size_t i=100;i<all.size();i++) {
            fs::remove(all[i].second,ec);
            fs::remove(all[i].second.parent_path()/(all[i].second.stem().string()+ending),ec);
        }
    }
    std::cout.flush();std::cerr.flush();
#ifdef _WIN32
    std::vector<std::wstring> words;
    for (const auto &arg:args) words.push_back(fs::u8path(arg).wstring());
    return int(launch(program,words));
#else
    become(program,args);
#endif
}
// The file of this program, without links.
static fs::path ownFile() {
#ifdef _WIN32
    std::wstring name(32768,L'\0');
    name.resize(GetModuleFileNameW(nullptr,name.data(),DWORD(name.size())));
    return name;
#else
    std::error_code ec;
#ifdef __APPLE__
    char name[4096];
    uint32_t size=sizeof(name);
    if (_NSGetExecutablePath(name,&size)) return {};
    return fs::canonical(name,ec);
#else
    return fs::read_symlink("/proc/self/exe",ec);
#endif
#endif
}
// Hand over to the installer. It learns which folder to change from YAVR_HOME.
static int runInstaller(const string &shell,const std::vector<string> &args,const string &home) {
    const auto program=findProgram(fs::u8path(shell));
    if (program.empty()) throw runtime_error("Cannot find "+shell);
    std::cout.flush();std::cerr.flush();
#ifdef _WIN32
    SetEnvironmentVariableW(L"YAVR_HOME",fs::u8path(home).wstring().c_str());
    std::vector<std::wstring> words;
    for (const auto &arg:args) words.push_back(fs::u8path(arg).wstring());
    return int(launch(program,words));
#else
    setenv("YAVR_HOME",home.c_str(),1);
    become(program,args);
#endif
}
enum Action { Read, Stdin, Mkdir, Create, Compile, HasCompiler, Finish, Encode, Bytes, Targets,
              ReadLine, ReadText, WriteText, Write, Warn, HttpNext, HttpReply, HttpFetch, HttpFetchAll, RunNative, ReadExact,
              WriteBytes, ReadBytes, Secret, Pending, Terminal, Program, Installer };
#include "http.h"
static bool validText(const string &s);
[[maybe_unused]] static int files_text(const unsigned char *s,size_t size) {
    return validText(string(reinterpret_cast<const char*>(s),size));
}
#include "files.h"
// Run a compiler-produced module in this process. A trap answers undefined.
struct Loaded { std::vector<uint8_t> bytes; std::unique_ptr<targets::Web> web; };
static std::vector<Loaded> loaded;
static const string runName="run";
static JSValue runLoaded(JSContext *ctx,JSValueConst,int n,JSValueConst *args,int,JSValue *data) {
    int32_t which=0;
    int64_t values[64],result=0;
    JS_ToInt32(ctx,&which,data[0]);
    if (n>64) return JS_UNDEFINED;
    for (int i=0;i<n;i++) if (JS_ToBigInt64(ctx,&values[i],args[i])) return JS_EXCEPTION;
    if (loaded[size_t(which)].web->call(runName,n,values,result)) return JS_UNDEFINED;
    return JS_NewBigInt64(ctx,result);
}
static JSValue loadModule(JSContext *ctx,JSValueConst,int,JSValueConst *args) {
    size_t offset=0,length=0,size=0;
    JSValue buffer=JS_GetTypedArrayBuffer(ctx,args[0],&offset,&length,nullptr);
    if (JS_IsException(buffer)) return buffer;
    const uint8_t *bytes=JS_GetArrayBuffer(ctx,&size,buffer);
    Loaded item;
    if (bytes) item.bytes.assign(bytes+offset,bytes+offset+length);
    JS_FreeValue(ctx,buffer);
    // The engine keeps pointers into these bytes.
    item.web=std::make_unique<targets::Web>(item.bytes.data(),item.bytes.size(),16*1024*1024);
    if (!item.web->ready) return JS_UNDEFINED;
    JSValue which=JS_NewInt32(ctx,int32_t(loaded.size()));
    loaded.push_back(std::move(item));
    return JS_NewCFunctionData(ctx,runLoaded,0,0,1,&which);
}
enum FolderAction { FolderInfo, FolderList, FolderMake, FolderMove, FolderDelete, FolderSleep };
static JSValue folders(JSContext *ctx,JSValueConst,int,JSValueConst *args,int action) {
    if (action==FolderSleep) {
        double seconds=0;
        JS_ToFloat64(ctx,&seconds,args[0]);
        files_sleep(seconds<1e12?int64_t(seconds):int64_t(1e12));
        return JS_UNDEFINED;
    }
    const string path=utf8(ctx,args[0]);
    auto describe=[&](const y_file &f){
        JSValue out=JS_NewObject(ctx);
        JS_SetPropertyStr(ctx,out,"name",js(ctx,f.name));
        JS_SetPropertyStr(ctx,out,"kind",js(ctx,f.kind));
        JS_SetPropertyStr(ctx,out,"size",JS_NewInt64(ctx,f.size));
        JS_SetPropertyStr(ctx,out,"modified",JS_NewInt64(ctx,f.modified));
        return out;
    };
    int code=0;
    if (action==FolderInfo) {
        y_file found;
        if ((code=files_info(path.c_str(),&found))) return JS_NewInt32(ctx,code);
        JSValue out=describe(found);
        free(found.name);
        return out;
    }
    if (action==FolderList) {
        y_file *found;
        size_t count;
        if ((code=files_list(path.c_str(),&found,&count))) return JS_NewInt32(ctx,code);
        JSValue out=JS_NewArray(ctx);
        for (size_t i=0;i<count;i++) JS_SetPropertyUint32(ctx,out,(uint32_t)i,describe(found[i]));
        files_free(found,count);
        return out;
    }
    if (action==FolderMake) code=files_make(path.c_str());
    if (action==FolderMove) code=files_move(path.c_str(),utf8(ctx,args[1]).c_str());
    if (action==FolderDelete) code=files_delete(path.c_str());
    return JS_NewInt32(ctx,code);
}
static JSValue pairs(JSContext *ctx,const y_pair *items,size_t count) {
    JSValue list=JS_NewArray(ctx);
    for (size_t i=0;i<count;i++) {
        JSValue pair=JS_NewArray(ctx);
        JS_SetPropertyUint32(ctx,pair,0,js(ctx,items[i].name));
        JS_SetPropertyUint32(ctx,pair,1,js(ctx,items[i].value));
        JS_SetPropertyUint32(ctx,list,(uint32_t)i,pair);
    }
    return list;
}
static JSValue http(JSContext *ctx,JSValueConst,int,JSValueConst *args,int action) {
    auto arg=[&](int k){return utf8(ctx,args[k]);};
    // Out-of-range numbers become 0, which both functions refuse.
    auto small=[&]{double x=0;JS_ToFloat64(ctx,&x,args[0]);return x>0&&x<65536?int64_t(x):0;};
    if (action==HttpReply) {
        const char *problem=http_reply(small(),arg(1).c_str(),arg(2).c_str());
        return problem?js(ctx,problem):JS_NULL;
    }
    JSValue out=JS_NewObject(ctx);
    auto set=[&](JSValue to,const char *name,JSValue value){JS_SetPropertyStr(ctx,to,name,value);};
    if (action==HttpNext) {
        y_request in;
        if (const char *problem=http_next(small(),&in)) {set(out,"problem",js(ctx,problem));return out;}
        JSValue request=JS_NewObject(ctx);
        set(request,"method",js(ctx,in.method));
        set(request,"path",js(ctx,in.path));
        set(request,"query",pairs(ctx,in.query,in.queries));
        set(request,"headers",pairs(ctx,in.headers,in.header_count));
        set(request,"body",js(ctx,in.body));
        set(out,"request",request);
        http_request_free(&in);
        return out;
    }
    auto fill=[&](JSValue to,const char *problem,y_response &reply){
        if (problem) {set(to,"problem",js(ctx,problem));return;}
        set(to,"status",JS_NewInt64(ctx,reply.status));
        set(to,"type",js(ctx,reply.type));
        set(to,"body",js(ctx,reply.body));
        free(reply.type);free(reply.body);
    };
    // Keep the texts alive while C reads them.
    std::vector<string> texts;
    if (action==HttpFetchAll) {
        JS_FreeValue(ctx,out);
        out=JS_NewArray(ctx);
        JSValue length=JS_GetPropertyStr(ctx,args[0],"length");
        int32_t count=0;
        JS_ToInt32(ctx,&count,length);
        for (int32_t i=0;i<count;i++) {
            JSValue item=JS_GetPropertyUint32(ctx,args[0],i);
            texts.push_back(utf8(ctx,item));
            JS_FreeValue(ctx,item);
        }
        std::vector<const char*> urls;
        for (const auto &text:texts) urls.push_back(text.c_str());
        std::vector<y_response> replies(urls.size());
        std::vector<char*> problems(urls.size());
        http_fetch_all(urls.data(),urls.size(),replies.data(),problems.data());
        for (size_t i=0;i<urls.size();i++) {
            JSValue reply=JS_NewObject(ctx);
            fill(reply,problems[i],replies[i]);
            free(problems[i]);
            JS_SetPropertyUint32(ctx,out,(uint32_t)i,reply);
        }
        return out;
    }
    JSValue length=JS_GetPropertyStr(ctx,args[2],"length");
    int32_t count=0;
    JS_ToInt32(ctx,&count,length);
    for (int32_t i=0;i<count;i++) {
        JSValue pair=JS_GetPropertyUint32(ctx,args[2],i);
        for (int side=0;side<2;side++) {
            JSValue item=JS_GetPropertyUint32(ctx,pair,side);
            texts.push_back(utf8(ctx,item));
            JS_FreeValue(ctx,item);
        }
        JS_FreeValue(ctx,pair);
    }
    std::vector<y_pair> headers;
    for (size_t i=0;i<texts.size();i+=2) headers.push_back({texts[i].data(),texts[i+1].data()});
    const string method=JS_IsNull(args[0])?"":arg(0),url=arg(1),body=arg(3);
    y_response reply;
    const char *problem=http_fetch(JS_IsNull(args[0])?nullptr:method.c_str(),url.c_str(),
                                   headers.data(),headers.size(),body.c_str(),&reply);
    fill(out,problem,reply);
    return out;
}
static bool validText(const string &s) {
    for (size_t i=0;i<s.size();) {
        auto at=[&](size_t k){return (unsigned char)s[i+k];};
        unsigned char c=at(0);
        if (!c) return false;
        if (c<128) {i++;continue;}
        size_t width=c<194||c>244?0:c<224?2:c<240?3:4;
        if (!width || s.size()-i<width) return false;
        if ((c==224&&at(1)<160)||(c==237&&at(1)>=160)||(c==240&&at(1)<144)||(c==244&&at(1)>=144)) return false;
        for (size_t k=1;k<width;k++) if ((at(k)&192)!=128) return false;
        i+=width;
    }
    return true;
}
static JSValue host(JSContext *ctx, JSValueConst, int, JSValueConst *args, int action) {
    try {
        auto arg=[&](int k){return utf8(ctx,args[k]);};
        if (action==HasCompiler) return JS_NewBool(ctx,!findCompiler().empty());
        if (action==Encode) {
            const auto text=arg(0);
            return JS_NewArrayBufferCopy(ctx,(const uint8_t*)text.data(),text.size());
        }
        // 0 is a file or pipe, 1 a terminal and 2 a terminal with colors.
        if (action==Terminal) {
            int32_t fd=1;
            JS_ToInt32(ctx,&fd,args[0]);
            auto set=[](const char *name){const char *v=std::getenv(name);return string(v?v:"");};
            const string force=set("CLICOLOR_FORCE");
            const bool forced=!force.empty() && force!="0";
#ifdef _WIN32
            bool shown=_isatty(fd);
            bool color=true;
            if (shown) {
                // Consoles of Windows 10 and later understand colors when asked.
                HANDLE console=GetStdHandle(fd==2?STD_ERROR_HANDLE:STD_OUTPUT_HANDLE);
                DWORD flags=0;
                color=GetConsoleMode(console,&flags) && SetConsoleMode(console,flags|0x0004);
            }
#else
            const bool shown=isatty(fd),color=true;
#endif
            if (forced) return JS_NewInt32(ctx,2);
            const bool plain=!set("NO_COLOR").empty() || set("TERM")=="dumb" || !color;
            return JS_NewInt32(ctx,!shown?0:plain?1:2);
        }
        if (action==Finish) {
            int32_t code=2;
            JS_ToInt32(ctx,&code,args[0]);
            (code?std::cerr:std::cout)<<arg(1);
            result=code;
            return JS_UNDEFINED;
        }
#ifdef __linux__
        if(action==Targets){
            Scratch tmp;
            const auto file=fs::absolute(tmp.dir/"module.so");
            compile(arg(0),file,true);
            targets::Interrupts watch;
            const auto wire=arg(2);
            int32_t ms=1000;
            JS_ToInt32(ctx,&ms,args[3]);
            size_t size=0;
            auto *bytes=JS_GetArrayBuffer(ctx,&size,args[1]);
            if(!bytes)return JS_EXCEPTION;
            const auto native=targets::isolated([&](int fd){
                targets::Native engine(file);targets::replay(engine,fd,wire,ms);
            });
            const auto web=targets::isolated([&](int fd){
                targets::Web engine(bytes,size);targets::replay(engine,fd,wire,ms);
            });
            JSValue pair=JS_NewArray(ctx);
            JS_SetPropertyUint32(ctx,pair,0,js(ctx,native));
            JS_SetPropertyUint32(ctx,pair,1,js(ctx,web));
            return pair;
        }
#endif
        if (action==Compile) {
            compile(arg(0),fs::u8path(arg(1)),JS_ToBool(ctx,args[2]));
            return JS_UNDEFINED;
        }
        if (action==Program) return js(ctx,ownFile().u8string());
        if (action==RunNative || action==Installer) {
            std::vector<string> list;
            JSValue length=JS_GetPropertyStr(ctx,args[1],"length");
            int32_t count=0;
            JS_ToInt32(ctx,&count,length);
            for (int32_t i=0;i<count;i++) {
                JSValue item=JS_GetPropertyUint32(ctx,args[1],i);
                list.push_back(utf8(ctx,item));
                JS_FreeValue(ctx,item);
            }
            return JS_NewInt32(ctx,action==Installer?runInstaller(arg(0),list,arg(2)):runNative(arg(0),list));
        }
        if (action==Write || action==Warn) {
            auto &out=action==Write?std::cout:std::cerr;
            out<<arg(0);
            out.flush();
            return JS_UNDEFINED;
        }
        // Whether reading would answer at once. The end of input counts too.
        if (action==Pending) {
            if (std::cin.rdbuf()->in_avail()>0) return JS_TRUE;
#ifdef _WIN32
            DWORD ready=0;
            const bool open=PeekNamedPipe(GetStdHandle(STD_INPUT_HANDLE),nullptr,0,nullptr,&ready,nullptr);
            return JS_NewBool(ctx,!open || ready>0);
#else
            pollfd input{0,POLLIN,0};
            return JS_NewBool(ctx,poll(&input,1,0)>0);
#endif
        }
        if (action==ReadLine) {
            string line;
            if (!std::getline(std::cin,line)) return JS_UNDEFINED;
            return js(ctx,line);
        }
        if (action==ReadExact) {
            double size=0;
            JS_ToFloat64(ctx,&size,args[0]);
            if (size<0 || size>100000000) return JS_NULL;
            string data(size_t(size),'\0');
            std::cin.read(data.data(),std::streamsize(size));
            return size_t(std::cin.gcount())==data.size()?js(ctx,data):JS_NULL;
        }
        // Undefined means unreadable and null means not UTF-8 text.
        if (action==ReadText) {
            const auto name=fs::u8path(arg(0));
            std::error_code ec;
            if (fs::is_directory(name,ec)) return JS_UNDEFINED;
            std::ifstream file(name,std::ios::binary);
            string data((std::istreambuf_iterator<char>(file)),std::istreambuf_iterator<char>());
            if (!file) return JS_UNDEFINED;
            return validText(data)?js(ctx,data):JS_NULL;
        }
        if (action==WriteText) {
            std::ofstream file(fs::u8path(arg(0)),std::ios::binary|std::ios::trunc);
            file<<arg(1);
            file.close();
            return JS_NewBool(ctx,bool(file));
        }
        if (action==Stdin) {
            // A limit of 0 reads everything.
            int32_t limit;
            JS_ToInt32(ctx,&limit,args[0]);
            string data;
            char chunk[65536];
            while (std::cin.read(chunk,sizeof(chunk)) || std::cin.gcount()) {
                data.append(chunk,std::cin.gcount());
                if (limit && data.size()>size_t(limit)) return JS_NULL;
            }
            if (std::cin.bad()) throw runtime_error("Cannot read stdin");
            return js(ctx,data);
        }
        // Read a private file of this person. The first time, fill it with 32
        // random bytes.
        if (action==Secret) {
#ifdef _WIN32
            auto dir=setting(L"APPDATA");
            if (dir.empty()) throw runtime_error("Set APPDATA to keep a signing key.");
#else
            const char *config=getenv("XDG_CONFIG_HOME"),*home=getenv("HOME");
            if (!(config && *config) && !(home && *home)) throw runtime_error("Set HOME to keep a signing key.");
            fs::path dir=config && *config?fs::path(config):fs::path(home)/".config";
#endif
            dir/="yavr";
            const auto file=dir/fs::u8path(arg(0));
            const bool made=!fs::exists(file);
            if (made) {
                fs::create_directories(dir);
                std::random_device random;
                string text;
                for (int i=0;i<8;i++) {
                    char part[9];
                    snprintf(part,sizeof(part),"%08x",unsigned(random()));
                    text+=part;
                }
                text+='\n';
#ifdef _WIN32
                writeNew(file,text);
#else
                const int fd=open(file.c_str(),O_WRONLY|O_CREAT|O_EXCL|O_CLOEXEC,0600);
                if (fd<0) throw runtime_error("Cannot create "+file.string());
                const bool good=write(fd,text.data(),text.size())==ssize_t(text.size());
                if (close(fd) || !good) throw runtime_error("Cannot write "+file.string());
#endif
            }
            std::ifstream in(file,std::ios::binary);
            string text((std::istreambuf_iterator<char>(in)),std::istreambuf_iterator<char>());
            JSValue out=JS_NewObject(ctx);
            JS_SetPropertyStr(ctx,out,"text",in && validText(text)?js(ctx,text):JS_NULL);
            JS_SetPropertyStr(ctx,out,"path",js(ctx,file.u8string()));
            JS_SetPropertyStr(ctx,out,"made",JS_NewBool(ctx,made));
            return out;
        }
        const auto path=fs::u8path(arg(0));
        if (action==ReadBytes) {
            if (!fs::exists(path)) return JS_UNDEFINED;
            std::ifstream file(path,std::ios::binary);
            string data((std::istreambuf_iterator<char>(file)),std::istreambuf_iterator<char>());
            if (!file) throw runtime_error("Cannot read "+path.u8string());
            return JS_NewArrayBufferCopy(ctx,(const uint8_t*)data.data(),data.size());
        }
        if (action==WriteBytes) {
            size_t size=0;
            uint8_t *data=JS_GetArrayBuffer(ctx,&size,args[1]);
            if (!data) return JS_EXCEPTION;
            std::ofstream file(path,std::ios::binary|std::ios::trunc);
            file.write(reinterpret_cast<char*>(data),std::streamsize(size));
            file.close();
            if (!file) throw runtime_error("Cannot write "+path.u8string());
            return JS_UNDEFINED;
        }
        if (action==Bytes) {
            size_t size=0;
            uint8_t *data=JS_GetArrayBuffer(ctx,&size,args[1]);
            if (!data) return JS_EXCEPTION;
            writeNew(path,string(reinterpret_cast<char*>(data),size));
            if (JS_ToBool(ctx,args[2])) fs::permissions(path,fs::perms(0755));
            return JS_UNDEFINED;
        }
        if (action==Mkdir) {
            if (fs::exists(fs::symlink_status(path))) return JS_FALSE;
            return JS_NewBool(ctx,fs::create_directory(path));
        }
        if (action==Create) {
            writeNew(path,arg(1));
            return JS_UNDEFINED;
        }
        if (JS_ToBool(ctx,args[1])) {
            auto st=fs::symlink_status(path);
            if (!fs::exists(st)) return JS_UNDEFINED;
            if (!fs::is_regular_file(st) || fs::file_size(path)>200000)
                throw runtime_error("Use a regular sibling .yavr file up to 50,000 characters.");
        }
        std::ifstream file(path,std::ios::binary);
        if (!file) throw runtime_error("Cannot open "+path.u8string());
        string data(200001,'\0');
        file.read(data.data(),data.size());
        if (file.bad()) throw runtime_error("Cannot read "+path.u8string());
        if (file.gcount()>200000) throw runtime_error("Source limit is 50,000 characters");
        data.resize(file.gcount());
        return js(ctx,data);
    } catch (const std::exception &e) {
        return JS_ThrowInternalError(ctx,"%s",e.what());
    }
}
// Files and git for packages. Only folders made by temporary() are removed whole.
enum FileAction { FullPath, List, MakeFolder, RemoveFile, RemoveFolder, Temporary, Discard, Git };
static std::vector<fs::path> temporaryFolders;
static JSValue files(JSContext *ctx,JSValueConst,int argc,JSValueConst *args,int action) {
    try {
        const auto path=argc&&action!=Git?fs::u8path(utf8(ctx,args[0])):fs::path();
        std::error_code ec;
        if (action==FullPath) return js(ctx,fs::absolute(path).lexically_normal().u8string());
        if (action==List) {
            fs::directory_iterator at(path,ec);
            if (ec) return JS_NULL;
            JSValue out=JS_NewArray(ctx);
            uint32_t n=0;
            for (const auto &f:at)
                if (fs::is_regular_file(f.symlink_status()))
                    JS_SetPropertyUint32(ctx,out,n++,js(ctx,f.path().filename().u8string()));
            return out;
        }
        if (action==MakeFolder) {fs::create_directories(path);return JS_UNDEFINED;}
        if (action==RemoveFile) {
            if (fs::is_directory(fs::symlink_status(path,ec))) throw runtime_error("Expected a file");
            fs::remove(path);
            return JS_UNDEFINED;
        }
        // This removes a folder only when it is empty.
        if (action==RemoveFolder) {fs::remove(path,ec);return JS_UNDEFINED;}
        if (action==Discard) {
            for (const auto &dir:temporaryFolders) fs::remove_all(dir,ec);
            temporaryFolders.clear();
            return JS_UNDEFINED;
        }
        if (action==Temporary) {
#ifdef _WIN32
            Scratch made;
            const string name=made.dir.u8string();
            made.dir.clear();
            temporaryFolders.push_back(fs::u8path(name));
            return js(ctx,name);
        }
#else
            string name=(fs::temp_directory_path()/"yavr-git-XXXXXX").string();
            if (!mkdtemp(name.data())) throw runtime_error("Cannot create a temporary folder");
            temporaryFolders.push_back(name);
            return js(ctx,name);
        }
#endif
        JSValue length=JS_GetPropertyStr(ctx,args[0],"length");
        int32_t count=0;
        JS_ToInt32(ctx,&count,length);
        std::vector<string> words{"git"};
        for (int32_t i=0;i<count;i++) {
            JSValue word=JS_GetPropertyUint32(ctx,args[0],i);
            words.push_back(utf8(ctx,word));
            JS_FreeValue(ctx,word);
        }
#ifdef _WIN32
        const auto git=findProgram("git");
        if (git.empty()) return JS_NULL;
        SetEnvironmentVariableW(L"GIT_TERMINAL_PROMPT",L"0");
        SetEnvironmentVariableW(L"GIT_ALLOW_PROTOCOL",L"https:ssh:file");
        std::vector<std::wstring> wide;
        for (size_t i=1;i<words.size();i++) wide.push_back(fs::u8path(words[i]).wstring());
        string data;
        const int code=int(launch(git,wide,&data));
#else
        std::vector<char*> argv;
        for (auto &word:words) argv.push_back(word.data());
        argv.push_back(nullptr);
        int out[2];
        if (pipe(out)) throw runtime_error("Cannot run git");
        for (int fd:out) fcntl(fd,F_SETFD,FD_CLOEXEC);
        // Only this thread uses the environment, so change it before the fork.
        setenv("GIT_TERMINAL_PROMPT","0",1);
        setenv("GIT_ALLOW_PROTOCOL","https:ssh:file",1);
        const pid_t pid=fork();
        if (!pid) {
            const int quiet=open("/dev/null",O_RDWR);
            dup2(quiet,0);dup2(out[1],1);dup2(quiet,2);
            execvp("git",argv.data());
            _exit(127);
        }
        close(out[1]);
        string data;
        char chunk[16384];
        for (;;) {
            const ssize_t n=read(out[0],chunk,sizeof(chunk));
            if (n<0 && errno==EINTR) continue;
            if (n<=0) break;
            data.append(chunk,size_t(n));
        }
        close(out[0]);
        int status=0;
        if (pid<0) throw runtime_error("Cannot run git");
        while (waitpid(pid,&status,0)<0 && errno==EINTR) {}
        const int code=WIFEXITED(status)?WEXITSTATUS(status):1;
        if (code==127) return JS_NULL;
#endif
        JSValue reply=JS_NewObject(ctx);
        JS_SetPropertyStr(ctx,reply,"code",JS_NewInt32(ctx,code));
        JS_SetPropertyStr(ctx,reply,"out",validText(data)?js(ctx,data):JS_NULL);
        return reply;
    } catch (const std::exception &e) {
        return JS_ThrowInternalError(ctx,"%s",e.what());
    }
}
// Deep calls in a program become deep calls here. Pages are used on demand.
static const size_t stackSize=sizeof(void*)>4?size_t(512)<<20:size_t(64)<<20;
#ifdef _WIN32
static int start(int argc, wchar_t **argv) {
    const bool windows=true;
#else
static int start(int argc,char **argv) {
    const bool windows=false;
#endif
    // A debugged program looks for new messages between statements, so none may
    // wait unseen in a buffer.
    if (argc==2 && fs::path(argv[1])=="dap") std::setvbuf(stdin,nullptr,_IONBF,0);
    const size_t usable=stackSize-stackSize/8;
    JSRuntime *rt=JS_NewRuntime();
    if (!rt) return 2;
    JS_SetMaxStackSize(rt,usable);
    JSContext *ctx=JS_NewContext(rt);
    if (!ctx) {JS_FreeRuntime(rt);return 2;}
    JSValue global=JS_GetGlobalObject(ctx), args=JS_NewArray(ctx), api=JS_NewObject(ctx);
    for (int i=1;i<argc;i++)
        JS_SetPropertyUint32(ctx,args,i-1,js(ctx,fs::path(argv[i]).u8string()));
    auto fn=[&](const char *name,int n,Action action){
        JS_SetPropertyStr(ctx,api,name,JS_NewCFunctionMagic(ctx,host,name,n,JS_CFUNC_generic_magic,action));
    };
    fn("hasCompiler",0,HasCompiler);
    fn("stdin",1,Stdin);
    fn("read",2,Read);
    fn("mkdir",1,Mkdir);
    fn("create",2,Create);
    fn("compile",3,Compile);
    fn("readExact",1,ReadExact);
    fn("pending",0,Pending);
    fn("runNative",2,RunNative);
#ifdef __linux__
    fn("targets",4,Targets);
    JS_SetPropertyStr(ctx,api,"wasmEngine",js(ctx,"wasm3 " M3_VERSION));
#endif
    fn("bytes",3,Bytes);
    fn("writeBytes",2,WriteBytes);
    fn("readBytes",1,ReadBytes);
    fn("secret",1,Secret);
    fn("finish",2,Finish);
    fn("encode",1,Encode);
    fn("readLine",0,ReadLine);
    fn("readText",1,ReadText);
    fn("writeText",2,WriteText);
    fn("write",1,Write);
    fn("warn",1,Warn);
    fn("terminal",1,Terminal);
    fn("program",0,Program);
    fn("installer",3,Installer);
    auto fileFn=[&](const char *name,int n,FileAction action){
        JS_SetPropertyStr(ctx,api,name,JS_NewCFunctionMagic(ctx,files,name,n,JS_CFUNC_generic_magic,action));
    };
    fileFn("fullPath",1,FullPath);
    fileFn("list",1,List);
    fileFn("makeFolder",1,MakeFolder);
    fileFn("removeFile",1,RemoveFile);
    fileFn("removeFolder",1,RemoveFolder);
    fileFn("temporary",0,Temporary);
    fileFn("discard",0,Discard);
    fileFn("git",1,Git);
    JSValue net=JS_NewObject(ctx);
    auto netFn=[&](const char *name,int n,Action action){
        JS_SetPropertyStr(ctx,net,name,JS_NewCFunctionMagic(ctx,http,name,n,JS_CFUNC_generic_magic,action));
    };
    netFn("next",1,HttpNext);
    netFn("reply",3,HttpReply);
    netFn("fetch",4,HttpFetch);
    netFn("fetchAll",1,HttpFetchAll);
    JS_SetPropertyStr(ctx,api,"http",net);
    JS_SetPropertyStr(ctx,api,"load",JS_NewCFunction(ctx,loadModule,"load",1));
    JSValue dirs=JS_NewObject(ctx);
    auto dirFn=[&](const char *name,int n,FolderAction action){
        JS_SetPropertyStr(ctx,dirs,name,JS_NewCFunctionMagic(ctx,folders,name,n,JS_CFUNC_generic_magic,action));
    };
    dirFn("info",1,FolderInfo);
    dirFn("list",1,FolderList);
    dirFn("make",1,FolderMake);
    dirFn("move",2,FolderMove);
    dirFn("delete",1,FolderDelete);
    dirFn("sleep",1,FolderSleep);
    JS_SetPropertyStr(ctx,api,"folders",dirs);
    JS_SetPropertyStr(ctx,api,"windows",JS_NewBool(ctx,windows));
    JS_SetPropertyStr(ctx,api,"cc",js(ctx,compiler()));
#ifdef _WIN32
    JS_SetPropertyStr(ctx,api,"installSite",js(ctx,setting(L"YAVR_SITE").u8string()));
#else
    JS_SetPropertyStr(ctx,api,"installSite",js(ctx,getenv("YAVR_SITE")?getenv("YAVR_SITE"):""));
#endif
    JS_SetPropertyStr(ctx,api,"platform",js(ctx,platform_name));
    JS_SetPropertyStr(ctx,global,"__host",api);
    JS_SetPropertyStr(ctx,global,"__args",args);
    JS_FreeValue(ctx,global);
    // Only the frontend produced at build time is loaded as bytecode.
    JSValue value=JS_ReadObject(ctx,bundle,sizeof(bundle),JS_READ_OBJ_BYTECODE);
    if(!JS_IsException(value))value=JS_EvalFunction(ctx,value);
    if (JS_IsException(value)) {
        JSValue err=JS_GetException(ctx);
        JSValue stack=JS_GetPropertyStr(ctx,err,"stack");
        std::cerr<<"YAVR: "<<utf8(ctx,err)<<"\n";
        if (JS_IsString(stack)) std::cerr<<utf8(ctx,stack);
        JS_FreeValue(ctx,stack);
        JS_FreeValue(ctx,err);
    }
    JS_FreeValue(ctx,value);
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return result;
}
#ifdef _WIN32
struct Command { int argc; wchar_t **argv; };
int wmain(int argc, wchar_t **argv) {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
    for (auto stream:{stdin,stdout,stderr}) _setmode(_fileno(stream),_O_BINARY);
    Command command{argc,argv};
    auto run=[](void *data)->DWORD {
        auto *c=static_cast<Command*>(data);
        start(c->argc,c->argv);
        return 0;
    };
    HANDLE thread=CreateThread(nullptr,stackSize,run,&command,STACK_SIZE_PARAM_IS_A_RESERVATION,nullptr);
    if (!thread) {
        std::cerr<<"YAVR: Cannot reserve a stack\n";
        return 2;
    }
    WaitForSingleObject(thread,INFINITE);
    std::cout.flush();
    return result;
}
#else
struct Command { int argc; char **argv; };
int main(int argc,char **argv) {
    Command command{argc,argv};
    pthread_attr_t attr;
    pthread_t thread;
    auto run=[](void *data)->void* {
        auto *c=static_cast<Command*>(data);
        start(c->argc,c->argv);
        return nullptr;
    };
    if (pthread_attr_init(&attr) || pthread_attr_setstacksize(&attr,stackSize) ||
        pthread_create(&thread,&attr,run,&command)) {
        std::cerr<<"YAVR: Cannot reserve a stack\n";
        return 2;
    }
    // Deliver Ctrl+C to the working thread so that it interrupts its waits.
    sigset_t interrupts;
    sigemptyset(&interrupts);
    sigaddset(&interrupts,SIGINT);
    sigaddset(&interrupts,SIGTERM);
    pthread_sigmask(SIG_BLOCK,&interrupts,nullptr);
    pthread_join(thread,nullptr);
    return result;
}
#endif
