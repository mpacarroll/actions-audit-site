// Run with: node --test tests/hq-2857-calculator.test.js
// Faults a second reader found in the live calculator (hq#2857). Prices are GitHub's own,
// read on December 28, 2026 in its public docs source (github/docs, commit 4810584):
// content/billing/reference/actions-runner-pricing.md and the included amounts in
// data/reusables/billing/actions-included-quotas.md.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const E = require("../estimator.js");
const html = fs.readFileSync(path.join(__dirname, "..", "calculator", "index.html"), "utf8");

test("a comma is read only between groups of three digits", () => {
  assert.deepEqual(["1,5", "1,50", "3,0000", "12,34,567", "1 5", ",500"].map(E.minutes), Array(6).fill(null));
  assert.deepEqual(["3,000", "1,234,567", " 12 ", "", "0.2", "1.5"].map(E.minutes), [3000, 1234567, 12, 0, 1, 2]);
});

test("no total for a larger runner on Free or Pro, where GitHub has none", () => {
  const rows = [{ minutes: 0, larger: false }, { minutes: 1000, larger: true }];
  assert.match(E.problem(rows, "free", "GitHub Free"), /Larger runners need GitHub Team or Enterprise Cloud, so GitHub Free has no bill/);
  assert.match(E.problem(rows, "pro", "GitHub Pro"), /GitHub Pro has no bill/);
  assert.equal(E.problem(rows, "team", ""), "");
  assert.equal(E.problem(rows, "enterprise", ""), "");
  assert.equal(E.problem([{ minutes: 3000, larger: false }, { minutes: 0, larger: true }], "free", ""), "");
  const larger = html.slice(html.indexOf("<details>"), html.indexOf("</details>"));
  assert.equal(larger.match(/data-mills=/g).length, 6);
  assert.equal(larger.match(/ data-larger>/g).length, 6);
  assert.equal(html.match(/ data-larger>/g).length, 6, "standard runners are not marked");
});

test("a number that is too big gets its own message", () => {
  assert.match(E.problem([{ minutes: E.minutes("100,000,001") }], "team", ""), /up to 100,000,000/);
  assert.equal(E.problem([{ minutes: E.minutes("100000000") }], "team", ""), "");
  assert.match(E.problem([{ minutes: null }], "team", ""), /whole numbers/);
});

test("the page says so when it cannot do the sums", () => {
  assert.match(html, /<noscript><p class="notice">This page needs JavaScript[^<]*example only/);
});

test("prices, plans and the example", () => {
  const mills = Object.fromEntries([...html.matchAll(/id="m-([\w-]+)"[^>]*data-mills="(\d+)"/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(mills, { linux: 6, "linux-arm": 5, "linux-slim": 2, windows: 10, macos: 62, "linux-4": 12, "linux-8": 22, "linux-16": 42, "windows-8": 42, "macos-12": 77, "macos-5": 102 });
  assert.deepEqual([...html.matchAll(/value="(\w+)" data-included="(\d+)"/g)].map((m) => m[1] + m[2]), ["free12", "pro18", "team18", "enterprise300"]);
  const e = E.estimate([{ label: "Linux", mills: 6, minutes: 3000 }, { label: "Mac", mills: 62, minutes: 300 }], 12);
  assert.deepEqual([e.total, e.included, e.extra].map(E.money), ["$36.60", "$12.00", "$24.60"]);
});
