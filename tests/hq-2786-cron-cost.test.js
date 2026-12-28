// Run with: node --test tests/hq-2786-cron-cost.test.js
// The expected counts and dates were worked out from the calendar, for the reason beside
// each one. They were not copied from cron.js output.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../tools/cron-cost/cron.js");
const at = (s) => Date.parse(s + (s.length === 10 ? "T00:00:00Z" : ":00Z"));
const iso = (t) => new Date(t).toISOString().slice(0, 16);

// Runs in a whole month: from one minute before it starts to its last minute.
const KNOWN = [
  // [cron, first day, first day after, runs, why]
  ["*/5 * * * *", "2027-01-01", "2027-01-31", 8640, "12 an hour, 24 hours, 30 days"],
  ["*/15 * * * *", "2027-01-01", "2027-02-01", 2976, "96 a day, 31 days"],
  ["0 * * * *", "2027-02-01", "2027-03-01", 672, "24 a day, 28 days"],
  ["0 0 * * *", "2028-02-01", "2028-03-01", 29, "leap February"],
  ["20/15 * * * *", "2027-01-01", "2027-01-02", 72, "minutes 20, 35 and 50"],
  ["15 4,5 * * *", "2027-01-01", "2027-02-01", 62, "GitHub's example, twice a day"],
  ["2,10 4,5 * * *", "2027-01-01", "2027-01-02", 4, "GitHub's example"],
  ["30 4-6 * * *", "2027-01-01", "2027-01-02", 3, "GitHub's example"],
  ["30 5 * * 1-5", "2027-01-01", "2027-02-01", 21, "January 2027 has 21 weekdays"],
  ["30 5 * * MON-FRI", "2027-02-01", "2027-03-01", 20, "February 2027 is four whole weeks"],
  ["30 5,17 * * 2,4", "2027-02-01", "2027-03-01", 16, "8 days, twice"],
  ["0 0 31 * *", "2027-01-01", "2028-01-01", 7, "seven months have a 31st"],
  ["0 0 30 * *", "2027-01-01", "2028-01-01", 11, "every month but February"],
  ["0 0 29 * *", "2027-01-01", "2028-01-01", 11, "2027 is not a leap year"],
  ["0 0 29 * *", "2028-01-01", "2029-01-01", 12, "2028 is a leap year"],
  ["0 0 29 2 *", "2027-01-01", "2037-01-01", 3, "2028, 2032 and 2036"],
  ["0 0 31 2 *", "2027-01-01", "2037-01-01", 0, "never"],
  ["0 0 31 4,6,9,11 *", "2027-01-01", "2028-01-01", 0, "30-day months have no 31st"],
  ["0 0 */2 * *", "2027-01-01", "2027-02-01", 16, "1, 3, ... 31"],
  ["0 0 */2 * *", "2027-02-01", "2027-03-01", 14, "1, 3, ... 27"],
  ["0 0 10-20/5 * *", "2027-01-01", "2027-02-01", 3, "10, 15 and 20"],
  ["10-30/7 * * * *", "2027-01-01", "2027-01-02", 72, "minutes 10, 17 and 24"],
  ["*/7 * * * *", "2027-01-01", "2027-01-02", 193, "0, 7, ... 56 is nine in the first hour, then 0 comes 4 minutes after 56, so eight in each of 23 hours"],
  ["0 */5 * * *", "2027-01-01", "2027-01-02", 5, "0, 5, 10, 15 and 20"],
  ["0 9-17 * * 1-5", "2027-02-01", "2027-03-01", 180, "nine hours, 20 weekdays"],
  ["0 0 1,15 * 1", "2027-02-01", "2027-03-01", 4, "Mondays 1, 8, 15, 22 already hold both dates"],
  ["0 0 13 * 5", "2027-01-01", "2027-02-01", 6, "Fridays 1, 8, 15, 22, 29 and the 13th"],
  ["0 0 1 JAN,JUL *", "2027-01-01", "2028-01-01", 2, "month names"],
  ["0 0 * 1 SUN", "2027-01-01", "2028-01-01", 5, "January 3, 10, 17, 24, 31"],
  ["0 0 1-7 * */7", "2027-01-01", "2028-01-01", 12, "first Sunday of each month, when a star field means both"],
  ["0 0 * * 0-6/3", "2027-02-01", "2027-03-01", 12, "Sunday, Wednesday, Saturday"],
  ["5,5,5 1 * * *", "2027-01-01", "2027-01-02", 1, "repeats count once"]
];
for (const [cron, from, to, runs, why] of KNOWN) {
  test(`${cron} from ${from}: ${runs} (${why})`, () => {
    assert.equal(C.countBetween(C.parse(cron), at(from) - 1, at(to) - 1), runs);
  });
}

