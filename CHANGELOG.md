# Changelog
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
