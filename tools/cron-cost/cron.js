// The cron cost reader on /tools/cron-cost/ (hq#2786). Everything happens in the page:
// nothing is sent or stored. Syntax is what GitHub documents for on.schedule, read on
// December 28, 2026: five fields, the operators * , - and /, month and day names, and
// an optional IANA timezone next to each cron line. Prices are in tenths of a cent.
(function (root) {
  "use strict";
  var DAY = 86400000;
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  var short3 = function (name) { return name.slice(0, 3).toUpperCase(); };
  var FIELDS = [
    { name: "minute", min: 0, max: 59 },
    { name: "hour", min: 0, max: 23 },
    { name: "day of the month", min: 1, max: 31 },
    { name: "month", min: 1, max: 12, names: MONTHS.map(short3) },
    { name: "day of the week", min: 0, max: 6, names: DAYS.map(short3) }
  ];
  var MACROS = {
    "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *", "@weekly": "0 0 * * 0",
    "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *"
  };
  var MAX_LINES = 20;
  var SHORTEST = 5; // GitHub starts a schedule once every 5 minutes at most

  function fail(message) { throw new Error(message); }

  // ---- Reading one line ----

  function value(text, f) {
    if (/^\d+$/.test(text)) {
      var n = Number(text);
      if (f.name === "day of the week" && n === 7) fail("7 is not a day of the week on GitHub. Use 0 or SUN for Sunday.");
      if (n < f.min || n > f.max) fail(text + " is out of range for the " + f.name + ". Use " + f.min + " to " + f.max + ".");
      return n;
    }
    var at = f.names ? f.names.indexOf(text.toUpperCase()) : -1;
    if (at >= 0) return at + f.min;
    if (/^H(\(.*\))?$/i.test(text)) fail("H is Jenkins syntax. GitHub needs a number in the " + f.name + " field.");
    if (f.names) fail("\"" + text + "\" is not a " + f.name + ". Use " + f.min + " to " + f.max + ", or " + f.names[0] + " to " + f.names[f.names.length - 1] + ".");
    return fail("\"" + text + "\" is not a valid " + f.name + ". Use " + f.min + " to " + f.max + ".");
  }

  function field(text, f) {
    if (/\?/.test(text)) fail("GitHub does not support ? in cron. Use * in the " + f.name + " field.");
    if (/#/.test(text)) fail("GitHub does not support # for the nth weekday of a month. Run weekly, and have the job check the date.");
    if (/^(L(-\d+)?|LW|\d+L|[A-Z]{3}L)$/i.test(text)) fail("GitHub does not support L for the last day. Run on days 28-31, and have the job check the date.");
    if (/^(\d+W|W)$/i.test(text)) fail("GitHub does not support W for the nearest weekday. Use plain days and have the job check the date.");
    var on = {};
    text.split(",").forEach(function (part) {
      if (part === "") fail("There is an empty item next to a comma in the " + f.name + " field.");
      var m = /^([^\/]+)(?:\/([^\/]*))?$/.exec(part);
      if (!m) fail("\"" + part + "\" is not a valid step in the " + f.name + " field. Write it like */15.");
      var step = 1;
      if (m[2] !== undefined) {
        if (!/^\d+$/.test(m[2]) || Number(m[2]) === 0) fail("The step after / in the " + f.name + " field must be a whole number, 1 or more.");
        step = Number(m[2]);
      }
      var lo, hi, ends;
      if (m[1] === "*") { lo = f.min; hi = f.max; }
      else if (m[1].indexOf("-") >= 0) {
        ends = m[1].split("-");
        if (ends.length !== 2 || !ends[0] || !ends[1]) fail("\"" + m[1] + "\" is not a valid range in the " + f.name + " field.");
        lo = value(ends[0], f); hi = value(ends[1], f);
        if (lo > hi) fail("The range " + m[1] + " in the " + f.name + " field runs backward. Split it in two, such as " + lo + "-" + f.max + "," + f.min + "-" + hi + ".");
      } else {
        lo = value(m[1], f);
        hi = m[2] === undefined ? lo : f.max; // 20/15 means 20, 35 and 50 in GitHub's docs
      }
      for (var i = lo; i <= hi; i += step) on[i] = true;
    });
    return { text: text, star: text.charAt(0) === "*", set: on, list: Object.keys(on).map(Number).sort(function (a, b) { return a - b; }) };
  }

  function parse(text, timezone) {
    var clean = String(text).trim().replace(/\s+/g, " ");
    if (!clean) fail("Enter a cron line, such as 0 6 * * 1-5.");
    if (clean.charAt(0) === "@") {
      var same = Object.prototype.hasOwnProperty.call(MACROS, clean.toLowerCase()) ? MACROS[clean.toLowerCase()] : "";
      fail("GitHub does not support shortcuts like " + clean + "." + (same ? " Write " + same + " instead." : " Write the five fields out."));
    }
    var parts = clean.split(" ");
    if (parts.length !== 5) {
      var why = "A cron line on GitHub has five fields: minute, hour, day of the month, month, day of the week. This one has " + parts.length + ".";
      if (parts.length > 5 && /, | ,/.test(clean)) why += " Take out the spaces next to the commas.";
      else if (parts.length > 5) why += " GitHub has no seconds or year field, so remove it if you have one.";
      fail(why);
    }
    var f = parts.map(function (p, i) { return field(p, FIELDS[i]); });
    var cron = { text: clean, timezone: timezone || "", minute: f[0], hour: f[1], dom: f[2], month: f[3], dow: f[4] };
    if (cron.timezone) zone(cron.timezone);
    // written: every time of day in the line. times: the ones that are 5 minutes or more after
    // the last one kept, which is the most GitHub can start. Everything is counted from times.
    cron.written = [];
    cron.hour.list.forEach(function (h) { cron.minute.list.forEach(function (m) { cron.written.push(h * 60 + m); }); });
    var kept = -Infinity;
    cron.times = cron.written.filter(function (t) { if (t - kept < SHORTEST) return false; kept = t; return true; });
    // Two day fields: when both are set, a day that matches either one counts. A field that
    // starts with * is not "set", which is how common cron programs read it.
    cron.either = !cron.dom.star && !cron.dow.star;
    cron.unclear = cron.dom.text !== "*" && cron.dow.text !== "*" && !cron.either;
    return cron;
  }

  // Bare cron lines, one per line, or any piece of a workflow file with "cron:" in it.
  function read(text) {
    var src = String(text).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, "\"").replace(/[\u2010-\u2015]/g, "-").split(/\r?\n/);
    var live = src.filter(function (l) { return l.trim() && l.trim().charAt(0) !== "#"; });
    var KEY = /(?:^|[\s{,\-])["']?cron["']?\s*:\s*(?:&[^\s,{}\[\]]+\s+)?(?:"([^"]*)"|'([^']*)'|([^}]*))/;
    var ZONE = /(?:^|[\s{,\-])["']?timezone["']?\s*:\s*(?:"([^"]*)"|'([^']*)'|([^\s},]*))/;
    var pick = function (m) { return (m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3].replace(/\s#.*$/, "")).trim(); };
    var yaml = live.some(function (l) { return KEY.test(l); });
    var items = [];
    if (yaml) {
      if (live.some(function (l) { return /^ *\t/.test(l) && (KEY.test(l) || ZONE.test(l) || /schedule\s*:/.test(l)); })) fail("These lines are indented with tabs, and YAML does not allow that, so GitHub cannot read the file. Use spaces.");
      var item = null;
      live.forEach(function (l) {
        if (/^\s*-/.test(l)) item = null;
        // One line can hold several, as in [{cron: '...'}, {cron: '...'}].
        l.split(/(?=\{)/).forEach(function (piece) {
          if (piece.charAt(0) === "{") item = null;
          var c = KEY.exec(piece), z = ZONE.exec(piece);
          if (!c && !z) return;
          if (!item || (c && item.text !== undefined)) { item = { timezone: "" }; items.push(item); }
          if (c) item.text = pick(c);
          if (z) item.timezone = pick(z);
        });
      });
      items = items.filter(function (i) { return i.text !== undefined; });
    } else {
      items = live.map(function (l) {
        var t = l.trim().replace(/\s#.*$/, "").replace(/^-\s+/, "").trim();
        var q = /^(["'])(.*)\1$/.exec(t);
        return { text: q ? q[2] : t, timezone: "" };
      });
    }
    if (!items.length) fail("Enter a cron line, such as 0 6 * * 1-5.");
    if (items.length > MAX_LINES) fail("That is " + items.length + " cron lines. This page reads up to " + MAX_LINES + " at a time.");
    return items.map(function (i, n) {
      try { return parse(i.text, i.timezone); }
      catch (e) { return fail((items.length > 1 ? "Line " + (n + 1) + ", " + i.text + ": " : "") + e.message); }
    });
  }

  // ---- Which days and times ----

  function matches(cron, month, dom, dow, flip) {
    if (!cron.month.set[month]) return false;
    var a = !!cron.dom.set[dom], b = !!cron.dow.set[dow];
    return (flip ? !cron.either : cron.either) ? a || b : a && b;
  }

  // The calendar repeats every 400 years, so the average over one cycle is exact.
  var cycles = {};
  function cycle(cron, flip) {
    var key = [cron.dom.text, cron.month.text, cron.dow.text, flip ? 1 : 0].join(" ");
    if (cycles[key]) return cycles[key];
    var hits = 0, before = false, inRow = false;
    var dow = 6; // January 1, 2000 was a Saturday
    for (var y = 2000; y < 2400; y++) {
      for (var m = 1; m <= 12; m++) {
        var len = m === 2 ? (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28) : m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
        for (var d = 1; d <= len; d++) {
          var hit = matches(cron, m, d, dow, flip);
          if (hit) { hits++; if (before) inRow = true; }
          before = hit;
          dow = dow === 6 ? 0 : dow + 1;
        }
      }
    }
    return (cycles[key] = { days: hits / 4800, inRow: inRow });
  }
  function perMonth(cron, flip) { return cycle(cron, flip).days * cron.times.length; }

  function shortestGap(cron) {
    var t = cron.written, gap = Infinity;
    for (var i = 1; i < t.length; i++) gap = Math.min(gap, t[i] - t[i - 1]);
    return cycle(cron).inRow ? Math.min(gap, t[0] + 1440 - t[t.length - 1]) : gap;
  }

  // ---- Time zones ----

  var zones = {};
  function zone(name) {
    if (zones[name]) return zones[name];
    try {
      if (!/^(UTC|GMT|[A-Za-z_]+\/[A-Za-z0-9_+\-\/]+)$/.test(name)) throw new Error("not an IANA name");
      zones[name] = new Intl.DateTimeFormat("en-US", { timeZone: name, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch (e) { fail("\"" + name + "\" is not a time zone name this browser knows. Use an IANA name, such as America/New_York."); }
    return zones[name];
  }
  // Milliseconds to add to a UTC time to get the wall clock in that zone.
  function offset(name, utc) {
    var p = {};
    zone(name).formatToParts(new Date(utc)).forEach(function (x) { p[x.type] = Number(x.value); });
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(utc / 1000) * 1000;
  }

  // The UTC times one wall-clock day produces, in order.
  function dayRuns(cron, wall) {
    if (!cron.timezone) return cron.times.map(function (t) { return wall + t * 60000; });
    var early = offset(cron.timezone, wall - DAY), late = offset(cron.timezone, wall + 2 * DAY);
    if (early === late) return cron.times.map(function (t) { return wall + t * 60000 - early; });
    var change = wall - DAY, end = wall + 2 * DAY; // find the clock change, to the minute
    while (end - change > 60000) {
      var mid = change + Math.floor((end - change) / 120000) * 60000;
      if (offset(cron.timezone, mid) === early) change = mid; else end = mid;
    }
    var seen = {}, out = [];
    cron.times.forEach(function (t) {
      var local = wall + t * 60000, utc = local - early;
      // Past the change, use the new clock. A skipped time moves to the first valid one.
      if (utc >= end) utc = Math.max(end, local - late);
      if (!seen[utc]) { seen[utc] = true; out.push(utc); }
    });
    return out;
  }

  // Calls visit(utc) for each run after `from`, in order, until it returns false.
  function walk(cron, from, days, visit) {
    var start = Math.floor(from / DAY) * DAY - DAY;
    for (var i = 0; i <= days + 2; i++) {
      var wall = start + i * DAY, d = new Date(wall);
      if (!matches(cron, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay())) continue;
      var runs = dayRuns(cron, wall);
      for (var j = 0; j < runs.length; j++) if (runs[j] > from && visit(runs[j]) === false) return;
    }
  }
  function next(cron, from, count) {
    var out = [];
    if (!perMonth(cron)) return out;
    walk(cron, from, 20000, function (t) { out.push(t); return out.length < count; });
    return out;
  }
  function countBetween(cron, from, to) {
    var n = 0;
    walk(cron, from, Math.ceil((to - from) / DAY), function (t) { if (t > to) return false; n++; });
    return n;
  }

  // ---- Plain words ----

  function and(list) {
    if (list.length < 2) return list.join("");
    return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  }
  // 1,2,3,7 becomes "1 to 3" and "7". Runs of two stay as two items.
  function spans(list, show) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var j = i;
      while (j + 1 < list.length && list[j + 1] === list[j] + 1) j++;
      if (j - i >= 2) { out.push(show(list[i]) + " to " + show(list[j])); i = j; } else out.push(show(list[i]));
    }
    return out;
  }
  function two(n) { return (n < 10 ? "0" : "") + n; }
  function clock(t) { return two(Math.floor(t / 60)) + ":" + two(t % 60); }
  function plain(n) { return String(n); }

  function when(cron) {
    var m = cron.minute.list, h = cron.hour.list, all = h.length === 24;
    if (!all && cron.written.length <= 6) return "at " + and(cron.written.map(clock));
    if (all && m.length === 1) return m[0] ? "at " + m[0] + (m[0] === 1 ? " minute" : " minutes") + " past every hour" : "at the start of every hour";
    var step = m.length > 1 ? m[1] - m[0] : 0;
    var even = step && m[0] === 0 && 60 % step === 0 && m.length === 60 / step && m.every(function (v, i) { return v === i * step; });
    var minutes = m.length === 60 ? "every minute" : even ? "every " + step + " minutes" : m.length === 1 ? "at " + m[0] + (m[0] === 1 ? " minute" : " minutes") + " past the hour" : "at minutes " + and(spans(m, plain)) + " of the hour";
    if (all) return minutes + (m.length === 60 || even ? "" : ", every hour");
    return minutes + ", in hours " + and(spans(h, plain)) + " of the 24-hour clock";
  }

  function daysWords(cron) {
    var dom = cron.dom.list, dow = cron.dow.list;
    var date = (dom.length > 1 ? "days " : "day ") + and(spans(dom, plain)) + " of the month";
    var week = and(spans(dow, function (d) { return DAYS[d]; }));
    if (cron.either) return "on " + date + ", and also on every " + week;
    if (dom.length === 31 && dow.length === 7) return "every day";
    if (dom.length === 31) return "every " + week;
    if (dow.length === 7) return "on " + date;
    return "on " + date + ", but only when it falls on " + week;
  }

  function describe(cron) {
    var t = when(cron), d = daysWords(cron);
    var daily = d === "every day";
    var text = t + (daily && (cron.hour.list.length === 24) ? "" : (daily ? ", every day" : ", " + d));
    if (cron.month.list.length < 12) text += ", in " + and(spans(cron.month.list, function (m) { return MONTHS[m - 1]; }));
    return text.charAt(0).toUpperCase() + text.slice(1) + (cron.timezone ? ", " + cron.timezone + " time." : ", UTC.");
  }

  function notes(cron, now) {
    var out = [];
    if (!perMonth(cron)) { out.push("This date never comes, so the schedule never runs. Check the day and the month."); return out; }
    var gap = shortestGap(cron);
    if (gap < SHORTEST) out.push("Some of these runs are " + gap + (gap === 1 ? " minute" : " minutes") + " apart. GitHub's shortest interval is once every 5 minutes. So on each day, the numbers here leave out any time less than 5 minutes after the last one counted. GitHub does not say which times it skips." + (cron.minute.list.length === 60 ? " Every 5 minutes is written */5." : ""));
    if (cron.either) out.push("Both day fields are set, so it runs when either one matches, not only when both do. That is the standard cron rule. GitHub's page links to the standard and does not repeat the rule.");
    if (cron.unclear) out.push("Both day fields are set and at least one starts with *. Common cron programs then need both to match, and that is counted here. GitHub does not say which way it reads this. If it runs when either matches, a typical month is " + many(perMonth(cron, true), "run") + ". A plain list of days is safer.");
    if (cron.dow.text === "*" && cron.dom.list[0] > 28) out.push("Months without a day " + cron.dom.list[0] + " are skipped" + (cron.dom.list.length > 1 ? " or have fewer runs." : "."));
    if (cron.minute.star && uneven(cron.minute.text, 60)) out.push("The minute step starts again at 0 each hour, so the last gap in the hour is shorter.");
    if (cron.hour.star && uneven(cron.hour.text, 24)) out.push("The hour step starts again at 0 each day, so the last gap in the day is shorter.");
    if (/^\*\/\d+$/.test(cron.dom.text) && cron.dom.list.length > 1) out.push("The day step starts again on the 1st of each month, so the gap at the end of a month is different.");
    if (cron.timezone && offset(cron.timezone, now) !== offset(cron.timezone, now + 30 * DAY)) out.push("The clocks change in " + cron.timezone + " in the next 30 days. A skipped time moves to the next valid time, as GitHub documents. A repeated hour is counted once here, and GitHub does not say what it does.");
    return out;
  }
  function uneven(text, size) {
    var m = /^\*\/(\d+)$/.exec(text);
    return m && Number(m[1]) < size && size % Number(m[1]) !== 0;
  }

  // ---- Money ----

  // null when it is not a number. A comma may only stand between groups of three digits,
  // so 1,5 is refused and never read as 15.
  function plainNumber(text) {
    var t = String(text).trim();
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, "");
    return /^(\d+(\.\d+)?|\.\d+)$/.test(t) ? Number(t) : null;
  }
  function wholeMinutes(text) {
    var n = plainNumber(text);
    return n ? Math.ceil(n) : null; // GitHub rounds each job up to a whole minute
  }
  function wholeJobs(text) {
    var n = plainNumber(text);
    return n >= 1 && n <= 1000 && n === Math.floor(n) ? n : null;
  }
  // What is wrong with the minutes, or "". limit: when GitHub stops a job on this runner.
  function minutesProblem(n, limit) {
    if (n === null) return "Use a number above 0, such as 3 or 1.5. Part minutes round up.";
    return n > limit ? "This runner stops a job at " + limit + " minutes. Enter the time for one job, not the whole month." : "";
  }
  // Larger runners do not exist on GitHub Free and GitHub Pro.
  function planProblem(plan, larger) {
    return larger && /^(free|pro)$/.test(plan) ? "Larger runners need GitHub Team or Enterprise Cloud. Change the plan or the runner." : "";
  }
  // The same rounding and format as money() in estimator.js, except under half a cent.
  function money(mills) {
    if (mills > 0 && mills < 5) return "under $0.01";
    var cents = String(Math.round(mills / 10));
    while (cents.length < 3) cents = "0" + cents;
    return "$" + cents.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + cents.slice(-2);
  }
  function number(n) {
    if (n > 0 && n < 1) return String(Math.max(0.01, Math.round(n * 100) / 100));
    return (n < 1000 ? Math.round(n * 10) / 10 : Math.round(n)).toLocaleString("en-US");
  }
  function many(n, thing) { return number(n) + " " + thing + (number(n) === "1" ? "" : "s"); }
  function cost(runs, job) {
    var minutes = runs * job.jobs * job.minutes;
    return { runs: runs, minutes: minutes, mills: minutes * job.mills };
  }

  // ---- Less frequent schedules ----

  function suggest(cron) {
    var now = perMonth(cron);
    if (!now) return [];
    // One minute the owner picked is kept, unless it is 0: the start of the hour is busy.
    var m = cron.minute.list.length === 1 && cron.minute.list[0] ? cron.minute.list[0] : 17;
    var h = cron.hour.list.length < 24 ? cron.hour.list[0] : 6;
    var dom = cron.dom.text, mon = cron.month.text, dow = cron.dow.text;
    var anyDom = dom === "*", anyDow = dow === "*";
    var list = [[m, cron.hour.text, dom, mon, dow]];
    if (cron.hour.list.length === 24) list.push([m, "*/6", dom, mon, dow]);
    list.push([m, h, dom, mon, dow]);
    if (anyDom && anyDow) list.push([m, h, "*", mon, "1-5"]);
    if (anyDom) list.push([m, h, "*", mon, cron.dow.list.indexOf(1) >= 0 ? 1 : cron.dow.list[0]]);
    if (!anyDom || anyDow || cron.dow.list.length === 1) list.push([m, h, anyDom ? 1 : cron.dom.list[0], mon, "*"]);
    if (mon === "*" && (anyDow || !anyDom)) list.push([m, h, anyDom ? 1 : cron.dom.list[0], "1,4,7,10", "*"]);
    var last = now, out = [];
    list.forEach(function (f) {
      var c = parse(f.join(" "), cron.timezone), runs = perMonth(c);
      if (out.length < 3 && runs > 0 && runs < last * 0.9) { out.push(c); last = runs; }
    });
    return out;
  }

  // ---- The page ----

  function start(doc) {
    var form = doc.querySelector("[data-cron-form]");
    if (!form) return;
    var $ = function (name) { return doc.querySelector("[" + name + "]"); };
    var el = { cron: $("data-cron"), minutes: $("data-minutes"), jobs: $("data-jobs"), runner: $("data-runner"), plan: $("data-plan") };
    var make = function (tag, text, className) {
      var node = doc.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    var stamp = function (t, utc) {
      var o = { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
      if (utc) o.timeZone = "UTC";
      return new Intl.DateTimeFormat("en-US", o).format(new Date(t));
    };
    function problem(name, message) {
      var out = $("data-" + name + "-error");
      out.textContent = message || "";
      out.hidden = !message;
      if (message) el[name].setAttribute("aria-invalid", "true"); else el[name].removeAttribute("aria-invalid");
    }

    function run() {
      var crons = null, message = "";
      try { crons = read(el.cron.value); } catch (e) { message = e.message; }
      problem("cron", message);
      var minutes = wholeMinutes(el.minutes.value), jobs = wholeJobs(el.jobs.value);
      var option = el.runner.options[el.runner.selectedIndex];
      var long = minutesProblem(minutes, Number(option.getAttribute("data-limit")) || 360);
      var wrongPlan = planProblem(el.plan.value, option.hasAttribute("data-larger"));
      problem("minutes", long);
      problem("plan", wrongPlan);
      problem("jobs", jobs === null ? "Use a whole number from 1 to 1,000." : "");
      var ok = crons && !long && !wrongPlan && jobs !== null;
      $("data-results").hidden = !ok;
      if (!ok) { $("data-summary").textContent = "Fix the marked box to see the cost."; return; }

      var job = { minutes: minutes, jobs: jobs, mills: Number(option.getAttribute("data-mills")) };
      var included = Number(el.plan.options[el.plan.selectedIndex].getAttribute("data-included")) * 1000;
      var now = Date.now(), end = now + 30 * DAY, exact = 0, typical = 0;
      var lines = crons.map(function (c) {
        var month = perMonth(c);
        exact += countBetween(c, now, end);
        typical += month;
        return { cron: c, month: month };
      });
      var a = cost(exact, job), b = cost(typical, job);

      $("data-summary").textContent = typical
        ? "A typical month is about " + many(b.runs, "run") + ", " + many(b.minutes, "billed minute") + " and " + money(b.mills) + "."
        : "This schedule never runs, so it costs nothing.";

      var words = $("data-words");
      words.textContent = "";
      lines.forEach(function (l) {
        var li = make("li");
        li.appendChild(make("code", l.cron.text));
        li.appendChild(make("p", describe(l.cron)));
        notes(l.cron, now).forEach(function (n) { li.appendChild(make("p", n, "notice")); });
        words.appendChild(li);
      });

      $("data-runs-30").textContent = number(a.runs);
      $("data-runs-month").textContent = number(b.runs);
      $("data-minutes-30").textContent = number(a.minutes);
      $("data-minutes-month").textContent = number(b.minutes);
      $("data-cost-30").textContent = money(a.mills);
      $("data-cost-month").textContent = money(b.mills);
      $("data-working").textContent = "Each run is " + many(jobs, "job") + " at " + many(minutes, "minute") + ", on " + option.textContent + ". The 30 days start now and end " + stamp(end, true) + " UTC.";
      $("data-allowance").textContent = b.mills <= included
        ? "Your plan includes " + money(included) + " a month, which covers a typical month of this schedule if nothing else uses it."
        : "Your plan includes " + money(included) + " a month. If nothing else uses it, about " + money(b.mills - included) + " of a typical month is billed on top.";

      var soon = [];
      lines.forEach(function (l, i) { next(l.cron, now, 5).forEach(function (t) { soon.push({ t: t, line: i + 1 }); }); });
      soon.sort(function (x, y) { return x.t - y.t || x.line - y.line; });
      soon = soon.slice(0, 5);
      var body = $("data-next");
      body.textContent = "";
      $("data-line-head").hidden = lines.length < 2;
      soon.forEach(function (s) {
        var tr = make("tr");
        tr.appendChild(make("td", stamp(s.t, true)));
        tr.appendChild(make("td", stamp(s.t, false)));
        if (lines.length > 1) tr.appendChild(make("td", String(s.line)));
        body.appendChild(tr);
      });
      $("data-next-box").hidden = !soon.length;
      $("data-same").hidden = lines.length < 2;

      var top = lines.slice().sort(function (x, y) { return y.month - x.month; })[0];
      var ideas = suggest(top.cron), list = $("data-ideas");
      list.textContent = "";
      ideas.forEach(function (c) {
        var after = cost(typical - top.month + perMonth(c), job);
        var li = make("li");
        li.appendChild(make("code", c.text));
        li.appendChild(make("p", describe(c)));
        li.appendChild(make("p", many(after.runs, "run") + " and " + money(after.mills) + " in a typical month. That is " + many(b.runs - after.runs, "fewer run") + " and " + money(b.mills - after.mills) + " less.", "idea-cost"));
        list.appendChild(li);
      });
      $("data-ideas-box").hidden = !ideas.length;
      $("data-ideas-for").textContent = (lines.length > 1 ? "These replace your busiest line, " + top.cron.text + ". The other lines stay, and the totals include them. " : "") +
        "The difference is before your plan's included amount. Ask who reads the result, then pick the slowest one that still works for them.";
      $("data-ideas-busy").hidden = !(ideas.length && ideas[0].minute.text === "17" && top.cron.minute.text !== "17");
    }

    var timer;
    form.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(run, 350); });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); clearTimeout(timer); run(); });
    run();
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { parse: parse, read: read, perMonth: perMonth, next: next, countBetween: countBetween, describe: describe, notes: notes, suggest: suggest, shortestGap: shortestGap, wholeMinutes: wholeMinutes, wholeJobs: wholeJobs, minutesProblem: minutesProblem, planProblem: planProblem, money: money, number: number, cost: cost };
  } else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
