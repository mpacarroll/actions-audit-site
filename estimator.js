// The cost estimator on /calculator/ (hq#2622). Everything happens in the page: nothing is
// sent or stored. Prices are in tenths of a cent, from data attributes on the page.
(function (root) {
  "use strict";
  var MAX = 100000000;

  function minutes(text) {
    var clean = String(text).replace(/[,\s]/g, "");
    if (clean === "") return 0;
    if (!/^\d+(\.\d+)?$/.test(clean)) return null;
    var n = Math.ceil(Number(clean)); // a part minute is billed as a whole one
    return n > MAX ? null : n;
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
    function run() {
      var bad = false;
      var rows = inputs.map(function (el) {
        var n = minutes(el.value);
        if (n === null) { bad = true; el.setAttribute("aria-invalid", "true"); } else el.removeAttribute("aria-invalid");
        return { label: el.getAttribute("data-label"), mills: Number(el.getAttribute("data-mills")), minutes: n || 0 };
      });
      var body = doc.querySelector("[data-rows]");
      body.textContent = "";
      if (bad) {
        set("data-summary", "Use whole numbers for minutes, such as 3000.");
        ["data-total", "data-covered", "data-extra"].forEach(function (k) { set(k, "-"); });
        return;
      }
      var e = estimate(rows, Number(plan.options[plan.selectedIndex].getAttribute("data-included")));
      set("data-summary", summary(e));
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

  if (typeof module === "object" && module.exports) module.exports = { minutes: minutes, estimate: estimate, money: money, summary: summary };
  else if (root.document) {
    if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", function () { start(root.document); });
    else start(root.document);
  }
})(typeof window === "object" ? window : globalThis);
