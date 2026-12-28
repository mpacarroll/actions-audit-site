// Run with: node --test tests/hq-2894-matrix-size.test.js
// The matrix examples and their expected jobs are GitHub's own, from the source of its
// documentation, read on December 28, 2026. The random test has a second implementation of
// the include and exclude rules, written from the same text and sharing no code.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const Y = require("../tools/matrix-size/yaml.js");
const M = require("../tools/matrix-size/matrix.js");
const other = require("../js-yaml.js"); // the library the workflow checker uses
const estimator = require("../estimator.js");
const ROOT = path.join(__dirname, "..");

const value = (n) => n.t === "map" ? Object.fromEntries(n.entries.map((e) => [e.key, value(e.node)])) : n.t === "seq" ? n.items.map(value) : Y.scalar(n);
const plain = (job) => Object.fromEntries([...job.values.values(), ...job.added.values()].map((p) => [p.name, value(p.value)]));
const yaml = (text) => value(Y.parse(text));
const one = (text) => { const r = M.read(text); assert.equal(r.jobs.length, 1); assert.equal(r.jobs[0].error, ""); return r.jobs[0]; };
const jobs = (text) => one(text).jobs.map(plain);
const labels = (text) => one(text).jobs.map((j) => j.runner.label);

test("GitHub's fruit and animal example", () => {
  assert.deepEqual(jobs(`
strategy:
  matrix:
    fruit: [apple, pear]
    animal: [cat, dog]
    include:
      - color: green
      - color: pink
        animal: cat
      - fruit: apple
        shape: circle
      - fruit: banana
      - fruit: banana
        animal: cat
`), [
    { fruit: "apple", animal: "cat", color: "pink", shape: "circle" },
    { fruit: "apple", animal: "dog", color: "green", shape: "circle" },
    { fruit: "pear", animal: "cat", color: "pink" },
    { fruit: "pear", animal: "dog", color: "green" },
    { fruit: "banana" },
    { fruit: "banana", animal: "cat" }
  ]);
});

test("GitHub's exclude example runs nine jobs", () => {
  const j = one(`
strategy:
  matrix:
    os: [macos-latest, windows-latest]
    version: [12, 14, 16]
    environment: [staging, production]
    exclude:
      - os: macos-latest
        version: 12
        environment: production
      - os: windows-latest
        version: 16
runs-on: \${{ matrix.os }}`);
  assert.equal(j.before, 12);
  assert.equal(j.removed.length, 3);
  assert.equal(j.jobs.length, 9);
  assert.ok(!j.jobs.map(plain).some((x) => x.os === "windows-latest" && x.version === 16));
});

test("GitHub's other examples", () => {
  const four = jobs("jobs:\n  a:\n    strategy:\n      matrix:\n        os: [windows-latest, ubuntu-latest]\n        node: [14, 16]\n        include:\n          - os: windows-latest\n            node: 16\n            npm: 6\n    runs-on: ${{ matrix.os }}\n");
  assert.equal(four.length, 4);
  assert.deepEqual(four.filter((j) => "npm" in j), [{ os: "windows-latest", node: 16, npm: 6 }]);
  assert.equal(jobs("matrix:\n  os: [macos-latest, windows-latest, ubuntu-latest]\n  version: [12, 14, 16]\n  include:\n    - os: windows-latest\n      version: 17\n").length, 10);
  assert.deepEqual(jobs("jobs:\n  includes_only:\n    runs-on: ubuntu-latest\n    strategy:\n      matrix:\n        include:\n          - site: \"production\"\n            datacenter: \"site-a\"\n          - site: \"staging\"\n            datacenter: \"site-b\"\n"),
    [{ site: "production", datacenter: "site-a" }, { site: "staging", datacenter: "site-b" }]);
  // The order GitHub lists: the first variable changes slowest.
  assert.deepEqual(jobs("matrix:\n  version: [10, 12]\n  os: [ubuntu-latest, windows-latest]").map((j) => j.version + j.os),
    ["10ubuntu-latest", "10windows-latest", "12ubuntu-latest", "12windows-latest"]);
  assert.deepEqual(jobs("matrix:\n  os:\n    - ubuntu-latest\n    - macos-latest\n  node:\n    - version: 14\n    - version: 20\n      env: NODE_OPTIONS=--openssl-legacy-provider\n")[1],
    { os: "ubuntu-latest", node: { version: 20, env: "NODE_OPTIONS=--openssl-legacy-provider" } });
  const experimental = one("runs-on: ${{ matrix.os }}\ncontinue-on-error: ${{ matrix.experimental }}\nstrategy:\n  fail-fast: false\n  matrix:\n    node: [13, 14]\n    os: [macos-latest, ubuntu-latest]\n    experimental: [false]\n    include:\n      - node: 15\n        os: ubuntu-latest\n        experimental: true\n");
  assert.equal(experimental.jobs.length, 5);
  assert.ok(experimental.notes.some((n) => n.startsWith("continue-on-error")));
});

