YAVR 0.1.0-alpha.9   ·   Linux x86-64
Created by Yawar Azad   ·   https://yawarazad.github.io/yavr/

This experimental build uses glibc 2.38 or newer and libstdc++ with
GLIBCXX_3.4.29 or newer. Use trusted code. Run from the extracted directory.

  ./yavr doctor
  ./yavr hello.yavr
  ./yavr receipt.yavr
  ./yavr test receipt.yavr
  ./yavr inspect receipt.yavr --json
  ./yavr repeat.yavr Ada --times 2 --loud
  ./yavr repeat.yavr --schema
  ./yavr test signal.yavr
  ./yavr build split.yavr --target wasm

Install GCC or Clang as cc for native compilation and cross-target tests.
The verification command builds a tiny program and checks both targets.

  ./yavr doctor --verify
  ./yavr test split.yavr --targets native,wasm
  ./yavr test signal.yavr --targets native,wasm --json
  ./yavr build split.yavr --target header -o split.h

  ./yavr build receipt.yavr -o receipt
  ./receipt
  ./yavr build hello.yavr -o hello
  ./hello
  ./yavr build split.yavr --target lib -o split.so

The CLI embeds the precompiled YAVR frontend, QuickJS and wasm3 0.5.0.
It runs without separate Node.js or Python installations. Records work in
scripts and native programs. WebAssembly and shared library exports take
integer arguments and return Int or Bool. See the guide at
https://yawarazad.github.io/yavr/verification.html for limits and examples.
Keep the notices with copies.
To use the command from other folders in this shell, run

  export PATH="$PWD:$PATH"

Removing the extracted folder removes this version. No installer runs.
Source, license and build recipe at https://github.com/yawarazad/yavr
