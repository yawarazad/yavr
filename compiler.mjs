import {
  builtins,
  jsonFunctions,
  folderFunctions,
  hostFunctions,
  timeFunctions,
  valueFunctions,
  httpFunctions,
  collectionFunctions,
} from "./docs/standard.mjs?v=alpha26";
import { jsonRuntime } from "./native-json.mjs";
import { httpRuntime, httpValues } from "./native-http.mjs";
import { filesRuntime, filesValues, timeRuntime } from "./native-files.mjs";
// Experimental lowering of checked programs to C11 + overflow builtins.
// Variables get compiler-owned names. Emit each expression in source order.
import { variants } from "./docs/check.mjs?v=alpha26";
import { parameters, isFunction } from "./docs/types.mjs?v=alpha26";
import { memoryRuntime, stackRuntime } from "./memory.mjs";
import { collectionRuntime, textRuntime } from "./native-collections.mjs";
import { mapRuntime } from "./maps.mjs";
import { foreignRuntime } from "./native-foreign.mjs";
import { decimalRuntime } from "./native-decimal.mjs";
import { floatRuntime, decimalToFloat } from "./native-float.mjs";
import { portable } from "./docs/portable.mjs?v=alpha26";
import { prepare } from "./docs/yavr.mjs?v=alpha26";

const prelude = String.raw`
#include <stdlib.h>
#include <stdint.h>
#include <stddef.h>
#include <inttypes.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
#if !defined(_WIN32) && !defined(__wasm__)
#include <sys/resource.h>
#endif
#ifdef __APPLE__
#include <pthread.h>
#endif
static const char *source_file="main.yavr";
static _Noreturn void fault(int line, const char *message) {
  fprintf(stderr,"%s, line %d: %s\n",source_file,line,message);
  exit(3);
}
${memoryRuntime}
static int arg_count;
static char **arg_values;
static const char **all_args;
static const char *argument(int64_t index,const char *fallback){
  return index>=0 && index<arg_count?arg_values[index]:fallback;
}
static const char **arguments(int line){
  if(!all_args && arg_count){
    all_args=permanent(sizeof(*all_args)*(size_t)arg_count,line);
    for(int i=0;i<arg_count;i++)all_args[i]=arg_values[i];
  }
  return all_args;
}
// Names are UTF-8 everywhere. Windows needs them as wide text.
#ifdef _WIN32
__declspec(dllimport) int __stdcall MultiByteToWideChar(unsigned int,unsigned long,const char *,int,wchar_t *,int);
static FILE *open_file(const char *name,const char *mode){
  wchar_t kind[8]={0};
  for(int i=0;i<7 && mode[i];i++)kind[i]=(wchar_t)mode[i];
  int size=MultiByteToWideChar(65001,0,name,-1,NULL,0);
  wchar_t *wide=size>0?malloc((size_t)size*sizeof(*wide)):NULL;
  if(!wide)return NULL;
  MultiByteToWideChar(65001,0,name,-1,wide,size);
  FILE *file=_wfopen(wide,kind);
  free(wide);
  return file;
}
#else
#define open_file fopen
#endif
static int64_t line_count;
static const char **line_values;
// Read to the end of a file. The result always has room for a final NUL.
static char *read_all(FILE *file,size_t *size,int line){
  size_t room=4096,n;
  char *buf=malloc(room);
  *size=0;
  while(buf && (n=fread(buf+*size,1,room-*size-1,file))){
    *size+=n;
    if(room-*size<2048){
      char *more=room>SIZE_MAX/2?NULL:realloc(buf,room*=2);
      if(!more)free(buf);
      buf=more;
    }
  }
  if(!buf)fault(line,"Allocation failed");
  return buf;
}
static void read_lines(int line){
  if(line_values)return;
  size_t size;
  fflush(stdout);
  char *data=read_all(stdin,&size,line);
  if(ferror(stdin))fault(line,"Cannot read standard input");
  if(memchr(data,0,size))fault(line,"Expected text without NUL bytes");
  char *buf=permanent(size+1,line);
  memcpy(buf,data,size);
  free(data);
  buf[size]=0;
  size_t count=1;
  for(size_t i=0;i<size;i++)if(buf[i]=='\n')count++;
  line_values=permanent(count*sizeof(*line_values),line);
  for(size_t start=0,i=0;i<=size;i++){
    if(i<size && buf[i]!='\n')continue;
    if(start<size){
      if(i>start && buf[i-1]=='\r')buf[i-1]=0;
      buf[i]=0;
      line_values[line_count++]=buf+start;
    }
    start=i+1;
  }
}
static int read_decimal(const char *s,int64_t *value){
  const char *p=s;
  if(*p=='+' || *p=='-')p++;
  if(!*p)return 0;
  for(;*p;p++)if(*p<'0'||*p>'9')return 0;
  errno=0;
  intmax_t v=strtoimax(s,NULL,10);
  if(errno || v<INT64_MIN || v>INT64_MAX)return -1;
  *value=(int64_t)v;
  return 1;
}
static int64_t parse_int(const char *s,int line){
  int64_t value=0;
  int status=read_decimal(s,&value);
  if(status==0)fault(line,"Expected a decimal integer");
  if(status<0)fault(line,"Integer overflow");
  return value;
}
static const char *decimal(int64_t n,int line){
  char digits[20], *s=digits+20;
  uint64_t left=n<0?-(uint64_t)n:(uint64_t)n;
  do *--s=(char)('0'+left%10); while(left/=10);
  size_t size=(size_t)(digits+20-s), sign=n<0;
  char *out=allocate(size+sign+1,line);
  *out='-';
  memcpy(out+sign,s,size);
  out[sign+size]=0;
  return out;
}
static int64_t text_len(const char *text,int units) {
  int64_t n=0;
  for(const unsigned char *p=(const unsigned char*)text;*p;p++) {
    if((*p&192)!=128) ++n;
    if(units && *p>=240) ++n;
  }
  return n;
}
// Text helpers use bytewise literal delimiters, ASCII case and ASCII whitespace.
// Valid UTF-8 therefore passes through unchanged outside the transformed bytes.
static int is_space(unsigned char c){
  return c==' ' || (c>=9 && c<=13);
}
static char *copy_span(const char *start,size_t size,int line){
  char *out=allocate(size+1,line);
  memcpy(out,start,size);
  out[size]=0;
  return out;
}
static const char *trim_text(const char *s,int line){
  while(is_space(*s))s++;
  size_t n=strlen(s);
  while(n && is_space(s[n-1])) n--;
  return s[n]?copy_span(s,n,line):s;
}
static const char *case_text(const char *s,int upper,int line){
  char *out=copy_span(s,strlen(s),line);
  for(char *p=out;*p;p++){
    if(upper && *p>='a' && *p<='z') *p-='a'-'A';
    if(!upper && *p>='A' && *p<='Z') *p+='a'-'A';
  }
  return out;
}
static int ends_text(const char *s,const char *suffix){
  size_t n=strlen(s),m=strlen(suffix);
  return m<=n && !memcmp(s+n-m,suffix,m);
}
typedef struct {int64_t length; const char **items;} text_parts;
static text_parts split_text(const char *s,const char *sep,int line){
  if(sep && !*sep)fault(line,"Use a nonempty separator");
  size_t width=sep?strlen(sep):0,n=strlen(s);
  char *buf=copy_span(s,n,line);
  size_t count=0;
  if(sep){
    count=1;
    for(const char *p=buf;(p=strstr(p,sep));p+=width) count++;
  }else{
    for(size_t i=0;i<n;i++)
      if(!is_space(buf[i]) && (!i || is_space(buf[i-1])))count++;
  }
  const char **items=allocate(sizeof(*items)*count,line);
  size_t j=0;
  char *p=buf;
  if(sep){
    char *next;
    while((next=strstr(p,sep))){
      items[j++]=p;
      *next=0;
      p=next+width;
    }
    items[j++]=p;
  }else{
    while(*p){
      while(is_space(*p))p++;
      if(!*p)break;
      items[j++]=p;
      while(*p && !is_space(*p))p++;
      if(*p)*p++=0;
    }
  }
  return (text_parts){(int64_t)j,items};
}
static const char *join_parts(int64_t count,const char **items,const char *sep,int line){
  if(!count)return "";
  size_t width=strlen(sep), bytes=(size_t)(count-1)*width;
  for(int64_t i=0;i<count;i++){
    bytes+=strlen(items[i]);
  }
  char *out=allocate(bytes+1,line), *p=out;
  for(int64_t i=0;i<count;i++){
    if(i){memcpy(p,sep,width);p+=width;}
    size_t n=strlen(items[i]);
    memcpy(p,items[i],n);
    p+=n;
  }
  *p=0;
  return out;
}
static const char *replace_text(const char *s,const char *sep,const char *with,int line){
  text_parts parts=split_text(s,sep,line);
  return join_parts(parts.length,parts.items,with,line);
}
static const char *join_text(const char *a,const char *b,int line) {
  size_t x=strlen(a),y=strlen(b);
  char *p=allocate(x+y+1,line);
  memcpy(p,a,x);
  memcpy(p+x,b,y+1);
  return p;
}
${stackRuntime}
${collectionRuntime}
${textRuntime}
`;
const arithmetic = String.raw`
static int64_t add(int64_t a,int64_t b,int l) {
  int64_t r; if(__builtin_add_overflow(a,b,&r)) fault(l,"Integer overflow"); return r;
}
static int64_t sub(int64_t a,int64_t b,int l) {
  int64_t r; if(__builtin_sub_overflow(a,b,&r)) fault(l,"Integer overflow"); return r;
}
static int64_t mul(int64_t a,int64_t b,int l) {
  int64_t r; if(__builtin_mul_overflow(a,b,&r)) fault(l,"Integer overflow"); return r;
}
static int64_t quot(int64_t a,int64_t b,int l) {
  if(!b) fault(l,"Division by zero");
  if(a==INT64_MIN && b==-1) fault(l,"Integer overflow");
  return a/b;
}
static int64_t rem(int64_t a,int64_t b,int l) {
  if(!b) fault(l,"Division by zero");
  if(a==INT64_MIN && b==-1) return 0;
  return a%b;
}
`;
// Generate the same command description as the interpreter. User strings are
// encoded as octal bytes and never become identifiers or format strings.
function emitCommand({ inputs, required, help, schema }, literal) {
  const fields = inputs.map((i) => {
    const kind = { string: 0, integer: 1, boolean: 2 }[i.type];
    return (
      "{" +
      [
        literal(i.flag || i.name),
        kind,
        i.type === "string" ? literal(i.value) : "NULL",
        i.type === "integer" ? i.value : 0,
        0,
      ].join(",") +
      "}"
    );
  });
  return String.raw`
typedef struct { const char *name; int kind; const char *text; int64_t number; int seen; } YInput;
static YInput values[]={${fields.join(",\n")}};
static int problem(const char *message,const char *value) {
  fprintf(stderr,"%s %s (try --help)\n",message,value);
  return 3;
}
static int read_inputs(int argc,char **argv) {
  const int positional=${required.length}, count=${inputs.length};
  int pos=0,flags=1;
  for(int k=1;k<argc;k++){
    const char *s=argv[k];
    if(flags && !strncmp(s,"--",2)){
      if(!strcmp(s,"--")){flags=0;continue;}
      if(!strcmp(s,"--help")){fputs(${literal(help)},stdout);return 0;}
      if(!strcmp(s,"--schema")){puts(${literal(JSON.stringify(schema, null, 2))});return 0;}
      int j=positional;
      while(j<count && strcmp(values[j].name,s))j++;
      if(j==count)return problem("Unknown option",s);
      YInput *field=&values[j];
      if(field->seen)return problem("Repeated option",s);
      field->seen=1;
      if(field->kind==2){field->number=1;continue;}
      if(++k==argc || !strncmp(argv[k],"--",2))return problem("Missing value for",s);
      if(field->kind==1){
        int status=read_decimal(argv[k], &field->number);
        if(!status)return problem("Expected an integer for",s);
        if(status<0)return problem("Integer out of range for",s);
      }else field->text=argv[k];
    }else{
      if(pos>=positional)return problem("Unexpected argument",s);
      values[pos++].text=s;
    }
  }
  if(pos<positional)return problem("Missing argument",values[pos].name);
  return -1;
}
`;
}

