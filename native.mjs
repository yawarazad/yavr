// Experimental lowering of checked list-free programs to C11 + overflow builtins.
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
import { variants } from "./docs/check.mjs?v=alpha3";
import { prepare } from "./docs/yavr.mjs";

const prelude = String.raw`
#include <stdlib.h>
#include <stdint.h>
#include <inttypes.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
static void fault(int line, const char *message) {
  fprintf(stderr,"line %d: %s\n",line,message);
  exit(3);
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
  const { functions, enums } = prepare(source);
  // Generate inner types first so every union stores complete values.
  const types = new Map(),
    declarations = [];
  function ctype(t) {
    if (t === "Text") return "const char*";
    if (["Int", "Bool", "Unit"].includes(t) || enums.has(t)) return "int64_t";
    if (types.has(t)) return types.get(t);
    const cases = variants(t, enums);
    if (!cases)
      abort("Native builds do not support lists. Use the interpreter.");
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
  function equal(t, a, b) {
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
  const target = functions.get(entry);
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
    if (n.list || n.get)
      abort(
        "Lists are interpreter-only. Use for i in range(n) for a native loop.",
        loc,
      );
    if (n.args) {
      const args = n.args.map(expr);
      if (n.name === "print") {
        emit("puts(" + args[0] + ");");
        return "0";
      }
      return temp(
        t,
        names.get(n.name) +
          "(depth + 1" +
          args.map((x) => ", " + x).join("") +
          ")",
      );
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
      if (s.kind === "for" && !s.range)
        abort("Use for i in range(n) in native builds", s.loc);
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
    emit(
      "if(depth > 100) fault(" + f.loc.line + ',"Recursion limit exceeded");',
    );
    block(f.body);
    if (f.result === "Unit") emit("return 0;");
    emit("}");
  }
  emit("int main(int argc,char **argv) {");
  if (entry === "main") emit(names.get(entry) + "(1);");
  else {
    emit(
      "if(argc!=2) return 2; char *end; errno=0; intmax_t n=strtoimax(argv[1],&end,10);",
    );
    emit(
      "if(errno || *end || end==argv[1] || n>INT64_MAX || n<INT64_MIN) return 2;",
    );
    const result = names.get(entry) + "(1,n)";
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
