# Changelog
## 1.2.0 — 2026-12-12
### Added
- **`Md.diagram(language, renderer)`** — a fenced block whose language has a registered
  renderer becomes that renderer's output in a `<figure data-source="…">` instead of a
  `<pre>`. The kit draws nothing (lini's compiler is Rust/WASM and belongs to whoever
  has it); it owns the hook, the fallbacks and the source attribute. A renderer that
  throws or returns nothing leaves the code block in place.

### Fixed
- **A document whose last block is a closed fence came out mangled through
  `Md.stream()`**: the fence markers printed as text and the code as inline code
  (`<p>``<code>js…`), because `safeSplit` treated any tail after the last blank line as
  still-being-written. A closed fence is a finished block, with or without a blank line
  after it, and so is a document that is nothing but one fence. Found by the diagram
  tests, which stream a fenced block and check what comes out.

### Verified
- 137 assertions (123 before): the hook's fallbacks (no renderer, a throwing renderer,
  an empty result, unregistering, a non-function), the source attribute, other
  languages untouched, and the two stream cases that were broken.

## 1.1.0 — 2026-12-12
### Added
- `Md.fromHtml(html)` — HTML to Markdown. The kit owned the way out of markdown and not the
  way in, so every consumer that had to read a page grew its own half-parser. Headings,
  paragraphs, bold/italic/strike, links and images (an unsafe URL becomes text, never a link),
  nested lists, tables, blockquotes, fenced code with its language, entity decoding.
  `script`/`style`/`nav`/`footer`/forms/comments are dropped by tag.
- a document the scanner cannot follow comes back as text rather than as half a page.

### Verified
- 123 assertions (92 before): 31 new, each one a shape a half-parser gets wrong — a link
  label, a nested list, a table cell, a fence language, a tag inside a `script`.
- a round trip: `fromHtml(render(doc))` keeps the heading, the bold, the list, the quote and
  the fence, and is stable when run twice.

## 1.0.0 — 2026-11-09
### Added
- a Markdown parser written from scratch: headings, lists, tables, fenced code, quotes, task lists, alerts, footnotes
- `render`, `tokens`, `stream` with the reveal that holds back an incomplete tail
- HTML escaped by default, links sanitised

### Verified
- 92 assertions
- the Go source delegates to MyGo's renderer, so nothing was ported - the parser is new

PolyForm Noncommercial 1.0.0. (c) 2026 Dr Sohil Momin.
