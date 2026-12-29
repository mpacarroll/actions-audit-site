// Links to our other service (hq#3019): few, in the text, and only to pages that were read.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const OTHER = "https://mpacarroll.github.io/app-review-rescue-site/";
// Each address was opened on the live site on December 29, 2026 and says what the link says.
const LINKS = {
  "guides/macos-minutes/index.html": OTHER + "tools/rejection-decoder/",
  "for-ios-teams/index.html": OTHER + "tools/rejection-decoder/",
  "for-agencies/index.html": OTHER,
};
const pages = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith(".html"));

test("the other service is linked once, on these pages and no others", () => {
  for (const f of pages) {
    const html = fs.readFileSync(path.join(root, f), "utf8");
    const hrefs = [...html.matchAll(/href="([^"]*app-review-rescue-site[^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(hrefs, LINKS[f] ? [LINKS[f]] : [], f);
  }
});

test("each link says the service is ours and names no price, which could go stale here", () => {
  for (const f of Object.keys(LINKS)) {
    const p = /<p>(?:(?!<\/p>).)*app-review-rescue-site.*?<\/p>/.exec(fs.readFileSync(path.join(root, f), "utf8"))[0];
    assert.match(p, /our other service/, f);
    assert.doesNotMatch(p, /\$\d/, f);
  }
});
