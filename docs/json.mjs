import { textOperation } from "./standard.mjs?v=alpha24";
import { decimalOperation } from "./decimal.mjs?v=alpha24";
import { floatOperation } from "./float.mjs?v=alpha24";

// Compact, validated tokens are the representation. Keep every number digit,
// escape and member in order. Decode a scalar only on an explicit projection.
export const Json = class {
  constructor(text) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
};

const none = { tag: "None" };
const some = (payload) => ({ tag: "Some", payload });
class InvalidJson {
  constructor(text, at, message) {
    const lines = text.slice(0, at).split(/\r\n?|\n/);
    this.record = "JsonError";
    this.values = [
      BigInt(lines.length),
      BigInt([...lines.at(-1)].length + 1),
      message,
    ];
  }
}

// A second scan of a compact value can expose its immediate children without
// building a recursive host object or converting numbers to binary64.
function scan(text, child) {
  let i = 0,
    start = 0;
  const parts = [];
  const error = (message, at = i) => {
    throw new InvalidJson(text, at, message);
  };
  function space() {
    const from = i;
    while (i < text.length && " \t\r\n".includes(text[i])) i++;
    if (i !== from) {
      parts.push(text.slice(start, from));
      start = i;
    }
  }
  function hex() {
    const from = i;
    for (let k = 0; k < 4; k++, i++)
      if (i === text.length || !/[0-9a-fA-F]/.test(text[i]))
        error("Expected a hexadecimal digit");
    return parseInt(text.slice(from, i), 16);
  }
  function string() {
    i++;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code < 32) error("Unescaped control character");
      if (text[i] === '"') {
        i++;
        return;
      }
      if (text[i] !== "\\") {
        const cp = text.codePointAt(i);
        if (cp >= 0xd800 && cp <= 0xdfff) error("Invalid Unicode scalar");
        i += cp > 65535 ? 2 : 1;
        continue;
      }
      const escape = i++;
      if (text[i] === "u") {
        i++;
        const cp = hex();
        if (cp >= 0xd800 && cp <= 0xdbff) {
          if (!text.startsWith("\\u", i)) error("Expected a low surrogate");
          i += 2;
          const low = hex();
          if (low < 0xdc00 || low > 0xdfff)
            error("Expected a low surrogate", i - 6);
        } else if (cp >= 0xdc00 && cp <= 0xdfff)
          error("Unexpected low surrogate", escape);
      } else if (i < text.length && '"\\/bfnrt'.includes(text[i])) i++;
      else error("Invalid string escape");
    }
    error("Unterminated string");
  }
  const digit = () => text[i] >= "0" && text[i] <= "9";
  function digits() {
    if (!digit()) error("Expected a digit");
    do i++;
    while (digit());
  }
  function number() {
    if (text[i] === "-") i++;
    if (text[i] === "0") {
      i++;
      if (digit()) error("Leading zero in number");
    } else digits();
    if (text[i] === ".") {
      i++;
      digits();
    }
    if (text[i] === "e" || text[i] === "E") {
      i++;
      if (text[i] === "+" || text[i] === "-") i++;
      digits();
    }
  }
  function value(depth) {
    const c = text[i];
    if (c === '"') return string();
    if (c === "-" || digit()) return number();
    if (c === "t" || c === "f" || c === "n") {
      const word = c === "t" ? "true" : c === "f" ? "false" : "null";
      for (const ch of word) {
        if (text[i] !== ch) error("Expected " + word);
        i++;
      }
      return;
    }
    if (c !== "[" && c !== "{") error("Expected a JSON value");
    if (depth === 64) error("JSON nesting exceeds 64 levels");
    const object = c === "{",
      end = object ? "}" : "]";
    i++;
    space();
    if (text[i] === end) {
      i++;
      return;
    }
    for (;;) {
      let key;
      if (object) {
        if (text[i] !== '"') error("Expected a quoted key");
        const from = i;
        string();
        if (child && !depth) key = JSON.parse(text.slice(from, i));
        space();
        if (text[i] !== ":") error("Expected ':' after key");
        i++;
        space();
      }
      const from = i;
      value(depth + 1);
      if (child && !depth) child(key, new Json(text.slice(from, i)));
      space();
      if (text[i] === end) {
        i++;
        return;
      }
      if (text[i] !== ",") error("Expected ',' or '" + end + "'");
      i++;
      space();
    }
  }
  space();
  value(0);
  space();
  if (i !== text.length) error("Unexpected trailing input");
  if (!parts.length) return text;
  parts.push(text.slice(start));
  return parts.join("");
}

export function jsonOperation(name, a, fail, loc, limit = 50000) {
  const checkSize = (n) => {
    if (n > limit) fail("Text limit exceeded", loc, "R002");
  };
  function quote(text) {
    // A host can supply a lone surrogate through an argument or editor.
    // Do not construct a Json that the reader itself would reject.
    if (/[\uD800-\uDFFF]/u.test(text))
      fail("Invalid Unicode scalar", loc, "R003");
    checkSize(text.length + 2);
    return JSON.stringify(text);
  }
  if (name === "parse_json") {
    try {
      const text = scan(a);
      checkSize(text.length);
      return { tag: "Ok", payload: new Json(text) };
    } catch (e) {
      if (!(e instanceof InvalidJson)) throw e;
      return { tag: "Err", payload: e };
    }
  }
  if (name === "json_null") return new Json("null");
  if (name === "json_number" || name === "json_boolean")
    return new Json(String(a));
  if (name === "json_string") {
    const text = quote(a);
    checkSize(text.length);
    return new Json(text);
  }
  if (name === "json_array" || name === "json_object") {
    const object = name === "json_object";
    const parts = [];
    let length = 2;
    for (const [key, item] of a.entries()) {
      const prefix = object ? quote(key) + ":" : "";
      length += prefix.length + item.text.length + (parts.length ? 1 : 0);
      checkSize(length);
      parts.push(prefix + item.text);
    }
    const text = (object ? "{" : "[") + parts.join(",") + (object ? "}" : "]");
    try {
      scan(text);
    } catch (e) {
      if (!(e instanceof InvalidJson)) throw e;
      fail(e.values[2], loc, "R002");
    }
    return new Json(text);
  }
  const s = a.text;
  switch (name) {
    case "format_json":
      return s;
    case "json_kind":
      return (
        {
          '"': "string",
          "[": "array",
          "{": "object",
          t: "boolean",
          f: "boolean",
          n: "null",
        }[s[0]] ?? "number"
      );
    case "json_as_int":
      return textOperation("parse_int", [s], fail, loc);
    case "json_as_decimal":
      return decimalOperation("parse_decimal", s, undefined, fail, loc);
    case "json_as_float":
      return floatOperation("parse_float", s, undefined, fail, loc);
    case "json_as_bool":
      return s === "true" || s === "false" ? some(s === "true") : none;
    case "json_as_text": {
      if (s[0] !== '"') return none;
      const text = JSON.parse(s);
      return text.includes("\0") ? none : some(text);
    }
    case "json_items": {
      if (s[0] !== "[") return none;
      const items = [];
      scan(s, (_, value) => items.push(value));
      return some(items);
    }
    case "json_fields": {
      if (s[0] !== "{") return none;
      const fields = new Map();
      let valid = true;
      scan(s, (key, value) => {
        if (key.includes("\0")) valid = false;
        fields.set(key, value);
      });
      return valid ? some(fields) : none;
    }
  }
  throw Error("Unknown JSON operation " + name);
}
