export const examples = {
  signal: {
    source:
      '# Nine lamps. A tap flips a lamp and its direct neighbours.\nfn weight(tile):\n    n = 1\n    for i in range(tile):\n        n *= 2\n    return n\n\npub fn lit(board, tile) = board / weight(tile) % 2 == 1\n\nfn flip(board, tile):\n    if lit(board, tile):\n        return board - weight(tile)\n    return board + weight(tile)\n\npub fn tap(board, tile):\n    next = flip(board, tile)\n    if tile >= 3:\n        next = flip(next, tile - 3)\n    if tile < 6:\n        next = flip(next, tile + 3)\n    if tile % 3 > 0:\n        next = flip(next, tile - 1)\n    if tile % 3 < 2:\n        next = flip(next, tile + 1)\n    return next\n\npub fn won(board) = board == 511\n\npub fn start(level):\n    board = 511\n    for i in range(level):\n        board = tap(board, (4 + i * 5) % 9)\n    return board\n\ntest "corners flip three lamps":\n    assert tap(0, 0) == 11\n\ntest "a second tap undoes the first":\n    assert tap(tap(42, 4), 4) == 42\n\ntest "one move solves level one":\n    assert won(tap(start(1), 4))',
    mode: "test",
  },
  split: {
    source:
      '# Work in cents so the shares always add up.\npub fn tip(bill, percent) = (bill * percent + 50) / 100\n\npub fn share(bill, percent, people, seat):\n    total = bill + tip(bill, percent)\n    each = total / people\n    if seat < total % people:\n        return each + 1\n    return each\n\ntest "three people share ten dollars":\n    assert share(1000, 0, 3, 0) == 334\n    assert share(1000, 0, 3, 2) == 333\n\ntest "tip rounds half a cent up":\n    assert tip(105, 10) == 11',
    mode: "test",
  },
  repeat: {
    source:
      "input name\ninput times = 1\ninput loud = false\n\nfor i in range(times):\n    if loud:\n        print upper(name)\n    else:\n        print name",
    mode: "run",
    args: ["Ada", "--times", "2", "--loud"],
  },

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
  measurements: {
    source: "# Read a JSON array and write the number and sum of the measurements.\nfn summarize(text: Text) -> Result<Json, JsonError>:\n    data = parse_json(text)?\n    match json_items(data) {\n        Some(items) => {\n            total = 0f\n            for item in items:\n                match json_as_float(item) {\n                    Some(n) => { total += n },\n                    None => { return Err(JsonError(line: 0, column: 0, message: \"Expected a finite measurement\")) }\n                }\n            return Ok(json_object({\"count\": json_number(len(items)), \"total\": json_number(total)}))\n        },\n        None => { return Err(JsonError(line: 0, column: 0, message: \"Expected an array\")) }\n    }\n\nsource = \"[12.5, 7, 2.25]\"\nif arg(0) == \"stdin\":\n    source = join(lines(), \"\\n\")\nmatch summarize(source) {\n    Ok(summary) => { print format_json(summary) },\n    Err(problem) => { print problem }\n}\n\ntest \"summary\":\n    assert summarize(\"[12.5, 7, 2.25]\") == parse_json('{\"count\":3,\"total\":21.75}')\n    assert summarize(\"[]\") == parse_json('{\"count\":0,\"total\":0}')\n\ntest \"first invalid token\":\n    assert summarize(\"[1,\\n  2,]\") == Err(JsonError(line: 2, column: 5, message: \"Expected a JSON value\"))",
    args: [],
    mode: "run",
  },
  readings: {
    source: "# Sum a reading per line. Keep the original text on failure.\nrecord InvalidLine { number: Int, text: Text }\n\nfn reading(text: Text, line: Int) -> Result<Int, InvalidLine>:\n    match parse_int(text) {\n        Some(value) => { return Ok(value) },\n        None => { return Err(InvalidLine(number: line, text: text)) }\n    }\n\nfn total(rows: List<Text>) -> Result<Int, InvalidLine>:\n    sum = 0\n    line = 0\n    for row in rows:\n        line += 1\n        sum += reading(row, line)?\n    return Ok(sum)\n\nfn report(rows: List<Text>) -> Result<Text, InvalidLine>:\n    return Ok(\"Total \" + str(total(rows)?))\n\nif arg(0) == \"stdin\":\n    print report(lines())\nelse:\n    print report([\"10\", \"12\", \"20\"])\n    print report([\"10\", \"skip\", \"bad\"])\n\ntest \"valid readings\":\n    assert report([\"10\", \"12\", \"20\"]) == Ok(\"Total 42\")\n    assert report([]) == Ok(\"Total 0\")\n\ntest \"first bad line\":\n    assert report([\"10\", \"skip\", \"bad\"]) == Err(InvalidLine(number: 2, text: \"skip\"))",
    args: [],
    mode: "run",
  },
  first: {
    source: "# One function works for integers, text and records.\nrecord Book { title: Text }\n\nfn first<T>(items: List<T>) -> Option<T> = items.get(0)\n\nprint first([42, 7])\nprint first([\"tea\", \"coffee\"])\nprint first([Book(title: \"Dune\")])\nlet empty: Option<Int> = first([])\nprint empty\n\ntest \"keep the first value\":\n    assert first([42, 7]) == Some(42)\n    assert first([\"tea\", \"coffee\"]) == Some(\"tea\")\n    assert first([Book(title: \"Dune\")]) == Some(Book(title: \"Dune\"))\n\ntest \"empty list\":\n    let result: Option<Text> = first([])\n    assert result == None",
    mode: "run",
  },
  measure: {
    source: "# Find the diagonal of a rectangular panel, in metres.\nfn diagonal(width, height) = sqrt(width * width + height * height)\n\nwidth = 1.2f\nheight = 8e-1f\nprint \"Diagonal\", format_float(diagonal(width, height), 3), \"m\"\n\ntest \"three by four\":\n    assert diagonal(3f, 4f) == 5f\n\ntest \"round the measurement for display\":\n    assert format_float(diagonal(1.2f, 0.8f), 3) == \"1.442\"",
    mode: "run",
  },
  prices: {
    source: "# Split a bill after rounding a 10% service charge to cents.\nfn service(price) = round(price * 0.10, 2)\nfn share(price, guests) = (price + service(price)) / decimal(guests)\n\nbill = 10.05\nprint \"Service\", format_decimal(service(bill), 2)\nprint \"Each\", format_decimal(share(bill, 2), 2)\n\ntest \"half cents round away from zero\":\n    assert service(10.05) == 1.01\n    assert service(-10.05) == -1.01\n\ntest \"two guests\":\n    assert share(10.05, 2) == 5.53",
    mode: "run",
  },
  frequency: {
    source: "fn frequencies(text):\n    var counts: Map<Text, Int> = {}\n    for word in words(text):\n        match counts.get(word) {\n            Some(n) => { counts = counts.set(word, n + 1) },\n            None => { counts = counts.set(word, 1) }\n        }\n    return counts\n\ntotals = frequencies(arg(0, \"tea café tea चाय café tea\"))\nfor key in totals:\n    match totals.get(key) {\n        Some(n) => { print key, n },\n        None => { continue }\n    }\n\ntest \"count repeated words\":\n    assert frequencies(\"tea café tea\") == {\"tea\": 2, \"café\": 1}\n    assert frequencies(\"\").get(\"tea\") == None",
    mode: "run",
  },
  receipt: {
    source: "record Item {\n    name: Text,\n    price: Int,\n    count: Int\n}\n\nfn subtotal(item) = item.price * item.count\n\ncart = [\n    Item(name: \"Tea\", price: 25, count: 2),\n    Item(name: \"Toast\", price: 30, count: 1)\n]\n\ntotal = 0\nfor item in cart:\n    print item.name, subtotal(item)\n    total += subtotal(item)\nprint \"Total\", total\n\ntest \"two teas\":\n    order = Item(name: \"Tea\",\n                 price: 25, count: 2)\n    assert subtotal(order) == 50",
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
