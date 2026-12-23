// Native, synchronous host for the same checked frontend used by the website.
// Only the bundled code runs as JavaScript. User source is data for the parser.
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
#include <fcntl.h>
#include <io.h>
#include <process.h>
#include <windows.h>
#else
#include <pthread.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
#include "quickjs.h"
#include "bundle.h"

namespace fs = std::filesystem;
using std::string;
using std::runtime_error;
static int result = 2;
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
static string compiler() {
    const char *cc = std::getenv("CC");
    if (cc && *cc) return cc;
#ifdef _WIN32
    return "gcc";
#else
    return "cc";
#endif
}
static fs::path findCompiler() {
    auto cc = fs::u8path(compiler());
#ifdef _WIN32
    if (cc.extension().empty()) cc += ".exe";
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
    const char *path = std::getenv("PATH");
    string dirs = path ? path : "";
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
        fs::remove_all(dir,ec);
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
    auto quote=[](const fs::path &p){return L"\""+p.wstring()+L"\"";};
    int status=_wspawnl(_P_WAIT,cc.c_str(),quote(cc).c_str(),L"-std=c11",L"-O3",
                       L"-static",L"-municode",quote(source).c_str(),L"-lm",L"-o",
                       quote(target).c_str(),(const wchar_t *)nullptr);
    if (status!=0) throw runtime_error("C compilation failed. Use MinGW-w64 GCC.");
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
            execl(cc.c_str(),cc.c_str(),"-std=c11","-O3",source.c_str(),"-lm","-o",target.c_str(),(char*)nullptr);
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

enum Action { Read, Stdin, Mkdir, Create, Compile, HasCompiler, Finish, Encode, Bytes, Targets,
              ReadLine, ReadText, WriteText, Write, Warn, HttpNext, HttpReply, HttpFetch };
#include "http.h"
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
    // Keep the texts alive while C reads them.
    std::vector<string> texts;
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
    if (problem) {set(out,"problem",js(ctx,problem));return out;}
    set(out,"status",JS_NewInt64(ctx,reply.status));
    set(out,"type",js(ctx,reply.type));
    set(out,"body",js(ctx,reply.body));
    free(reply.type);free(reply.body);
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
        if (action==Write || action==Warn) {
            auto &out=action==Write?std::cout:std::cerr;
            out<<arg(0);
            out.flush();
            return JS_UNDEFINED;
        }
        if (action==ReadLine) {
            string line;
            if (!std::getline(std::cin,line)) return JS_UNDEFINED;
            return js(ctx,line);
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
        const auto path=fs::u8path(arg(0));
        if (action==Bytes) {
            size_t size=0;
            uint8_t *data=JS_GetArrayBuffer(ctx,&size,args[1]);
            if (!data) return JS_EXCEPTION;
            writeNew(path,string(reinterpret_cast<char*>(data),size));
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
// Deep calls in a program become deep calls here. Pages are used on demand.
static const size_t stackSize=sizeof(void*)>4?size_t(512)<<20:size_t(64)<<20;
#ifdef _WIN32
static int start(int argc, wchar_t **argv) {
    const bool windows=true;
    const size_t usable=3*1024*1024;
#else
static int start(int argc,char **argv) {
    const bool windows=false;
    const size_t usable=stackSize-stackSize/8;
#endif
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
#ifdef __linux__
    fn("targets",4,Targets);
    JS_SetPropertyStr(ctx,api,"wasmEngine",js(ctx,"wasm3 " M3_VERSION));
#endif
    fn("bytes",2,Bytes);
    fn("finish",2,Finish);
    fn("encode",1,Encode);
    fn("readLine",0,ReadLine);
    fn("readText",1,ReadText);
    fn("writeText",2,WriteText);
    fn("write",1,Write);
    fn("warn",1,Warn);
    JSValue net=JS_NewObject(ctx);
    auto netFn=[&](const char *name,int n,Action action){
        JS_SetPropertyStr(ctx,net,name,JS_NewCFunctionMagic(ctx,http,name,n,JS_CFUNC_generic_magic,action));
    };
    netFn("next",1,HttpNext);
    netFn("reply",3,HttpReply);
    netFn("fetch",4,HttpFetch);
    JS_SetPropertyStr(ctx,api,"http",net);
    JS_SetPropertyStr(ctx,api,"windows",JS_NewBool(ctx,windows));
    JS_SetPropertyStr(ctx,api,"cc",js(ctx,compiler()));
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
int wmain(int argc, wchar_t **argv) {
    SetConsoleOutputCP(CP_UTF8);
    for (auto stream:{stdin,stdout,stderr}) _setmode(_fileno(stream),_O_BINARY);
    return start(argc,argv);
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
