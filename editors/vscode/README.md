# YAVR for Visual Studio Code

See errors as you type, pause programs, format files, complete names, hover for types, jump to definitions and rename across files.

1. Install the [YAVR command](https://yawarazad.github.io/yavr/platforms.html#install), Alpha 20 or later. Debugging needs Alpha 22.
2. If `yavr` is not on your PATH, set **YAVR: Path** in Settings to its full location.
3. Open a `.yavr` file.

Click beside a line number to add a breakpoint and press F5 to debug the file. **YAVR: Debug the Tests in This File** pauses at a failed assertion.

To give a program arguments or input, add a `launch.json` file with `args` or `input`.

Turn on **Format On Save** to keep files tidy. The play button runs the current file in a terminal. Everything works offline and nothing is sent anywhere.
