// Modules that come with YAVR, written in YAVR. A project's own file or
// package with the same name is used instead.
export const library = new Map([
  [
    "ui",
    `# What an app shows. Each control carries a name of your choice, and
# update receives that name when somebody uses the control.
pub enum View {
    Title(Text),
    Note(Text),
    Status(Text),
    Button(Text, Text),
    Field(Text, Text, Text),
    Check(Text, Text, Bool),
    Toggle(Text, Text, Bool),
    Row(List<View>),
    Column(List<View>),
    Items(List<View>),
    Grid(Int, List<View>),
    Form(Text, List<View>),
    Drawing(Text, Text, Int, Int, List<Shape>),
    Keys(Text, Text),
    Clock(Text, Int),
    Sound(Int, Int, Int)
}
# Shapes are drawn in order, so later ones cover earlier ones. Distances are
# whole units of the drawing, and colours are written as in CSS.
pub enum Shape {
    Box(Int, Int, Int, Int, Text),
    Circle(Int, Int, Int, Text),
    Line(Int, Int, Int, Int, Int, Text),
    Label(Text, Int, Int, Int, Text)
}
# The name of the control. A field sends its text as the value, and a checkbox
# sends true or false.
pub record Event { name: Text, value: Text }
# Where somebody pointed in a drawing. The kind is press, move or release.
pub record Point { kind: Text, x: Int, y: Int }
pub fn point(event: Event) -> Point:
    parts = words(event.value)
    return Point(kind: parts.get(0, ""), x: whole(parts.get(1, "")), y: whole(parts.get(2, "")))
# The milliseconds since the clock last reported.
pub fn elapsed(event: Event) -> Int = whole(event.value)
fn whole(text: Text) -> Int:
    match parse_int(text) {
        Some(n) => { return n },
        None => { return 0 }
    }
`,
  ],
]);
