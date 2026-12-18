YAVR 0.1.0-alpha.7   ·   Linux x86-64
Created by Yawar Azad   ·   https://yawarazad.github.io/yavr/

This experimental build uses glibc 2.38 or newer and libstdc++ with
GLIBCXX_3.4.32 or newer. Use trusted code. Run from the extracted directory.

  ./yavr doctor
  ./yavr hello.yavr
  ./yavr repeat.yavr Ada --times 2 --loud
  ./yavr repeat.yavr --schema
  ./yavr test signal.yavr
  ./yavr build split.yavr --target wasm

To create native programs or shared libraries, install GCC or Clang as cc.

  ./yavr build hello.yavr -o hello
  ./hello
  ./yavr build split.yavr --target lib -o split.so

The executable includes QuickJS and the YAVR compiler frontend. It runs
without a separate Node.js installation. Keep the notices with copies.
To use the command from other folders in this shell, run

  export PATH="$PWD:$PATH"

Removing the extracted folder removes this version. No installer runs.
Source, license and build recipe at https://github.com/yawarazad/yavr
