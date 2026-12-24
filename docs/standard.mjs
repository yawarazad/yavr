// Canonical type signatures shared by inference, validation and editor tools.
// A project can still define its own function with one of these names.
export const textFunctions = new Map([
  ["trim", [["Text"], "Text"]],
  ["upper", [["Text"], "Text"]],
  ["lower", [["Text"], "Text"]],
  ["words", [["Text"], "List<Text>"]],
  ["split", [["Text", "Text"], "List<Text>"]],
  ["join", [["List<Text>", "Text"], "Text"]],
  ["replace", [["Text", "Text", "Text"], "Text"]],
  ["contains", [["Text", "Text"], "Bool"]],
  ["starts_with", [["Text", "Text"], "Bool"]],
  ["ends_with", [["Text", "Text"], "Bool"]],
  ["parse_int", [["Text"], "Option<Int>"]],
  ["chars", [["Text"], "List<Text>"]],
  ["url_encode", [["Text"], "Text"]],
]);

export const decimalFunctions = new Map([
  ["decimal", [["Int"], "Decimal"]],
  ["parse_decimal", [["Text"], "Option<Decimal>"]],
  ["round", [["Decimal", "Int"], "Decimal"]],
  ["format_decimal", [["Decimal", "Int"], "Text"]],
]);
// A parameter may list alternative input types. float accepts either exact numeric type.
export const floatFunctions = new Map([
  ["float", [[["Int", "Decimal"]], "Float"]],
  ["parse_float", [["Text"], "Option<Float>"]],
  ["format_float", [["Float", "Int"], "Text"]],
  ["sqrt", [["Float"], "Float"]],
  ["trunc", [["Float"], "Int"]],
]);
export const jsonFunctions = new Map([
  ["parse_json", [["Text"], "Result<Json,JsonError>"]],
  ["format_json", [["Json"], "Text"]],
  ["json_kind", [["Json"], "Text"]],
  ["json_items", [["Json"], "Option<List<Json>>"]],
  ["json_fields", [["Json"], "Option<Map<Text,Json>>"]],
  ["json_as_text", [["Json"], "Option<Text>"]],
  ["json_as_bool", [["Json"], "Option<Bool>"]],
  ["json_as_int", [["Json"], "Option<Int>"]],
  ["json_as_decimal", [["Json"], "Option<Decimal>"]],
  ["json_as_float", [["Json"], "Option<Float>"]],
  ["json_null", [[], "Json"]],
  ["json_boolean", [["Bool"], "Json"]],
  ["json_number", [[["Int", "Decimal", "Float"]], "Json"]],
  ["json_string", [["Text"], "Json"]],
  ["json_array", [["List<Json>"], "Json"]],
  ["json_object", [["Map<Text,Json>"], "Json"]],
]);
// Only the entry script can reach the outside world. Pass values to helpers.
export const hostFunctions = new Map([
  ["read_line", [[], "Option<Text>"]],
  ["read_file", [["Text"], "Result<Text,Text>"]],
  ["write_file", [["Text", "Text"], "Result<Unit,Text>"]],
  ["list_folder", [["Text"], "Result<List<FileInfo>,Text>"]],
  ["file_info", [["Text"], "Result<FileInfo,Text>"]],
  ["make_folder", [["Text"], "Result<Unit,Text>"]],
  ["move_file", [["Text", "Text"], "Result<Unit,Text>"]],
  ["delete_file", [["Text"], "Result<Unit,Text>"]],
  ["now", [[], "Int"]],
  ["local_offset", [["Int"], "Int"]],
  ["sleep", [["Int"], "Unit"]],
  ["http_get", [["Text"], "Result<HttpResponse,Text>"]],
  ["http_get_all", [["List<Text>"], "List<Result<HttpResponse,Text>>"]],
  [
    "http_send",
    [["Text", "Text", "Map<Text,Text>", "Text"], "Result<HttpResponse,Text>"],
  ],
  ["next_request", [["Int"], "Result<HttpRequest,Text>"]],
  ["respond", [["Int", "Text", "Text"], "Unit"]],
]);
export const timeFunctions = new Map([
  ["date_of", [["Int"], "DateTime"]],
  ["time_of", [["DateTime"], "Option<Int>"]],
  ["parse_time", [["Text"], "Option<Int>"]],
  ["format_time", [["Int"], "Text"]],
  ["weekday", [["Int"], "Int"]],
]);
export const folderFunctions = new Set([
  "list_folder",
  "file_info",
  "make_folder",
  "move_file",
  "delete_file",
  "sleep",
]);
export const httpFunctions = new Set([
  "http_get",
  "http_get_all",
  "http_send",
  "next_request",
  "respond",
]);
// Every module can use these records. Projects cannot redefine them.
export const builtinRecords = new Map([
  [
    "JsonError",
    [
      ["line", "Int"],
      ["column", "Int"],
      ["message", "Text"],
    ],
  ],
  [
    "FileInfo",
    [
      ["name", "Text"],
      ["kind", "Text"],
      ["size", "Int"],
      ["modified", "Int"],
    ],
  ],
  [
    "DateTime",
    [
      ["year", "Int"],
      ["month", "Int"],
      ["day", "Int"],
      ["hour", "Int"],
      ["minute", "Int"],
      ["second", "Int"],
    ],
  ],
  [
    "HttpRequest",
    [
      ["method", "Text"],
      ["path", "Text"],
      ["query", "Map<Text,Text>"],
      ["headers", "Map<Text,Text>"],
      ["body", "Text"],
    ],
  ],
  [
    "HttpResponse",
    [
      ["status", "Int"],
      ["type", "Text"],
      ["body", "Text"],
    ],
  ],
]);
// T and K stand for the element and key types at each call.
export const collectionFunctions = new Map([
  ["sort", [["List<T>"], "List<T>"]],
  ["sort_by", [["List<T>", "Fn<T,K>"], "List<T>"]],
  ["keys", [["Map<Text,T>"], "List<Text>"]],
]);
// max and min take two values or one list. abs keeps the type of its number.
export const valueFunctions = new Set(["max", "min", "abs"]);
export const orderable = ["Int", "Decimal", "Float", "Text"];
// JavaScript compares UTF-16 units. Order text by code point on every target.
export function compareText(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i),
      y = b.charCodeAt(i);
    if (x === y) continue;
    if (x >= 0xd800 && y >= 0xd800) {
      if (x >= 0xe000) x -= 0x2000 + 0x800;
      if (y >= 0xe000) y -= 0x2000 + 0x800;
    }
    return x - y;
  }
  return a.length - b.length;
}
export const builtins = new Map([
  ...hostFunctions,
  ...timeFunctions,
  ...textFunctions,
  ...decimalFunctions,
  ...floatFunctions,
  ...jsonFunctions,
]);