test("exclude runs before include, so include can add a job back", () => {
  assert.deepEqual(jobs("matrix:\n  os: [a, b]\n  v: [1, 2]\n  exclude:\n    - os: a\n  include:\n    - os: a\n      v: 1\n"), [{ os: "b", v: 1 }, { os: "b", v: 2 }, { os: "a", v: 1 }]);
  assert.deepEqual(jobs("matrix:\n  os: [a]\n  exclude:\n    - os: a\n"), []);
  assert.deepEqual(jobs("matrix:\n  OS: [a, b]\n  exclude:\n    - os: a\n"), [{ OS: "b" }], "names ignore case");
});

// The second implementation. Plain values, no shared code. It walks the matrix by counting
// up an index, and reads the include text one clause at a time.
function second(m) {
  const names = Object.keys(m.vars);
  const total = names.length ? names.reduce((n, k) => n * m.vars[k].length, 1) : 0;
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const originals = [];
  for (let n = 0; n < total; n++) {
    let rest = n;
    const c = {};
    for (const k of [...names].reverse()) { c[k] = m.vars[k][rest % m.vars[k].length]; rest = Math.floor(rest / m.vars[k].length); }
    let out = false;
    for (const x of m.exclude) if (Object.keys(x).filter((k) => eq(c[k], x[k])).length === Object.keys(x).length) out = true;
    if (!out) originals.push(c);
  }
  const result = originals.map((c) => ({ ...c }));
  const created = [];
  for (const entry of m.include) {
    let added = false;
    originals.forEach((original, n) => {
      const overwrites = Object.keys(entry).some((k) => Object.hasOwn(original, k) && !eq(original[k], entry[k]));
      if (overwrites) return;
      Object.assign(result[n], entry);
      added = true;
    });
    if (!added) created.push({ ...entry });
  }
  return result.concat(created);
}

