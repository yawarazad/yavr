// Standalone Linux host. Only compiler-produced modules enter these workers.
// Every call crosses the public ABI. A worker receives no reference answers.
#pragma once
#include <charconv>
#include <csignal>
#include <chrono>
#include <dlfcn.h>
#include <sstream>
#include <sys/prctl.h>
#include <sys/time.h>
#include <unordered_map>
#include "wasm3.h"

namespace targets {
static volatile sig_atomic_t interrupted=0;
static void cancel(int sig) { interrupted=sig; }
struct Interrupts {
    struct sigaction oldInt{},oldTerm{};
    Interrupts(){
        interrupted=0;
        struct sigaction sa{};
        sa.sa_handler=cancel;
        sigemptyset(&sa.sa_mask);
        sigaction(SIGINT,&sa,&oldInt);
        sigaction(SIGTERM,&sa,&oldTerm);
    }
    ~Interrupts(){
        sigaction(SIGINT,&oldInt,nullptr);
        sigaction(SIGTERM,&oldTerm,nullptr);
    }
};

inline void awaitCompiler(pid_t pid){
    using namespace std::chrono;
    const auto end=steady_clock::now()+seconds(30);
    int status=0;
    setpgid(pid,pid);
    for(;;){
        const auto w=waitpid(pid,&status,WNOHANG);
        if(w==pid) break;
        if(w<0 && errno!=EINTR)throw runtime_error("Cannot wait for C compiler.");
        if(interrupted || steady_clock::now()>=end){
            kill(-pid,SIGKILL);
            kill(pid,SIGKILL);
            while(waitpid(pid,&status,0)<0 && errno==EINTR){}
            throw runtime_error(interrupted?"Build cancelled.":"C compiler exceeded 30 seconds.");
        }
        usleep(1000);
    }
    if(!WIFEXITED(status)||WEXITSTATUS(status)!=0)
        throw runtime_error("C compilation failed.");
}

struct Native {
    using Fn=int32_t(*)(int,const int64_t*,int64_t*);
    void *library;
    std::unordered_map<string,Fn> cache;
    explicit Native(const fs::path &file):library(dlopen(file.c_str(),RTLD_NOW|RTLD_LOCAL)){}
    ~Native(){ if(library) dlclose(library); }
    const char *call(const string &name,int n,int64_t *args,int64_t &value) {
        if(!library)return "load-failed";
        auto &fn=cache[name];
        if(!fn)fn=reinterpret_cast<Fn>(dlsym(library,("YavrProbe_"+name).c_str()));
        if(!fn)return "missing-export";
        const int status=fn(n,args,&value);
        return status==0 ? nullptr : status==1 ? "arithmetic" : "invalid-arguments";
    }
};

struct Web {
    IM3Environment env=nullptr;
    IM3Runtime runtime=nullptr;
    bool ready=false;
    std::unordered_map<string,IM3Function> cache;
    Web(const uint8_t *bytes,size_t size,uint32_t stack=2*1024*1024){
        env=m3_NewEnvironment();
        if(!env) return;
        runtime=m3_NewRuntime(env,stack,nullptr);
        if(!runtime) return;
        IM3Module module=nullptr;
        if(m3_ParseModule(env,&module,bytes,static_cast<uint32_t>(size)))return;
        if(m3_LoadModule(runtime,module)){ m3_FreeModule(module);return; }
        ready=true;
    }
    ~Web(){ if(runtime)m3_FreeRuntime(runtime); if(env)m3_FreeEnvironment(env); }
    const char *call(const string &name,int n,int64_t *args,int64_t &value){
        if(!ready)return "load-failed";
        auto &fn=cache[name];
        if(!fn){
            M3Result err=m3_FindFunction(&fn,runtime,name.c_str());
            if(err)return err==m3Err_functionLookupFailed?"missing-export":"compile-failed";
            if(m3_GetRetCount(fn)!=1||m3_GetRetType(fn,0)!=c_m3Type_i64)return "invalid-result";
        }
        if(m3_GetArgCount(fn)!=unsigned(n))return "invalid-arguments";
        const void *input[64]{};
        for(int i=0;i<n;++i)input[i]=&args[i];
        if(m3_Call(fn,n,input))return "trap";
        const void *out[]={&value};
        return m3_GetResults(fn,1,out)?"invalid-result":nullptr;
    }
};

template<class Engine>
void replay(Engine &engine,int fd,const string &wire,int timeout){
    std::istringstream data(wire);
    struct itimerval timer{},clear{};
    timer.it_value={timeout/1000,(timeout%1000)*1000};
    string name;
    int n;
    int64_t values[64]{}, result=0;
    while(data>>name>>n){
        if(n<0||n>64){dprintf(fd,"!invalid-arguments\n");return;}
        for(int i=0;i<n;++i)if(!(data>>values[i])){dprintf(fd,"!invalid-arguments\n");return;}
        if(setitimer(ITIMER_REAL,&timer,nullptr))_exit(2);
        const char *error=engine.call(name,n,values,result);
        setitimer(ITIMER_REAL,&clear,nullptr);
        if(error){dprintf(fd,"!%s\n",error);return;}
        dprintf(fd,"%lld\n",static_cast<long long>(result));
    }
}

template<class Run>
string isolated(Run run){
    if(interrupted)throw runtime_error("Target checks cancelled.");
    int fds[2];
    if(pipe(fds))throw runtime_error("Cannot open worker pipe.");
    const auto parent=getpid(),pid=fork();
    if(pid<0){close(fds[0]);close(fds[1]);throw runtime_error("Cannot start target worker.");}
    if(!pid){
        close(fds[0]);
        prctl(PR_SET_PDEATHSIG,SIGKILL);
        if(getppid()!=parent)_exit(2);
        signal(SIGINT,SIG_DFL); signal(SIGTERM,SIG_DFL); signal(SIGALRM,SIG_DFL);
        sigset_t unblocked;sigemptyset(&unblocked);sigaddset(&unblocked,SIGALRM);
        sigprocmask(SIG_UNBLOCK,&unblocked,nullptr);
        alarm(10);
        try{run(fds[1]);}catch(...){_exit(2);}
        _exit(0);
    }
    close(fds[1]);
    string output;
    char buf[8192];
    while(!interrupted){
        const auto n=read(fds[0],buf,sizeof(buf));
        if(n<0 && errno==EINTR)continue;
        if(n<=0)break;
        output.append(buf,n);
    }
    close(fds[0]);
    if(interrupted)kill(pid,SIGKILL);
    int status=0;
    pid_t waited;
    do{waited=waitpid(pid,&status,0);}while(waited<0 && errno==EINTR);
    if(interrupted)throw runtime_error("Target checks cancelled.");
    if(waited!=pid||!WIFEXITED(status)||WEXITSTATUS(status))
        output+=WIFSIGNALED(status)&&WTERMSIG(status)==SIGALRM?"!timeout\n":"!worker-failure\n";
    return output;
}
} // namespace targets
