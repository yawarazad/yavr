YAVR 0.1.0-alpha.23   ·   macOS
Created by Yawar Azad   ·   https://yawarazad.github.io/yavr/

This experimental build needs macOS 11 or later. Use trusted code. Nothing is
installed. Open Terminal in this folder and try

  ./yavr hello.yavr
  ./yavr todo.yavr add "Buy tea"
  ./yavr calculator.yavr "2 * (3 + 4)"
  ./yavr adventure.yavr
  ./yavr organise.yavr ~/Downloads
  ./yavr test bounce.yavr
  ./yavr build bounce.yavr --target app
  ./yavr build bounce.yavr --target android
  ./yavr build bounce.yavr --target desktop

The last three commands write bounce.html, a game that opens in your browser,
bounce.apk, the same game for an Android phone, and bounce.app, which opens
in its own window. --target windows and --target macos make apps for others.

macOS may refuse to open a file from a browser, because this build is not
signed by a registered Apple developer. Compare the checksum on the download
page first. Then allow this one file.

  xattr -d com.apple.quarantine yavr

USE IT FROM ANY FOLDER
Run this in the extracted folder. It lasts until you close the window.

  export PATH="$PWD:$PATH"

UPDATE OR REMOVE
Extract a newer version and use that folder instead. To remove YAVR, delete
the folder. Programs started with --native are kept in ~/.cache/yavr, which
you can delete too.

NATIVE PROGRAMS
Running, testing and building apps need nothing else. To make programs or use
--native, run xcode-select --install once.

  ./yavr build sales.yavr
  ./yavr --native sales.yavr

NOT ON MACOS YET
C libraries, --target lib and tests with --targets need
Linux. The database example uses a C library.

This download includes QuickJS and wasm3 0.5.0. Keep the notices with copies.
Source, license and build recipe at https://github.com/yawarazad/yavr
