# Conformance cases

These small programs say how YAVR must behave. They follow the [specification](../SPEC.md), not the code of one implementation. Every folder starts with the number of the section it checks.

```sh
node conformance/run.mjs                      # the interpreter
node conformance/run.mjs --native             # compiled programs
node conformance/run.mjs 03.2 slice           # only names with these words
node conformance/run.mjs --command "yavr"     # an installed YAVR
```

## Reading a case

```yavr
# Addition is checked
print "before"
x = 9223372036854775807
print x + 1 #! R001 7
#> before
```

The first line says what the case shows. All other expectations are comments too, so every case is an ordinary YAVR file.

| Comment | Meaning |
| --- | --- |
| `#> text` | One line of output, in order |
| `#! CODE column` | A mistake or fault on this line. The column counts from 1 |
| `#! CODE @line:column file` | The same for another place. The file is optional |
| `#< text` | One line of standard input |
| `#$ text` | One argument of the program |
| `#@ test` | Run the named tests instead of the program |
| `#@ targets` | Run the tests, and compare the exported functions as native code and WebAssembly |

`--no-targets` leaves out the cases with `#@ targets`, which need a C compiler and Node.js.

A case has exactly the output and the mistakes it lists. The exit status follows from them: 0 without a mistake, 1 for a failed test (`T001`), 2 for a mistake found before the start (`E…`) and 3 for a fault while running (`R…`). A native program names only the line of a fault, so its code and column are not compared. A folder with `main.yavr` is one case with several files.

The words of a message are not part of a case. They may improve at any time.

## Sections without cases

| Section | Reason |
| --- | --- |
| 6.1 Packages | Needs an archive and a lock file. See `packages.test.mjs` |
| 7.2 Files and interactive input | Changes files. See `files.test.mjs` |
| 7.3 HTTP | Needs a server. See `http.test.mjs` |
| 7.4 Folders | Changes folders. See `files.test.mjs` |
| 9 Targets and linking | About the tools around the language. See `distribution.test.mjs` |
| 9.2 Testing both targets | Every case of 9.1 uses it. See `targets.test.mjs` |
| 9.3 C libraries | Needs a C library on Linux. See `foreign.test.mjs` |
| 9.4 Formatting and editors | `conformance.test.mjs` formats every case and runs it again |
| 9.5 Apps and games | Needs a screen. See `app.test.mjs` and `window.test.mjs` |
| 10.1 Native memory | About speed and memory, not results. See `memory.test.mjs` |
| 11 Conformance and change policy | Describes these cases |
