// The Free tools page lists exactly the tools that exist (hq#2872).
// Run: node --test tests/hq-2872-tools-page.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { START, END, readList, unlisted, build } = require("../tools/write-list.js");

const root = path.join(__dirname, "..");
const list = readList(root);
const all = list.groups.flatMap((group) => group.tools);

// A throwaway site that holds only the tools named.
function site(t, paths) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tools-page-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  fs.mkdirSync(path.join(dir, "tools"));
  fs.copyFileSync(path.join(root, "tools/list.json"), path.join(dir, "tools/list.json"));
  fs.writeFileSync(path.join(dir, "tools/index.html"), `<main>\n    ${START}\n    ${END}\n</main>\n`);
  for (const p of paths) {
    fs.mkdirSync(path.join(dir, p), { recursive: true });
    fs.writeFileSync(path.join(dir, p, "index.html"), "");
  }
  return dir;
}
const links = (page) => [...page.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);

test("every page under tools/ is in list.json", () => {
  assert.deepEqual(unlisted(root, list), []);
});

test("the page matches the folders: if this fails, run node tools/write-list.js", () => {
  assert.equal(fs.readFileSync(path.join(root, "tools/index.html"), "utf8"), build(root));
});

test("every link on the page leads to a file in this site", () => {
  const page = fs.readFileSync(path.join(root, "tools/index.html"), "utf8");
  for (const href of links(page)) {
    if (/^(#|mailto:|https:)/.test(href)) continue;
    assert.ok(href.startsWith(list.base), href);
    const file = href.slice(list.base.length).split("#")[0];
    const target = file === "" || file.endsWith("/") ? file + "index.html" : file;
    assert.ok(fs.existsSync(path.join(root, target)), href);
  }
});

test("each tool is listed once, and each start tool is in the list", () => {
  const paths = all.map((tool) => tool.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const tool of list.start) assert.ok(paths.includes(tool.path), tool.path);
});

test("with one tool, only that tool and its group appear", (t) => {
  const page = build(site(t, ["calculator"]));
  assert.deepEqual([...new Set(links(page))], [list.base + "calculator/"]);
  assert.equal(page.match(/<h2/g).length, 2);
});

test("with every tool, all of them appear", (t) => {
  const page = build(site(t, all.map((tool) => tool.path)));
  assert.deepEqual([...new Set(links(page))].sort(), all.map((tool) => list.base + tool.path + "/").sort());
});

test("a removed tool leaves the page, and a second run changes nothing", (t) => {
  const dir = site(t, all.map((tool) => tool.path));
  const file = path.join(dir, "tools/index.html");
  fs.writeFileSync(file, build(dir));
  assert.equal(build(dir), fs.readFileSync(file, "utf8"));
  fs.rmSync(path.join(dir, "tools/cron-cost"), { recursive: true });
  assert.ok(!build(dir).includes("cron-cost"));
});

test("an unlisted tool, a page with no markers and a site with no start tool are refused", (t) => {
  assert.throws(() => build(site(t, ["calculator", "tools/new-thing"])), /list\.json first: tools\/new-thing/);
  const bare = site(t, ["calculator"]);
  fs.writeFileSync(path.join(bare, "tools/index.html"), "<main></main>");
  assert.throws(() => build(bare), /marker/);
  assert.throws(() => build(site(t, [])), /No tool to start with/);
});
