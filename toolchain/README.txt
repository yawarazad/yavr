YAVR 0.1.0-alpha.23   ·   Linux x86-64
Created by Yawar Azad   ·   https://yawarazad.github.io/yavr/

This experimental build uses glibc 2.38 or newer and libstdc++ with
GLIBCXX_3.4.29 or newer. Use trusted code. Run from the extracted directory.

  ./yavr doctor
  ./yavr hello.yavr
  ./yavr todo.yavr add "Buy tea"
  ./yavr sales.yavr
  ./yavr calculator.yavr "2 * (3 + 4)"
  ./yavr adventure.yavr
  ./yavr organise.yavr Downloads
  ./yavr remind.yavr add "2026-12-24 09:00" "Call Ada"
  ./yavr links.yavr page.md
  ./yavr database/expenses.yavr money.db add Lunch 12.50   (SQLite, needs GCC or Clang)
  ./yavr format sales.yavr
  ./yavr build tasks.yavr --target app
  ./yavr build bounce.yavr --target android
  ./yavr build bounce.yavr --target desktop -o bounce
  ./yavr --native sales.yavr   (native speed, needs GCC or Clang)
  ./yavr logs.yavr < access.log
  ./yavr measurements.yavr
  ./yavr test measurements.yavr
  ./yavr inspect measurements.yavr --json
  printf '[12.5, 7, 2.25]\n' | ./yavr measurements.yavr stdin
  ./yavr readings.yavr
  ./yavr test readings.yavr
  ./yavr inspect readings.yavr --json
  printf '10\nbad\n20\n' | ./yavr readings.yavr stdin
  ./yavr first.yavr
  ./yavr test first.yavr
  ./yavr inspect first.yavr --json
  ./yavr measure.yavr
  ./yavr test measure.yavr
  ./yavr inspect measure.yavr --json
  ./yavr prices.yavr
  ./yavr test prices.yavr
  ./yavr inspect prices.yavr --json
  ./yavr frequency.yavr
  ./yavr frequency.yavr "tea tea coffee"
  ./yavr test frequency.yavr
  ./yavr inspect frequency.yavr --json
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

  ./yavr build readings.yavr -o readings
  ./readings
  ./yavr build measurements.yavr -o measurements
  printf '[1,\n  2,]\n' | ./measurements stdin
  ./yavr build first.yavr -o first
  ./first
  ./yavr build measure.yavr -o measure
  ./measure
  ./yavr build prices.yavr -o prices
  ./prices
  ./yavr build receipt.yavr -o receipt
  ./receipt
  ./yavr build frequency.yavr -o frequency
  ./frequency
  ./yavr build memory.yavr -o memory
  ./memory 1000000
  ./yavr build hello.yavr -o hello
  ./hello
  ./yavr build split.yavr --target lib -o split.so

The readings example prints Ok(Total 42) and the first invalid line.
Use ? on a Result to extract the Ok value or return the Err unchanged.
The caller must return a Result with the same error type.

The first example uses one generic function for lists of integers, text
and records. An empty list with an expected Option<Int> result gives None.
The inspector shows the declaration and its type parameter T.

The panel example prints Diagonal 1.442 m. Use 1.2f for a binary64 Float
and 1.2 for a Decimal. Float calculations use round to nearest with even
ties. Division by zero, overflow and negative square roots stop execution.

The price example prints Service 1.01 and Each 5.53. Decimal stores six
fractional digits. Multiplication, division and round resolve ties away
from zero. Native decimal code requires a compiler with __int128 support.

The native memory example keeps eight keys and an earlier snapshot. Its
million updates should print 8 Some([entry, 0]) Some([entry, 999999]).
Native executables reclaim unreachable temporary storage. Keeping more
data can still exhaust system memory. Programs run until they finish.
Press Ctrl+C to stop one.

The service folder holds a web service that keeps notes, and its client. Run
the service in one terminal and the client in another. The client needs curl.

  ./yavr service/main.yavr 8080
  ./yavr service/client.yavr add "Buy tea"
  ./yavr service/client.yavr list

Two projects in the packages folder share one package. Add your own the same
way, from a folder or a git address. Git is needed only for addresses.

  cd packages/stock
  ../../yavr add ../table
  ../../yavr main.yavr
  cd ../..

The service saves notes.json. The to-do list saves todo.txt in the current directory.

The CLI embeds the precompiled YAVR frontend, QuickJS and wasm3 0.5.0.
It runs without separate Node.js or Python installations. Records, maps, floats and decimals work in
scripts and native programs. WebAssembly and shared library exports take
integer arguments and return Int or Bool. See the guide at
https://yawarazad.github.io/yavr/verification.html for limits and examples.
Keep the notices with copies.
To use the command from other folders in this shell, run

  export PATH="$PWD:$PATH"

Removing the extracted folder removes this version. No installer runs.
Source, license and build recipe at https://github.com/yawarazad/yavr
