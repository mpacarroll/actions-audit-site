// Run with: node --test tests/hq-2857-tool-fixes.test.js
// Faults a second reader found in four of the free tools (hq#2857). Limits and prices are
// GitHub's own, read on December 28, 2026 in its public docs source (github/docs, commit
// 4810584): the 5 minute schedule, 0 to 6 for the day of the week, the 6 hour job limit, 15 minutes on
// the 1-core runner, and larger runners on Team and Enterprise Cloud only.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const rules = require("../workflow-rules.js");
const yaml = require("../js-yaml.js");
const C = require("../tools/cron-cost/cron.js");
const S = require("../tools/push-simulator/sim.js");
const B = require("../tools/fix-builder/builder.js");
const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

const JOB = "jobs:\n  a:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    steps:\n      - run: make\n";
const find = (src, code) => rules.check(src, yaml).findings.find((f) => f.code === code);

test("checker: a push filter that can match a pull request's branch is a possible double run", () => {
  const twice = (push) => find(`on:\n  push:\n    ${push}\n  pull_request:\n${JOB}`, "DOUBLE-FIRE");
  for (const push of ["branches-ignore: [gh-pages]", "branches: [main, 'feature/**']"]) {
    assert.equal(twice(push)?.level, 2, push);
    assert.match(twice(push).title, /may start/);
  }
  for (const push of ["branches: [main]", "branches: [main, '!wip/**']", "branches-ignore: ['**']", "tags: ['v*']"]) assert.equal(twice(push), undefined, push);
  assert.match(twice("branches: [master, 'feature/**']").fix, /branches: \[master\]/);
  assert.equal(find("on: [push, pull_request]\n" + JOB, "DOUBLE-FIRE").level, 1);
});

test("checker: a schedule is counted once every 5 minutes at most, and says so", () => {
  const timer = (cron) => find(`on:\n  schedule:\n    - cron: '${cron}'\n${JOB}`, "SCHEDULE");
  assert.match(timer("* * * * *").title, /about 8,640 times a month/);
  assert.match(timer("* * * * *").why, /asks for about 43,200, but GitHub starts a schedule once every 5 minutes at most/);
  assert.doesNotMatch(timer("*/5 * * * *").why, /asks for/);
  assert.equal(rules.runsPerMonth("0 0 * * 7"), null, "GitHub's days are 0 to 6");
  for (const cron of ["* * * * *", "*/2 * * * *", "*/7 * * * *", "0-4 * * * *", "0 6 * * *"]) {
    assert.equal(rules.runsPerMonth(cron), C.parse(cron).times.length * 30, `${cron}: both tools count the same day`);
  }
});

test("checker: the 1-core runner stops at 15 minutes, so it cannot be stuck for hours", () => {
  const on = (runner) => find("on: workflow_dispatch\n" + JOB.replace("ubuntu-latest", runner).replace("    timeout-minutes: 5\n", ""), "TIMEOUT");
  assert.equal(on("ubuntu-slim"), undefined);
  assert.ok(on("ubuntu-latest"));
});

test("checker: the concurrency block names the file's own main branch and never cancels it", () => {
  const block = (on) => find(on + "\n" + JOB, "NO-CANCEL");
  const master = block("on:\n  push:\n    branches: [master]\n  pull_request:");
  assert.deepEqual(yaml.load(master.fix).concurrency, { group: "${{ github.workflow }}-${{ github.ref == 'refs/heads/master' && github.run_id || github.ref }}", "cancel-in-progress": true });
  assert.match(master.why, /so deploys take turns/);
  assert.match(block("on: pull_request").why, /If your main branch is not called `main`, change the name\./);
  assert.match(block("on:\n  push:\n    branches: [master]").fix, /github\.ref != 'refs\/heads\/master'/);
});

test("checker: the page says the result is the example's when it cannot check a file", () => {
  assert.match(read("tools/workflow-checker/index.html"), /<noscript><p class="notice">This page needs JavaScript[^<]*example only/);
});