test("typical month averages match the calendar", () => {
  const near = (cron, n) => assert.ok(Math.abs(C.perMonth(C.parse(cron)) - n) < 1e-9, `${cron}: ${C.perMonth(C.parse(cron))}`);
  near("0 0 * * *", 146097 / 4800); // days in 400 years over months in 400 years
  near("*/5 * * * *", 288 * 146097 / 4800);
  near("0 0 * * 1", 20871 / 4800); // 146097 / 7
  near("0 0 1 * *", 1);
  near("0 0 31 * *", 7 / 12);
  near("0 0 29 2 *", 97 / 4800);
  near("0 0 13 * 5", (4800 + 20871 - 688) / 4800); // 688 Friday the 13ths in the cycle
  near("0 0 30 2 *", 0);
});

test("next runs", () => {
  const next = (cron, from, tz) => C.next(C.parse(cron, tz), at(from), 5).map(iso);
  assert.deepEqual(next("0 0 29 2 *", "2026-12-28"), ["2028-02-29T00:00", "2032-02-29T00:00", "2036-02-29T00:00", "2040-02-29T00:00", "2044-02-29T00:00"]);
  assert.deepEqual(next("0 0 31 * *", "2026-12-28"), ["2026-12-31T00:00", "2027-01-31T00:00", "2027-03-31T00:00", "2027-05-31T00:00", "2027-07-31T00:00"]);
  assert.deepEqual(next("30 5 * * 1-5", "2026-12-31T05:30"), ["2027-01-01T05:30", "2027-01-04T05:30", "2027-01-05T05:30", "2027-01-06T05:30", "2027-01-07T05:30"]);
  assert.deepEqual(next("0 0 31 2 *", "2026-12-28"), []);
});

test("time zones and clock changes", () => {
  const next = (cron, from, tz, n) => C.next(C.parse(cron, tz), at(from), n).map(iso);
  // New York is UTC-5 in winter. Clocks go forward on March 14 and back on November 7, 2027.
  assert.deepEqual(next("30 5 * * 1-5", "2027-01-04", "America/New_York", 1), ["2027-01-04T10:30"]);
  // GitHub: a 2:30 AM schedule advances to 3:00 AM, which is 07:00 UTC.
  assert.deepEqual(next("30 2 * * *", "2027-03-13", "America/New_York", 3), ["2027-03-13T07:30", "2027-03-14T07:00", "2027-03-15T06:30"]);
  assert.deepEqual(next("30 1 * * *", "2027-11-07", "America/New_York", 2), ["2027-11-07T05:30", "2027-11-08T06:30"]);
  assert.deepEqual(next("0 9 * * 1", "2027-01-01", "Asia/Tokyo", 1), ["2027-01-04T00:00"]);
  assert.deepEqual(next("0 1 1 * *", "2026-12-31T12:00", "Pacific/Auckland", 1), ["2027-01-31T12:00"]);
  assert.deepEqual(next("0 0 * * *", "2027-01-01", "Asia/Kolkata", 1), ["2027-01-01T18:30"]);
  assert.throws(() => C.parse("0 0 * * *", "Mars/Base"), /time zone/);
  assert.throws(() => C.parse("0 0 * * *", "PST"), /IANA/);
});

