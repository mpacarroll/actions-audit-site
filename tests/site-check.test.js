// Checks the whole published folder. Run: node --test tests/*.test.*
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const BASE = "https://mpacarroll.github.io/actions-audit-site/";
const PREFIX = "/actions-audit-site/";
const LIVE = "https://buy.stripe.com/bJebJ1cgv2xB7G7cCm18c01";
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.name === ".git" || e.name === "tests" ? [] : e.isDirectory() ? walk(path.join(dir, e.name)) : [path.relative(root, path.join(dir, e.name))]);
const files = walk(root);
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const pages = files.filter((f) => f.endsWith(".html")).map((f) => ({ f, html: read(f), url: BASE + f.replace(/index\.html$/, "") }));
const open = pages.filter((p) => !p.html.includes('content="noindex"'));
const meta = (html, name) => new RegExp(`<meta (?:name|property)="${name}" content="([^"]*)">`).exec(html)?.[1];
const plain = (html) => html.replace(/<(script|pre|code)\b[\s\S]*?<\/\1>/g, " ").replace(/<!--[\s\S]*?-->|<!doctype html>/gi, "").replace(/<[^>]+>/g, " ");

// GitHub's prices in tenths of a cent, read on December 28, 2026 at
// https://docs.github.com/en/billing/reference/actions-runner-pricing
const STANDARD = [2, 5, 6, 10, 62];
const LARGER = [6, 12, 22, 42, 82, 162, 252, 322, 552, 77, 5, 8, 14, 26, 50, 98, 194, 102];
const RATES = new Set([...STANDARD, ...LARGER]);

test("titles, descriptions and headings", () => {
  for (const key of ["title", "description"]) {
    const seen = new Map();
    for (const { f, html } of pages) {
      const value = key === "title" ? /<title>([^<]+)<\/title>/.exec(html)?.[1] : meta(html, "description");
      assert.ok(value, `${f} has no ${key}`);
      assert.ok(!seen.has(value), `${f} and ${seen.get(value)} share a ${key}`);
      seen.set(value, f);
      if (key === "description") assert.ok(value.length <= 160, `${f}: ${value.length} characters`);
    }
  }
  for (const { f, html } of pages) assert.equal(html.match(/<h1[ >]/g)?.length, 1, `${f} needs one h1`);
});

test("canonicals and share images match the page", () => {
  for (const { f, html, url } of open) {
    assert.equal(/<link rel="canonical" href="([^"]+)">/.exec(html)?.[1], url, f);
    assert.equal(meta(html, "og:url"), url, f);
    for (const tag of ["og:image", "twitter:image"]) {
      const image = meta(html, tag);
      assert.ok(image?.startsWith(BASE) && files.includes(image.slice(BASE.length)), `${f}: ${tag} ${image}`);
    }
    for (const tag of html.match(/<meta (?:name|property)="[^"]+"/g)) assert.equal(html.split(tag).length, 2, `${f} repeats ${tag}`);
  }
});

