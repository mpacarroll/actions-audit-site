// The cost estimator on /calculator/ (hq#2622). Everything happens in the page: nothing is
// sent or stored. Prices are in tenths of a cent, from data attributes on the page.
(function (root) {
  "use strict";
  var MAX = 100000000;

  // null when it is not a number. A comma may only stand between groups of three digits,
  // so 1,5 is refused and never read as 15.
  function minutes(text) {
    var clean = String(text).trim();
    if (clean === "") return 0;
    if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(clean)) clean = clean.replace(/,/g, "");
    if (!/^(\d+(\.\d+)?|\.\d+)$/.test(clean)) return null;
    return Math.ceil(Number(clean)); // a part minute is billed as a whole one
  }

  // Why there is no estimate, or "". rows: [{ minutes, larger }]
  function problem(rows, plan, planName) {
    if (rows.some(function (r) { return r.minutes === null; })) return "Use whole numbers for minutes, such as 3000 or 3,000.";
    if (rows.some(function (r) { return r.minutes > MAX; })) return "This page counts up to 100,000,000 minutes for one runner. Enter a smaller number.";
    if (/^(free|pro)$/.test(plan) && rows.some(function (r) { return r.larger && r.minutes > 0; })) {
      return "Larger runners need GitHub Team or Enterprise Cloud, so " + planName + " has no bill for them. Change the plan, or empty the larger runner boxes.";
    }
    return "";
  }

  // rows: [{ label, mills, minutes }], included: dollars a month
  function estimate(rows, included) {
    var used = rows.filter(function (r) { return r.minutes > 0; }).map(function (r) {
      return { label: r.label, minutes: r.minutes, mills: r.minutes * r.mills };
    }).sort(function (a, b) { return b.mills - a.mills; });
    var total = used.reduce(function (sum, r) { return sum + r.mills; }, 0);
    used.forEach(function (r) { r.share = total ? Math.round(r.mills / total * 100) : 0; });
    return { rows: used, total: total, included: Math.min(total, included * 1000), extra: Math.max(0, total - included * 1000) };
  }

  function money(mills) {
    var cents = String(Math.round(mills / 10));
    while (cents.length < 3) cents = "0" + cents;
    return "$" + cents.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + cents.slice(-2);
  }

  function summary(e) {
    if (!e.total) return "Enter the minutes for at least one runner.";
    var top = e.rows[0];
    return "About " + money(e.extra) + " a month on top of your plan. The biggest line is " + top.label + ", " + top.share + "% of the cost.";
  }

  function start(doc) {
    var form = doc.querySelector("[data-estimator]");
    if (!form) return;
    var plan = form.querySelector("[data-plan]");
    var inputs = [].slice.call(form.querySelectorAll("[data-mills]"));
    var set = function (name, text) { doc.querySelector("[" + name + "]").textContent = text; };
    // The message sits under the form, so a marked box points to it as well as to its own price.
    var line = doc.querySelector("[data-summary]"), timer;
    [plan].concat(inputs).forEach(function (el) { el.hint = el.getAttribute("aria-describedby") || ""; });
    function mark(el, bad) {
      if (bad) el.setAttribute("aria-invalid", "true"); else el.removeAttribute("aria-invalid");
      var ids = (el.hint + (bad ? " " + line.id : "")).trim();
      if (ids) el.setAttribute("aria-describedby", ids); else el.removeAttribute("aria-describedby");
    }
    // A screen reader reads this line out, so it waits for a pause and says each result once.
    function say(text) {
      clearTimeout(timer);
      timer = setTimeout(function () { if (line.textContent !== text) line.textContent = text; }, 500);
    }
    function run() {
      var option = plan.options[plan.selectedIndex];
      var rows = inputs.map(function (el) {
        return { label: el.getAttribute("data-label"), mills: Number(el.getAttribute("data-mills")), minutes: minutes(el.value), larger: el.hasAttribute("data-larger") };
      });
      var wrong = problem(rows, plan.value, option.textContent.split(",")[0]);
      var typo = false;
      rows.forEach(function (r, i) {
        var bad = r.minutes === null || r.minutes > MAX;
        mark(inputs[i], bad);
        if (bad) typo = true;
        // Never leave the box to fix inside a closed section.
        if (wrong && r.larger && (bad || r.minutes > 0)) inputs[i].closest("details").open = true;
      });
      mark(plan, wrong && !typo);
      var body = doc.querySelector("[data-rows]");
      body.textContent = "";
      if (wrong) {
        say(wrong);
        ["data-total", "data-covered", "data-extra"].forEach(function (k) { set(k, "-"); });
        return;
      }
      var e = estimate(rows, Number(option.getAttribute("data-included")));
      say(summary(e));
      set("data-total", money(e.total));
      set("data-covered", money(e.included));
      set("data-extra", money(e.extra));
      e.rows.forEach(function (r) {
        var tr = doc.createElement("tr");
        [r.label, r.minutes.toLocaleString("en-US"), money(r.mills), r.share + "%"].forEach(function (text, i) {
          var cell = doc.createElement(i ? "td" : "th");
          if (i) cell.className = "num"; else cell.setAttribute("scope", "row");
          cell.textContent = text;
          tr.appendChild(cell);
        });
        body.appendChild(tr);
      });
    }
    form.addEventListener("input", run);
    form.addEventListener("submit", function (ev) { ev.preventDefault(); });
    form.querySelector("[data-clear]").addEventListener("click", function () {
      inputs.forEach(function (el) { el.value = ""; });
      run();
      inputs[0].focus();
    });
    run(); // the browser may have kept numbers from an earlier visit
  }

  if (typeof module === "object" && module.exports) module.exports = { minutes: minutes, problem: problem, estimate: estimate, money: money, summary: summary };
  else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
