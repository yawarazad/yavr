// Experimental lowering of checked programs to C11 + overflow builtins.
// Variables get compiler-owned names. Emit each expression in source order.
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  constants,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { variants } from "./docs/check.mjs?v=alpha5";
import { prepare } from "./docs/yavr.mjs";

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
// Immutable lists and joined strings live until the process exits.
// Bound the entire arena, including bookkeeping, so loops fail predictably.
typedef struct allocation {
  struct allocation *prev;
  max_align_t data[];
} allocation;
static allocation *allocations;
static size_t remaining=64*1024*1024;
static void release_all(void) {
  while(allocations) {
    allocation *old=allocations;
    allocations=old->prev;
    free(old);
  }
}
static void *allocate(size_t bytes, int line) {
  if (remaining<sizeof(allocation) || bytes>remaining-sizeof(allocation))
    fault(line,"Allocation limit exceeded");
  if (!allocations && atexit(release_all)) fault(line,"Cannot register cleanup");
  remaining-=sizeof(allocation)+bytes;
  allocation *block=malloc(sizeof(allocation)+bytes);
  if(!block) fault(line,"Allocation failed");
  block->prev=allocations;
  allocations=block;
  return block->data;
}
static int arg_count;
static char **arg_values;
static const char **all_args;
static const char *argument(int64_t index,const char *fallback){
  return index>=0 && index<arg_count?arg_values[index]:fallback;
}
static const char **arguments(int line){
  if(!all_args && arg_count){
    all_args=allocate(sizeof(*all_args)*(size_t)arg_count,line);
    for(int i=0;i<arg_count;i++)all_args[i]=arg_values[i];
  }
  return all_args;
}
static int64_t line_count;
static const char **line_values;
static void read_lines(int line){
  if(line_values)return;
  char *buf=allocate(65537,line);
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
  line_values=allocate(count*sizeof(*line_values),line);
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
static int64_t parse_int(const char *s,int line){
  const char *p=s;
  if(*p=='+' || *p=='-')p++;
  if(!*p)fault(line,"Expected a decimal integer");
  for(;*p;p++)if(*p<'0'||*p>'9')fault(line,"Expected a decimal integer");
  errno=0;
  intmax_t v=strtoimax(s,NULL,10);
  if(errno || v<INT64_MIN || v>INT64_MAX)fault(line,"Integer overflow");
  return (int64_t)v;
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
static const char *join_text(const char *a,const char *b,int line) {
  if(text_len(a,1)+text_len(b,1)>50000) fault(line,"Text limit exceeded");
  size_t x=strlen(a),y=strlen(b);
  char *p=allocate(x+y+1,line);
  memcpy(p,a,x);
  memcpy(p+x,b,y+1);
  return p;
}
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
function abort(message, loc) {
  throw Object.assign(new Error(message), { line: loc?.line, code: "E201" });
}
export function emitC(source, entry = "main") {
  const { functions, enums, entry: resolveEntry } = prepare(source);
  const entryName = resolveEntry(entry);
  // Generate inner types first so every union stores complete values.
  const types = new Map(),
    declarations = [];
  function ctype(t) {
    if (t === "Text") return "const char*";
    if (["Int", "Bool", "Unit"].includes(t) || enums.has(t)) return "int64_t";
    if (types.has(t)) return types.get(t);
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
  const listEquality = new Set();
  function equal(t, a, b) {
    if (t.startsWith("List<")) {
      const type = ctype(t),
        fn = "eq_" + type;
      if (!listEquality.has(type)) {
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
        listEquality.add(type);
      }
      return fn + "(" + a + "," + b + ")";
    }
    if (t === "Text") return "(strcmp(" + a + "," + b + ")==0)";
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
  if (!target) abort("Missing entry " + entry);
  if (
    entry !== "main" &&
    (target.params.length !== 1 ||
      target.params[0].type !== "Int" ||
      !["Int", "Bool", "Text"].includes(target.result) ||
      target.consoleWrite)
  )
    abort("Expected a pure function from Int to Int, Bool or Text");
  const names = new Map([...functions.keys()].map((s, i) => [s, "f" + i]));
  const signature = ([name, f]) =>
    "static " +
    ctype(f.result) +
    " " +
    names.get(name) +
    "(int depth" +
    f.params.map((p) => ", " + ctype(p.type) + " v_" + p.name).join("") +
    ")";
  const out = [prelude];
  let uid = 0;
  const emit = (s) => out.push(s);
  for (const pair of functions) emit(signature(pair) + ";");
  function temp(t, rhs) {
    const name = "t" + uid++;
    emit(ctype(t) + " " + name + " = " + rhs + ";");
    return name;
  }
  function display(t, v) {
    if (t === "Text") emit("fputs(" + v + ",stdout);");
    else if (t === "Bool") emit("fputs(" + v + ' ? "true" : "false",stdout);');
    else if (t === "Int") emit('printf("%" PRId64,(int64_t)(' + v + "));");
    else if (t.startsWith("List<")) {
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
      display(t.slice(5, -1), v + ".items[" + i + "]");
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
          display(payload, v + ".data.p_" + tag);
          emit("putchar(')');");
        }
        emit("break; }");
      }
      emit("}");
    }
  }
  const sourceName = (file) =>
    '"' +
    [...Buffer.from(file || "main.yavr")]
      .map((x) => "\\" + x.toString(8).padStart(3, "0"))
      .join("") +
    '"';
  function expr(n) {
    const { op, loc, t } = n;
    if (n.tag) {
      const id = caseNumber(t, n.tag);
      if (enums.has(t)) return String(id);
      const payload = n.args
        ? ", .data.p_" + n.tag + " = " + expr(n.args[0])
        : "";
      return temp(t, "(" + ctype(t) + "){.tag = " + id + payload + "}");
    }
    if (n.list) {
      const v = temp(
        t,
        "(" + ctype(t) + "){.length=" + n.list.length + ",.items=NULL}",
      );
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
      n.list.forEach((node, i) => {
        const item = expr(node);
        emit(v + ".items[" + i + "]=" + item + ";");
      });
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
      const sum = temp("Int", "0"),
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
          "=add(" +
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
          display(n.args[i].t, v);
        });
        emit("putchar(10);");
        return "0";
      }
      const result = temp(
        t,
        names.get(n.name) +
          "(depth + 1" +
          args.map((x) => ", " + x).join("") +
          ")",
      );
      if (functions.get(n.name).loc.file !== loc.file)
        emit("source_file=" + sourceName(loc.file) + ";");
      return result;
    }
    if (n.name) return "v_" + n.name;
    if (typeof n.value === "string")
      return (
        '"' +
        [...Buffer.from(n.value)]
          .map((b) => "\\" + b.toString(8).padStart(3, "0"))
          .join("") +
        '"'
      );
    if (typeof n.value === "boolean") return n.value ? "1" : "0";
    if (typeof n.value === "bigint") return "INT64_C(" + n.value + ")";
    if (n.unary === "-" && n.a.value === 1n << 63n) return "INT64_MIN";
    const a = expr(n.a);
    if (n.unary)
      return temp(
        t,
        n.unary === "not" ? "!" + a : "sub(0," + a + "," + loc.line + ")",
      );
    if (op === "and" || op === "or") {
      const v = temp(t, a);
      emit("if (" + (op === "or" ? "!" : "") + v + "){");
      const b = expr(n.b);
      emit(v + " = " + b + "; }");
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
    if (helper) return temp(t, helper + "(" + [a, b, loc.line].join(",") + ")");
    if (op === "==" || op === "!=")
      return temp(t, (op === "!=" ? "!" : "") + equal(n.a.t, a, b));
    return temp(t, a + " " + op + " " + b);
  }
  function block(body) {
    for (const s of body) {
      const v = "v_" + s.name;
      const val = s.range
        ? temp("Int", expr(s.x.args[0]))
        : s.x
          ? expr(s.x)
          : "0";
      switch (s.kind) {
        case "let":
        case "var":
          emit(ctype(s.x.t) + " " + v + " = " + val + ";");
          break;
        case "assign":
          emit(v + " = " + val + ";");
          break;
        case "return":
          emit("return " + val + ";");
          break;
        case "match": {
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
            block(arm.body);
            emit("break; }");
          }
          emit("default: fault(" + s.loc.line + ', "Invalid case"); }');
          break;
        }
        case "if":
          emit("if (" + val + ") {");
          block(s.yes);
          emit("} else {");
          block(s.no);
          emit("}");
          break;
        case "for":
          if (!s.range) {
            const items = temp(s.x.t, val),
              i = "i" + uid++;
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
            emit(
              ctype(s.x.t.slice(5, -1)) +
                " " +
                v +
                "=" +
                items +
                ".items[" +
                i +
                "];",
            );
            block(s.body);
            emit("}");
            break;
          }
          emit(
            "for(int64_t " + v + "=0; " + v + "<" + val + "; ++" + v + ") {",
          );
          block(s.body);
          emit("}");
          break;
      }
    }
  }
  for (const pair of functions) {
    const f = pair[1];
    emit(signature(pair) + " {");
    emit("source_file=" + sourceName(f.loc.file) + ";");
    emit(
      "if(depth > 100) fault(" + f.loc.line + ',"Recursion limit exceeded");',
    );
    block(f.body);
    if (f.result === "Unit") emit("return 0;");
    emit("}");
  }
  emit("int main(int argc,char **argv) {");
  if (entry === "main") {
    emit("arg_count=argc-1; arg_values=argv+1;");
    emit(names.get(entryName) + "(1);");
  } else {
    emit(
      "if(argc!=2) return 2; char *end; errno=0; intmax_t n=strtoimax(argv[1],&end,10);",
    );
    emit(
      "if(errno || *end || end==argv[1] || n>INT64_MAX || n<INT64_MIN) return 2;",
    );
    const result = names.get(entryName) + "(1,n)";
    if (target.result === "Int")
      emit('printf("%" PRId64 "\\n",' + result + ");");
    else if (target.result === "Bool")
      emit("puts(" + result + ' ? "true" : "false");');
    else emit("puts(" + result + ");");
  }
  emit("return 0; }");
  return [prelude, ...declarations, ...out.slice(1)].join("\n");
}
export function build(source, entry, output) {
  const code = emitC(source, entry);
  const dir = mkdtempSync(join(tmpdir(), "yavr-"));
  try {
    const binary = join(dir, "program"),
      file = join(dir, "program.c");
    writeFileSync(file, code);
    const cmd = spawnSync(
      process.env.CC || "cc",
      ["-std=c11", "-O3", file, "-o", binary],
      { encoding: "utf8", timeout: 30000 },
    );
    if (cmd.status !== 0)
      abort(cmd.error?.message || cmd.stderr || "Compilation failed");
    copyFileSync(binary, output, constants.COPYFILE_EXCL);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
