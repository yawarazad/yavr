import assert from "node:assert/strict";
// Read a zip file the way Android does, from its end.
export function unzip(data, { aligned = false } = {}) {
  const end = data.length - 22;
  assert.equal(data.readUInt32LE(end), 0x06054b50);
  const files = new Map();
  let at = data.readUInt32LE(end + 16);
  const list = at;
  for (let i = data.readUInt16LE(end + 10); i--;) {
    assert.equal(data.readUInt32LE(at), 0x02014b50);
    const size = data.readUInt32LE(at + 24),
      title = data.readUInt16LE(at + 28),
      from = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + title).toString();
    const start = from + 30 + title + data.readUInt16LE(from + 28);
    // Android needs the filler. Other tools refuse it.
    if (aligned) assert.equal(start % 4, 0, name);
    else assert.equal(data.readUInt16LE(from + 28), 0, name);
    files.set(name, data.subarray(start, start + size));
    at += 46 + title;
  }
  return { files, list, end };
}
