// The "cancel old runs" advice fits how each pull request event works (hq#2774).
// Read on December 28, 2026: GITHUB_REF is the default branch on pull_request_target, and
// both events run by default for opened, synchronize and reopened.
// https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows
// Run: node --test tests/hq-2774-checker-pr-events.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../workflow-rules.js");
const yaml = require("../js-yaml.js");

const JOB = "jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make\n";
const find = (src, code = "NO-CANCEL") => rules.check(src, yaml).findings.find((f) => f.code === code);

// The group a run gets. GitHub's && and || give back an operand, as they do in JavaScript.
function group(fix, github) {
  return yaml.load(fix).concurrency.group.replace(/\$\{\{(.*?)\}\}/g, (all, expr) =>
    new Function("github", "return " + expr.replace("event.pull_request.number", "event.pull_request?.number"))(github));
}
const target = (number, run_id) => ({ workflow: "CI", ref: "refs/heads/main", run_id, event: { pull_request: { number } } });
const push = (run_id) => ({ workflow: "CI", ref: "refs/heads/main", run_id, event: {} });

test("on pull_request_target the fix cancels the same pull request's old run, and no other", () => {
  for (const on of ["on: pull_request_target", "on:\n  push:\n    branches: [main]\n  pull_request_target:"]) {
    const { fix, why } = find(`${on}\n${JOB}`);
    assert.equal(group(fix, target(7, 1)), group(fix, target(7, 2)), "two commits on one pull request share a group");
    assert.notEqual(group(fix, target(7, 1)), group(fix, target(8, 2)), "two pull requests do not");
    assert.notEqual(group(fix, push(1)), group(fix, push(2)), "each run on main keeps its own");
    assert.match(why, /`group: [^`]*github\.event\.pull_request\.number \|\| github\.ref \}\}` and `cancel-in-progress: \$\{\{ startsWith\(github\.event_name, 'pull_request'\) \}\}`/);
    for (const code of ["NO-CANCEL", "MAIN-CANCEL"]) assert.equal(find(`${on}\n${fix}\n${JOB}`, code), undefined, code);
  }
  assert.match(find(`on: pull_request_target\nconcurrency: "x-\${{ github.ref }}"\n${JOB}`).fix, /pull_request\.number/);
});

test("a pull request event that new commits do not start is not told that old runs keep going", () => {
  for (const event of ["pull_request", "pull_request_target"]) {
    for (const types of ["[opened]", "[closed]", "labeled"]) {
      assert.equal(find(`on:\n  ${event}:\n    types: ${types}\n${JOB}`), undefined, `${event} ${types}`);
    }
    assert.equal(find(`on:\n  ${event}:\n    types: [opened, synchronize]\n${JOB}`).level, 1);
  }
  // The pushes to main are still there to look at, with the advice for a fixed branch list.
  const both = find(`on:\n  push:\n    branches: [main]\n  pull_request:\n    types: [closed]\n${JOB}`);
  assert.equal(both.level, 2);
  assert.match(both.why, /If every run matters, leave the block out\./);
});
