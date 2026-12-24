# Outside code in YAVR

Reviewed on 24 December 2026 for 1.0.0-rc.2. Look at this list again before every release.

## Inside the download

| Code | Version | What it does | Licence |
| --- | --- | --- | --- |
| [QuickJS](https://bellard.org/quickjs/) | 2026-06-04, the newest release | Runs the YAVR frontend, which is included as bytecode | MIT |
| [wasm3](https://github.com/wasm3/wasm3) | 0.9.0, the newest stable release | Runs number work faster, and checks WebAssembly results | MIT |

`toolchain/build.py` downloads both and stops if the SHA-256 checksum or the licence differs. The website, the apps you build and the VS Code extension contain no outside code. Nothing comes from npm.

## Security reports

**QuickJS** · The reports from 2026 need JavaScript written by an attacker, or changed bytecode ([CVE-2026-88378](https://security-tracker.debian.org/tracker/CVE-2026-88378)). A YAVR program cannot supply either: the command only runs its own frontend, and YAVR code is never turned into JavaScript. Later corrections in the QuickJS repository are not in a release yet. Take the next release when it appears.

**wasm3** · Version 0.5.0 from 2021 had CVE-2022-34529 and CVE-2022-39974, both crashes on harmful modules. YAVR only gives wasm3 modules that it made itself. Version 0.9.0 also corrects the known fuzzing results and validates each module.

## Used while building

| Tool | Version | Protection |
| --- | --- | --- |
| [Zig](https://ziglang.org/) | 0.17.1 | GitHub installs it with a fixed checksum |
| GitHub Actions `checkout`, `setup-node`, `setup-python`, `upload-artifact` | Fixed commits | They cannot change without a change here. The workflow can only read the repository |
| Android SDK, Xcode, Playwright | See [Contributing](../CONTRIBUTING.md#release-checks) | Used for checks and for the small compiled parts in `app-android-shell.mjs` |

GitHub builds every download again and compares each file inside. The same sources give the same bytes, so a changed download would be noticed.

## On the user's computer

`--native` and `build` use the C compiler that is already installed. The install command downloads only from `yavr.in` and checks the SHA-256 checksum. A package comes only from an address that the user names, and `yavr.lock` holds its checksum.