// A repeatable random source, so a failure can be run again.
function source(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function randomMatrix(rnd) {
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const some = (list, min) => list.filter(() => rnd() < 0.5).concat(min ? [pick(list)] : []).filter((x, n, all) => all.indexOf(x) === n);
  const POOL = { os: ["linux", "mac", "win"], v: [10, 12, 14, "14"], env: ["dev", "it's: ok", true, null], node: [{ version: 14 }, { version: 20, lts: true }, [1, 2]] };
  const names = rnd() < 0.08 ? [] : some(Object.keys(POOL), true);
  const vars = {};
  for (const k of names) vars[k] = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => pick(POOL[k]));
  const entry = (keys, extra) => {
    const e = {};
    for (const k of some(keys, true)) e[k] = extra && rnd() < 0.2 ? "new" : pick(POOL[k] || ["x", 1, 2]);
    return e;
  };
  return {
    vars,
    exclude: names.length ? Array.from({ length: Math.floor(rnd() * 3) }, () => entry(names)) : [],
    include: Array.from({ length: names.length ? Math.floor(rnd() * 5) : 1 + Math.floor(rnd() * 3) }, () => entry([...Object.keys(POOL), "color", "shape"], true))
  };
}
// The same matrix as text, in a mix of the YAML forms the page reads.
function write(m, rnd) {
  const text = (v) => {
    if (Array.isArray(v)) return "[" + v.map(text).join(", ") + "]";
    if (v && typeof v === "object") return "{" + Object.entries(v).map(([k, x]) => k + ": " + text(x)).join(", ") + "}";
    if (typeof v !== "string") return String(v);
    if (/^\w+$/.test(v) && !/^\d+$/.test(v) && rnd() < 0.6) return v;
    return rnd() < 0.5 ? JSON.stringify(v) : "'" + v.replace(/'/g, "''") + "'";
  };
  const note = () => rnd() < 0.15 ? "  # note: [x" : "";
  const key = (k) => rnd() < 0.15 ? "\"" + k + "\"" : k;
  const lines = ["matrix:" + note()];
  const list = (name, items) => {
    if (rnd() < 0.4) { lines.push("  " + key(name) + ": [" + items.map(text).join(rnd() < 0.3 ? ",\n     " : ", ") + "]" + note()); return; }
    const dash = rnd() < 0.5 ? "  - " : "    - ";
    lines.push("  " + key(name) + ":" + note());
    for (const item of items) {
      if (rnd() < 0.1) lines.push("", "# a comment");
      if (item && typeof item === "object" && !Array.isArray(item) && rnd() < 0.7) {
        Object.entries(item).forEach(([k, v], n) => lines.push((n ? " ".repeat(dash.length) : dash) + key(k) + ": " + text(v) + note()));
      } else lines.push(dash + text(item) + note());
    }
  };
  const parts = Object.entries(m.vars);
  if (m.include.length) parts.splice(Math.floor(rnd() * (parts.length + 1)), 0, ["include", m.include]);
  if (m.exclude.length) parts.push(["exclude", m.exclude]);
  parts.forEach(([k, v]) => list(k, v));
  return lines.join("\n") + "\n";
}

test("5,000 random matrices agree with the second implementation", () => {
  const rnd = source(2894);
  const kinds = { removed: 0, isNew: 0, added: 0, only: 0 };
  for (let n = 0; n < 5000; n++) {
    const m = randomMatrix(rnd);
    const text = write(m, rnd);
    assert.deepEqual(yaml(text), other.load(text), text);
    const j = one(text);
    assert.deepStrictEqual(j.jobs.map(plain), second(m), "matrix " + n + "\n" + text);
    if (j.removed.length) kinds.removed++;
    if (j.jobs.some((x) => x.isNew)) kinds.isNew++;
    if (j.jobs.some((x) => x.added.size)) kinds.added++;
    if (!Object.keys(m.vars).length) kinds.only++;
  }
  for (const [kind, count] of Object.entries(kinds)) assert.ok(count > 200, kind + " came up only " + count + " times");
});

test("YAML forms that are read", () => {
  assert.deepEqual(yaml("a: 1 # one\n'b c': \"x # y\"\n\"d\": 'it''s'\ne: http://a.b/c#d\n"), { a: 1, "b c": "x # y", d: "it's", e: "http://a.b/c#d" });
  assert.deepEqual(yaml("os:\n- a\n- b\nv:\n  -   c: 1\n      d: 2\n  -\n    e: 3\n  - - 1\n    - 2\n"), { os: ["a", "b"], v: [{ c: 1, d: 2 }, { e: 3 }, [1, 2]] });
  assert.deepEqual(yaml("v: [a, 'b, c', # note\n  {x: 1, \"y\": [2, 3]},\n]\n"), { v: ["a", "b, c", { x: 1, y: [2, 3] }] });
  assert.deepEqual(yaml("run: |\n  echo 'a: b'\n\tx\n" .replace("\tx\n", "") + "  - not: a list\n\n  # not a note\nnext: 1"), { run: "echo 'a: b'\n- not: a list\n\n# not a note", next: 1 });
  assert.deepEqual(yaml("a: [yes, on, true, null, ~, 1.50, 0x10, 0o10, 1e2, 1.2.3, '1', 08]"), { a: ["yes", "on", true, null, null, 1.5, 16, 8, 100, "1.2.3", "1", 8] });
  assert.deepEqual(yaml("a: &x [1, 2]\nb: *x\nc: &y\n  d: 1\ne: *y\n"), { a: [1, 2], b: [1, 2], c: { d: 1 }, e: { d: 1 } });
  assert.deepEqual(yaml("---\r\na: one\r\n  two\r\nb: \"three\r\n  four\"\r\n"), { a: "one two", b: "three four" });
});

test("YAML forms that are refused, with the line", () => {
  const refuse = (text, line, words) => assert.throws(() => Y.parse(text), (e) => e.name === "YamlProblem" && e.message.startsWith("Line " + line + ": ") && words.test(e.message), text);
  refuse("matrix:\n\tos: [a]", 2, /tab/);
  refuse("matrix:\n  \tos: [a]", 2, /tab/);
  refuse("a: 1\nb:\n  <<: *x", 3, /merge key/);
  refuse("a: *gone", 1, /&gone/);
  refuse("a: !!str 1", 1, /tags/);
  refuse("a: 1\n---\nb: 2", 2, /second YAML document/);
  refuse("? a\n: b", 1, /"\?"/);
  refuse("os: a\nv: b\nos: c", 3, /used twice/);
  refuse("os: [a, b\nv: 1", 2, /comma|Expected/);
  refuse("os: [a, b", 1, /never closed/);
  refuse("os: 'a", 1, /never closed/);
  refuse("os: [${{ matrix.os }}]", 1, /needs quotes/);
  refuse("os: [a: 1]", 1, /braces/);
  refuse("os: [a,, b]", 1, /start|missing/);
  refuse("os: [&x a]", 1, /anchor/);
  refuse("a: b: c", 1, /second/);
  refuse("strategy:\n      matrix:\n        os: [a]\n    runs-on: x", 4, /do not line up/);
  refuse("a:\n  b: 1\n  - c", 3, /list item/);
  refuse("[".repeat(200), 1, /nested too deeply/);
  refuse("a: \"\\q\"", 1, /escape/);
  // Aliases of aliases grow fast. They stop, rather than fill the memory.
  let bomb = "a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n";
  for (let n = 1; n < 12; n++) bomb += "a" + n + ": &a" + n + " [" + Array(10).fill("*a" + (n - 1)).join(", ") + "]\n";
  assert.throws(() => Y.parse(bomb), /too large/);
});

test("what the matrix cannot tell is said, not guessed", () => {
  const error = (text) => M.read(text).jobs[0].error;
  assert.match(error("strategy:\n  matrix: ${{ fromJSON(needs.a.outputs.m) }}\nruns-on: x"), /^Line 2: The matrix uses fromJSON/);
  assert.match(error("strategy: ${{ fromJSON(needs.a.outputs.m) }}\nruns-on: x"), /The strategy uses fromJSON/);
  assert.match(error("matrix:\n  v: [1]\n  os: ${{ fromJSON('[1,2]') }}"), /^Line 3: The variable "os" uses fromJSON/);
  assert.match(error("matrix:\n  v:\n    - 1\n    - ${{ vars.V }}"), /^Line 4: .*uses an expression/);
  assert.match(error("matrix:\n  v: [1]\n  include: ${{ fromJSON(inputs.x) }}"), /include list uses fromJSON/);
  assert.match(error("matrix:\n  os: ubuntu-latest"), /needs a list of values/);
  assert.match(error("matrix:\n  os: []"), /empty list/);
  assert.match(error("matrix:\n  os: [a]\n  exclude:\n    - osx: a"), /"osx", which is not a variable/);
  assert.match(error("matrix:\n  os: [a]\n  include:"), /include needs a list/);
  assert.match(error("matrix:\n  os: [a]\n  OS: [b]"), /twice/);
  assert.match(error("matrix:\n  os:\n    - |\n      a"), /block text/);
  assert.match(error("matrix:\n  a: " + JSON.stringify(Array(200).fill(1)) + "\n  b: " + JSON.stringify(Array(200).fill(1))), /40,000 combinations/);
  assert.throws(() => M.read(""), /^MatrixProblem: Paste a workflow/);
  assert.throws(() => M.read("hello"), /not a workflow or a matrix/);
  assert.throws(() => M.read("on: push\nname: x"), /no matrix/);
});

test("near matches are pointed out", () => {
  const notes = (text) => one(text).notes.join(" ");
  assert.match(notes("matrix:\n  v: [14, 16]\n  exclude:\n    - v: \"14\"\n"), /nearly matches.*gives 2 jobs.*there are 1\./);
  assert.match(notes("matrix:\n  os: [Linux]\n  include:\n    - os: linux\n      x: 1\n"), /nearly matches/);
  assert.match(notes("matrix:\n  node: [{version: 14, env: x}, {version: 16}]\n  exclude:\n    - node: {version: 14}\n"), /nearly matches/);
  assert.equal(notes("matrix:\n  v: [14, 16]\n  exclude:\n    - v: 14\n"), "");
  assert.match(notes("matrix:\n  python: [3.9, 3.10]\n"), /3\.10 has no quotes, so YAML reads it as the number 3\.1\./);
  assert.equal(notes("matrix:\n  python: ['3.9', '3.10']\n"), "");
});

test("the machine of each job", () => {
  const on = (line, matrix) => labels("runs-on: " + line + "\nstrategy:\n  matrix:\n" + matrix);
  assert.deepEqual(on("${{ matrix.os }}", "    os: [ubuntu-latest, macos-latest]"), ["ubuntu-latest", "macos-latest"]);
  assert.deepEqual(on("${{ matrix.OS }}-latest", "    os: [ubuntu, macos]"), ["ubuntu-latest", "macos-latest"]);
  assert.deepEqual(on("${{ matrix['the-os'] }}", "    the-os: [a]"), ["a"]);
  assert.deepEqual(on("${{ matrix.on.name }}", "    on: [{name: a}, {name: b}]"), ["a", "b"]);
  assert.deepEqual(on("${{ matrix.os }}", "    v: [1]\n    include:\n      - v: 1\n        os: windows-latest"), ["windows-latest"], "a value include added");
  assert.deepEqual(on("${{ matrix.on }}", "    on: [[self-hosted, gpu], ubuntu-latest]"), ["self-hosted + gpu", "ubuntu-latest"]);
  assert.deepEqual(on("ubuntu-latest", "    v: [1, 2]"), ["ubuntu-latest", "ubuntu-latest"]);
  const rate = (label) => one("runs-on: " + label + "\nstrategy:\n  matrix:\n    v: [1]").jobs[0].runner.rate;
  assert.equal(rate("[self-hosted, linux]"), M.FREE);
  assert.equal(rate("macos-latest-large"), "macOS, 12-core");
  for (const unknown of ["my-runner", "ubuntu-20.04", "${{ matrix.v > 1 && 'a' || 'b' }}", "${{ matrix.gone }}", "{group: big}"]) assert.equal(rate(unknown), "", unknown);
  assert.match(one("matrix:\n  os: [ubuntu-latest]\n  v: [1, 2]").notes.join(), /no runs-on in what you pasted, so "os"/);
  assert.deepEqual(labels("jobs:\n  a:\n    strategy:\n      matrix:\n        os: [ubuntu-latest]\n    steps:\n      - run: x\n"), ["No runs-on"]);
});

test("a whole workflow: each job is read by itself", () => {
  const r = M.read("name: CI\non: [push]\njobs:\n  lint:\n    runs-on: ubuntu-latest\n    steps:\n      - run: |\n          echo \"a: b\"\n  test:\n    if: github.ref == 'x'\n    runs-on: ${{ matrix.os }}\n    strategy:\n      max-parallel: 1\n      matrix:\n        os: [ubuntu-latest, windows-latest]\n  made:\n    strategy:\n      matrix: ${{ fromJSON(needs.x.outputs.y) }}\n    runs-on: ubuntu-latest\n  called:\n    strategy:\n      matrix:\n        v: [1, 2]\n    uses: ./.github/workflows/x.yml\n");
  assert.equal(r.total, 3);
  assert.deepEqual(r.jobs.map((j) => Boolean(j.error)), [false, false, true, true]);
  assert.match(r.jobs[3].error, /calls another workflow, .*, 2 times/);
  assert.match(r.jobs[1].notes.join(), /if condition/);
  assert.deepEqual(M.systems(r).map((s) => [s.id, s.label, s.count]), [["lint", "ubuntu-latest", 1], ["test", "ubuntu-latest", 1], ["test", "windows-latest", 1]]);
});

test("the limit is 256 after exclude", () => {
  const list = (n) => JSON.stringify(Array.from({ length: n }, (_, x) => x));
  assert.equal(Boolean(one("matrix:\n  a: " + list(16) + "\n  b: " + list(16)).over), false);
  assert.equal(one("matrix:\n  a: " + list(257)).over, true);
  assert.equal(Boolean(one("matrix:\n  a: " + list(257) + "\n  exclude:\n    - a: 0").over), false);
});

test("cost: each job rounds up by itself, at the calculator's prices", () => {
  assert.equal(M.minutes("4.1"), 5);
  assert.equal(M.minutes("0"), null);
  assert.equal(M.minutes("x"), null);
  assert.equal(M.runs("1,000"), 1000);
  assert.equal(M.runs("1,5"), null, "a decimal comma is refused");
  for (const typed of ["1", "4.1", ".5", "1,000", "1,5", "1.5.2", "x", "-1"]) assert.equal(M.minutes(typed), estimator.minutes(typed), typed);
  assert.equal(M.runs("1.5"), null);
  assert.equal(M.money(54), "$0.054");
  assert.equal(M.money(1234560), "$1,234.56");
  const r = M.read("matrix:\n  os: [ubuntu-latest, windows-latest, macos-latest]\n  v: [1, 2, 3, 4]");
  const mills = { "ubuntu-latest": 6, "windows-latest": 10, "macos-latest": 62 };
  const list = M.systems(r);
  const choice = (key) => ({ minutes: M.minutes("4.1"), mills: mills[key.slice(1)] });
  assert.equal(list.length, 3);
  // 12 jobs of 5 minutes: 20 minutes each at $0.006, $0.010 and $0.062.
  assert.deepEqual(M.price(r.jobs[0].jobs, choice), { minutes: 60, mills: 20 * 6 + 20 * 10 + 20 * 62 });

  const page = fs.readFileSync(path.join(ROOT, "calculator/index.html"), "utf8");
  const theirs = [...page.matchAll(/data-mills="(\d+)" data-label="([^"]+)"( data-larger)?/g)].map((m) => [m[2], Number(m[1]), Boolean(m[3])]);
  assert.equal(theirs.length, 11);
  assert.deepEqual(M.RATES.filter((x) => x.name !== M.FREE).map((x) => [x.name, x.mills, Boolean(x.larger)]), theirs);
  for (const x of M.RATES) assert.equal(x.limit, x.name === "Linux, 1-core" ? 15 : x.name === M.FREE ? 7200 : 360, x.name);
  for (const name of M.LABELS.values()) assert.ok(M.RATES.some((x) => x.name === name), name);
});

test("what dropping one saves", () => {
  const r = M.read("matrix:\n  os: [ubuntu-latest, macos-latest]\n  v: [1, 2]\n  include:\n    - os: macos-latest\n      v: 2\n      extra: yes\n    - os: ubuntu-latest\n      v: 3\n");
  M.systems(r);
  const choice = (key) => ({ minutes: 10, mills: key.includes("macos") ? 62 : 6 });
  const got = M.drops(r.jobs[0], choice).map((d) => [d.name, d.jobs, d.minutes, d.mills, d.leftover]);
  assert.deepEqual(got, [
    ["os: ubuntu-latest", 3, 30, 180, 1],   // two from the lists, and the added job that names it
    ["os: macos-latest", 2, 20, 1240, 1],   // left in, the first include entry would start a job
    ["v: 1", 2, 20, 680, 0],
    ["v: 2", 2, 20, 680, 1],
    ["the include entry on line 8 (os: ubuntu-latest, v: 3)", 1, 10, 60, 0]
  ]);
  assert.deepEqual(M.drops(one("matrix:\n  a: [1]\n"), choice), []);
});

test("a saving is the price now less the price of the edited text", () => {
  const rnd = source(7);
  const choice = () => ({ minutes: 3, mills: 6 });
  let tried = 0;
  for (let n = 0; n < 500; n++) {
    const m = randomMatrix(rnd);
    const j = one(write(m, rnd));
    M.systems({ jobs: [j] });
    const drops = M.drops(j, choice);
    for (const [k, values] of Object.entries(m.vars)) {
      for (const v of values) {
        const is = (x) => JSON.stringify(x) === JSON.stringify(v);
        const left = values.filter((x) => !is(x));
        if (!left.length) continue;
        const cut = (list) => list.filter((e) => !(Object.hasOwn(e, k) && is(e[k])));
        const after = second({ vars: { ...m.vars, [k]: left }, include: cut(m.include), exclude: cut(m.exclude) }).length;
        const line = drops.filter((d) => d.name === k + ": " + M.show(j.spec.vars.find((x) => x.name === k).values[values.findIndex(is)]) && d.jobs === j.jobs.length - after)[0];
        if (j.jobs.length > 1 && after < j.jobs.length) { assert.ok(line, k + " in matrix " + n); assert.equal(line.mills, (j.jobs.length - after) * 18); tried++; }
      }
    }
  }
  assert.ok(tried > 500);
});

test("the page", () => {
  const page = fs.readFileSync(path.join(ROOT, "tools/matrix-size/index.html"), "utf8");
  const example = /<textarea[^>]*>([\s\S]*?)<\/textarea>/.exec(page)[1];
  // Nine from the lists, less one, plus one.
  assert.equal(one(example).jobs.length, 9);
  assert.ok(!/<style|\sstyle=|\son\w+=|<script>/.test(page), "the site's policy blocks inline code and styles");
  for (const file of ["index.html", "yaml.js", "matrix.js", "matrix.css"]) {
    const text = fs.readFileSync(path.join(ROOT, "tools/matrix-size", file), "utf8");
    assert.ok(!/[\u2013\u2014\u2018\u2019\u201c\u201d]/.test(text), file);
  }
  for (const [, href] of page.matchAll(/(?:href|src)="\/actions-audit-site\/([^"#]*)/g)) {
    assert.ok(fs.existsSync(path.join(ROOT, href, href.endsWith("/") || !href ? "index.html" : "")), href);
  }
});
