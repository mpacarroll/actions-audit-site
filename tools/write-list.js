// Writes the list on the Free tools page from list.json (hq#2872).
// Run it from the top of the repository each time a tool is added or removed:
//   node tools/write-list.js
// It links only the tools whose page is in this checkout. It changes nothing outside
// the two marker comments in tools/index.html.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const START = "<!-- tools:start (written by tools/write-list.js, do not edit by hand) -->";
const END = "<!-- tools:end -->";

const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function readList(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "tools/list.json"), "utf8"));
}

function onSite(root, tool) {
  return fs.existsSync(path.join(root, tool.path, "index.html"));
}

// Tools in the list whose page is not here yet.
function waiting(root, list) {
  return list.groups.flatMap((group) => group.tools).filter((tool) => !onSite(root, tool)).map((tool) => tool.path);
}

// Pages under tools/ that nobody has put in the list.
function unlisted(root, list) {
  const known = new Set(list.groups.flatMap((group) => group.tools).map((tool) => tool.path));
  return fs.readdirSync(path.join(root, "tools"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => "tools/" + entry.name)
    .filter((folder) => onSite(root, { path: folder }) && !known.has(folder));
}

function render(root, list) {
  const link = (tool, text) => `<a href="${list.base}${tool.path}/">${escape(text)}</a>`;
  const start = list.start.filter((tool) => onSite(root, tool));
  if (!start.length) throw new Error("No tool to start with: none of the start pages in tools/list.json exists.");
  const lines = ['<h2 id="start">Start here</h2>', '<ul class="cards">'];
  for (const tool of start) {
    lines.push(`  <li><h3>${escape(tool.when)}</h3><p>Use the ${link(tool, tool.use)}. ${escape(tool.why)}</p></li>`);
  }
  lines.push("</ul>");
  for (const group of list.groups) {
    const tools = group.tools.filter((tool) => onSite(root, tool));
    if (!tools.length) continue;
    lines.push(`<h2 id="${group.id}">${escape(group.title)}</h2>`, '<ul class="guide-list">');
    for (const tool of tools) {
      lines.push(`  <li>${link(tool, tool.name)}<br><span class="small">${escape(tool.line)}</span></li>`);
    }
    lines.push("</ul>");
  }
  return lines.map((line) => "    " + line).join("\n");
}

// The whole page, with the text between the markers replaced.
function build(root) {
  const list = readList(root);
  const extra = unlisted(root, list);
  if (extra.length) throw new Error("Add these to tools/list.json first: " + extra.join(", "));
  const page = fs.readFileSync(path.join(root, "tools/index.html"), "utf8");
  const from = page.indexOf(START);
  const to = page.indexOf(END);
  if (from < 0 || to < from) throw new Error("tools/index.html has lost its marker comments. Put these two back around the list:\n" + START + "\n" + END);
  return page.slice(0, from + START.length) + "\n" + render(root, list) + "\n    " + page.slice(to);
}

module.exports = { START, END, readList, waiting, unlisted, build };

if (require.main === module) {
  const root = path.join(__dirname, "..");
  try {
    fs.writeFileSync(path.join(root, "tools/index.html"), build(root));
    console.log("Wrote tools/index.html.");
    const missing = waiting(root, readList(root));
    if (missing.length) console.log("Left out, because the page is not here: " + missing.join(", "));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