// ASCII case and whitespace rules keep native and browser results identical.
// Separators are literal strings. Bound joins before allocating the result.
export function textOperation(
  name,
  [text, part, replacement],
  fail,
  loc,
  limit = 50000,
) {
  const join = (items, sep) => {
    let size = Math.max(0, items.length - 1) * sep.length;
    for (const item of items) size += item.length;
    if (size > limit) fail("Text limit exceeded", loc, "R002");
    return items.join(sep);
  };
  switch (name) {
    case "trim": {
      let start = 0,
        end = text.length;
      const space = (c) => /[ \t-\r]/.test(c);
      while (start < end && space(text[start])) start++;
      while (end > start && space(text[end - 1])) end--;
      return text.slice(start, end);
    }
    case "chars":
      return [...text];
    case "url_encode": {
      const encoded = encodeURIComponent(text).replace(
        /[!'()*]/g,
        (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
      );
      if (encoded.length > limit) fail("Text limit exceeded", loc, "R002");
      return encoded;
    }
    case "upper":
      return text.replace(/[a-z]/g, (ch) => ch.toUpperCase());
    case "lower":
      return text.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
    case "words":
      return text.match(/[^ \t-\r]+/g) || [];
    case "join":
      return join(text, part);
    case "split":
    case "replace":
      if (!part) fail("Use a nonempty separator", loc, "R003");
      return name === "split"
        ? text.split(part)
        : join(text.split(part), replacement);
    case "contains":
      return text.includes(part);
    case "starts_with":
      return text.startsWith(part);
    case "ends_with":
      return text.endsWith(part);
    case "parse_int": {
      if (/^[+-]?[0-9]+$/.test(text)) {
        const n = BigInt(text);
        if (n >= -(1n << 63n) && n < 1n << 63n)
          return { tag: "Some", payload: n };
      }
      return { tag: "None" };
    }
  }
  throw Error("Unknown text function " + name);
}
