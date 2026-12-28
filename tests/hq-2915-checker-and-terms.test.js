// The checker never suggests a rule that drops a commit without saying so, and the terms
// line is beside every buy button (hq#2915). Queue rules read on December 28, 2026 at
// https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency
// Run: node --test tests/hq-2915-checker-and-terms.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const rules = require("../workflow-rules.js");
const yaml = require("../js-yaml.js");

const root = path.join(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const pages = fs.readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith(".html"));
const JOB = "jobs:\n  a:\n    runs-on: ubuntu-latest\n    steps:\n      - run: make\n";
const find = (src, code) => rules.check(src, yaml).findings.find((f) => f.code === code);
const PUSH = "on: push", BOTH = "on:\n  push:\n    branches: [main]\n  pull_request:", FIXED = "on:\n  push:\n    branches: [main]";
const RULE = "concurrency:\n  group: ${{ github.workflow }}-${{ github.ref == 'refs/heads/main' && github.run_id || github.ref }}\n  cancel-in-progress: true";

test("each run on main has its own group when other branches run too, and the fix passes its own check", () => {
  for (const on of [PUSH, "on: pull_request", "on: [push, pull_request]", BOTH]) {
    const found = find(`${on}\n${JOB}`, "NO-CANCEL");
    assert.equal(found.fix, RULE, on);
    assert.match(found.why, /deploys take turns/, on);
    for (const code of ["NO-CANCEL", "MAIN-CANCEL"]) assert.equal(find(`${on}\n${found.fix}\n${JOB}`, code), undefined, `${on} ${code}`);
  }
  // A group for each run would let deploys overlap, so the deploy advice names the shared group.
  assert.match(find(`${PUSH}\n${JOB}`, "NO-CANCEL").why, /`group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}` and `cancel-in-progress: false`/);
});

test("a fixed branch list is told to leave the block out if every run matters", () => {
  for (const on of [FIXED, "on:\n  push:\n    branches: [main, develop]"]) {
    const { why, fix } = find(`${on}\n${JOB}`, "NO-CANCEL");
    assert.match(why, /If every run matters, leave the block out\./);
    assert.match(fix, /# leave this out if every run matters/);
    assert.deepEqual(yaml.load(fix).concurrency, { group: "${{ github.workflow }}-${{ github.ref }}", "cancel-in-progress": false });
    assert.equal(find(`${on}\n${fix}\n${JOB}`, "NO-CANCEL"), undefined);
  }
  const unique = find(`${FIXED}\nconcurrency: "\${{ github.run_id }}"\n${JOB}`, "NO-CANCEL");
  assert.match(unique.why, /If every run matters, that is fine, and you can leave the block out\. The one below lets one run go and one wait\. .* tested by itself\.$/);
});

const having = (on, group, cancel = "true", job = JOB) => find(`${on}\nconcurrency:\n  group: "${group}"\n  cancel-in-progress: ${cancel}\n${job}`, "MAIN-CANCEL");
const HEAD = "${{ github.workflow }}-${{ github.head_ref || github.ref }}";

test("a group that cancels runs on main is found", () => {
  for (const group of [HEAD, "ci-${{ github.ref }}", "${{ github.ref_name }}", "ci-${{ github.event.pull_request.number || github.ref }}"]) {
    for (const on of [PUSH, BOTH, "on: [push, pull_request]"]) {
      const found = having(on, group);
      assert.ok(found, `${on} ${group}`);
      assert.equal(found.fix, RULE);
      assert.match(found.why, /If only the newest commit matters to you, leave it\./);
    }
  }
  assert.match(having("on:\n  push:\n    branches: [master]\n  pull_request:", HEAD).fix, /refs\/heads\/master/);
});

test("a group that does not surely cancel runs on main is not flagged", () => {
  for (const group of ["${{ github.head_ref || github.run_id }}", "${{ github.ref }}-${{ github.sha }}", "${{ github.ref == 'refs/heads/main' && github.run_id || github.ref }}",
    "${{ format('{0}', github.ref) }}", "${{ github.ref }}-${{ inputs.name }}", "${{ github.event.pull_request.number || github.run_id }}", "pages"]) {
    assert.equal(having(BOTH, group), undefined, group);
  }
  for (const cancel of ["false", "${{ github.ref != 'refs/heads/main' }}", "${{ github.event_name == 'pull_request' }}"]) assert.equal(having(BOTH, HEAD, cancel), undefined, cancel);
  for (const on of ["on: pull_request", FIXED, "on:\n  push:\n    branches: [develop]\n  pull_request:\n    branches: [main]", "on:\n  push:\n    tags: ['v*']\n  pull_request:",
    "on:\n  push:\n    branches-ignore: [main]\n  pull_request:", "on:\n  push:\n    branches: ['**', '!main']\n  pull_request:"]) assert.equal(having(on, HEAD), undefined, on);
  // No job runs on a push here, so nothing is lost.
  assert.equal(having(BOTH, HEAD, "true", JOB.replace("    runs-on", "    if: github.event_name == 'pull_request'\n    runs-on")), undefined);
});

test("every page and the fix builder give the checker's rule", () => {
  let seen = 0;
  for (const f of pages) {
    const html = read(f).replace(/&amp;/g, "&");
    for (const [, group, cancel] of html.matchAll(/concurrency:\n(?: *#.*\n)*  group: (.*)\n  cancel-in-progress: (.*?)(?:<|\n)/g)) {
      seen += 1;
      assert.match(group, /github\.ref == 'refs\/heads\/main' && github\.run_id \|\| github\.ref \}\}$/, f);
      assert.equal(cancel, "true", f);
    }
  }
  assert.ok(seen >= 9, `${seen} blocks read`);
  assert.match(read("tools/fix-builder/builder.js"), /github\.ref == " \+ literal\("refs\/heads\/" \+ o\.branch\) \+ " && github\.run_id \|\| github\.ref \}\}"/);
});

test("the terms line is beside every buy button", () => {
  let buttons = 0;
  for (const f of pages) {
    const parts = read(f).split(/<a\b[^>]*href="https:\/\/buy\.stripe\.com\/[^>]*>/).slice(1);
    for (const after of parts) {
      buttons += 1;
      // Only the rest of the button's own row may come between them.
      assert.match(after, /^[^<]*<\/a>(?:<\/span>)?\s*(?:<a class="button button-quiet"[^>]*>[^<]*<\/a>\s*)?<\/p>\s*<p class="small">By paying, you accept the <a href="\/actions-audit-site\/terms\/">terms and refund policy<\/a>\.<\/p>/, f);
    }
    // The menu button opens the price box, which has the line. It never goes straight to Stripe.
    for (const [, href] of read(f).matchAll(/class="nav-buy" href="([^"]+)"/g)) assert.match(href, /^(\/actions-audit-site\/)?#price$/, f);
  }
  assert.ok(buttons >= 40, `${buttons} buttons read`);
});
