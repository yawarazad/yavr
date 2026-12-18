// A command has a single source of truth for its interface. Only programs with
// input declarations opt in. Existing scripts retain their raw argument list.
export function commandInterface(inputs) {
  if (!inputs?.length) return;
  const required = inputs.filter((i) => !i.flag);
  const options = inputs.filter((i) => i.flag);
  const usage = inputs
    .map((i) =>
      i.flag
        ? "[" + i.flag + (i.type === "boolean" ? "" : " " + i.type) + "]"
        : "<" + i.name + ">",
    )
    .join(" ");
  const help = [
    "Usage: " + usage,
    "",
    ...inputs.map(
      (i) =>
        "  " +
        (i.flag || i.name) +
        "  " +
        i.type +
        (i.flag ? " (default " + JSON.stringify(i.value) + ")" : " (required)"),
    ),
    "  --help  Show this help",
    "  --schema  Print the input JSON Schema",
    "  --  Treat the rest as positional values",
    "",
  ].join("\n");
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: Object.fromEntries(
      inputs.map((i, index) => [
        i.name,
        {
          type: i.type,
          ...(i.flag
            ? { default: i.value, "x-yavr-flag": i.flag }
            : { "x-yavr-position": index }),
        },
      ]),
    ),
    required: required.map((i) => i.name),
    additionalProperties: false,
  };
  return { inputs, required, options, help, schema };
}
export function readInputs(command, argv, fail) {
  const { inputs, required, options, help, schema } = command;
  const values = inputs.map((i) =>
    i.type === "integer" ? BigInt(i.value) : i.value,
  );
  const seen = new Set();
  let pos = 0,
    flags = true;
  const problem = (message, i = inputs[0]) =>
    fail(message + " (try --help)", i.loc, "R004");
  for (let k = 0; k < argv.length; k++) {
    const s = argv[k];
    if (flags && s.startsWith("--")) {
      if (s === "--") {
        flags = false;
        continue;
      }
      if (s === "--help") return { output: help };
      if (s === "--schema")
        return { output: JSON.stringify(schema, null, 2) + "\n" };
      const i = options.find((i) => i.flag === s);
      if (!i) problem("Unknown option " + s);
      if (seen.has(s)) problem("Repeated option " + s, i);
      seen.add(s);
      if (i.type === "boolean") {
        values[i.index] = true;
        continue;
      }
      const v = argv[++k];
      if (v === undefined || v.startsWith("--"))
        problem("Missing value for " + s, i);
      if (i.type === "integer") {
        if (!/^[+-]?\d+$/.test(v)) problem("Expected an integer for " + s, i);
        const number = BigInt(v);
        if (number < -(1n << 63n) || number >= 1n << 63n)
          problem("Integer out of range for " + s, i);
        values[i.index] = number;
      } else values[i.index] = v;
    } else {
      if (pos >= required.length) problem("Unexpected argument " + s);
      values[pos++] = s;
    }
  }
  if (pos < required.length)
    problem("Missing argument " + required[pos].name, required[pos]);
  return { values };
}
