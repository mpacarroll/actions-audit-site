// Checks for the cost quiz (hq#2837). Run with: node --test tests/hq-2837-quiz.test.js
// Two checks read the snippets as YAML with python3 and PyYAML, and are skipped without them.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const p = require("./hq-2837-pairs.js");
const quiz = require("../quiz/quiz.js");
const estimator = require("../estimator.js");

const root = path.join(__dirname, "..");
const read = (...name) => fs.readFileSync(path.join(root, ...name), "utf8");
const html = read("quiz", "index.html");
const text = (s) => s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const all = (s, re) => [...s.matchAll(re)].map((m) => text(m[1]));
const cards = html.match(/<article class="duel-card"[\s\S]*?<\/article>/g) || [];
const sides = p.PAIRS.flatMap((x) => [["a", x.a], ["b", x.b]].map(([k, s]) => ({ id: x.id + "." + k, s })));

// BaseLoader keeps every value as text, so "on" is not read as a boolean.
const py = spawnSync("python3", ["-c", "import sys,json,yaml;print(json.dumps([yaml.load(s,Loader=yaml.BaseLoader) for s in json.load(sys.stdin)]))"],
  { input: JSON.stringify(cards.flatMap((c) => all(c, /<pre><code>([\s\S]*?)<\/code>/g))), encoding: "utf8" });
const noYaml = /No module named|ENOENT/.test(py.stderr + py.error) && "python3 with PyYAML is not installed";

test("rounding goes up to a whole minute", () => {
  assert.deepEqual([1, 60, 61, 590, 600].map(p.billed), [1, 1, 2, 10, 10]);
});

test("the answers and totals are the ones worked out by hand", () => {
  assert.deepEqual(p.PAIRS.map((x) => [x.id, p.winner(x), p.money(p.cost(x.a)), p.money(p.cost(x.b))]), [
    ["small", "b", "$15.00", "$18.00"], ["mac", "a", "$24.80", "$24.00"], ["double", "a", "$21.60", "$18.00"],
    ["cron", "b", "$48.00", "$51.84"], ["matrix", "b", "$36.00", "$37.50"], ["larger", "a", "$36.00", "$33.00"],
    ["split", "tie", "$36.00", "$36.00"], ["cancel", "b", "$11.40", "$18.00"], ["storage", "a", "$39.90", "$24.00"],
    ["public", "b", "$0.00", "$0.60"],
  ]);
});

test("the page shows exactly what the sums say", () => {
  assert.equal(cards.length, 10);
  p.PAIRS.forEach((x, i) => {
    const c = cards[i], w = p.winner(x);
    assert.ok(c.includes(`id="pair-${x.id}" data-dearer="${w}"`), x.id);
    assert.deepEqual(all(c, /class="duel-name">([^<]*)</g), [x.name]);
    assert.deepEqual(all(c, /class="duel-verdict">([^<]*)</g), [w === "tie" ? "It is a tie." : w.toUpperCase() + " costs more."]);
    assert.deepEqual(all(c, /class="duel-file">([^<]*)</g), [x.a.file, x.b.file]);
    assert.deepEqual(all(c, /<li>(.*?)<\/li>/g), [...x.a.facts, ...x.b.facts]);
    assert.deepEqual(all(c, /<pre><code>([\s\S]*?)<\/code>/g), [x.a.yaml.trimEnd(), x.b.yaml.trimEnd()]);
    assert.deepEqual(all(c, /class="duel-sum">([^<]*)</g), [p.sum(x.a), p.sum(x.b)]);
    assert.deepEqual(all(c, /class="duel-total">([^<]*)</g), [p.money(p.cost(x.a)), p.money(p.cost(x.b))]);
    const max = Math.max(p.cost(x.a), p.cost(x.b));
    assert.deepEqual(all(c, /<rect width="([\d.]+)"/g).map(Number), [x.a, x.b].map((s) => Math.round(p.cost(s) / max * 1000) / 10));
    assert.ok(text(c).includes(x.why));
    assert.equal(x.why.split(/\. /).length, 2, x.id + " is explained in two sentences");
    assert.ok(c.includes(`href="/actions-audit-site/${x.guide[0]}">${x.guide[1]}<`));
  });
});

test("every printed sum, worked out again from its own text, gives its total", () => {
  for (const { id, s } of sides) {
    if (s.free) continue;
    const js = p.sum(s).replace(/,/g, "").replace(/\$/g, "").replace(/[a-z]{2,}|GB/gi, "").replace(/\bx\b/g, "*");
    assert.match(js, /^[\d.*+() ]+$/, id);
    assert.equal(Math.round(Function("return " + js)() * 1000), p.cost(s), id);
  }
});

