// The push simulator (hq#2853). Run with: node --test tests/hq-2853-push-simulator.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../tools/push-simulator/sim.js");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

const min = (list) => list.map((m) => m * 60);
const job = (length, extra) => Object.assign({ length: length * 60, jobs: 1, mills: 6, rule: "used" }, extra);
// One line per run, in minutes: "start-end result"
const show = (pushes, length, mode) => S.simulate(min(pushes), length * 60, mode)
  .map((r) => (r.start === null ? "x" : r.start / 60) + "-" + r.end / 60 + " " + r.result);
const total = (pushes, length, mode, extra) => S.totals(S.simulate(min(pushes), length * 60, mode), job(length, extra));

test("the example on the page, worked by hand", () => {
  const p = [0, 4, 8, 12];
  assert.deepEqual(show(p, 10, "none"), ["0-10 finished", "4-14 finished", "8-18 finished", "12-22 finished"]);
  // Run 2 waits from 4 and is replaced at 8. Run 3 starts at 10. Run 4 waits from 12 to 20.
  assert.deepEqual(show(p, 10, "wait"), ["0-10 finished", "x-8 dropped", "10-20 finished", "20-30 finished"]);
  assert.deepEqual(show(p, 10, "cancel"), ["0-4 canceled", "4-8 canceled", "8-12 canceled", "12-22 finished"]);
  const three = { jobs: 3 };
  assert.deepEqual(total(p, 10, "none", three), { minutes: 120, mills: 720, finished: 4, canceled: 0, dropped: 0, first: 600, last: 1320 });
  assert.deepEqual(total(p, 10, "wait", three), { minutes: 90, mills: 540, finished: 3, canceled: 0, dropped: 1, first: 600, last: 1800 });
  assert.deepEqual(total(p, 10, "cancel", three), { minutes: 66, mills: 396, finished: 1, canceled: 3, dropped: 0, first: 1320, last: 1320 });
});

test("a run that ends as the next push arrives has finished", () => {
  for (const mode of S.MODES) assert.deepEqual(show([0, 10, 20], 10, mode), ["0-10 finished", "10-20 finished", "20-30 finished"]);
  // The waiting run starts at 10, so the push at 10 waits behind it and drops nothing.
  assert.deepEqual(show([0, 5, 10], 10, "wait"), ["0-10 finished", "10-20 finished", "20-30 finished"]);
});

test("uneven pushes, and a line that empties before the next push", () => {
  assert.deepEqual(show([0, 1, 2, 50], 10, "wait"), ["0-10 finished", "x-2 dropped", "10-20 finished", "50-60 finished"]);
  assert.deepEqual(show([0, 1, 2, 50], 10, "cancel"), ["0-1 canceled", "1-2 canceled", "2-12 finished", "50-60 finished"]);
});

test("part minutes round up for each job, and the canceled rule is a choice", () => {
  const p = [0, 2.5];
  assert.equal(total(p, 9.2, "none", { jobs: 2 }).minutes, 40);
  assert.equal(total(p, 9.2, "cancel", { jobs: 2 }).minutes, 26);
  assert.equal(total(p, 9.2, "cancel", { jobs: 2, rule: "extra" }).minutes, 28);
  assert.equal(total(p, 9.2, "cancel", { jobs: 2, rule: "free" }).minutes, 20);
  // The extra minute never bills more than the full job would have.
  assert.equal(total([0, 9], 9.2, "cancel", { rule: "extra" }).minutes, 20);
});

test("the count while it plays starts at 0, matches by hand, and ends on the total", () => {
  const runs = S.simulate(min([0, 4, 8, 12]), 600, "cancel"), at = (m, rule) => S.bill(runs, m * 60, job(10, { rule })).minutes;
  assert.equal(at(0, "used"), 0);
  assert.equal(at(3.5, "used"), 4);
  assert.equal(at(9, "used"), 9);
  assert.equal(at(9, "free"), 1);
  assert.equal(at(22, "used"), S.totals(runs, job(10)).minutes);
  assert.deepEqual([3, 4, 12, 22].map((m) => S.stateAt(runs[1], m * 60)), ["before", "running", "canceled", "canceled"]);
  const wait = S.simulate(min([0, 4, 8, 12]), 600, "wait");
  assert.deepEqual([4, 8].map((m) => S.stateAt(wait[1], m * 60)), ["waiting", "dropped"]);
});

test("the steps name what happens", () => {
  const all = {};
  for (const m of S.MODES) all[m] = S.simulate(min([0, 4, 8, 12]), 600, m);
  assert.deepEqual(S.moments(all).map((t) => t / 60), [0, 4, 8, 10, 12, 14, 18, 20, 22, 30]);
  assert.equal(S.whatHappens(all.none, 240), "Run 2 starts.");
  assert.equal(S.whatHappens(all.wait, 480), "Run 2 is dropped. Run 3 waits.");
  assert.equal(S.whatHappens(all.wait, 600), "Run 1 finishes. Run 3 starts.");
  assert.equal(S.whatHappens(all.cancel, 480), "Run 2 is canceled. Run 3 starts.");
  assert.equal(S.whatHappens(all.cancel, 600), "No change.");
});

