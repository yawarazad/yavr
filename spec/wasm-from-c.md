# Whole programs on the web through C

**Status: experiment. Recommended, not adopted.**

YAVR has two compilers. `compiler.mjs` writes C and supports the whole language. `docs/wasm.mjs` writes WebAssembly directly and supports functions on integers and booleans. Every new type widens the gap, and closing it by hand would mean writing the collector, text, maps, decimals and JSON a second time.

The alternative is to compile the C we already generate to WebAssembly. We tried it.

## What we ran

`toolchain/wasi.mjs` builds each program twice from the same C, once for Linux and once for `wasm32-wasi`. It runs both with the same arguments, input and files, and compares standard output, standard error and exit status.

```sh
WASI_CC="zig cc -target wasm32-wasi" node toolchain/wasi.mjs
```

## What we found

All eight programs gave identical results. They are the five in [examples/programs](../examples/programs) plus `measurements`, `prices` and `measure`. Together they cover files, line input, maps, sorting, recursive enums, function values, decimals, floats, JSON and garbage collection.

- **Size** · 24 to 66 KiB per program. The direct backend's modules are far smaller because they contain no runtime.
- **Time** · 0.1 to 0.7 seconds to compile each, after a first run that also fills the compiler's cache.
- **Changes needed** · The stack size is a build setting (`-DYAVR_STACK`). The generated C is otherwise the same.

Measured with Zig 0.17.1 as the C compiler and Node.js as the WebAssembly host on one Linux machine.

## What this does not show

- It ran in Node.js, not in a browser. A browser needs a small WASI layer for output, arguments and input.
- It covers whole programs. Calling one exported function with text or a list still needs rules for who owns the memory.
- It needs a C compiler that targets WebAssembly. The direct backend needs nothing, and runs in the browser itself.

## Recommendation

1. Add no language features to `docs/wasm.mjs`. Keep it for integer functions, where small modules and building without a C compiler matter.
2. Offer whole programs as `yavr build FILE --target wasi` once one of our programs needs to run on the web. Reuse the comparison in `toolchain/wasi.mjs` as its test.
3. Only then design how text and lists cross the boundary.
