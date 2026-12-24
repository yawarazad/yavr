import { examples } from "./examples.mjs?v=alpha24";
import { emitWasm } from "./wasm.mjs?v=alpha24";

const el = (id) => document.getElementById(id);
const tiles = el("mini-board");
try {
  const {
    instance: { exports: game },
  } = await WebAssembly.instantiate(emitWasm(examples.signal.source));
  let level = 1,
    board,
    moves;
  function draw() {
    const won = Boolean(game.won(board));
    el("goal").textContent = won ? "All nine lit!" : "Light all nine.";
    el("hint").textContent = won
      ? "Solved in " + moves + (moves === 1 ? " move." : " moves.")
      : "Tap a tile to flip it and its neighbours." +
        (level === 1 && !moves ? " Try the centre first." : "");
    el("advance").hidden = !won;
    el("advance").textContent = level === 9 ? "Play again →" : "Next level →";
    el("round").textContent = String(level).padStart(2, "0");
    Array.from(tiles.children).forEach((tile, i) => {
      tile.setAttribute("aria-pressed", Boolean(game.lit(board, BigInt(i))));
      tile.setAttribute("aria-disabled", won);
    });
  }
  function start() {
    moves = 0;
    board = game.start(BigInt(level));
    draw();
  }
  for (let i = 0; i < 9; i++) {
    const tile = document.createElement("button");
    tile.setAttribute("aria-label", "Lamp " + (i + 1));
    tile.onclick = () => {
      if (game.won(board)) return;
      board = game.tap(board, BigInt(i));
      moves++;
      draw();
    };
    tiles.append(tile);
  }
  el("advance").onclick = () => {
    level = (level % 9) + 1;
    start();
    tiles.firstChild.focus();
  };
  el("redo").onclick = start;
  start();
} catch {
  el("goal").textContent = "Signal needs WebAssembly.";
  el("hint").textContent =
    "Open the example in the playground to read its source.";
  el("redo").hidden = true;
}
