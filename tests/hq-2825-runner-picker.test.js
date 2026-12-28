// Run with: node --test tests/hq-2825-runner-picker.test.js
// Expected values are worked out by hand from GitHub's prices, not by the code under test.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const p = require("../tools/runner-picker/picker.js");
const runner = (id) => p.RUNNERS.find((r) => r.id === id);
const need = (o) => Object.assign({ os: "any", arch: "any", larger: true }, o);
const job = (o) => Object.assign({ current: "linux", minutes: 10, runs: 400, isPublic: false, need: need() }, o);
const find = (result, id) => result.can.find((x) => x.runner.id === id);

test("a part minute is billed as a whole one", () => {
  const cases = { "10": 10, "8.5": 9, "10.01": 11, ".5": 1, "8m 30s": 9, "8m0s": 8, "10m 1s": 11, "45s": 1, "60s": 1, "61s": 2, "1h 5m": 65, " 1H ": 60 };
  for (const [text, want] of Object.entries(cases)) assert.equal(p.billed(text), want, text);
  for (const text of ["", " ", "0", "0s", "-1", "8:30", "8,5", "ten", "1e3", "5 5", "m"]) assert.equal(p.billed(text), null, text);
});

test("runs and dollars", () => {
  assert.equal(p.runs("1,200"), 1200);
  for (const text of ["", "0", "1.5", "1,2", "1000001", "x"]) assert.equal(p.runs(text), null, text);
  assert.equal(p.plain("$1,250.50"), 1250.5);
  assert.equal(p.plain("-4"), null);
  assert.equal(p.money(0), "$0.00");
  assert.equal(p.money(54), "$0.054");
  assert.equal(p.money(60), "$0.06");
  assert.equal(p.perMinute(50), "$0.050");
  assert.equal(p.money(1234560), "$1,234.56");
});

test("break-even by hand", () => {
  // [current mills x billed minutes, other runner, minutes allowed, costs the same there]
  const cases = [
    [60, "linux-4", 5, true], // 0.060 / 0.012 = 5
    [54, "linux-4", 4, false], // 0.054 / 0.012 = 4.5
    [60, "linux-8", 2, false], // 0.060 / 0.022 = 2.72
    [60, "linux-arm", 12, true], // 0.060 / 0.005 = 12, slower is allowed
    [60, "linux-arm-4", 7, false], // 0.060 / 0.008 = 7.5
    [60, "linux-2-l", 10, true], // same price
    [1240, "macos-l", 16, false], // 20 x 0.062 = 1.24; / 0.077 = 16.1
    [1240, "macos-xl", 12, false], // 1.24 / 0.102 = 12.15
  ];
  for (const [cost, id, minutes, same] of cases) {
    assert.deepEqual(p.breakEven(cost, runner(id), false), { kind: "minutes", minutes, same }, id);
  }
  assert.equal(p.breakEven(6, runner("linux-4"), false).kind, "never"); // a 1 minute job
  assert.equal(p.breakEven(60, runner("linux-96"), false).kind, "never");
});

test("the break-even is exact: one more minute always costs more", () => {
  for (const r of p.RUNNERS) for (let cost = 1; cost < 3000; cost += 7) {
    const be = p.breakEven(cost, r, false);
    if (be.kind === "any") assert.ok(r.limit * r.mills <= cost);
    else { assert.ok(be.minutes * r.mills <= cost); assert.ok((be.minutes + 1) * r.mills > cost); }
  }
});

test("a time limit caps the break-even", () => {
  // 0.060 / 0.002 = 30 minutes, but the 1-core runner stops at 15.
  assert.deepEqual(p.breakEven(60, runner("linux-slim"), false), { kind: "any", minutes: 15 });
  assert.deepEqual(p.breakEven(24, runner("linux-slim"), false), { kind: "minutes", minutes: 12, same: true });
  const r = p.compare(job());
  assert.match(p.atTime(r, find(r, "linux-slim"), 16, 400), /stops a job at 15 minutes/);
});

