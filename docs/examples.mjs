export const examples = {
  hello: {
    source: 'print "Hello, world!"',
    mode: "run",
  },
  double: {
    source:
      'fn double(n) = n * 2\n\nfor n in [1, 2, 3]:\n    print n, "doubled is", double(n)',
    mode: "run",
  },
  greet: {
    source:
      'fn greet(name):\n    print "Hello, " + name + "!"\n\ngreet("Ada")\ngreet("Sam")',
    mode: "run",
  },
  cart: {
    source:
      'prices = [12, 5, 8]\nprint "Items", len(prices)\nprint "Total", sum(prices)',
    mode: "run",
  },
  light: {
    source:
      'hour = 14\n\nif hour >= 6 and hour < 18:\n    print "Day"\nelse:\n    print "Night"',
    mode: "run",
  },
  total: {
    source:
      'fn total(values):\n    result = 0\n    for value in values:\n        result += value\n    return result\n\nprint total([10, 20, 30])\n\ntest "sum":\n    assert total([]) == 0\n    assert total([1, 2, 3]) == 6',
    mode: "run",
  },
  pages: {
    source:
      'fn pages(items) = (items + 9) / 10\n\nprint pages(23)\n\ntest "full page":\n    assert pages(10) == 1\n\ntest "next page":\n    assert pages(11) == 2',
    mode: "run",
  },
  theme: {
    source:
      'enum Theme { Light, Dark }\n\ntheme = Theme.Dark\nmatch theme {\n    Theme.Light => { print "Sun" },\n    Theme.Dark => { print "Moon" }\n}',
    mode: "run",
  },
  option: {
    source:
      'fn first(items: List<Text>):\n    match items.get(0) {\n        Some(item) => { return item },\n        None => { return "Empty" }\n    }\n\nprint first(["apple", "pear"])\nprint first([])\n\ntest "empty list":\n    assert first([]) == "Empty"',
    mode: "run",
  },
  compass: {
    source:
      'enum Direction { North, East, South, West }\n\nfn direction(degrees: Int) -> Result<Direction, Text>:\n    if degrees == 0:\n        return Ok(Direction.North)\n    if degrees == 90:\n        return Ok(Direction.East)\n    if degrees == 180:\n        return Ok(Direction.South)\n    if degrees == 270:\n        return Ok(Direction.West)\n    return Err("Unknown heading")\n\nfn describe(degrees):\n    match direction(degrees) {\n        Ok(d) => {\n            match d {\n                Direction.North => { return "N" },\n                Direction.East => { return "E" },\n                Direction.South => { return "S" },\n                Direction.West => { return "W" }\n            }\n        },\n        Err(reason) => { return reason }\n    }\n\nprint describe(90)\n\ntest "compass":\n    assert describe(0) == "N"\n    assert describe(90) == "E"\n    assert describe(180) == "S"\n    assert describe(270) == "W"\n    assert describe(45) == "Unknown heading"',
    mode: "run",
  },
  welcome: {
    source: 'from greetings import greet\n\nprint greet(arg(0, "world"))',
    modules: {
      "greetings.yavr":
        'pub fn greet(name) = "Hello, " + name + "!"\n\ntest "greeting":\n    assert greet("Ada") == "Hello, Ada!"',
    },
    args: ["Ada"],
    mode: "run",
  },
  numbers: {
    source:
      'total = 0\nfor value in args():\n    total += int(value)\n\nprint "Total", total',
    args: ["10", "12", "20"],
    mode: "run",
  },
  lines: {
    source:
      'count = 0\nfor line in lines():\n    if line != "":\n        count += 1\n        print str(count) + ". " + line',
    input: "red\n\nblue\ngreen\n",
    mode: "run",
  },
  slug: {
    source:
      'fn slug(title) = join(words(lower(title)), "-")\n\nprint slug("  A Walk   by the Sea  ")\n\ntest "extra spaces":\n    assert slug("Hello   World") == "hello-world"',
    mode: "run",
  },
  playlist: {
    source:
      'titles = "Rain | Dawn | Stars"\n\nfor title in split(titles, "|"):\n    print upper(trim(title))',
    mode: "run",
  },
  filter: {
    source:
      'for line in lines():\n    text = trim(line)\n    if text == "stop":\n        break\n    if text == "" or starts_with(text, "#"):\n        continue\n    print text',
    mode: "run",
    input: "  Rain  \n# ideas\n\nDawn\nstop\nStars",
  },
  parse: {
    source:
      'total = 0\n\nfor text in ["10", "skip", "32"]:\n    match parse_int(text) {\n        Some(number) => { total += number },\n        None => { continue }\n    }\n\nprint total',
    mode: "run",
  },
  countdown: {
    source: 'n = 3\nwhile n > 0:\n    print n\n    n -= 1\n\nprint "Go!"',
    mode: "run",
  },
};
