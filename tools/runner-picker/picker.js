// The runner picker on /tools/runner-picker/ (hq#2825). Everything happens in the page:
// nothing is sent or stored. Money is in tenths of a cent ("mills"), so the sums are exact.
// Prices and sizes are GitHub's own, read on 2026-12-28. The page lists the sources.
(function (root) {
  "use strict";
  var HOSTED_LIMIT = 360; // GitHub stops a job on a hosted runner after 6 hours
  var MAX_RUNS = 1000000;
  var MAX_DOLLARS = 1000000;
  var MONTH_MINUTES = 30 * 24 * 60;
  var SLIM = "It runs in a container, so Docker-in-Docker does not work.";
  var WIN4 = "It works only with the Windows Server 2025 or Base Windows 11 Desktop image.";

  function list() {
    var out = [];
    function add(id, os, arch, cores, gb, mills, large, extra) {
      var r = { id: id, os: os, arch: arch, cores: cores, gb: gb, mills: mills, large: large, limit: HOSTED_LIMIT };
      Object.keys(extra || {}).forEach(function (k) { r[k] = extra[k]; });
      r.name = r.name || os + " " + cores + "-core, " + arch + (large ? " (larger runner)" : "");
      out.push(r);
    }
    // Standard runners. pub: the machine a public repository gets.
    add("linux-slim", "Linux", "x64", 1, 5, 2, false, { limit: 15, note: SLIM, name: "Linux 1-core, x64 (ubuntu-slim)" });
    add("linux", "Linux", "x64", 2, 8, 6, false, { pub: [4, 16], label: "ubuntu-latest" });
    add("linux-arm", "Linux", "arm64", 2, 8, 5, false, { pub: [4, 16], label: "ubuntu-24.04-arm" });
    add("windows", "Windows", "x64", 2, 8, 10, false, { pub: [4, 16], label: "windows-latest" });
    add("windows-arm", "Windows", "arm64", 2, 8, 10, false, { pub: [4, 16], label: "windows-11-arm" });
    add("macos", "macOS", "both", 3, 7, 62, false, { name: "macOS standard, 3-core arm64 or 4-core Intel (macos-latest)", memory: "7 GB on arm64, 14 GB on Intel" });
    // Larger runners.
    add("linux-2-l", "Linux", "x64", 2, 8, 6, true);
    add("linux-4", "Linux", "x64", 4, 16, 12, true);
    add("linux-8", "Linux", "x64", 8, 32, 22, true);
    add("linux-16", "Linux", "x64", 16, 64, 42, true);
    add("linux-32", "Linux", "x64", 32, 128, 82, true);
    add("linux-64", "Linux", "x64", 64, 256, 162, true);
    add("linux-96", "Linux", "x64", 96, 384, 252, true);
    add("linux-arm-2-l", "Linux", "arm64", 2, 8, 5, true);
    add("linux-arm-4", "Linux", "arm64", 4, 16, 8, true);
    add("linux-arm-8", "Linux", "arm64", 8, 32, 14, true);
    add("linux-arm-16", "Linux", "arm64", 16, 64, 26, true);
    add("linux-arm-32", "Linux", "arm64", 32, 128, 50, true);
    add("linux-arm-64", "Linux", "arm64", 64, 208, 98, true);
    add("windows-4", "Windows", "x64", 4, 16, 22, true, { note: WIN4 });
    add("windows-8", "Windows", "x64", 8, 32, 42, true);
    add("windows-16", "Windows", "x64", 16, 64, 82, true);
    add("windows-32", "Windows", "x64", 32, 128, 162, true);
    add("windows-64", "Windows", "x64", 64, 256, 322, true);
    add("windows-96", "Windows", "x64", 96, 384, 552, true);
    add("windows-arm-4", "Windows", "arm64", 4, 16, 14, true, { note: WIN4 });
    add("windows-arm-8", "Windows", "arm64", 8, 32, 26, true);
    add("windows-arm-16", "Windows", "arm64", 16, 64, 50, true);
    add("windows-arm-32", "Windows", "arm64", 32, 128, 98, true);
    add("windows-arm-64", "Windows", "arm64", 64, 208, 194, true);
    add("macos-l", "macOS", "x64", 12, 30, 77, true, { name: "macOS 12-core, Intel (larger runner)" });
    add("macos-xl", "macOS", "arm64", 5, 14, 102, true, { name: "macOS 5-core, arm64 M2 (larger runner)" });
    out.forEach(function (r) { if (r.label) r.name += " (" + r.label + ")"; });
    return out;
  }
  var RUNNERS = list();
  function byId(id) { return RUNNERS.filter(function (r) { return r.id === id; })[0]; }

  function number(text) { return Number(text).toLocaleString("en-US"); }
  function plural(n, word) { return number(n) + " " + word + (n === 1 ? "" : "s"); }

  // "8.5", "8m 30s", "1h 5m" or "45s" to billed minutes. A part minute is billed whole.
  function billed(text) {
    var t = String(text).trim().toLowerCase();
    var n = null;
    var m;
    if (/^(\d+(\.\d+)?|\.\d+)$/.test(t)) n = Math.ceil(Number(t));
    else if (t && (m = /^(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+)\s*s)?$/.exec(t))) {
      n = Math.ceil((Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0)) / 60);
    }
    return n > 0 && isFinite(n) ? n : null;
  }

  function plain(text) {
    var t = String(text).trim().replace(/^\$\s*/, "");
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
    return /^(\d+(\.\d+)?|\.\d+)$/.test(t) ? Number(t) : null;
  }
  function runs(text) {
    var n = plain(text);
    return n !== null && n >= 1 && n <= MAX_RUNS && n === Math.floor(n) ? n : null;
  }

  // Whole cents as $1.20. A sum with a part cent keeps it, as in $0.054.
  function money(mills) {
    var n = Math.round(mills);
    var digits = String(n);
    while (digits.length < 4) digits = "0" + digits;
    var part = digits.slice(-3);
    return "$" + number(digits.slice(0, -3)) + "." + (part.charAt(2) === "0" ? part.slice(0, 2) : part);
  }

  // A price a minute, with three decimals as GitHub writes it.
  function perMinute(mills) { return "$" + (mills / 1000).toFixed(3); }

  function isFree(r, isPublic) { return Boolean(isPublic && !r.large); }
  function rate(r, isPublic) { return isFree(r, isPublic) ? 0 : r.mills; }

  // How long the job may take on r and still cost no more than costNow (mills for one job).
  function breakEven(costNow, r, isPublic) {
    var price = rate(r, isPublic);
    if (!price) return { kind: "free", minutes: r.limit };
    if (!costNow) return { kind: "now-free", minutes: 0 };
    var n = Math.floor(costNow / price);
    if (!n) return { kind: "never", minutes: 0 };
    if (n >= r.limit) return { kind: "any", minutes: r.limit };
    return { kind: "minutes", minutes: n, same: n * price === costNow };
  }

  function breakEvenText(be, r, now, isPublic) {
    var price = rate(r, isPublic);
    if (be.kind === "free") return "Free in a public repository, however long the job takes, up to " + plural(r.limit, "minute") + ".";
    if (be.kind === "now-free") return "Costs more at any speed. The job is free where it runs now.";
    if (be.kind === "never") return "Cannot match the cost now. One minute here is " + perMinute(price) + ", and the whole job costs " + money(now.cost) + " today.";
    if (be.kind === "any") return "Costs no more than now at any length this runner allows. It stops a job at " + plural(r.limit, "minute") + ".";
    var text = "Must finish in " + plural(be.minutes, "minute") + " or less. ";
    text += be.same ? "At " + plural(be.minutes, "billed minute") + " it costs the same as now." : "At " + plural(be.minutes, "billed minute") + " it costs less than now, and at " + number(be.minutes + 1) + " it costs more.";
    return text;
  }

  // Why r cannot do the job, or "" when it can.
  function blocked(r, need) {
    if (need.os !== "any" && r.os !== need.os) return "Runs " + r.os + ". You said the job needs " + need.os + ".";
    if (need.arch !== "any" && r.arch !== "both" && r.arch !== need.arch) return "Is " + r.arch + ". You said the job needs " + need.arch + ".";
    if (r.large && !need.larger) return "Needs a Team or Enterprise Cloud plan.";
    return "";
  }

  function compare(input) {
    var current = byId(input.current);
    var price = rate(current, input.isPublic);
    var now = { runner: current, minutes: input.minutes, cost: input.minutes * price, month: input.minutes * price * input.runs };
    var can = [];
    var cannot = [];
    RUNNERS.forEach(function (r) {
      if (r === current) return;
      var why = blocked(r, input.need);
      if (why) cannot.push({ runner: r, why: why });
      else can.push({ runner: r, price: rate(r, input.isPublic), breakEven: breakEven(now.cost, r, input.isPublic) });
    });
    can.sort(function (a, b) {
      return (b.runner.os === current.os) - (a.runner.os === current.os) || a.price - b.price || a.runner.cores - b.runner.cores;
    });
    return { now: now, can: can, cannot: cannot };
  }

  // The cost at a time the visitor typed. minutes is already billed minutes.
  function atTime(result, item, minutes, count) {
    if (minutes > item.runner.limit) return "This runner stops a job at " + plural(item.runner.limit, "minute") + ", so it would fail.";
    var month = minutes * item.price * count;
    var diff = result.now.month - month;
    var text = "At " + plural(minutes, "billed minute") + ": " + money(month) + " a month, ";
    return text + (diff > 0 ? money(diff) + " less than now." : diff < 0 ? money(-diff) + " more than now." : "the same as now.");
  }

  // costs: dollars for machine and power, hours, and dollars an hour. null means left blank.
  function selfHosted(result, costs, count) {
    var names = { machine: "the machine", power: "power", hours: "upkeep hours", rate: "your hourly rate" };
    var blank = Object.keys(names).filter(function (k) { return costs[k] === null; });
    if (blank.length === 4) return { total: null, lines: ["Enter what your own machine costs to see it next to the hosted price."] };
    if (costs.hours > 0 && costs.rate === null) return { total: null, lines: ["Add what an hour of your time is worth, so the upkeep hours can be counted."] };
    var total = Math.round(((costs.machine || 0) + (costs.power || 0) + (costs.hours || 0) * (costs.rate || 0)) * 1000);
    var diff = result.now.month - total;
    var lines = ["Your own machine: " + money(total) + " a month. That is " +
      (diff > 0 ? money(diff) + " less than" : diff < 0 ? money(-diff) + " more than" : "the same as") + " this job costs now."];
    if (!result.now.cost) lines.push("The job is free where it runs now, so your own machine cannot cost less.");
    else if (total) {
      var need = Math.ceil(total / result.now.cost);
      lines.push("It costs the same or less from " + plural(need, "job") + " a month of this length. You have " + number(count) + ".");
      if (need * result.now.minutes > MONTH_MINUTES) lines.push("One machine that runs one job at a time cannot fit that many in 30 days at the time the job takes now.");
    }
    // A blank hourly rate changes nothing when there are no hours.
    var left = blank.filter(function (k) { return k !== "rate"; }).map(function (k) { return names[k]; });
    if (left.length) lines.push("Left blank and counted as $0: " + left.join(", ") + ".");
    return { total: total, lines: lines };
  }

  function start(doc) {
    var form = doc.querySelector("[data-picker]");
    if (!form) return;
    var $ = function (id) { return doc.getElementById(id); };
    var canList = $("can"), dearList = $("dear"), cannotList = $("cannot"), typed = {}, last = null;

    function el(tag, text, cls) {
      var e = doc.createElement(tag);
      if (text) e.textContent = text;
      if (cls) e.className = cls;
      return e;
    }
    ["Standard runners", "Larger runners"].forEach(function (name, i) {
      var group = el("optgroup");
      group.label = name;
      RUNNERS.forEach(function (r) {
        if (r.large !== Boolean(i)) return;
        var o = el("option", r.name);
        o.value = r.id;
        group.appendChild(o);
      });
      $("current").appendChild(group);
    });
    $("current").value = "linux";

    // Screen readers read the result lines out. They wait for a pause in the typing, or for
    // the box to be left, and a line that did not change is not said again.
    function settled(box, fn) {
      var timer = 0;
      function go() { timer = 0; fn(); }
      box.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(go, 350); });
      box.addEventListener("change", function () { if (timer) { clearTimeout(timer); go(); } });
    }
    function say(box, text) { if (box.textContent !== text) box.textContent = text; }

    function error(input, text) {
      var box = $(input.id + "-error");
      if (text) input.setAttribute("aria-invalid", "true"); else input.removeAttribute("aria-invalid");
      if (box.textContent !== text) box.textContent = text;
    }

    function specs(r, isPublic) {
      var gb = isPublic && r.pub ? r.pub[1] : r.gb;
      var text = (r.memory || gb + " GB") + " memory.";
      if (isPublic && r.pub) text = r.pub[0] + " cores in a public repository, " + text;
      return text;
    }

    function card(item, isPublic, unsure, current) {
      var r = item.runner, li = el("li"), id = "t-" + r.id;
      li.appendChild(el("h3", r.name));
      li.appendChild(el("p", (item.price ? perMinute(item.price) + " a minute. " : "Free here. ") + specs(r, isPublic), "small"));
      li.appendChild(el("p", breakEvenText(item.breakEven, r, last.now, isPublic), "verdict"));
      var notes = r.note ? [r.note] : [];
      if (unsure && r.arch !== "both" && current.arch !== "both" && r.arch !== current.arch) notes.push("It is " + r.arch + ". Check that every tool in the job runs on " + r.arch + ".");
      if (unsure && r.arch !== "both" && current.arch === "both") notes.push("It is " + (r.arch === "x64" ? "Intel (x64)" : r.arch) + ". Check which kind the job uses now.");
      if (notes.length) li.appendChild(el("p", notes.join(" "), "small"));
      var row = el("div", "", "try");
      var label = el("label", "Time you expect here ");
      label.htmlFor = id;
      label.appendChild(el("span", "on " + r.name, "sr"));
      var input = el("input");
      input.id = id;
      input.type = "text";
      input.autocomplete = "off";
      input.placeholder = "minutes";
      input.value = typed[r.id] || "";
      input.setAttribute("aria-describedby", id + "-out");
      var out = el("p", "", "out");
      out.id = id + "-out";
      out.setAttribute("role", "status");
      function show() {
        input.removeAttribute("aria-invalid");
        if (!input.value.trim()) { say(out, ""); return; }
        var n = billed(input.value);
        if (n === null) input.setAttribute("aria-invalid", "true");
        say(out, n === null ? "Use minutes, such as 4.5, or a time, such as 4m 30s." : atTime(last, item, n, last.runs));
      }
      input.addEventListener("input", function () { typed[r.id] = input.value; });
      settled(input, show);
      show();
      row.appendChild(label);
      row.appendChild(input);
      row.appendChild(out);
      li.appendChild(row);
      return li;
    }

    function runSelf() {
      var costs = {}, bad = false;
      ["machine", "power", "hours", "rate"].forEach(function (k) {
        var input = $("s-" + k), text = input.value.trim(), n = text ? plain(text) : null;
        var top = k === "hours" ? 744 : MAX_DOLLARS;
        var wrong = text && (n === null || n > top);
        error(input, wrong ? "Use a number from 0 to " + number(top) + ", such as " + (k === "hours" ? "1.5." : "40.") : "");
        if (wrong) bad = true;
        costs[k] = n;
      });
      var box = $("self-out");
      var lines = bad ? ["Fix the marked box to see the sum."] : !last ? ["Fill in the job at the top of the page first."] : selfHosted(last, costs, last.runs).lines;
      if (box.textContent !== lines.join("")) {
        box.textContent = "";
        lines.forEach(function (t, i) { box.appendChild(el("p", t, i ? "" : "result")); });
      }
      $("self-public").hidden = $("visibility").value !== "public";
    }

    function run() {
      var current = byId($("current").value);
      var isPublic = $("visibility").value === "public";
      var minutes = billed($("minutes").value), count = runs($("runs").value);
      var larger = $("plan").value === "larger";
      error($("minutes"), minutes === null ? "Use minutes, such as 8.5, or a time, such as 8m 30s." :
        minutes > current.limit ? "This runner stops a job at " + plural(current.limit, "minute") + ". Enter the time for one job, not the whole month." : "");
      error($("runs"), count === null ? "Use a whole number from 1 to 1,000,000." : "");
      error($("plan"), current.large && !larger ? "The runner you use now is a larger runner, and those need Team or Enterprise Cloud." : "");
      last = null;
      canList.textContent = "";
      dearList.textContent = "";
      cannotList.textContent = "";
      var ok = minutes !== null && minutes <= current.limit && count !== null;
      $("results").hidden = !ok;
      if (!ok) {
        say($("summary"), "Fix the marked box to see the comparison.");
        runSelf();
        return;
      }
      var os = $("need-os").value, arch = $("need-arch").value;
      last = compare({ current: current.id, minutes: minutes, runs: count, isPublic: isPublic,
        need: { os: os === "same" ? current.os : os, arch: arch, larger: larger } });
      last.runs = count;
      say($("summary"), (last.now.cost ? "Now: " + plural(minutes, "billed minute") + ", " + money(last.now.cost) + " a job, " + money(last.now.month) + " a month at list price." :
        "Now: free. GitHub does not charge for standard runners in a public repository.") + " " + plural(last.can.length, "other runner") + (last.can.length === 1 ? " fits" : " fit") + " what you chose.");
      var clash = os !== "same" && os !== "any" && os !== current.os;
      $("clash").textContent = clash ? "The job runs on " + current.os + " now and you chose " + os + ". That is fine if you plan to move it." : "";
      var dear = 0;
      last.can.forEach(function (item) {
        var no = item.breakEven.kind === "never" || item.breakEven.kind === "now-free";
        if (no) dear++;
        (no ? dearList : canList).appendChild(card(item, isPublic, arch === "any", current));
      });
      $("dear-box").hidden = !dear;
      $("dear-title").textContent = plural(dear, "runner") + " that cannot match the cost at any speed";
      $("none").hidden = last.can.length > 0;
      last.cannot.forEach(function (item) {
        var li = el("li");
        li.appendChild(el("strong", item.runner.name + ". "));
        li.appendChild(doc.createTextNode(item.why));
        cannotList.appendChild(li);
      });
      $("cannot-box").hidden = !last.cannot.length;
      $("cannot-title").textContent = plural(last.cannot.length, "runner") + " left out, and why";
      runSelf();
    }

    settled(form, run);
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    settled($("self"), runSelf);
    $("self").addEventListener("submit", function (ev) { ev.preventDefault(); });
    run(); // the browser may have kept numbers from an earlier visit
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { perMinute: perMinute, RUNNERS: RUNNERS, billed: billed, runs: runs, plain: plain, money: money, breakEven: breakEven, breakEvenText: breakEvenText, blocked: blocked, compare: compare, atTime: atTime, selfHosted: selfHosted };
  } else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
