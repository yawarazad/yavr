# YAVR

**Code you can question.** An open-source programming language by [Yawar Azad](https://www.yawar.in/) for people reviewing human and AI-generated code.

[Playground](https://yavr.yawar-azad-0958.chatgpt.site/#play) · [Docs](https://yavr.yawar-azad-0958.chatgpt.site/docs.html) · [Core draft](docs/YAVR-Core-0.1.pdf) · [Roadmap](docs/YAVR-Blueprint.pdf)

```text
fn passes(score: Int) -> Bool {
    return score >= 40
}

test "40 passes" {
    assert passes(40)
}
```

Try replacing >= with > in examples/boundary.yavr and rerun the test. The docs playground runs the very same interpreter as the CLI.

## Run the alpha

Node.js 22 or 24. No dependencies.

```sh
node yavr run examples/hello.yavr
node yavr test examples/boundary.yavr
node yavr test examples/total.yavr --json
node --test
```

This JavaScript preview implements functions, scalar values, lists, loops, runtime effect checks and tests. It is not a static checker, sandbox or native compiler. Use trusted inputs. The spec/ directory contains future examples. No speed or AI superiority claims have been validated.

To serve the site locally run python3 -m http.server 8000 --directory docs and open http://localhost:8000. The download is a snapshot of the alpha source without the nested archive. Regenerate it after changes with python3 package_source.py.

See [contributing](CONTRIBUTING.md). Original project code is licensed under [Apache-2.0](LICENSE).
