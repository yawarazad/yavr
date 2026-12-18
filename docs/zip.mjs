// Store small text projects as uncompressed ZIPs, with no server or dependencies.
// The playground caps projects at 32 files of at most 50,000 code units each.
function crc32(bytes) {
  let crc = -1;
  for (const n of bytes) {
    crc ^= n;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

export function projectZip(files) {
  if (!files.size || files.size > 32) throw Error("Expected 1 to 32 files.");
  const enc = new TextEncoder();
  const local = [],
    directory = [];
  let offset = 0,
    length = 0;
  for (const [name, text] of files) {
    if (!/^[A-Za-z_]\w{0,63}\.yavr$/.test(name) || text.length > 50000)
      throw Error("Invalid project file.");
    const path = enc.encode(name),
      data = enc.encode(text);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true); // DOS date, January 1, 1980
    header.setUint32(14, crc32(data), true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, path.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    new Uint8Array(entry.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
    entry.setUint32(42, offset, true);
    local.push(header, path, data);
    directory.push(entry, path);
    offset += header.byteLength + path.length + data.length;
    length += entry.byteLength + path.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.size, true);
  end.setUint16(10, files.size, true);
  end.setUint32(12, length, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...directory, end], { type: "application/zip" });
}