function abort(message, loc) {
  throw Object.assign(new Error(message), { line: loc?.line, code: "E201" });
}

// Portable libraries never exit a host process. A nonzero status leaves
// *result unchanged. These functions cannot allocate or call host code.
const libraryPrelude = String.raw`
#include <stdint.h>
#include <setjmp.h>
static _Thread_local jmp_buf fault_target;
static _Noreturn void fault(int line, const char *message) { longjmp(fault_target, 1); }
`;
// Scalar ABI 1 uses only fixed-width values and caller-owned output storage.
export function emitHeader(source) {
  const program = prepare(source);
  const { api } = portable(program);
  const prototypes = api.map(({ key, name, arity }) => {
    const args = Array.from({ length: arity }, (_, i) => "int64_t a" + i);
    return (
      "/* " +
      program.functions.get(key).result +
      " */ int32_t yavr_" +
      name +
      "(" +
      [...args, "int64_t *result"].join(", ") +
      ");"
    );
  });
  return `/* YAVR scalar ABI 1. Status 0 writes result, 1 arithmetic fault, 2 null output. */
#include <stdint.h>
#ifndef YAVR_SCALAR_ABI
#define YAVR_SCALAR_ABI 1
#elif YAVR_SCALAR_ABI != 1
#error "Incompatible YAVR scalar ABI"
#endif
#ifdef __cplusplus
extern "C" {
#endif
${prototypes.join("\n")}
#ifdef __cplusplus
}
#endif
`;
}

