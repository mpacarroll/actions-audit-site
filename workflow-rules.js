// The rules behind /tools/workflow-checker/ (hq#2732). Pure functions: no page, no network.
//
// DOUBLE-FIRE, MACOS, NO-CANCEL and SPLIT-JOBS are the audit engine's own rules, with its
// codes (check-actions-budget.sh in ai-instructions, printed in sample/report.md). A test
// holds the two together: the sample workflows must give the findings the sample report has.
// The engine reads text lines, and this reads parsed YAML, so it also knows a matrix, a
// paths-only push and a tag-only push. The other rules exist only here.
(function (root) {
  "use strict";

  // Tenths of a cent a minute. A test compares these with scripts/rates.mjs.
  var MILLS = { linux: 6, windows: 10, macos: 62, "macos-large": 77, "macos-xlarge": 102 };
  var MAX_CHARS = 500000;
  var BIG_MATRIX = 6;       // jobs from one matrix
  var LONG_TIMEOUT = 120;   // minutes
  var MONTHLY_DAILY = 32;   // scheduled runs in 30 days: more than once a day
  var MONTHLY_OFTEN = 240;  // every three hours or more

  var isMap = function (v) { return Boolean(v) && typeof v === "object" && !Array.isArray(v); };
  var has = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var list = function (v) { return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]; };
  var text = function (v) { return typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : ""; };
  var plural = function (n, one, many) { return n.toLocaleString("en-US") + " " + (n === 1 ? one : many || one + "s"); };
  var dollars = function (mills) { return "$" + (mills / 1000).toFixed(mills % 10 ? 3 : 2); };
  var rate = function (key) { return "$" + (MILLS[key] / 1000).toFixed(3); };

  function names(ids) {
    var shown = ids.slice(0, 4).map(function (id) { return "`" + id + "`"; });
    if (ids.length > 4) shown.push(plural(ids.length - 4, "other", "others"));
    var last = shown.pop();
    return (ids.length === 1 ? "Job " : "Jobs ") + (shown.length ? shown.join(", ") + " and " + last : last);
  }

  // ---- Triggers -----------------------------------------------------------------------

  function triggers(on) {
    if (typeof on === "string") on = [on];
    if (Array.isArray(on)) {
      var out = {};
      on.forEach(function (name) { if (typeof name === "string") out[name] = {}; });
      return Object.keys(out).length ? out : null;
    }
    if (!isMap(on)) return null;
    var map = {};
    Object.keys(on).forEach(function (k) { map[k] = on[k] === null || on[k] === undefined ? {} : on[k]; });
    return map;
  }

  var PATTERN = /[*?+[\]!]/; // the characters GitHub reads as a pattern in a branch name

  // Which commits start a push run: every branch, "many" (a pattern that can match the branch
  // behind a pull request), the branches named, or tags only.
  function pushReach(push) {
    if (!isMap(push)) return "all";
    var branches = list(push.branches).map(text);
    if (has(push, "branches")) return branches.some(function (b) { return b === "*" || b === "**"; }) ? "all"
      : branches.some(function (b) { return b.charAt(0) !== "!" && PATTERN.test(b); }) ? "many" : "some";
    if (has(push, "branches-ignore")) return list(push["branches-ignore"]).map(text).indexOf("**") >= 0 ? "tags" : "many";
    if (has(push, "tags") || has(push, "tags-ignore")) return "tags";
    return "all";
  }

  // A pull request run for each new commit. `types: [closed]` and the like do not.
  function followsCommits(pr) {
    if (!isMap(pr) || !has(pr, "types")) return true;
    return list(pr.types).indexOf("synchronize") >= 0;
  }

  // The branch work is merged into, as far as the file names one. "" when it does not.
  function mainBranch(on) {
    var named = [];
    ["push", "pull_request", "pull_request_target"].forEach(function (e) {
      if (isMap(on[e])) named = named.concat(list(on[e].branches).map(text));
    });
    named = named.filter(function (b) { return b && !PATTERN.test(b); });
    return ["main", "master"].filter(function (b) { return named.indexOf(b) >= 0; })[0] || named[0] || "";
  }

  // ---- Schedules ----------------------------------------------------------------------

  var MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  var DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

  function cronField(src, low, high, words, base) {
    var set = {};
    var value = function (s) {
      var w = words ? words.indexOf(s.toLowerCase()) : -1;
      if (w >= 0) return w + base;
      return /^\d+$/.test(s) ? Number(s) : NaN;
    };
    var parts = src.split(",");
    for (var i = 0; i < parts.length; i++) {
      var m = /^([^/]+)(?:\/(\d+))?$/.exec(parts[i]);
      if (!m) return null;
      var step = m[2] === undefined ? 1 : Number(m[2]);
      var from = low, to = high;
      if (m[1] !== "*") {
        var ends = m[1].split("-");
        if (ends.length > 2) return null;
        from = value(ends[0]);
        to = ends.length === 2 ? value(ends[1]) : m[2] === undefined ? from : high;
      }
      if (!step || !(from >= low && to <= high && from <= to)) return null;
      for (var n = from; n <= to; n += step) set[n] = true;
    }
    return set;
  }

  // GitHub starts a schedule once every 5 minutes at most, so of a day's times (in minutes)
  // this keeps the ones that are 5 or more after the last one kept.
  function spaced(times) {
    var last = -Infinity;
    return times.filter(function (t) { if (t - last < 5) return false; last = t; return true; });
  }

  // Runs in an average 30 days, counted over a year. null when it is not a cron line.
  // written: what the line asks for. runs: the most GitHub starts.
  function schedule(cron) {
    var f = text(cron).trim().split(/\s+/);
    if (f.length !== 5) return null;
    var min = cronField(f[0], 0, 59), hour = cronField(f[1], 0, 23), dom = cronField(f[2], 1, 31);
    var month = cronField(f[3], 1, 12, MONTHS, 1), dow = cronField(f[4], 0, 6, DAYS, 0);
    if (!min || !hour || !dom || !month || !dow) return null;
    // Cron runs on either day field when both are set, and on the one that is set otherwise.
    var either = f[2][0] !== "*" && f[4][0] !== "*";
    var days = 0;
    for (var d = new Date(Date.UTC(2027, 0, 1)); d.getUTCFullYear() === 2027; d.setUTCDate(d.getUTCDate() + 1)) {
      if (!month[d.getUTCMonth() + 1]) continue;
      var a = Boolean(dom[d.getUTCDate()]), b = Boolean(dow[d.getUTCDay()]);
      if (either ? a || b : a && b) days += 1;
    }
    var times = [];
    Object.keys(hour).forEach(function (h) { Object.keys(min).forEach(function (m) { times.push(h * 60 + Number(m)); }); });
    var monthly = function (perDay) { return Math.round(perDay * days / 365 * 30); };
    return { written: monthly(times.length), runs: monthly(spaced(times.sort(function (a, b) { return a - b; })).length) };
  }
  function runsPerMonth(cron) { var s = schedule(cron); return s && s.runs; }

  // ---- Matrices -----------------------------------------------------------------------

  // Aliases can make a small file enormous, or point back at itself, so this stops counting.
  function same(a, b, left) {
    left = left || { n: 1000 };
    if (a === b) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object" || (left.n -= 1) < 0) return false;
    var k = Object.keys(a);
    return Array.isArray(a) === Array.isArray(b) && k.length === Object.keys(b).length && k.every(function (x) { return has(b, x) && same(a[x], b[x], left); });
  }

  // The jobs one matrix starts, the way GitHub's docs describe include and exclude.
  // null when the file does not say, because an expression fills it in at run time.
  function expand(matrix) {
    if (!isMap(matrix)) return null;
    var keys = Object.keys(matrix).filter(function (k) { return k !== "include" && k !== "exclude"; });
    var size = 1;
    for (var i = 0; i < keys.length; i++) {
      if (!Array.isArray(matrix[keys[i]])) return null;
      size *= matrix[keys[i]].length;
    }
    var include = matrix.include === undefined ? [] : matrix.include;
    var exclude = matrix.exclude === undefined ? [] : matrix.exclude;
    if (!Array.isArray(include) || !Array.isArray(exclude) || !include.every(isMap) || !exclude.every(isMap)) return null;
    if (size > 5000 || include.length > 5000) return null;
    var combos = keys.length ? [{}] : [];
    keys.forEach(function (k) {
      var next = [];
      combos.forEach(function (c) {
        matrix[k].forEach(function (v) { var n = Object.assign({}, c); n[k] = v; next.push(n); });
      });
      combos = next;
    });
    combos = combos.filter(function (c) {
      return !exclude.some(function (e) {
        return Object.keys(e).every(function (k) { return has(c, k) && same(c[k], e[k]); });
      });
    });
    var first = combos.length;
    include.forEach(function (add) {
      var fits = false;
      for (var j = 0; j < first; j++) {
        if (keys.every(function (k) { return !has(add, k) || same(add[k], combos[j][k]); })) {
          combos[j] = Object.assign({}, combos[j], add);
          fits = true;
        }
      }
      if (!fits) combos.push(Object.assign({}, add));
    });
    return combos;
  }

  // ---- Runners ------------------------------------------------------------------------

  function classify(labels) {
    var low = labels.map(function (l) { return l.toLowerCase(); });
    if (low.indexOf("self-hosted") >= 0) return "self";
    for (var i = 0; i < low.length; i++) {
      var l = low[i];
      if (/^(macos|xcode)-.*-xlarge$/.test(l)) return "macos-xlarge";
      if (/^macos-.*-large$/.test(l)) return "macos-large";
      if (/^(macos-(latest|\d+(\.\d+)?)(-intel)?|xcode-\d+)$/.test(l)) return "macos";
      if (/(^|[-_])\d+[-_]?cores?($|[-_])/.test(l)) return "larger";
      if (/^windows-(latest|20\d\d(-vs\d+)?|11(-vs\d+)?-arm)$/.test(l)) return "windows";
      if (/^ubuntu-(latest|slim|\d\d\.\d\d(-arm)?)$/.test(l)) return "linux";
    }
    return "unknown";
  }

  // Fill ${{ matrix.x }} from one combination. null when anything else is left in there.
  function fill(label, combo) {
    var known = true;
    var out = label.replace(/\$\{\{\s*([^}]*?)\s*\}\}/g, function (all, expr) {
      if (!/^matrix(\.[\w-]+)+$/.test(expr) || !combo) { known = false; return all; }
      var v = combo;
      expr.split(".").slice(1).forEach(function (k) { v = isMap(v) && has(v, k) ? v[k] : undefined; });
      if (Array.isArray(v)) return v.map(text).join("\n"); // a list of labels
      if (text(v) === "") { known = false; return all; }
      return text(v);
    });
    return known ? out : null;
  }

  // One entry for each job the file starts: { kind, label }.
  function runners(job, combos) {
    var on = job["runs-on"];
    if (isMap(on)) {
      if (!has(on, "labels")) return [{ kind: "unknown", label: "group " + text(on.group) }];
      on = on.labels;
    }
    var labels = list(on).map(text).filter(Boolean);
    return (combos && combos.length ? combos : [null]).map(function (combo) {
      var filled = [];
      for (var i = 0; i < labels.length; i++) {
        var f = fill(labels[i], combo);
        if (f === null) return { kind: classify(labels) === "self" ? "self" : "unknown", label: labels.join(", ") };
        filled = filled.concat(f.split("\n"));
      }
      return { kind: classify(filled), label: filled.join(", ") };
    });
  }

  // ---- Steps --------------------------------------------------------------------------

  var INSTALL = [
    [/\bnpm (ci|install|i)\b(?! +(-g|--global))/, "npm"],
    [/\byarn( install)?( --|\s*$)/m, "yarn"], [/\bpnpm (install|i)\b/, "pnpm"],
    [/\bpip3? install\b.*-r\b/, "pip"], [/\bpoetry install\b/, "poetry"],
    [/\bbundle install\b/, "bundler"], [/\bpod install\b/, "cocoapods"],
    [/\bcargo (build|test)\b/, "cargo"], [/\bcomposer install\b/, "composer"],
    [/(^|[\s/])(gradle|gradlew)\b/m, "gradle"], [/\b(mvn|mvnw)\b/, "maven"], [/\bdotnet restore\b/, "nuget"]
  ];
  var off = function (v) { return v === undefined || v === null || v === "" || v === false || v === "false"; };

  function readSteps(steps) {
    var s = { installs: [], cached: false, hidden: false, docker: 0, dockerCached: 0, artifacts: 0, pathCheck: false };
    steps.forEach(function (step) {
      if (!isMap(step)) return;
      var uses = text(step.uses), input = isMap(step.with) ? step.with : {}, run = text(step.run);
      var action = uses.split("@")[0].toLowerCase();
      if (/^\.\/|^\$\//.test(uses)) s.hidden = true;
      if (/cache/.test(action) || !off(input.cache) || !off(input["bundler-cache"])) s.cached = true;
      if (/^(gradle\/|actions\/setup-go$|astral-sh\/setup-uv$)/.test(action) && input.cache !== false) s.cached = true;
      if (/paths-filter|changed-files/.test(action) || /git diff --name-only/.test(run)) s.pathCheck = true;
      if (action === "actions/upload-artifact" && off(input["retention-days"])) s.artifacts += 1;
      if (action === "docker/build-push-action") { s.docker += 1; if (!off(input["cache-from"])) s.dockerCached += 1; }
      // Comments and echoed text are not commands.
      var commands = run.replace(/\\\r?\n/g, " ").split("\n").filter(function (l) { return !/^\s*(#|echo\b)/.test(l); });
      commands.forEach(function (line) {
        INSTALL.forEach(function (p) { if (p[0].test(line) && s.installs.indexOf(p[1]) < 0) s.installs.push(p[1]); });
        if (/\bdocker (buildx )?build\b/.test(line)) { s.docker += 1; if (/--cache-from/.test(line)) s.dockerCached += 1; }
      });
    });
    return s;
  }

  // ---- The check ----------------------------------------------------------------------

  var asText = function (s) { return "'" + s.replace(/'/g, "''") + "'"; }; // in YAML and in an expression
  var plainName = function (s) { return /^[A-Za-z][\w./-]*$/.test(s) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(s) ? s : asText(s); };

  // The rule on /guides/concurrency/: a new push cancels the old run, and each run on the main
  // branch has a group of its own, so none of those is canceled or replaced while it waits.
  // On pull_request_target, github.ref is the default branch for every pull request, so there
  // the pull request's own number comes first. It is empty on a push.
  function fixCancel(branch, target) {
    return "concurrency:\n  group: ${{ github.workflow }}-${{ " + (target ? "github.event.pull_request.number || " : "") + "github.ref == " + asText("refs/heads/" + branch) + " && github.run_id || github.ref }}\n  cancel-in-progress: true";
  }
  // For pushes to a fixed list of branches only, where a group for each run would do nothing.
  var FIX_QUEUE = "# one run goes and one waits; a newer run takes the place of the waiting one.\n# leave this out if every run matters\nconcurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: false";

  // Contexts that are empty on a push, and ones that are the same for every push to one branch.
  var EMPTY_ON_PUSH = /^github\.(head_ref|base_ref|event\.number|event\.pull_request\.(number|head\.ref))$/;
  var BRANCH = /^github\.ref(_name)?$/;
  var FIXED = /^github\.(workflow|workflow_ref|repository|event_name)$/;

  // True only when every push to a branch surely gets the same group, named after the branch.
  // Each expression has to be plain contexts joined by ||. Anything else is not guessed at.
  function groupsByBranch(group) {
    var sure = true, branch = false;
    var rest = group.replace(/\$\{\{([\s\S]*?)\}\}/g, function (all, expr) {
      var used = expr.split("||").map(function (c) { return c.trim().toLowerCase(); })
        .filter(function (c) { return !EMPTY_ON_PUSH.test(c); })[0];
      if (used === undefined) return "";
      if (BRANCH.test(used)) branch = true;
      else if (!FIXED.test(used)) sure = false;
      return "";
    });
    return sure && branch && rest.indexOf("${{") < 0;
  }

  // Guides are paths on this site. Every code here has one, and a test opens each.
  var GUIDES = {
    "DOUBLE-FIRE": ["/guides/double-runs/", "Stop runs that fire twice"],
    "MACOS": ["/guides/macos-minutes/", "Which jobs need a Mac"],
    "LARGER": ["/answers/#larger-runner", "When a larger runner is worth its price"],
    "SCHEDULE": ["/guides/path-filters/", "Skip runs that do not need to happen"],
    "MATRIX": ["/guides/ci-cost-audit-checklist/", "The CI cost checklist"],
    "NO-CANCEL": ["/guides/concurrency/", "Cancel old runs"],
    "MAIN-CANCEL": ["/guides/concurrency/", "Keep every run on the main branch"],
    "WINDOWS": ["/guides/bill-too-high/", "Find the cause of a high bill"],
    "NO-PATHS": ["/guides/path-filters/", "Skip runs that do not need to happen"],
    "NO-CACHE": ["/guides/caching/", "Cache dependencies"],
    "DOCKER": ["/guides/caching/", "Cache what you download"],
    "TIMEOUT": ["/answers/#six-hours", "How long a stuck job can run"],
    "SPLIT-JOBS": ["/guides/rounded-minutes/", "Why short jobs cost a full minute"],
    "RETENTION": ["/guides/ci-cost-audit-checklist/", "The CI cost checklist"]
  };
  var CODES = Object.keys(GUIDES); // in the order findings are listed

  function fail(message) { return { state: "unread", message: message, findings: [], notes: [], unread: [] }; }

  // Never lets a surprise look like a clean file.
  function check(source, yaml) {
    try { return look(source, yaml); } catch (e) { return fail("Something in it is laid out in a way we did not expect."); }
  }

  function look(source, yaml) {
    var src = String(source);
    if (!src.trim()) return { state: "empty", findings: [], notes: [], unread: [] };
    if (src.length > MAX_CHARS) return fail("It is over 500 KB, which is far larger than a workflow file.");
    var doc;
    try { doc = yaml.load(src); } catch (e) {
      var line = e && e.mark ? " near line " + (e.mark.line + 1) : "";
      return fail("The YAML has a mistake" + line + (e && e.reason ? ": " + e.reason : "") + ".");
    }
    if (!isMap(doc)) return fail("It reads as plain text, not as a workflow.");
    if (!has(doc, "jobs")) {
      if (isMap(doc.runs)) return fail("This looks like an action file (action.yml), not a workflow. An action runs inside a workflow's job, so check that workflow.");
      if (has(doc, "updates")) return fail("This looks like a Dependabot settings file, not a workflow.");
      return fail("It has no `jobs:` section, so it is not a workflow file.");
    }
    var on = triggers(doc.on);
    if (!on) return fail("It has no `on:` section that we can read, so we cannot tell when it runs.");
    if (!isMap(doc.jobs) || !Object.keys(doc.jobs).length) return fail("Its `jobs:` section is empty or is not laid out as named jobs.");

    var notes = [], unread = [], reused = [], jobs = [];
    Object.keys(doc.jobs).forEach(function (id) {
      var job = doc.jobs[id];
      if (isMap(job) && typeof job.uses === "string") { reused.push(id); return; }
      if (!isMap(job) || !has(job, "runs-on") || !Array.isArray(job.steps)) { unread.push(id); return; }
      var raw = isMap(job.strategy) ? job.strategy.matrix : list(job.strategy)[0]; // or an expression
      var combos = raw === undefined ? undefined : expand(raw);
      var on_ = runners(job, combos);
      jobs.push({ id: id, job: job, combos: combos, runners: on_, steps: readSteps(job.steps),
        hosted: on_.some(function (r) { return r.kind !== "self"; }) });
    });
    if (!jobs.length && !reused.length) return fail("We could not read any of its jobs. Each one needs `runs-on:` and a list of `steps:`.");

    var findings = [];
    var add = function (code, level, title, where, why, fix) {
      findings.push({ code: code, level: level, title: title, where: where, why: why, fix: fix, guide: GUIDES[code] });
    };
    var idsOf = function (some) { return some.map(function (j) { return j.id; }); };
    var ids = function (test) { return idsOf(jobs.filter(test)); };
    var hosted = jobs.filter(function (j) { return j.hosted; });
    var push = has(on, "push"), pr = has(on, "pull_request") || has(on, "pull_request_target");
    var reach = push ? pushReach(on.push) : "";
    var commits = (push && reach !== "tags") || pr; // starts by itself when code changes
    // Of those, the ones a new commit starts again. A run for types: [opened] is never out of date.
    var target = has(on, "pull_request_target") && followsCommits(on.pull_request_target);
    var newer = target || (has(on, "pull_request") && followsCommits(on.pull_request));
    var auto = push || pr || has(on, "schedule");
    var paid = hosted.length > 0 || reused.length > 0;
    var named = mainBranch(on), branch = named || "main";
    var rename = named ? "" : " If your main branch is not called `main`, change the name.";

    // Runs
    if (paid && push && (reach === "all" || reach === "many") && has(on, "pull_request") && followsCommits(on.pull_request)) {
      var guarded = jobs.length > 0 && jobs.every(function (j) { return /github\.event_name|pull_request\.head\.repo/.test(text(j.job.if)); });
      if (guarded) notes.push("It runs on both `push` and `pull_request`, and every job has a condition on the event. Open a pull request and see whether one commit starts the work twice.");
      else if (reach === "many") add("DOUBLE-FIRE", 2, "One commit may start this workflow twice", "`on: push` and `on: pull_request`",
        "The branch filter on `push` still lets some working branches through, and `pull_request` is on as well. A commit on one of those branches with an open pull request is built once for each, and you pay for both. This starts `push` runs on the main branch only. If you need them on other branches, such as release branches, add those names. A branch filter also stops runs for tags, so if a tag makes a release here, add a `tags:` filter beside it." + rename,
        "on:\n  push:\n    branches: [" + plainName(branch) + "]\n  pull_request:");
      else add("DOUBLE-FIRE", 1, "One commit starts this workflow twice", "`on: push` and `on: pull_request`",
        "`push` has no branch filter, and `pull_request` is on as well. Every commit on a branch with an open pull request is built once for each, and you pay for both. A branch filter also stops runs for tags, so if a tag makes a release here, add a `tags:` filter beside it." + rename,
        "on:\n  push:\n    branches: [" + plainName(branch) + "]\n  pull_request:");
    }

    // Runners
    var kinds = {};
    hosted.forEach(function (j) { j.runners.forEach(function (r) {
      var k = kinds[r.kind] = kinds[r.kind] || { ids: [], labels: [] };
      if (k.ids.indexOf(j.id) < 0) k.ids.push(j.id);
      if (k.labels.indexOf(r.label) < 0) k.labels.push(r.label);
    }); });
    var labelsOf = function (k) { return kinds[k].labels.slice(0, 4).map(function (l) { return "`" + l + "`"; }).join(", "); };
    if (kinds.macos) add("MACOS", 1, "It runs on a hosted Mac", names(kinds.macos.ids) + ", on " + labelsOf("macos"),
      "A standard macOS minute is " + rate("macos") + " at GitHub's list price. A standard Linux minute is " + rate("linux") + ", about a tenth of that. Only steps that use Apple's tools need a Mac, so move the rest to a Linux job, or run this job on a Mac you own.",
      "# a job that uses no Apple tools:\nruns-on: ubuntu-latest\n\n# or, on a Mac you own (private repositories only):\n# runs-on: [self-hosted, macOS]");
    ["macos-xlarge", "macos-large"].forEach(function (k) {
      if (kinds[k]) add("LARGER", 1, "It runs on a larger Mac", names(kinds[k].ids) + ", on " + labelsOf(k),
        "This size is " + rate(k) + " a minute at list price, against " + rate("macos") + " for a standard Mac. It is billed in public repositories too. It costs less only if the job finishes in under " + Math.floor(MILLS.macos / MILLS[k] * 100) + "% of the time.",
        "runs-on: macos-latest");
    });
    if (kinds.larger) add("LARGER", 1, "It runs on a larger runner", names(kinds.larger.ids) + ", on " + labelsOf("larger"),
      "Going by the name, this is a runner with more cores. Those cost more a minute, and they are billed in public repositories too. On Linux, 4 cores is twice the 2-core price, so the job has to finish in under half the time to cost less.",
      "# try the same job here, and compare the cost of ten runs:\nruns-on: ubuntu-latest");

    // Schedules
    if (has(on, "schedule") && paid) {
      var total = 0, bad = 0, asked = 0;
      list(on.schedule).forEach(function (s) {
        var n = schedule(isMap(s) ? s.cron : "");
        if (n === null) bad += 1; else { total += n.runs; asked += n.written; }
      });
      if (bad) notes.push("We could not read " + plural(bad, "of the `cron` lines", "of the `cron` lines") + ", so it is not counted.");
      if (total > MONTHLY_DAILY) add("SCHEDULE", total >= MONTHLY_OFTEN ? 1 : 2, "It runs on a timer about " + total.toLocaleString("en-US") + " times a month", "`on: schedule`",
        (asked > total ? "The file asks for about " + asked.toLocaleString("en-US") + ", but GitHub starts a schedule once every 5 minutes at most. " : "") + "It runs whether or not anything changed. Each hosted job is rounded up to a whole minute, so a job that starts every time bills at least " + total.toLocaleString("en-US") + " minutes a month. Ask who reads the result, then run it as rarely as they need.",
        "# once each weekday\non:\n  schedule:\n    - cron: '17 6 * * 1-5'");
    }

    // Matrices
    var big = jobs.filter(function (j) { return j.hosted && j.combos && j.combos.length >= BIG_MATRIX; });
    if (big.length) {
      var most = big.reduce(function (a, b) { return b.combos.length > a.combos.length ? b : a; });
      add("MATRIX", 1, "One matrix starts " + most.combos.length + " jobs", names(idsOf(big)),
        "Each entry is its own job with its own rounded-up minutes" + (commits ? ", on every run" : "") + ". Test one or two versions on a pull request, and keep the full set for `main` or a release.",
        "strategy:\n  matrix:\n    node: ${{ github.event_name == 'pull_request' && fromJSON('[22]') || fromJSON('[20, 22, 24]') }}");
    }
    var open = ids(function (j) { return j.hosted && j.combos === null; });
    if (open.length) notes.push(names(open) + (open.length === 1 ? " gets its" : " get their") + " matrix while running, so the file does not say how many jobs it starts.");

    // Old runs
    if (((push && reach !== "tags") || newer) && paid) {
      var top = doc.concurrency;
      var blocks = [top].concat(jobs.map(function (j) { return j.job.concurrency; })).filter(function (c) { return c !== undefined && c !== null; });
      var group = isMap(top) ? text(top.group) : text(top);
      var cancels = blocks.some(function (c) { return isMap(c) && !off(c["cancel-in-progress"]); });
      var everywhere = newer || reach === "all", fix = everywhere ? fixCancel(branch, target) : FIX_QUEUE;
      var turns = "use `group: ${{ github.workflow }}-${{ " + (target ? "github.event.pull_request.number || " : "") + "github.ref }}` and `cancel-in-progress: " + (target ? "${{ startsWith(github.event_name, 'pull_request') }}" : newer ? "${{ github.event_name == 'pull_request' }}" : "false") + "` instead, so deploys take turns and none is cut in half. If several are waiting, GitHub keeps only the newest.";
      var queue = "This block lets one run go and one wait. A newer run takes the place of the one waiting, so that commit may never be tested by itself. If every run matters, leave the block out.";
      if (!blocks.length) add("NO-CANCEL", newer ? 1 : 2, "Old runs keep going after a new commit", "The whole workflow, which has no `concurrency:` block",
        everywhere ? "When someone pushes again, the run for the older commit still finishes, although nobody needs its result. This stops it, and still lets every run on `" + branch + "` finish. If the workflow deploys or publishes, " + turns + rename
          : "When several commits land close together, each one runs to the end. " + queue,
        fix);
      else if (/github\.(run_id|run_number|sha)/.test(group) && !/\|\|/.test(group)) add("NO-CANCEL", newer ? 1 : 2, "The concurrency group never matches an older run", "`concurrency:` at the top of the file",
        "The group name contains a value that is new for every run or commit, so no run ever cancels another. " + (everywhere ? "Name the group after the branch." + rename : "If every run matters, that is fine, and you can leave the block out. " + queue.replace("This block", "The one below").replace(/ If every run matters.*$/, "")), fix);
      else if (newer && !cancels) add("NO-CANCEL", 2, "New commits wait for the old run instead of canceling it", "The `concurrency:` block, which does not set `cancel-in-progress`",
        "Runs take turns, so the run for the older commit still finishes and is still billed. Leave it this way if the workflow deploys. Otherwise let the new run cancel the old one." + rename, fixCancel(branch, target));

      // Said only when it is certain: the block is the whole file's, it always cancels, a push to
      // the main branch starts the file, and some job there runs without a condition.
      var always = isMap(top) && /^true$/i.test(text(top["cancel-in-progress"]));
      var onMain = push && (reach === "all" || (named && list(on.push.branches).map(text).indexOf(named) >= 0)) &&
        !(isMap(on.push) && list(on.push.branches).some(function (b) { return text(b).charAt(0) === "!"; }));
      var runsThere = Object.keys(doc.jobs).some(function (id) { var j = doc.jobs[id]; return isMap(j) && !has(j, "if") && !has(j, "needs"); });
      if (everywhere && always && onMain && runsThere && groupsByBranch(group)) add("MAIN-CANCEL", 2, "A new push to the main branch cancels the run before it", "`concurrency:` at the top of the file",
        "Every push to `" + branch + "` gets the same group name, and `cancel-in-progress` is `true`. So when two commits land close together, the run for the first is stopped, and that commit may never be tested by itself. If only the newest commit matters to you, leave it. This version still cancels old runs elsewhere, and lets every run on `" + branch + "` finish. If the workflow deploys or publishes, " + turns + rename,
        fixCancel(branch, target));
    }

    if (kinds.windows) add("WINDOWS", 2, "It runs on Windows", names(kinds.windows.ids) + ", on " + labelsOf("windows"),
      "A standard Windows minute is " + rate("windows") + " at list price, against " + rate("linux") + " for Linux. Keep it for work that needs Windows. Linting and most tests do not.",
      "runs-on: ubuntu-latest");

    var looksAtPaths = jobs.some(function (j) { return j.steps.pathCheck; });
    if (commits && paid && !looksAtPaths) {
      var open_ = [];
      if (push && reach !== "tags" && !(isMap(on.push) && (has(on.push, "paths") || has(on.push, "paths-ignore")))) open_.push("push");
      ["pull_request", "pull_request_target"].forEach(function (e) {
        if (has(on, e) && !(isMap(on[e]) && (has(on[e], "paths") || has(on[e], "paths-ignore")))) open_.push(e);
      });
      if (open_.length) add("NO-PATHS", 2, "A change to the docs starts it too", open_.map(function (e) { return "`on: " + e + "`"; }).join(" and "),
        "There is no path filter, so a typo fix in the README runs everything. Before you add one, check your branch rules: when a path filter skips a workflow, a required check stays pending and blocks the merge.",
        "on:\n  " + open_[open_.length - 1] + ":\n    paths-ignore:\n      - '**.md'\n      - 'docs/**'");
    }

    // Length
    var cold = hosted.filter(function (j) { return j.steps.installs.length && !j.steps.cached && !j.steps.hidden; });
    if (cold.length) {
      var tools = [];
      cold.forEach(function (j) { j.steps.installs.forEach(function (t) { if (tools.indexOf(t) < 0) tools.push(t); }); });
      add("NO-CACHE", 2, "Packages look like they are downloaded on every run", names(idsOf(cold)) + ", using " + tools.join(", "),
        "A hosted runner starts empty. We see an install or build step and no cache in the same job." +
          (tools.indexOf("npm") >= 0 ? " One exception: recent versions of `setup-node` cache npm by themselves when `package.json` names npm as its package manager." : "") +
          " A cache helps only if it saves a whole billed minute, so time it before and after.",
        tools.some(function (t) { return t === "npm" || t === "yarn" || t === "pnpm"; })
          ? "- uses: actions/setup-node@v7\n  with:\n    node-version: 22\n    cache: " + tools.filter(function (t) { return t === "npm" || t === "yarn" || t === "pnpm"; })[0]
          : "- uses: actions/cache@v6\n  with:\n    path: <where your tool keeps downloads>\n    key: ${{ runner.os }}-deps-${{ hashFiles('<your lock file>') }}");
    }
    var docker = hosted.filter(function (j) { return j.steps.docker > j.steps.dockerCached; });
    if (docker.length) add("DOCKER", 2, "The Docker image is built from nothing each time", names(idsOf(docker)),
      "We see a Docker build with no `cache-from`. A hosted runner has no layers from the last build, so every layer is made again.",
      "- uses: docker/setup-buildx-action@v4\n- uses: docker/build-push-action@v7\n  with:\n    cache-from: type=gha\n    cache-to: type=gha,mode=max");

    // GitHub stops a job on the 1-core runner after 15 minutes, so none can be stuck for hours there.
    var slow = hosted.filter(function (j) { return j.runners.some(function (r) { return r.kind !== "self" && !/^ubuntu-slim$/i.test(r.label); }); });
    var bare = slow.filter(function (j) { return !has(j.job, "timeout-minutes"); });
    var long = slow.filter(function (j) { return Number(j.job["timeout-minutes"]) > LONG_TIMEOUT; });
    if (bare.length || long.length) add("TIMEOUT", 2, "A stuck job can run for hours",
      (bare.length ? names(idsOf(bare)) + ", with no `timeout-minutes`" : "") + (bare.length && long.length ? ". " : "") + (long.length ? names(idsOf(long)) + ", with a limit over " + LONG_TIMEOUT + " minutes" : ""),
      "GitHub stops a job after 360 minutes if you set no limit. At list price, 360 minutes is " + dollars(360 * MILLS.linux) + " on a standard Linux runner and " + dollars(360 * MILLS.macos) + " on a standard Mac. Set the limit a little above the slowest normal run.",
      "jobs:\n  " + bare.concat(long)[0].id + ":\n    timeout-minutes: 15");

    if (auto && hosted.length > 1) add("SPLIT-JOBS", 2, "It has " + hosted.length + " jobs, and each is rounded up", names(idsOf(hosted)),
      "Every job bills its own whole minutes, so two jobs of ten seconds cost two minutes. Keep long jobs apart. Turn short ones that follow each other into steps of one job.",
      "jobs:\n  checks:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm run lint\n      - run: npm test");

    var kept = jobs.filter(function (j) { return j.steps.artifacts; });
    if (kept.length) add("RETENTION", 2, "Artifacts are kept for the default time", names(idsOf(kept)),
      "An upload step has no `retention-days`. GitHub keeps artifacts for 90 days unless your settings say otherwise, and storage is charged by the hour once you pass what your plan includes.",
      "- uses: actions/upload-artifact@v7\n  with:\n    name: build\n    path: dist\n    retention-days: 5");

    if (kinds.unknown) notes.push("We do not know the runner " + labelsOf("unknown") + ", so we say nothing about its price. It may be a larger runner or one of your own.");
    if (reused.length) notes.push(names(reused) + (reused.length === 1 ? " calls" : " call") + " another workflow file. Its jobs are billed to the repository that calls it, so check that file as well.");
    if (has(on, "workflow_call") && Object.keys(on).length === 1) notes.push("This is a reusable workflow. It runs when another file calls it, so check the triggers in that file.");
    var blind = ids(function (j) { return j.hosted && j.steps.hidden; });
    if (blind.length) notes.push(names(blind) + (blind.length === 1 ? " uses" : " use") + " an action kept in your own repository. We cannot see inside it, so a cache in there would not show here.");

    findings.sort(function (a, b) { return a.level - b.level || CODES.indexOf(a.code) - CODES.indexOf(b.code); });
    return { state: "ok", findings: findings, notes: notes, unread: unread, jobs: jobs.length + reused.length, selfHosted: !paid && jobs.length > 0 };
  }

  // ---- What the page says -------------------------------------------------------------

  // files: [{ name, result }]
  function summary(files) {
    var bad = files.filter(function (f) { return f.result.state === "unread"; });
    var read = files.filter(function (f) { return f.result.state === "ok"; });
    if (!bad.length && !read.length) return "Paste a workflow file, or choose one.";
    var partial = read.some(function (f) { return f.result.unread.length; });
    var all = read.reduce(function (n, f) { return n + f.result.findings.length; }, 0);
    var first = read.reduce(function (n, f) { return n + f.result.findings.filter(function (x) { return x.level === 1; }).length; }, 0);
    var out = [];
    // The files it could not read come first, so nobody stops at a clean line.
    if (bad.length) out.push("We could not read " + (files.length === 1 ? "this file" : plural(bad.length, "file")) + ", so there is no result for " + (bad.length === 1 ? "it." : "them."));
    if (read.length) {
      var where = read.length > 1 ? " in " + read.length + " files" : files.length > 1 ? " in " + read[0].name : "";
      out.push(all ? plural(all, "thing") + " to look at" + where + (first ? ", " + first + " of them first." : ".")
        : "None of the patterns we check for" + (where ? "," + where : "") + (partial ? ", in the jobs we could read." : "."));
    }
    return out.join(" ");
  }

  // A small tree, [tag, attributes, ...children], that the browser and the build both
  // turn into the page. `code` in a string becomes a code element.
  function view(files, base) {
    var link = function (g) { return ["a", { href: base.replace(/\/$/, "") + g[0] }, g[1]]; };
    return files.filter(function (f) { return f.result.state !== "empty"; }).map(function (f) {
      var r = f.result;
      if (r.state === "unread") return ["section", {}, ["h3", {}, f.name], ["p", { class: "notice" }, "We could not read this file. " + r.message + " This is not a clean result: we checked nothing in it."]];
      var out = ["section", {}, ["h3", {}, f.name]];
      if (r.unread.length) out.push(["p", { class: "notice" }, names(r.unread) + (r.unread.length === 1 ? " is" : " are") + " not laid out as `runs-on:` and `steps:`, so nothing here is about " + (r.unread.length === 1 ? "it." : "them.")]);
      if (r.selfHosted) out.push(["p", {}, "Every job runs on your own machines. GitHub charges nothing for those minutes, so most of these checks do not apply."]);
      else if (!r.findings.length) out.push(["p", {}, "We found none of the patterns listed below. That does not prove the bill is right: this check cannot see how often the workflow runs or how long it takes."]);
      if (r.findings.length) out.push(["ol", { class: "findings" }].concat(r.findings.map(function (x) {
        return ["li", {}, ["h4", {}, x.title], ["p", { class: "small" }, (x.level === 1 ? "Look at this first. " : "Worth a look. ") + x.where + "."], ["p", {}, x.why], ["pre", {}, ["code", {}, { raw: x.fix }]], ["p", {}, link(x.guide)]];
      })));
      if (r.notes.length) out.push(["p", {}, "What we could not tell from this file:"], ["ul", {}].concat(r.notes.map(function (n) { return ["li", {}, n]; })));
      return out;
    });
  }

  var api = { check: check, summary: summary, view: view, expand: expand, classify: classify, runsPerMonth: runsPerMonth, MILLS: MILLS, GUIDES: GUIDES };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.WorkflowRules = api;
})(typeof window === "object" ? window : globalThis);
