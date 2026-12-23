import { png } from "./app-window.mjs";
import { appLabel, firstLetter, utf8, zip, zipEnd } from "./app-parts.mjs";
import { joined } from "./app-android-sign.mjs";
import { program, project } from "./app-ios-shell.mjs";
// Write an app as an Xcode project for iPhone and iPad. Apple allows only Xcode
// on a Mac to build and sign such an app.
export function iosProject(html, name, { id, version }) {
  const label = appLabel(name);
  const about = { info: { author: "xcode", version: 1 } };
  const json = (data) => utf8(JSON.stringify(data, null, 2) + "\n");
  const quoted = label.replace(/["\\]/g, "\\$&").replaceAll("$", "$$$$");
  const files = [
    ["main.m", utf8(program)],
    ["app.html", utf8(html)],
    ["Assets.xcassets/Contents.json", json(about)],
    [
      "Assets.xcassets/AppIcon.appiconset/Contents.json",
      json({
        images: [
          {
            filename: "icon.png",
            idiom: "universal",
            platform: "ios",
            size: "1024x1024",
          },
        ],
        ...about,
      }),
    ],
    [
      "Assets.xcassets/AppIcon.appiconset/icon.png",
      png(1024, firstLetter(label), true),
    ],
    [
      "App.xcodeproj/project.pbxproj",
      utf8(
        project
          .replaceAll("YAVR_VERSION", String(version))
          .replace("YAVR_ID", id)
          .replace("YAVR_LABEL", quoted),
      ),
    ],
  ];
  const packed = zip(
    files.map(([file, data]) => [`${name}-ios/${file}`, data]),
  );
  return joined(packed.body, packed.list, zipEnd(packed, packed.body.length));
}
export function isIosProject(data) {
  let start = "";
  for (const b of data.subarray(0, 1000)) start += String.fromCharCode(b);
  return /^PK\x03\x04[^]*-ios\/main\.m[^]*Shows a YAVR app/.test(start);
}
