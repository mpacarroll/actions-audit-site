// The push simulator on /tools/push-simulator/ (hq#2853). Everything happens in the page:
// nothing is sent or stored. The three settings follow GitHub's docs source, read on
// December 28, 2026: no rule (every run starts), a concurrency group (one run in progress,
// one waiting, and a newer run replaces the one that waits), and cancel-in-progress: true.
// Times are whole seconds. Prices are in tenths of a cent, as in estimator.js.
(function (root) {
  "use strict";
  var MODES = ["none", "wait", "cancel"];

  // ---- The model ----

  // pushes: times in seconds, in order. length: seconds a full run takes.
  // Returns one run per push. result is "finished", "canceled" (stopped partway)
  // or "dropped" (canceled while waiting, so it never started and start is null).
  function simulate(pushes, length, mode) {
    var runs = [], running = null, waiting = null;
    function begin(run, t) { run.start = t; run.end = t + length; run.result = "finished"; running = run; }
    // A run that ends at the same second as a push has finished before that push.
    function advance(t) {
      while (running && running.end <= t) {
        var ended = running.end;
        running = null;
        if (waiting) { var next = waiting; waiting = null; begin(next, ended); }
      }
    }
    pushes.forEach(function (t, i) {
      var run = { number: i + 1, pushed: t, start: null, end: null, result: null };
      runs.push(run);
      if (mode === "none") { begin(run, t); return; }
      advance(t);
      if (!running) begin(run, t);
      else if (mode === "cancel") { running.end = t; running.result = "canceled"; begin(run, t); }
      else {
        if (waiting) { waiting.end = t; waiting.result = "dropped"; }
        waiting = run;
      }
    });
    advance(Infinity);
    return runs;
  }

  function stateAt(run, t) {
    if (t < run.pushed) return "before";
    if (t >= run.end) return run.result;
    return run.start !== null && t >= run.start ? "running" : "waiting";
  }

  // Minutes one job of this run is billed by second t. Each job rounds up to a whole
  // minute. How a canceled job is billed is the visitor's choice:
  // "used" the time used, "extra" one more minute to stop, "free" nothing.
  function jobMinutes(run, t, length, rule) {
    if (run.start === null || t <= run.start) return 0;
    var used = Math.min(t, run.end) - run.start;
    if (run.result === "canceled" && t >= run.end) {
      if (rule === "free") return 0;
      if (rule === "extra") return Math.min(Math.ceil((used + 60) / 60), Math.ceil(length / 60));
    }
    return Math.ceil(used / 60);
  }

  function bill(runs, t, job) {
    var minutes = runs.reduce(function (sum, r) { return sum + jobMinutes(r, t, job.length, job.rule) * job.jobs; }, 0);
    return { minutes: minutes, mills: minutes * job.mills };
  }

  function totals(runs, job) {
    var count = function (result) { return runs.filter(function (r) { return r.result === result; }).length; };
    var done = runs.filter(function (r) { return r.result === "finished"; }).map(function (r) { return r.end; });
    var sum = bill(runs, Infinity, job);
    return {
      minutes: sum.minutes, mills: sum.mills,
      finished: count("finished"), canceled: count("canceled"), dropped: count("dropped"),
      first: Math.min.apply(null, done), last: runs[runs.length - 1].end
    };
  }

  // Every second at which something happens in any of the three.
  function moments(all) {
    var seen = {};
    MODES.forEach(function (m) {
      all[m].forEach(function (r) { [r.pushed, r.start, r.end].forEach(function (t) { if (t !== null) seen[t] = true; }); });
    });
    return Object.keys(seen).map(Number).sort(function (a, b) { return a - b; });
  }

  function whatHappens(runs, t) {
    var out = [];
    runs.forEach(function (r) {
      if (r.end === t) out.push("Run " + r.number + { finished: " finishes.", canceled: " is canceled.", dropped: " is dropped." }[r.result]);
    });
    runs.forEach(function (r) { if (r.start === t) out.push("Run " + r.number + " starts."); });
    runs.forEach(function (r) { if (r.pushed === t && r.start !== t) out.push("Run " + r.number + " waits."); });
    return out.join(" ") || "No change.";
  }

  // ---- Words and numbers ----

  function commas(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
  function many(n, word) { return commas(n) + " " + word + (n === 1 ? "" : "s"); }
  function money(mills) {
    if (mills > 0 && mills < 5) return "under $0.01";
    var cents = String(Math.round(mills / 10));
    while (cents.length < 3) cents = "0" + cents;
    return "$" + commas(cents.slice(0, -2)) + "." + cents.slice(-2);
  }
  // Seconds as minutes, to one decimal place at most.
  function clock(seconds) {
    var tenths = Math.round(seconds / 6);
    return commas(Math.floor(tenths / 10)) + (tenths % 10 ? "." + tenths % 10 : "");
  }

  // A comma may only stand between groups of three digits, so 1,5 is refused and never read
  // as 15.
  function ungroup(text) {
    var t = String(text).trim();
    return /^\d{1,3}(,\d{3})+(\.\d*)?$/.test(t) ? t.replace(/,/g, "") : t;
  }
  // Minutes with at most one decimal place, as whole seconds. null when out of range.
  function seconds(text, max) {
    var clean = ungroup(text);
    if (!/^(\d+(\.\d?)?|\.\d)$/.test(clean)) return null;
    var n = Math.round(Number(clean) * 60);
    return n >= 6 && n <= max * 60 ? n : null;
  }
  function whole(text, max) {
    var clean = ungroup(text);
    var n = Number(clean);
    return /^\d+$/.test(clean) && n >= 1 && n <= max ? n : null;
  }

  // What is wrong with a job of this many seconds, or "". limit: minutes until GitHub stops it.
  function lengthProblem(length, limit) {
    if (length === null) return "Use minutes from 0.1 to " + limit + ", with one decimal place at most.";
    return length > limit * 60 ? "This runner stops a job at " + limit + " minutes. Enter " + limit + " or less." : "";
  }

  function verdict(t, times) {
    var less = t.none.mills - t.cancel.mills, out = [];
    if (less > 0) {
      out.push("Canceling old runs brings this from " + commas(t.none.minutes) + " to " + many(t.cancel.minutes, "billed minute") +
        ", " + money(less) + " less at list price." + (times > 1 ? " Over " + commas(times) + " times a month, that is " + money(less * times) + "." : ""));
    } else if (t.none.finished === 1) {
      out.push("Canceling saves nothing here. With one push there is no old run to cancel.");
    } else if (!t.cancel.canceled) {
      out.push("Canceling saves nothing here. Each run is done before the next push arrives.");
    } else {
      out.push("Canceling saves nothing here. It stops " + many(t.cancel.canceled, "run") + ", but once each job is rounded up the billed minutes come out the same.");
    }
    var more = [];
    if (t.wait.mills < t.cancel.mills) {
      more.push("Waiting in line costs the least here, " + money(t.wait.mills) + " against " + money(t.cancel.mills) + ", because a dropped run never starts. The newest push gets its result at minute " + clock(t.wait.last) + (t.wait.last === t.cancel.last ? " either way." : ", not minute " + clock(t.cancel.last) + "."));
    }
    if (t.cancel.first > t.none.first) {
      more.push("Canceling has a price: no run finishes until minute " + clock(t.cancel.first) + ". With no rule, the first result is in at minute " + clock(t.none.first) + ".");
    }
    return { main: out[0], more: more.join(" ") };
  }

  // The smallest step, in seconds, that keeps the axis to this many marks.
  function axisStep(end, marks) {
    var steps = [6, 12, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 28800, 86400, 172800];
    for (var i = 0; i < steps.length; i++) if (end / steps[i] <= marks) return steps[i];
    return Math.ceil(end / marks);
  }

  // ---- The page ----

  function start(doc) {
    var form = doc.querySelector("[data-sim-form]");
    if (!form) return;
    var $ = function (name) { return doc.querySelector("[data-" + name + "]"); };
    var boxes = {
      pushes: { read: function (v) { return whole(v, 12); }, help: "Use a whole number from 1 to 12." },
      gap: { read: function (v) { return seconds(v, 600); }, help: "Use minutes from 0.1 to 600, with one decimal place at most." },
      length: { read: function (v) { return seconds(v, 360); } }, // the message comes from lengthProblem
      jobs: { read: function (v) { return whole(v, 256); }, help: "Use a whole number from 1 to 256." },
      times: { read: function (v) { return whole(v, 10000); }, help: "Use a whole number from 1 to 10,000." }
    };
    var STATE = { before: "", waiting: "Waiting", running: "Running", finished: "Finished", canceled: "Canceled", dropped: "Dropped" };
    var LABELS = { none: "No rule", wait: "Wait in line", cancel: "Cancel old runs" };
    var calm = root.matchMedia ? root.matchMedia("(prefers-reduced-motion: reduce)") : { matches: false };
    var now = null; // { all, job, moments, end }
    var time = 0, playing = false, frame = 0, timer = 0;

    function make(tag, text, className) {
      var node = doc.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    }
    function shape(parent, tag, attributes, text) {
      var node = doc.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.keys(attributes).forEach(function (k) { node.setAttribute(k, attributes[k]); });
      if (text !== undefined) node.textContent = text;
      parent.appendChild(node);
      return node;
    }

    function draw(mode) {
      var svg = $("lane-" + mode), runs = now.all[mode];
      var width = Math.max(260, Math.floor(svg.parentNode.clientWidth)), left = 54, right = 76, row = 26, top = 4;
      var bottom = top + runs.length * row, height = bottom + 24;
      var x = function (t) { return left + t / now.end * (width - left - right); };
      svg.textContent = "";
      svg.setAttribute("viewBox", "0 0 " + width + " " + height);
      svg.setAttribute("width", width);
      svg.setAttribute("height", height);
      var pattern = shape(shape(svg, "defs", {}), "pattern", { id: "stripes-" + mode, width: 6, height: 6, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
      shape(pattern, "line", { x1: 1, y1: 0, x2: 1, y2: 6, "class": "stripe" });
      var step = axisStep(now.end, Math.max(2, Math.floor((width - left - right) / 44)));
      for (var t = 0; t <= now.end; t += step) {
        shape(svg, "line", { x1: x(t), x2: x(t), y1: top, y2: bottom, "class": "grid" });
        shape(svg, "text", { x: x(t), y: bottom + 17, "text-anchor": "middle", "class": "tick" }, clock(t));
      }
      runs.forEach(function (r, i) {
        var y = top + i * row, middle = y + row / 2, state = stateAt(r, time);
        shape(svg, "text", { x: 0, y: middle + 5, "class": state === "before" ? "name later" : "name" }, "Run " + r.number);
        if (state === "before") return;
        var began = r.start === null ? r.end : r.start;
        var waited = Math.min(time, began), ran = Math.min(time, r.end);
        if (waited > r.pushed) shape(svg, "line", { x1: x(r.pushed), x2: x(waited), y1: middle, y2: middle, "class": "wait" });
        if (r.start !== null && ran > r.start) {
          shape(svg, "rect", { x: x(r.start), y: y + 5, width: Math.max(1.5, x(ran) - x(r.start)), height: row - 10, rx: 2,
            "class": state === "canceled" ? "bar stopped" : "bar", fill: state === "canceled" ? "url(#stripes-" + mode + ")" : "currentColor" });
        }
        shape(svg, "line", { x1: x(r.pushed), x2: x(r.pushed), y1: y + 3, y2: y + row - 3, "class": "push" });
        shape(svg, "text", { x: width, y: middle + 5, "text-anchor": "end", "class": "state" }, STATE[state]);
      });
      if (time < now.end) shape(svg, "line", { x1: x(time), x2: x(time), y1: 0, y2: bottom + 4, "class": "head" });
    }

    var said = "";
    function show() {
      MODES.forEach(function (m) {
        draw(m);
        var sum = bill(now.all[m], time, now.job);
        $("count-" + m).textContent = many(sum.minutes, "billed minute") + ", " + money(sum.mills);
      });
      $("clock").textContent = "Minute " + clock(time) + " of " + clock(now.end);
      var at = now.moments.filter(function (t) { return t <= time; }).pop();
      var pushed = now.all.none.filter(function (r) { return r.pushed === at; })[0];
      var words = "Minute " + clock(at) + (pushed ? ": push " + pushed.number + " arrives." : ":");
      if (words !== said) {
        said = words;
        $("event").textContent = words;
        var list = $("event-list");
        list.textContent = "";
        MODES.forEach(function (m) {
          var li = make("li");
          li.appendChild(make("strong", LABELS[m] + ": "));
          li.appendChild(doc.createTextNode(whatHappens(now.all[m], at)));
          list.appendChild(li);
        });
      }
      $("play").textContent = playing ? "Pause" : "Play";
      $("back").setAttribute("aria-disabled", String(time <= 0));
      $("next").setAttribute("aria-disabled", String(time >= now.end));
      $("last").setAttribute("aria-disabled", String(time >= now.end));
    }

    function pause() {
      playing = false;
      root.cancelAnimationFrame(frame);
      root.clearTimeout(timer);
      $("say").setAttribute("aria-live", "polite");
    }
    function go(t) { pause(); time = t; show(); }
    function forward() { return now.moments.filter(function (t) { return t > time; })[0]; }
    function play() {
      playing = true;
      $("say").setAttribute("aria-live", "off"); // too fast to read aloud; the step buttons speak
      if (time >= now.end) time = 0;
      show();
      var before = null, speed = now.end / 12000; // the whole clock in about 12 seconds
      function finish() { if (time >= now.end) { time = now.end; pause(); show(); return true; } return false; }
      function hop() { // less motion: move from event to event, with no sliding
        time = forward();
        show();
        if (!finish()) timer = root.setTimeout(hop, 1500);
      }
      function slide(stamp) {
        if (before !== null) time += Math.min(stamp - before, 100) * speed;
        before = stamp;
        if (finish()) return;
        show();
        frame = root.requestAnimationFrame(slide);
      }
      if (calm.matches) timer = root.setTimeout(hop, 1500);
      else frame = root.requestAnimationFrame(slide);
    }

    function row(body, head, cells, numeric) {
      var tr = make("tr"), th = make("th", head);
      th.setAttribute("scope", "row");
      tr.appendChild(th);
      cells.forEach(function (c) { tr.appendChild(make("td", c, numeric ? "num" : undefined)); });
      body.appendChild(tr);
    }

    function tables(t, times) {
      var body = $("totals");
      var each = function (f) { return MODES.map(function (m) { return f(t[m]); }); };
      body.textContent = "";
      row(body, "Runs that finish", each(function (s) { return commas(s.finished); }), true);
      row(body, "Canceled partway", each(function (s) { return commas(s.canceled); }), true);
      row(body, "Dropped while waiting", each(function (s) { return commas(s.dropped); }), true);
      row(body, "First result, at minute", each(function (s) { return clock(s.first); }), true);
      row(body, "Newest push done, at minute", each(function (s) { return clock(s.last); }), true);
      row(body, "Billed minutes", each(function (s) { return commas(s.minutes); }), true);
      row(body, "Cost, once", each(function (s) { return money(s.mills); }), true);
      row(body, "Cost, " + commas(times) + (times === 1 ? " time" : " times") + " a month", each(function (s) { return money(s.mills * times); }), true);
      body = $("each-run");
      body.textContent = "";
      now.all.none.forEach(function (r, i) {
        row(body, "Run " + r.number + ", pushed at " + clock(r.pushed), MODES.map(function (m) {
          var a = now.all[m][i], minutes = jobMinutes(a, Infinity, now.job.length, now.job.rule) * now.job.jobs;
          if (a.start === null) return "Waits, then dropped at " + clock(a.end) + ". 0 billed.";
          return (a.start > a.pushed ? "Waits, then runs " : "Runs ") + clock(a.start) + " to " + clock(a.end) + ", " + a.result + ". " + commas(minutes) + " billed.";
        }));
      });
    }

    function run() {
      pause();
      var v = {}, ok = true;
      var option = $("runner").options[$("runner").selectedIndex], limit = Number(option.getAttribute("data-limit")) || 360;
      Object.keys(boxes).forEach(function (name) {
        var input = $(name), error = $(name + "-error");
        v[name] = boxes[name].read(input.value);
        var wrong = name === "length" ? lengthProblem(v[name], limit) : v[name] === null ? boxes[name].help : "";
        var bad = Boolean(wrong);
        error.textContent = wrong;
        error.hidden = !bad;
        if (bad) { ok = false; input.setAttribute("aria-invalid", "true"); } else input.removeAttribute("aria-invalid");
      });
      $("results").hidden = !ok;
      $("more").hidden = true;
      if (!ok) { now = null; $("summary").textContent = "Fix the marked box to see the runs."; return; }
      var pushes = [], all = {}, t = {};
      for (var i = 0; i < v.pushes; i++) pushes.push(i * v.gap);
      var job = { length: v.length, jobs: v.jobs, rule: $("rule").value, mills: Number(option.getAttribute("data-mills")) };
      MODES.forEach(function (m) { all[m] = simulate(pushes, v.length, m); t[m] = totals(all[m], job); });
      var list = moments(all);
      now = { all: all, job: job, moments: list, end: list[list.length - 1] };
      time = now.end; // open on the finished picture, and let Play go back to the start
      said = "";
      var words = verdict(t, v.times);
      $("summary").textContent = words.main;
      $("more").textContent = words.more;
      $("more").hidden = !words.more;
      tables(t, v.times);
      show();
    }

    function copy(button) {
      var code = doc.getElementById(button.getAttribute("data-copy")), label = button.getAttribute("data-label") || button.textContent;
      button.setAttribute("data-label", label);
      function done(text, note) {
        button.textContent = text;
        $("copied").textContent = note;
        root.clearTimeout(button.copyTimer);
        button.copyTimer = root.setTimeout(function () { button.textContent = label; $("copied").textContent = ""; }, 4000);
      }
      function byHand() {
        var range = doc.createRange(), selection = root.getSelection();
        range.selectNodeContents(code);
        selection.removeAllRanges();
        selection.addRange(range);
        done("Text selected", "The browser did not allow copying. The text is selected, so copy it by hand.");
      }
      if (!root.navigator.clipboard) return byHand();
      root.navigator.clipboard.writeText(code.textContent + "\n").then(function () { done("Copied", "Copied."); }, byHand);
    }

    var wait;
    form.addEventListener("input", function () { root.clearTimeout(wait); wait = root.setTimeout(run, 350); });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); root.clearTimeout(wait); run(); });
    $("play").addEventListener("click", function () { if (playing) go(time); else play(); });
    $("back").addEventListener("click", function () { if (time > 0) go(now.moments.filter(function (t) { return t < time; }).pop()); });
    $("next").addEventListener("click", function () { if (time < now.end) go(forward()); });
    $("last").addEventListener("click", function () { if (time < now.end) go(now.end); });
    [].forEach.call(doc.querySelectorAll("[data-copy]"), function (b) {
      b.hidden = false;
      b.addEventListener("click", function () { copy(b); });
    });
    root.addEventListener("resize", function () { if (now) show(); });
    run(); // the browser may have kept numbers from an earlier visit
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { MODES: MODES, simulate: simulate, stateAt: stateAt, jobMinutes: jobMinutes, bill: bill, totals: totals, moments: moments, whatHappens: whatHappens, money: money, clock: clock, seconds: seconds, whole: whole, lengthProblem: lengthProblem, verdict: verdict, axisStep: axisStep };
  } else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
