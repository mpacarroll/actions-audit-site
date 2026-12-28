// The page half of /tools/workflow-checker/ (hq#2732). The file stays in this page: nothing
// is sent or stored. The rules are in workflow-rules.js and the YAML parser in js-yaml.js.
(function (doc) {
  "use strict";
  function draw(node) {
    if (typeof node === "string") {
      var part = doc.createDocumentFragment();
      node.split(/(`[^`]+`)/).forEach(function (s) {
        if (/^`[^`]+`$/.test(s)) { var c = doc.createElement("code"); c.textContent = s.slice(1, -1); part.appendChild(c); }
        else if (s) part.appendChild(doc.createTextNode(s));
      });
      return part;
    }
    if (!Array.isArray(node)) return doc.createTextNode(node.raw);
    var el = doc.createElement(node[0]);
    Object.keys(node[1]).forEach(function (k) { el.setAttribute(k, node[1][k]); });
    node.slice(2).forEach(function (child) { el.appendChild(draw(child)); });
    return el;
  }

  function start() {
    var form = doc.querySelector("[data-checker]");
    if (!form || !window.WorkflowRules || !window.jsyaml) return;
    var rules = window.WorkflowRules;
    var box = form.querySelector("textarea");
    var picker = form.querySelector("input[type=file]");
    var out = doc.querySelector("[data-findings]");
    var status = doc.querySelector("[data-summary]");
    // The site is served from a folder, and the home link knows which one.
    var base = doc.querySelector(".brand").getAttribute("href");
    var timer, latest = 0;

    function show(files) {
      clearTimeout(timer);
      var checked = files.map(function (f) { return { name: f.name, result: rules.check(f.text, window.jsyaml) }; });
      status.textContent = rules.summary(checked);
      out.textContent = "";
      rules.view(checked, base).forEach(function (n) { out.appendChild(draw(n)); });
    }
    function pasted() { latest += 1; picker.value = ""; show([{ name: "Your file", text: box.value }]); }
    function jump() {
      var h = doc.getElementById("result");
      h.focus({ preventScroll: true });
      h.scrollIntoView();
    }
    function read(list) {
      var files = [].slice.call(list, 0, 50);
      if (!files.length) return;
      var turn = latest += 1;
      Promise.all(files.map(function (f) {
        return f.size > 2000000 ? { name: f.name, text: " ".repeat(500001) + "." } : f.text().then(function (t) { return { name: f.name, text: t }; });
      })).then(function (all) {
        if (turn !== latest) return; // something newer was pasted or chosen
        box.value = all.length === 1 && all[0].text.length <= 500000 ? all[0].text : "";
        show(all);
        jump();
      }, function () { if (turn === latest) { out.textContent = ""; status.textContent = "Your browser could not open that file, so there is no result. Try pasting it instead."; } });
    }

    box.addEventListener("input", function () { clearTimeout(timer); timer = setTimeout(pasted, 400); });
    form.addEventListener("submit", function (ev) { ev.preventDefault(); if (box.value || !picker.files.length) pasted(); jump(); });
    form.querySelector("[data-clear]").addEventListener("click", function () { box.value = ""; pasted(); box.focus(); });
    picker.addEventListener("change", function () { read(picker.files); });
    form.addEventListener("dragover", function (ev) { ev.preventDefault(); form.classList.add("over"); });
    form.addEventListener("dragleave", function () { form.classList.remove("over"); });
    form.addEventListener("drop", function (ev) {
      form.classList.remove("over");
      if (!ev.dataTransfer.files.length) return; // dropped text lands in the box as usual
      ev.preventDefault();
      picker.value = "";
      read(ev.dataTransfer.files);
    });
    pasted(); // the browser may have kept text from an earlier visit
  }
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start);
  else start();
})(document);
