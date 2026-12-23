// Generated from examples/ by toolchain/release.mjs.
export const examples = {
  "signal": {
    "source": "# Nine lamps. A tap flips a lamp and its direct neighbours.\nfn weight(tile):\n    n = 1\n    for i in range(tile):\n        n *= 2\n    return n\n\npub fn lit(board, tile) = board / weight(tile) % 2 == 1\n\nfn flip(board, tile):\n    if lit(board, tile):\n        return board - weight(tile)\n    return board + weight(tile)\n\npub fn tap(board, tile):\n    next = flip(board, tile)\n    if tile >= 3:\n        next = flip(next, tile - 3)\n    if tile < 6:\n        next = flip(next, tile + 3)\n    if tile % 3 > 0:\n        next = flip(next, tile - 1)\n    if tile % 3 < 2:\n        next = flip(next, tile + 1)\n    return next\n\npub fn won(board) = board == 511\n\npub fn start(level):\n    board = 511\n    for i in range(level):\n        board = tap(board, (4 + i * 5) % 9)\n    return board\n\ntest \"corners flip three lamps\":\n    assert tap(0, 0) == 11\n\ntest \"a second tap undoes the first\":\n    assert tap(tap(42, 4), 4) == 42\n\ntest \"one move solves level one\":\n    assert won(tap(start(1), 4))",
    "mode": "test"
  },
  "split": {
    "source": "# Work in cents so the shares always add up.\npub fn tip(bill, percent) = (bill * percent + 50) / 100\n\npub fn share(bill, percent, people, seat):\n    total = bill + tip(bill, percent)\n    each = total / people\n    if seat < total % people:\n        return each + 1\n    return each\n\ntest \"three people share ten dollars\":\n    assert share(1000, 0, 3, 0) == 334\n    assert share(1000, 0, 3, 2) == 333\n\ntest \"tip rounds half a cent up\":\n    assert tip(105, 10) == 11",
    "mode": "test"
  },
  "repeat": {
    "source": "input name\ninput times = 1\ninput loud = false\n\nfor i in range(times):\n    if loud:\n        print upper(name)\n    else:\n        print name",
    "mode": "run",
    "args": [
      "Ada",
      "--times",
      "2",
      "--loud"
    ]
  },
  "hello": {
    "source": "print \"Hello, world!\"",
    "mode": "run"
  },
  "double": {
    "source": "fn double(n) = n * 2\n\nfor n in [1, 2, 3]:\n    print n, \"doubled is\", double(n)",
    "mode": "run"
  },
  "greet": {
    "source": "fn greet(name):\n    print \"Hello, \" + name + \"!\"\n\ngreet(\"Ada\")\ngreet(\"Sam\")",
    "mode": "run"
  },
  "calculator": {
    "source": "# Evaluate arithmetic, one expression per argument.\n#   yavr calculator.yavr \"2 * (3 + 4)\" \"1 / 0\"\nenum Token { Number(Decimal), Symbol(Text) }\nenum Expr { Value(Decimal), Negate(Expr), Binary(Text, Expr, Expr) }\nrecord Parsed { expr: Expr, next: Int }\n\nfn is_digit(c: Text) -> Bool = c >= \"0\" and c <= \"9\" and len(c) == 1\n\nfn tokens(source: Text) -> Result<List<Token>, Text>:\n    var out: List<Token> = []\n    number = \"\"\n    # The final space ends a number at the end of the source.\n    for c in chars(source + \" \"):\n        if is_digit(c) or c == \".\":\n            number += c\n            continue\n        if number != \"\":\n            match parse_decimal(number) {\n                Some(value) => { out = out.append(Token.Number(value)) },\n                None => { return Err(\"Cannot read the number \" + number) }\n            }\n            number = \"\"\n        if contains(\"+-*/()\", c):\n            out = out.append(Token.Symbol(c))\n        else if c != \" \":\n            return Err(\"Unexpected \" + c)\n    return Ok(out)\n\nfn symbol(items: List<Token>, i: Int) -> Text:\n    match items.get(i, Token.Symbol(\"\")) {\n        Token.Symbol(text) => { return text },\n        _ => { return \"\" }\n    }\n\nfn sum_of(items: List<Token>, start: Int) -> Result<Parsed, Text>:\n    left = product(items, start)?\n    while symbol(items, left.next) == \"+\" or symbol(items, left.next) == \"-\":\n        right = product(items, left.next + 1)?\n        left = Parsed(expr: Expr.Binary(symbol(items, left.next), left.expr, right.expr), next: right.next)\n    return Ok(left)\n\nfn product(items: List<Token>, start: Int) -> Result<Parsed, Text>:\n    left = factor(items, start)?\n    while symbol(items, left.next) == \"*\" or symbol(items, left.next) == \"/\":\n        right = factor(items, left.next + 1)?\n        left = Parsed(expr: Expr.Binary(symbol(items, left.next), left.expr, right.expr), next: right.next)\n    return Ok(left)\n\nfn factor(items: List<Token>, start: Int) -> Result<Parsed, Text>:\n    match items.get(start) {\n        Some(token) => {\n            match token {\n                Token.Number(value) => { return Ok(Parsed(expr: Expr.Value(value), next: start + 1)) },\n                Token.Symbol(text) => {\n                    if text == \"-\":\n                        inner = factor(items, start + 1)?\n                        return Ok(Parsed(expr: Expr.Negate(inner.expr), next: inner.next))\n                    if text == \"(\":\n                        inner = sum_of(items, start + 1)?\n                        if symbol(items, inner.next) != \")\":\n                            return Err(\"Missing )\")\n                        return Ok(Parsed(expr: inner.expr, next: inner.next + 1))\n                    return Err(\"Unexpected \" + text)\n                }\n            }\n        },\n        None => { return Err(\"Expected a number\") }\n    }\n\nfn parse(source: Text) -> Result<Expr, Text>:\n    items = tokens(source)?\n    parsed = sum_of(items, 0)?\n    if parsed.next < len(items):\n        match items.get(parsed.next, Token.Symbol(\"\")) {\n            Token.Symbol(text) => { return Err(\"Unexpected \" + text) },\n            Token.Number(value) => { return Err(\"Unexpected \" + str(value)) }\n        }\n    return Ok(parsed.expr)\n\nfn evaluate(expr: Expr) -> Result<Decimal, Text>:\n    match expr {\n        Expr.Value(value) => { return Ok(value) },\n        Expr.Negate(inner) => { return Ok(-evaluate(inner)?) },\n        Expr.Binary(op, a, b) => {\n            left = evaluate(a)?\n            right = evaluate(b)?\n            if op == \"+\":\n                return Ok(left + right)\n            if op == \"-\":\n                return Ok(left - right)\n            if op == \"*\":\n                return Ok(left * right)\n            if right == 0.0:\n                return Err(\"Division by zero\")\n            return Ok(left / right)\n        }\n    }\n\nfn calculate(source: Text) -> Result<Decimal, Text> = evaluate(parse(source)?)\n\nsources = args()\nif len(sources) == 0:\n    sources = [\"2 * (3 + 4)\", \"-1.5 - -2\", \"10 / 4 / 5\", \"7 / (2 - 2)\", \"2 * (3\", \"2 $ 3\"]\nfor source in sources:\n    match calculate(source) {\n        Ok(value) => { print source, \"=\", value },\n        Err(problem) => { print source, \"->\", problem }\n    }\n\ntest \"precedence and grouping\":\n    assert calculate(\"2 + 3 * 4\") == Ok(14.0)\n    assert calculate(\"(2 + 3) * 4\") == Ok(20.0)\n    assert calculate(\"8 - 3 - 2\") == Ok(3.0)\n\ntest \"the tree keeps its shape\":\n    assert parse(\"-1 + 2\") == Ok(Expr.Binary(\"+\", Expr.Negate(Expr.Value(1.0)), Expr.Value(2.0)))\n\ntest \"errors\":\n    assert calculate(\"1 / 0\") == Err(\"Division by zero\")\n    assert calculate(\"1 2\") == Err(\"Unexpected 2.0\")\n    assert calculate(\"\") == Err(\"Expected a number\")",
    "mode": "run"
  },
  "logs": {
    "source": "# Summarize a web server log from standard input or a file.\n#   yavr logs.yavr < access.log\n#   yavr logs.yavr access.log\n# Each line has an address, a method, a path, a status and a time in ms.\nrecord Hit { path: Text, status: Int, ms: Int }\nrecord Summary { hits: List<Hit>, skipped: Int }\n\nfn read_hit(line: Text) -> Option<Hit>:\n    parts = words(line)\n    if len(parts) != 5:\n        return None\n    match parse_int(parts.get(3, \"\")) {\n        Some(status) => {\n            match parse_int(parts.get(4, \"\")) {\n                Some(ms) => { return Some(Hit(path: parts.get(2, \"\"), status: status, ms: ms)) },\n                None => { return None }\n            }\n        },\n        None => { return None }\n    }\n\nfn read_hits(rows: List<Text>) -> Summary:\n    var hits: List<Hit> = []\n    skipped = 0\n    for row in rows:\n        match read_hit(row) {\n            Some(hit) => { hits = hits.append(hit) },\n            None => { skipped += 1 }\n        }\n    return Summary(hits: hits, skipped: skipped)\n\nfn count_by<T>(items: List<T>, name: fn(T) -> Text) -> Map<Text, Int>:\n    var counts: Map<Text, Int> = {}\n    for item in items:\n        key = name(item)\n        counts = counts.set(key, counts.get(key, 0) + 1)\n    return counts\n\nfn filter<T>(items: List<T>, keep: fn(T) -> Bool) -> List<T>:\n    var out: List<T> = []\n    for item in items:\n        if keep(item):\n            out = out.append(item)\n    return out\n\nrecord Count { name: Text, n: Int }\n\n# Most frequent first. Equal counts are in alphabetical order.\nfn top(counts: Map<Text, Int>, limit: Int) -> List<Count>:\n    var rows: List<Count> = []\n    for name in sort(keys(counts)):\n        rows = rows.append(Count(name: name, n: counts.get(name, 0)))\n    return sort_by(rows, fn(row) = -row.n).slice(0, limit)\n\n# The smallest time that covers the given percentage of requests.\nfn percentile(hits: List<Hit>, percent: Int) -> Option<Int>:\n    ordered = sort_by(hits, fn(hit) = hit.ms)\n    match ordered.get((len(hits) * percent + 99) / 100 - 1) {\n        Some(hit) => { return Some(hit.ms) },\n        None => { return None }\n    }\n\nvar rows: List<Text> = []\nif arg(0) == \"\":\n    rows = lines()\nelse:\n    match read_file(arg(0)) {\n        Ok(text) => { rows = filter(split(text, \"\\n\"), fn(row) = row != \"\") },\n        Err(problem) => { print problem }\n    }\nlog = read_hits(rows)\nslow = 500\nprint len(log.hits), \"requests,\", log.skipped, \"lines skipped\"\nfor row in top(count_by(log.hits, fn(hit) = hit.path), 3):\n    print \" \", row.n, row.name\nprint len(filter(log.hits, fn(hit) = hit.status >= 500)), \"server errors\"\nprint len(filter(log.hits, fn(hit) = hit.ms > slow)), \"slower than\", slow, \"ms\"\nmatch percentile(log.hits, 95) {\n    Some(ms) => { print \"95% within\", ms, \"ms\" },\n    None => {}\n}\n\ntest \"a malformed line is skipped\":\n    log = read_hits([\"1.1.1.1 GET / 200 12\", \"nonsense\", \"1.1.1.1 GET / abc 12\"])\n    assert log == Summary(hits: [Hit(path: \"/\", status: 200, ms: 12)], skipped: 2)\n\ntest \"ties are alphabetical\":\n    counts = count_by([\"b\", \"a\", \"c\", \"c\"], fn(s) = s)\n    assert top(counts, 2) == [Count(name: \"c\", n: 2), Count(name: \"a\", n: 1)]\n\ntest \"percentiles\":\n    assert percentile([], 95) == None\n    var hits: List<Hit> = []\n    for i in range(20):\n        hits = hits.append(Hit(path: \"/\", status: 200, ms: 20 - i))\n    assert percentile(hits, 95) == Some(19)\n    assert percentile(hits, 50) == Some(10)",
    "mode": "run",
    "input": "10.0.0.1 GET / 200 12\n10.0.0.2 GET /tea 500 900\nnot a request\n10.0.0.1 GET /tea 200 30\n10.0.0.1 GET /cake 404 5\n"
  },
  "adventure": {
    "source": "# A small text adventure. Bring the lamp to the cellar to find the way out.\n# Type a direction, take, look or quit.\nenum Direction { North, South, Up, Down }\nenum Command { Go(Direction), Take, Look, Quit, Unknown(Text) }\nenum Status { Playing, Won, Left }\nrecord Exit { to: Direction, room: Text }\nrecord Room { about: Text, exits: List<Exit> }\nrecord Game { room: Text, items: Map<Text, Text>, bag: List<Text>, status: Status }\nrecord Turn { game: Game, reply: Text }\n\nfn world() -> Map<Text, Room>:\n    return {\n        \"hall\": Room(about: \"A cold hall. Stairs lead up and down.\", exits: [\n            Exit(to: Direction.Up, room: \"attic\"),\n            Exit(to: Direction.Down, room: \"cellar\"),\n            Exit(to: Direction.North, room: \"kitchen\")\n        ]),\n        \"attic\": Room(about: \"A dusty attic.\", exits: [Exit(to: Direction.Down, room: \"hall\")]),\n        \"kitchen\": Room(about: \"An empty kitchen.\", exits: [Exit(to: Direction.South, room: \"hall\")]),\n        \"cellar\": Room(about: \"It is dark here.\", exits: [Exit(to: Direction.Up, room: \"hall\")])\n    }\n\nfn start() -> Game = Game(room: \"hall\", items: {\"attic\": \"lamp\", \"kitchen\": \"spoon\"}, bag: [], status: Status.Playing)\n\nfn read_command(line: Text) -> Command:\n    word = lower(trim(line))\n    commands = {\n        \"north\": Command.Go(Direction.North),\n        \"south\": Command.Go(Direction.South),\n        \"up\": Command.Go(Direction.Up),\n        \"down\": Command.Go(Direction.Down),\n        \"take\": Command.Take,\n        \"look\": Command.Look,\n        \"quit\": Command.Quit\n    }\n    return commands.get(word, Command.Unknown(word))\n\nfn has(items: List<Text>, wanted: Text) -> Bool:\n    for item in items:\n        if item == wanted:\n            return true\n    return false\n\nfn describe(game: Game) -> Text:\n    about = \"Nowhere.\"\n    match world().get(game.room) {\n        Some(room) => { about = room.about },\n        None => {}\n    }\n    match game.items.get(game.room) {\n        Some(item) => { return about + \" There is a \" + item + \".\" },\n        None => { return about }\n    }\n\nfn move(game: Game, direction: Direction) -> Turn:\n    match world().get(game.room) {\n        Some(room) => {\n            for exit in room.exits:\n                if exit.to == direction:\n                    moved = Game(room: exit.room, items: game.items, bag: game.bag, status: game.status)\n                    if exit.room == \"cellar\" and has(game.bag, \"lamp\"):\n                        won = Game(room: exit.room, items: game.items, bag: game.bag, status: Status.Won)\n                        return Turn(game: won, reply: \"The lamp shows a door. You are out!\")\n                    return Turn(game: moved, reply: describe(moved))\n        },\n        None => {}\n    }\n    return Turn(game: game, reply: \"You cannot go that way.\")\n\nfn play(game: Game, command: Command) -> Turn:\n    match command {\n        Command.Go(direction) => { return move(game, direction) },\n        Command.Take => {\n            match game.items.get(game.room) {\n                Some(item) => {\n                    taken = Game(room: game.room, items: game.items.remove(game.room), bag: game.bag.append(item), status: game.status)\n                    return Turn(game: taken, reply: \"You take the \" + item + \".\")\n                },\n                None => { return Turn(game: game, reply: \"There is nothing to take.\") }\n            }\n        },\n        Command.Look => { return Turn(game: game, reply: describe(game)) },\n        Command.Quit => {\n            left = Game(room: game.room, items: game.items, bag: game.bag, status: Status.Left)\n            return Turn(game: left, reply: \"Goodbye.\")\n        },\n        Command.Unknown(word) => { return Turn(game: game, reply: \"I do not know how to \" + word + \".\") }\n    }\n\ngame = start()\nprint describe(game)\nwhile game.status == Status.Playing:\n    match read_line() {\n        Some(line) => {\n            turn = play(game, read_command(line))\n            game = turn.game\n            print turn.reply\n        },\n        None => { break }\n    }\n\nfn replay(commands: List<Text>) -> Game:\n    game = start()\n    for command in commands:\n        game = play(game, read_command(command)).game\n    return game\n\ntest \"the lamp opens the way out\":\n    assert replay([\"up\", \"take\", \"down\", \"Down\"]).status == Status.Won\n    assert replay([\"down\"]).status == Status.Playing\n\ntest \"an item can be taken once\":\n    assert replay([\"north\", \"take\", \"take\"]).bag == [\"spoon\"]\n\ntest \"walls\":\n    assert replay([\"south\"]) == start()",
    "mode": "run",
    "input": "up\ntake\ndown\ndown\n"
  },
  "measurements": {
    "source": "# Read a JSON array and write the number and sum of the measurements.\nfn summarize(text: Text) -> Result<Json, JsonError>:\n    data = parse_json(text)?\n    match json_items(data) {\n        Some(items) => {\n            total = 0f\n            for item in items:\n                match json_as_float(item) {\n                    Some(n) => { total += n },\n                    None => { return Err(JsonError(line: 0, column: 0, message: \"Expected a finite measurement\")) }\n                }\n            return Ok(json_object({\"count\": json_number(len(items)), \"total\": json_number(total)}))\n        },\n        None => { return Err(JsonError(line: 0, column: 0, message: \"Expected an array\")) }\n    }\n\nsource = \"[12.5, 7, 2.25]\"\nif arg(0) == \"stdin\":\n    source = join(lines(), \"\\n\")\nmatch summarize(source) {\n    Ok(summary) => { print format_json(summary) },\n    Err(problem) => { print problem }\n}\n\ntest \"summary\":\n    assert summarize(\"[12.5, 7, 2.25]\") == parse_json('{\"count\":3,\"total\":21.75}')\n    assert summarize(\"[]\") == parse_json('{\"count\":0,\"total\":0}')\n\ntest \"first invalid token\":\n    assert summarize(\"[1,\\n  2,]\") == Err(JsonError(line: 2, column: 5, message: \"Expected a JSON value\"))",
    "args": [],
    "mode": "run"
  },
  "readings": {
    "source": "# Sum a reading per line. Keep the original text on failure.\nrecord InvalidLine { number: Int, text: Text }\n\nfn reading(text: Text, line: Int) -> Result<Int, InvalidLine>:\n    match parse_int(text) {\n        Some(value) => { return Ok(value) },\n        None => { return Err(InvalidLine(number: line, text: text)) }\n    }\n\nfn total(rows: List<Text>) -> Result<Int, InvalidLine>:\n    sum = 0\n    line = 0\n    for row in rows:\n        line += 1\n        sum += reading(row, line)?\n    return Ok(sum)\n\nfn report(rows: List<Text>) -> Result<Text, InvalidLine>:\n    return Ok(\"Total \" + str(total(rows)?))\n\nif arg(0) == \"stdin\":\n    print report(lines())\nelse:\n    print report([\"10\", \"12\", \"20\"])\n    print report([\"10\", \"skip\", \"bad\"])\n\ntest \"valid readings\":\n    assert report([\"10\", \"12\", \"20\"]) == Ok(\"Total 42\")\n    assert report([]) == Ok(\"Total 0\")\n\ntest \"first bad line\":\n    assert report([\"10\", \"skip\", \"bad\"]) == Err(InvalidLine(number: 2, text: \"skip\"))",
    "args": [],
    "mode": "run"
  },
  "first": {
    "source": "# One function works for integers, text and records.\nrecord Book { title: Text }\n\nfn first<T>(items: List<T>) -> Option<T> = items.get(0)\n\nprint first([42, 7])\nprint first([\"tea\", \"coffee\"])\nprint first([Book(title: \"Dune\")])\nlet empty: Option<Int> = first([])\nprint empty\n\ntest \"keep the first value\":\n    assert first([42, 7]) == Some(42)\n    assert first([\"tea\", \"coffee\"]) == Some(\"tea\")\n    assert first([Book(title: \"Dune\")]) == Some(Book(title: \"Dune\"))\n\ntest \"empty list\":\n    let result: Option<Text> = first([])\n    assert result == None",
    "mode": "run"
  },
  "measure": {
    "source": "# Find the diagonal of a rectangular panel, in metres.\nfn diagonal(width, height) = sqrt(width * width + height * height)\n\nwidth = 1.2f\nheight = 8e-1f\nprint \"Diagonal\", format_float(diagonal(width, height), 3), \"m\"\n\ntest \"three by four\":\n    assert diagonal(3f, 4f) == 5f\n\ntest \"round the measurement for display\":\n    assert format_float(diagonal(1.2f, 0.8f), 3) == \"1.442\"",
    "mode": "run"
  },
  "prices": {
    "source": "# Split a bill after rounding a 10% service charge to cents.\nfn service(price) = round(price * 0.10, 2)\nfn share(price, guests) = (price + service(price)) / decimal(guests)\n\nbill = 10.05\nprint \"Service\", format_decimal(service(bill), 2)\nprint \"Each\", format_decimal(share(bill, 2), 2)\n\ntest \"half cents round away from zero\":\n    assert service(10.05) == 1.01\n    assert service(-10.05) == -1.01\n\ntest \"two guests\":\n    assert share(10.05, 2) == 5.53",
    "mode": "run"
  },
  "frequency": {
    "source": "fn frequencies(text):\n    var counts: Map<Text, Int> = {}\n    for word in words(text):\n        match counts.get(word) {\n            Some(n) => { counts = counts.set(word, n + 1) },\n            None => { counts = counts.set(word, 1) }\n        }\n    return counts\n\ntotals = frequencies(arg(0, \"tea café tea चाय café tea\"))\nfor key in totals:\n    match totals.get(key) {\n        Some(n) => { print key, n },\n        None => { continue }\n    }\n\ntest \"count repeated words\":\n    assert frequencies(\"tea café tea\") == {\"tea\": 2, \"café\": 1}\n    assert frequencies(\"\").get(\"tea\") == None",
    "mode": "run"
  },
  "receipt": {
    "source": "record Item {\n    name: Text,\n    price: Int,\n    count: Int\n}\n\nfn subtotal(item) = item.price * item.count\n\ncart = [\n    Item(name: \"Tea\", price: 25, count: 2),\n    Item(name: \"Toast\", price: 30, count: 1)\n]\n\ntotal = 0\nfor item in cart:\n    print item.name, subtotal(item)\n    total += subtotal(item)\nprint \"Total\", total\n\ntest \"two teas\":\n    order = Item(name: \"Tea\",\n                 price: 25, count: 2)\n    assert subtotal(order) == 50",
    "mode": "run"
  },
  "cart": {
    "source": "prices = [12, 5, 8]\nprint \"Items\", len(prices)\nprint \"Total\", sum(prices)",
    "mode": "run"
  },
  "light": {
    "source": "hour = 14\n\nif hour >= 6 and hour < 18:\n    print \"Day\"\nelse:\n    print \"Night\"",
    "mode": "run"
  },
  "total": {
    "source": "fn total(values):\n    result = 0\n    for value in values:\n        result += value\n    return result\n\nprint total([10, 20, 30])\n\ntest \"sum\":\n    assert total([]) == 0\n    assert total([1, 2, 3]) == 6",
    "mode": "run"
  },
  "pages": {
    "source": "fn pages(items) = (items + 9) / 10\n\nprint pages(23)\n\ntest \"full page\":\n    assert pages(10) == 1\n\ntest \"next page\":\n    assert pages(11) == 2",
    "mode": "run"
  },
  "theme": {
    "source": "enum Theme { Light, Dark }\n\ntheme = Theme.Dark\nmatch theme {\n    Theme.Light => { print \"Sun\" },\n    Theme.Dark => { print \"Moon\" }\n}",
    "mode": "run"
  },
  "option": {
    "source": "fn first(items: List<Text>):\n    match items.get(0) {\n        Some(item) => { return item },\n        None => { return \"Empty\" }\n    }\n\nprint first([\"apple\", \"pear\"])\nprint first([])\n\ntest \"empty list\":\n    assert first([]) == \"Empty\"",
    "mode": "run"
  },
  "compass": {
    "source": "enum Direction { North, East, South, West }\n\nfn direction(degrees: Int) -> Result<Direction, Text>:\n    if degrees == 0:\n        return Ok(Direction.North)\n    if degrees == 90:\n        return Ok(Direction.East)\n    if degrees == 180:\n        return Ok(Direction.South)\n    if degrees == 270:\n        return Ok(Direction.West)\n    return Err(\"Unknown heading\")\n\nfn describe(degrees):\n    match direction(degrees) {\n        Ok(d) => {\n            match d {\n                Direction.North => { return \"N\" },\n                Direction.East => { return \"E\" },\n                Direction.South => { return \"S\" },\n                Direction.West => { return \"W\" }\n            }\n        },\n        Err(reason) => { return reason }\n    }\n\nprint describe(90)\n\ntest \"compass\":\n    assert describe(0) == \"N\"\n    assert describe(90) == \"E\"\n    assert describe(180) == \"S\"\n    assert describe(270) == \"W\"\n    assert describe(45) == \"Unknown heading\"",
    "mode": "run"
  },
  "welcome": {
    "source": "from greetings import greet\n\nprint greet(arg(0, \"world\"))",
    "modules": {
      "greetings.yavr": "pub fn greet(name) = \"Hello, \" + name + \"!\"\n\ntest \"greeting\":\n    assert greet(\"Ada\") == \"Hello, Ada!\""
    },
    "args": [
      "Ada"
    ],
    "mode": "run"
  },
  "numbers": {
    "source": "total = 0\nfor value in args():\n    total += int(value)\n\nprint \"Total\", total",
    "args": [
      "10",
      "12",
      "20"
    ],
    "mode": "run"
  },
  "lines": {
    "source": "count = 0\nfor line in lines():\n    if line != \"\":\n        count += 1\n        print str(count) + \". \" + line",
    "input": "red\n\nblue\ngreen\n",
    "mode": "run"
  },
  "slug": {
    "source": "fn slug(title) = join(words(lower(title)), \"-\")\n\nprint slug(\"  A Walk   by the Sea  \")\n\ntest \"extra spaces\":\n    assert slug(\"Hello   World\") == \"hello-world\"",
    "mode": "run"
  },
  "playlist": {
    "source": "titles = \"Rain | Dawn | Stars\"\n\nfor title in split(titles, \"|\"):\n    print upper(trim(title))",
    "mode": "run"
  },
  "filter": {
    "source": "for line in lines():\n    text = trim(line)\n    if text == \"stop\":\n        break\n    if text == \"\" or starts_with(text, \"#\"):\n        continue\n    print text",
    "mode": "run",
    "input": "  Rain  \n# ideas\n\nDawn\nstop\nStars"
  },
  "parse": {
    "source": "total = 0\n\nfor text in [\"10\", \"skip\", \"32\"]:\n    match parse_int(text) {\n        Some(number) => { total += number },\n        None => { continue }\n    }\n\nprint total",
    "mode": "run"
  },
  "countdown": {
    "source": "n = 3\nwhile n > 0:\n    print n\n    n -= 1\n\nprint \"Go!\"",
    "mode": "run"
  }
};
