# Moving a program from an alpha version

These notes are history. The [specification](../SPEC.md) describes only the current language.

## From Alpha 17

Rename types and functions called `FileInfo` or `DateTime`, which now refer to built-in records. Your own functions still take precedence over the new built-ins `http_get_all`, `list_folder`, `file_info`, `make_folder`, `move_file`, `delete_file`, `now`, `local_offset`, `sleep`, `date_of`, `time_of`, `parse_time`, `format_time` and `weekday`.

## From Alpha 16

- Rename functions and variables that share a name with a new built-in if you want to use the built-in: `sort`, `sort_by`, `keys`, `chars`, `read_line`, `read_file`, `write_file`, `http_get`, `http_send`, `next_request`, `respond` and `url_encode`. Your own functions still take precedence.
- Rename types and functions called `HttpRequest` or `HttpResponse`. Both names now refer to built-in records.
- `yavr check` may print warnings for existing code. They do not change exit codes.
- Programs that relied on the command line stopping after 50,000 steps now run until they finish. Press Ctrl+C to stop one.
- Inspection schema 1 adds an optional `payloads` object to enums with values. Its spelling of a function type is `fn(Int) -> Bool`.

## From Alpha 15

Rename existing identifiers named `Json` or `JsonError`. User functions still take precedence over built-ins. CLI options such as `inspect --json` keep their existing output schemas.

## From Alpha 14

Existing `match` statements continue to work. Use `?` where an `Err` arm simply returns the same error. Keep `match` to convert errors, supply a fallback or handle a missing `Option` value.

## From Alpha 13

Existing functions keep their signatures. To make a helper generic, add type parameters and annotate its signature. Call sites keep the usual parentheses. Inspection reports the original declaration once, with an optional `typeParameters` array in schema 1. For `call`, `compare`, `--entry` and portable exports, select a concrete function that calls the generic helper.

## From Alpha 12

Rename existing identifiers called `Float`. Unsuffixed literals retain their `Int` and `Decimal` meanings. Converting either to `Float` is explicit and may lose precision. For example, `float(9007199254740993)` gives `9007199254740992f`. Input declarations still accept text, integer and flag defaults. Use `parse_float` to validate a measurement supplied as text. Native builds link the system math library. WebAssembly and shared-library exports keep the existing integer and boolean subset.

## From Alpha 11

Rename existing identifiers called `Decimal`, which is now reserved. User functions still take precedence over built-ins. Existing integer calculations keep their rules. Command input defaults are unchanged. Read a decimal as text and match on `parse_decimal`. Native decimal programs require GCC or Clang with `__int128` support. The portable subset still accepts only integer and boolean calculations.

## From Alpha 10

Rebuild native executables to replace the cumulative 64 MiB allocation limit. No source edits are required. This change leaves interpreter limits, scalar libraries and WebAssembly unchanged. The native collector supplies no foreign ownership contract.

## From Alpha 9

`Map` introduces the collection type only when followed by `<` in a type annotation. Existing declarations named `Map` still work. Inspection schema 1 spells a map of integers as `Map<Text,Int>` in signatures and fields.

## From Alpha 8

Existing variables and functions named `record` remain valid. The word introduces a declaration when followed by a type name at the top level. Editors reading inspection schema 1 should tolerate a new `records` array and treat a missing array from older versions as empty.
