import test from "node:test";
import assert from "node:assert/strict";
import { execute, prepare } from "./docs/yavr.mjs";
import { emitWasm } from "./docs/wasm.mjs";
import { both, compiled } from "./runner-helpers.mjs";

test("cases carry values, compare by content and match with a default", (t) =>
  both(
    t,
    `enum Shape { Circle(Float), Rect(Int, Int), Named(Text, List<Shape>), Empty }
fn area(s: Shape) -> Text:
    match s {
        Shape.Rect(w, h) => { return str(w * h) },
        Shape.Named(name, _) => { return name },
        _ => { return "?" }
    }
shapes = [Shape.Rect(2, 3), Shape.Circle(1.5f), Shape.Empty, Shape.Named("all", [Shape.Empty, Shape.Rect(1, 1)])]
for s in shapes:
    print s, area(s)
print shapes.get(3) == Some(Shape.Named("all", [Shape.Empty, Shape.Rect(1, 1)])), Shape.Rect(1, 2) == Shape.Rect(2, 1)`,
    `Shape.Rect(2, 3) 6
Shape.Circle(1.5) ?
Shape.Empty ?
Shape.Named(all, [Shape.Empty, Shape.Rect(1, 1)]) all
true false
`,
  ));
test("types can refer to themselves through cases, lists and maps", (t) =>
  both(
    t,
    `enum Tree { Leaf, Node(Tree, Int, Tree) }
record Folder { name: Text, inside: Map<Text, Folder>, tags: List<Folder> }
fn insert(tree: Tree, n: Int) -> Tree:
    match tree {
        Tree.Leaf => { return Tree.Node(Tree.Leaf, n, Tree.Leaf) },
        Tree.Node(a, m, b) => {
            if n < m:
                return Tree.Node(insert(a, n), m, b)
            return Tree.Node(a, m, insert(b, n))
        }
    }
fn total(tree: Tree) -> Int:
    match tree {
        Tree.Leaf => { return 0 },
        Tree.Node(a, n, b) => { return total(a) + n + total(b) }
    }
tree = Tree.Leaf
for n in [5, 2, 8, 1]:
    tree = insert(tree, n)
print tree, total(tree)
docs = Folder(name: "docs", inside: {}, tags: [])
root = Folder(name: "root", inside: {"docs": docs}, tags: [docs])
print root, root == root, docs == root`,
    `Tree.Node(Tree.Node(Tree.Node(Tree.Leaf, 1, Tree.Leaf), 2, Tree.Leaf), 5, Tree.Node(Tree.Leaf, 8, Tree.Leaf)) 16
Folder(name: root, inside: {docs: Folder(name: docs, inside: {}, tags: [])}, tags: [Folder(name: docs, inside: {}, tags: [])]) true false
`,
  ));
test("an imported enum keeps its cases and payload types", (t) => {
  const project = {
    source:
      "from shapes import Shape as S, unit\nmatch unit() {\n    S.Box(n) => { print n },\n    S.None_ => { print 0 }\n}\nprint S.Box(2), S.Box(1) == unit()",
    modules: {
      "shapes.yavr":
        "pub enum Shape { Box(Int), None_ }\npub fn unit() -> Shape = Shape.Box(1)",
    },
  };
  assert.equal(execute(project), "1\nShape.Box(2) true\n");
  assert.equal(compiled(t, project), "1\nShape.Box(2) true\n");
});
test("a very deep value can be built, collected and released", (t) => {
  // The chain is far longer than any stack could hold.
  const source = `enum Chain { End, Link(Int, Chain) }
chain = Chain.End
for i in range(1000000):
    chain = Chain.Link(i, chain)
steps = 0
going = true
while going:
    match chain {
        Chain.Link(_, rest) => {
            steps += 1
            chain = rest
        },
        Chain.End => { going = false }
    }
print steps`;
  assert.equal(compiled(t, source), "1000000\n");
});
test("inspection lists payload types only for enums that have them", () => {
  const { files } = prepare(
    "enum A { X(Int, List<A>), Y }\nenum B { Z }",
  ).inspect();
  const [a, b] = files[0].enums;
  assert.deepEqual(a.cases, ["X", "Y"]);
  assert.deepEqual(a.payloads, [["Int", "List<A>"], []]);
  assert.ok(!("payloads" in b));
});
for (const [name, source, message, code = "E104"] of [
  ["missing payload", "enum A { X(Int) }\nprint A.X", /carries 1 value/],
  ["extra payload", "enum A { X }\nprint A.X(1)", /carries no value/],
  ["payload type", 'enum A { X(Int) }\nprint A.X("a")', /Expected Int/, "E102"],
  [
    "pattern arity",
    "enum A { X(Int, Int) }\nmatch A.X(1, 2) {\n    A.X(a) => {}\n}",
    /Invalid pattern/,
  ],
  [
    "default must be last",
    "enum A { X, Y }\nmatch A.X {\n    _ => {},\n    A.X => {}\n}",
    /Put the _ case last/,
  ],
  [
    "needless default",
    "enum A { X }\nmatch A.X {\n    A.X => {},\n    _ => {}\n}",
    /already covered/,
  ],
  ["unknown payload type", "enum A { X(Wrong) }", /Unknown type/, "E102"],
  [
    "recursive record by value",
    "record A { next: Option<A> }",
    /through a list, a map or an enum case/,
    "E102",
  ],
])
  test(name, () => assert.throws(() => prepare(source), { code, message }));
test("portable exports reject cases with values", () =>
  assert.throws(
    () =>
      emitWasm(
        "enum A { X(Int) }\npub fn f(n: Int) -> Bool = A.X(n) == A.X(1)",
      ),
    { code: "E202" },
  ));
