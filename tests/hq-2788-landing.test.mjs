// The landing pages for one kind of visitor, and the minutes ran out guide (hq#2788). Run: node --test tests/hq-2788-landing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const pages = ["ios-teams", "agencies"];
const html = Object.fromEntries(pages.map((name) => [name, read(`for-${name}/index.html`)]));
html["minutes-used-up"] = read("guides/minutes-used-up/index.html");
const home = read("index.html");
const text = (source) => source
  .replace(/<!--[\s\S]*?-->|<!doctype html>/gi, "")
  .replace(/<pre>[\s\S]*?<\/pre>/g, "")
  .replace(/<[^>]+>/g, " ")
  .replace(/\s+/g, " ");
const one = (source, pattern) => source.match(pattern)?.[1];

// Cells of the table with this label, one array for each body row.
function rows(name, label) {
  const table = html[name].split(`aria-label="${label}"`)[1].split("</table>")[0].split("<tbody>")[1];
  return [...table.matchAll(/<tr>(.*?)<\/tr>/g)].map((row) =>
    [...row[1].matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map((cell) => cell[1]));
}
const cents = (mills) => "$" + (mills / 1000).toFixed(2);

for (const name of pages) {
  test(`${name}: the offer is the home page's offer`, () => {
    const buy = /<a class="button" data-buy href="([^"]+)">Buy the audit, \$590<\/a>/;
    assert.ok(one(home, buy));
    assert.equal(one(html[name], buy), one(home, buy));
    const refunds = one(home, /<p class="small" data-refunds>(.*?)<\/p>/);
    assert.ok(refunds && html[name].includes(refunds));
    assert.match(html[name], /<div data-checkout="audit">[\s\S]*data-checkout-on[\s\S]*By paying, you accept the <a href="\/actions-audit-site\/terms\/">/);
    assert.match(text(html[name]), /within 5 business days/i);
    assert.match(html[name], /Who should not buy this|Should you buy the audit\?/);
  });

  test(`${name}: head, links and wording`, () => {
    const page = html[name];
    assert.equal(one(page, /rel="canonical" href="([^"]+)"/), `https://mpacarroll.github.io/actions-audit-site/for-${name}/`);
    assert.equal(page.match(/<h1>/g).length, 1);
    assert.doesNotMatch(page, /<script(?![^>]*(?: src=|ld\+json))|<style| style=/);
    for (const [, href] of page.matchAll(/(?:href|src)="(\/[^"#]*|#[^"]*)/g)) {
      if (href.startsWith("#")) {
        assert.ok(page.includes(`id="${href.slice(1)}"`), href);
        continue;
      }
      assert.ok(href.startsWith("/actions-audit-site/"), href);
      const file = href.slice("/actions-audit-site/".length);
      assert.ok(existsSync(join(root, file === "" || file.endsWith("/") ? file + "index.html" : file)), href);
    }
    assert.doesNotMatch(page, /[\u2013\u2014\u2018\u2019\u201c\u201d]/);
    assert.doesNotMatch(text(page), /!/);
  });
}

test("minutes-used-up: the budget, plan and payback tables add up", () => {
  const whole = (s) => Number(s.replace(/[$,]|\D*$/g, ""));
  for (const [dollars, ...minutes] of rows("minutes-used-up", "What a raised budget buys")) {
    [6, 10, 62].forEach((mills, i) => assert.equal(whole(minutes[i]), Math.floor(whole(dollars) * 1000 / mills)));
  }
  for (const [, dollars, linux, mac] of rows("minutes-used-up", "What each plan includes")) {
    assert.equal(whole(linux), Math.floor(whole(dollars) * 1000 / 6));
    assert.equal(whole(mac), Math.floor(whole(dollars) * 1000 / 62));
  }
  const payback = rows("minutes-used-up", "Best case payback");
  assert.deepEqual(payback[0], ["Nothing beyond your plan", "Never"]);
  for (const [bill, months] of payback.slice(1)) assert.equal(Number(months), Math.ceil(590 / Number(bill.match(/\d+/)[0])));
});

test("ios-teams: each printed sum gives the printed price", () => {
  const table = rows("ios-teams", "Worked example");
  assert.equal(table.length, 4);
  const list = table.map(([, sum, price, billed]) => {
    const mills = [...sum.matchAll(/(\d+) x (\d+) x \$0\.(\d{3})/g)]
      .reduce((total, [, runs, minutes, rate]) => total + runs * minutes * Number(rate), 0);
    assert.equal(price, cents(mills), sum);
    assert.equal(billed, cents(Math.max(0, mills - 18000)), sum);
    return mills;
  });
  const saved = list[0] - list[2];
  assert.ok(html["ios-teams"].includes(`At ${cents(saved)} a month, $590 takes ${Math.ceil(590000 / saved)} months`));
});

test("agencies: the payback table adds up", () => {
  for (const [, cost, saved, months] of rows("agencies", "Which repository to audit")) {
    const dollars = Number(cost.slice(1));
    assert.equal(Number(saved.slice(1)), dollars / 3);
    assert.equal(Number(months), Math.ceil(590 / (dollars / 3)));
  }
});
