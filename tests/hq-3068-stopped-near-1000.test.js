// The guide for teams whose hosted jobs stop near $1,000 (hq#3068). Run: node --test tests/hq-3068-stopped-near-1000.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const html = read("guides/stopped-near-1000/index.html");
const text = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const rows = (label) => [...html.split(`aria-label="${label}"`)[1].split("</table>")[0].split("<tbody>")[1].matchAll(/<tr>(.*?)<\/tr>/g)]
  .map((r) => [...r[1].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((c) => c[1]));
const number = (s) => Number(s.replace(/[$,%]/g, ""));

test("the limit is reported, never stated as GitHub's rule", () => {
  assert.match(text, /GitHub has not said there is a \$1,000 limit/);
  assert.match(text, /a pattern in user reports/);
  for (const id of ["213641", "199036", "206941"]) assert.ok(html.includes(`https://github.com/orgs/community/discussions/${id}`), id);
  assert.doesNotMatch(text, /GitHub (?:caps|limits you|has a \$1,000|sets a \$1,000)|hidden (?:cap|limit)/i);
});

test("nothing promises that we can lift a block, and that comes before the offer", () => {
  const cannot = text.indexOf("We cannot lift a block, and our audit will not get your builds running.");
  assert.ok(cannot > 0 && cannot < text.indexOf("Should you buy the audit?"));
  assert.match(text, /Not to end a block/);
});

test("free tools come before the audit", () => {
  const buy = html.indexOf('id="who"');
  for (const tool of ["tools/usage-reader/", "tools/workflow-checker/", "ci-budget-worksheet/"]) {
    const at = html.indexOf(`/actions-audit-site/${tool}`);
    assert.ok(at > 0 && at < buy, tool);
  }
});

test("the runner advice carries its security limits", () => {
  const part = html.split('id="security"')[1].split("<h2")[0];
  for (const rule of [/Private repositories only/, /Private is not a guarantee/, /Run workflows from fork pull requests<\/strong> off/, /no cloud credentials/, /Leave deployments off/]) assert.match(part, rule);
  assert.match(html, /reports a skipped job as a success/);
});

test("the sums are right", () => {
  for (const [, price, minutes] of rows("What $1,000 buys")) assert.equal(number(minutes), Math.floor(1000000 / Math.round(number(price) * 1000)));
  for (const [cut, saved, months] of rows("Payback on a $1,000 bill")) {
    assert.equal(number(saved), number(cut) * 10);
    assert.equal(number(months), Math.ceil(590 / number(saved)));
  }
  assert.deepEqual([0.75, 0.9, 1].map((x) => 800 * x), [600, 720, 800]);
  assert.match(text, /\$600, \$720 and \$800/);
  assert.equal((400 / 10) * 31, 1240);
  assert.match(text, /\$400 by January 10 is heading for \$1,240/);
});

test("the worksheet page and the bill guides link here", () => {
  for (const f of ["ci-budget-worksheet", "guides", "guides/bill-too-high", "guides/minutes-used-up", "guides/spending-limit", "guides/self-hosted-vs-hosted"]) {
    assert.ok(read(`${f}/index.html`).includes("/actions-audit-site/guides/stopped-near-1000/"), f);
  }
});
