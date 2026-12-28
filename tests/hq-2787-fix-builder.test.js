"use strict";
// Run with: node --test tests/hq-2787-fix-builder.test.js
// The YAML is read by a real parser, PyYAML, so python3 with the yaml package is needed.
// Without it those tests are reported as skipped, not passed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { build, patternsToRegex, LANGUAGES, USES } = require("../tools/fix-builder/builder.js");

const FIXES = ["cancel", "double", "paths", "timeout", "cache", "retention"];
const BASE = {
  language: "node", manager: "npm", version: "24", branch: "main", file: "ci.yml", pathMode: "ignore",
  paths: "**.md\ndocs/**", required: "no", deploys: "no", slow: "10", cachePath: "~/.cargo/registry",
  lockFile: "**/Cargo.lock", artifactPath: "dist", retention: "7"
};
const input = (change, on) => Object.assign({}, BASE, { fixes: Object.fromEntries((on || FIXES).map((k) => [k, true])) }, change);

const noYaml = spawnSync("python3", ["-c", "import yaml"]).status === 0 ? false : "python3 with PyYAML is not installed";
// BaseLoader keeps "on" and every value as text, and duplicate keys are refused.
const READER = `
import json, sys, yaml
class L(yaml.BaseLoader): pass
def m(l, n):
    d = {}
    for k, v in n.value:
        k = l.construct_object(k, deep=True)
        if k in d: raise ValueError("duplicate key " + k)
        d[k] = l.construct_object(v, deep=True)
    return d
L.add_constructor("tag:yaml.org,2002:map", m)
json.dump([yaml.load(t, Loader=L) for t in json.load(sys.stdin)], sys.stdout)
`;
function parse(texts) {
  const run = spawnSync("python3", ["-c", READER], { input: JSON.stringify(texts), encoding: "utf8", maxBuffer: 1 << 28 });
  assert.equal(run.status, 0, run.stderr.slice(-2000));
  return JSON.parse(run.stdout);
}

function combinations() {
  const list = [];
  for (let bits = 1; bits < 64; bits++) {
    const on = FIXES.filter((_, i) => bits & (1 << i));
    for (const language of Object.keys(LANGUAGES)) for (const manager of LANGUAGES[language].managers) {
      for (const required of ["yes", "no"]) for (const deploys of ["yes", "no"]) {
        for (const pathMode of on.includes("paths") ? ["ignore", "only"] : ["ignore"]) {
          list.push(input({ language, manager, version: LANGUAGES[language].version, required, deploys, pathMode }, on));
        }
      }
    }
  }
  return list;
}

const JOB_KEYS = ["needs", "if", "runs-on", "timeout-minutes", "concurrency", "outputs", "steps"];
const STEP_KEYS = ["id", "uses", "with", "run", "env", "shell"];

