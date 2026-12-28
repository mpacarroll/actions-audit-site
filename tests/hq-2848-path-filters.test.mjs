// Runs the example on /guides/path-filters/ as a reader would copy it (hq#2848).
// Run: node --test tests/hq-2848-path-filters.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const html = readFileSync(new URL("../guides/path-filters/index.html", import.meta.url), "utf8");
const example = [...html.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)]
  .map((m) => m[1].replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&"))
  .find((code) => code.includes("needs: changes"));
const script = example.match(/run: \|\n([\s\S]*?)\n  test:/)[1].replace(/^ {10}/gm, "");
const condition = example.match(/\n    if: (.*)\n/)[1].replace(/^\$\{\{ (.*) \}\}$/, "$1");

const temp = mkdtempSync(join(tmpdir(), "hq-2848-"));
after(() => rmSync(temp, { recursive: true, force: true }));
let count = 0;

// A real repository with one change against origin/main, then the script from the page.
// GitHub runs a step with "bash -e" when no shell is named.
function changesJob(change, base = "main") {
  const dir = join(temp, String(count++));
  mkdirSync(dir);
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "app.js"), "one\ntwo\nthree\nfour\n");
  writeFileSync(join(dir, "README.md"), "hello\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  change(dir);
  git("add", "-A");
  git("commit", "-qm", "change");
  const output = join(dir, "output.txt");
  writeFileSync(output, "");
  const run = spawnSync("bash", ["-e", "-c", script], { cwd: dir, env: { ...process.env, BASE: base, GITHUB_OUTPUT: output } });
  if (run.status !== 0) return { result: "failure", outputs: { app: "" } };
  return { result: "success", outputs: { app: readFileSync(output, "utf8").includes("app=true") ? "true" : "" } };
}

// The condition uses only syntax that means the same in JavaScript.
// GitHub adds success() to a condition that names no status function.
function testRuns(changes, cancelled = false) {
  const named = /\b(always|cancelled|failure|success)\(\)/.test(condition);
  const value = new Function("needs", "cancelled", `return Boolean(${condition});`)({ changes }, () => cancelled);
  return value && (named || (changes.result === "success" && !cancelled));
}

const editDocs = (dir) => writeFileSync(join(dir, "README.md"), "changed\n");
const editApp = (dir) => writeFileSync(join(dir, "app.js"), "changed\n");

test("a docs change skips the tests", () => {
  const changes = changesJob(editDocs);
  assert.equal(changes.result, "success");
  assert.equal(testRuns(changes), false);
});
test("an app change runs the tests", () => assert.equal(testRuns(changesJob(editApp)), true));
test("a change to both runs the tests", () => assert.equal(testRuns(changesJob((dir) => { editDocs(dir); editApp(dir); })), true));
test("code renamed to a document runs the tests", () => {
  assert.equal(testRuns(changesJob((dir) => renameSync(join(dir, "app.js"), join(dir, "app.md")))), true);
});
test("a failed changes job runs the tests", () => {
  const changes = changesJob(editApp, "no-such-branch");
  assert.equal(changes.result, "failure");
  assert.equal(testRuns(changes), true);
});
test("a changes job that was canceled or skipped by itself runs the tests", () => {
  for (const result of ["cancelled", "skipped"]) assert.equal(testRuns({ result, outputs: { app: "" } }), true);
});
test("a canceled run does not start the tests, and the page says to run it again", () => {
  assert.equal(testRuns({ result: "cancelled", outputs: { app: "" } }, true), false);
  assert.match(html, /cancels the run before the tests start, they can still show as skipped, so run it again/);
});
