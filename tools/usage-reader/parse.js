// Reads a GitHub usage report (CSV) and totals its Actions rows. No page code here, so
// node can test it. Columns are found by name, never by position: GitHub added user_id in
// December 2026 and moved every column after it. Column list, read December 28, 2026:
// https://docs.github.com/en/billing/reference/billing-reports
(function (root) {
  "use strict";

  // Splits CSV text into rows. push() takes the text in pieces of any size, so a large file
  // never has to be in memory at once. onRow gets the fields and the line the row starts on.
  function createCsv(onRow) {
    var field = "";
    var row = [];
    var quoted = false; // inside a quoted field
    var closed = false; // just after a quote that may be the end, or the first of a pair
    var skipLf = false; // the last character was a CR
    var first = true;
    var line = 1;
    var start = 1;

    function endRow() {
      row.push(field);
      field = "";
      var blank = row.length === 1 && row[0].trim() === "";
      if (!blank) onRow(row, start);
      row = [];
    }

    return {
      push: function (text) {
        var i = 0;
        if (first && text.length) {
          first = false;
          if (text.charCodeAt(0) === 0xfeff) i = 1;
        }
        for (; i < text.length; i++) {
          var c = text[i];
          if (skipLf) {
            skipLf = false;
            if (c === "\n") continue;
          }
          if (quoted) {
            if (c === '"') { quoted = false; closed = true; continue; }
            if (c === "\n") line++;
            // Copy up to the next quote in one go.
            var next = text.indexOf('"', i);
            if (next === -1) next = text.length;
            var piece = text.slice(i, next);
            for (var n = piece.indexOf("\n", 1); n !== -1; n = piece.indexOf("\n", n + 1)) line++;
            field += piece;
            i = next - 1;
            continue;
          }
          if (closed) {
            closed = false;
            if (c === '"') { field += '"'; quoted = true; continue; }
          }
          if (c === '"' && field === "") { quoted = true; continue; }
          if (c === ",") { row.push(field); field = ""; continue; }
          if (c === "\n" || c === "\r") {
            endRow();
            line++;
            start = line;
            skipLf = c === "\r";
            continue;
          }
          field += c;
        }
      },
      // False when the file stops inside a quoted field.
      end: function () {
        if (quoted) return false;
        if (field !== "" || row.length) endRow();
        return true;
      }
    };
  }

  function headerName(text) {
    return String(text).trim().toLowerCase().replace(/[\s_]+/g, "_");
  }

  // Plain numbers, with an optional dollar sign and thousands commas. "0,006" is refused:
  // it is a decimal comma, and reading it as 6 would be wrong by a factor of a thousand.
  function number(text) {
    var t = String(text).trim();
    if (/^-?\$?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return Number(t.replace("$", ""));
    if (/^-?\$?[1-9]\d{0,2}(,\d{3})+(\.\d+)?$/.test(t)) return Number(t.replace(/[$,]/g, ""));
    return NaN;
  }

  function isoDay(text) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(String(text).trim());
    if (!m) return "";
    var day = m[1] + "-" + m[2] + "-" + m[3];
    var at = new Date(day + "T00:00:00Z");
    return !isNaN(at) && at.toISOString().slice(0, 10) === day ? day : "";
  }

  // Readable names for the SKUs on GitHub's product and SKU page. A name that does not
  // match is shown as the file has it, never guessed.
  var RUNNERS = {
    actions_linux: "Linux, 2-core",
    actions_linux_slim: "Linux, 1-core",
    actions_linux_arm: "Linux arm64, 2-core",
    actions_windows: "Windows, 2-core",
    actions_windows_arm: "Windows arm64, 2-core",
    actions_macos: "macOS, 3 or 4-core",
    actions_macos_l: "macOS, 12-core",
    actions_macos_xl: "macOS, 5-core (M2 Pro)",
    actions_storage: "Artifact storage",
    actions_cache_storage: "Cache storage",
    actions_custom_image_storage: "Custom image storage"
  };
  var OS = { linux: "Linux", windows: "Windows" };

  function runnerLabel(sku) {
    var key = sku.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(RUNNERS, key)) return RUNNERS[key];
    var m = /^actions_(linux|windows)_(\d+)_core(?:_(arm|gpu|advanced))?$/.exec(key);
    if (!m) return sku.trim() || "No SKU in the file";
    var extra = m[3] === "arm" ? " arm64" : m[3] === "gpu" ? " GPU" : m[3] === "advanced" ? " Advanced" : "";
    return OS[m[1]] + extra + ", " + m[2] + "-core";
  }

  function sums() {
    return { rows: 0, minutes: 0, gross: 0, discount: 0, net: 0 };
  }
  function add(to, r) {
    to.rows++;
    to.minutes += r.minutes;
    to.gross += r.gross;
    to.discount += r.discount;
    to.net += r.net;
  }
  function addTo(map, key, r, details) {
    var g = map.get(key);
    if (!g) {
      g = sums();
      g.name = details.name;
      g.note = details.note || "";
      g.unnamed = Boolean(details.unnamed);
      map.set(key, g);
    }
    add(g, r);
  }

  function problem(code, message) {
    var e = new Error(message);
    e.code = code;
    return e;
  }

  var HOW = "In GitHub billing, open the metered usage page, choose Get usage report, pick the detailed report, and open the CSV from the email.";

  // Looks at the first bytes. Returns a message when the file cannot be a CSV.
  function notCsv(bytes) {
    var head = "";
    for (var i = 0; i < Math.min(bytes.length, 512); i++) head += String.fromCharCode(bytes[i]);
    if (!bytes.length) return problem("empty", "This file is empty. " + HOW);
    if (/^\s*%PDF/.test(head)) return problem("pdf", "This is a PDF, probably an invoice or a receipt. This page needs the usage report, which is a CSV. " + HOW);
    if (/^PK\x03\x04/.test(head)) return problem("zip", "This is a zip file or an Excel workbook, not a CSV. If you unzipped nothing yet, unzip it and choose the CSV inside. If you saved the report from Excel, choose the original CSV from GitHub's email.");
    if (/^\x1f\x8b/.test(head)) return problem("zip", "This file is compressed. Unpack it first, then choose the CSV inside.");
    if (/^(\xef\xbb\xbf)?\s*<(!doctype|html|\?xml)/i.test(head)) return problem("html", "This is a web page, not a CSV. The download link may have expired: GitHub's link works for 24 hours. Ask for the report again, then choose the CSV.");
    if (/^\s*[[{]/.test(head)) return problem("json", "This looks like JSON, not a CSV. " + HOW);
    if (/^(\xff\xfe|\xfe\xff)/.test(head) || head.indexOf("\x00") !== -1) return problem("binary", "This is not the plain CSV that GitHub sends. If a spreadsheet saved it again, choose the original file from GitHub's email.");
    return null;
  }

  function createReader() {
    var at = null; // column name to position
    var width = 0;
    var total = sums();
    var other = sums(); // Actions rows that are not minutes, which means storage
    var by = { workflow: new Map(), runner: new Map(), repository: new Map(), day: new Map() };
    var ignored = new Map();
    var ignoredRows = 0;
    var bad = { rows: 0, lines: [] };
    var badDates = 0;
    var dataRows = 0;
    var mismatched = 0;

    function readHeader(fields) {
      var names = fields.map(headerName);
      at = new Map();
      names.forEach(function (name, i) { if (!at.has(name)) at.set(name, i); });
      width = fields.length;
      // The two names GitHub has retired, in case the file is an older one.
      if (!at.has("date") && at.has("usage_at")) at.set("date", at.get("usage_at"));
      if (!at.has("workflow_path") && at.has("workflow_name")) at.set("workflow_path", at.get("workflow_name"));
      if (fields.length === 1 && /[;\t]/.test(fields[0]) && /sku/i.test(fields[0])) {
        throw problem("separator", "The columns in this file are split by semicolons or tabs, so a spreadsheet has probably saved it again, and its numbers may have changed too. Choose the original CSV from GitHub's email.");
      }
      if (at.has("model") && at.has("cache_read")) {
        throw problem("ai", "This is GitHub's AI usage report. It lists models and credits, not workflows. " + HOW);
      }
      var missing = ["product", "sku", "quantity", "gross_amount"].filter(function (n) { return !at.has(n); });
      if (!at.has("net_amount") && !at.has("discount_amount")) missing.push("net_amount");
      if (missing.length) {
        var found = names.filter(Boolean).slice(0, 6).map(function (n) { return n.slice(0, 40); }).join(", ");
        throw problem("columns", "This does not look like GitHub's usage report. Missing column" + (missing.length > 1 ? "s" : "") + ": " + missing.join(", ") + ". The first line of the file has: " + (found || "nothing") + ". " + HOW);
      }
    }

    function readRow(fields, line) {
      if (!at) return readHeader(fields);
      dataRows++;
      var get = function (name) { return at.has(name) ? fields[at.get(name)] : ""; };
      var broken = function () {
        bad.rows++;
        if (bad.lines.length < 3) bad.lines.push(line);
      };
      if (fields.length !== width) return broken();
      var product = get("product").trim();
      if (product.toLowerCase() !== "actions") {
        ignoredRows++;
        ignored.set(product, (ignored.get(product) || 0) + 1);
        return;
      }
      var quantity = number(get("quantity"));
      var gross = number(get("gross_amount"));
      var net = at.has("net_amount") ? number(get("net_amount")) : NaN;
      var discount = at.has("discount_amount") ? number(get("discount_amount")) : NaN;
      if (!at.has("net_amount")) net = gross - discount;
      if (!at.has("discount_amount")) discount = gross - net;
      if (isNaN(quantity) || isNaN(gross) || isNaN(net) || isNaN(discount)) return broken();
      if (Math.abs(gross - discount - net) > 0.01) mismatched++;

      var sku = get("sku").trim();
      // Storage is billed in gigabyte-hours. Adding those to minutes would be nonsense.
      var unit = get("unit_type").trim().toLowerCase();
      var isMinutes = unit ? /^min(ute)?s?$/.test(unit) : !/storage/i.test(sku);
      var r = { minutes: isMinutes ? quantity : 0, gross: gross, discount: discount, net: net };
      add(total, r);
      if (!isMinutes) add(other, r);

      addTo(by.runner, sku.toLowerCase(), r, { name: runnerLabel(sku), note: runnerLabel(sku) === sku ? "" : sku });

      var repo = get("repository").trim();
      var org = get("organization").trim();
      if (repo && org && repo.indexOf("/") === -1) repo = org + "/" + repo;
      if (at.has("repository")) addTo(by.repository, repo, r, { name: repo || "No repository in the file", unnamed: !repo });

      if (at.has("workflow_path")) {
        var path = get("workflow_path").trim();
        // Every repository can have a ci.yml, so the repository is part of the key.
        if (path) addTo(by.workflow, JSON.stringify([repo, path]), r, { name: path, note: repo });
        else addTo(by.workflow, "", r, { name: "No workflow in the file", note: "Storage and other rows GitHub does not tie to a workflow", unnamed: true });
      }

      if (at.has("date")) {
        var day = isoDay(get("date"));
        if (day) addTo(by.day, day, r, { name: day });
        else badDates++;
      }
    }

    var csv = createCsv(readRow);
    return {
      push: csv.push,
      finish: function () {
        var whole = csv.end();
        if (!at) throw whole ? problem("empty", "This file is empty. " + HOW) : problem("cut", CUT);
        if (!whole) throw problem("cut", CUT);
        if (!dataRows) throw problem("norows", "This report has its column names but no rows. There was no usage in the dates you picked, so ask GitHub for a report with other dates.");
        if (!total.rows && bad.rows && !ignoredRows) {
          throw problem("unreadable", "The columns are right, but none of the " + bad.rows + " rows could be read. A spreadsheet may have changed the numbers. Choose the original CSV from GitHub's email.");
        }
        if (!total.rows) {
          var names = Array.from(ignored.keys()).slice(0, 5).map(function (n) { return n.slice(0, 40) || "blank"; }).join(", ");
          throw problem("noactions", "This is a usage report, but it has no readable GitHub Actions rows. The products in it are: " + names + "." + (bad.rows ? " Rows that could not be read: " + bad.rows + "." : ""));
        }
        var days = Array.from(by.day.keys()).sort();
        return {
          total: total,
          storage: other,
          workflows: at.has("workflow_path") ? Array.from(by.workflow.values()) : null,
          runners: Array.from(by.runner.values()),
          repositories: at.has("repository") ? Array.from(by.repository.values()) : null,
          // Part of a day view would mislead, so one odd date turns the view off.
          days: days.length && !badDates ? days.map(function (d) { return by.day.get(d); }) : null,
          badDates: badDates,
          ignoredRows: ignoredRows,
          ignored: Array.from(ignored, function (p) { return { product: p[0], rows: p[1] }; }).sort(function (a, b) { return b.rows - a.rows; }),
          bad: bad,
          mismatched: mismatched,
          dataRows: dataRows
        };
      }
    };
  }
  var CUT = "This file stops in the middle of a quoted field, so the download was probably cut short. Download it again, then choose the new file.";

  function parse(text) {
    var reader = createReader();
    reader.push(text);
    return reader.finish();
  }

  // Largest first. Ties go by name, so the order is the same every time.
  function rank(groups, metric) {
    return groups.slice().sort(function (a, b) {
      return b[metric] - a[metric] || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    });
  }

  // One entry per day from first to last with the quiet days at zero, or one per month
  // when the file covers more days than fit side by side.
  function timeline(days) {
    if (!days || !days.length) return null;
    var span = (Date.parse(days[days.length - 1].name) - Date.parse(days[0].name)) / 86400000 + 1;
    var monthly = span > 62;
    var out = [];
    var found = new Map();
    var at = function (key) {
      var g = sums();
      g.name = key;
      found.set(key, g);
      out.push(g);
      return g;
    };
    if (monthly) {
      var y = Number(days[0].name.slice(0, 4));
      var m = Number(days[0].name.slice(5, 7));
      var last = days[days.length - 1].name.slice(0, 7);
      // A stray far-off date should not draw thousands of columns.
      for (var i = 0; i < 1200; i++) {
        var key = String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0");
        at(key);
        if (key === last) break;
        if (++m > 12) { m = 1; y++; }
      }
    } else {
      for (var d = 0; d < span; d++) at(new Date(Date.parse(days[0].name) + d * 86400000).toISOString().slice(0, 10));
    }
    days.forEach(function (g) {
      var to = found.get(monthly ? g.name.slice(0, 7) : g.name);
      if (!to) return;
      ["rows", "minutes", "gross", "discount", "net"].forEach(function (k) { to[k] += g[k]; });
    });
    return { unit: monthly ? "month" : "day", items: out };
  }

  function money(n) {
    // Adding thousands of fractions leaves dust such as 1e-15, which is really zero.
    if (Math.abs(n) < 1e-6) return "$0.00";
    if (n > 0 && n < 0.005) return "under $0.01";
    var s = "$" + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return n < 0 ? "-" + s : s;
  }
  function count(n) {
    return n.toLocaleString("en-US", { maximumFractionDigits: n !== 0 && Math.abs(n) < 10 ? 2 : 0 });
  }
  function percent(part, whole) {
    if (!(whole > 0)) return "";
    var p = (part / whole) * 100;
    if (p > 0 && p < 1) return "under 1%";
    if (p < 100 && p > 99) return "over 99%";
    return Math.round(p) + "%";
  }

  // Three plain facts with the sum behind each. A fact is left out when the file cannot
  // support it, and the next one in the list takes its place.
  function observations(result) {
    var t = result.total;
    var metric = t.gross > 0 ? "gross" : "minutes";
    var show = metric === "gross" ? money : function (n) { return count(n) + " minutes"; };
    var what = metric === "gross" ? "list price" : "minutes";
    var whole = t[metric];
    if (!(whole > 0)) return [];
    var out = [];
    var top = function (groups) {
      return rank((groups || []).filter(function (g) { return !g.unnamed; }), metric)[0];
    };
    var billed = function (g) { return metric === "gross" ? " After discounts, " + money(g.net) + " of it is billed." : ""; };

    var w = top(result.workflows);
    if (w && w[metric] > 0) {
      out.push({
        lead: metric === "gross" ? "The workflow that costs most at list price is" : "The workflow with the most minutes is",
        name: w.name + (w.note ? " in " + w.note : ""),
        text: "It makes up " + percent(w[metric], whole) + " of the Actions " + what + "." + billed(w),
        sum: show(w[metric]) + " / " + show(whole) + " = " + percent(w[metric], whole)
      });
    }
    var r = top(result.runners);
    if (r && r[metric] > 0) {
      var priced = metric === "gross" && t.minutes > 0 && r.minutes > 0;
      out.push({
        lead: metric === "gross" ? "The runner or storage type that costs most is" : "The runner type with the most minutes is",
        name: r.name,
        text: priced
          ? "It is " + percent(r.minutes, t.minutes) + " of the minutes and " + percent(r.gross, whole) + " of the list price."
          : "It makes up " + percent(r[metric], whole) + " of the " + what + ".",
        sum: (priced ? count(r.minutes) + " / " + count(t.minutes) + " minutes = " + percent(r.minutes, t.minutes) + ", and " : "") +
          show(r[metric]) + " / " + show(whole) + " = " + percent(r[metric], whole)
      });
    }
    var used = (result.days || []).filter(function (d) { return d[metric] > 0; });
    if (used.length > 1) {
      var d = rank(used, metric)[0];
      var all = used.reduce(function (n, g) { return n + g[metric]; }, 0);
      var mean = all / used.length;
      out.push({
        lead: "The busiest day is",
        name: dayName(d.name),
        text: "It came to " + (d[metric] / mean).toFixed(1) + " times the average of the " + used.length + " days with usage.",
        sum: show(all) + " / " + used.length + " days = " + show(mean) + " a day, and " + show(d[metric]) + " / " + show(mean) + " = " + (d[metric] / mean).toFixed(1)
      });
    }
    var p = top(result.repositories);
    if (p && p[metric] > 0) {
      out.push({
        lead: metric === "gross" ? "The repository that costs most at list price is" : "The repository with the most minutes is",
        name: p.name,
        text: "It makes up " + percent(p[metric], whole) + " of the Actions " + what + "." + billed(p),
        sum: show(p[metric]) + " / " + show(whole) + " = " + percent(p[metric], whole)
      });
    }
    if (metric === "gross") {
      out.push({
        lead: "The part of the list price you do not pay is",
        name: money(t.discount),
        text: "That is included usage, free public repository minutes and other discounts together.",
        sum: money(t.discount) + " / " + money(t.gross) + " = " + percent(t.discount, t.gross)
      });
    }
    return out.slice(0, 3);
  }

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function dayName(key) {
    var p = key.split("-");
    var month = MONTHS[Number(p[1]) - 1];
    return p.length === 3 ? month + " " + Number(p[2]) + ", " + p[0] : month + " " + p[0];
  }

  var api = {
    createCsv: createCsv, createReader: createReader, parse: parse, notCsv: notCsv, number: number,
    runnerLabel: runnerLabel, rank: rank, timeline: timeline, observations: observations,
    money: money, count: count, percent: percent, dayName: dayName
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.UsageReader = api;
})(typeof window !== "undefined" ? window : this);
