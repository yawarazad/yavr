import { prepare } from "./docs/yavr.mjs?v=alpha22";
// Packages are plain copies of somebody's .yavr files. yavr.lock records where
// each came from and a checksum of every file, so a project builds offline and
// notices when a copy changes. Nothing here runs code from a package.
const lockName = "yavr.lock";
const validName = /^[a-z][a-z0-9_]{0,63}$/;
const validFile = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const kept = (name) =>
  validFile.test(name) &&
  (/^[A-Za-z_]\w*\.yavr$/.test(name) || /^LICEN[CS]E(\.txt|\.md)?$/.test(name));
const fail = (message) => {
  throw Object.assign(new Error(message), { code: "E108" });
};

// SHA-256 without a host dependency: the standalone CLI has no crypto module.
const primes = [];
for (let n = 2; primes.length < 64; n++)
  if (primes.every((p) => n % p)) primes.push(n);
// The first 32 fractional bits of a root, found with exact integers.
function rootBits(n, power) {
  const target = BigInt(n) << BigInt(32 * power);
  let low = 0n,
    high = 1n << 40n;
  while (high - low > 1n) {
    const middle = (low + high) >> 1n;
    if (middle ** BigInt(power) <= target) low = middle;
    else high = middle;
  }
  return Number(low & 0xffffffffn) | 0;
}
const constants = primes.map((p) => rootBits(p, 3));
const initial = primes.slice(0, 8).map((p) => rootBits(p, 2));
export function sha256(text) {
  const data = new TextEncoder().encode(text);
  const padded = new Uint8Array(((data.length + 72) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 128;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(data.length / 0x20000000));
  view.setUint32(padded.length - 4, (data.length << 3) >>> 0);
  const state = initial.slice(),
    w = new Int32Array(64);
  const turn = (x, n) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < padded.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getInt32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15],
        b = w[i - 2];
      w[i] =
        w[i - 16] +
        w[i - 7] +
        (turn(a, 7) ^ turn(a, 18) ^ (a >>> 3)) +
        (turn(b, 17) ^ turn(b, 19) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
      const x =
        (h +
          (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) +
          ((e & f) ^ (~e & g)) +
          constants[i] +
          w[i]) |
        0;
      const y =
        ((turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) +
          ((a & b) ^ (a & c) ^ (b & c))) |
        0;
      h = g;
      g = f;
      f = e;
      e = (d + x) | 0;
      d = c;
      c = b;
      b = a;
      a = (x + y) | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => (state[i] = (state[i] + v) | 0));
  }
  return state.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
}

const isGit = (source) => /^(https|ssh|file):\/\/|^git@/.test(source);
const known = (o, key) => Object.hasOwn(o, key);
function parseLock(text, where) {
  let lock;
  try {
    lock = JSON.parse(text);
  } catch {
    fail(where + " is not valid JSON");
  }
  const object = (x) => x && typeof x === "object" && !Array.isArray(x);
  if (!object(lock) || lock.version !== 1 || !object(lock.packages))
    fail(where + " needs a newer version of YAVR or is damaged");
  for (const [name, p] of Object.entries(lock.packages)) {
    const git = object(p) && typeof p.source === "string" && isGit(p.source);
    if (
      !validName.test(name) ||
      !object(p) ||
      typeof p.source !== "string" ||
      !p.source ||
      (git && !/^[0-9a-f]{40,64}$/.test(p.commit)) ||
      !object(p.needs) ||
      !Object.entries(p.needs).every(
        ([n, version]) => validName.test(n) && typeof version === "string",
      ) ||
      !object(p.files) ||
      !known(p.files, name + ".yavr") ||
      !Object.entries(p.files).every(
        ([file, sum]) => kept(file) && /^[0-9a-f]{64}$/.test(sum),
      )
    )
      fail(where + " has a damaged entry for " + name);
  }
  return lock.packages;
}
function normalize(path) {
  const parts = [];
  for (const part of path.split("/")) {
    if (part === "." || (!part && parts.length)) continue;
    if (part === ".." && parts.length && parts.at(-1) !== "..") {
      if (parts.at(-1) !== "") parts.pop();
    } else parts.push(part);
  }
  return parts.join("/") || ".";
}
const versionOf = (p) => p.commit ?? p.source;
const beside = (folder, path) =>
  path.startsWith("/") ? normalize(path) : normalize(folder + "/" + path);

