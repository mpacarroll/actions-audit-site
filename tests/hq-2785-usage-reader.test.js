// hq#2785: the usage report reader. Run with: node --test tests/*.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const dir = path.join(__dirname, "..", "tools", "usage-reader");
const R = require(path.join(dir, "parse.js"));
const sampleText = require(path.join(dir, "sample.js"));

const HEAD = "date,product,sku,quantity,unit_type,applied_cost_per_quantity,gross_amount,discount_amount,net_amount,username,user_id,organization,repository,workflow_path,cost_center_name";
// Worked out by hand:
//   minutes 100 + 200 + 50 + 10 = 360 (the 24 gigabyte-hours are not minutes)
//   gross   0.60 + 1.20 + 3.10 + 0.10 + 0.01 = 5.01
//   discount 0.60 + 0.40 + 0 + 0 + 0.01 = 1.01, net 0 + 0.80 + 3.10 + 0.10 + 0 = 4.00
const FIVE = [
  HEAD,
  "2026-11-02,actions,actions_linux,100,minutes,0.006,0.60,0.60,0,a,1,org,app,.github/workflows/ci.yml,",
  "2026-11-02,actions,actions_linux,200,minutes,0.006,1.20,0.40,0.80,b,2,org,api,.github/workflows/ci.yml,",
  "2026-11-04,actions,actions_macos,50,minutes,0.062,3.10,0,3.10,a,1,org,app,.github/workflows/ios.yml,",
  "2026-11-04,actions,actions_windows,10,minutes,0.010,0.10,0,0.10,a,1,org,app,.github/workflows/ci.yml,",
  "2026-11-04,actions,actions_storage,24,gigabyte-hours,0.0003,0.01,0.01,0,,,org,app,,",
  "2026-11-04,copilot,copilot_ai_credit,9,ai-credits,1,90,0,90,a,1,org,,,"
].join("\n") + "\n";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
const find = (groups, name, note) => groups.find((g) => g.name === name && (note === undefined || g.note === note));
const code = (text) => { try { R.parse(text); } catch (e) { return e.code; } return "no error"; };

test("totals match the hand sums, and only Actions rows count", () => {
  const r = R.parse(FIVE);
  near(r.total.minutes, 360);
  near(r.total.gross, 5.01);
  near(r.total.discount, 1.01);
  near(r.total.net, 4);
  assert.equal(r.total.rows, 5);
  near(r.storage.gross, 0.01);
  near(r.storage.net, 0);
  assert.deepEqual(r.ignored, [{ product: "copilot", rows: 1 }]);
  assert.equal(r.mismatched, 0);
});

test("each view matches the hand sums and adds back to the total", () => {
  const r = R.parse(FIVE);
  // ci.yml in two repositories is two workflows. In app: 0.60 + 0.10 = 0.70, 110 minutes.
  near(find(r.workflows, ".github/workflows/ci.yml", "org/app").gross, 0.7);
  near(find(r.workflows, ".github/workflows/ci.yml", "org/app").minutes, 110);
  near(find(r.workflows, ".github/workflows/ci.yml", "org/api").gross, 1.2);
  near(find(r.workflows, ".github/workflows/ios.yml").net, 3.1);
  near(find(r.workflows, "No workflow in the file").gross, 0.01);
  near(find(r.runners, "Linux, 2-core").minutes, 300);
  near(find(r.runners, "Artifact storage").minutes, 0);
  near(find(r.repositories, "org/app").gross, 3.81);
  near(find(r.repositories, "org/api").net, 0.8);
  near(find(r.days, "2026-11-02").gross, 1.8);
  near(find(r.days, "2026-11-04").net, 3.2);
  for (const view of ["workflows", "runners", "repositories", "days"]) {
    for (const key of ["minutes", "gross", "discount", "net"]) near(r[view].reduce((n, g) => n + g[key], 0), r.total[key]);
  }
});