test("every combination is valid YAML with the right structure", { skip: noYaml }, () => {
  const cases = combinations();
  assert.ok(cases.length > 2000);
  const built = cases.map((c) => build(c));
  built.forEach((b, i) => assert.ok(b.ok, JSON.stringify([cases[i], b.errors])));
  const docs = parse(built.map((b) => b.yaml));
  docs.forEach((doc, i) => {
    const c = cases[i];
    const f = c.fixes;
    const gated = Boolean(f.paths) && c.required === "yes";
    const say = JSON.stringify(c);
    assert.deepEqual(Object.keys(doc), ["name", "on"].concat(f.cancel ? ["concurrency"] : [], ["permissions", "jobs"]), say);
    assert.deepEqual(Object.keys(doc.on), ["push", "pull_request"], say);
    assert.deepEqual(doc.on.push.branches, f.double ? ["main"] : undefined, say);
    const key = c.pathMode === "only" ? "paths" : "paths-ignore";
    const paths = ["**.md", "docs/**"].concat(c.pathMode === "only" ? [".github/workflows/ci.yml"] : []);
    assert.deepEqual(doc.on.push[key], f.paths ? paths : undefined, say);
    assert.deepEqual(doc.on.pull_request[key], f.paths && !gated ? paths : undefined, say);
    if (gated) assert.equal(doc.on.pull_request, "", "a required check must always start: " + say);

    if (f.cancel) {
      assert.deepEqual(doc.concurrency, c.deploys === "yes"
        ? { group: "${{ github.workflow }}-${{ github.ref }}", "cancel-in-progress": "${{ github.event_name == 'pull_request' }}" }
        : { group: "${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.run_id || github.ref }}", "cancel-in-progress": "true" }, say);
    }
    assert.deepEqual(Object.keys(doc.jobs), (gated ? ["changes"] : []).concat("test", c.deploys === "yes" ? "deploy" : []), say);
    for (const job of Object.values(doc.jobs)) {
      assert.ok(Object.keys(job).every((k) => JOB_KEYS.includes(k)), say);
      assert.equal(job["runs-on"], "ubuntu-latest");
      assert.ok(job.steps.length > 0);
      for (const step of job.steps) {
        assert.ok(Object.keys(step).every((k) => STEP_KEYS.includes(k)), say);
        assert.ok(Boolean(step.uses) !== Boolean(step.run), say);
        if (step.uses) assert.ok(Object.values(USES).includes(step.uses), step.uses);
      }
    }
    assert.equal(doc.jobs.test["timeout-minutes"], f.timeout ? "20" : undefined, say);
    assert.equal(doc.jobs.test.needs, gated ? "changes" : undefined, say);
    const uses = doc.jobs.test.steps.map((s) => s.uses || "");
    assert.equal(uses.includes(USES.upload), Boolean(f.retention), say);
    const cached = doc.jobs.test.steps.some((s) => s.with && (s.with.cache || s.with.key));
    assert.equal(cached, Boolean(f.cache), say);
    if (c.deploys === "yes") {
      const d = doc.jobs.deploy;
      assert.deepEqual(d.concurrency, { group: "deploy-production", "cancel-in-progress": "false" }, say);
      assert.equal(d.needs, "test");
      assert.ok(d.if.includes("github.event_name == 'push' && github.ref == 'refs/heads/main'"), say);
      assert.equal(d["timeout-minutes"], f.timeout ? "60" : undefined, say);
      assert.equal(d.if.includes("needs.test.result == 'success'"), gated, say);
    }
  });
});

test("every piece is valid YAML and says the same as the whole file", { skip: noYaml }, () => {
  const seen = new Map();
  for (const c of combinations()) {
    const b = build(c);
    for (const part of b.parts) {
      const lines = part.code.trimEnd().split("\n");
      const joined = (by) => lines.map((l) => " ".repeat(by) + l).join("\n") + "\n";
      assert.ok([0, 2, 4, 6].some((by) => b.yaml.includes(joined(by))), part.code + "\nnot in\n" + b.yaml);
      seen.set(part.code, part);
    }
    const count = Object.keys(c.fixes).length;
    assert.ok(b.parts.length >= count - 1 && b.parts.length > 0);
  }
  for (const doc of parse([...seen.keys()])) assert.ok(doc && typeof doc === "object");
});

