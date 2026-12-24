import { meant } from "./hints.mjs?v=alpha23";
import { storable } from "./types.mjs?v=alpha23";
// Keep nominal type names intact. Count expanded fields once per declaration
// so a small graph of repeated types cannot generate unbounded C layouts.
// A list, a map and an enum case refer to their contents, so a record may
// contain itself through any of them.
export function recordRules(records, enums, parameters, declared, fail) {
  const sizes = new Map(),
    visiting = new Set();
  function size(type, loc) {
    if (type === "Unit") fail("A record cannot store Unit", loc, "E102");
    if (!storable(type))
      fail(
        "Records cannot store functions or Unit. Pass a function as an argument.",
        loc,
        "E102",
      );
    if (type.startsWith("List<") || type.startsWith("Map<")) return 0;
    const args = parameters(type);
    if (args.length) return args.reduce((n, arg) => n + size(arg, loc), 0);
    const record = records.get(type);
    if (!record) return 0;
    if (visiting.has(type))
      fail(
        "Recursive record " +
          record.name +
          ". Refer to it through a list, a map or an enum case.",
        loc,
        "E102",
      );
    if (sizes.has(type)) return sizes.get(type);
    if (visiting.size >= 256)
      fail("Record exceeds 256 expanded fields", loc, "E102");
    visiting.add(type);
    let count = 0;
    for (const field of record.fields) {
      declared(field.type, field.typeLoc);
      count += 1 + size(field.type, field.typeLoc);
      if (count > 256)
        fail("Record exceeds 256 expanded fields", field.loc, "E102");
    }
    visiting.delete(type);
    sizes.set(type, count);
    return count;
  }
  for (const [key, record] of records) size(key, record.loc);
  for (const tags of enums.values())
    for (const types of tags.payloads.values())
      for (const { type, loc } of types) {
        declared(type, loc);
        if (!storable(type))
          fail("An enum case cannot store a function or Unit", loc, "E102");
        size(type, loc);
      }

  function member(type, name, loc) {
    const record = records.get(type);
    if (!record) fail("Field " + name + " needs a record", loc, "E102");
    const field = record.byName.get(name);
    if (!field)
      fail(
        "Unknown field " +
          name +
          " on " +
          record.name +
          meant(
            name,
            record.fields.map((f) => f.name),
          ),
        loc,
        "E102",
      );
    return field;
  }

  function constructorFields(n) {
    const record = records.get(n.record);
    if (record.closes)
      fail(record.name + " values come from C functions", n.loc, "E102");
    if (n.fields[0].slot !== undefined) return record;
    const used = new Set();
    for (const field of n.fields) {
      const { name, loc } = field;
      if (used.has(name)) fail("Duplicate field " + name, loc, "E101");
      used.add(name);
      field.slot = member(n.record, name, loc).slot;
    }
    for (const field of record.fields)
      if (!used.has(field.name))
        fail(
          "Missing field " + field.name + " on " + record.name,
          n.loc,
          "E102",
        );
    return record;
  }
  return { member, constructorFields };
}
