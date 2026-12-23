// Run a compiler-produced WebAssembly module in this process.
#pragma once
#include <unordered_map>
#include "wasm3.h"

namespace targets {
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
} // namespace targets
