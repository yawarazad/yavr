import { builtins, jsonFunctions } from "./docs/standard.mjs?v=alpha16";
import { jsonRuntime } from "./native-json.mjs";
// Experimental lowering of checked programs to C11 + overflow builtins.
// Variables get compiler-owned names. Emit each expression in source order.
import { parameters, variants } from "./docs/check.mjs?v=alpha16";
import { memoryRuntime } from "./memory.mjs";
import { mapRuntime } from "./maps.mjs";
import { decimalRuntime } from "./native-decimal.mjs";
import { floatRuntime, decimalToFloat } from "./native-float.mjs";
import { portable } from "./docs/portable.mjs?v=alpha16";
import { prepare } from "./docs/yavr.mjs?v=alpha16";

const prelude = String.raw`
#include <stdlib.h>
#include <stdint.h>
#include <stddef.h>
#include <inttypes.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
static const char *source_file="main.yavr";
static void fault(int line, const char *message) {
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
static int64_t line_count;
static const char **line_values;
static void read_lines(int line){
  if(line_values)return;
  char *buf=permanent(65537,line);
  size_t size=0;
  int ch;
  while((ch=getchar())!=EOF){
    if(size==65536 || ch==0)fault(line,"Expected up to 65,536 bytes of text without NUL bytes");
    buf[size++]=(char)ch;
  }
  if(ferror(stdin))fault(line,"Cannot read standard input");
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
  char *s=allocate(22,line);
  snprintf(s,22,"%" PRId64,n);
  return s;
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
  int64_t units=(count-1)*text_len(sep,1);
  size_t width=strlen(sep), bytes=(size_t)(count-1)*width;
  for(int64_t i=0;i<count;i++){
    units+=text_len(items[i],1);
    if(units>50000)fault(line,"Text limit exceeded");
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
  if(text_len(a,1)+text_len(b,1)>50000) fault(line,"Text limit exceeded");
  size_t x=strlen(a),y=strlen(b);
  char *p=allocate(x+y+1,line);
  memcpy(p,a,x);
  memcpy(p+x,b,y+1);
  return p;
}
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
static void fault(int line, const char *message) { longjmp(fault_target, 1); }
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
  // Generate inner types first so every union stores complete values.
  const types = new Map(),
    declarations = [];
  let usesMaps = false;
  let usesDecimals = false;
  let usesFloats = false;
  let usesJson = false;
  function ctype(t) {
    if (t === "Decimal") usesDecimals = true;
    if (t === "Float") {
      usesFloats = true;
      return "double";
    }
    if (t === "Text" || t === "Json") return "const char*";
    if (["Int", "Decimal", "Bool", "Unit"].includes(t) || enums.has(t))
      return "int64_t";
    if (types.has(t)) return types.get(t);
    if (t.startsWith("Map<")) {
      if (!usesMaps) declarations.push(mapRuntime);
      usesMaps = true;
      const name = "Y" + types.size;
      types.set(t, name);
      declarations.push("typedef YMap " + name + ";");
      return name;
    }
    if (records.has(t)) {
      const fields = records
        .get(t)
        .fields.map((field) => ctype(field.type) + " m" + field.slot + ";");
      const name = "Y" + types.size;
      types.set(t, name);
      declarations.push(
        "typedef struct { " + fields.join(" ") + " } " + name + ";",
      );
      return name;
    }
    if (t.startsWith("List<")) {
      const item = ctype(t.slice(5, -1));
      const name = "Y" + types.size;
      types.set(t, name);
      declarations.push(
        "typedef struct { int64_t length; " + item + " *items; } " + name + ";",
      );
      return name;
    }
    const cases = variants(t, enums);
    if (!cases) abort("Unsupported type " + t);
    const fields = [...cases]
      .filter(([, payload]) => payload)
      .map(([tag, type]) => ctype(type) + " p_" + tag + ";");
    const name = "Y" + types.size;
    types.set(t, name);
    declarations.push(
      "typedef struct { int tag; union { " +
        fields.join(" ") +
        " } data; } " +
        name +
        ";",
    );
    return name;
  }
  const caseNumber = (type, tag) =>
    [...variants(type, enums).keys()].indexOf(tag);
  // Generate a visitor only for types that can reference heap storage.
  // Inspect the active variant only. Map branches and list storage can be
  // shared across arbitrarily many snapshots.
  const traces = new Map();
  function tracer(t) {
    if (t === "Text" || t === "Json") return "trace_text";
    if (enums.has(t) || ["Int", "Decimal", "Float", "Bool", "Unit"].includes(t))
      return null;
    if (traces.has(t)) return traces.get(t);
    const type = ctype(t),
      body = [];
    if (records.has(t)) {
      for (const field of records.get(t).fields) {
        const trace = tracer(field.type);
        if (trace) body.push(`${trace}(&v->m${field.slot});`);
      }
    } else if (t.startsWith("Map<")) {
      const item = tracer(parameters(t)[1]);
      body.push(`trace_nodes(v->root, ${item ?? "NULL"});`);
    } else if (t.startsWith("List<")) {
      const item = tracer(parameters(t)[0]);
      body.push("if (!mark_block(v->items)) return;");
      if (item)
        body.push(`for (int64_t i=0;i<v->length;i++) ${item}(&v->items[i]);`);
    } else {
      for (const [tag, payload] of variants(t, enums)) {
        const trace = payload && tracer(payload);
        if (trace)
          body.push(
            `if (v->tag==${caseNumber(t, tag)}) ${trace}(&v->data.p_${tag});`,
          );
      }
    }
    const name = body.length ? "trace_" + type : null;
    if (name)
      declarations.push(`static void ${name}(const void *address) {
  const ${type} *v = address;
  ${body.join("\n  ")}
}`);
    traces.set(t, name);
    return name;
  }
  const collectionEquality = new Set();
  function mapItem(t, node) {
    return `(*(${ctype(t)} const *)${node}->value)`;
  }
  function equal(t, a, b) {
    if (records.has(t)) {
      const tests = records
        .get(t)
        .fields.map(({ type, slot }) =>
          equal(type, a + ".m" + slot, b + ".m" + slot),
        );
      return "(" + tests.join(" && ") + ")";
    }
    if (t.startsWith("Map<")) {
      const type = ctype(t),
        fn = "eq_" + type;
      if (!collectionEquality.has(type)) {
        const item = parameters(t)[1];
        const test = equal(item, mapItem(item, "a"), mapItem(item, "b"));
        declarations.push(`static int ${fn}_nodes(const YNode *a, YMap other) {
  if (!a) return 1;
  const YNode *b = map_find(other, a->key);
  return b && (${test}) && ${fn}_nodes(a->child[0], other) && ${fn}_nodes(a->child[1], other);
}
static int ${fn}(YMap a, YMap b) {
  return a.root == b.root || (a.length == b.length && ${fn}_nodes(a.root, b));
}`);
        collectionEquality.add(type);
      }
      return `${fn}(${a},${b})`;
    }
    if (t.startsWith("List<")) {
      const type = ctype(t),
        fn = "eq_" + type;
      if (!collectionEquality.has(type)) {
        const test = equal(t.slice(5, -1), "a.items[i]", "b.items[i]");
        declarations.push(
          "static int " +
            fn +
            "(" +
            type +
            " a," +
            type +
            " b) {" +
            "if(a.length!=b.length)return 0; for(int64_t i=0;i<a.length;i++){if(!(" +
            test +
            "))return 0;} return 1;}",
        );
        collectionEquality.add(type);
      }
      return fn + "(" + a + "," + b + ")";
    }
    if (t === "Text" || t === "Json") return "(strcmp(" + a + "," + b + ")==0)";
    const cases = variants(t, enums);
    if (!cases || enums.has(t)) return "(" + a + "==" + b + ")";
    const checks = [a + ".tag==" + b + ".tag"];
    for (const [tag, type] of cases) {
      if (!type) continue;
      const field = ".data.p_" + tag;
      checks.push(
        "(" +
          a +
          ".tag!=" +
          caseNumber(t, tag) +
          " || " +
          equal(type, a + field, b + field) +
          ")",
      );
    }
    return "(" + checks.join(" && ") + ")";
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
    "(int depth" +
    (hasCaller(f) ? ", const YRoot *caller" : "") +
    f.params.map((p) => ", " + ctype(p.type) + " v_" + p.name).join("") +
    ")";
  const out = [];
  let uid = 0;
  const emit = (s) => out.push(s);
  for (const pair of functions) emit(signature(pair) + ";");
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
  function display(t, v, line) {
    if (t === "Text" || t === "Json") emit("fputs(" + v + ",stdout);");
    else if (t === "Bool") emit("fputs(" + v + ' ? "true" : "false",stdout);');
    else if (t === "Int") emit('printf("%" PRId64,(int64_t)(' + v + "));");
    else if (t === "Decimal") emit("dec_show(" + v + ");");
    else if (t === "Float") emit("fp_show(" + v + ");");
    else if (records.has(t)) {
      const record = records.get(t);
      emit('fputs("' + record.name + '(",stdout);');
      for (const { name, type, slot } of record.fields) {
        emit('fputs("' + (slot ? ", " : "") + name + ': ",stdout);');
        display(type, v + ".m" + slot, line);
      }
      emit("putchar(')');");
    } else if (t.startsWith("Map<")) {
      const nodes = orderedNodes(v, line),
        item = parameters(t)[1],
        i = "i" + uid++;
      emit(`putchar('{'); for(int64_t ${i}=0;${i}<${v}.length;++${i}){`);
      emit(
        `if(${i})fputs(", ",stdout); fputs(${nodes}[${i}]->key,stdout); fputs(": ",stdout);`,
      );
      display(item, mapItem(item, `${nodes}[${i}]`), line);
      emit("} putchar('}');");
    } else if (t.startsWith("List<")) {
      const i = "i" + uid++;
      emit(
        "putchar('['); for(int64_t " +
          i +
          "=0;" +
          i +
          "<" +
          v +
          ".length;++" +
          i +
          "){",
      );
      emit("if(" + i + ')fputs(", ",stdout);');
      display(t.slice(5, -1), v + ".items[" + i + "]", line);
      emit("} putchar(']');");
    } else {
      const subject = enums.has(t) ? v : v + ".tag";
      emit("switch(" + subject + "){");
      for (const [tag, payload] of variants(t, enums)) {
        emit(
          "case " +
            caseNumber(t, tag) +
            ': { fputs("' +
            tag.split("::").at(-1) +
            '",stdout);',
        );
        if (payload) {
          emit("putchar('(');");
          display(payload, v + ".data.p_" + tag, line);
          emit("putchar(')');");
        }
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
        `if (${result}.tag == ${caseNumber(source, "Err")}) return (${ctype(returnType)}){.tag=${caseNumber(returnType, "Err")},.data.p_Err=${result}.data.p_Err};`,
      );
      return result + ".data.p_Ok";
    }
    if (t === "Decimal") usesDecimals = true;
    if (t === "Float") usesFloats = true;
    if (
      n.list ||
      n.entries ||
      n.set ||
      (op === "+" && t === "Text") ||
      jsonFunctions.has(n.builtin) ||
      (n.builtin && (t === "Text" || t === "List<Text>")) ||
      (n.name === "print" && n.args.some((arg) => tracer(arg.t)))
    )
      poll();
    if (n.record) {
      // Emit calls in source order. C initializer order alone cannot guarantee it.
      const fields = n.fields.map(({ slot, x }) => ".m" + slot + "=" + expr(x));
      return temp(t, "(" + ctype(t) + "){" + fields.join(",") + "}");
    }
    if (n.field) return expr(n.base) + ".m" + n.slot;
    if (n.tag) {
      const id = caseNumber(t, n.tag);
      if (enums.has(t)) return String(id);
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
    if (n.entries || n.set) {
      const v = temp(t, n.set ? expr(n.set) : "(YMap){0}");
      for (const { key, item } of n.entries ?? [
        { key: n.index, item: n.item },
      ]) {
        const saved = roots;
        const k = expr(key),
          data = temp(item.t, expr(item));
        emit(
          `${v}=map_set(${v},${k},&${data},sizeof(${data}),${key.loc.line});`,
        );
        roots = saved;
      }
      return v;
    }
    if (n.get && n.get.t.startsWith("Map<")) {
      const map = expr(n.get),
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
      const list = expr(n.get),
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
    if (n.builtin) {
      if (builtins.has(n.builtin)) {
        const [a, b, c] = n.args.map(expr);
        const l = loc.line;
        if (jsonFunctions.has(n.builtin) && !usesJson) {
          // The projections share the map runtime, including insertion order.
          ctype("Map<Text,Json>");
          declarations.push(jsonRuntime);
          usesJson = true;
        }
        switch (n.builtin) {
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
        v = expr(arg);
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
      const args = n.args.map(expr);
      if (n.name === "print") {
        args.forEach((v, i) => {
          if (i) emit("putchar(' ');");
          display(n.args[i].t, v, n.args[i].loc.line);
        });
        emit("putchar(10);");
        return "0";
      }
      const result = temp(
        t,
        names.get(n.name) +
          "(depth + 1" +
          (library ? "" : ", " + roots) +
          args.map((x) => ", " + x).join("") +
          ")",
      );
      if (!library && functions.get(n.name).loc.file !== loc.file)
        emit("source_file=" + sourceName(loc.file) + ";");
      return result;
    }
    if (n.name) return "v_" + n.name;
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
    const a = expr(n.a);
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
    const b = expr(n.b);
    if (op === "+" && t === "Text")
      return temp(t, "join_text(" + a + "," + b + "," + loc.line + ")");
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
      return temp(t, (op === "!=" ? "!" : "") + equal(n.a.t, a, b));
    return temp(t, a + " " + op + " " + b);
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
        block(s.body, end);
        emit("} " + end + ":;");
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
          roots = before;
          protect(s.x.t, v);
          continue;
        case "assign":
          emit(v + " = " + val + ";");
          break;
        case "return":
          emit("return " + val + ";");
          break;
        case "match": {
          roots = before;
          const type = s.x.t,
            subject = temp(type, val);
          emit("switch (" + subject + (enums.has(type) ? "" : ".tag") + ") {");
          for (const arm of s.arms) {
            emit("case " + caseNumber(type, arm.tag) + ": {");
            if (arm.binding) {
              const payload = variants(type, enums).get(arm.tag);
              emit(
                ctype(payload) +
                  " v_" +
                  arm.binding +
                  " = " +
                  subject +
                  ".data.p_" +
                  arm.tag +
                  ";",
              );
            }
            block(arm.body, loopEnd);
            emit("break; }");
          }
          emit("default: fault(" + s.loc.line + ', "Invalid case"); }');
          break;
        }
        case "if":
          emit("if (" + val + ") {");
          roots = before;
          block(s.yes, loopEnd);
          emit("} else {");
          block(s.no, loopEnd);
          emit("}");
          break;
        case "break":
          emit("goto " + loopEnd + ";");
          break;
        case "continue":
          emit("continue;");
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
            emit(`${ctype(parameters(s.x.t)[0])} ${v}=${element};`);
            block(s.body, end);
            emit("} " + end + ":;");
            break;
          }
          emit(
            "for(int64_t " + v + "=0; " + v + "<" + val + "; ++" + v + ") {",
          );
          block(s.body, end);
          emit("} " + end + ":;");
          break;
        }
      }
      roots = before;
    }
    roots = outer;
  }
  for (const pair of functions) {
    const f = pair[1];
    returnType = f.result;
    roots = hasCaller(f) ? "caller" : "NULL";
    emit(signature(pair) + " {");
    if (!library) emit("source_file=" + sourceName(f.loc.file) + ";");
    emit(
      "if(depth > 100) fault(" + f.loc.line + ',"Recursion limit exceeded");',
    );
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
        "*result=" +
          names.get(key) +
          "(" +
          ["1", ...args].join(",") +
          "); return 0; }",
      );
    }
    return [libraryPrelude, arithmetic, ...declarations, ...out].join("\n");
  }
  emit(String.raw`
#ifdef _WIN32
#include <windows.h>
#include <fcntl.h>
#include <io.h>
int wmain(int argc,wchar_t **wide) {
  SetConsoleOutputCP(CP_UTF8);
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
#endif`);
  if (entry === "main") {
    if (command)
      emit("int status=read_inputs(argc,argv); if(status>=0)return status;");
    emit("arg_count=argc-1; arg_values=argv+1;");
    emit(names.get(entryName) + (hasCaller(target) ? "(1, NULL);" : "(1);"));
  } else {
    emit(
      "if(argc!=2) return 2; char *end; errno=0; intmax_t n=strtoimax(argv[1],&end,10);",
    );
    emit(
      "if(errno || *end || end==argv[1] || n>INT64_MAX || n<INT64_MIN) return 2;",
    );
    const result = names.get(entryName) + "(1,NULL,n)";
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
    prelude,
    arithmetic,
    ...(usesDecimals ? [decimalRuntime] : []),
    ...(usesFloats ? [floatRuntime] : []),
    ...(usesFloats && usesDecimals ? [decimalToFloat] : []),
    ...declarations,
    ...out,
  ].join("\n");
}
