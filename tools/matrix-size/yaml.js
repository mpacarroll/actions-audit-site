// The YAML reader for /tools/matrix-size/ (hq#2894). It reads the part of YAML that
// workflow files use, and stops with a line number and a reason at anything else.
//
// Read: block mappings and lists (also a list at its key's own indent), flow lists and
// mappings, also over several lines, comments, plain, 'single' and "double" quoted text and
// keys, block text (| and >), anchors and aliases.
// Refused: tabs as indentation, merge keys (<<), tags (!), "? " keys, a second document,
// a key used twice, and an alias whose anchor is not in the text.
//
// A node is { t: "map", entries: [{ key, line, node }] }, { t: "seq", items: [node] } or
// { t: "str", v, plain, block }. Every node has the line it starts on and its size.
(function (root) {
  "use strict";
  var MAX_TEXT = 500 * 1024; // GitHub's limit for a workflow file
  var MAX_SIZE = 100000;     // nodes, counting an alias as a full copy
  var MAX_DEPTH = 60;

  function problem(line, text) {
    var e = new Error("Line " + (line + 1) + ": " + text);
    e.name = "YamlProblem";
    return e;
  }

  var ESCAPES = { "0": "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", "\"": "\"", "/": "/", "\\": "\\", N: "\x85", _: "\xa0", L: "\u2028", P: "\u2029" };

  function parse(text) {
    text = String(text).replace(/^\ufeff/, "");
    if (text.length > MAX_TEXT) throw problem(0, "This is over 500 KB, which is more than GitHub allows for a workflow file.");
    var lines = text.split(/\r\n|\r|\n/);
    var i = 0; // the line being read
    var depth = 0;
    var anchors = new Map();

    function sized(node) {
      var parts = node.t === "map" ? node.entries.map(function (e) { return e.node; }) : node.items || [];
      node.size = parts.reduce(function (sum, n) { return sum + n.size; }, 1);
      if (node.size > MAX_SIZE) throw problem(node.line, "This file is too large to read here.");
      return node;
    }
    function str(v, line, plain, block) { return { t: "str", v: v, line: line, plain: Boolean(plain), block: Boolean(block), size: 1 }; }
    function deeper(line) { if (++depth > MAX_DEPTH) throw problem(line, "This is nested too deeply to read here."); }

    function indentOf(n) { return /^ */.exec(lines[n])[0].length; }
    // Moves to the next line with content. Returns its indent, or -1 at the end.
    function next() {
      while (i < lines.length) {
        if (/^\s*(#|$)/.test(lines[i])) { i++; continue; }
        if (/^ *\t/.test(lines[i])) throw problem(i, "A tab is used to indent this line. YAML allows only spaces there. Replace the tab with spaces.");
        if (/^\.\.\.(\s|$)/.test(lines[i]) || /^---(\s|$)/.test(lines[i])) throw problem(i, "A second YAML document starts here. Paste one workflow at a time.");
        return indentOf(i);
      }
      return -1;
    }

    // Where the key ends, if this text starts with "key:". Otherwise null.
    function keyAt(s, line) {
      var m = /^"(?:[^"\\]|\\.)*"(?=\s*:(\s|$))/.exec(s) || /^'(?:[^']|'')*'(?=\s*:(\s|$))/.exec(s);
      if (m) {
        var colon = s.indexOf(":", m[0].length);
        var at = { l: 0, c: 1, lines: [s], line: line };
        return { key: s.charAt(0) === "\"" ? double(at) : single(at), end: colon + 1 };
      }
      if (/^\?(\s|$)/.test(s)) throw problem(line, "A key that starts with \"?\" is not read here. Write it as \"key: value\".");
      if (!/^([^\s\-?:,\[\]{}#&*!|>'"%@`]|[\-?:](?=\S))/.test(s)) return null;
      m = /:(?=\s|$)/.exec(s);
      var note = /\s#/.exec(s);
      if (!m || (note && note.index < m.index)) return null;
      return { key: s.slice(0, m.index).trim(), end: m.index + 1 };
    }

    // The node that starts on the current line.
    function block(parent) {
      var ind = indentOf(i);
      var s = lines[i].slice(ind);
      deeper(i);
      var node = /^-(\s|$)/.test(s) ? list(ind) : keyAt(s, i) ? mapping(ind) : value(ind, parent);
      depth--;
      return node;
    }

    function list(ind) {
      var node = { t: "seq", items: [], line: i };
      for (;;) {
        var at = next();
        if (at < ind || (at === ind && !/^-(\s|$)/.test(lines[i].slice(ind)))) break;
        if (at > ind) throw misaligned();
        // "- x" is read as x on a line of its own, indented to where x starts.
        var rest = lines[i].slice(ind + 1);
        if (/^\s*(#|$)/.test(rest)) {
          var line = i++;
          var child = next();
          node.items.push(child > ind ? block(ind) : str("", line, true));
        } else {
          if (/^ *\t/.test(rest)) throw problem(i, "There is a tab after the dash. Use a space.");
          lines[i] = new Array(ind + 2).join(" ") + rest;
          node.items.push(block(ind));
        }
      }
      return sized(node);
    }

    function mapping(ind) {
      var node = { t: "map", entries: [], line: i };
      var seen = new Set();
      for (;;) {
        var at = next();
        if (at < ind) break;
        if (at > ind) throw misaligned();
        var s = lines[i].slice(ind);
        if (/^-(\s|$)/.test(s)) throw problem(i, "A list item starts here, where a \"key: value\" line was expected. Check the spaces at the start of the line.");
        var k = keyAt(s, i);
        if (!k) throw problem(i, "Expected \"key: value\" here. Check for a missing colon, a missing space after the colon, or wrong spaces at the start of the line.");
        if (k.key === "<<") throw problem(i, "The merge key << is not read here, and GitHub's documentation of anchors does not describe it. Write the shared lines out in full.");
        if (seen.has(k.key)) throw problem(i, "The key \"" + k.key + "\" is used twice in the same place. Keep one of them.");
        seen.add(k.key);
        var entry = { key: k.key, line: i };
        entry.node = value(ind + k.end, ind, true);
        node.entries.push(entry);
      }
      return sized(node);
    }

    function misaligned() {
      return problem(i, "The spaces at the start of this line do not line up with the lines above it. If you copied from the middle of a line, copy again from the very start of the first line, spaces included.");
    }

    // The value that starts at column c of the current line and belongs to something
    // indented by parent. afterKey: a list may then sit at the parent's own indent.
    function value(c, parent, afterKey) {
      var line = i;
      var s = lines[i].slice(c);
      var skip = /^\s*/.exec(s)[0].length;
      c += skip;
      s = s.slice(skip);
      var m;
      if (s.charAt(0) === "&") {
        m = /^&([^\s,\[\]{}]+)(?=\s|$)/.exec(s);
        if (!m) throw problem(i, "This anchor has no name.");
        var node = value(c + m[0].length, parent, afterKey);
        anchors.set(m[1], node);
        return node;
      }
      if (s === "" || (s.charAt(0) === "#" && (skip || c === 0))) {
        i++;
        var at = next();
        if (at > parent || (afterKey && at === parent && /^-(\s|$)/.test(lines[i].slice(at)))) return block(parent);
        return str("", line, true);
      }
      if (s.charAt(0) === "*") {
        m = /^\*([^\s,\[\]{}]+)\s*(\s#.*)?$/.exec(s);
        if (!m) throw problem(i, "This alias cannot be read. Write it alone, as in *name.");
        i++;
        return alias(m[1], line);
      }
      if (s.charAt(0) === "|" || s.charAt(0) === ">") return blockText(s, parent);
      if (/^["'\[{]/.test(s)) {
        var pos = { l: i, c: c, lines: lines, line: 0 };
        var got = flow(pos);
        if (!/^\s*$|^\s+#/.test(lines[pos.l].slice(pos.c))) {
          throw problem(pos.l, "There is more text after the closing " + (s.charAt(0) === "[" ? "bracket" : s.charAt(0) === "{" ? "brace" : "quote") + ". Put quotes around the whole value.");
        }
        i = pos.l + 1;
        return got;
      }
      startOk(s, i, false);
      return plainText(s, parent, line);
    }

    function alias(name, line) {
      if (!anchors.has(name)) throw problem(line, "*" + name + " points to an anchor, &" + name + ", that is not above it in what you pasted. Paste the whole file, or write the value out.");
      return anchors.get(name);
    }

    function startOk(s, line, inFlow) {
      if (s.charAt(0) === "!") throw problem(line, "YAML tags, which start with \"!\", are not read here.");
      if (/^[%@`|>,\]}#]/.test(s) || /^[-?:](\s|$)/.test(s) || (inFlow && /^[-?:][,\[\]{}]/.test(s))) throw problem(line, "A value cannot start with \"" + s.charAt(0) + "\" here. Put quotes around it.");
    }

    function plainText(s, parent, line) {
      var parts = [];
      for (;;) {
        var note = /\s#/.exec(s);
        var part = (note ? s.slice(0, note.index) : s).trim();
        if (/:(\s|$)/.test(part)) throw problem(i, "There is a second \": \" in this value. Put quotes around the value, or check the spaces at the start of the line.");
        parts.push(part);
        i++;
        if (note) break;
        var blanks = 0;
        while (i + blanks < lines.length && /^\s*$/.test(lines[i + blanks])) blanks++;
        var n = i + blanks;
        if (n >= lines.length || indentOf(n) <= parent || /^\s*#/.test(lines[n])) break;
        if (/^ *\t/.test(lines[n])) { i = n; next(); }
        for (var b = 0; b < blanks; b++) parts.push("\n");
        i = n;
        s = lines[i].trim();
      }
      return str(fold(parts), line, true);
    }

    // Lines joined the YAML way: one break is a space, an empty line is a line break.
    function fold(parts) {
      return parts.reduce(function (all, p) {
        return p === "\n" ? all + "\n" : all + (all === "" || all.charAt(all.length - 1) === "\n" ? "" : " ") + p;
      }, "");
    }

    function blockText(s, parent) {
      var line = i;
      if (!/^[|>]([+-]?[1-9]?|[1-9][+-])\s*(\s#.*)?$/.test(s)) throw problem(i, "Text cannot start with \"" + s.charAt(0) + "\" unless the rest of the line is empty. Put quotes around it.");
      var out = [];
      i++;
      var ind = /[1-9]/.test(s.slice(0, 3)) ? parent + 1 : 0;
      while (i < lines.length && (/^ *$/.test(lines[i]) || indentOf(i) > parent)) {
        if (!/^ *$/.test(lines[i])) {
          ind = ind || indentOf(i);
          if (indentOf(i) < ind) throw problem(i, "This line starts further left than the text above it. Line it up with the rest of the text.");
        }
        out.push(lines[i++].trim());
      }
      return str(out.join(s.charAt(0) === ">" ? " " : "\n").trim(), line, false, true);
    }

    // Flow style: [a, b], {a: b} and quoted text, from pos, which moves along.
    function flow(pos) {
      var line = pos.l + pos.line;
      var ch = pos.lines[pos.l].charAt(pos.c);
      if (ch === "\"" || ch === "'") { pos.c++; return str(ch === "\"" ? double(pos) : single(pos), line); }
      deeper(line);
      var node = ch === "[" ? { t: "seq", items: [], line: line } : { t: "map", entries: [], line: line };
      var close = ch === "[" ? "]" : "}";
      var seen = new Set();
      pos.c++;
      for (;;) {
        gap(pos, line, close);
        if (peek(pos) === close) { pos.c++; break; }
        if (ch === "[") {
          node.items.push(flowValue(pos));
          gap(pos, line, close);
          if (peek(pos) === ":") throw problem(pos.l, "A \"key: value\" pair inside [ ] needs braces around it, as in [{key: value}].");
        } else {
          var at = pos.l;
          var key = flowValue(pos);
          gap(pos, line, close);
          if (key.t !== "str") throw problem(at, "A list or mapping cannot be a key here.");
          if (key.v === "<<") throw problem(at, "The merge key << is not read here.");
          if (peek(pos) !== ":") throw problem(at, "Inside { } every entry needs \"key: value\".");
          if (seen.has(key.v)) throw problem(at, "The key \"" + key.v + "\" is used twice in the same place. Keep one of them.");
          seen.add(key.v);
          pos.c++;
          gap(pos, line, close);
          var empty = peek(pos) === "," || peek(pos) === close;
          node.entries.push({ key: key.v, line: at, node: empty ? str("", at, true) : flowValue(pos) });
          gap(pos, line, close);
        }
        if (peek(pos) === ",") pos.c++;
        else if (peek(pos) !== close) throw problem(pos.l, "Expected a comma or " + close + " here.");
      }
      depth--;
      return sized(node);
    }
    function peek(pos) { return pos.lines[pos.l].charAt(pos.c); }
    function gap(pos, line, close) {
      for (;;) {
        var s = pos.lines[pos.l].slice(pos.c);
        var ws = /^\s*/.exec(s)[0].length;
        if (ws < s.length && !(s.charAt(ws) === "#" && (ws || pos.c === 0))) { pos.c += ws; return; }
        if (pos.l + 1 >= pos.lines.length) throw problem(line, "This is never closed. A " + close + " is missing.");
        pos.l++;
        pos.c = 0;
      }
    }
    function flowValue(pos) {
      var s = pos.lines[pos.l].slice(pos.c);
      var m;
      if (/^["'\[{]/.test(s)) return flow(pos);
      if ((m = /^\*([^\s,\[\]{}]+)/.exec(s))) { pos.c += m[0].length; return alias(m[1], pos.l); }
      if (s.charAt(0) === "&") throw problem(pos.l, "An anchor inside [ ] or { } is not read here. Write the list with one item on each line.");
      if (/^\$\{\{/.test(s)) throw problem(pos.l, "An expression inside [ ] or { } needs quotes around it, as in \"${{ ... }}\".");
      startOk(s, pos.l, true);
      m = /^(?:[^,\[\]{}:\s]|:(?![\s,\[\]{}]|$)|\s+(?![\s#]|$))*/.exec(s)[0];
      if (!m) throw problem(pos.l, "A value is missing here. Check for an extra comma.");
      var out = str(m.trim(), pos.l, true);
      pos.c += m.length;
      if (/^\s*$/.test(pos.lines[pos.l].slice(pos.c)) && pos.l + 1 < pos.lines.length && !/^\s*([,\]}#]|$)/.test(pos.lines[pos.l + 1])) {
        throw problem(pos.l + 1, "A comma is missing before this line, or the text runs over two lines. Put quotes around text that does.");
      }
      return out;
    }

    // Quoted text over several lines folds like plain text.
    function quoted(pos, each) {
      var start = pos.l + pos.line;
      var out = "";
      for (;;) {
        var s = pos.lines[pos.l];
        if (pos.c >= s.length) {
          var blanks = 0;
          out = out.replace(/[ \t]+$/, "");
          do {
            if (++pos.l >= pos.lines.length) throw problem(start, "This quote is never closed.");
            if (/^\s*$/.test(pos.lines[pos.l])) blanks++; else break;
          } while (true);
          pos.c = /^\s*/.exec(pos.lines[pos.l])[0].length;
          out += blanks ? new Array(blanks + 1).join("\n") : " ";
          continue;
        }
        var got = each(s, pos);
        if (got === null) return out;
        out += got;
      }
    }
    function single(pos) {
      return quoted(pos, function (s, p) {
        var ch = s.charAt(p.c++);
        if (ch !== "'") return ch;
        if (s.charAt(p.c) === "'") { p.c++; return "'"; }
        return null;
      });
    }
    function double(pos) {
      return quoted(pos, function (s, p) {
        var ch = s.charAt(p.c++);
        if (ch === "\"") return null;
        if (ch !== "\\") return ch;
        var e = s.charAt(p.c++);
        if (Object.prototype.hasOwnProperty.call(ESCAPES, e)) return ESCAPES[e];
        var size = { x: 2, u: 4, U: 8 }[e];
        var hex = size && s.substr(p.c, size);
        if (!size || !/^[0-9a-fA-F]+$/.test(hex) || hex.length !== size || parseInt(hex, 16) > 0x10ffff) {
          throw problem(p.l + p.line, "\\" + e + " is not a valid escape inside double quotes. Use single quotes to keep a backslash.");
        }
        p.c += size;
        return String.fromCodePoint(parseInt(hex, 16));
      });
    }

    while (i < lines.length && /^\s*(#|$)/.test(lines[i])) i++;
    if (i < lines.length && /^---\s*(\s#.*)?$/.test(lines[i])) i++;
    if (next() < 0) return str("", 0, true);
    var top = block(-1);
    if (next() >= 0) throw misaligned();
    return top;
  }

  // What plain text means: YAML 1.2, so yes, no and on are just words.
  function scalar(node) {
    var s = node.v;
    if (!node.plain) return s;
    if (/^(~|null|Null|NULL)?$/.test(s)) return null;
    if (/^(true|True|TRUE)$/.test(s)) return true;
    if (/^(false|False|FALSE)$/.test(s)) return false;
    var n = /^[-+]?(\.\d+|\d+(\.\d*)?)([eE][-+]?\d+)?$/.test(s) || /^0x[0-9a-fA-F]+$/.test(s) || /^0o[0-7]+$/.test(s) ? Number(s) : NaN;
    return isFinite(n) ? n : s;
  }

  function get(node, key) {
    if (!node || node.t !== "map") return null;
    for (var n = 0; n < node.entries.length; n++) if (node.entries[n].key === key) return node.entries[n].node;
    return null;
  }

  var api = { parse: parse, scalar: scalar, get: get };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.MatrixYaml = api;
})(typeof window === "object" ? window : globalThis);