test("the sitemap and llms.txt list every open page once", () => {
  const urls = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual([...urls].sort(), open.map((p) => p.url).sort());
  const listed = [...read("llms.txt").matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
  assert.deepEqual([...listed].sort(), open.map((p) => p.url).sort());
});

test("every link on the site has somewhere to go", () => {
  const ids = new Map(pages.map((p) => [p.f, new Set([...p.html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))]));
  for (const { f, html } of pages) {
    for (const [, raw] of html.matchAll(/\s(?:href|src|action)="([^"]*)"/g)) {
      const href = raw.startsWith(BASE) ? raw.replace(BASE, PREFIX) : raw;
      if (/^(https:|mailto:)/.test(href)) continue;
      const [, target, hash] = /^([^#]*)(?:#(.*))?$/.exec(href);
      assert.ok(!target || target.startsWith(PREFIX), `${f}: ${href}`);
      const file = !target ? f : target.slice(PREFIX.length).replace(/(^|\/)$/, "$1index.html");
      assert.ok(files.includes(file), `${f}: ${href}`);
      if (hash) assert.ok(ids.get(file).has(hash), `${f}: no ${href}`);
    }
  }
});

test("every open page can be reached from home", () => {
  const seen = new Set(["index.html"]);
  for (const f of seen) {
    for (const [, to] of read(f).matchAll(/href="\/actions-audit-site\/([^"#]*)/g)) {
      const next = to.replace(/(^|\/)$/, "$1index.html");
      if (next.endsWith(".html")) seen.add(next);
    }
  }
  for (const { f } of open) assert.ok(seen.has(f), f);
});

test("structured data parses and names this page", () => {
  for (const { f, html, url } of open) {
    const data = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => JSON.parse(m[1]));
    const flat = data.flatMap((d) => d["@graph"] || d);
    for (const d of flat) assert.ok(d["@type"], f);
    assert.doesNotMatch(JSON.stringify(data), /aggregateRating|"review"/i, f);
    if (f === "index.html") continue;
    const trail = flat.filter((d) => d["@type"] === "BreadcrumbList");
    assert.equal(trail.length, 1, f);
    assert.equal(trail[0].itemListElement.at(-1).item, url, f);
  }
});

test("one menu, one price and a way to buy on every page", () => {
  const menu = (html) => /<nav aria-label="Main">([\s\S]*?)<\/nav>/.exec(html)[1].replace(/ aria-current="page"/g, "").replace(/href="#/g, `href="${PREFIX}#`);
  const home = menu(read("index.html"));
  for (const { f, html } of pages) {
    assert.equal(menu(html), home, f);
    for (const [, href] of html.matchAll(/data-buy href="([^"]+)"/g)) assert.equal(href, LIVE, f);
    assert.equal(html.split("https://buy.stripe.com/").length - 1, html.split("data-buy").length - 1, f);
    if (html.includes("data-buy")) {
      assert.match(html, /By paying, you accept the <a href="\/actions-audit-site\/terms\/">/, f);
      for (const script of ["config.js", "checkout.js"]) assert.ok(html.includes(`<script src="${PREFIX}${script}" defer>`), f);
    }
    for (const [amount] of plain(html).matchAll(/\$\d[\d,]*(?:\.\d+)?(?= per audit| audit|, one repository)/g)) assert.equal(amount, "$590", f);
    assert.doesNotMatch(html, /\$390|\$1,490|no card is charged|data-checkout-test|data-launch/i, f);
  }
  assert.match(read("config.js"), new RegExp(`checkout: "live",[\\s\\S]*livePaymentLink: "${LIVE}"[\\s\\S]*launchOffer: false[\\s\\S]*deepDiveLivePaymentLink: ""`));
});

test("runner prices on every page and in every tool are GitHub's", () => {
  // Costs of a run also print in tenths of a cent, so only prices "a minute" are read here.
  for (const { f, html } of pages) {
    for (const [, mills] of html.matchAll(/data-mills="(\d+)"/g)) assert.ok(RATES.has(Number(mills)), `${f}: ${mills}`);
    for (const [, mills] of plain(html).matchAll(/\$0\.(\d{3})(?= a minute)/g)) assert.ok(RATES.has(Number(mills)), `${f}: $0.${mills}`);
  }
  const picker = [...read("tools/runner-picker/picker.js").matchAll(/^    add\("[^"]+", "\w+", "\w+", \d+, \d+, (\d+), (true|false)/gm)];
  assert.ok(picker.length > 25);
  for (const [, mills, larger] of picker) assert.ok((larger === "true" ? LARGER : STANDARD).includes(Number(mills)), mills);
  const options = (f) => [...read(f).matchAll(/data-included="(\d+)"/g)].map((m) => m[1]).join();
  for (const f of ["calculator/index.html", "tools/cron-cost/index.html"]) assert.equal(options(f), "12,18,18,300", f);
});

test("plain punctuation, and nothing loaded from another site", () => {
  for (const f of files.filter((x) => /\.(html|txt|css|js|xml)$/.test(x) && x !== "js-yaml.js")) {
    assert.doesNotMatch(read(f), /[\u2013\u2014\u2018\u2019\u201c\u201d]|\p{Extended_Pictographic}/u, f);
  }
  for (const { f, html } of pages) {
    assert.doesNotMatch(plain(html).replace(/&[a-z]+;/g, " "), /!/, f);
    assert.doesNotMatch(html, /<(?:script|img|iframe|link rel="(?:stylesheet|icon|preload)")[^>]*(?:src|href)="https?:/, f);
    assert.doesNotMatch(html, /<script(?![^>]*(?: src=| type="application\/ld\+json"))|\son\w+=|\sstyle="/, f);
  }
});