export function emitC(source, entry = "main", library = false) {
  const program = prepare(source);
  return emitCheckedC(program, entry, library ? portable(program) : undefined);
}
export function emitCheckedC(program, entry, exports) {
  const { enums, records, entry: resolveEntry, command } = program;
  const library = !!exports;
  const functions = library
    ? exports.selected
    : new Map([...program.functions].filter(([, f]) => !f.typeParameters));
  const entryName = resolveEntry(entry);
  if (!library && program.functions.get(entryName)?.typeParameters)
    abort("Choose a concrete entry function that calls " + entry);
  // Name a type before describing it, so that types can refer to each other
  // through lists and enum cases. A value stored directly comes first.
  const types = new Map(),
    declarations = [];
  let usesMaps = false;
  let usesDecimals = false;
  let usesFloats = false;
  let usesJson = false,
    usesHttp = false,
    usesFiles = false,
    usesTime = false,
    usesForeign = false;
  const handle = (t) => Boolean(records.get(t)?.closes);
  // An enum whose cases carry values is a pointer to an immutable block.
  const boxed = (t) => enums.has(t) && enums.get(t).payloads.size > 0;
  const plain = (t) => enums.has(t) && !boxed(t);
  const scalar = (t) =>
    ["Int", "Decimal", "Float", "Bool", "Unit"].includes(t) || plain(t);
  const pending = [],
    complete = new Set();
  function typeName(t) {
    if (t === "Decimal") usesDecimals = true;
    if (t === "Float") {
      usesFloats = true;
      return "double";
    }
    if (t === "Text" || t === "Json") return "const char*";
    if (scalar(t)) return "int64_t";
    if (handle(t)) {
      if (!usesForeign) declarations.push(foreignRuntime);
      usesForeign = true;
      return "y_handle *";
    }
    if (types.has(t)) return types.get(t);
    const name = "Y" + types.size;
    types.set(t, name);
    if (t.startsWith("Map<")) {
      if (!usesMaps) declarations.push(mapRuntime);
      usesMaps = true;
      declarations.push("typedef YMap " + name + ";");
      return name;
    }
    if (boxed(t)) declarations.push(`typedef const struct ${name}_s *${name};`);
    else declarations.push(`typedef struct ${name}_s ${name};`);
    pending.push(t);
    return name;
  }
  function describe(t) {
    if (!types.has(t)) typeName(t);
    if (handle(t)) return;
    if (complete.has(t) || t.startsWith("Map<") || scalar(t)) return;
    if (t === "Text" || t === "Json") return;
    complete.add(t);
    function field(type, name) {
      const c = typeName(type);
      if (!boxed(type)) describe(type);
      return c + " " + name + ";";
    }
    let fields;
    if (records.has(t))
      fields = records.get(t).fields.map((f) => field(f.type, "m" + f.slot));
    else if (t.startsWith("List<"))
      fields = [
        "int64_t length;",
        // A yes or no needs only one byte in a list.
        (parameters(t)[0] === "Bool" ? "uint8_t" : typeName(parameters(t)[0])) +
          " *items;",
      ];
    else if (isFunction(t)) {
      const args = parameters(t).map(typeName),
        result = args.pop();
      fields = [
        "const void *env;",
        `${result} (*call)(${["const YRoot *", "const void *", ...args].join(", ")});`,
      ];
    } else {
      const cases = variants(t, enums);
      if (!cases) abort("Unsupported type " + t);
      const members = [...cases].flatMap(([tag, types], i) =>
        !types.length
          ? []
          : boxed(t)
            ? `struct { ${types.map((type, k) => field(type, "m" + k)).join(" ")} } c${i};`
            : field(types[0], "p_" + tag),
      );
      fields = ["int tag;", "union { " + members.join(" ") + " } data;"];
    }
    declarations.push(
      "struct " + types.get(t) + "_s { " + fields.join(" ") + " };",
    );
  }
  function ctype(t) {
    const name = typeName(t);
    while (pending.length) describe(pending.shift());
    return name;
  }
  const caseNumber = (type, tag) =>
    [...variants(type, enums).keys()].indexOf(tag);
  // C expressions for the active case and for one value that it carries.
  const caseOf = (t, v) => (plain(t) ? v : v + (boxed(t) ? "->tag" : ".tag"));
  const carried = (t, v, tag, k) =>
    boxed(t) ? `${v}->data.c${caseNumber(t, tag)}.m${k}` : `${v}.data.p_${tag}`;
  // Generate a visitor only for types that can reference heap storage.
  // Inspect the active variant only. Map branches and list storage can be
  // shared across arbitrarily many snapshots.
  const traces = new Map();
  function tracer(t) {
    if (t === "Text" || t === "Json") return "trace_text";
    if (scalar(t)) return null;
    if (isFunction(t)) return "trace_fn";
    if (handle(t)) return "trace_handle";
    if (traces.has(t)) return traces.get(t);
    const type = ctype(t),
      body = [];
    const name = "trace_" + type;
    const visitor = (fn, lines) =>
      declarations.push(`static void ${fn}(const void *address) {
  const ${type} *v = address;
  ${lines.join("\n  ")}
}`);
    if (t.startsWith("Map<") || t.startsWith("List<") || boxed(t)) {
      traces.set(t, name);
      declarations.push(`static void ${name}(const void *address);`);
      if (t.startsWith("Map<")) {
        const item = tracer(parameters(t)[1]);
        body.push(`trace_nodes(v->root, ${item ?? "NULL"});`);
        visitor("visit_" + type, body);
        visitor(name, [`if (v->root) gc_push(visit_${type}, v);`]);
      } else if (t.startsWith("List<")) {
        const item = tracer(parameters(t)[0]);
        if (!item) visitor(name, ["mark_block(v->items);"]);
        else {
          // Arguments and input lines are pinned along with their text.
          body.push(
            "int64_t n=list_used(v->items, v->length);",
            `for (int64_t i=0;i<n;i++) ${item}(&v->items[i]);`,
          );
          visitor("visit_" + type, body);
          visitor(name, [
            "if (!v->items || header(v->items)->pinned) return;",
            `if (mark_block(v->items)) gc_push(visit_${type}, v);`,
          ]);
        }
      } else {
        for (const [tag, payload] of variants(t, enums))
          payload.forEach((item, k) => {
            const trace = tracer(item);
            if (trace)
              body.push(
                `if ((*v)->tag==${caseNumber(t, tag)}) ${trace}(&${carried(t, "(*v)", tag, k)});`,
              );
          });
        if (body.length) visitor("visit_" + type, body);
        visitor(name, [
          body.length
            ? `if (mark_block(*v)) gc_push(visit_${type}, v);`
            : "mark_block(*v);",
        ]);
      }
      return name;
    }
    if (records.has(t)) {
      for (const field of records.get(t).fields) {
        const trace = tracer(field.type);
        if (trace) body.push(`${trace}(&v->m${field.slot});`);
      }
    } else {
      for (const [tag, [payload]] of variants(t, enums)) {
        const trace = payload && tracer(payload);
        if (trace)
          body.push(
            `if (v->tag==${caseNumber(t, tag)}) ${trace}(&v->data.p_${tag});`,
          );
      }
    }
    // A field that leads back here has already produced the visitor.
    if (traces.has(t)) return traces.get(t);
    if (body.length) visitor(name, body);
    traces.set(t, body.length ? name : null);
    return traces.get(t);
  }
  function mapItem(t, node) {
    return `(*(${ctype(t)} const *)${node}->value)`;
  }
  const compared = new Set();
  function equal(t, a, b, line) {
    if (t === "Text" || t === "Json") return "(strcmp(" + a + "," + b + ")==0)";
    if (scalar(t) || handle(t)) return "(" + a + "==" + b + ")";
    const type = ctype(t),
      fn = "eq_" + type;
    if (!compared.has(t)) {
      compared.add(t);
      const signature = `static int ${fn}(${type} a, ${type} b, int line)`;
      declarations.push(signature + ";");
      let body;
      if (records.has(t))
        body = records
          .get(t)
          .fields.map(
            ({ type, slot }) =>
              `if(!${equal(type, "a.m" + slot, "b.m" + slot, "line")})return 0;`,
          );
      else if (t.startsWith("Map<")) {
        const item = parameters(t)[1];
        const test = equal(
          item,
          mapItem(item, "x"),
          mapItem(item, "y"),
          "line",
        );
        body = [
          "if(a.root==b.root)return 1;",
          "if(a.length!=b.length)return 0;",
          "if(!a.length)return 1;",
          "const YNode **nodes=map_all(a,line); int same=1;",
          "for(int64_t i=0;same && i<a.length;i++){ const YNode *x=nodes[i], *y=map_find(b,x->key);",
          `same=y && ${test}; }`,
          "free(nodes);",
          "if(!same)return 0;",
        ];
      } else if (t.startsWith("List<")) {
        const test = equal(
          parameters(t)[0],
          "a.items[i]",
          "b.items[i]",
          "line",
        );
        body = [
          "if(a.length!=b.length)return 0;",
          `for(int64_t i=0;i<a.length;i++) if(!${test})return 0;`,
        ];
      } else {
        body = [
          ...(boxed(t) ? ["if(a==b)return 1;"] : []),
          `if(${caseOf(t, "a")}!=${caseOf(t, "b")})return 0;`,
        ];
        for (const [tag, items] of variants(t, enums))
          items.forEach((item, k) =>
            body.push(
              `if(${caseOf(t, "a")}==${caseNumber(t, tag)} && !${equal(item, carried(t, "a", tag, k), carried(t, "b", tag, k), "line")})return 0;`,
            ),
          );
      }
      declarations.push(
        `${signature} {\n  GUARD(line);\n  ${body.join("\n  ")}\n  return 1;\n}`,
      );
    }
    return `${fn}(${a},${b},${line})`;
  }
  const target = functions.get(entryName);
  if (!library && !target) abort("Missing entry " + entry);
  if (
    !library &&
    entry !== "main" &&
    (target.params.length !== 1 ||
      target.params[0].type !== "Int" ||
      !["Int", "Decimal", "Float", "Bool", "Text"].includes(target.result) ||
      target.consoleWrite)
  )
    abort(
      "Expected a pure function from Int to Int, Decimal, Float, Bool or Text",
    );
  const names = new Map([...functions.keys()].map((s, i) => [s, "f" + i]));
  const hasCaller = (f) => !library && !f.script;
  const signature = ([name, f]) =>
    "static " +
    ctype(f.result) +
    " " +
    names.get(name) +
    "(" +
    ([
      ...(hasCaller(f) ? ["const YRoot *caller"] : []),
      ...f.params.map((p) => ctype(p.type) + " v_" + p.name),
    ].join(", ") || "void") +
    ")";
  let out = [];
  let uid = 0;
  const emit = (s) => out.push(s);
  const prototypes = [...functions].map((pair) => signature(pair) + ";");
  // Function values become ordinary C functions ahead of the code using them.
  const lifted = [];
  // The generated stack links are immutable. Restoring this compiler-side
  // cursor drops a scope on every edge, including break, continue and return.
  let roots;
  function root(address, trace) {
    const name = "root" + uid++;
    emit(`const YRoot ${name}={${roots},${address},${trace}};`);
    roots = "&" + name;
  }
  function protect(t, name) {
    if (library) return;
    const trace = tracer(t);
    if (trace) root("&" + name, trace);
  }
  function poll() {
    if (!library) emit(`gc_poll(${roots});`);
  }
  function temp(t, rhs) {
    const name = "t" + uid++;
    emit(ctype(t) + " " + name + " = " + rhs + ";");
    protect(t, name);
    return name;
  }
  function orderedNodes(v, line) {
    const nodes = "nodes" + uid++;
    emit(`const YNode **${nodes}=map_order(${v},${line});`);
    return nodes;
  }
  const shown = new Set();
  function display(t, v, line) {
    if (t === "Text" || t === "Json") return emit("fputs(" + v + ",stdout);");
    if (t === "Bool")
      return emit("fputs(" + v + ' ? "true" : "false",stdout);');
    if (t === "Int") return emit('printf("%" PRId64,(int64_t)(' + v + "));");
    if (t === "Decimal") return emit("dec_show(" + v + ");");
    if (t === "Float") return emit("fp_show(" + v + ");");
    if (handle(t)) return emit(`fputs("${records.get(t).name}",stdout);`);
    const type = ctype(t),
      fn =
        "show_" + type + (plain(t) ? "_" + [...enums.keys()].indexOf(t) : "");
    if (!shown.has(t)) {
      shown.add(t);
      const saved = out;
      out = [];
      const head = `static void ${fn.replace(/[^\w]/g, "_")}(${type} v, int line)`;
      declarations.push(head + ";");
      emit(head + " {");
      emit("GUARD(line);");
      contents(t, type);
      emit("}");
      declarations.push(out.join("\n"));
      out = saved;
    }
    emit(`${fn.replace(/[^\w]/g, "_")}(${v},${line});`);
  }
  function contents(t) {
    if (records.has(t)) {
      const record = records.get(t);
      emit('fputs("' + record.name + '(",stdout);');
      for (const { name, type, slot } of record.fields) {
        emit('fputs("' + (slot ? ", " : "") + name + ': ",stdout);');
        display(type, "v.m" + slot, "line");
      }
      emit("putchar(')');");
    } else if (t.startsWith("Map<")) {
      const item = parameters(t)[1];
      emit("const YNode **nodes=map_order(v,line);");
      emit("putchar('{'); for(int64_t i=0;i<v.length;++i){");
      emit(
        'if(i)fputs(", ",stdout); fputs(nodes[i]->key,stdout); fputs(": ",stdout);',
      );
      display(item, mapItem(item, "nodes[i]"), "line");
      emit("} putchar('}');");
    } else if (t.startsWith("List<")) {
      emit("putchar('['); for(int64_t i=0;i<v.length;++i){");
      emit('if(i)fputs(", ",stdout);');
      display(parameters(t)[0], "v.items[i]", "line");
      emit("} putchar(']');");
    } else {
      emit("switch(" + caseOf(t, "v") + "){");
      for (const [tag, items] of variants(t, enums)) {
        emit(
          "case " +
            caseNumber(t, tag) +
            ': { fputs("' +
            tag.split("::").at(-1) +
            '",stdout);',
        );
        items.forEach((item, k) => {
          emit(k ? 'fputs(", ",stdout);' : "putchar('(');");
          display(item, carried(t, "v", tag, k), "line");
        });
        if (items.length) emit("putchar(')');");
        emit("break; }");
      }
      emit("}");
    }
  }
  const sourceName = (file) =>
    '"' +
    [...new TextEncoder().encode(file ?? "main.yavr")]
      .map((x) => "\\" + x.toString(8).padStart(3, "0"))
      .join("") +
    '"';
  if (command) emit(emitCommand(command, sourceName));
  let returnType;
  // Handles that a with block closes, outermost first. Leaving a loop closes
  // those opened inside it. Leaving the function closes them all.
  let withs = [],
    loopStart = 0;
  const closing = (from) =>
    withs
      .slice(from)
      .reverse()
      .map((v) => `handle_close(${v});`)
      .join(" ");
  // Collections are values, so an update makes a new one. A variable that
  // alone holds its value can change it in place instead. Each variable with
  // such an update has an own_ flag, which any other use of its value clears.
  // Text also keeps its length there, plus one. Maps keep their edit number.
  let tracked = new Set();
  const isTracked = (n) => n.name && !n.args && !n.fnref && tracked.has(n.name);
  // Use a value now without keeping it.
  function peek(n) {
    return isTracked(n) ? "v_" + n.name : expr(n);
  }
  // The updates in x = x.set(...).remove(...) or s = s + a + b, first to last.
  // Later ones wait until every argument is ready, so none before them may stop
  // the program.
  function updates(s) {
    if (library || s.kind !== "assign") return;
    const list = [];
    for (let x = s.x; ;) {
      if (x.name === s.name && !x.args && !x.fnref) break;
      const { t } = x;
      const text = x.op === "+" && t === "Text";
      const method = x.set ? "set" : x.method;
      if (!text && !(t && ["set", "append", "remove"].includes(method))) return;
      if (list.length && t.startsWith("List<") && method === "set") return;
      list.unshift({ x, method });
      x = text ? x.a : (x.set ?? x.args[0]);
    }
    return list.length ? list : undefined;
  }
  function findTracked(body, found = new Set()) {
    for (const s of body) {
      if (updates(s)) found.add(s.name);
      for (const child of [s.yes, s.no, s.body])
        if (child) findTracked(child, found);
      for (const arm of s.arms ?? []) findTracked(arm.body, found);
    }
    return found;
  }
  function track(name) {
    if (tracked.has(name)) emit(`uint64_t own_${name}=0;`);
  }
  function update(name, list) {
    const v = "v_" + name,
      own = "own_" + name;
    // A list looks for unused storage only when it needs more.
    if (!list[0].x.t.startsWith("List<")) poll();
    const ready = list.map(({ x, method }) => {
      const args = !method
        ? [x.b]
        : x.set
          ? [x.index, x.item]
          : x.args.slice(1);
      return args.map((n) => temp(n.t, expr(n)));
    });
    list.forEach(({ x, method }, k) => {
      const [a, b] = ready[k],
        { line } = x.loc;
      if (!method) return emit(`text_add(&${v},&${own},${a},${line});`);
      if (x.t.startsWith("Map<")) {
        emit(`if(!${own})${own}=++map_edits;`);
        const call =
          method === "remove"
            ? `map_drop(${v},${a},${own},${line})`
            : `map_put(${v},${a},&${b},sizeof(${b}),${own},${line})`;
        return emit(`${v}=${call};`);
      }
      const width = `sizeof(*${v}.items)`;
      if (method === "set") {
        emit(
          `if(${a}<0 || ${a}>=${v}.length)fault(${line},"Index out of range");`,
        );
        emit(
          `if(!${own}){ gc_poll(${roots}); ${v}.items=list_copy(${v}.items,${v}.length,${width},${line}); ${own}=1; }`,
        );
        return emit(`${v}.items[${a}]=${b};`);
      }
      // Spare room can belong to storage that older copies still use.
      const room = "room" + uid++;
      emit(`if(!${own} || !list_room(${v}.items,${v}.length,${width})){`);
      emit(
        `gc_poll(${roots}); void *${room}=list_extend(${v}.items,${v}.length,1,${width},${line});`,
      );
      emit(`if(${room}!=(void*)${v}.items){ ${v}.items=${room}; ${own}=1; } }`);
      emit(`${v}.items[${v}.length++]=${a};`);
    });
  }
  function expr(n) {
    if (n.inputIndex !== undefined)
      return (
        "values[" + n.inputIndex + "]." + (n.t === "Text" ? "text" : "number")
      );
    const { op, loc, t } = n;
    if (n.propagate) {
      const source = n.propagate.t;
      const result = temp(source, expr(n.propagate));
      // Only the error payload has the same type in both Result layouts.
      emit(
        `if (${result}.tag == ${caseNumber(source, "Err")}) { ${closing(0)} return (${ctype(returnType)}){.tag=${caseNumber(returnType, "Err")},.data.p_Err=${result}.data.p_Err}; }`,
      );
      return result + ".data.p_Ok";
    }
    if (t === "Decimal") usesDecimals = true;
    if (t === "Float") usesFloats = true;
    if (
      n.list ||
      n.entries ||
      n.set ||
      n.method ||
      n.lambda ||
      n.payload ||
      (boxed(t) && n.tag) ||
      (op === "+" && (t === "Text" || t.startsWith("List<"))) ||
      jsonFunctions.has(n.builtin) ||
      hostFunctions.has(n.builtin) ||
      timeFunctions.has(n.builtin) ||
      collectionFunctions.has(n.builtin) ||
      (n.builtin && (t === "Text" || t === "List<Text>")) ||
      (n.args && !n.callee && functions.get(n.name)?.foreign) ||
      (n.name === "print" && n.args.some((arg) => tracer(arg.t)))
    )
      poll();
    if (n.record) {
      // Emit calls in source order. C initializer order alone cannot guarantee it.
      const fields = n.fields.map(({ slot, x }) => ".m" + slot + "=" + expr(x));
      return temp(t, "(" + ctype(t) + "){" + fields.join(",") + "}");
    }
    if (n.field) return expr(n.base) + ".m" + n.slot;
    if (n.lambda) return lambda(n);
    if (n.fnref) return reference(n);
    if (n.method) return method(n);
    if (n.tag) {
      const id = caseNumber(t, n.tag);
      if (plain(t)) return String(id);
      if (boxed(t)) {
        const values = (n.payload ?? []).map(expr);
        const block = "block" + uid++,
          type = ctype(t);
        emit(
          `struct ${type}_s *${block}=allocate(sizeof(*${block}),${loc.line});`,
        );
        emit(
          `*${block}=(struct ${type}_s){.tag=${id}${values.length ? `,.data.c${id}={${values.join(",")}}` : ""}};`,
        );
        return temp(t, block);
      }
      const payload = n.args
        ? ", .data.p_" + n.tag + " = " + expr(n.args[0])
        : "";
      return temp(t, "(" + ctype(t) + "){.tag = " + id + payload + "}");
    }
    if (n.list) {
      // A later element may call a function that triggers a collection.
      // Only the initialized prefix may be traced at that point.
      const v = temp(t, "(" + ctype(t) + "){0}");
      if (n.list.length)
        emit(
          v +
            ".items=allocate(" +
            n.list.length +
            "*sizeof(*" +
            v +
            ".items)," +
            loc.line +
            ");",
        );
      n.list.forEach((node) => {
        const saved = roots;
        const item = expr(node);
        emit(`${v}.items[${v}.length++]=${item};`);
        roots = saved;
      });
      return v;
    }
    if (n.set && t.startsWith("List<")) {
      const list = expr(n.set),
        i = temp("Int", expr(n.index)),
        item = expr(n.item);
      emit(
        `if(${i}<0 || ${i}>=${list}.length)fault(${loc.line},"Index out of range");`,
      );
      const v = temp(
        t,
        `(${ctype(t)}){.length=${list}.length,.items=list_copy(${list}.items,${list}.length,sizeof(*${list}.items),${loc.line})}`,
      );
      emit(`${v}.items[${i}]=${item};`);
      return v;
    }
    if (n.entries || n.set) {
      const v = temp(t, n.set ? expr(n.set) : "(YMap){0}"),
        edit = "edit" + uid++;
      emit(`uint64_t ${edit}=++map_edits;`);
      for (const { key, item } of n.entries ?? [
        { key: n.index, item: n.item },
      ]) {
        const saved = roots;
        const k = expr(key),
          data = temp(item.t, expr(item));
        emit(
          `${v}=map_put(${v},${k},&${data},sizeof(${data}),${edit},${key.loc.line});`,
        );
        roots = saved;
      }
      return v;
    }
    if (n.fallback) {
      const from = peek(n.get),
        key = temp(n.index.t, expr(n.index));
      const v = temp(t, expr(n.fallback));
      if (n.get.t.startsWith("Map<")) {
        const node = "node" + uid++;
        emit(`const YNode *${node}=map_find(${from},${key});`);
        emit(`if(${node})${v}=${mapItem(t, node)};`);
      } else
        emit(
          `if(${key}>=0 && ${key}<${from}.length)${v}=${from}.items[${key}];`,
        );
      return v;
    }
    if (n.strict) {
      const from = peek(n.get),
        key = temp(n.index.t, expr(n.index));
      if (n.get.t.startsWith("Map<")) {
        const node = "node" + uid++;
        emit(`const YNode *${node}=map_find(${from},${key});`);
        emit(`if(!${node})fault(${loc.line},"Key not found");`);
        return temp(t, mapItem(t, node));
      }
      emit(
        `if(${key}<0 || ${key}>=${from}.length)fault(${loc.line},"Index out of range");`,
      );
      return temp(t, `${from}.items[${key}]`);
    }
    if (n.get && n.get.t.startsWith("Map<")) {
      const map = peek(n.get),
        key = expr(n.index),
        node = "node" + uid++;
      emit(`const YNode *${node}=map_find(${map},${key});`);
      const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "None")}}`);
      const item = mapItem(parameters(t)[0], node);
      emit(
        `if(${node}){ ${v}.tag=${caseNumber(t, "Some")}; ${v}.data.p_Some=${item}; }`,
      );
      return v;
    }
    if (n.get) {
      const list = peek(n.get),
        i = temp("Int", expr(n.index));
      const v = temp(
        t,
        "(" + ctype(t) + "){.tag=" + caseNumber(t, "None") + "}",
      );
      emit(
        "if(" +
          i +
          ">=0 && " +
          i +
          "<" +
          list +
          ".length){" +
          v +
          ".tag=" +
          caseNumber(t, "Some") +
          ";" +
          v +
          ".data.p_Some=" +
          list +
          ".items[" +
          i +
          "];}",
      );
      return v;
    }
    if (collectionFunctions.has(n.builtin)) return collection(n);
    if (n.builtin) {
      if (builtins.has(n.builtin)) {
        const [a, b, c, d] = n.args.map(expr);
        const l = loc.line;
        if (jsonFunctions.has(n.builtin) && !usesJson) {
          // The projections share the map runtime, including insertion order.
          ctype("Map<Text,Json>");
          declarations.push(jsonRuntime);
          usesJson = true;
        }
        if (folderFunctions.has(n.builtin) && !usesFiles) {
          declarations.push(
            "#define files_text valid_text",
            filesRuntime,
            filesValues,
          );
          usesFiles = true;
        }
        const clock = n.builtin === "now" || n.builtin === "local_offset";
        if ((clock || timeFunctions.has(n.builtin)) && !usesTime) {
          declarations.push(timeRuntime);
          usesTime = true;
        }
        if (httpFunctions.has(n.builtin) && !usesHttp) {
          ctype("Map<Text,Text>");
          declarations.push(httpRuntime, httpValues);
          usesHttp = true;
        }
        switch (n.builtin) {
          case "now":
            return temp(t, "(int64_t)time(NULL)");
          case "local_offset":
            return temp(t, `time_offset(${a},${l})`);
          case "weekday":
            return temp(t, `time_weekday(${a},${l})`);
          case "format_time":
            return temp(t, `time_text(${a},${l})`);
          case "date_of": {
            const date = "date" + uid++;
            emit(`y_date ${date}=time_date(${a},${l});`);
            const fields = [0, 1, 2, 3, 4, 5].map(
              (i) => `.m${i}=${date}.part[${i}]`,
            );
            return temp(t, `(${ctype(t)}){${fields.join(",")}}`);
          }
          case "time_of":
          case "parse_time": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "None")}}`);
            const given =
              n.builtin === "parse_time"
                ? `time_parse(${a}`
                : `time_make((y_date){{${[0, 1, 2, 3, 4, 5].map((i) => `${a}.m${i}`).join(",")}}}`;
            emit(
              `if(${given},&${v}.data.p_Some)) ${v}.tag=${caseNumber(t, "Some")};`,
            );
            return v;
          }
          case "sleep":
            emit(`fflush(stdout); if(${a}>0) files_sleep(${a});`);
            return "0";
          case "make_folder":
          case "move_file":
          case "delete_file": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Ok")}}`);
            const verb = n.builtin.slice(0, n.builtin.indexOf("_"));
            const code = "code" + uid++;
            emit(
              `int ${code}=files_${verb}(${a}${n.builtin === "move_file" ? "," + b : ""});`,
            );
            emit(`if(${code}) { ${v}.tag=${caseNumber(t, "Err")};`);
            emit(
              `${v}.data.p_Err=${n.builtin === "move_file" ? `${code}==2?join_text(${b}," already exists",${l}):` : ""}join_text("Cannot ${verb} ",${a},${l}); }`,
            );
            return v;
          }
          case "file_info":
          case "list_folder": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Ok")}}`);
            const code = "code" + uid++,
              found = "found" + uid++;
            const fill = (to, from) =>
              `${to}=(${ctype("FileInfo")}){.m0=copy_span(${from}.name,strlen(${from}.name),${l}),.m1=${from}.kind,.m2=${from}.size,.m3=${from}.modified};`;
            if (n.builtin === "file_info") {
              emit(`y_file ${found}; int ${code}=files_info(${a},&${found});`);
              emit(
                `if(!${code}) { ${fill(v + ".data.p_Ok", found)} free(${found}.name); }`,
              );
            } else {
              const items = "items" + uid++;
              emit(
                `y_file *${found}; size_t ${found}n; int ${code}=files_list(${a},&${found},&${found}n);`,
              );
              emit(
                `if(!${code} && ${found}n) { ${ctype("FileInfo")} *${items}=allocate(list_bytes((int64_t)${found}n,sizeof(*${items}),${l}),${l});`,
              );
              emit(
                `for(size_t i=0;i<${found}n;i++) { ${fill(items + "[i]", found + "[i]")} }`,
              );
              emit(
                `${v}.data.p_Ok.length=(int64_t)${found}n; ${v}.data.p_Ok.items=${items}; }`,
              );
              emit(`files_free(${found},${found}n);`);
            }
            emit(
              `if(${code}) { ${v}.tag=${caseNumber(t, "Err")}; ${v}.data.p_Err=files_problem(${code},"${n.builtin === "file_info" ? "Cannot find " : "Cannot open "}",${a},${l}); }`,
            );
            return v;
          }
          case "respond": {
            const problem = "problem" + uid++;
            emit(`const char *${problem}=http_reply(${a},${b},${c});`);
            emit(`if(${problem})fault(${l},${problem});`);
            return "0";
          }
          case "next_request": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Err")}}`);
            const ok = v + ".data.p_Ok",
              request = "request" + uid++;
            emit(
              `{ y_request ${request}; const char *problem=http_next(${a},&${request});`,
            );
            emit(
              `if(problem) ${v}.data.p_Err=copy_span(problem,strlen(problem),${l});`,
            );
            emit(`else { ${v}.tag=${caseNumber(t, "Ok")};`);
            for (const [slot, name] of [
              [0, "method"],
              [1, "path"],
              [4, "body"],
            ])
              emit(
                `${ok}.m${slot}=copy_span(${request}.${name},strlen(${request}.${name}),${l});`,
              );
            emit(
              `${ok}.m2=http_map(${request}.query,${request}.queries,${l});`,
            );
            emit(
              `${ok}.m3=http_map(${request}.headers,${request}.header_count,${l}); }`,
            );
            emit(`http_request_free(&${request}); }`);
            return v;
          }
          case "http_get_all": {
            const item = t.slice(5, -1),
              id = uid++;
            const v = temp(t, `(${ctype(t)}){.length=${a}.length}`);
            emit(`if(${a}.length) { size_t n${id}=(size_t)${a}.length;`);
            emit(
              `y_response *replies=calloc(n${id},sizeof(*replies)); char **problems=calloc(n${id},sizeof(*problems));`,
            );
            emit(`if(!replies || !problems) fault(${l},"Allocation failed");`);
            emit(`http_fetch_all(${a}.items,n${id},replies,problems);`);
            emit(
              `${ctype(item)} *made=allocate(list_bytes(${a}.length,sizeof(*made),${l}),${l});`,
            );
            emit(
              `for(size_t i=0;i<n${id};i++) { made[i]=(${ctype(item)}){.tag=${caseNumber(item, "Err")}};`,
            );
            emit(
              `if(problems[i]) made[i].data.p_Err=copy_span(problems[i],strlen(problems[i]),${l});`,
            );
            emit(
              `else { made[i].tag=${caseNumber(item, "Ok")}; made[i].data.p_Ok.m0=replies[i].status;`,
            );
            emit(
              `made[i].data.p_Ok.m1=copy_span(replies[i].type,strlen(replies[i].type),${l});`,
            );
            emit(
              `made[i].data.p_Ok.m2=copy_span(replies[i].body,strlen(replies[i].body),${l}); }`,
            );
            emit(
              "free(problems[i]);free(replies[i].type);free(replies[i].body); }",
            );
            emit(`${v}.items=made; free(replies); free(problems); }`);
            return v;
          }
          case "http_get":
          case "http_send": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Err")}}`);
            const ok = v + ".data.p_Ok";
            const given =
              n.builtin === "http_get"
                ? `NULL,${a},(YMap){0},""`
                : `${a},${b},${c},${d}`;
            emit(
              `{ y_response reply; const char *problem=http_exchange(${given},&reply,${l});`,
            );
            emit(
              `if(problem) ${v}.data.p_Err=copy_span(problem,strlen(problem),${l});`,
            );
            emit(
              `else { ${v}.tag=${caseNumber(t, "Ok")}; ${ok}.m0=reply.status;`,
            );
            emit(`${ok}.m1=copy_span(reply.type,strlen(reply.type),${l});`);
            emit(`${ok}.m2=copy_span(reply.body,strlen(reply.body),${l}); }`);
            emit("free(reply.type);free(reply.body); }");
            return v;
          }
          case "parse_json": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Err")}}`);
            const err = v + ".data.p_Err";
            const parsed = "parsed" + uid++;
            emit(
              `const char *${parsed}=j_parse(${a},${l},&${err}.m0,&${err}.m1,&${err}.m2);`,
            );
            emit(
              `if(${parsed}){ ${v}.tag=${caseNumber(t, "Ok")}; ${v}.data.p_Ok=${parsed}; }`,
            );
            return v;
          }
          case "format_json":
            return a;
          case "json_kind":
            return temp(t, `j_kind(${a})`);
          case "json_null":
            return '"null"';
          case "json_boolean":
            return temp(t, `${a}?"true":"false"`);
          case "json_number":
            if (n.args[0].t === "Decimal")
              return temp(t, `dec_string(${a},-1,${l})`);
            if (n.args[0].t === "Float") return temp(t, `fp_string(${a},${l})`);
            return temp(t, `decimal(${a},${l})`);
          case "json_string":
            return temp(t, `j_quote(${a},${l})`);
          case "json_array":
            return temp(t, `j_build(${a}.length,${a}.items,NULL,${l})`);
          case "json_object":
            return temp(t, `j_build(${a}.length,NULL,&${a},${l})`);
          case "json_items":
          case "json_fields":
          case "json_as_bool":
          case "json_as_text": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "None")}}`);
            const payload = v + ".data.p_Some";
            let ok;
            if (n.builtin === "json_items")
              ok = `j_children(${a},${l},NULL,&${payload}.length,&${payload}.items)`;
            if (n.builtin === "json_fields")
              ok = `j_children(${a},${l},&${payload},NULL,NULL)`;
            if (n.builtin === "json_as_bool") {
              emit(`${payload}=(*${a}=='t');`);
              ok = `*${a}=='t' || *${a}=='f'`;
            }
            if (n.builtin === "json_as_text")
              ok = `*${a}=='"' && (${payload}=j_decode(${a},strlen(${a}),${l}))`;
            emit(`if(${ok}) ${v}.tag=${caseNumber(t, "Some")};`);
            return v;
          }
          case "float":
            return temp(
              t,
              n.args[0].t === "Decimal" ? `fp_decimal(${a})` : `(double)(${a})`,
            );
          case "format_float":
            return temp(t, `fp_fixed(${a},${b},${l})`);
          case "sqrt":
            return temp(t, `fp_sqrt(${a},${l})`);
          case "trunc":
            return temp(t, `fp_trunc(${a},${l})`);
          case "decimal":
            return temp(t, `dec_checked((dec_wide)${a}*1000000,${l})`);
          case "round":
            return temp(t, `dec_round(${a},${b},${l})`);
          case "format_decimal":
            return temp(t, `dec_string(dec_round(${a},${b},${l}),${b},${l})`);
          case "read_line": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "None")}}`);
            emit(
              `if(read_line(&${v}.data.p_Some,${l})) ${v}.tag=${caseNumber(t, "Some")};`,
            );
            return v;
          }
          case "read_file":
          case "write_file": {
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "Err")}}`);
            const args = [a, ...(b ? [b] : []), `&${v}.data.p_Err`, l];
            emit(
              `if(${n.builtin}(${args.join(",")})) ${v}.tag=${caseNumber(t, "Ok")};`,
            );
            return v;
          }
          case "chars": {
            const parts = "parts" + uid++;
            emit(`text_parts ${parts}=text_chars(${a},${l});`);
            return temp(
              t,
              `(${ctype(t)}){.length=${parts}.length,.items=${parts}.items}`,
            );
          }
          case "url_encode":
            return temp(t, `url_encode(${a},${l})`);
          case "trim":
            return temp(t, `trim_text(${a},${l})`);
          case "lower":
          case "upper":
            return temp(
              t,
              `case_text(${a},${Number(n.builtin === "upper")},${l})`,
            );
          case "contains":
            return temp(t, `strstr(${a},${b})!=NULL`);
          case "starts_with":
            return temp(t, `!strncmp(${a},${b},strlen(${b}))`);
          case "ends_with":
            return temp(t, `ends_text(${a},${b})`);
          case "replace":
            return temp(t, `replace_text(${a},${b},${c},${l})`);
          case "join":
            return temp(t, `join_parts(${a}.length,${a}.items,${b},${l})`);
          case "words":
          case "split": {
            const parts = "parts" + uid++;
            emit(`text_parts ${parts}=split_text(${a},${b ?? "NULL"},${l});`);
            return temp(
              t,
              `(${ctype(t)}){.length=${parts}.length,.items=${parts}.items}`,
            );
          }
          case "json_as_float":
          case "json_as_decimal":
          case "json_as_int":
          case "parse_float":
          case "parse_decimal":
          case "parse_int": {
            const parse = {
              parse_float: "fp_parse",
              parse_decimal: "dec_parse",
              parse_int: "read_decimal",
            }[n.builtin.replace("json_as_", "parse_")];
            const v = temp(t, `(${ctype(t)}){.tag=${caseNumber(t, "None")}}`);
            emit(
              `if(${parse}(${a},&${v}.data.p_Some)==1) ${v}.tag=${caseNumber(t, "Some")};`,
            );
            return v;
          }
        }
      }
      if (n.builtin === "args") {
        return temp(
          t,
          "(" +
            ctype(t) +
            "){.length=arg_count,.items=arguments(" +
            loc.line +
            ")}",
        );
      }
      if (n.builtin === "lines") {
        emit("read_lines(" + loc.line + ");");
        return temp(
          t,
          "(" + ctype(t) + "){.length=line_count,.items=line_values}",
        );
      }
      const arg = n.args[0],
        v = n.builtin === "len" ? peek(arg) : expr(arg);
      if (n.builtin === "abs") {
        const from = temp(t, v);
        if (t === "Float") return temp(t, `${from}<0 ? -${from} : ${from}`);
        const minus = t === "Decimal" ? "dec_sub" : "sub";
        return temp(t, `${from}<0 ? ${minus}(0,${from},${loc.line}) : ${from}`);
      }
      if (valueFunctions.has(n.builtin)) {
        const op = n.builtin === "max" ? ">" : "<";
        const better = (b, a) =>
          t === "Text" ? `strcmp(${b},${a}) ${op} 0` : `${b} ${op} ${a}`;
        if (n.args[1]) {
          const a = temp(t, v),
            b = temp(t, expr(n.args[1]));
          return temp(t, `${better(b, a)} ? ${b} : ${a}`);
        }
        const best = temp(t, t === "Text" ? '""' : "0"),
          i = "i" + uid++;
        emit(
          `if(!${v}.length)fault(${loc.line},"${n.builtin} needs a value");`,
        );
        emit(`${best}=${v}.items[0];`);
        emit(
          `for(int64_t ${i}=1;${i}<${v}.length;++${i})if(${better(`${v}.items[${i}]`, best)})${best}=${v}.items[${i}];`,
        );
        return best;
      }
      if (n.builtin === "arg") {
        const fallback = n.args[1] ? expr(n.args[1]) : '""';
        return temp("Text", "argument(" + v + "," + fallback + ")");
      }
      if (n.builtin === "int")
        return temp("Int", "parse_int(" + v + "," + loc.line + ")");
      if (n.builtin === "str") {
        if (arg.t === "Text") return v;
        if (arg.t === "Decimal")
          return temp("Text", `dec_string(${v},-1,${loc.line})`);
        if (arg.t === "Float")
          return temp("Text", `fp_string(${v},${loc.line})`);
        return temp(
          "Text",
          arg.t === "Bool"
            ? v + ' ? "true" : "false"'
            : "decimal(" + v + "," + loc.line + ")",
        );
      }
      if (n.builtin === "len")
        return temp(
          "Int",
          arg.t === "Text" ? "text_len(" + v + ",0)" : v + ".length",
        );
      const add = { Int: "add", Decimal: "dec_add", Float: "fp_add" }[t];
      const sum = temp(t, "0"),
        i = "i" + uid++;
      emit(
        "for(int64_t " +
          i +
          "=0;" +
          i +
          "<" +
          v +
          ".length;++" +
          i +
          ") " +
          sum +
          "=" +
          add +
          "(" +
          sum +
          "," +
          v +
          ".items[" +
          i +
          "]," +
          loc.line +
          ");",
      );
      return sum;
    }
    if (n.args) {
      const args = n.args.map(n.name === "print" ? peek : expr);
      if (n.name === "print") {
        args.forEach((v, i) => {
          if (i) emit("putchar(' ');");
          display(n.args[i].t, v, n.args[i].loc.line);
        });
        emit("putchar(10);");
        return "0";
      }
      if (n.callee) {
        const f = "v_" + n.name;
        const result = temp(
          t,
          `${f}.call(${[roots, f + ".env", ...args].join(", ")})`,
        );
        emit("source_file=" + sourceName(loc.file) + ";");
        return result;
      }
      if (functions.get(n.name).foreign) emit(`foreign_line=${loc.line};`);
      const result = temp(
        t,
        names.get(n.name) +
          "(" +
          [...(library ? [] : [roots]), ...args].join(", ") +
          ")",
      );
      if (!library && functions.get(n.name).loc.file !== loc.file)
        emit("source_file=" + sourceName(loc.file) + ";");
      return result;
    }
    if (n.name) {
      if (isTracked(n)) emit(`own_${n.name}=0;`);
      return "v_" + n.name;
    }
    if (typeof n.value === "string")
      return (
        '"' +
        [...new TextEncoder().encode(n.value)]
          .map((b) => "\\" + b.toString(8).padStart(3, "0"))
          .join("") +
        '"'
      );
    if (typeof n.value === "boolean") return n.value ? "1" : "0";
    if (typeof n.value === "number") return n.value.toExponential(16);
    if (typeof n.value === "bigint") return "INT64_C(" + n.value + ")";
    if (n.units !== undefined) return "INT64_C(" + n.units + ")";
    if (n.unary === "-" && (n.a.value ?? n.a.units) === 1n << 63n)
      return "INT64_MIN";
    // Joined lists can share storage. Everything else here makes a new value.
    const use = t.startsWith("List<") ? expr : peek;
    const a = use(n.a);
    const prefix =
      t === "Float" ? "fp_" : t === "Decimal" && op !== "%" ? "dec_" : "";
    if (n.unary)
      return temp(
        t,
        n.unary === "not"
          ? "!" + a
          : prefix + "sub(0," + a + "," + loc.line + ")",
      );
    if (op === "and" || op === "or") {
      const v = temp(t, a);
      const saved = roots;
      emit("if (" + (op === "or" ? "!" : "") + v + "){");
      const b = expr(n.b);
      emit(v + " = " + b + "; }");
      roots = saved;
      return v;
    }
    const b = use(n.b);
    if (op === "+" && t === "Text")
      return temp(t, "join_text(" + a + "," + b + "," + loc.line + ")");
    if (op === "+" && t.startsWith("List<")) {
      const v = temp(
        t,
        `(${ctype(t)}){.length=${a}.length+${b}.length,.items=list_extend(${a}.items,${a}.length,${b}.length,sizeof(*${a}.items),${loc.line})}`,
      );
      emit(
        `if(${b}.length)memcpy(${v}.items+${a}.length,${b}.items,(size_t)${b}.length*sizeof(*${v}.items));`,
      );
      return v;
    }
    const helper = {
      "+": "add",
      "-": "sub",
      "*": "mul",
      "/": "quot",
      "%": "rem",
    }[op];
    if (helper)
      return temp(t, prefix + helper + "(" + [a, b, loc.line].join(",") + ")");
    if (op === "==" || op === "!=")
      return temp(t, (op === "!=" ? "!" : "") + equal(n.a.t, a, b, loc.line));
    if (n.a.t === "Text") return temp(t, `strcmp(${a},${b}) ${op} 0`);
    return temp(t, a + " " + op + " " + b);
  }
  // Compile the body as its own C function. A short function keeps a copy of
  // each value it uses in a block that starts with that block's visitor.
  function lambda(n) {
    const id = uid++,
      { line, file } = n.loc;
    for (const c of n.captures)
      if (tracked.has(c.name)) emit(`own_${c.name}=0;`);
    const saved = { out, roots, returnType, tracked, withs, loopStart };
    tracked = new Set();
    withs = [];
    loopStart = 0;
    const fields = n.captures.map((c, i) => ctype(c.type) + " m" + i + ";");
    if (fields.length) {
      const visits = n.captures.flatMap(({ type }, i) => {
        const trace = tracer(type);
        return trace ? `${trace}(&env->m${i});` : [];
      });
      lifted.push(
        `struct E${id} { YTrace visit; ${fields.join(" ")} };