test("plain words", () => {
  const says = (cron, text, tz) => assert.equal(C.describe(C.parse(cron, tz)), text);
  says("*/5 * * * *", "Every 5 minutes, UTC.");
  says("0 * * * *", "At the start of every hour, UTC.");
  says("0 6 * * *", "At 06:00, every day, UTC.");
  says("30 5 * * 1-5", "At 05:30, every Monday to Friday, America/New_York time.", "America/New_York");
  says("20/15 * * * *", "At minutes 20, 35 and 50 of the hour, every hour, UTC.");
  says("*/10 9-17 * * 1,3", "Every 10 minutes, in hours 9 to 17 of the 24-hour clock, every Monday and Wednesday, UTC.");
  says("0 0 13 * 5", "At 00:00, on day 13 of the month, and also on every Friday, UTC.");
  says("0 0 1 1,7 *", "At 00:00, on day 1 of the month, in January and July, UTC.");
});

test("syntax GitHub does not support gets a useful error", () => {
  const no = (cron, re) => assert.throws(() => C.parse(cron), re, cron);
  no("@daily", /0 0 \* \* \*/);
  no("@reboot", /shortcuts/);
  no("0 0 6 * * *", /seconds/);
  no("0 6 1, 15 * *", /spaces next to the commas/);
  no("0 6 * *", /has 4/);
  no("0 0 L * *", /last day/);
  no("0 0 * * 5L", /last day/);
  no("0 0 15W * *", /nearest weekday/);
  no("0 0 ? * 1", /\?/);
  no("0 0 * * 1#2", /nth weekday/);
  no("H 0 * * *", /Jenkins/);
  no("60 * * * *", /0 to 59/);
  no("0 24 * * *", /0 to 23/);
  no("0 0 0 * *", /1 to 31/);
  no("0 0 * 13 *", /1 to 12/);
  no("0 0 * * 7", /SUN for Sunday/);
  no("0 0 * * 5-1", /5-6,0-1/);
  no("*/0 * * * *", /1 or more/);
  no("*/ * * * *", /1 or more/);
  no("1,,2 * * * *", /empty item/);
  no("1/2/3 * * * *", /valid step/);
  no("-5 * * * *", /valid range/);
  no("0 0 * * FUN", /SUN to SAT/);
  no("", /Enter a cron line/);
});

test("reads several lines and pieces of a workflow file", () => {
  const texts = (s) => C.read(s).map((c) => c.text + (c.timezone ? " " + c.timezone : ""));
  assert.deepEqual(texts("0 6 * * *\n\n# note\n0 7 * * 1  # Monday"), ["0 6 * * *", "0 7 * * 1"]);
  assert.deepEqual(texts("'0 6 * * *'"), ["0 6 * * *"]);
  assert.deepEqual(texts("name: Nightly\non:\n  schedule:\n    - cron: '30 5 * * 1,3' # early\n      timezone: \"America/New_York\"\n    # - cron: '0 0 * * *'\n    - cron: \"30 5,17 * * 2,4\"\njobs:\n  a:\n    steps:\n      - run: echo hi"), ["30 5 * * 1,3 America/New_York", "30 5,17 * * 2,4"]);
  assert.deepEqual(texts("- timezone: Asia/Tokyo\n  cron: '0 6 * * *'"), ["0 6 * * * Asia/Tokyo"]);
  assert.deepEqual(texts("schedule: [{cron: '0 6 * * *', timezone: UTC}, {cron: '0 7 * * *'}]"), ["0 6 * * * UTC", "0 7 * * *"]);
  assert.throws(() => C.read("0 6 * * *\n0 99 * * *"), /Line 2, 0 99 \* \* \*/);
  assert.throws(() => C.read(Array(21).fill("0 6 * * *").join("\n")), /up to 20/);
});

