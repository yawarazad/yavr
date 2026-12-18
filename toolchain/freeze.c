// Run only when building the CLI. This program compiles the fixed, bundled
// frontend, never a user program. Bytecode and engine always ship together.
#include "quickjs.h"
#include "frontend.h"
#include <stdio.h>
int main(void) {
    JSRuntime *rt=JS_NewRuntime();
    if(!rt)return 2;
    JS_SetStripInfo(rt,JS_STRIP_DEBUG);
    JSContext *ctx=JS_NewContext(rt);
    if(!ctx)return 2;
    JSValue code=JS_Eval(ctx,frontend,sizeof(frontend)-1,"yavr",
                         JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_COMPILE_ONLY);
    if(JS_IsException(code)) {
        JSValue err=JS_GetException(ctx);
        fprintf(stderr,"Cannot compile frontend: %s\n",JS_ToCString(ctx,err));
        return 1;
    }
    size_t size=0;
    uint8_t *bytes=JS_WriteObject(ctx,&size,code,JS_WRITE_OBJ_BYTECODE);
    if(!bytes)return 1;
    int status=fwrite(bytes,1,size,stdout)==size && !fflush(stdout) ? 0 : 1;
    js_free(ctx,bytes);
    JS_FreeValue(ctx,code);
    JS_FreeContext(ctx);
    JS_FreeRuntime(rt);
    return status;
}