test("the rates are the ones on the site's calculator, and its money format agrees", () => {
  const calc = {};
  for (const m of read("calculator", "index.html").matchAll(/data-mills="(\d+)" data-label="([^"]+)"/g)) calc[m[2]] = Number(m[1]);
  assert.deepEqual([calc["Linux, 2-core (ubuntu-latest)"], calc["Windows, 2-core"], calc["macOS, 3 or 4-core (macos-latest)"], calc["Linux, 8-core"]],
    ["ubuntu-latest", "windows-latest", "macos-latest", "ubuntu-24.04-8core"].map((k) => p.MILLS[k]));
  for (const { s } of sides) assert.equal(p.money(p.cost(s)), estimator.money(p.cost(s)));
});

test("the ten snippets a side parse as YAML and are whole workflows", { skip: noYaml }, () => {
  assert.equal(py.status, 0, py.stderr);
  const docs = JSON.parse(py.stdout);
  assert.equal(docs.length, 20);
  for (const d of docs) {
    assert.ok(d.on);
    for (const j of Object.values(d.jobs)) assert.ok(j["runs-on"] && j.steps.every((s) => s.uses || s.run));
  }
});

test("jobs, runners, schedule and events in each snippet are the ones in its sum", { skip: noYaml }, () => {
  JSON.parse(py.stdout).forEach((d, i) => {
    const { id, s } = sides[i];
    const j = Object.values(d.jobs)[0];
    const matrix = (j.strategy && j.strategy.matrix) || {};
    const combos = Object.entries(matrix).reduce((rows, [k, vals]) => rows.flatMap((r) => vals.map((v) => ({ ...r, [k]: v }))), [{}]);
    const labels = combos.map((c) => (j["runs-on"].includes("matrix.os") ? c.os : j["runs-on"])).sort();
    const billedLabels = s.jobs.flatMap(([n, , label]) => Array(n).fill(label)).sort();
    if (id.startsWith("cancel")) assert.deepEqual([labels.length, billedLabels.length], [1, 3]); // three runs of one job
    else assert.deepEqual(labels, billedLabels, id);
    if (d.on.schedule) {
      assert.equal(d.on.schedule[0].cron, "*/5 * * * *");
      assert.equal(s.count, p.DAYS * 24 * 60 / 5);
    } else {
      const events = [].concat(d.on).length;
      const said = Number(s.facts.join(" ").match(/([\d,]+) (runs|commits|bursts)/)[1].replace(",", ""));
      assert.equal(s.count, said * events, id);
    }
    assert.equal(Boolean(d.concurrency), id === "cancel.a");
  });
});

test("the stored gigabytes come from the runs, the file size and 90 days", () => {
  const s = p.PAIRS.find((x) => x.id === "storage").a;
  const mb = Number(s.facts.join(" ").match(/(\d+) MB/)[1]);
  assert.equal(s.storedGB, s.count / p.DAYS * 90 * mb / 1024);
  assert.equal(Math.round(s.count / p.DAYS * 5 * mb / 1024), 8);
});

test("the shared text gives a score and squares, and no answers", () => {
  assert.equal(quiz.shareText([true, false, true]), "Which GitHub workflow costs more? I got 2 of 3.\n\u25A0 \u25A1 \u25A0\n" + quiz.PAGE);
  const lines = Array.from({ length: 11 }, (_, n) => quiz.comment(n, 10));
  assert.deepEqual([0, 4, 7, 10].map((n) => lines.indexOf(lines[n])), [0, 4, 7, 10]);
});

test("every link inside the site reaches a page, and a heading if it names one", () => {
  const links = [...html.matchAll(/(?:href|src)="\/actions-audit-site\/([^"#]*)(?:#([^"]*))?"/g)];
  assert.ok(links.length > 20);
  for (const [, link, id] of links) {
    const file = path.join(root, link, link === "" || link.endsWith("/") ? "index.html" : "");
    assert.ok(fs.existsSync(file), link);
    if (id) assert.ok(fs.readFileSync(file, "utf8").includes(`id="${id}"`), link + "#" + id);
  }
});

test("the page fits the content policy, stores nothing, and keeps to plain punctuation", () => {
  assert.doesNotMatch(html, /<script(?![^>]*src=)|<style|\sstyle=|\son\w+=/);
  assert.doesNotMatch(read("quiz", "quiz.js"), /fetch\(|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|cookie/);
  const prose = text(html.replace(/<!--[\s\S]*?-->/g, "").replace("<!doctype", ""));
  assert.doesNotMatch(prose + read("quiz", "quiz.css"), /[\u2013\u2014!\u2018\u2019\u201C\u201D]/);
});
