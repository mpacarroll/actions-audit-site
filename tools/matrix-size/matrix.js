// The matrix counter on /tools/matrix-size/ (hq#2894). Everything happens in the page:
// nothing is sent or stored. Text is read by yaml.js. Money is in tenths of a cent, and
// the prices are the ones on /calculator/, which estimator.js reads (a test compares them).
//
// The rules, quoted from the source of GitHub's documentation, read on December 28, 2026:
// include: "For each object in the `include` list, the key:value pairs in the object will be
//   added to each of the matrix combinations if none of the key:value pairs overwrite any of
//   the original matrix values. If the object cannot be added to any of the matrix
//   combinations, a new matrix combination will be created instead. Note that the original
//   matrix values will not be overwritten, but added matrix values can be overwritten."
// exclude: "An excluded configuration only has to be a partial match for it to be excluded."
//   "All `include` combinations are processed after `exclude`."
// limit: "A matrix will generate a maximum of 256 jobs per workflow run."
// names: "The variable names are case insensitive."
// order: "The order of the variables in the matrix determines the order in which the jobs
//   are created."
(function (root) {
  "use strict";
  var Y = typeof module === "object" && module.exports ? require("./yaml.js") : root.MatrixYaml;
  var LIMIT = 256;
  var MAX_COMBINATIONS = 20000;
  var MAX_RUNS = 1000000;
  var HOSTED = 360; // minutes. GitHub stops a job on a hosted runner after 6 hours
  var FREE = "Self-hosted, or a public repository on a standard runner";

  // Names and prices as on /calculator/.
  var RATES = [
    { name: "Linux, 2-core (ubuntu-latest)", mills: 6, limit: HOSTED },
    { name: "Linux arm64, 2-core", mills: 5, limit: HOSTED },
    { name: "Linux, 1-core", mills: 2, limit: 15 },
    { name: "Windows, 2-core", mills: 10, limit: HOSTED },
    { name: "macOS, 3 or 4-core (macos-latest)", mills: 62, limit: HOSTED },
    { name: "Linux, 4-core", mills: 12, limit: HOSTED, larger: true },
    { name: "Linux, 8-core", mills: 22, limit: HOSTED, larger: true },
    { name: "Linux, 16-core", mills: 42, limit: HOSTED, larger: true },
    { name: "Windows, 8-core", mills: 42, limit: HOSTED, larger: true },
    { name: "macOS, 12-core", mills: 77, limit: HOSTED, larger: true },
    { name: "macOS, 5-core (M2 Pro)", mills: 102, limit: HOSTED, larger: true },
    { name: FREE, mills: 0, limit: 7200 }
  ];
  // The labels GitHub's documentation lists for its own runners.
  var LABELS = new Map();
  [
    ["Linux, 2-core (ubuntu-latest)", "ubuntu-latest ubuntu-22.04 ubuntu-24.04 ubuntu-26.04"],
    ["Linux arm64, 2-core", "ubuntu-22.04-arm ubuntu-24.04-arm ubuntu-26.04-arm"],
    ["Linux, 1-core", "ubuntu-slim"],
    ["Windows, 2-core", "windows-latest windows-2022 windows-2025 windows-2025-vs2026 windows-11-arm windows-11-vs2026-arm"],
    ["macOS, 3 or 4-core (macos-latest)", "macos-latest macos-15 macos-26 xcode-27 macos-15-intel macos-26-intel"],
    ["macOS, 12-core", "macos-latest-large macos-15-large macos-26-large"],
    ["macOS, 5-core (M2 Pro)", "macos-latest-xlarge macos-15-xlarge macos-26-xlarge xcode-27-xlarge"],
    [FREE, "self-hosted"]
  ].forEach(function (row) { row[1].split(" ").forEach(function (label) { LABELS.set(label, row[0]); }); });
  function rateOf(name) { return RATES.filter(function (r) { return r.name === name; })[0] || null; }

  function number(n) { return n.toLocaleString("en-US"); }
  function plural(n, word) { return number(n) + " " + word + (n === 1 ? "" : "s"); }
  // Whole cents as $1.20. A sum with a part cent keeps it, as in $0.054.
  function money(mills) {
    var digits = String(Math.round(mills));
    while (digits.length < 4) digits = "0" + digits;
    var part = digits.slice(-3);
    return "$" + number(Number(digits.slice(0, -3))) + "." + (part.charAt(2) === "0" ? part.slice(0, 2) : part);
  }
  function plainNumber(text) {
    var t = String(text).trim().replace(/^(\d{1,3}(,\d{3})+)(?=\.|$)/, function (m) { return m.replace(/,/g, ""); });
    return /^(\d+(\.\d+)?|\.\d+)$/.test(t) ? Number(t) : null;
  }
  // A part minute is billed as a whole one.
  function minutes(text) { var n = plainNumber(text); return n ? Math.ceil(n) : null; }
  function runs(text) {
    var n = plainNumber(text);
    return n && n === Math.floor(n) && n <= MAX_RUNS ? n : null;
  }

  function problem(node, text) {
    var e = new Error((node ? "Line " + (node.line + 1) + ": " : "") + text);
    e.name = "MatrixProblem";
    return e;
  }

  // Values

  function show(node) {
    if (node.t === "seq") return "[" + node.items.map(show).join(", ") + "]";
    if (node.t === "map") return "{" + node.entries.map(function (e) { return e.key + ": " + show(e.node); }).join(", ") + "}";
    var v = Y.scalar(node);
    return v === "" ? "\"\"" : String(v);
  }
  // Equal text means the same value of the same type.
  function same(node) {
    if (node.same === undefined) {
      if (node.t === "seq") node.same = "[" + node.items.map(same).join(",") + "]";
      else if (node.t === "map") node.same = "{" + node.entries.map(function (e) { return JSON.stringify(e.key) + ":" + same(e.node); }).sort().join(",") + "}";
      else node.same = JSON.stringify(Y.scalar(node));
    }
    return node.same;
  }
  function strict(have, want) { return same(have) === same(want); }

  // GitHub documents loose equality for its expressions: letter case is ignored, and types
  // are turned into numbers. It does not say whether include and exclude work that way, or
  // whether part of a nested value is a match. This is only used to find the cases where
  // the answer would change the count, so the page can say so.
  function loose(have, want) {
    if (have.t !== want.t) return false;
    if (have.t === "map") {
      return want.entries.every(function (w) {
        return have.entries.some(function (h) { return h.key.toLowerCase() === w.key.toLowerCase() && loose(h.node, w.node); });
      });
    }
    if (have.t === "seq") return have.items.length === want.items.length && have.items.every(function (h, n) { return loose(h, want.items[n]); });
    var a = Y.scalar(have);
    var b = Y.scalar(want);
    if (typeof a === "string" && typeof b === "string") return a.toLowerCase() === b.toLowerCase();
    return Number(a) === Number(b);
  }

  // Reading the matrix

  // The first value or key that holds an expression, or null.
  function expression(node) {
    if (node.t === "str") return node.v.indexOf("${{") >= 0 ? node : null;
    return (node.items || node.entries).reduce(function (hit, x) {
      return hit || (x.key !== undefined && x.key.indexOf("${{") >= 0 ? { line: x.line, v: x.key } : expression(x.node || x));
    }, null);
  }
  function noExpression(node, what) {
    var hit = expression(node);
    if (!hit) return;
    throw problem(hit, what + " uses " + (/fromjson/i.test(hit.v) ? "fromJSON" : "an expression, ${{ }}") + ". GitHub works that out while the workflow runs, so this page cannot know the result and does not count this matrix. To count it, replace the expression with what it produces.");
  }
  function noBlockText(node) {
    if (node.block) throw problem(node, "A matrix value written as block text (| or >) is not read here. Write it on one line.");
    if (node.t === "seq") node.items.forEach(noBlockText);
    if (node.t === "map") node.entries.forEach(function (e) { noBlockText(e.node); });
  }

  function rules(node, name) {
    noExpression(node, "The " + name + " list");
    if (node.t !== "seq") throw problem(node, name + " needs a list of entries that each start with a dash." + (node.t === "str" && !node.v ? " It is empty here, so remove the line or add an entry." : ""));
    return node.items.map(function (item) {
      if (item.t !== "map" || !item.entries.length) throw problem(item, "Each " + name + " entry needs at least one \"name: value\" pair.");
      var used = new Set();
      return { line: item.line, node: item, pairs: item.entries.map(function (e) {
        var key = e.key.toLowerCase();
        if (used.has(key)) throw problem(e, "\"" + e.key + "\" is in this entry twice. GitHub ignores the case of variable names.");
        used.add(key);
        return { name: e.key, key: key, value: e.node };
      }) };
    });
  }

  // { vars: [{ name, key, values }], include: [rule], exclude: [rule] }
  function readMatrix(node) {
    if (node.t === "str") {
      noExpression(node, "The matrix");
      throw problem(node, "The matrix is empty or is not a list of variables.");
    }
    if (node.t !== "map") throw problem(node, "The matrix needs variables, such as os: [ubuntu-latest, windows-latest].");
    noBlockText(node);
    var spec = { vars: [], include: [], exclude: [] };
    var seen = new Set();
    node.entries.forEach(function (e) {
      noExpression({ t: "str", v: e.key, line: e.line }, "A variable name");
      if (e.key === "include" || e.key === "exclude") { spec[e.key] = rules(e.node, e.key); return; }
      var key = e.key.toLowerCase();
      if (key === "include" || key === "exclude") throw problem(e, "Write " + key + " in lower case, so it is not taken for a variable.");
      if (seen.has(key)) throw problem(e, "\"" + e.key + "\" is in the matrix twice. GitHub ignores the case of variable names.");
      seen.add(key);
      noExpression(e.node, "The variable \"" + e.key + "\"");
      if (e.node.t !== "seq") throw problem(e, "\"" + e.key + "\" needs a list of values, such as " + e.key + ": [" + (e.node.t === "str" && e.node.v ? show(e.node) : "one, two") + "].");
      if (!e.node.items.length) throw problem(e, "\"" + e.key + "\" is an empty list, so there is nothing to combine. Add a value or remove the variable.");
      spec.vars.push({ name: e.key, key: key, values: e.node.items });
    });
    if (!spec.vars.length && !spec.include.length) throw problem(node, "This matrix has no variables and no include entries.");
    spec.exclude.forEach(function (rule) {
      rule.pairs.forEach(function (p) {
        if (!seen.has(p.key)) throw problem(rule.node, "exclude names \"" + p.name + "\", which is not a variable of this matrix. GitHub's documentation does not say what happens then. Fix the name or remove the line.");
      });
    });
    var total = spec.vars.reduce(function (n, v) { return n * v.values.length; }, 1);
    if (total > MAX_COMBINATIONS) throw problem(node, "The lists alone make " + number(total) + " combinations. GitHub allows " + LIMIT + " jobs from a matrix, and this page stops at " + number(MAX_COMBINATIONS) + " combinations.");
    return spec;
  }

  // Applying the rules

  // A combination keeps its original values and what include added apart, because only the
  // original values decide whether an include entry fits.
  function expand(spec, match) {
    match = match || strict;
    var all = spec.vars.length ? [new Map()] : [];
    spec.vars.forEach(function (v) {
      var next = [];
      all.forEach(function (had) {
        v.values.forEach(function (value) {
          var c = new Map(had);
          c.set(v.key, { name: v.name, value: value });
          next.push(c);
        });
      });
      all = next;
    });
    var before = all.length;
    var removed = [];
    var kept = [];
    all.forEach(function (c) {
      var rule = spec.exclude.filter(function (r) {
        return r.pairs.every(function (p) { return match(c.get(p.key).value, p.value); });
      })[0];
      if (rule) removed.push({ values: c, rule: rule }); else kept.push({ values: c, added: new Map(), isNew: false });
    });
    var extra = [];
    spec.include.forEach(function (rule) {
      var fits = kept.filter(function (job) {
        return rule.pairs.every(function (p) {
          var original = job.values.get(p.key);
          return !original || match(original.value, p.value);
        });
      });
      fits.forEach(function (job) {
        rule.pairs.forEach(function (p) { if (!job.values.has(p.key)) job.added.set(p.key, { name: p.name, value: p.value }); });
      });
      if (!fits.length) {
        var values = new Map();
        rule.pairs.forEach(function (p) { values.set(p.key, { name: p.name, value: p.value }); });
        extra.push({ values: values, added: new Map(), isNew: true, rule: rule });
      }
    });
    return { before: before, removed: removed, jobs: kept.concat(extra) };
  }

  function valueIn(job, key) { return (job.values.get(key) || job.added.get(key) || {}).value || null; }
  function words(map) {
    return Array.from(map.values()).map(function (p) { return p.name + ": " + show(p.value); }).join(", ");
  }
  function signature(jobs) {
    return jobs.map(function (job) {
      return Array.from(job.values).concat(Array.from(job.added)).map(function (p) { return JSON.stringify(p[0]) + same(p[1].value); }).sort().join();
    }).join("\n");
  }

  // Which machine each job asks for

  var REFERENCE = /\$\{\{\s*matrix((?:\.[A-Za-z_][\w-]*|\[\s*'[^']*'\s*\])+)\s*\}\}/gi;
  function lookUp(path, job) {
    var keys = [];
    path.replace(/\.([A-Za-z_][\w-]*)|\[\s*'([^']*)'\s*\]/g, function (m, a, b) { keys.push((a || b).toLowerCase()); return m; });
    var node = valueIn(job, keys[0]);
    keys.slice(1).forEach(function (key) {
      var hit = node && node.t === "map" && node.entries.filter(function (e) { return e.key.toLowerCase() === key; })[0];
      node = hit ? hit.node : null;
    });
    return node;
  }
  // { label, rate: a name in RATES or "", why }
  function runner(node, job, again) {
    if (!node) return { label: "No runs-on", rate: "", why: "This job has no runs-on, so its machine is not known." };
    if (node.t === "seq") {
      var parts = node.items.map(function (n) { return runner(n, job, again); });
      if (parts.length === 1) return parts[0];
      var self = parts.some(function (p) { return p.label.toLowerCase() === "self-hosted"; });
      return { label: parts.map(function (p) { return p.label; }).join(" + ") || "No runs-on", rate: self ? FREE : "", why: "It asks for several labels at once." };
    }
    if (node.t === "map") return { label: show(node), rate: "", why: "It names a runner group or labels of your own." };
    REFERENCE.lastIndex = 0;
    var whole = REFERENCE.exec(node.v);
    if (whole && whole[0] === node.v.trim() && !again) {
      var hit = lookUp(whole[1], job);
      if (hit && hit.t !== "str") return runner(hit, job, true);
    }
    var missing = false;
    var label = node.v.replace(REFERENCE, function (m, path) {
      var got = lookUp(path, job);
      if (!got || got.t !== "str" || Y.scalar(got) === null) { missing = true; return m; }
      return String(Y.scalar(got));
    }).trim();
    if (missing) return { label: label, rate: "", why: "At least one job has no value for this, so GitHub would not know where to run it." };
    if (label.indexOf("${{") >= 0) return { label: label, rate: "", why: "It is an expression this page cannot read. It reads only ${{ matrix.name }}." };
    return { label: label || "No runs-on", rate: LABELS.get(label.toLowerCase()) || "", why: "It is not in GitHub's list of labels for its own runners." };
  }

  // Finding the matrix in what was pasted

  function find(top) {
    if (top.t === "str" && !top.v) throw problem(null, "Paste a workflow file, or the matrix part of one.");
    if (top.t !== "map") throw problem(top, "This is not a workflow or a matrix. Start the paste at jobs:, strategy: or matrix:.");
    var has = function (node, keys) { return keys.some(function (k) { return Y.get(node, k); }); };
    var jobs = Y.get(top, "jobs");
    if (jobs) {
      if (jobs.t !== "map") throw problem(jobs, "There are no jobs under jobs: here. Check the spaces at the start of the lines below it.");
      return { jobs: jobs.entries.map(function (e) { return { id: e.key, line: e.line, node: e.node }; }), whole: true };
    }
    if (has(top, ["strategy", "matrix"])) return { jobs: [{ id: "", line: top.line, node: top }], whole: false };
    if (top.entries.every(function (e) { return has(e.node, ["runs-on", "strategy", "uses", "steps"]); })) {
      return { jobs: top.entries.map(function (e) { return { id: e.key, line: e.line, node: e.node }; }), whole: true };
    }
    if (has(top, ["on", "runs-on", "steps"])) throw problem(null, "There is no matrix in this. Paste the whole workflow file, or start at jobs:, strategy: or matrix:.");
    if (top.entries.every(function (e) { return e.key === "include" || e.key === "exclude" || e.node.t === "seq" || /\$\{\{/.test(e.node.v || ""); })) {
      return { jobs: [{ id: "", line: top.line, matrix: top, node: { t: "map", entries: [], line: top.line } }], whole: false };
    }
    throw problem(null, "No matrix found. Start the paste at jobs:, strategy: or matrix:.");
  }

  // Without a runs-on, take the variable whose every value is a label GitHub lists.
  function guessRunsOn(jobs) {
    var keys = [];
    jobs.forEach(function (job) { [job.values, job.added].forEach(function (m) { m.forEach(function (p, key) { if (keys.indexOf(key) < 0) keys.push(key); }); }); });
    return keys.filter(function (key) {
      return jobs.every(function (job) {
        var v = valueIn(job, key);
        return v && v.t === "str" && LABELS.has(v.v.toLowerCase());
      });
    })[0] || (keys.indexOf("os") >= 0 ? "os" : "");
  }

  function readJob(item) {
    var body = item.node;
    var out = { id: item.id, line: item.line, notes: [], jobs: [], before: 0, removed: [], spec: null, error: "" };
    var called = "";
    try {
      if (body.t !== "map") throw problem(item, "This job has no \"key: value\" lines under it.");
      var strategy = Y.get(body, "strategy");
      var matrix = item.matrix || Y.get(body, "matrix");
      if (strategy) {
        if (strategy.t === "str") noExpression(strategy, "The strategy");
        if (strategy.t !== "map") throw problem(strategy, "Nothing is indented under strategy:. Check the spaces at the start of the lines below it.");
        matrix = Y.get(strategy, "matrix");
      }
      if (matrix) {
        out.spec = readMatrix(matrix);
        var done = expand(out.spec);
        out.jobs = done.jobs;
        out.before = done.before;
        out.removed = done.removed;
        var other = expand(out.spec, loose);
        if (signature(other.jobs) !== signature(done.jobs)) {
          out.notes.push("An include or exclude value nearly matches a matrix value, such as 14 and \"14\", a different letter case, or part of a nested value. GitHub's documentation does not say whether that counts as a match. Counted here as no match, which gives " + plural(done.jobs.length, "job") + ". If it matches, there are " + number(other.jobs.length) + (other.jobs.length === done.jobs.length ? ", with different values" : "") + ". Write both the same way to be sure.");
        }
        numberNotes(out.spec).forEach(function (n) { out.notes.push(n); });
      } else out.jobs = [{ values: new Map(), added: new Map(), isNew: false }];

      var uses = Y.get(body, "uses");
      if (uses) {
        called = "It calls another workflow, " + show(uses) + ", " + (out.jobs.length === 1 ? "once" : number(out.jobs.length) + " times") + ". The jobs each call starts are in that file, so they are not counted here.";
        throw problem(null, called);
      }
      var on = Y.get(body, "runs-on");
      var guess = !on && matrix && !Y.get(body, "steps") ? guessRunsOn(out.jobs) : "";
      if (guess) {
        on = { t: "str", v: "${{ matrix['" + guess + "'] }}", line: item.line };
        out.notes.push("There is no runs-on in what you pasted, so \"" + guess + "\" is taken as the machine.");
      }
      out.runsOn = on;
      out.jobs.forEach(function (job) { job.runner = runner(on, job); });
    } catch (e) {
      if (e.name !== "MatrixProblem") throw e;
      out.error = e.message;
      out.jobs = [];
      return out;
    }
    if (out.jobs.length > LIMIT) out.over = true;
    if (Y.get(body, "if")) out.notes.push("It has an if condition. It is counted as if the condition is true.");
    if (Y.get(body, "continue-on-error")) out.notes.push("continue-on-error changes whether a failed job fails the run. The job still runs, so it is counted and priced like the others.");
    return out;
  }

  // Plain 3.10 is the number 3.1 in YAML. Few people mean that.
  function numberNotes(spec) {
    var found = new Map();
    spec.vars.map(function (v) { return v.values; }).concat(spec.include.map(function (r) { return r.pairs.map(function (p) { return p.value; }); })).forEach(function (values) {
      values.forEach(function (n) {
        if (n.t === "str" && n.plain && typeof Y.scalar(n) === "number" && /^\d+\.\d*0$/.test(n.v)) found.set(n.v, String(Y.scalar(n)));
      });
    });
    return Array.from(found).map(function (p) { return p[0] + " has no quotes, so YAML reads it as the number " + p[1] + ". Write \"" + p[0] + "\" if you mean the version."; });
  }

  // { jobs: [readJob], whole }, or throws with a message to show.
  function read(text) {
    var found = find(Y.parse(text));
    var out = { whole: found.whole, jobs: found.jobs.map(readJob) };
    out.total = out.jobs.reduce(function (n, j) { return n + j.jobs.length; }, 0);
    return out;
  }

  // One line to fill in for each workflow job and machine.
  function systems(result) {
    var map = new Map();
    result.jobs.forEach(function (j) {
      j.jobs.forEach(function (job) {
        job.system = j.id + "\n" + job.runner.label;
        if (!map.has(job.system)) map.set(job.system, { key: job.system, id: j.id, label: job.runner.label, rate: job.runner.rate, why: job.runner.why, count: 0 });
        map.get(job.system).count++;
      });
    });
    return Array.from(map.values());
  }

  // choice(system key) gives { minutes, mills }. Each job is rounded up by itself.
  function price(jobs, choice) {
    return jobs.reduce(function (sum, job) {
      var c = choice(job.system);
      sum.minutes += c.minutes;
      sum.mills += c.minutes * c.mills;
      return sum;
    }, { minutes: 0, mills: 0 });
  }

  // What is left after dropping one value of a variable, or one include entry. Dropping a
  // value also drops the include and exclude lines that name it. Left in place, an include
  // line that only added to those jobs would start a job of its own.
  function drops(j, choice) {
    if (!j.spec || j.jobs.length < 2) return [];
    var now = price(j.jobs, choice);
    var out = [];
    function without(spec) {
      var jobs = expand(spec).jobs;
      jobs.forEach(function (job) { job.system = j.id + "\n" + runner(j.runsOn, job).label; });
      return jobs;
    }
    function add(name, spec, leftover) {
      var jobs = without(spec);
      var after = price(jobs, choice);
      if (jobs.length < j.jobs.length) out.push({ id: j.id, name: name, jobs: j.jobs.length - jobs.length, minutes: now.minutes - after.minutes, mills: now.mills - after.mills, leftover: leftover || 0 });
    }
    j.spec.vars.forEach(function (v) {
      var done = new Set();
      v.values.forEach(function (value) {
        if (done.has(same(value))) return;
        done.add(same(value));
        var left = v.values.filter(function (o) { return !strict(o, value); });
        if (!left.length) return;
        var other = function (rule) { return !rule.pairs.some(function (p) { return p.key === v.key && strict(p.value, value); }); };
        var vars = j.spec.vars.map(function (o) { return o === v ? { name: v.name, key: v.key, values: left } : o; });
        var include = j.spec.include.filter(other);
        var stays = include.length === j.spec.include.length ? 0 : expand({ vars: vars, include: j.spec.include, exclude: j.spec.exclude }).jobs.length -
          expand({ vars: vars, include: include, exclude: j.spec.exclude }).jobs.length;
        add(v.name + ": " + show(value), { vars: vars, include: include, exclude: j.spec.exclude.filter(other) }, stays);
      });
    });
    j.jobs.forEach(function (job) {
      if (!job.isNew) return;
      add("the include entry on line " + (job.rule.line + 1) + " (" + words(job.values) + ")", { vars: j.spec.vars, exclude: j.spec.exclude, include: j.spec.include.filter(function (r) { return r !== job.rule; }) });
    });
    return out;
  }

  // The page

  function start(doc) {
    var form = doc.querySelector("[data-matrix-form]");
    if (!form) return;
    var $ = function (name) { return doc.querySelector("[data-" + name + "]"); };
    var text = $("text");
    var EXAMPLE = text.defaultValue;
    var FIRST = 50;
    var chosen = {}; // what the visitor typed, by system, so a new paste keeps it
    var shown = "";
    var result = null;
    var list = [];
    var everyJob = false;
    var timer = 0;

    function el(tag, words, cls) {
      var e = doc.createElement(tag);
      if (words) e.textContent = words;
      if (cls) e.className = cls;
      return e;
    }
    function put(name, words) { if ($(name).textContent !== words) $(name).textContent = words; }
    function mark(input, box, words) {
      if (words) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
      box.hidden = !words;
      if (box.textContent !== words) box.textContent = words;
    }
    function fill(name, items, make) {
      var box = $(name);
      box.textContent = "";
      items.forEach(function (item) { box.appendChild(make(item)); });
    }
    function row(cells) {
      var tr = el("tr");
      cells.forEach(function (c, n) {
        var cell = el(n ? "td" : "th", typeof c === "string" ? c : "", n && typeof c === "string" ? "num" : "");
        if (!n) cell.setAttribute("scope", "row");
        if (typeof c !== "string") cell.appendChild(c);
        tr.appendChild(cell);
      });
      return tr;
    }

    function systemRow(s, n) {
      var had = chosen[s.key] = chosen[s.key] || { minutes: "5", rate: "" };
      var li = el("li");
      var name = (s.id ? s.id + " on " : "") + s.label;
      li.appendChild(el("h3", name));
      li.appendChild(el("p", plural(s.count, "job") + " each run." + (s.rate ? "" : " " + s.why + " Choose its price."), "small"));
      var fields = el("div", "", "fields fields-top");
      function field(tag, id, label, set) {
        var box = el("div", "", "field");
        var lab = el("label", label);
        lab.htmlFor = id;
        lab.appendChild(el("span", ", " + name, "sr"));
        var input = el(tag);
        input.id = id;
        input.setAttribute("aria-describedby", id + "-error");
        set(input);
        var error = el("p", "", "field-error");
        error.id = id + "-error";
        error.hidden = true;
        [lab, input, error].forEach(function (x) { box.appendChild(x); });
        fields.appendChild(box);
        return { input: input, error: error };
      }
      s.time = field("input", "min-" + n, "Minutes for one job", function (input) {
        input.type = "text";
        input.inputMode = "decimal";
        input.autocomplete = "off";
        input.value = had.minutes;
        input.addEventListener("input", function () { had.minutes = input.value; costs(); });
      });
      s.price = field("select", "rate-" + n, "Price a minute", function (input) {
        if (!s.rate) { var none = el("option", "Choose one"); none.value = ""; input.appendChild(none); }
        RATES.forEach(function (r) {
          var o = el("option", r.name + ", " + (r.mills ? "$" + (r.mills / 1000).toFixed(3) : "$0"));
          o.value = r.name;
          input.appendChild(o);
        });
        input.value = had.rate || s.rate;
        input.addEventListener("change", function () { had.rate = input.value; costs(); });
      });
      li.appendChild(fields);
      return li;
    }

    function stop(message) {
      result = null;
      shown = "";
      mark(text, $("text-error"), message);
      ["systems-box", "results"].forEach(function (n) { $(n).hidden = true; });
      put("summary", message ? "Fix the text above to see the jobs." : "Paste a matrix to see the jobs it starts.");
    }

    function readText() {
      if (!text.value.trim()) return stop("");
      try { result = read(text.value); } catch (e) {
        if (e.name !== "YamlProblem" && e.name !== "MatrixProblem") throw e;
        return stop(e.message);
      }
      mark(text, $("text-error"), "");
      everyJob = false;
      list = systems(result);
      var key = JSON.stringify(list.map(function (s) { return [s.key, s.rate, s.count]; }));
      if (key !== shown) {
        shown = key;
        fill("systems", list, function (s) { return systemRow(s, list.indexOf(s)); });
      }
      $("systems-box").hidden = !list.length;
      costs();
    }

    function costs() {
      var count = runs($("runs").value);
      mark($("runs"), $("runs-error"), count === null ? "Use a whole number from 1 to 1,000,000." : "");
      if (!result) return;
      var bad = count === null;
      var unpriced = 0;
      var choice = {};
      var standard = $("plan").value === "standard";
      var needsPlan = false;
      list.forEach(function (s, n) {
        var had = chosen[s.key];
        // The row on the page may be one drawn for an earlier, equal list.
        s.time = s.time || { input: doc.getElementById("min-" + n), error: doc.getElementById("min-" + n + "-error") };
        s.price = s.price || { input: doc.getElementById("rate-" + n), error: doc.getElementById("rate-" + n + "-error") };
        var rate = rateOf(had.rate || s.rate);
        var m = minutes(had.minutes);
        var wrong = m === null ? "Use minutes above 0, such as 4.5." : rate && m > rate.limit ? "This runner stops a job at " + number(rate.limit) + " minutes. Enter the time for one job, not the whole month." : "";
        mark(s.time.input, s.time.error, wrong);
        if (wrong) bad = true;
        if (!rate) unpriced++;
        if (rate && rate.larger && standard) needsPlan = true;
        choice[s.key] = { minutes: m || 0, mills: rate ? rate.mills : 0 };
      });
      mark($("plan"), $("plan-error"), needsPlan ? "Larger runners need GitHub Team or Enterprise Cloud. Change the plan or the runner." : "");
      if (needsPlan) bad = true;
      draw(count, bad, unpriced, function (key) { return choice[key]; });
    }

    function draw(count, bad, unpriced, choice) {
      var over = result.jobs.filter(function (j) { return j.over; });
      var failed = result.jobs.filter(function (j) { return j.error; });
      var all = [];
      result.jobs.forEach(function (j) { j.jobs.forEach(function (job) { all.push({ of: j, job: job }); }); });
      var priced = !bad && !unpriced && !over.length && all.length > 0;
      var total = priced ? price(all.map(function (a) { return a.job; }), choice) : null;
      var others = failed.length ? " " + (failed.length === 1 ? "One job in the file is" : number(failed.length) + " jobs in the file are") + " not in this count. See below." : "";

      $("results").hidden = false;
      put("summary", over.length ? "This matrix makes " + number(over[0].jobs.length) + " jobs. GitHub's limit is " + LIMIT + ", so it needs to be smaller before it can be priced." :
        !all.length ? (failed.length ? "Nothing here could be counted. The reason is below." : "Every combination is excluded, so this matrix has no jobs.") :
        "One push starts " + plural(all.length, "job") + (total ? ": " + plural(total.minutes, "billed minute") + ", " + money(total.mills) + "." :
          bad ? ". Fix the marked box to see the cost." : ". Choose a price for " + plural(unpriced, "machine") + " to see the cost.") + others);
      put("sum-jobs", over.length ? "-" : number(all.length));
      put("sum-minutes", bad || over.length ? "-" : number(price(all.map(function (a) { return a.job; }), choice).minutes));
      put("sum-push", total ? money(total.mills) : "-");
      put("sum-month", total ? money(total.mills * count) : "-");

      fill("failed", failed, function (j) {
        var li = el("li");
        li.appendChild(el("strong", (j.id ? j.id : "This matrix") + " is not counted. "));
        li.appendChild(doc.createTextNode(j.error));
        return li;
      });
      $("failed-box").hidden = !failed.length;

      var notes = [];
      result.jobs.forEach(function (j) {
        if (j.error) return;
        var name = j.id && result.jobs.length > 1 ? j.id + ": " : "";
        if (j.spec) {
          var fresh = j.jobs.filter(function (job) { return job.isNew; }).length;
          notes.push(name + (j.spec.vars.length ? plural(j.before, "combination") + " from the lists, " + number(j.removed.length) + " removed by exclude, " + number(fresh) + " added by include: " : "No lists, so each include entry is its own job: ") + plural(j.jobs.length, "job") + ".");
        }
        j.notes.forEach(function (n) { notes.push(name + n); });
      });
      if (!over.length && all.length > LIMIT) notes.push("GitHub's limit is " + LIMIT + " jobs from a matrix in each workflow run. The jobs in this file add up to " + number(all.length) + ". Its documentation does not say whether several matrices share the limit.");
      fill("notes", notes, function (n) { return el("li", n); });

      $("jobs-box").hidden = !all.length || over.length > 0;
      var few = everyJob ? all : all.slice(0, FIRST);
      fill("jobs", $("jobs-box").hidden ? [] : few, function (a) {
        var c = choice(a.job.system);
        var cell = el("span");
        if (a.of.id) cell.appendChild(el("strong", a.of.id + (a.job.values.size ? " " : "")));
        cell.appendChild(doc.createTextNode(words(a.job.values) || (a.of.id ? "" : "One job")));
        var more = [];
        if (a.job.isNew && a.of.spec.vars.length) more.push("Added by include, line " + (a.job.rule.line + 1));
        if (a.job.added.size) more.push("include also sets " + words(a.job.added));
        if (more.length) cell.appendChild(el("span", more.join(". "), "from"));
        var rate = rateOf(chosen[a.job.system].rate || a.job.runner.rate);
        var where = el("span", a.job.runner.label);
        return row([cell, where, c.minutes ? number(c.minutes) : "-", c.minutes && rate ? money(c.minutes * c.mills) : "-"]);
      });
      $("more").hidden = few.length === all.length || $("jobs-box").hidden;
      put("more", "Show all " + number(all.length) + " jobs");

      var gone = [];
      result.jobs.forEach(function (j) { if (!j.error) j.removed.forEach(function (r) { gone.push((j.id ? j.id + " " : "") + words(r.values) + " (line " + (r.rule.line + 1) + ")"); }); });
      $("gone-box").hidden = !gone.length;
      put("gone-title", plural(gone.length, "combination") + " removed by exclude");
      fill("gone", gone.slice(0, 256), function (g) { return el("li", g); });

      var saves = [];
      if (total) result.jobs.forEach(function (j) { saves = saves.concat(drops(j, choice)); });
      saves.sort(function (a, b) { return b.mills - a.mills || b.jobs - a.jobs; });
      $("saves-box").hidden = !saves.length;
      fill("saves", saves.slice(0, FIRST), function (s) {
        var cell = el("span");
        if (s.id && result.jobs.length > 1) cell.appendChild(el("strong", s.id + " "));
        cell.appendChild(doc.createTextNode(s.name));
        if (s.leftover) cell.appendChild(el("span", "Also delete the include lines that name it. Left in, they start " + plural(s.leftover, "job") + ".", "from"));
        return row([cell, number(s.jobs), money(s.mills), money(s.mills * count)]);
      });
      put("saves-more", saves.length > FIRST ? "The " + FIRST + " largest of " + number(saves.length) + " are shown." : "");
    }

    text.addEventListener("input", function () { root.clearTimeout(timer); timer = root.setTimeout(readText, 250); });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    $("runs").addEventListener("input", costs);
    $("plan").addEventListener("change", costs);
    $("clear").addEventListener("click", function () { text.value = ""; readText(); text.focus(); });
    $("example").addEventListener("click", function () { text.value = EXAMPLE; readText(); text.focus(); });
    $("more").addEventListener("click", function () {
      everyJob = true;
      costs();
      var next = $("jobs").children[FIRST];
      if (next) { next.tabIndex = -1; next.focus(); }
    });
    form.hidden = false;
    readText(); // the browser may have kept text from an earlier visit
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { RATES: RATES, LABELS: LABELS, FREE: FREE, LIMIT: LIMIT, read: read, readMatrix: readMatrix, expand: expand, systems: systems, price: price, drops: drops, money: money, minutes: minutes, runs: runs, show: show, words: words };
  } else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
