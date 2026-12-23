import { joined, sha256 } from "./app-android-sign.mjs";
import {
  appLabel,
  base64,
  crc32,
  decoded,
  firstLetter,
  shapeOf,
  u16,
  u32,
  uniqueId,
  utf8,
  zip,
  zipEnd,
} from "./app-parts.mjs";
import { windowShell } from "./app-window-shell.mjs";
// Write an app as a Windows program or a macOS application. Each has a small
// compiled part that shows the page in a window of the system's own browser.
const [ground, ink] = [
  [0xb9, 0x36, 0x08],
  [0xff, 0xff, 0xff],
];
// One number for each point of the icon: 0 outside, 1 the ground, 2 the letter.
function picture(size, letter, margin) {
  const out = new Uint8Array(size * size);
  const from = size * margin,
    to = size - from,
    round = (to - from) * 0.22;
  const unit = Math.max(1, Math.round(size / 11));
  const left = Math.floor((size - 5 * unit) / 2),
    top = Math.floor((size - 7 * unit) / 2);
  const lit = new Set(shapeOf(letter).map(([x, y]) => y * 5 + x));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [px, py] = [x + 0.5, y + 0.5];
      const dx = Math.max(from + round - px, px - (to - round), 0),
        dy = Math.max(from + round - py, py - (to - round), 0);
      if (
        px < from ||
        px > to ||
        py < from ||
        py > to ||
        dx * dx + dy * dy > round * round
      )
        continue;
      const column = Math.floor((x - left) / unit),
        row = Math.floor((y - top) / unit);
      const inside = column >= 0 && column < 5 && row >= 0 && row < 7;
      out[y * size + x] = inside && lit.has(row * 5 + column) ? 2 : 1;
    }
  return out;
}
function identity(name) {
  const id = uniqueId(name);
  if (id.length > 120) throw Error("Choose a shorter name with -o.");
  return { id, label: appLabel(name) };
}
const mark = "YAVRAPP1";
export function windowsApp(html, name) {
  const { id, label } = identity(name);
  const { data, icons } = windowShell.windows;
  const program = decoded(data);
  for (const [size, at] of icons) {
    const dots = picture(size, firstLetter(label), 0);
    // Rows go from the bottom up, and each point is blue, green, red, alpha.
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const dot = dots[(size - 1 - y) * size + x];
        if (!dot) continue;
        const [r, g, b] = dot === 2 ? ink : ground;
        program.set([b, g, r, 255], at + 4 * (y * size + x));
      }
  }
  const parts = [html, label, id].map(utf8);
  return joined(
    program,
    ...parts,
    u32(...parts.map((p) => p.length)),
    utf8(mark),
  );
}
export function isWindowsApp(data) {
  return (
    data[0] === 0x4d &&
    data[1] === 0x5a &&
    [...mark].every((c, i) => data[data.length - 8 + i] === c.charCodeAt(0))
  );
}
// Apple's files put the largest part of a number first.
const big = (...list) => {
  const out = new Uint8Array(4 * list.length);
  list.forEach((n, i) => new DataView(out.buffer).setUint32(4 * i, n));
  return out;
};
// A picture with three colours, stored without compression. A full one has no
// corners cut off, because iPhones do that themselves.
export function png(size, letter, full = false) {
  const dots = picture(size, letter, full ? 0 : 0.1);
  if (full) dots.forEach((dot, i) => (dots[i] = dot || 1));
  const width = size / 4 + 1;
  const rows = new Uint8Array(width * size);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      rows[y * width + 1 + (x >> 2)] |= dots[y * size + x] << (6 - 2 * (x & 3));
  let a = 1,
    b = 0;
  for (const byte of rows) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const packed = [Uint8Array.of(0x78, 0x01)];
  for (let at = 0; at < rows.length; at += 65535) {
    const piece = rows.subarray(at, at + 65535);
    const last = at + 65535 >= rows.length ? 1 : 0;
    packed.push(
      Uint8Array.of(last),
      u16(piece.length, 65535 - piece.length),
      piece,
    );
  }
  packed.push(big(b * 65536 + a));
  const chunk = (kind, ...data) => {
    const body = joined(utf8(kind), ...data);
    return joined(big(body.length - 4), body, big(crc32(body)));
  };
  return joined(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10),
    chunk("IHDR", big(size, size), Uint8Array.of(2, 3, 0, 0, 0)),
    chunk("PLTE", Uint8Array.of(0, 0, 0, ...ground, ...ink)),
    ...(full ? [] : [chunk("tRNS", Uint8Array.of(0, 255, 255))]),
    chunk("IDAT", ...packed),
    chunk("IEND"),
  );
}
function icns(letter) {
  const kinds = [
    ["ic07", 128],
    ["ic08", 256],
    ["ic09", 512],
  ];
  const parts = kinds.map(([kind, size]) => {
    const data = png(size, letter);
    return joined(utf8(kind), big(data.length + 8), data);
  });
  const body = joined(...parts);
  return joined(utf8("icns"), big(body.length + 8), body);
}
// Apple's signature without a developer account. Its pages and the files beside
// it are hashed, so a Mac can see that nothing is damaged. It does not say who
// made the app.
function signedProgram({ data, signature, linkedit }, id, info, resources) {
  const program = decoded(data);
  const view = new DataView(program.buffer);
  const end = view.getUint32(signature + 8, true);
  const pages = Math.ceil(end / 4096);
  const name = joined(utf8(id), Uint8Array.of(0));
  const blob = (magic, ...parts) => {
    const body = joined(...parts);
    return joined(big(magic, body.length + 8), body);
  };
  const requirements = blob(0xfade0c01, big(0));
  const hashes = 88 + name.length + 3 * 32;
  const codeSize = hashes + 32 * pages;
  const wrapper = blob(0xfade0b01);
  const total = 12 + 3 * 8 + codeSize + requirements.length + wrapper.length;
  const room = Math.ceil(total / 16) * 16;
  view.setUint32(signature + 12, room, true);
  // The last part of the program now also holds the signature.
  const start = Number(view.getBigUint64(linkedit + 40, true));
  const size = end + room - start;
  view.setBigUint64(linkedit + 48, BigInt(size), true);
  view.setBigUint64(
    linkedit + 32,
    BigInt(Math.ceil(size / 16384) * 16384),
    true,
  );
  // The first part of the program that holds code.
  let text = 0;
  for (let i = 0, at = 32; i < view.getUint32(16, true); i++) {
    const segment = view.getUint32(at, true) === 0x19;
    if (
      segment &&
      String.fromCharCode(...program.subarray(at + 8, at + 14)) === "__TEXT"
    )
      text = Number(view.getBigUint64(at + 48, true));
    at += view.getUint32(at + 4, true);
  }
  const directory = blob(
    0xfade0c02,
    // Version, a flag for no developer, then where the hashes and name start.
    big(0x20400, 2, hashes, 88, 3, pages, end),
    Uint8Array.of(32, 2, 0, 12),
    big(0, 0, 0, 0, 0, 0, 0, 0, 0, text, 0, 1),
    name,
    sha256(resources),
    sha256(requirements),
    sha256(info),
    ...Array.from({ length: pages }, (_, i) =>
      sha256(program.subarray(i * 4096, Math.min(end, (i + 1) * 4096))),
    ),
  );
  const first = 12 + 3 * 8;
  const all = joined(
    big(0xfade0cc0, total, 3),
    big(0, first, 2, first + directory.length),
    big(0x10000, first + directory.length + requirements.length),
    directory,
    requirements,
    wrapper,
  );
  return joined(program, all, new Uint8Array(room - all.length));
}
const plist = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
${body}</dict>
</plist>
`;
const escaped = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const macMark = "<key>YAVRApp</key>";
const macProgram = "Contents/MacOS/app";
// Every file in the application folder, by its name.
export function macApp(html, name) {
  const { id, label } = identity(name);
  const text = {
    CFBundleDevelopmentRegion: "en",
    CFBundleDisplayName: label,
    CFBundleExecutable: "app",
    CFBundleIconFile: "icon",
    CFBundleIdentifier: id,
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleName: label,
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: "1.0",
    CFBundleVersion: "1",
    LSMinimumSystemVersion: "11.0",
    NSPrincipalClass: "NSApplication",
  };
  const info = utf8(
    plist(
      Object.entries(text)
        .map(
          ([k, v]) => `\t<key>${k}</key>\n\t<string>${escaped(v)}</string>\n`,
        )
        .join("") +
        `\t<key>NSHighResolutionCapable</key>\n\t<true/>\n\t${macMark}\n\t<true/>\n`,
    ),
  );
  const beside = [
    ["Resources/app.html", utf8(html)],
    ["Resources/icon.icns", icns(firstLetter(label))],
  ];
  // These rules are the usual ones for an application folder.
  const resources = utf8(
    plist(
      "\t<key>files</key>\n\t<dict/>\n\t<key>files2</key>\n\t<dict>\n" +
        beside
          .map(
            ([file, data]) =>
              `\t\t<key>${file}</key>\n\t\t<dict>\n\t\t\t<key>hash2</key>\n\t\t\t<data>${base64(sha256(data))}</data>\n\t\t</dict>\n`,
          )
          .join("") +
        "\t</dict>\n\t<key>rules</key>\n\t<dict>\n\t\t<key>^Resources/</key>\n\t\t<true/>\n\t</dict>\n" +
        "\t<key>rules2</key>\n\t<dict>\n\t\t<key>^Resources/</key>\n\t\t<dict>\n\t\t\t<key>weight</key>\n\t\t\t<real>20</real>\n\t\t</dict>\n" +
        "\t\t<key>^Info\\.plist$</key>\n\t\t<dict>\n\t\t\t<key>omit</key>\n\t\t\t<true/>\n\t\t\t<key>weight</key>\n\t\t\t<real>20</real>\n\t\t</dict>\n" +
        "\t\t<key>^.*</key>\n\t\t<true/>\n\t</dict>\n",
    ),
  );
  // One program for both kinds of Mac.
  const kinds = [
    [0x01000007, 3, "x86_64"],
    [0x0100000c, 0, "arm64"],
  ].map(([cpu, model, kind]) => [
    cpu,
    model,
    signedProgram(windowShell[kind], id, info, resources),
  ]);
  const align = 16384,
    parts = [big(0xcafebabe, kinds.length)],
    programs = [];
  let at = align;
  for (const [cpu, model, data] of kinds) {
    const room = Math.ceil(data.length / align) * align;
    parts.push(big(cpu, model, at, data.length, 14));
    // macOS refuses a file that goes on after the last program.
    const last = cpu === kinds.at(-1)[0];
    programs.push(data, new Uint8Array(last ? 0 : room - data.length));
    at += room;
  }
  const head = joined(...parts);
  const program = joined(
    head,
    new Uint8Array(align - head.length),
    ...programs,
  );
  return [
    ["Contents/Info.plist", info],
    [macProgram, program],
    ...beside.map(([file, data]) => ["Contents/" + file, data]),
    ["Contents/_CodeSignature/CodeResources", resources],
  ];
}
export const isMacProgram = (file) => file === macProgram;
export const isMacInfo = (text) => text.includes(macMark);
// The folder as one file that keeps the program's permissions.
export function macZip(files, folder) {
  const packed = zip(
    files.map(([file, data]) => [`${folder}/${file}`, data]),
    {
      permissions: (file) =>
        file.endsWith("/" + macProgram) ? 0o100755 : 0o100644,
    },
  );
  return joined(packed.body, packed.list, zipEnd(packed, packed.body.length));
}
export function isMacZip(data) {
  const start = data.subarray(0, 600);
  let text = "";
  for (const b of start) text += String.fromCharCode(b);
  return (
    text.startsWith("PK\x03\x04") && text.includes(".app/Contents/Info.plist")
  );
}
