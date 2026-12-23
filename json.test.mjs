import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { both, compiled, program } from "./runner-helpers.mjs";
import { execute, prepare } from "./docs/yavr.mjs";
import { emitHeader } from "./compiler.mjs";
import { emitWasm } from "./docs/wasm.mjs";

const measurements = readFileSync("examples/measurements.yavr", "utf8");
const roundtrip = `for row in lines():
    match parse_json(row) {
        Ok(data) => { print format_json(data), parse_json(format_json(data)) == Ok(data) },
        Err(error) => { print error }
    }`;

function run(binary, input, args = []) {
  const r = spawnSync(binary, args, {
    input,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  return r.stdout;
}

test("measurements work from the example, a stream or an empty array", (t) => {
  const binary = program(t, measurements);
  assert.equal(
    execute(measurements, "test"),
    "PASS summary\nPASS first invalid token\n",
  );
  assert.equal(run(binary, ""), '{"count":3,"total":21.75}\n');
  for (const [input, out] of [
    ["[1.25, 3e1, -2]", '{"count":3,"total":29.25}'],
    ["[]", '{"count":0,"total":0}'],
    [
      "[1,\r\n  2,]\n",
      "JsonError(line: 2, column: 5, message: Expected a JSON value)",
    ],
    [
      "[1,null]",
      "JsonError(line: 0, column: 0, message: Expected a finite measurement)",
    ],
    [
      "[1e400]",
      "JsonError(line: 0, column: 0, message: Expected a finite measurement)",
    ],
    [
      '{"value":3}',
      "JsonError(line: 0, column: 0, message: Expected an array)",
    ],
  ]) {
    assert.equal(
      execute({ source: measurements, input, args: ["stdin"] }),
      out + "\n",
    );
    assert.equal(run(binary, input, ["stdin"]), out + "\n");
  }
  const info = prepare(measurements).inspect().files[0];
  assert.equal(info.functions[0].result, "Result<Json,JsonError>");
  assert.deepEqual(info.records, []);
  assert.throws(
    () => prepare(measurements.replace("json_items(data)", "json_items(text)")),
    { code: "E102", line: 4, column: 22 },
  );
});

test("round trips through compact JSON agree with 150 generated nested documents", (t) => {
  const rows = Array.from({ length: 150 }, (_, i) => ({
    [i % 2 ? "😀" : "tea"]: ['a,"b\\ c\n', i, i / 8, null, i % 2 === 0],
    z: { items: [{}, []] },
  }));
  const input = rows
    .map((x) => " \t" + JSON.stringify(x).replace(',"z"', ' , "z"') + " ")
    .join("\n");
  const expected = rows.map((x) => JSON.stringify(x) + " true\n").join("");
  assert.equal(execute({ source: roundtrip, input }), expected);
  assert.equal(run(program(t, roundtrip), input), expected);
});

test("compaction retains numbers, duplicate keys, escapes and string whitespace", (t) => {
  const docs = [
    "-0",
    "-1.25000E+042",
    "1e9999",
    "9007199254740993123456789",
    String.raw`{"k":1,"k":2,"s":" a  b \/ \b \t \r \f \n \\ \" \u2603"}`,
    String.raw`["\u0000","\uD83C\uDF75",true,false,null]`,
    '[" ",{},[]]',
    "[]",
    "{}",
    "null",
    "false",
    "true",
  ];
  const input = docs.map((s) => "   " + s + "\t").join("\n");
  const expected = docs.map((s) => s + " true\n").join("");
  assert.equal(execute({ source: roundtrip, input }), expected);
  assert.equal(run(program(t, roundtrip), input), expected);
});

test("constructors escape text, preserve map order and handle empty containers", (t) => {
  const text = '"\n\t\\\r\b\f\u0001🍵';
  const source = `title = arg(0)
data = json_array([json_null(), json_boolean(false), json_string(title), json_number(12.5), json_number(1e-7f)])
print format_json(json_object({"z": data, title: json_number(-9223372036854775808)}))
print json_array([]), json_object({}), json_null()`;
  const expected =
    JSON.stringify({
      z: [null, false, text, 12.5, 1e-7],
      [text]: "min",
    }).replace('"min"', "-9223372036854775808") + "\n[] {} null\n";
  assert.equal(execute({ source, args: [text] }), expected);
  assert.equal(run(program(t, source), "", [text]), expected);
});

test("JSON projections distinguish null, missing keys and type mismatches", (t) => {
  both(
    t,
    `fn fields(text) -> Result<Map<Text,Json>,JsonError>:
    match json_fields(parse_json(text)?) {
        Some(values) => { return Ok(values) },
        None => { return Ok({}) }
    }
print fields('{"a":1,"b":null,"a":2,"__proto__":true}')
match fields('{"a":null}') {
    Ok(row) => { print row.get("a"), row.get("missing") },
    Err(e) => { print e }
}
print json_as_bool(json_boolean(false)), json_as_bool(json_string("true"))
print json_items(json_null()), json_fields(json_number(1)), json_as_text(json_boolean(true))
print json_items(json_array([])), json_fields(json_object({}))`,
    "Ok({a: 2, b: null, __proto__: true})\nSome(null) None\nSome(false) None\nNone None None\nSome([]) Some({})\n",
  );
});

test("surrogate pairs, escaped keys and NUL remain distinct", (t) => {
  const source = `for row in lines():
    match parse_json(row) {
        Ok(value) => { print json_as_text(value), json_fields(value) },
        Err(e) => { print e }
    }`;
  const input = String.raw`"a\u00E9\u2615\uD83C\uDF75"
{"a":1,"\u0061":2,"b":"x"}
"\u0000"
{"a\u0000b":42}
"\\u0000"
"\"\b\f\/"`;
  const expected =
    'Some(aé☕🍵) None\nNone Some({a: 2, b: "x"})\nNone None\nNone None\nSome(\\u0000) None\nSome("\b\f/) None\n';
  assert.equal(execute({ source, input }), expected);
  assert.equal(run(program(t, source), input), expected);
});

test("each JSON kind is visible without interpreting its contents", (t) => {
  both(
    t,
    `for item in [json_number(1),json_boolean(true),json_string("[]"),json_array([]),json_object({}),json_null()]:
    print json_kind(item)`,
    "number\nboolean\nstring\narray\nobject\nnull\n",
  );
});

test("integer, decimal and floating projections enforce their own ranges", (t) => {
  both(
    t,
    `fn show(s:Text) -> Result<Json,JsonError> = parse_json(s)
for text in ["9223372036854775807","-9223372036854775808","9223372036854775808","0.000001","1.2345678","1e2","1e999",'"42"']:
    match show(text) {
        Ok(n) => { print json_as_int(n), json_as_decimal(n), json_as_float(n) },
        Err(e) => { print e }
    }`,
    `Some(9223372036854775807) None Some(9223372036854776000)
Some(-9223372036854775808) None Some(-9223372036854776000)
None None Some(9223372036854776000)
None Some(0.000001) Some(0.000001)
None None Some(1.2345678)
None None Some(100)
None None None
None None None
`,
  );
});

test("error locations count Unicode scalars, CRLF and single CR", (t) => {
  const source = `print parse_json(arg(0))`,
    bin = program(t, source);
  for (const [s, line, column, message] of [
    ["", 1, 1, "Expected a JSON value"],
    ['\r\n \r ["🌴",]', 3, 7, "Expected a JSON value"],
    ["[1, \n \t", 2, 3, "Expected a JSON value"],
    ['{"é" 1}', 1, 6, "Expected ':' after key"],
    ["[false, nulX]", 1, 12, "Expected null"],
    ['"a\nb"', 1, 3, "Unescaped control character"],
    ["true false", 1, 6, "Unexpected trailing input"],
    ['"\\u12X4"', 1, 6, "Expected a hexadecimal digit"],
    ['"\\uD800"', 1, 8, "Expected a low surrogate"],
    ['"\\uDC00"', 1, 2, "Unexpected low surrogate"],
    ["-01", 1, 3, "Leading zero in number"],
    ["1e+", 1, 4, "Expected a digit"],
  ]) {
    const expected = `Err(JsonError(line: ${line}, column: ${column}, message: ${message}))\n`;
    assert.equal(execute({ source, args: [s] }), expected, s);
    assert.equal(run(bin, "", [s]), expected, s);
  }
});

test("invalid structures and tokens are rejected without runtime faults", (t) => {
  const docs = [
    "+1",
    "NaN",
    "Infinity",
    "-",
    "00",
    "0.",
    "-.1",
    ".1",
    "1e",
    "1e--1",
    "-0e+",
    "+0",
    "1 2",
    "t",
    "NULL",
    "true!",
    "fals",
    "[",
    "[1",
    "[1,,2]",
    "[1 2]",
    "[,]",
    "[1,]",
    "{",
    "{1:2}",
    '{"k"}',
    '{"a":}',
    '{"a":2 "b":0}',
    '{"a":1,}',
    "()",
    "//no",
    "'x'",
    '"',
    '"\\',
    '"\\x20"',
    '"\\u123"',
    '"\\uD800\\u0041"',
    '"\\uDC00"',
    '"\t"',
    '"\u001f"',
    '"ok"z',
    "\u00a0null",
  ];
  const input = docs.join("\n");
  const out = execute({ source: roundtrip, input });
  assert.equal(out.trimEnd().split("\n").length, docs.length);
  for (const line of out.trimEnd().split("\n"))
    assert.match(line, /^JsonError\(line: 1, column: \d+, message: /);
  assert.equal(run(program(t, roundtrip), input), out);
});

test("64 containers are valid and the next level is a located error", (t) => {
  const deep = (n) => "[".repeat(n) + "0" + "]".repeat(n);
  const input = [deep(64), deep(65), deep(5000)].join("\n");
  const expected =
    deep(64) +
    " true\n" +
    "JsonError(line: 1, column: 65, message: JSON nesting exceeds 64 levels)\n".repeat(
      2,
    );
  assert.equal(execute({ source: roundtrip, input }), expected);
  assert.equal(run(program(t, roundtrip), input), expected);
});

test("array construction cannot exceed the reader's depth limit", (t) => {
  const source = `nested = json_null()
for i in range(65):
    nested = json_array([nested])`;
  assert.throws(() => execute(source), {
    code: "R002",
    message: "JSON nesting exceeds 64 levels",
  });
  assert.match(
    compiled(t, source, "main", [], 3),
    /JSON nesting exceeds 64 levels/,
  );
});

test("the playground bounds escaped text after quoting", (t) => {
  const source = "print json_string(arg(0))",
    args = ["\n".repeat(25000)];
  assert.throws(() => execute({ source, args }), {
    code: "R002",
    message: "Text limit exceeded",
  });
  // The limit protects shared pages. Installed programs can write more.
  const expected = JSON.stringify(args[0]) + "\n";
  assert.equal(execute({ source, args, unlimited: true }), expected);
  assert.equal(compiled(t, source, "main", args), expected);
});

test("JSON values survive repeated collections, generic calls and map snapshots", (t) => {
  both(
    t,
    `fn keep<T>(x:T) -> T = x
fn make() -> Result<List<Json>,JsonError>:
    match json_items(parse_json('[{"x": [1,2]}, "🦉"]')?) {
        Some(xs) => { return Ok(xs) },
        None => { return Ok([]) }
    }
saved = keep(make())
original = json_fields(json_object({"a":json_string("first")}))
for i in range(400):
    temp = json_fields(json_object({"i":json_number(i)}))
print saved, original
print json_number(3) == json_number(3), json_number(1) == json_number(1.0)
print parse_json(" [1, 2]") == parse_json("[1,2]")`,
    'Ok([{"x":[1,2]}, "🦉"]) Some({a: "first"})\ntrue false\ntrue\n',
  );
});

test("syntax errors cross a module boundary unchanged and fields infer their type", (t) => {
  const source = {
    source: `from reader import decode
fn label(e:JsonError) = str(e.line) + "/" + str(e.column) + " " + e.message
fn wrap(s) = Ok(format_json(decode(s)?))
match wrap("[1,]") {
    Err(problem) => { print label(problem) },
    Ok(value) => { print value }
}`,
    modules: { "reader.yavr": "pub fn decode(s) = parse_json(s)" },
  };
  both(t, source, "1/4 Expected a JSON value\n");
  assert.equal(
    prepare(source).inspect().files[0].functions[1].result,
    "Result<Text,JsonError>",
  );
});

test("host text with an invalid Unicode scalar cannot construct a Json", (t) => {
  const source = 'print json_string(join(lines(), ""))';
  assert.throws(() => execute({ source, input: "\ud800" }), {
    code: "R003",
    message: "Invalid Unicode scalar",
  });
  const binary = program(t, source);
  for (const bytes of [
    [0xf0, 0x9f],
    [0xed, 0xa0, 0x80],
    [0xc0, 0xaf],
    [0xff],
  ]) {
    const result = spawnSync(binary, [], {
      input: Buffer.from(bytes),
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 3, result.stderr);
    assert.match(result.stderr, /Invalid Unicode scalar/);
  }
});

test("functions can shadow JSON builtins", (t) => {
  both(t, "fn parse_json(n) = n + 1\nprint parse_json(3)", "4\n");
});

test("JSON stays outside the scalar ABI", () => {
  for (const emit of [emitHeader, emitWasm]) {
    assert.throws(() => emit("pub fn read(n:Int) -> Json = json_number(n)"), {
      code: "E202",
    });
    assert.throws(
      () =>
        emit(
          "pub fn read(n:Int) -> Int:\n    j = json_number(n)\n    return n",
        ),
      { code: "E202" },
    );
  }
});

for (const [label, example] of [
  ["unparsed Text", 'print format_json("null")'],
  ["numeric object values", 'print json_object({"key": 1})'],
  ["mixed items", "print json_array([json_null(), true])"],
  ["wrong scalar", "print json_number(false)"],
  ["wrong arity", "print json_null(1)"],
  ["missing field", "print JsonError(line:1,column:2)"],
  ["unknown field", "fn bad(e:JsonError) = e.offset"],
  [
    "mismatched propagation",
    "fn bad(s:Text) -> Result<Json,Text> = Ok(parse_json(s)?)",
  ],
  ["numeric addition", "print json_number(1) + json_number(2)"],
])
  test("reject " + label, () =>
    assert.throws(() => prepare(example), { code: "E102" }),
  );