test("rules that hold for any set of pushes", () => {
  let seed = 7;
  const rand = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let k = 0; k < 3000; k++) {
    const length = 6 + rand(1500), pushes = [0];
    for (let i = rand(12); i > 0; i--) pushes.push(pushes[pushes.length - 1] + 6 + rand(900));
    const j = { length, jobs: 1 + rand(5), mills: 6, rule: "used" }, t = {};
    for (const mode of S.MODES) {
      const runs = S.simulate(pushes, length, mode);
      t[mode] = S.totals(runs, j);
      assert.equal(runs.length, pushes.length);
      assert.equal(runs[runs.length - 1].result, "finished", "the newest push always gets a result");
      assert.equal(t[mode].finished + t[mode].canceled + t[mode].dropped, pushes.length);
      for (const r of runs) {
        assert.ok(r.end >= r.pushed && (r.start === null) === (r.result === "dropped"));
        if (r.result === "finished") assert.equal(r.end - r.start, length);
        if (r.result === "canceled") assert.ok(r.end - r.start > 0 && r.end - r.start < length);
      }
      if (mode !== "none") {
        const ran = runs.filter((r) => r.start !== null);
        for (let i = 1; i < ran.length; i++) assert.ok(ran[i].start >= ran[i - 1].end, "one at a time, in order");
        for (const p of pushes) assert.ok(runs.filter((r) => S.stateAt(r, p) === "waiting").length <= (mode === "wait" ? 1 : 0));
      }
      let last = 0;
      for (let s = 0; s <= t[mode].last; s += 97) { const b = S.bill(runs, s, j).minutes; assert.ok(b >= last); last = b; }
      assert.ok(last <= t[mode].minutes);
    }
    assert.equal(t.none.minutes, pushes.length * Math.ceil(length / 60) * j.jobs);
    assert.ok(t.cancel.minutes <= t.none.minutes && t.wait.minutes <= t.none.minutes);
    assert.equal(t.cancel.last, t.none.last);
    assert.ok(t.wait.last >= t.cancel.last);
    for (const rule of ["extra", "free"]) {
      const other = S.totals(S.simulate(pushes, length, "cancel"), Object.assign({}, j, { rule })).minutes;
      assert.ok(other <= t.none.minutes && (rule === "extra" ? other >= t.cancel.minutes : other <= t.cancel.minutes));
    }
  }
});

test("the summary is honest when canceling saves nothing or waiting is cheaper", () => {
  const say = (p, length, times, extra) => {
    const t = {};
    for (const m of S.MODES) t[m] = total(p, length, m, extra);
    return S.verdict(t, times);
  };
  let v = say([0, 4, 8, 12], 10, 60, { jobs: 3 });
  assert.equal(v.main, "Canceling old runs brings this from 120 to 66 billed minutes, $0.32 less at list price. Over 60 times a month, that is $19.44.");
  assert.equal(v.more, "Canceling has a price: no run finishes until minute 22. With no rule, the first result is in at minute 10.");
  assert.match(say([0], 10, 60).main, /saves nothing here\. With one push/);
  assert.match(say([0, 30], 10, 60).main, /saves nothing here\. Each run is done/);
  assert.match(say([0, 9.5], 10, 60).main, /saves nothing here\. It stops 1 run, but once each job is rounded up/);
  assert.match(say([0, 0.3], 0.9, 60).main, /saves nothing here\. It stops 1 run/);
  v = say(Array.from({ length: 12 }, (_, i) => i / 2), 5, 1); // 11 canceled at 1 each + 5 = 16, against 3 full runs
  assert.match(v.more, /^Waiting in line costs the least here, \$0\.09 against \$0\.10, because a dropped run never starts\. The newest push gets its result at minute 15, not minute 10\.5\./);
});

test("boxes take the numbers they say they take", () => {
  assert.deepEqual(["10", "0.5", ".5", "10.0", "4."].map((v) => S.seconds(v, 600)), [600, 30, 30, 600, 240]);
  for (const bad of ["", "0", "1,0", "1,5", "0.05", "1.25", "-1", "601", "ten", "1e2", "."]) assert.equal(S.seconds(bad, 600), null, bad);
  assert.equal(S.seconds("0.1", 600), 6);
  assert.deepEqual(["1", "12", "13", "0", "1.5", ""].map((v) => S.whole(v, 12)), [1, 12, null, null, null, null]);
  assert.deepEqual([0, 30, 246, 72000].map(S.clock), ["0", "0.5", "4.1", "1,200"]);
  assert.ok(S.axisStep(1800, 6) === 300 && 432000 / S.axisStep(432000, 3) <= 3);
});

test("prices and money match the calculator page and estimator.js", () => {
  const calc = read("calculator/index.html"), page = read("tools/push-simulator/index.html");
  const theirs = [...calc.matchAll(/data-mills="(\d+)"/g)].map((m) => m[1]).sort();
  const ours = [...page.matchAll(/<option(?: data-limit="15")? data-mills="(\d+)">.*, \$([\d.]+) a minute</g)];
  for (const m of ours) assert.equal(Math.round(Number(m[2]) * 1000), Number(m[1]));
  assert.equal(ours.length, 11);
  assert.deepEqual(ours.map((m) => m[1]).sort(), theirs);
  const E = require("../estimator.js");
  for (const n of [0, 5, 396, 12345, 98765432]) assert.equal(S.money(n), E.money(n));
  assert.equal(S.money(2), "under $0.01");
  const e = E.estimate([{ label: "x", mills: 6, minutes: 66 }], 12);
  assert.equal(e.total, total([0, 4, 8, 12], 10, "cancel", { jobs: 3 }).mills);
});

test("the page keeps to the content policy and the YAML is the YAML we checked", () => {
  const page = read("tools/push-simulator/index.html");
  assert.ok(!/ style=| on[a-z]+=/.test(page));
  assert.ok(!/[\u2013\u2014]/.test(page + read("tools/push-simulator/sim.js") + read("tools/push-simulator/sim.css")));
  const code = [...page.matchAll(/<code id="yaml-[a-z]+">([\s\S]*?)<\/code>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  assert.deepEqual(code, [
    "concurrency:\n  group: ${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.run_id || github.ref }}\n  cancel-in-progress: true",
    "concurrency:\n  group: deploy-production\n  cancel-in-progress: false"
  ]);
});