test("observations carry the right arithmetic", () => {
  const o = R.observations(R.parse(FIVE));
  assert.equal(o.length, 3);
  assert.equal(o[0].name, ".github/workflows/ios.yml in org/app");
  assert.equal(o[0].sum, "$3.10 / $5.01 = 62%"); // 0.6188
  assert.equal(o[1].name, "macOS, 3 or 4-core");
  assert.equal(o[1].sum, "50 / 360 minutes = 14%, and $3.10 / $5.01 = 62%");
  // 5.01 over 2 days is 2.505 a day, and 3.21 / 2.505 = 1.28
  assert.equal(o[2].name, "November 4, 2026");
  assert.match(o[2].sum, /^\$5\.01 \/ 2 days = \$2\.5[01] a day, and \$3\.21 \/ \$2\.5[01] = 1\.3$/);
});

test("column order, BOM, CRLF, header case and piece size do not matter", () => {
  const want = JSON.stringify(R.parse(FIVE));
  const order = HEAD.split(",").map((_, i) => i).reverse();
  const shuffled = FIVE.trim().split("\n").map((l) => { const f = l.split(","); return order.map((i) => f[i]).join(","); }).join("\n");
  assert.equal(JSON.stringify(R.parse(shuffled)), want);
  assert.equal(JSON.stringify(R.parse("\ufeff" + FIVE.replace(/\n/g, "\r\n"))), want);
  assert.equal(JSON.stringify(R.parse(FIVE.replace(HEAD, HEAD.toUpperCase()))), want);
  assert.equal(JSON.stringify(R.parse(FIVE.trimEnd())), want);
  for (const size of [1, 2, 7, 64]) {
    const reader = R.createReader();
    const text = "\ufeff" + FIVE.replace(/\n/g, "\r\n");
    for (let i = 0; i < text.length; i += size) reader.push(text.slice(i, i + size));
    assert.equal(JSON.stringify(reader.finish()), want);
  }
});

test("quoted commas, quotes and line breaks, at every piece size, with true line numbers", () => {
  const text = 'a,b\r\n"x, ""y""\nz\n\nw",2\n\n"",""\n5" pipe,"6"';
  const want = [[["a", "b"], 1], [['x, "y"\nz\n\nw', "2"], 2], [["", ""], 7], [['5" pipe', "6"], 8]];
  for (let size = 1; size <= text.length; size++) {
    const got = [];
    const csv = R.createCsv((row, line) => got.push([row, line]));
    for (let i = 0; i < text.length; i += size) csv.push(text.slice(i, i + size));
    assert.equal(csv.end(), true);
    assert.deepEqual(got, want, "piece size " + size);
  }
});

test("missing optional columns", () => {
  const r = R.parse("product,sku,quantity,gross_amount,net_amount\nactions,actions_linux,10,0.06,0.02\nActions,actions_cache_storage,99,0.03,0.03\n");
  near(r.total.discount, 0.04); // 0.09 - 0.05
  near(r.total.minutes, 10);
  assert.equal(r.workflows, null);
  assert.equal(r.repositories, null);
  assert.equal(r.days, null);
  assert.equal(R.observations(r).length, 2);
  near(R.parse("product,sku,quantity,gross_amount,discount_amount\nactions,actions_linux,10,0.06,0.02\n").total.net, 0.04);
});

test("wrong files get their own message", () => {
  const bytes = (s) => new Uint8Array(Buffer.from(s, "latin1"));
  assert.equal(R.notCsv(bytes("%PDF-1.7 x")).code, "pdf");
  assert.equal(R.notCsv(bytes("PK\x03\x04abc")).code, "zip");
  assert.equal(R.notCsv(bytes("<!DOCTYPE html><html>")).code, "html");
  assert.equal(R.notCsv(bytes('{"usageItems":[]}')).code, "json");
  assert.equal(R.notCsv(bytes("\xff\xfed\x00")).code, "binary");
  assert.equal(R.notCsv(bytes("")).code, "empty");
  assert.equal(R.notCsv(bytes(FIVE)), null);
  assert.equal(code(""), "empty");
  assert.equal(code("\n\n"), "empty");
  assert.equal(code("name,email\nx,y\n"), "columns");
  assert.equal(code(HEAD + "\n"), "norows");
  assert.equal(code(HEAD.replace(/,/g, ";") + "\n"), "separator");
  assert.equal(code("date,product,sku,quantity,gross_amount,net_amount,model,cache_read\n"), "ai");
  assert.equal(code(HEAD + "\n2026-11-04,copilot,x,9,u,1,90,0,90,a,1,org,,,\n"), "noactions");
  assert.equal(code(FIVE + '2026-11-05,actions,"cut he'), "cut");
});

