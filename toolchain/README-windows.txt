YAVR 0.1.0-alpha.23   ·   Windows x86-64
Created by Yawar Azad   ·   https://yawarazad.github.io/yavr/

This experimental build needs Windows 10 or 11. Use trusted code. Nothing is
installed. Open PowerShell or a command prompt in this folder and try

  .\yavr hello.yavr
  .\yavr todo.yavr add "Buy tea"
  .\yavr calculator.yavr "2 * (3 + 4)"
  .\yavr adventure.yavr
  .\yavr organise.yavr C:\Users\you\Downloads
  .\yavr test bounce.yavr
  .\yavr build bounce.yavr --target app
  .\yavr build bounce.yavr --target android
  .\yavr build bounce.yavr --target desktop

The last three commands write bounce.html, a game that opens in your browser,
bounce.apk, the same game for an Android phone, and bounce.exe, which opens
in its own window. --target windows and --target macos make apps for others.

Windows may say that it protected your PC, because this build is not signed
by a paid publisher. Compare the checksum on the download page first. Then
choose More info and Run anyway.

  Get-FileHash yavr-0.1.0-alpha.23-windows-x86_64.zip

USE IT FROM ANY FOLDER
Search the Start menu for "Edit environment variables for your account".
Edit Path, add this folder and open a new window.

UPDATE OR REMOVE
Extract a newer version and replace this folder in Path. To remove YAVR,
delete the folder and its entry in Path. Programs started with --native are
kept in %LOCALAPPDATA%\yavr, which you can delete too.

NATIVE PROGRAMS
Running, testing and building apps need nothing else. To make .exe files or
use --native, install MinGW-w64 GCC, for example with

  winget install BrechtSanders.WinLibs.POSIX.UCRT

  .\yavr build sales.yavr
  .\yavr --native sales.yavr

Packages from a git address need Git for Windows. HTTP uses the curl that
comes with Windows.

NOT ON WINDOWS YET
C libraries, --target lib and tests with --targets need
Linux. The database example uses a C library.

This download includes QuickJS and wasm3 0.5.0. Keep the notices with copies.
Source, license and build recipe at https://github.com/yawarazad/yavr