static void visit_E${id}(const void *address) {
  const struct E${id} *env = address; (void)env;
  ${visits.join("\n  ")}
}`,
      );
    }
    out = [];
    roots = "caller";
    returnType = n.type;
    const params = n.params.map((p) => ctype(p.type) + " v_" + p.name);
    emit(
      `static ${ctype(n.type)} lambda${id}(${["const YRoot *caller", "const void *address", ...params].join(", ")}) {`,
    );
    emit(`GUARD(${line});`);
    emit("source_file=" + sourceName(file) + ";");
    if (fields.length) emit(`const struct E${id} *env=address;`);
    n.captures.forEach((c, i) =>
      emit(`${ctype(c.type)} v_${c.name}=env->m${i};`),
    );
    block(n.body);
    emit("}");
    lifted.push(out.join("\n"));
    ({ out, roots, returnType, tracked, withs, loopStart } = saved);
    let env = "NULL";
    if (fields.length) {
      env = "env" + id;
      emit(`struct E${id} *${env}=allocate(sizeof(*${env}),${line});`);
      const values = n.captures.map((c) => "v_" + c.name);
      emit(
        `*${env}=(struct E${id}){${["visit_E" + id, ...values].join(",")}};`,
      );
    }
    return temp(n.t, `(${ctype(n.t)}){.env=${env},.call=lambda${id}}`);
  }
  const wrappers = new Set();
  function reference(n) {
    const target = names.get(n.fnref),
      f = functions.get(n.fnref);
    if (!wrappers.has(target)) {
      wrappers.add(target);
      const params = f.params.map((p, i) => ctype(p.type) + " a" + i);
      lifted.push(
        `static ${ctype(f.result)} value_${target}(${["const YRoot *caller", "const void *env", ...params].join(", ")}) {
  return ${target}(${["caller", ...params.map((_, i) => "a" + i)].join(", ")});
}`,
      );
    }
    return temp(n.t, `(${ctype(n.t)}){.env=NULL,.call=value_${target}}`);
  }
  function method(n) {
    const { t, loc } = n,
      line = loc.line;
    const [v, a, b] = n.args.map(expr);
    if (n.method === "remove") return temp(t, `map_remove(${v},${a},${line})`);
    if (n.method === "append") {
      const list = temp(
        t,
        `(${ctype(t)}){.length=${v}.length+1,.items=list_extend(${v}.items,${v}.length,1,sizeof(*${v}.items),${line})}`,
      );
      emit(`${list}.items[${v}.length]=${a};`);
      return list;
    }
    if (t === "Text") return temp(t, `slice_text(${v},${a},${b},${line})`);
    const from = temp("Int", `clamp(${a},${v}.length)`),
      to = temp("Int", `clamp(${b},${v}.length)`);
    emit(`if(${to}<${from})${to}=${from};`);
    return temp(
      t,
      `(${ctype(t)}){.length=${to}-${from},.items=${to}==${from}?NULL:list_copy(${v}.items+${from},${to}-${from},sizeof(*${v}.items),${line})}`,
    );
  }
  function collection(n) {
    const { t, loc, builtin } = n,
      line = loc.line,
      i = "i" + uid++;
    const [source, by] = n.args.map(expr);
    const make = (length) =>
      `(${ctype(t)}){.length=0,.items=allocate(list_bytes(${length},sizeof(*((${ctype(t)}*)0)->items),${line}),${line})}`;
    if (builtin === "keys") {
      const nodes = orderedNodes(source, line);
      const v = temp(t, make(source + ".length"));
      emit(
        `for(int64_t ${i}=0;${i}<${source}.length;${i}++)${v}.items[${v}.length++]=${nodes}[${i}]->key;`,
      );
      return v;
    }
    let keys = source,
      key = parameters(t)[0];
    if (by) {
      key = parameters(n.args[1].t)[1];
      const type = ctype("List<" + key + ">");
      keys = temp(
        "List<" + key + ">",
        `(${type}){.length=0,.items=allocate(list_bytes(${source}.length,sizeof(*((${type}*)0)->items),${line}),${line})}`,
      );
      emit(`for(int64_t ${i}=0;${i}<${source}.length;${i}++){`);
      const saved = roots;
      const value = temp(
        key,
        `${by}.call(${roots}, ${by}.env, ${source}.items[${i}])`,
      );
      emit(`${keys}.items[${keys}.length++]=${value}; }`);
      roots = saved;
      emit("source_file=" + sourceName(loc.file) + ";");
      poll();
    }
    const compare = { Text: "cmp_text", Float: "cmp_float" }[key] ?? "cmp_int";
    const order = "order" + uid++;
    emit(
      `int64_t *${order}=sort_order(${keys}.items,${source}.length,sizeof(*${keys}.items),${compare},${line});`,
    );
    const v = temp(t, make(source + ".length"));
    emit(
      `for(int64_t ${i}=0;${i}<${source}.length;${i}++)${v}.items[${v}.length++]=${source}.items[${order}[${i}]];`,
    );
    return v;
  }
  function loop(body, end) {
    const before = loopStart;
    loopStart = withs.length;
    block(body, end);
    loopStart = before;
  }
  function block(body, loopEnd) {
    const outer = roots;
    for (const s of body) {
      const before = roots;
      const v = "v_" + s.name;
      // A loop guard must recompute all its temporaries on every iteration.
      // Use a label for break because a match emits its own C switch.
      if (s.kind === "while") {
        const end = "end" + uid++;
        emit("for(;;){");
        const condition = expr(s.x);
        emit("if(!(" + condition + "))break;");
        roots = before;
        loop(s.body, end);
        emit("} " + end + ":;");
        continue;
      }
      const changes = updates(s);
      if (changes) {
        update(s.name, changes);
        roots = before;
        continue;
      }
      const val = s.range
        ? temp("Int", expr(s.x.args[0]))
        : s.x
          ? expr(s.x)
          : "0";
      switch (s.kind) {
        case "let":
        case "var":
          emit(ctype(s.x.t) + " " + v + " = " + val + ";");
          track(s.name);
          roots = before;
          protect(s.x.t, v);
          continue;
        case "assign":
          emit(v + " = " + val + ";");
          if (tracked.has(s.name)) emit(`own_${s.name}=0;`);
          break;
        case "return":
          emit(closing(0) + "return " + val + ";");
          break;
        case "match": {
          roots = before;
          const type = s.x.t,
            subject = temp(type, val);
          emit("switch (" + caseOf(type, subject) + ") {");
          for (const arm of s.arms) {
            emit(
              (arm.tag === "_"
                ? "default"
                : "case " + caseNumber(type, arm.tag)) + ": {",
            );
            arm.bindings.forEach((name, k) => {
              const payload = variants(type, enums).get(arm.tag)[k];
              emit(
                `${ctype(payload)} v_${name} = ${carried(type, subject, arm.tag, k)}; (void)v_${name};`,
              );
            });
            block(arm.body, loopEnd);
            emit("break; }");
          }
          if (s.arms.at(-1).tag !== "_")
            emit("default: fault(" + s.loc.line + ', "Invalid case");');
          emit("}");
          break;
        }
        case "with":
          emit(`{ ${ctype(s.x.t)} ${v} = ${val};`);
          roots = before;
          protect(s.x.t, v);
          withs.push(v);
          block(s.body, loopEnd);
          withs.pop();
          emit(`handle_close(${v}); }`);
          break;
        case "if":
          emit("if (" + val + ") {");
          roots = before;
          block(s.yes, loopEnd);
          emit("} else {");
          block(s.no, loopEnd);
          emit("}");
          break;
        case "break":
          emit(closing(loopStart) + "goto " + loopEnd + ";");
          break;
        case "continue":
          emit(closing(loopStart) + "continue;");
          break;
        case "for": {
          const end = "end" + uid++;
          roots = before;
          if (!s.range) {
            const items = temp(s.x.t, val),
              i = "i" + uid++,
              map = s.x.t.startsWith("Map<");
            let element = `${items}.items[${i}]`;
            if (map) {
              poll();
              const nodes = orderedNodes(items, s.loc.line);
              root(nodes, "NULL");
              element = `${nodes}[${i}]->key`;
            }
            emit(
              "for(int64_t " +
                i +
                "=0;" +
                i +
                "<" +
                items +
                ".length;++" +
                i +
                "){",
            );
            emit(`${ctype(parameters(s.x.t)[0])} ${v}=${element}; (void)${v};`);
            loop(s.body, end);
            emit("} " + end + ":;");
            break;
          }
          emit(
            "for(int64_t " + v + "=0; " + v + "<" + val + "; ++" + v + ") {",
          );
          loop(s.body, end);
          emit("} " + end + ":;");
          break;
        }
      }
      roots = before;
    }
    roots = outer;
  }
  // Load the function on its first call and convert each value both ways.
  function foreign({ params, result, foreign: f }) {
    const text = (s) => '"' + s + '"';
    const name = text(f.symbol);
    const load = (variable, { library, symbol }) => {
      emit(`static void *${variable};`);
      emit(
        `if(!${variable})${variable}=foreign_symbol(${text(library)},${text(symbol)});`,
      );
    };
    emit("(void)caller;");
    load("symbol", f);
    const made = handle(result) ? result : parameters(result)[0];
    if (handle(made)) load("closer", records.get(made).closes);
    const kinds = [],
      values = [];
    for (const { c, value, param, out } of f.args) {
      if (out) {
        emit("void *made=NULL;");
        kinds.push("void **");
        values.push("&made");
        continue;
      }
      const p = params[param],
        v = p && "v_" + p.name;
      if (c === "Int32") {
        kinds.push("int32_t");
        values.push(p ? `foreign_int(${v},${text(p.name)})` : String(value));
      } else if (!p) {
        kinds.push(c === "Pointer" ? "void *" : "int64_t");
        values.push((c === "Pointer" ? "(void *)(intptr_t)" : "") + value);
      } else if (handle(p.type)) {
        kinds.push("void *");
        values.push(`handle_raw(${v},${text(records.get(p.type).name)})`);
      } else {
        kinds.push(p.type === "Bool" ? "int" : ctype(p.type));
        values.push(v);
      }
    }
    const pointer = handle(made) && !f.out;
    const back = f.c
      ? "int32_t"
      : result === "Unit"
        ? "void"
        : result === "Bool"
          ? "int"
          : pointer
            ? "void *"
            : made === "Text"
              ? "const char *"
              : ctype(result);
    const call = `((${back} (*)(${kinds.join(",") || "void"}))symbol)(${values.join(",")})`;
    if (result === "Unit") return emit(call + "; return 0;");
    emit(`${back} got=${call};`);
    if (f.out) {
      const type = ctype(result);
      emit("if(got || !made){ if(made)((void (*)(void *))closer)(made);");
      emit(
        `return (${type}){.tag=${caseNumber(result, "Err")},.data.p_Err=got}; }`,
      );
      emit(
        `return (${type}){.tag=${caseNumber(result, "Ok")},.data.p_Ok=handle_new(made,closer)};`,
      );
    } else if (result.startsWith("Option<")) {
      const type = ctype(result),
        value = pointer
          ? "handle_new(got,closer)"
          : `foreign_text(got,${name})`;
      emit(`if(!got)return (${type}){.tag=${caseNumber(result, "None")}};`);
      emit(
        `return (${type}){.tag=${caseNumber(result, "Some")},.data.p_Some=${value}};`,
      );
    } else if (pointer) {
      emit(`if(!got)foreign_fault(${name}," returned no value");`);
      emit("return handle_new(got,closer);");
    } else if (result === "Text") emit(`return foreign_text(got,${name});`);
    else emit(result === "Bool" ? "return got!=0;" : "return got;");
  }
  for (const pair of functions) {
    const f = pair[1];
    if (f.foreign) {
      if (!usesForeign) declarations.push(foreignRuntime);
      usesForeign = true;
      emit(signature(pair) + " {");
      foreign(f);
      emit("}");
      continue;
    }
    returnType = f.result;
    roots = hasCaller(f) ? "caller" : "NULL";
    emit(signature(pair) + " {");
    if (!library) emit("source_file=" + sourceName(f.loc.file) + ";");
    if (!library && !f.script) emit(`GUARD(${f.loc.line});`);
    tracked = findTracked(f.body);
    for (const p of f.params) track(p.name);
    block(f.body);
    if (f.result === "Unit") emit("return 0;");
    emit("}");
  }
  if (library) {
    for (const { name, key, arity } of exports.api) {
      const args = Array.from({ length: arity }, (_, i) => "a" + i);
      const decl = [...args.map((a) => "int64_t " + a), "int64_t *result"];
      emit("int32_t yavr_" + name + "(" + decl.join(",") + "){");
      emit("if(!result)return 2;");
      emit("if(setjmp(fault_target))return 1;");
      emit(
        "*result=" + names.get(key) + "(" + args.join(",") + "); return 0; }",
      );
    }
    return [
      libraryPrelude,
      arithmetic,
      ...declarations,
      ...prototypes,
      ...out,
    ].join("\n");
  }
  emit(String.raw`