test("cron: every minute is priced at GitHub's 5 minute interval", () => {
  const month = C.perMonth(C.parse("* * * * *"));
  assert.equal(month, C.perMonth(C.parse("*/5 * * * *")));
  assert.equal(C.money(C.cost(month, { minutes: 3, jobs: 1, mills: 6 }).mills), "$157.78");
  assert.equal(C.parse("0-4 * * * *").times.length, 24);
  const first = C.next(C.parse("*/2 * * * *"), Date.parse("2027-01-01T00:00:00Z"), 3).map((t) => new Date(t).toISOString().slice(11, 16));
  assert.deepEqual(first, ["00:06", "00:12", "00:18"], "the list of next runs follows the same count");
  assert.equal(C.describe(C.parse("0,2 6 * * *")), "At 06:00 and 06:02, every day, UTC.", "the words still say what the line says");
  assert.match(C.notes(C.parse("* * * * *"), 0).join(), /leave out any time less than 5 minutes after/);
});

test("cron and push simulator: a comma is read only between groups of three digits", () => {
  assert.deepEqual(["1,5", "1 5", "1,50"].map(C.wholeMinutes), [null, null, null]);
  assert.deepEqual(["1.5", "0.2", "1,000", "0"].map(C.wholeMinutes), [2, 1, 1000, null]);
  assert.deepEqual(["1,5", "1,000", "1,001", "2.5"].map(C.wholeJobs), [null, 1000, null, null]);
  assert.deepEqual(["1,5", "1 5"].map((v) => S.seconds(v, 600)), [null, null]);
  assert.deepEqual(["1,0", "1,000", "10,000"].map((v) => S.whole(v, 10000)), [null, 1000, 10000]);
});

test("cron and push simulator: no job runs past GitHub's limit for its runner", () => {
  assert.equal(C.minutesProblem(360, 360), "");
  assert.match(C.minutesProblem(1000, 360), /stops a job at 360 minutes/);
  assert.match(C.minutesProblem(16, 15), /stops a job at 15 minutes/);
  assert.match(C.minutesProblem(null, 360), /above 0/);
  assert.equal(S.lengthProblem(15 * 60, 15), "");
  assert.match(S.lengthProblem(60 * 60, 15), /stops a job at 15 minutes/);
  for (const page of ["cron-cost", "push-simulator"]) {
    const limited = read(`tools/${page}/index.html`).match(/<option data-limit="15"[^\n]*/g);
    assert.equal(limited.length, 1, page);
    assert.match(limited[0], /Linux, 1-core/, page);
  }
});

test("cron: larger runners are refused on Free and Pro", () => {
  for (const plan of ["free", "pro"]) assert.match(C.planProblem(plan, true), /Team or Enterprise Cloud/);
  for (const plan of ["team", "enterprise"]) assert.equal(C.planProblem(plan, true), "");
  assert.equal(C.planProblem("free", false), "");
  const larger = [...read("tools/cron-cost/index.html").matchAll(/<option data-larger data-mills="\d+">([^$]*), /g)].map((m) => m[1]);
  assert.deepEqual(larger, ["Linux, 4-core", "Linux, 8-core", "Linux, 16-core", "Windows, 8-core", "macOS, 12-core", "macOS, 5-core (M2 Pro)"]);
});

test("cron: an anchor is read, and tabs are refused as YAML refuses them", () => {
  assert.equal(C.read("- cron: &a \"0 1 * * *\"")[0].text, "0 1 * * *");
  assert.throws(() => C.read("schedule:\n\t- cron: '0 1 * * *'"), /tabs/);
  assert.equal(C.read("0\t1 * * *")[0].text, "0 1 * * *", "a tab between bare fields is fine");
});

test("fix builder: it says when nothing in the file makes the folder it uploads", () => {
  const build = (more) => B.build({ fixes: { retention: true }, language: "node", manager: "npm", branch: "main", file: "ci.yml", version: "24", artifactPath: "dist", retention: "7", required: "no", deploys: "no", ...more });
  const node = build({});
  assert.ok(node.ok, JSON.stringify(node.errors));
  assert.match(node.warnings.map((w) => w.title).join(), /Nothing in the full workflow builds dist\./);
  assert.match(node.yaml, /npm test\n +# Add your build command here, unless the tests already create dist\.\n +- uses: actions\/upload-artifact/);
  const maven = build({ language: "java", manager: "maven", version: "21", artifactPath: "target" });
  assert.ok(maven.ok, JSON.stringify(maven.errors));
  assert.doesNotMatch(maven.warnings.map((w) => w.title).join(), /Nothing in the full workflow/);
});
