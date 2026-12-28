// The page part of the usage report reader (hq#2785). All reading and sums are in parse.js.
// Text from the file goes in with textContent only, so a name that holds HTML stays text.
(function () {
  "use strict";
  var R = window.UsageReader;
  var $ = function (name) { return document.querySelector("[data-" + name + "]"); };
  var input = $("file");
  var drop = $("drop");
  var status = $("status");
  var error = $("error");
  var results = $("results");
  if (!R || !input || !results) return;

  var PIECE = 1 << 20;
  var SHOWN = 10;
  var ROWS = 100;
  var job = 0; // a newer file makes an older one stop
  var current = null;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  // Names come from the file. bdi keeps right-to-left characters from moving the numbers.
  function name(text, className) { return el("bdi", className, text); }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function plural(n, word) { return R.count(n) + " " + word + (n === 1 ? "" : "s"); }

  function fail(message) {
    results.hidden = true;
    current = null;
    status.textContent = "";
    error.textContent = message;
    error.hidden = false;
  }

  function begin(label) {
    job++;
    error.hidden = true;
    error.textContent = "";
    results.hidden = true;
    current = null;
    status.textContent = "Reading " + label;
    return job;
  }

  async function readFile(file) {
    var mine = begin("the file");
    try {
      var head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
      if (mine !== job) return;
      var wrong = R.notCsv(head);
      if (wrong) return fail(wrong.message);
      var reader = R.createReader();
      var decoder = new TextDecoder("utf-8");
      // One piece at a time, so the page stays usable while a large file is read.
      for (var at = 0; at < file.size; at += PIECE) {
        var bytes = await file.slice(at, at + PIECE).arrayBuffer();
        if (mine !== job) return;
        reader.push(decoder.decode(bytes, { stream: true }));
        status.textContent = "Reading the file, " + Math.min(99, Math.floor((at / file.size) * 100)) + "% done";
        await new Promise(function (go) { setTimeout(go, 0); });
        if (mine !== job) return;
      }
      reader.push(decoder.decode());
      show(reader.finish(), file.name, false);
    } catch (e) {
      if (mine !== job) return;
      fail(e && e.code && typeof e.code === "string" ? e.message : "The browser could not open this file. If it is in a cloud folder, download it first. Then choose it again.");
    }
  }

  function choose(files) {
    if (!files || !files.length) return;
    if (files.length > 1) {
      begin("");
      return fail("Choose one file at a time. This page reads one report and does not join several.");
    }
    readFile(files[0]);
  }

  input.addEventListener("change", function () {
    var files = Array.from(input.files);
    input.value = ""; // so the same file can be chosen again
    choose(files);
  });
  $("sample").addEventListener("click", function () {
    begin("the sample");
    show(R.parse(window.UsageReaderSample), "", true);
  });
  $("clear").addEventListener("click", function () {
    begin("");
    status.textContent = "Cleared. Nothing from the file is left on this page.";
    ["facts", "views", "notes", "file-name"].forEach(function (n) { clear($(n)); });
    input.focus();
  });

  // A file dropped beside the box would otherwise replace the page.
  var hasFiles = function (e) { return e.dataTransfer && Array.from(e.dataTransfer.types).indexOf("Files") !== -1; };
  window.addEventListener("dragover", function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    drop.classList.add("ur-over");
  });
  window.addEventListener("dragleave", function (e) { if (!e.relatedTarget) drop.classList.remove("ur-over"); });
  window.addEventListener("drop", function (e) {
    if (!hasFiles(e)) return;
    e.preventDefault();
    drop.classList.remove("ur-over");
    choose(e.dataTransfer.files);
  });

  // The measure that sizes the bars.
  var METRICS = {
    gross: { head: "List price", format: R.money },
    net: { head: "Billed", format: R.money },
    minutes: { head: "Minutes", format: R.count }
  };
  var picker = $("metric");
  picker.addEventListener("change", function () { if (current) draw(); });
  function metric() { return picker.querySelector("input:checked").value; }

  function show(result, fileName, sample) {
    current = result;
    var start = result.total.gross > 0 ? "gross" : "minutes";
    picker.querySelector('input[value="' + start + '"]').checked = true;

    var from = $("file-name");
    clear(from);
    if (sample) from.textContent = "This is the made-up sample, not a real account.";
    else {
      from.appendChild(document.createTextNode("From "));
      from.appendChild(name(fileName));
      from.appendChild(document.createTextNode(". It stayed on your device."));
    }

    $("gross").textContent = R.money(result.total.gross);
    $("discount").textContent = R.money(result.total.discount);
    $("net").textContent = R.money(result.total.net);
    $("minutes").textContent = R.count(result.total.minutes);
    var dates = "";
    if (result.days) {
      var first = result.days[0].name;
      var last = result.days[result.days.length - 1].name;
      dates = first === last ? R.dayName(first) : R.dayName(first) + " to " + R.dayName(last);
      dates += ". Days are in UTC, as GitHub logs them.";
    }
    $("dates").textContent = dates;

    notes(result);
    facts(result);
    draw();
    results.hidden = false;
    status.textContent = "Done. " + plural(result.total.rows, "Actions row") + " read.";
    $("title").focus();
  }

  function notes(r) {
    var list = [];
    if (!r.workflows) list.push("This looks like the summarized report. It has no workflow_path column, so nothing here can say which workflow cost what. For that, ask GitHub for the detailed usage report, which covers up to 31 days.");
    if (r.storage.rows) list.push("Storage is part of these totals: " + R.money(r.storage.gross) + " at list price, " + R.money(r.storage.net) + " billed. GitHub measures it in gigabyte-hours, so it is not in the minutes.");
    if (r.ignoredRows) {
      var names = r.ignored.slice(0, 5).map(function (p) { return (p.product.slice(0, 60) || "no product") + " (" + R.count(p.rows) + ")"; }).join(", ");
      var more = r.ignored.length > 5 ? ", and " + (r.ignored.length - 5) + " more" : "";
      list.push("Left out: " + plural(r.ignoredRows, "row") + " for other products: " + names + more + ". Only rows with the product actions are counted.");
    }
    if (r.bad.rows) list.push("Could not read " + plural(r.bad.rows, "row") + ", so the totals leave " + (r.bad.rows === 1 ? "it" : "them") + " out. " + (r.bad.rows > r.bad.lines.length ? "The first are on lines " : "See line" + (r.bad.lines.length === 1 ? " " : "s ")) + r.bad.lines.join(", ") + " of the file.");
    if (r.badDates) list.push("The dates in " + plural(r.badDates, "row") + " are not written year-month-day, so the view by day is off. A spreadsheet often rewrites dates when it saves. The original file from GitHub's email will work. The other totals are not affected.");
    if (r.mismatched) list.push("In " + plural(r.mismatched, "row") + ", list price minus discount does not equal the billed amount. The totals below add up each column as the file has it.");
    var box = $("notes");
    clear(box);
    list.forEach(function (text) { box.appendChild(el("li", "", text)); });
    box.hidden = !list.length;
  }

  function facts(r) {
    var box = $("facts");
    clear(box);
    var found = R.observations(r);
    $("facts-wrap").hidden = !found.length;
    found.forEach(function (o) {
      var li = el("li");
      li.appendChild(document.createTextNode(o.lead + " "));
      var strong = el("strong");
      strong.appendChild(name(o.name));
      li.appendChild(strong);
      li.appendChild(document.createTextNode(". " + o.text));
      li.appendChild(el("span", "ur-sum", o.sum));
      box.appendChild(li);
    });
  }

  function table(groups, heading, whole, label) {
    var wrap = el("div", "table-wrap");
    wrap.tabIndex = 0;
    wrap.setAttribute("role", "region");
    wrap.setAttribute("aria-label", label);
    var t = el("table");
    var head = el("tr");
    [heading, "Minutes", "List price", "Discount", "Billed", "Share of list price"].forEach(function (text, i) {
      var th = el("th", i ? "num" : "", text);
      th.scope = "col";
      head.appendChild(th);
    });
    t.appendChild(el("thead")).appendChild(head);
    var body = t.appendChild(el("tbody"));
    var fill = function (from, to) {
      groups.slice(from, to).forEach(function (g) {
        var tr = el("tr");
        var th = el("th", "ur-name");
        th.scope = "row";
        th.appendChild(name(/^\d{4}-\d{2}(-\d{2})?$/.test(g.name) && g.note === undefined ? R.dayName(g.name) : g.name));
        if (g.note) th.appendChild(name(g.note, "ur-note"));
        tr.appendChild(th);
        [R.count(g.minutes), R.money(g.gross), R.money(g.discount), R.money(g.net), R.percent(g.gross, whole.gross)].forEach(function (text) {
          tr.appendChild(el("td", "num", text));
        });
        body.appendChild(tr);
      });
    };
    fill(0, ROWS);
    wrap.appendChild(t);
    var out = el("div");
    out.appendChild(wrap);
    if (groups.length > ROWS) {
      var button = el("button", "button button-quiet", "Show all " + R.count(groups.length) + " rows");
      button.type = "button";
      button.addEventListener("click", function () {
        fill(ROWS);
        button.remove();
        wrap.focus();
      });
      out.appendChild(button);
    }
    return out;
  }

  function details(groups, heading, whole, label, summary) {
    var d = el("details");
    d.appendChild(el("summary", "", summary));
    // Built on first opening, so a report with thousands of names stays quick.
    d.addEventListener("toggle", function () {
      if (d.open && d.children.length === 1) d.appendChild(table(groups, heading, whole, label));
    });
    return d;
  }

  function section(title) {
    var s = el("div", "ur-view");
    s.appendChild(el("h3", "", title));
    return s;
  }

  function barView(title, groups, heading, one, many) {
    var key = metric();
    var m = METRICS[key];
    var s = section(title);
    var ranked = R.rank(groups, key);
    var max = Math.max(0, ranked[0][key]);
    var whole = current.total[key];
    s.appendChild(el("p", "small", m.head + (key === "minutes" ? "" : ", US dollars") + ", largest first"));
    if (!(max > 0)) s.appendChild(el("p", "", key === "net" ? "Nothing was billed here. Discounts cover all of it." : "Nothing to compare by this measure."));
    else {
      var list = el("ol", "ur-bars");
      ranked.slice(0, SHOWN).forEach(function (g) {
        if (!(g[key] > 0)) return;
        var li = el("li");
        var label = el("span", "ur-name");
        label.appendChild(name(g.name));
        if (g.note) label.appendChild(name(g.note, "ur-note"));
        li.appendChild(label);
        var share = R.percent(g[key], whole);
        li.appendChild(el("span", "ur-value", m.format(g[key]) + (share ? " (" + share + ")" : "")));
        var track = el("span", "ur-track");
        track.setAttribute("aria-hidden", "true");
        var bar = el("span", "ur-bar");
        bar.style.width = (g[key] / max) * 100 + "%"; // set by script, which the CSP allows
        track.appendChild(bar);
        li.appendChild(track);
        list.appendChild(li);
      });
      s.appendChild(list);
      if (ranked.length > SHOWN) {
        var rest = ranked.slice(SHOWN).reduce(function (n, g) { return n + g[key]; }, 0);
        s.appendChild(el("p", "small", "Not drawn: " + plural(ranked.length - SHOWN, "more " + one).replace(one + "s", many) + ", " + m.format(rest) + (key === "minutes" ? " minutes" : "") + " together. The table has them all."));
      }
    }
    s.appendChild(details(ranked, heading, current.total, title, "All " + (ranked.length === 1 ? "rows" : R.count(ranked.length) + " rows") + " as a table"));
    return s;
  }

  function timeView(time) {
    var key = metric();
    var m = METRICS[key];
    var s = section("By " + time.unit);
    var unit = key === "minutes" ? " minutes" : "";
    var max = Math.max.apply(null, time.items.map(function (g) { return g[key]; }));
    s.appendChild(el("p", "small", m.head + (key === "minutes" ? "" : ", US dollars") + ", per " + time.unit));
    if (!(max > 0)) s.appendChild(el("p", "", key === "net" ? "Nothing was billed on any " + time.unit + ". Discounts cover all of it." : "Nothing to compare by this measure."));
    else {
      var peak = R.rank(time.items, key)[0];
      var say = function (g) { return R.dayName(g.name) + ": " + m.format(g[key]) + unit; };
      var rest = "Highest: " + say(peak);
      var readout = el("p", "ur-readout", rest);
      s.appendChild(readout);
      var chart = el("div", "ur-columns");
      chart.setAttribute("role", "img");
      chart.setAttribute("aria-label", "Columns, one per " + time.unit + ", from " + R.dayName(time.items[0].name) + " to " + R.dayName(time.items[time.items.length - 1].name) + ". " + rest + ". The table below has every value.");
      time.items.forEach(function (g) {
        var slot = el("span", "ur-slot");
        var col = el("span", "ur-col");
        col.style.height = (Math.max(0, g[key]) / max) * 100 + "%";
        if (!(g[key] > 0)) col.classList.add("ur-none");
        slot.appendChild(col);
        slot.addEventListener("pointerenter", function () { readout.textContent = say(g); });
        chart.appendChild(slot);
      });
      chart.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") readout.textContent = rest; });
      s.appendChild(chart);
      var ends = el("p", "ur-ends");
      ends.setAttribute("aria-hidden", "true");
      ends.appendChild(el("span", "", R.dayName(time.items[0].name)));
      if (time.items.length > 1) ends.appendChild(el("span", "", R.dayName(time.items[time.items.length - 1].name)));
      s.appendChild(ends);
    }
    s.appendChild(details(time.items, time.unit === "day" ? "Day" : "Month", current.total, "By " + time.unit, "Every " + time.unit + " as a table"));
    return s;
  }

  function draw() {
    var box = $("views");
    clear(box);
    if (current.workflows) box.appendChild(barView("By workflow", current.workflows, "Workflow", "workflow", "workflows"));
    box.appendChild(barView("By runner type and storage", current.runners, "Runner or storage", "type", "types"));
    if (current.repositories) box.appendChild(barView("By repository", current.repositories, "Repository", "repository", "repositories"));
    var time = R.timeline(current.days);
    if (time) box.appendChild(timeView(time));
  }

  $("app").hidden = false;
})();
