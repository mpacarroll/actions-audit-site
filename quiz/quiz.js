// The cost quiz (hq#2837). The ten pairs, answers and sums are plain HTML in index.html,
// so the page reads fine without this file. This deals them one at a time and keeps score.
// It makes no request and stores nothing.
(function (root) {
  "use strict";

  var PAGE = "https://mpacarroll.github.io/actions-audit-site/quiz/";
  var CHOICES = [["a", "A costs more"], ["tie", "It is a tie"], ["b", "B costs more"]];

  function points(marks) {
    return marks.reduce(function (n, ok) { return n + (ok ? 1 : 0); }, 0);
  }

  // Filled for right, empty for wrong. It never says which side was dearer.
  function resultText(marks) {
    var squares = marks.map(function (ok) { return ok ? "\u25A0" : "\u25A1"; }).join(" ");
    return "Which GitHub workflow costs more? I got " + points(marks) + " of " + marks.length + ".\n" + squares;
  }

  function shareText(marks) {
    return resultText(marks) + "\n" + PAGE;
  }

  function comment(right, total) {
    if (right === total) return "All of them. You have clearly read a bill before.";
    if (right >= total * 0.7) return "Very good. Most of the traps missed you.";
    if (right >= total * 0.4) return "A fair score. The pairs were picked to be misleading, and so are real bills.";
    return "The pairs were picked to be misleading. The ones that got you are listed below, with a page on each.";
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { PAGE: PAGE, points: points, resultText: resultText, shareText: shareText, comment: comment };
    return;
  }

  var doc = root.document;
  var cards = [];
  var marks = [];
  var current = 0;

  // Loaded in the head, so the class is there before the pairs are painted.
  doc.documentElement.classList.add("duel-js");

  function byId(id) { return doc.getElementById("duel-" + id); }

  function el(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(text, className, action) {
    var node = el("button", className, text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  }

  // Replaces a pair's "Show the answer" with three buttons and an answer that waits.
  function setUp(section, i) {
    var details = section.querySelector("details");
    var card = {
      section: section,
      answer: section.getAttribute("data-dearer"),
      name: section.querySelector(".duel-name"),
      why: section.querySelector(".duel-why"),
      verdict: section.querySelector(".duel-verdict"),
      ask: el("div")
    };
    var question = el("p", "duel-ask", "Which one costs more in a month?");
    var group = el("div", "duel-choices");
    question.id = "duel-ask-" + i;
    group.setAttribute("role", "group");
    group.setAttribute("aria-labelledby", question.id);
    CHOICES.forEach(function (c) {
      group.appendChild(button(c[1], "button button-quiet", function () { answer(c[0]); }));
    });
    card.ask.appendChild(question);
    card.ask.appendChild(group);
    card.fact = card.verdict.textContent;
    card.name.tabIndex = -1;
    card.verdict.tabIndex = -1;
    section.replaceChild(card.ask, details);
    section.appendChild(card.why);
    return card;
  }

  function drawBar() {
    var squares = byId("squares");
    byId("bar").hidden = current >= cards.length;
    byId("count").textContent = "Pair " + Math.min(current + 1, cards.length) + " of " + cards.length + ". Score " + points(marks) + ".";
    squares.textContent = "";
    cards.forEach(function (card, i) {
      var state = i < marks.length ? (marks[i] ? " duel-right" : " duel-wrong") : i === current ? " duel-now" : "";
      squares.appendChild(el("span", "duel-square" + state));
    });
  }

  function answer(choice) {
    var card = cards[current];
    if (marks.length > current) return;
    var ok = card.answer === choice;
    marks.push(ok);
    card.verdict.textContent = (ok ? "Right. " : "Not this time. ") + card.fact;
    card.ask.hidden = true;
    card.why.hidden = false;
    drawBar();
    card.verdict.focus({ preventScroll: true });
    card.why.scrollIntoView({ block: "nearest" });
  }

  function show(i, quietly) {
    current = i;
    cards.forEach(function (card, n) {
      card.section.hidden = n !== i;
      card.ask.hidden = false;
      card.why.hidden = true;
    });
    byId("end").hidden = i < cards.length;
    drawBar();
    if (i === cards.length) finish();
    if (quietly) return;
    (i < cards.length ? cards[i].name : byId("score")).focus({ preventScroll: true });
    byId("game").scrollIntoView();
  }

  function finish() {
    var list = byId("missed-list");
    byId("result").hidden = false;
    byId("score").textContent = points(marks) + " of " + cards.length;
    byId("comment").textContent = comment(points(marks), cards.length);
    byId("missed").hidden = points(marks) === cards.length;
    byId("status").textContent = "";
    byId("share-text").value = shareText(marks);
    list.textContent = "";
    cards.forEach(function (card, i) {
      if (marks[i]) return;
      var item = el("li");
      item.appendChild(el("strong", "", card.name.textContent));
      item.appendChild(doc.createTextNode(". " + card.fact + " "));
      item.appendChild(card.why.querySelector(".duel-guide a").cloneNode(true));
      list.appendChild(item);
    });
  }

  function say(text) { byId("status").textContent = text; }

  // For browsers with no clipboard permission: select the text, and try the older way.
  function copyBySelecting() {
    var box = byId("share-text");
    var done = false;
    box.focus();
    box.select();
    try { done = doc.execCommand("copy"); } catch (e) { done = false; }
    if (done) byId("copy").focus();
    say(done ? "Copied." : "Your browser blocked the copy. The text is selected, so you can copy it yourself.");
  }

  function copy() {
    var clipboard = root.navigator.clipboard;
    say("");
    if (!clipboard || !clipboard.writeText) return copyBySelecting();
    clipboard.writeText(byId("share-text").value).then(function () { say("Copied."); }, copyBySelecting);
  }

  function share() {
    say("");
    root.navigator.share({ text: resultText(marks), url: PAGE }).catch(function (e) {
      if (!e || e.name !== "AbortError") say("Sharing did not work here. Use Copy result.");
    });
  }

  function begin() {
    cards = [].slice.call(doc.querySelectorAll(".duel-card")).map(setUp);
    cards.forEach(function (card, i) {
      var last = i + 1 === cards.length;
      card.why.appendChild(button(last ? "See your score" : "Next pair", "button", function () { show(i + 1); }));
    });
    byId("copy").addEventListener("click", copy);
    byId("again").addEventListener("click", function () { marks = []; show(0); });
    if (typeof root.navigator.share === "function") {
      byId("share").hidden = false;
      byId("share").addEventListener("click", share);
    }
    show(0, true);
    byId("game").classList.add("duel-ready");
  }

  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", begin);
  else begin();
})(typeof window === "object" ? window : globalThis);
