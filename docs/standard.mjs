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
export const builtins = new Map([
  ...textFunctions,
  ...decimalFunctions,
  ...floatFunctions,
  ...jsonFunctions,
]);

// ASCII case and whitespace rules keep native and browser results identical.
// Separators are literal strings. Bound joins before allocating the result.
export function textOperation(name, [text, part, replacement], fail, loc) {
  const join = (items, sep) => {
    let size = Math.max(0, items.length - 1) * sep.length;
    for (const item of items) size += item.length;
    if (size > 50000) fail("Text limit exceeded", loc, "R002");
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
