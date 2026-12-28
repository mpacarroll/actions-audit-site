"use strict";

// Checks for hq#2926: what a keyboard or a screen reader needs on every page.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.join(__dirname, "..");
const pages = fs.readdirSync(root, { recursive: true }).map(String)
  .filter((f) => f.endsWith(".html") && !/(^|[\\/])(node_modules|\.git)[\\/]/.test(f))
  .map((name) => ({ name, html: fs.readFileSync(path.join(root, name), "utf8") }));

test("every table that scrolls sideways can be reached and has a name", () => {
  for (const { name, html } of pages) {
    for (const [tag] of html.matchAll(/<div class="table-wrap[^>]*>/g)) {
      assert.match(tag, /tabindex="0"/, name);
      assert.match(tag, /role="region"/, name);
      assert.match(tag, /aria-label(ledby)?="[^"]+"/, name);
    }
  }
});

test("a description or a label points to something on the page", () => {
  for (const { name, html } of pages) {
    const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
    for (const [, list] of html.matchAll(/aria-(?:describedby|labelledby)="([^"]+)"/g)) {
      for (const id of list.split(/\s+/)) assert.ok(ids.has(id), `${name}: no #${id}`);
    }
  }
});

test("a table is not named after the wrong thing", () => {
  for (const { name, html } of pages) {
    assert.doesNotMatch(html, /aria-label="(Table: |Cost (what|how|one|side|months|prices) )/, name);
  }
});

test("the calculator and the usage reader tie their messages to the box", () => {
  const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
  assert.match(read("calculator/index.html"), /id="summary" data-summary role="status"/);
  assert.match(read("estimator.js"), /bad \? " " \+ line\.id/);
  assert.match(read("tools/usage-reader/index.html"), /aria-describedby="ur-hint ur-error"/);
});
