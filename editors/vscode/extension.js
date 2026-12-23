// Connects VS Code to `yavr lsp`. It has no dependencies.
const vscode = require("vscode");
const { spawn } = require("node:child_process");

let client;
function start() {
  const program = vscode.workspace.getConfiguration("yavr").get("path");
  const child = spawn(program, ["lsp"], { stdio: ["pipe", "pipe", "pipe"] });
  const waiting = new Map();
  const problems = vscode.languages.createDiagnosticCollection("yavr");
  const log = vscode.window.createOutputChannel("YAVR");
  let data = Buffer.alloc(0),
    next = 1,
    running = true;
  const send = (message) => {
    if (!running) return;
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }));
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
  };
  const request = (method, params) =>
    new Promise((done) => {
      if (!running) return done(null);
      const id = next++;
      waiting.set(id, done);
      send({ id, method, params });
    });
  const ended = (message) => {
    if (!running) return;
    running = false;
    for (const done of waiting.values()) done(null);
    waiting.clear();
    problems.clear();
    if (message) vscode.window.showErrorMessage(message);
  };
  child.on("error", () =>
    ended(
      `Cannot start "${program}". Install YAVR, or set its location in Settings under YAVR: Path.`,
    ),
  );
  child.on("exit", (code) =>
    ended(
      code
        ? `The YAVR language server stopped. It needs YAVR Alpha 19 or later.`
        : "",
    ),
  );
  child.stdin.on("error", () => {});
  child.stderr.on("data", (text) => log.append(String(text)));
  child.stdout.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const head = data.indexOf("\r\n\r\n");
      if (head < 0) return;
      const size = Number(
        /content-length: *(\d+)/i.exec(data.subarray(0, head))[1],
      );
      if (data.length < head + 4 + size) return;
      const message = JSON.parse(data.subarray(head + 4, head + 4 + size));
      data = data.subarray(head + 4 + size);
      if (message.method === "textDocument/publishDiagnostics") {
        const { uri, diagnostics } = message.params;
        problems.set(vscode.Uri.parse(uri), diagnostics.map(problem));
      } else if (waiting.has(message.id)) {
        waiting.get(message.id)(message.result ?? null);
        waiting.delete(message.id);
      }
    }
  });
  const range = (r) =>
    new vscode.Range(
      r.start.line,
      r.start.character,
      r.end.line,
      r.end.character,
    );
  function problem(d) {
    const found = new vscode.Diagnostic(
      range(d.range),
      d.message,
      d.severity - 1,
    );
    found.code = d.code;
    found.source = "yavr";
    return found;
  }
  const ours = (document) =>
    document.languageId === "yavr" && document.uri.scheme === "file";
  // Encode an address the same way in both directions.
  const uri = (document) =>
    "file://" + document.uri.path.split("/").map(encodeURIComponent).join("/");
  const at = (document, position) => ({
    textDocument: { uri: uri(document) },
    position: { line: position.line, character: position.character },
  });
  const opened = (document) => {
    if (ours(document))
      send({
        method: "textDocument/didOpen",
        params: {
          textDocument: {
            uri: uri(document),
            languageId: "yavr",
            version: document.version,
            text: document.getText(),
          },
        },
      });
  };
  const files = { language: "yavr", scheme: "file" };
  const parts = [
    problems,
    log,
    vscode.workspace.onDidOpenTextDocument(opened),
    vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (ours(document))
        send({
          method: "textDocument/didChange",
          params: {
            textDocument: { uri: uri(document), version: document.version },
            contentChanges: [{ text: document.getText() }],
          },
        });
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      if (ours(document))
        send({
          method: "textDocument/didClose",
          params: { textDocument: { uri: uri(document) } },
        });
    }),
    vscode.languages.registerDocumentFormattingEditProvider(files, {
      async provideDocumentFormattingEdits(document) {
        const edits = await request("textDocument/formatting", {
          textDocument: { uri: uri(document) },
        });
        return (edits ?? []).map(
          (e) => new vscode.TextEdit(range(e.range), e.newText),
        );
      },
    }),
    vscode.languages.registerHoverProvider(files, {
      async provideHover(document, position) {
        const found = await request(
          "textDocument/hover",
          at(document, position),
        );
        return (
          found &&
          new vscode.Hover(
            new vscode.MarkdownString(found.contents.value),
            range(found.range),
          )
        );
      },
    }),
    vscode.languages.registerDefinitionProvider(files, {
      async provideDefinition(document, position) {
        const found = await request(
          "textDocument/definition",
          at(document, position),
        );
        return (
          found &&
          new vscode.Location(vscode.Uri.parse(found.uri), range(found.range))
        );
      },
    }),
    vscode.languages.registerCompletionItemProvider(
      files,
      {
        async provideCompletionItems(document, position) {
          const items = await request(
            "textDocument/completion",
            at(document, position),
          );
          return (items ?? []).map(({ label, kind, detail }) => {
            const item = new vscode.CompletionItem(label, kind - 1);
            item.detail = detail;
            return item;
          });
        },
      },
      ".",
    ),
    vscode.languages.registerDocumentSymbolProvider(files, {
      async provideDocumentSymbols(document) {
        const found = await request("textDocument/documentSymbol", {
          textDocument: { uri: uri(document) },
        });
        return (found ?? []).map(
          (s) =>
            new vscode.DocumentSymbol(
              s.name,
              "",
              s.kind - 1,
              range(s.range),
              range(s.selectionRange),
            ),
        );
      },
    }),
  ];
  send({ id: 0, method: "initialize", params: { capabilities: {} } });
  send({ method: "initialized", params: {} });
  vscode.workspace.textDocuments.forEach(opened);
  return {
    dispose() {
      send({ id: next++, method: "shutdown" });
      send({ method: "exit" });
      running = false;
      child.stdin.end();
      parts.forEach((part) => part.dispose());
    },
  };
}
exports.activate = (context) => {
  client = start();
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((change) => {
      if (!change.affectsConfiguration("yavr.path")) return;
      client.dispose();
      client = start();
    }),
    vscode.commands.registerCommand("yavr.run", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document?.languageId !== "yavr") return;
      await document.save();
      const program = vscode.workspace.getConfiguration("yavr").get("path");
      // Arguments go straight to the program, never through a shell.
      const task = new vscode.Task(
        { type: "process" },
        vscode.TaskScope.Workspace,
        "Run",
        "yavr",
        new vscode.ProcessExecution(program, [document.fileName]),
      );
      task.presentationOptions = { clear: true };
      vscode.tasks.executeTask(task);
    }),
  );
};
exports.deactivate = () => client?.dispose();