test("rows that cannot be read are counted, not guessed", () => {
  const r = R.parse(FIVE + "2026-11-05,actions,actions_linux,\"0,006\",minutes,1,1,0,1,a,1,org,app,x,\n2026-11-05,actions,short\n");
  near(r.total.gross, 5.01);
  assert.deepEqual(r.bad, { rows: 2, lines: [8, 9] });
  assert.equal(code(HEAD + "\n2026-11-05,actions,short\n"), "unreadable");
  assert.equal(R.number("1,234.50"), 1234.5);
  assert.equal(R.number("$2.5"), 2.5);
  assert.equal(R.number("1.2e-05"), 0.000012);
  for (const bad of ["", "0,006", "1.234,5", "NaN", "12 min", "0x10"]) assert.ok(Number.isNaN(R.number(bad)), bad);
});

test("spreadsheet dates turn the day view off and leave the totals", () => {
  const r = R.parse(FIVE.replace("2026-11-02", "11/2/2026"));
  assert.equal(r.days, null);
  assert.equal(r.badDates, 1);
  near(r.total.gross, 5.01);
});

test("hostile and odd names stay as they are", () => {
  const r = R.parse(HEAD + '\n2026-11-02,actions,__proto__,1,minutes,1,1,0,1,a,1,,constructor,"<img src=x onerror=alert(1)>, ""q""",\n');
  assert.equal(r.workflows[0].name, '<img src=x onerror=alert(1)>, "q"');
  assert.equal(r.runners[0].name, "__proto__");
  assert.equal(r.repositories[0].name, "constructor");
});

test("quiet days are zero, and long reports go by month", () => {
  const t = R.timeline(R.parse(FIVE).days);
  assert.deepEqual(t.items.map((g) => g.name), ["2026-11-02", "2026-11-03", "2026-11-04"]);
  assert.equal(t.items[1].gross, 0);
  const year = R.timeline(R.parse(FIVE.replace("2026-11-02", "2026-01-15")).days);
  assert.equal(year.unit, "month");
  assert.equal(year.items.length, 11);
  near(year.items.reduce((n, g) => n + g.gross, 0), 5.01);
});

test("runner names follow GitHub's SKU page, and unknown ones are left alone", () => {
  assert.equal(R.runnerLabel("actions_linux_16_core_arm"), "Linux arm64, 16-core");
  assert.equal(R.runnerLabel("actions_windows_4_core_gpu"), "Windows GPU, 4-core");
  assert.equal(R.runnerLabel("Compute - UBUNTU"), "Compute - UBUNTU");
});

test("money and shares never round to a false value", () => {
  assert.equal(R.money(1e-15), "$0.00");
  assert.equal(R.money(0.004), "under $0.01");
  assert.equal(R.money(-3), "-$3.00");
  assert.equal(R.percent(1, 1000), "under 1%");
  assert.equal(R.percent(999, 1000), "over 99%");
  assert.equal(R.percent(1, 0), "");
});

test("the two copies of the sample match, and each row adds up", () => {
  assert.equal(sampleText, fs.readFileSync(path.join(dir, "sample.csv"), "utf8"));
  const lines = sampleText.trim().split("\n").slice(1).map((l) => l.split(","));
  for (const f of lines) {
    assert.ok(Math.abs(f[3] * f[5] - f[6]) < 0.0001, f.join());
    assert.ok(Math.abs(f[6] - f[7] - f[8]) < 0.0001, f.join());
  }
  const r = R.parse(sampleText);
  assert.equal(r.bad.rows, 0);
  assert.equal(r.mismatched, 0);
  near(r.total.gross, lines.filter((f) => f[1] === "actions").reduce((n, f) => n + Number(f[6]), 0));
});

test("200,000 rows are read in seconds", () => {
  const rows = FIVE.trim().split("\n").slice(1, 6).join("\n") + "\n";
  const reader = R.createReader();
  reader.push(HEAD + "\n");
  const from = Date.now();
  for (let i = 0; i < 40000; i++) reader.push(rows);
  const r = reader.finish();
  assert.equal(r.total.rows, 200000);
  assert.ok(Math.abs(r.total.gross - 5.01 * 40000) < 0.001);
  assert.ok(Date.now() - from < 10000);
});
