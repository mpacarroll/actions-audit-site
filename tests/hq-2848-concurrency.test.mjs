// Checks the rule on /guides/concurrency/ against GitHub's default queue (hq#2848):
// one run at a time and one waiting run for each group.
// Run: node --test tests/hq-2848-concurrency.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../guides/concurrency/index.html", import.meta.url), "utf8");
const rule = html.match(/<pre><code>(concurrency:[\s\S]*?)<\/code>/)[1].replace(/&amp;/g, "&");
const read = (line, github) => line.replace(/\$\{\{ (.*?) \}\}/g, (_, code) => new Function("github", `return ${code};`)(github));
const group = rule.match(/group: (.*)/)[1];
const cancel = rule.match(/cancel-in-progress: (.*)/)[1];

// Every run arrives before the first one ends. Returns the ids of the canceled runs.
function canceled(refs) {
  const groups = {};
  const out = [];
  refs.forEach((ref, i) => {
    const github = { workflow: "CI", ref, run_id: i + 1 };
    const g = (groups[read(group, github)] ||= {});
    if (!g.running) { g.running = i + 1; return; }
    if (g.waiting) out.push(g.waiting);
    if (read(cancel, github) === "true") { out.push(g.running); g.running = i + 1; g.waiting = 0; }
    else g.waiting = i + 1;
  });
  return out;
}

test("three quick pushes to main are all tested", () => assert.deepEqual(canceled(Array(3).fill("refs/heads/main")), []));
test("a new push to a pull request cancels the old runs", () => assert.deepEqual(canceled(Array(3).fill("refs/pull/7/merge")), [1, 2]));
test("two pull requests do not cancel each other", () => assert.deepEqual(canceled(["refs/pull/7/merge", "refs/pull/8/merge"]), []));
