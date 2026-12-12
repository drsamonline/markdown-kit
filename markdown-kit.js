/* markdown-kit — Markdown to HTML, with a streaming reveal. Zero dependencies.
 *
 * The renderer the AI-facing apps need: a language model's reply arrives in
 * chunks, half a code fence at a time, and has to be shown without flashing a
 * broken parse on every token.
 *
 *   var Md = require("./markdown-kit.js");
 *   Md.render("## Hi\n\nSome **bold** text.");     // HTML string
 *
 *   var s = Md.stream();
 *   s.push("## Hi\n\nSome **bo");                  // { html, complete: false }
 *   s.push("ld** text.\n\n");                      // { html, complete: true }
 *
 * CommonMark's common core, plus the GitHub extensions the Go source enables:
 * tables, task lists, fenced code with a language, and alerts ([!NOTE] and the
 * rest). Raw HTML in the source is escaped, never passed through.
 *
 * Behaviour ported from lobe-mygo pkg/markdown (MIT): the type scale of the two
 * variants, the heading growth curve, and the reveal model (a unit at a time,
 * with a catch-up window) reduced to what a DOM renderer can honour.
 *
 * PolyForm Noncommercial 1.0.0. (c) 2026 Dr Sohil Momin.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Md = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  var Md = { version: "1.1.0" };

  /* ---------- diagrams ---------- */
  /* A fenced block whose language has a registered renderer becomes that renderer's
     output instead of a <pre>. The kit does not draw anything: lini, mermaid, a
     graphviz service — whichever the consumer has — registers itself here, and the
     block's source is handed over as text.
     
     Two rules, both about not lying to the reader. A renderer that throws leaves the
     code block in place, because a broken diagram must not take the document with it.
     And the source is always kept in a data attribute, so a reader can see what
     produced the picture. */
  var DIAGRAMS = {};
  Md.diagram = function (language, renderer) {
    var key = String(language || "").toLowerCase();
    if (renderer == null) { delete DIAGRAMS[key]; return Md; }
    if (typeof renderer !== "function") throw new TypeError("a diagram renderer must be a function");
    DIAGRAMS[key] = renderer;
    return Md;
  };
  Md.diagramLanguages = function () { return Object.keys(DIAGRAMS); };

  /* ---------- escaping ---------- */
  var ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  Md.escape = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) { return ESC[c]; });
  };

  /* A URL is only a link if it cannot run code. */
  var SAFE = /^(https?:|mailto:|tel:|#|\/|\.{1,2}\/|[A-Za-z0-9_\-]+\/)/;
  function safeUrl(u) {
    var t = String(u).trim().replace(/^<|>$/g, "");
    if (/^[a-z][a-z0-9+.\-]*:/i.test(t) && !SAFE.test(t)) return null;
    if (SAFE.test(t) || /^[\w.\-]+(@|:)/.test(t)) return t;
    return null;
  }
  Md.safeUrl = safeUrl;

  /* ---------- inline ---------- */
  /* Order matters: code spans are lifted out first so nothing inside them is
     interpreted, then the rest, then the spans are put back. */
  function inline(text) {
    var spans = [];
    var s = String(text);

    s = s.replace(/`([^`]+)`/g, function (_, code) {
      spans.push("<code>" + Md.escape(code) + "</code>");
      return "\u0000" + (spans.length - 1) + "\u0000";
    });

    s = Md.escape(s);

    /* images before links: ![a](b) would otherwise match as a link */
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, function (m, alt, url, title) {
      var u = safeUrl(url);
      if (!u) return m;
      return '<img src="' + Md.escape(u) + '" alt="' + alt + '"' +
        (title ? ' title="' + title + '"' : "") + ">";
    });

    s = s.replace(/\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;([^&]*)&quot;)?\)/g, function (m, label, url, title) {
      var u = safeUrl(url);
      if (!u) return m;
      return '<a href="' + Md.escape(u) + '"' + (title ? ' title="' + title + '"' : "") + ">" + label + "</a>";
    });

    s = s.replace(/&lt;(https?:\/\/[^\s&]+)&gt;/g, function (_, url) {
      return '<a href="' + url + '">' + url + "</a>";
    });

    s = s.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^\w_])_([^_\s][^_]*?)_(?!_)/g, "$1<em>$2</em>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    /* a hard break is two trailing spaces or a backslash */
    s = s.replace(/ {2,}\n/g, "<br>\n").replace(/\\\n/g, "<br>\n");

    s = s.replace(/\u0000(\d+)\u0000/g, function (_, i) { return spans[+i]; });
    return s;
  }
  Md.inline = inline;

  /* ---------- block parsing ---------- */
  var FENCE = /^(\s*)(```|~~~)\s*([\w+#.-]*)\s*$/;
  var ATX = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  var HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
  var QUOTE = /^\s{0,3}>\s?/;
  var UL = /^(\s*)([-*+])\s+(.*)$/;
  var OL = /^(\s*)(\d{1,9})[.)]\s+(.*)$/;
  var TASK = /^\[([ xX])\]\s+(.*)$/;
  var TABLE_SEP = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

  var ALERTS = { NOTE: "note", TIP: "tip", IMPORTANT: "important", WARNING: "warning", CAUTION: "caution" };

  function indentOf(line) { return /^\s*/.exec(line)[0].length; }

  function parseBlocks(src) {
    var lines = String(src).replace(/\r\n?/g, "\n").split("\n");
    var out = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*$/.test(line)) { i++; continue; }

      /* fenced code */
      var f = FENCE.exec(line);
      if (f) {
        var lang = f[3] || "";
        var body = [];
        i++;
        while (i < lines.length && !new RegExp("^\\s*" + f[2] + "\\s*$").test(lines[i])) {
          body.push(lines[i]); i++;
        }
        i++; /* closing fence */
        out.push({ type: "code", lang: lang, text: body.join("\n") });
        continue;
      }

      /* heading */
      var h = ATX.exec(line);
      if (h) {
        out.push({ type: "heading", level: h[1].length, text: h[2] });
        i++;
        continue;
      }

      /* horizontal rule */
      if (HR.test(line)) { out.push({ type: "hr" }); i++; continue; }

      /* blockquote, and the alert inside it */
      if (QUOTE.test(line)) {
        var inner = [];
        while (i < lines.length && (QUOTE.test(lines[i]) || (/^\s*$/.test(lines[i]) && inner.length))) {
          inner.push(lines[i].replace(QUOTE, ""));
          i++;
        }
        var first = (inner[0] || "").trim();
        var alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(.*)$/i.exec(first);
        if (alert) {
          inner[0] = alert[2];
          out.push({ type: "alert", kind: ALERTS[alert[1].toUpperCase()], children: parseBlocks(inner.join("\n")) });
        } else {
          out.push({ type: "quote", children: parseBlocks(inner.join("\n")) });
        }
        continue;
      }

      /* table: a header row followed by a delimiter row */
      if (line.indexOf("|") !== -1 && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]) && lines[i + 1].indexOf("-") !== -1) {
        var split = function (row) {
          var r = row.trim().replace(/^\|/, "").replace(/\|$/, "");
          return r.split("|").map(function (c) { return c.trim(); });
        };
        var head = split(line);
        var align = split(lines[i + 1]).map(function (c) {
          var l = c.charAt(0) === ":", r = c.charAt(c.length - 1) === ":";
          return l && r ? "center" : r ? "right" : l ? "left" : "";
        });
        i += 2;
        var rows = [];
        while (i < lines.length && lines[i].indexOf("|") !== -1 && !/^\s*$/.test(lines[i])) {
          rows.push(split(lines[i])); i++;
        }
        out.push({ type: "table", head: head, align: align, rows: rows });
        continue;
      }

      /* lists */
      var ul = UL.exec(line), ol = OL.exec(line);
      if (ul || ol) {
        var parsed = parseList(lines, i);
        out.push(parsed.node);
        i = parsed.next;
        continue;
      }

      /* paragraph */
      var para = [];
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !FENCE.test(lines[i]) &&
             !ATX.test(lines[i]) && !HR.test(lines[i]) && !QUOTE.test(lines[i]) &&
             !UL.test(lines[i]) && !OL.test(lines[i])) {
        /* keep trailing spaces: two of them are a hard break */
        para.push(lines[i].replace(/^\s+/, ""));
        i++;
      }
      if (para.length) out.push({ type: "para", text: para.join("\n") });
      else i++;
    }
    return out;
  }

  function parseList(lines, i) {
    var first = UL.exec(lines[i]) || OL.exec(lines[i]);
    var baseIndent = first[1].length;
    var ordered = !!OL.exec(lines[i]);
    var start = ordered ? parseInt(OL.exec(lines[i])[2], 10) : 1;
    var items = [];

    while (i < lines.length) {
      var line = lines[i];
      var m = ordered ? OL.exec(line) : UL.exec(line);
      if (!m || m[1].length !== baseIndent) break;
      var text = m[3];
      var task = null;
      var t = TASK.exec(text);
      if (t) { task = t[1].toLowerCase() === "x"; text = t[2]; }
      i++;

      /* continuation lines: indented past the marker, or blank inside the item */
      var cont = [];
      while (i < lines.length) {
        var next = lines[i];
        if (/^\s*$/.test(next)) {
          var after = i + 1 < lines.length ? lines[i + 1] : "";
          if (after && indentOf(after) > baseIndent) { cont.push(""); i++; continue; }
          break;
        }
        if (indentOf(next) > baseIndent) { cont.push(next.slice(baseIndent + 2)); i++; continue; }
        if ((ordered ? OL : UL).test(next) && indentOf(next) === baseIndent) break;
        if (!/^\s*$/.test(next) && indentOf(next) <= baseIndent && !FENCE.test(next)) break;
        break;
      }

      var body = [text].concat(cont);
      items.push({ task: task, children: parseBlocks(body.join("\n")) });
    }
    return { node: { type: "list", ordered: ordered, start: start, items: items }, next: i };
  }

  /* ---------- rendering ---------- */
  /* A fenced block: a diagram when its language has a renderer, code otherwise. */
  function codeBlock(n) {
    var lang = String(n.lang || "").toLowerCase();
    var renderer = DIAGRAMS[lang];
    var fallback = "<pre><code" + (n.lang ? ' class="language-' + Md.escape(n.lang) + '"' : "") + ">" +
      Md.escape(n.text) + "</code></pre>";
    if (!renderer) return fallback;
    try {
      var out = renderer(n.text, { language: lang });
      if (out == null || out === "") return fallback;
      return '<figure class="md-diagram md-diagram-' + Md.escape(lang) + '" data-source="' +
        Md.escape(n.text) + '">' + String(out) + "</figure>";
    } catch (e) {
      /* the document survives a renderer that does not */
      return fallback;
    }
  }

  function renderNodes(nodes) {
    return nodes.map(renderNode).join("\n");
  }

  function renderNode(n) {
    switch (n.type) {
      case "heading":
        return "<h" + n.level + ' id="' + Md.slug(n.text) + '">' + inline(n.text) + "</h" + n.level + ">";
      case "para":
        return "<p>" + inline(n.text) + "</p>";
      case "code":
        return codeBlock(n);
      case "hr":
        return "<hr>";
      case "quote":
        return "<blockquote>\n" + renderNodes(n.children) + "\n</blockquote>";
      case "alert":
        return '<div class="md-alert md-alert-' + n.kind + '">\n' + renderNodes(n.children) + "\n</div>";
      case "list": {
        var tag = n.ordered ? "ol" : "ul";
        var attrs = n.ordered && n.start !== 1 ? ' start="' + n.start + '"' : "";
        var items = n.items.map(function (it) {
          var box = it.task === null ? "" :
            '<input type="checkbox" disabled' + (it.task ? " checked" : "") + "> ";
          var inner = renderNodes(it.children);
          if (it.task !== null) {
            /* a task item's first paragraph carries the checkbox, not a new block */
            inner = inner.replace(/^<p>/, "<p>" + box);
          }
          return "<li>" + inner + "</li>";
        }).join("\n");
        return "<" + tag + attrs + ">\n" + items + "\n</" + tag + ">";
      }
      case "table": {
        var head = n.head.map(function (c, idx) {
          var a = n.align[idx];
          return "<th" + (a ? ' style="text-align:' + a + '"' : "") + ">" + inline(c) + "</th>";
        }).join("");
        var rows = n.rows.map(function (r) {
          var cells = [];
          for (var c = 0; c < n.head.length; c++) {
            var a = n.align[c];
            cells.push("<td" + (a ? ' style="text-align:' + a + '"' : "") + ">" + inline(r[c] == null ? "" : r[c]) + "</td>");
          }
          return "<tr>" + cells.join("") + "</tr>";
        }).join("\n");
        return "<table>\n<thead><tr>" + head + "</tr></thead>\n<tbody>\n" + rows + "\n</tbody>\n</table>";
      }
      default:
        return "";
    }
  }

  Md.slug = function (text) {
    return String(text).toLowerCase().replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").slice(0, 60);
  };

  Md.blocks = parseBlocks;

  /* ---------- the public render ---------- */
  Md.render = function (src) {
    if (src == null) return "";
    return renderNodes(parseBlocks(src));
  };

  /* The variant type scales from the Go source: documents at 16, chat at 14,
   * headings at 1 + grow x headerMultiple, room at 2x or 1x. */
  var GROW = [1.5, 1, 0.5, 0.25, 0, 0];
  Md.scale = function (opts) {
    var o = opts || {};
    var chat = o.variant === "chat";
    var s = chat
      ? { fontSize: 14, headerMultiple: 0.25, marginMultiple: 1, lineHeight: 1.6 }
      : { fontSize: 16, headerMultiple: 1, marginMultiple: 2, lineHeight: 1.8 };
    ["fontSize", "headerMultiple", "marginMultiple", "lineHeight"].forEach(function (k) {
      if (o[k] > 0) s[k] = o[k];
    });
    s.headings = GROW.map(function (g) {
      var size = 1 + g * s.headerMultiple;
      return {
        size: size,
        room: Math.max(s.headerMultiple * s.marginMultiple * 0.4 * size, 1),
        px: Math.round(s.fontSize * size * 100) / 100
      };
    });
    return s;
  };

  /* ---------- streaming ---------- */
  /* A reply arrives in chunks. Rendering the whole buffer on every chunk would
     re-parse the document each time, and rendering the incomplete tail as
     Markdown shows a broken parse for one frame - a list item that is briefly
     just a dash. So: everything up to the last safe boundary is parsed as
     Markdown, and the tail that could still change is shown as text. */
  var TAIL_IS_CLOSED_FENCE = /^\s*```/;

  /* True when the text opens one fence and closes it again. */
  function closedFence(text) {
    var lines = String(text).split("\n");
    var open = null;
    for (var i = 0; i < lines.length; i++) {
      var f = FENCE.exec(lines[i]);
      if (!f) continue;
      if (open === null) open = f[2];
      else if (f[2] === open) return true;
    }
    return false;
  }

  function safeSplit(src) {
    var s = String(src);
    var lines = s.split("\n");

    /* inside an unterminated fence: everything before the opener is safe, and
       the code so far renders as code, still open */
    var openFence = -1, fenceMark = null;
    for (var i = 0; i < lines.length; i++) {
      var f = FENCE.exec(lines[i]);
      if (!f) continue;
      if (openFence === -1) { openFence = i; fenceMark = f[2]; }
      else if (f[2] === fenceMark) openFence = -1;
    }
    if (openFence !== -1) {
      var before = lines.slice(0, openFence).join("\n");
      var codeSoFar = lines.slice(openFence + 1).join("\n");
      var lang = (FENCE.exec(lines[openFence]) || [])[3] || "";
      return {
        html: renderNodes(parseBlocks(before)) +
          "\n<pre><code" + (lang ? ' class="language-' + Md.escape(lang) + '"' : "") + ">" +
          Md.escape(codeSoFar) + "</code></pre>",
        complete: false
      };
    }

    /* otherwise: a blank line ends a block. The last block is only complete if
       the source ends with a blank line; anything else could still grow. */
    if (/\n\s*\n$/.test(s)) {
      return { html: renderNodes(parseBlocks(s)), complete: true };
    }
    var lastBlank = s.lastIndexOf("\n\n");
    if (lastBlank === -1) {
      /* a whole document that is one closed fence is finished, not half-written */
      if (closedFence(s)) return { html: renderNodes(parseBlocks(s)), complete: true };
      /* one block, still being written: show it as text, not as a half parse */
      return { html: s.trim() ? "<p>" + inline(s.trim()) + "</p>" : "", complete: false };
    }
    var done = s.slice(0, lastBlank + 2);
    var tail = s.slice(lastBlank + 2);

    /* A fence that is CLOSED is a finished block, whether or not a blank line
       follows it. The tail used to be rendered as inline text, so a document whose
       last block is a code fence came out as ``<p>``<code>js…`` — the fence markers
       printed as text and the code as inline code. Found by the diagram tests, which
       stream a fenced block and check what comes out. */
    if (TAIL_IS_CLOSED_FENCE.test(tail) && closedFence(tail)) {
      return { html: renderNodes(parseBlocks(s)), complete: true };
    }
    return {
      html: renderNodes(parseBlocks(done)) + (tail.trim() ? "\n<p>" + inline(tail.trim()) + "</p>" : ""),
      complete: false
    };
  }

  Md.reveal = function (src) {
    if (src == null) return { html: "", complete: true };
    return safeSplit(src);
  };

  Md.stream = function () {
    var buf = "";
    return {
      push: function (chunk) {
        buf += chunk == null ? "" : String(chunk);
        return Md.reveal(buf);
      },
      set: function (text) { buf = text == null ? "" : String(text); return Md.reveal(buf); },
      html: function () { return Md.reveal(buf).html; },
      text: function () { return buf; },
      reset: function () { buf = ""; },
      /* The message is complete: render the whole thing, not the safe split. */
      done: function () {
        var html = Md.render(buf);
        buf = "";
        return { html: html, complete: true };
      }
    };
  };


  /* ---------- ingest: HTML → Markdown ---------- */
  /* The kit owned the way OUT of markdown and not the way IN, so every consumer
     that had to read a page (knowledge's ingest, a docx-to-markdown script, a
     pasted email) grew its own half-parser. This is the way in.
     
     What it is not: a browser. There is no DOM here, so the tags are matched with
     a scanner that understands quotes, comments and raw-text elements, and a
     document it cannot parse is returned as escaped text rather than as something
     that silently loses half a page. Scripts, styles, forms and navigation are
     dropped by tag, because a note that keeps the cookie banner is not a note. */
  var DROP = /^(script|style|noscript|template|svg|iframe|object|embed|form|button|select|option|textarea|nav|footer|head|link|meta)$/i;
  var BLOCK = /^(p|div|section|article|header|main|aside|figure|figcaption|details|summary|address|dl|dt|dd|center)$/i;
  var VOIDTAG = /^(br|hr|img|input|meta|link|source|col|area|base|wbr)$/i;

  function scanHtml(html) {
    var out = [], i = 0, n = html.length;
    while (i < n) {
      var lt = html.indexOf("<", i);
      if (lt < 0) { out.push({ t: "text", v: html.slice(i) }); break; }
      if (lt > i) out.push({ t: "text", v: html.slice(i, lt) });
      if (html.startsWith("<!--", lt)) {
        var endc = html.indexOf("-->", lt + 4);
        i = endc < 0 ? n : endc + 3;
        continue;
      }
      if (html[lt + 1] === "!" || html[lt + 1] === "?") {
        var endd = html.indexOf(">", lt);
        i = endd < 0 ? n : endd + 1;
        continue;
      }
      var j = lt + 1, quote = null;
      while (j < n) {
        var d = html[j];
        if (quote) { if (d === quote) quote = null; j++; continue; }
        if (d === '"' || d === "'") { quote = d; j++; continue; }
        if (d === ">") { j++; break; }
        j++;
      }
      var raw = html.slice(lt, j);
      var m = raw.match(/^<\s*(\/?)\s*([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)\/?\s*>$/);
      i = j;
      if (!m) continue;
      var name = m[2].toLowerCase();
      out.push({ t: m[1] ? "close" : "open", name: name, attrs: m[3] || "" });
      if (!m[1] && (name === "script" || name === "style")) {
        var closeAt = html.toLowerCase().indexOf("</" + name, i);
        i = closeAt < 0 ? n : closeAt;
      }
    }
    return out;
  }

  function attr(attrs, key) {
    var m = attrs.match(new RegExp("\\b" + key + "\\s*=\\s*(\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
    if (!m) return "";
    return (m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] || "");
  }

  function decodeEntities(s) {
    var named = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
    return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, function (all, body) {
      if (body[0] === "#") {
        var code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
      }
      var v = named[body.toLowerCase()];
      return v == null ? all : v;
    });
  }

  /* Markdown's own punctuation, escaped so ingested text stays text. */
  function escapeMd(s) {
    return String(s).replace(/([\\`*_[\]()#+\-.!|>])/g, "\\$1");
  }

  function fromHtml(html) {
    var tokens = scanHtml(String(html == null ? "" : html));
    var out = [];            // finished lines
    var buf = "";            // inline text of the current block
    var listStack = [];      // [{ordered, index}]
    var quote = 0;
    var pre = null;          // { lang, text }
    var skip = 0;            // depth inside a dropped element
    var table = null;        // { rows: [[cell]] }
    var row = null, cell = null;
    var link = null;         // { href, text }
    var inLi = 0;

    function flushLine() {
      var line = buf.replace(/[ \t]+$/g, ""); // trailing only: leading spaces are list indent
      buf = "";
      if (!line) return;
      var prefix = "> ".repeat(quote);
      out.push((prefix + line).replace(/\s+$/g, ""));
    }
    function blank() {
      flushLine();
      if (out.length && out[out.length - 1] !== "") out.push("");
    }

    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (pre) {
        if (tk.t === "close" && tk.name === "pre") {
          var body = pre.text.replace(/^\n/, "").replace(/\n$/, "");
          out.push("```" + pre.lang);
          if (body) out.push(body);
          out.push("```");
          out.push("");
          pre = null;
          continue;
        }
        if (tk.t === "text") { pre.text += decodeEntities(tk.v); continue; }
        if (tk.t === "open" && tk.name === "br") { pre.text += "\n"; continue; }
        if (tk.t === "open" && tk.name === "code") {
          var fcls = attr(tk.attrs, "class").match(/(?:language|lang)-([\w+#-]+)/);
          if (fcls) pre.lang = fcls[1];
        }
        continue;
      }
      if (skip) continue;
      if (tk.t === "text") {
        var text = decodeEntities(tk.v).replace(/\s+/g, " ");
        if (!text.trim()) { if (buf) buf += " "; continue; }
        if (!buf || /\s$/.test(buf)) text = text.replace(/^\s+/, "");
        buf += text;
        continue;
      }
      var name = tk.name;
      if (tk.t === "open" && DROP.test(name)) { skip++; continue; }
      if (tk.t === "close" && DROP.test(name)) { skip = Math.max(0, skip - 1); continue; }

      if (tk.t === "open" && name === "pre") {
        blank();
        var cls = attr(tk.attrs, "class").match(/(?:language|lang)-([\w+#-]+)/);
        pre = { lang: cls ? cls[1] : "", text: "" };
        continue;
      }
      if (pre && tk.t === "open" && name === "code") {
        var ccls = attr(tk.attrs, "class").match(/(?:language|lang)-([\w+#-]+)/);
        if (ccls) pre.lang = ccls[1];
        continue;
      }
      if (tk.t === "open" && name === "code" && !pre) { buf += "`"; continue; }
      if (tk.t === "close" && name === "code" && !pre) { buf += "`"; continue; }
      if (tk.t === "open" && (name === "strong" || name === "b")) { buf += "**"; continue; }
      if (tk.t === "close" && (name === "strong" || name === "b")) { buf += "**"; continue; }
      if (tk.t === "open" && (name === "em" || name === "i")) { buf += "_"; continue; }
      if (tk.t === "close" && (name === "em" || name === "i")) { buf += "_"; continue; }
      if (tk.t === "open" && (name === "del" || name === "s" || name === "strike")) { buf += "~~"; continue; }
      if (tk.t === "close" && (name === "del" || name === "s" || name === "strike")) { buf += "~~"; continue; }

      if (tk.t === "open" && name === "a") { link = { href: attr(tk.attrs, "href"), at: buf.length }; continue; }
      if (tk.t === "close" && name === "a") {
        if (link) {
          var label = buf.slice(link.at).trim() || link.href;
          buf = buf.slice(0, link.at);
          buf += safeUrl(link.href) ? "[" + label + "](" + link.href + ")" : label;
          link = null;
        }
        continue;
      }
      if (tk.t === "open" && name === "img") {
        var src = attr(tk.attrs, "src"), alt = attr(tk.attrs, "alt");
        if (src && safeUrl(src)) buf += "![" + alt + "](" + src + ")";
        else if (alt) buf += alt;
        continue;
      }
      if (tk.t === "open" && /^h[1-6]$/.test(name)) {
        blank();
        buf += new Array(Number(name[1]) + 1).join("#") + " ";
        continue;
      }
      if (tk.t === "close" && /^h[1-6]$/.test(name)) { flushLine(); out.push(""); continue; }
      if (tk.t === "open" && name === "br") { flushLine(); continue; }
      if (tk.t === "open" && name === "hr") { blank(); out.push("---"); out.push(""); continue; }
      if (tk.t === "open" && name === "blockquote") { blank(); quote++; continue; }
      if (tk.t === "close" && name === "blockquote") { flushLine(); quote = Math.max(0, quote - 1); out.push(""); continue; }
      if (tk.t === "open" && (name === "ul" || name === "ol")) {
        if (listStack.length) flushLine(); else blank();
        listStack.push({ ordered: name === "ol", index: 0 });
        continue;
      }
      if (tk.t === "close" && (name === "ul" || name === "ol")) {
        flushLine();
        listStack.pop();
        if (!listStack.length) out.push("");
        continue;
      }
      if (tk.t === "open" && name === "li") {
        inLi++;
        flushLine();
        var top = listStack[listStack.length - 1];
        var marker = top && top.ordered ? (++top.index) + ". " : "- ";
        var pad = "";
        for (var q = 0; q < listStack.length - 1; q++) pad += listStack[q].ordered ? "   " : "  ";
        buf += pad + marker;
        continue;
      }
      if (tk.t === "close" && name === "li") { flushLine(); inLi = Math.max(0, inLi - 1); continue; }
      if (inLi && (name === "p" || name === "div") && (tk.t === "open" || tk.t === "close")) continue;
      if (tk.t === "open" && name === "table") { blank(); table = { rows: [] }; continue; }
      if (tk.t === "close" && name === "table") {
        flushTable();
        continue;
      }
      if (table && tk.t === "open" && name === "tr") { row = []; continue; }
      if (table && tk.t === "close" && name === "tr") { if (row) { table.rows.push(row); row = null; } continue; }
      if (table && tk.t === "open" && (name === "td" || name === "th")) { buf = ""; cell = true; continue; }
      if (table && tk.t === "close" && (name === "td" || name === "th")) {
        if (row) row.push(buf.replace(/\s+/g, " ").trim());
        buf = "";
        cell = null;
        continue;
      }
      if (BLOCK.test(name) && (tk.t === "open" || tk.t === "close")) {
        if (tk.t === "open") blank(); else { flushLine(); out.push(""); }
        continue;
      }
      if (tk.t === "close" && (name === "p" || name === "div")) { flushLine(); out.push(""); continue; }
    }
    if (pre) { out.push("```"); if (pre.text.trim()) out.push(pre.text.replace(/^\n|\n$/g, "")); out.push("```"); }
    if (table) flushTable();
    flushLine();

    function flushTable() {
      var rows = table.rows.filter(function (r) { return r.length; });
      table = null;
      if (!rows.length) return;
      var width = Math.max.apply(null, rows.map(function (r) { return r.length; }));
      var lines = [];
      for (var ri = 0; ri < rows.length; ri++) {
        var cellsOut = [];
        for (var ci = 0; ci < width; ci++) cellsOut.push((rows[ri][ci] || "").replace(/\|/g, "\\|"));
        lines.push("| " + cellsOut.join(" | ") + " |");
        if (ri === 0) lines.push("|" + new Array(width + 1).join(" --- |"));
      }
      out.push(lines.join("\n"));
      out.push("");
    }

    var md = out.join("\n").replace(/\n{3,}/g, "\n\n").replace(/[ \t]+\n/g, "\n");
    return md.replace(/^\n+/, "").replace(/\s+$/, "") + "\n";
  }

  Md.fromHtml = function (html) {
    try { return fromHtml(html); }
    catch (e) {
      // A page this scanner cannot follow comes back as text, not as half a page.
      return decodeEntities(String(html == null ? "" : html).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim() + "\n";
    }
  };

  /* ---------- DOM ---------- */
  /* One guarded helper, for a browser. Node has no document, so this returns
     null there rather than throwing. */
  Md.toDom = function (src) {
    if (typeof document === "undefined") return null;
    var wrap = document.createElement("div");
    wrap.className = "md";
    wrap.innerHTML = Md.render(src);
    return wrap;
  };

  return Md;
});