#ifdef _WIN32
#include <windows.h>
#include <fcntl.h>
#include <io.h>
int wmain(int argc,wchar_t **wide) {
  SetConsoleOutputCP(CP_UTF8);
  SetConsoleCP(CP_UTF8);
  _setmode(_fileno(stdin),_O_BINARY);
  _setmode(_fileno(stdout),_O_BINARY);
  char **argv=permanent((size_t)argc*sizeof(*argv),1);
  for(int i=0;i<argc;i++){
    int n=WideCharToMultiByte(CP_UTF8,0,wide[i],-1,NULL,0,NULL,NULL);
    if(n<=0)fault(1,"Invalid argument");
    argv[i]=permanent((size_t)n,1);
    WideCharToMultiByte(CP_UTF8,0,wide[i],-1,argv[i],n,NULL,NULL);
  }
#else
int main(int argc,char **argv) {
#endif
  stack_init();`);
  if (entry === "main") {
    if (command)
      emit("int status=read_inputs(argc,argv); if(status>=0)return status;");
    emit("arg_count=argc-1; arg_values=argv+1;");
    emit(names.get(entryName) + (hasCaller(target) ? "(NULL);" : "();"));
  } else {
    emit(
      "if(argc!=2) return 2; char *end; errno=0; intmax_t n=strtoimax(argv[1],&end,10);",
    );
    emit(
      "if(errno || *end || end==argv[1] || n>INT64_MAX || n<INT64_MIN) return 2;",
    );
    const result = names.get(entryName) + "(NULL,n)";
    if (target.result === "Int")
      emit('printf("%" PRId64 "\\n",' + result + ");");
    else if (target.result === "Decimal")
      emit("dec_show(" + result + ");putchar(10);");
    else if (target.result === "Float")
      emit("fp_show(" + result + ");putchar(10);");
    else if (target.result === "Bool")
      emit("puts(" + result + ' ? "true" : "false");');
    else emit("puts(" + result + ");");
  }
  emit("return 0; }");
  return [
    // Sockets and processes need declarations that strict C11 leaves out.
    // On macOS the first definition alone would hide some of them.
    ...(usesHttp || usesFiles
      ? ["#define _POSIX_C_SOURCE 200809L\n#define _DARWIN_C_SOURCE"]
      : []),
    prelude,
    arithmetic,
    ...(usesDecimals ? [decimalRuntime] : []),
    ...(usesFloats ? [floatRuntime] : []),
    ...(usesFloats && usesDecimals ? [decimalToFloat] : []),
    ...declarations,
    ...prototypes,
    ...lifted,
    ...out,
  ].join("\n");
}
