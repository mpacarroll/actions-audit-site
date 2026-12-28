// Stripe's page does not say where to send the files, so every buy button does (hq#2980).
// Run: node --test tests/hq-2980-after-paying.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const pages = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".html"));

test("every buy button is followed by where to send the files", () => {
  let buttons = 0;
  for (const page of pages) {
    const parts = fs.readFileSync(path.join(root, page), "utf8").split("https://buy.stripe.com/").slice(1);
    for (const after of parts) {
      buttons += 1;
      assert.match(after.slice(0, 700), /After you pay,[^<]*<a href="\/actions-audit-site\/send\/">send your two files<\/a>/, page);
    }
  }
  assert.ok(buttons >= 45, `found ${buttons} buy buttons`);
  assert.ok(fs.existsSync(path.join(root, "send/index.html")));
});
