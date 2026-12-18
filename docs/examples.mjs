export const examples = {
  signal: {
    source:
      'enum Signal { Red, Green }\n\nfn main() -> Unit uses {ConsoleWrite} {\n    let light = Signal.Green\n    match light {\n        Signal.Red => { print("Stop") },\n        Signal.Green => { print("Go!") }\n    }\n}',
    mode: "run",
  },
  hello: {
    source:
      'fn main() -> Unit uses {ConsoleWrite} {\n    print("Hello, YAVR!")\n}',
    mode: "run",
  },
  grade: {
    source:
      'pub enum Grade { Pass, Fail }\npub enum ScoreError { OutOfRange }\n\npub fn grade(score: Int) -> Result<Grade, ScoreError> {\n    if score < 0 or score > 100 {\n        return Err(ScoreError.OutOfRange)\n    }\n    if score >= 40 {\n        return Ok(Grade.Pass)\n    }\n    return Ok(Grade.Fail)\n}\n\nfn describe(score: Int) -> Text {\n    match grade(score) {\n        Ok(g) => {\n            match g {\n                Grade.Pass => { return "Pass" },\n                Grade.Fail => { return "Fail" }\n            }\n        },\n        Err(e) => { return "Invalid" }\n    }\n}\n\ntest "boundary" {\n    assert describe(-1) == "Invalid"\n    assert describe(0) == "Fail"\n    assert describe(39) == "Fail"\n    assert describe(40) == "Pass"\n    assert describe(100) == "Pass"\n    assert describe(101) == "Invalid"\n}\n\nfn main() -> Unit uses {ConsoleWrite} {\n    print(describe(40))\n}',
    mode: "run",
  },
  option: {
    source:
      'fn first(items: List<Text>) -> Text {\n    match items.get(0) {\n        Some(item) => { return item },\n        None => { return "Empty" }\n    }\n}\n\nfn main() -> Unit uses {ConsoleWrite} {\n    print(first(["Jammu", "Srinagar"]))\n    print(first([]))\n}\n\ntest "empty lists are safe" {\n    assert first([]) == "Empty"\n}',
    mode: "run",
  },
  boundary: {
    source:
      'fn passes(score: Int) -> Bool {\n    return score >= 40\n}\n\ntest "40 passes" {\n    assert passes(40)\n}\ntest "39 fails" {\n    assert not passes(39)\n}',
    mode: "test",
  },
  total: {
    source:
      'fn total(values: List<Int>) -> Int {\n    var n = 0\n    for value in values {\n        n = n + value\n    }\n    return n\n}\n\ntest "sum" {\n    assert total([]) == 0\n    assert total([1, 2, 3]) == 6\n}',
    mode: "test",
  },
  status: {
    source:
      'enum Status { Waiting, Ready }\n\nfn message(status: Status) -> Text {\n    match status {\n        Status.Waiting => { return "Please wait" },\n        Status.Ready => { return "Welcome!" }\n    }\n}\n\nfn main() -> Unit uses {ConsoleWrite} {\n    print(message(Status.Ready))\n}',
    mode: "run",
  },
};