test("typed text comes back out of the YAML unchanged", { skip: noYaml }, () => {
  const branches = ["main", "it's", "release/1.0", "feat#1", "on", "null", "1.0", "a'b'c", "x@y", "50%", "caf\u00e9", "true", "0x10"];
  const paths = ["it's/**", "- a", "a: b", "# note.md", "a #b.txt", "*", "**/x y/*", "@x", "&y", "%z", "\"q\"", "`t`", "$HOME/x", "a|b", "(a)/b", "caf\u00e9/**", "null", "~", "a, b", "> x", "key: 'v'"];
  const inputs = branches.map((branch) => input({ branch, required: "yes", deploys: "yes" }))
    .concat(branches.map((branch) => input({ branch })), input({ paths: paths.join("\n") }), input({ paths: paths.join("\n"), required: "yes", pathMode: "only" }));
  const docs = parse(inputs.map((i) => { const b = build(i); assert.ok(b.ok, JSON.stringify(b.errors)); return b.yaml; }));
  branches.forEach((branch, i) => {
    const lit = "'refs/heads/" + branch.replace(/'/g, "''") + "'";
    assert.deepEqual(docs[i].on.push.branches, [branch]);
    assert.ok(docs[i].jobs.deploy.if.endsWith("github.ref == " + lit + " }}"), docs[i].jobs.deploy.if);
    assert.equal(docs[i + branches.length].concurrency.group, "${{ github.workflow }}-${{ github.ref == " + lit + " && github.run_id || github.ref }}");
  });
  assert.deepEqual(docs[docs.length - 2].on.push["paths-ignore"], paths);
  assert.deepEqual(docs[docs.length - 1].on.push.paths, paths.concat(".github/workflows/ci.yml"));
  assert.equal(docs[docs.length - 1].jobs.changes.steps[1].env.RUN_FOR, patternsToRegex(paths.concat(".github/workflows/ci.yml")));
});

test("bad answers get a plain error and no workflow", () => {
  const bad = {
    branch: ["", "a b", "${{ x }}", "a\nb", "refs/heads/main", "a..b", "x.lock", "-a", "a/", "a*", "a: b\n", "main]", "x{y}"],
    file: ["", "ci", "../ci.yml", "a b.yml", ".yml", "ci.yml\nx.yml"],
    version: ["", "latest", "24'", "24 # x", "1.2.3.4"],
    paths: ["", "  \n ", "/docs/**", "./docs", "docs/", "!docs/**", "[a].md", "a\u0007", "**", "**/*", "a***b", "${{ x }}", "a\\b", "a\u0085b"],
    slow: ["", "0", "-1", "1.5", "181", "ten"],
    retention: ["0", "91", "", "7 days"],
    artifactPath: ["", "/tmp/x", "${{ x }}"]
  };
  for (const [field, values] of Object.entries(bad)) for (const value of values) {
    const b = build(input({ [field]: value }));
    assert.equal(b.ok, false, field + " " + JSON.stringify(value));
    assert.ok(b.errors[field], field + " " + JSON.stringify(value));
    assert.equal(b.yaml, undefined);
  }
  for (const [field, value] of [["cachePath", ""], ["cachePath", "a{b}"], ["lockFile", "a b"], ["lockFile", "x') }}"]]) {
    assert.ok(build(input({ language: "other", [field]: value })).errors[field], value);
  }
  assert.ok(build(input({}, [])).errors.fixes);
  assert.ok(build().errors.fixes);
  // Fields that are not shown are not checked.
  assert.ok(build(input({ paths: "", retention: "", slow: "" }, ["cancel"])).ok);
});

test("the time limit is never tight", () => {
  const limit = (slow) => Number(/timeout-minutes: (\d+)/.exec(build(input({ slow }, ["timeout"])).yaml)[1]);
  assert.deepEqual(["1", "5", "6", "45", "180"].map(limit), [10, 10, 12, 90, 360]);
  const deploy = build(input({ slow: "45", deploys: "yes" }, ["timeout"])).yaml.match(/timeout-minutes: \d+/g);
  assert.deepEqual(deploy, ["timeout-minutes: 90", "timeout-minutes: 90"]);
});

test("path patterns follow GitHub's published examples", () => {
  // Examples from the filter pattern cheat sheet in GitHub's workflow syntax page.
  const table = [
    ["*", ["README.md", "server.rb"], ["docs/a.md"]],
    ["**", ["all/the/files.md"], []],
    ["*.js", ["app.js", "index.js"], ["src/app.js"]],
    ["**.js", ["index.js", "js/index.js", "src/js/app.js"], ["index.jsx"]],
    ["docs/*", ["docs/README.md", "docs/file.txt"], ["docs/a/b.md"]],
    ["docs/**", ["docs/README.md", "docs/mona/octocat.txt"], ["mydocs/a", "docs"]],
    ["docs/**/*.md", ["docs/README.md", "docs/mona/hello-world.md", "docs/a/markdown/file.md"], ["docs/a.txt"]],
    ["**/docs/**", ["docs/hello.md", "dir/docs/my-file.txt", "space/docs/plan/space.doc"], ["mydocs/x"]],
    ["**/README.md", ["README.md", "js/README.md"], ["MYREADME.md"]],
    ["**/*src/**", ["a/src/app.js", "my-src/code/js/app.js"], ["srcs/a"]],
    ["**/*-post.md", ["my-post.md", "path/their-post.md"], []],
    ["**/migrate-*.sql", ["migrate-10909.sql", "db/migrate-v1.0.sql", "db/sept/migrate-v1.sql"], ["db/migrate-a/b.sql"]],
    ["a.b", ["a.b"], ["axb"]]
  ];
  for (const [pattern, yes, no] of table) {
    const re = new RegExp(patternsToRegex([pattern]));
    yes.forEach((f) => assert.ok(re.test(f), pattern + " should match " + f));
    no.forEach((f) => assert.ok(!re.test(f), pattern + " should not match " + f));
  }
});

test("the changes job makes the right call in a real repository", { skip: noYaml || process.platform === "win32" }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fix-builder-"));
  try {
    const sh = (command, env) => {
      const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", command], { cwd: path.join(dir, "repo"), env: Object.assign({}, process.env, env), encoding: "utf8" });
      return r;
    };
    fs.mkdirSync(path.join(dir, "repo"));
    const must = (command) => { const r = sh(command); assert.equal(r.status, 0, command + "\n" + r.stderr); };
    must("git init -q -b main . && git config user.email t@example.com && git config user.name t && git config commit.gpgsign false && mkdir -p src docs && seq 50 > src/a.js && echo d > docs/a.md && git add -A && git commit -qm base");
    const jobs = {};
    for (const pathMode of ["ignore", "only"]) {
      const b = build(input({ required: "yes", pathMode, paths: pathMode === "only" ? "src/**\ncaf\u00e9/**" : "**.md\ndocs/**" }));
      jobs[pathMode] = parse([b.yaml])[0].jobs.changes.steps[1];
    }
    const decide = (mode, change) => {
      must("git checkout -q -B pr main && " + change + " && git add -A && git commit -qm change && git checkout -q -B merge main && git merge -q --no-ff -m merge pr");
      return run(mode);
    };
    const run = (mode) => {
      const out = path.join(dir, "out");
      fs.writeFileSync(out, "");
      const r = sh(jobs[mode].run, Object.assign({ RUNNER_TEMP: dir, GITHUB_OUTPUT: out }, jobs[mode].env));
      return { status: r.status, skip: fs.readFileSync(out, "utf8") === "run=false\n" };
    };
    const skip = { status: 0, skip: true };
    const go = { status: 0, skip: false };
    assert.deepEqual(decide("ignore", "echo x >> docs/a.md && echo y > new.md"), skip);
    assert.deepEqual(decide("ignore", "echo x >> docs/a.md && echo y >> src/a.js"), go);
    assert.deepEqual(decide("ignore", "git rm -q src/a.js"), go);
    assert.deepEqual(decide("ignore", "git mv src/a.js docs/a.js"), go, "moving code into docs must still be tested");
    assert.deepEqual(decide("ignore", "echo x > 'docs/odd \"name\".txt' && echo y > docs/caf\u00e9.txt"), skip);
    assert.deepEqual(decide("ignore", "echo x > $'docs/two\\nlines'"), skip);
    assert.deepEqual(decide("ignore", "echo x > $'top\\nline.md.js'"), go);
    assert.deepEqual(decide("only", "echo x >> docs/a.md"), skip);
    assert.deepEqual(decide("only", "echo x >> src/a.js"), go);
    assert.deepEqual(decide("only", "mkdir -p caf\u00e9 && echo x > caf\u00e9/a"), go);
    assert.deepEqual(decide("only", "mkdir -p .github/workflows && echo x > .github/workflows/ci.yml"), go);
    // Many files, so an early exit in a pipe would show up as an error.
    assert.deepEqual(decide("ignore", "for i in $(seq 3000); do echo $i > src/f$i.js; done"), go);
    // With no parent commit git fails. The job must fail without saying "skip".
    must("git checkout -q --orphan alone && git commit -qm alone");
    const broken = run("ignore");
    assert.notEqual(broken.status, 0);
    assert.equal(broken.skip, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the right warnings appear", () => {
  const titles = (i) => build(i).warnings.map((w) => w.title).join("\n");
  assert.match(titles(input({ required: "no" }, ["paths"])), /If you require this check later/);
  assert.match(titles(input({ required: "unsure" }, ["paths"])), /Require the test job/);
  assert.match(titles(input({ paths: "docs" }, ["paths"])), /no star/);
  assert.match(titles(input({ deploys: "yes" }, ["paths"])), /does not deploy/);
  assert.match(titles(input({}, ["cancel"])), /If this file deploys anything/);
  assert.match(titles(input({}, ["cancel"])), /still runs twice/);
  const queue = (on) => build(input({ deploys: "yes" }, on)).warnings.find((w) => /^Deploys take turns/.test(w.title)).text;
  assert.match(queue(["cancel"]), /not tested or deployed on its own/);
  assert.match(queue(["timeout"]), /can deploy after a newer one/);
  assert.match(titles(input({ language: "other" }, ["cache"])), /lock file path/);
});

test("the page asks for every answer the builder reads", () => {
  const html = fs.readFileSync(path.join(__dirname, "../tools/fix-builder/index.html"), "utf8");
  for (const name of Object.keys(BASE)) assert.ok(html.includes('name="' + name + '"'), name);
  for (const fix of FIXES) assert.ok(html.includes('data-fix="' + fix + '"'), fix);
  assert.ok(!/<script(?![^>]*\ssrc=)(?![^>]*ld\+json)[^>]*>|\sstyle=|\son[a-z]+=/.test(html), "the content policy blocks inline code");
});