test("the saving at a typed time", () => {
  const r = p.compare(job()); // 10 x 0.006 x 400 = 24.00
  assert.equal(r.now.month, 24000);
  const four = find(r, "linux-4");
  assert.equal(p.atTime(r, four, 4, 400), "At 4 billed minutes: $19.20 a month, $4.80 less than now.");
  assert.equal(p.atTime(r, four, 5, 400), "At 5 billed minutes: $24.00 a month, the same as now.");
  assert.equal(p.atTime(r, four, 6, 400), "At 6 billed minutes: $28.80 a month, $4.80 more than now.");
});

test("public repositories: standard is free, larger is billed", () => {
  const r = p.compare(job({ isPublic: true }));
  assert.equal(r.now.month, 0);
  assert.equal(find(r, "linux-4").breakEven.kind, "now-free");
  assert.equal(find(r, "linux-arm").breakEven.kind, "free");
  const large = p.compare(job({ isPublic: true, current: "linux-4" }));
  assert.equal(large.now.month, 48000);
  assert.equal(find(large, "linux").breakEven.kind, "free");
});

test("runners that cannot do the job are left out with a reason", () => {
  const mac = p.compare(job({ current: "macos", need: need({ os: "macOS" }) }));
  assert.deepEqual(mac.can.map((x) => x.runner.id), ["macos-l", "macos-xl"]);
  assert.match(mac.cannot.find((x) => x.runner.id === "linux-4").why, /needs macOS/);
  assert.equal(p.blocked(runner("macos"), need({ arch: "x64" })), "");
  assert.match(p.blocked(runner("linux-arm"), need({ arch: "x64" })), /needs x64/);
  assert.match(p.blocked(runner("linux-4"), need({ larger: false })), /Team or Enterprise Cloud/);
  for (const r of [mac, p.compare(job())]) assert.equal(r.can.length + r.cannot.length + 1, p.RUNNERS.length);
});

test("self-hosted sums", () => {
  const r = p.compare(job({ current: "macos", minutes: 20 })); // 1.24 a job, 496.00 a month
  const costs = { machine: 50, power: 5, hours: 2, rate: 60 }; // 175.00
  const s = p.selfHosted(r, costs, 400);
  assert.equal(s.total, 175000);
  assert.match(s.lines[0], /\$175\.00 a month\. That is \$321\.00 less/);
  assert.match(s.lines[1], /from 142 jobs a month/); // 175 / 1.24 = 141.1
  assert.equal(s.lines.length, 2);
  assert.equal(p.selfHosted(r, { machine: null, power: null, hours: null, rate: null }, 400).total, null);
  assert.match(p.selfHosted(r, { machine: 5, power: 0, hours: 1, rate: null }, 400).lines[0], /hour of your time/);
  assert.match(p.selfHosted(r, { machine: 5, power: null, hours: 0, rate: null }, 400).lines[2], /counted as \$0: power\.$/);
  // 0.06 a job: 175 needs 2,917 jobs, 29,170 minutes, which fits. 300 needs 5,000, 50,000 minutes, which does not.
  const linux = p.compare(job());
  assert.equal(p.selfHosted(linux, costs, 400).lines.length, 2);
  assert.match(p.selfHosted(linux, { machine: 300, power: 0, hours: 0, rate: 0 }, 400).lines[2], /cannot fit/);
  assert.match(p.selfHosted(p.compare(job({ isPublic: true })), costs, 400).lines[1], /free where it runs now/);
});

test("prices agree with the calculator page", () => {
  const html = fs.readFileSync(path.join(__dirname, "../calculator/index.html"), "utf8");
  const ids = { linux: "linux", "linux-arm": "linux-arm", "linux-slim": "linux-slim", windows: "windows", macos: "macos", "linux-4": "linux-4", "linux-8": "linux-8", "linux-16": "linux-16", "windows-8": "windows-8", "macos-12": "macos-l", "macos-5": "macos-xl" };
  const rows = [...html.matchAll(/id="m-([\w-]+)"[^>]*data-mills="(\d+)"/g)];
  assert.equal(rows.length, 11);
  for (const [, id, mills] of rows) assert.equal(runner(ids[id]).mills, Number(mills), id);
});