test("warnings", () => {
  const has = (cron, re, tz, now) => assert.ok(C.notes(C.parse(cron, tz), now || at("2027-01-01")).some((n) => re.test(n)), cron);
  has("* * * * *", /1 minute apart/);
  has("*/7 * * * *", /4 minutes apart/);
  has("58 23,0 * * *", /./, "America/New_York", at("2027-03-01"));
  has("0 0 13 * 5", /either one matches/);
  has("0 0 1-7 * */7", /does not say/);
  has("0 0 31 * *", /skipped/);
  has("0 0 30 2 *", /never runs/);
  assert.deepEqual(C.notes(C.parse("*/5 * * * *"), at("2027-01-01")), []);
  assert.equal(C.shortestGap(C.parse("0 0 * * 1")), Infinity);
  assert.equal(C.shortestGap(C.parse("0,58 0,23 * * *")), 2);
});

test("money: 8,640 runs of 3 minutes on Linux at $0.006 is $155.52", () => {
  const c = C.cost(8640, { minutes: 3, jobs: 1, mills: 6 });
  assert.equal(c.minutes, 25920);
  assert.equal(C.money(c.mills), "$155.52");
  assert.equal(C.wholeMinutes("2.1"), 3);
  assert.equal(C.wholeMinutes("0"), null);
  assert.equal(C.wholeMinutes("x"), null);
  assert.equal(C.wholeJobs("1.5"), null);
});

test("prices, plans and money format are the calculator's", () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
  const calc = read("calculator/index.html"), page = read("tools/cron-cost/index.html");
  const theirs = [...calc.matchAll(/data-mills="(\d+)" data-label="([^"]*)"/g)].map((m) => `${m[2]} ${m[1]}`);
  const ours = [...page.matchAll(/<option(?: data-larger| data-limit="15")? data-mills="(\d+)">(.*), \$([\d.]+) a minute</g)].map((m) => {
    assert.equal(Number(m[3]) * 1000, Number(m[1]));
    return `${m[2]} ${m[1]}`;
  });
  assert.equal(theirs.length, 11);
  assert.deepEqual(ours, theirs);
  const plans = (s) => [...s.matchAll(/data-included="(\d+)">([^<]*)/g)].map((m) => m[0]);
  assert.deepEqual(plans(page), plans(calc));
  assert.equal(C.money(1), "under $0.01");
  const E = require("../estimator.js");
  for (const n of [0, 5, 999, 12345, 98765432]) assert.equal(C.money(n), E.money(n));
});

test("suggestions run less often and drop in order", () => {
  const ideas = (cron, tz) => C.suggest(C.parse(cron, tz)).map((c) => c.text);
  assert.deepEqual(ideas("*/5 * * * *"), ["17 * * * *", "17 */6 * * *", "17 6 * * *"]);
  assert.deepEqual(ideas("30 2 * * *"), ["30 2 * * 1-5", "30 2 * * 1", "30 2 1 * *"]);
  assert.deepEqual(ideas("*/10 9-17 * * 1-5"), ["17 9-17 * * 1-5", "17 9 * * 1-5", "17 9 * * 1"]);
  assert.deepEqual(ideas("0 0 30 2 *"), []);
  for (const cron of ["* * * * *", "0 6 * * 0", "0 0 1 * *", "0 0 13 * 5", "0 0 */2 * *", "0 0 1-7 * */7", "0 12 * 6 *", "0 0 * * 2,4"]) {
    let last = C.perMonth(C.parse(cron));
    const all = C.suggest(C.parse(cron, "Asia/Tokyo"));
    assert.ok(all.length >= 1, cron);
    for (const c of all) { assert.ok(C.perMonth(c) < last, cron); last = C.perMonth(c); assert.equal(c.timezone, "Asia/Tokyo"); }
  }
});