// Reads imports for a project whose entry file sits in the given folder.
export function packageReader(host, prefix) {
  let lock;
  return (filename) => {
    const [, name, file] = filename.split("/");
    if (lock === undefined) {
      const text = host.readText(prefix + lockName);
      lock = typeof text === "string" ? parseLock(text, lockName) : null;
    }
    if (!lock || !known(lock, name) || !known(lock[name].files, file)) return;
    const text = host.readText(prefix + filename);
    if (typeof text !== "string")
      throw Error("Run yavr install to restore it.");
    if (sha256(text) !== lock[name].files[file])
      throw Error(
        "The file changed after it was added. Move your changes to its source, or delete the file and run yavr install.",
      );
    return text;
  };
}

export function managePackages(command, [source, ref], host) {
  const current = host.readText(lockName);
  if (current === null) fail(lockName + " is not UTF-8 text");
  const locked = current === undefined ? {} : parseLock(current, lockName);
  const pathOf = (name, file) => "packages/" + name + "/" + file;

  function fromGit(source, ref, commit) {
    if (
      !/^(https:\/\/|ssh:\/\/|file:\/\/\/|git@)[A-Za-z0-9][!-~]*$/.test(
        source.replace("file:///", "file:///a"),
      ) ||
      /^https:\/\/[^/]*@/.test(source)
    )
      fail("Use a git address such as https://github.com/name/package");
    if (ref !== undefined && !/^[A-Za-z0-9][\w./-]*$/.test(ref))
      fail("Use a tag, branch or commit such as v1.0");
    const dir = host.temporary();
    const git = (...args) => {
      const r = host.git(["--git-dir=" + dir, ...args]);
      if (!r) fail("Install git to add packages from an address");
      return r;
    };
    if (git("init", "-q", "--bare").code) fail("git could not start");
    const fetch = (what) =>
      git("fetch", "-q", "--depth", "1", "--no-tags", source, what).code === 0;
    if (!(commit && fetch(commit)) && !fetch(ref ?? "HEAD"))
      fail("Cannot fetch " + source + (ref ? " at " + ref : ""));
    const found = git("rev-parse", "FETCH_HEAD^{commit}").out?.trim();
    if (commit && found !== commit)
      fail(source + " no longer has the locked commit " + commit.slice(0, 12));
    // Read files straight from the commit. Links, hooks and submodules stay out.
    const files = new Map();
    for (const line of (git("ls-tree", "FETCH_HEAD").out ?? "").split("\n")) {
      const m = /^100(?:644|755) blob [0-9a-f]+\t(.+)$/.exec(line);
      if (!m || (!kept(m[1]) && m[1] !== lockName)) continue;
      const text = git("cat-file", "blob", "FETCH_HEAD:" + m[1]).out;
      if (typeof text !== "string") fail(m[1] + " is not UTF-8 text");
      files.set(m[1], text);
    }
    return { files, commit: found };
  }
  function fromFolder(source) {
    const names = host.list(source);
    if (!names) fail("Cannot open the folder " + source);
    const files = new Map();
    for (const name of names) {
      if (!kept(name) && name !== lockName) continue;
      const text = host.readText(source + "/" + name);
      if (typeof text !== "string")
        fail("Cannot read " + source + "/" + name + " as UTF-8 text");
      files.set(name, text);
    }
    return { files };
  }
  // Fetch one package. Its own lock file names the packages it needs.
  function fetch(name, source, ref, commit) {
    const { files, commit: found } = isGit(source)
      ? fromGit(source, ref, commit)
      : fromFolder(source);
    const own = files.get(lockName);
    files.delete(lockName);
    if (!files.has(name + ".yavr"))
      fail(
        `${source} has no ${name}.yavr. A package called ${name} starts at a file with that name.`,
      );
    const needs =
      own === undefined ? {} : parseLock(own, source + " " + lockName);
    const entry = { source };
    if (ref !== undefined && isGit(source)) entry.ref = ref;
    if (found) entry.commit = found;
    // Record the exact version: a commit, or a folder as this project sees it.
    entry.needs = {};
    for (const need of Object.keys(needs).sort()) {
      const p = needs[need];
      if (!p.direct) continue;
      if (isGit(source) && !isGit(p.source))
        fail(
          `${name} needs ${need} from the folder ${p.source}, which is not part of its address`,
        );
      if (!isGit(p.source)) p.source = beside(source, p.source);
      entry.needs[need] = versionOf(p);
    }
    entry.files = Object.fromEntries(
      [...files]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([f, t]) => [f, sha256(t)]),
    );
    return { entry, files, needs };
  }
  const sameFiles = (a, b) =>
    JSON.stringify(a.files) === JSON.stringify(b.files);

  // Never overwrite or delete a copy that somebody has edited.
  function untouched(name, entry) {
    for (const [file, sum] of Object.entries(entry.files)) {
      const text = host.readText(pathOf(name, file));
      if (text !== undefined && (text === null || sha256(text) !== sum))
        fail(
          pathOf(name, file) +
            " has changes that yavr did not make. Move or delete the file first.",
        );
    }
  }
  function store(name, entry, files) {
    const old = known(locked, name) ? locked[name] : { files: {} };
    host.makeFolder("packages/" + name);
    for (const file of Object.keys(old.files))
      if (!known(entry.files, file)) host.removeFile(pathOf(name, file));
    for (const [file, text] of files) {
      const now = host.readText(pathOf(name, file));
      if (now === text) continue;
      if (now !== undefined && !known(old.files, file))
        fail(pathOf(name, file) + " already exists. Move it first.");
      if (!host.writeText(pathOf(name, file), text))
        fail("Cannot write " + pathOf(name, file));
    }
  }
  function save(packages) {
    const sorted = {};
    for (const name of Object.keys(packages).sort()) {
      const { source, ref, commit, direct, needs, files } = packages[name];
      sorted[name] = {
        source,
        ...(ref === undefined ? {} : { ref }),
        ...(commit === undefined ? {} : { commit }),
        ...(direct ? { direct } : {}),
        needs,
        files,
      };
    }
    const text =
      JSON.stringify({ version: 1, packages: sorted }, null, 2) + "\n";
    if (!host.writeText(lockName, text)) fail("Cannot write " + lockName);
  }
  // Keep direct packages and everything they need.
  function reachable(packages) {
    const used = {};
    const visit = (name) => {
      if (known(used, name) || !known(packages, name)) return;
      used[name] = packages[name];
      Object.keys(packages[name].needs).forEach(visit);
    };
    for (const name in packages) if (packages[name].direct) visit(name);
    return used;
  }
  function drop(next) {
    const gone = Object.keys(locked).filter((name) => !known(next, name));
    for (const name of gone) untouched(name, locked[name]);
    return () => {
      for (const name of gone) {
        for (const file of Object.keys(locked[name].files))
          host.removeFile(pathOf(name, file));
        host.removeFolder("packages/" + name);
      }
      if (gone.length) host.removeFolder("packages");
    };
  }
  const label = (name, p) =>
    `${name} · ${p.source}${p.ref ? " " + p.ref : ""}${p.commit ? " · " + p.commit.slice(0, 12) : ""}`;

  if (command === "add") {
    if (/[^ -~]/.test(source) && isGit(source)) fail("Use an ASCII address");
    source = source.replace(/(.)\/+$/, "$1");
    if (!isGit(source) && ref !== undefined)
      fail("A folder has no versions. Leave out " + ref + ".");
    const name = (isGit(source) ? source : host.fullPath(source))
      .split(/[/:\\]/)
      .at(-1)
      .replace(/\.git$/, "")
      .replace(/^yavr[-_]/, "")
      .replaceAll("-", "_")
      .toLowerCase();
    if (!validName.test(name))
      fail(
        "A package name starts with a letter and has letters, digits and underscores. Found " +
          JSON.stringify(name) +
          ".",
      );
    const fetched = new Map();
    const next = {};
    for (const n in locked) next[n] = { ...locked[n] };
    const visit = (name, source, ref, commit) => {
      const got = fetch(name, source, ref, commit);
      fetched.set(name, got);
      const direct = known(next, name) && next[name].direct;
      next[name] = { ...got.entry, ...(direct ? { direct: true } : {}) };
      for (const [need, version] of Object.entries(got.entry.needs)) {
        // Keep a version that fits. The project's own choices are never
        // replaced here, and the check below reports them if they do not fit.
        if (
          fetched.has(need) ||
          (known(next, need) &&
            (next[need].direct || versionOf(next[need]) === version))
        )
          continue;
        const p = got.needs[need];
        visit(need, p.source, p.ref, p.commit);
      }
    };
    visit(name, source, ref);
    next[name].direct = true;
    // A replaced package can stop needing others. Those that stay must agree.
    const result = reachable(next);
    for (const by in result)
      for (const [need, version] of Object.entries(result[by].needs))
        if (versionOf(result[need]) !== version)
          fail(
            `${by} needs ${need} at ${/^[0-9a-f]{40,}$/.test(version) ? version.slice(0, 12) : version}, but the project would have ${label(need, result[need])}. Use one version for both.`,
          );
    // Check each new package on its own before touching the project.
    for (const [n, { files }] of fetched) {
      const resolve = (filename) => {
        if (!filename.startsWith("packages/")) return files.get(filename);
        const [, other, file] = filename.split("/");
        if (fetched.has(other)) return fetched.get(other).files.get(file);
        if (!known(result, other)) return;
        return host.readText(filename) ?? undefined;
      };
      try {
        prepare({
          source: files.get(n + ".yavr"),
          file: n + ".yavr",
          resolve,
          unlimited: true,
        });
      } catch (e) {
        fail(
          `${n} does not pass its checks. ${e.file ?? n + ".yavr"}:${e.line ?? 1} ${e.message}`,
        );
      }
    }
    for (const n of fetched.keys())
      if (known(locked, n)) untouched(n, locked[n]);
    const clean = drop(result);
    for (const [n, { entry, files }] of fetched)
      if (known(result, n)) store(n, entry, files);
    clean();
    save(result);
    return (
      [...fetched.keys()]
        .filter((n) => known(result, n))
        .map((n, i) => (i ? "Needs " : "Added ") + label(n, result[n]))
        .join("\n") + `\nUse it with: from ${name} import ...\n`
    );
  }
  if (command === "remove") {
    if (!known(locked, source) || !locked[source].direct)
      fail(
        known(locked, source)
          ? source +
              " is needed by " +
              Object.keys(locked)
                .filter((n) => known(locked[n].needs, source))
                .join(", ")
          : "No package called " + source,
      );
    const next = {};
    for (const n in locked) next[n] = { ...locked[n] };
    delete next[source].direct;
    const result = reachable(next);
    const clean = drop(result);
    clean();
    save(result);
    return known(result, source)
      ? source + " stays because another package needs it\n"
      : "Removed " + source + "\n";
  }
  // Restore missing files. Without missing files this needs no network.
  if (current === undefined) fail("No yavr.lock in this folder");
  const lines = [];
  for (const [name, entry] of Object.entries(locked)) {
    untouched(name, entry);
    const missing = Object.keys(entry.files).some(
      (file) => host.readText(pathOf(name, file)) === undefined,
    );
    if (missing) {
      const got = fetch(name, entry.source, entry.ref, entry.commit);
      if (!sameFiles(got.entry, entry))
        fail(
          `${entry.source} does not match yavr.lock. Run yavr add ${entry.source} to accept the new files.`,
        );
      store(name, entry, got.files);
    }
    lines.push((missing ? "Restored " : "Ready ") + label(name, entry));
  }
  return (lines.join("\n") || "No packages") + "\n";
}
