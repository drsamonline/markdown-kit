# Diagram blocks: what the hook does, and what lini would add

**Recorded 2026-12-17 by the integration plan (P3-03). Owner: DR SOHIL MOMIN.**
**Status: the hook ships; lini is not adopted yet, and the reason is a compiler.**

## What is here already

`Md.diagram(language, renderer)` (P1-10) turns a fenced block into whatever the renderer returns,
inside `<figure data-source="…">`, with the source kept and a throwing or empty renderer falling
back to the code block. **The kit owns the hook, not the renderer** — deliberately, because a
document kit that hard-codes a diagram compiler is a document kit with a Rust build dependency.

```js
Md.diagram("lini", (src) => Lini.compile(src));   // whoever has the compiler registers it
```

## What lini is, and why it is not adopted yet

lini ([monfa-red/lini](https://github.com/monfa-red/lini)) is the fleet's chosen diagram
language. Its compiler is **Rust, built to WebAssembly**, and it is vendored in `collection1`
rather than installed as a package.

Three consequences, all of them the same consequence:

| Where lini would be used | What blocks it |
|---|---|
| **markdown-kit** (this repo) | a WASM build to ship beside the kit; the hook exists, the artifact does not |
| **diagram-kit** | the kit renders four kinds itself, in JavaScript, with 84 assertions. lini would be a *fifth* renderer, or a replacement — that is a decision with a measurement attached, not a swap |
| **docs and knowledge** | every consumer needs the same WASM build, so the first one to carry it sets the pattern |

**And the honest part:** a WASM compiler in a browser is a real download. "lini adopted
fleet-wide" is therefore not one decision, it is five decisions about five consumers' budgets,
and the fleet's rule is that a budget gets measured before it gets claimed.

## What would make this real

1. **A measured artifact**: the compressed size of lini's WASM build, and the time to compile
   the diagram in `docs/` that is hardest to lay out. Both numbers, published.
2. **One consumer carries it first** — most likely `knowledge`, where a note's diagram is worth
   a download because the note is the artefact.
3. **The hook stays the contract.** Whatever lini's API becomes, `Md.diagram` does not change:
   a renderer is a function from source to string, and a throwing renderer falls back to the
   code block. That is what keeps this kit usable by consumers that never adopt lini.

## What this repo does not do

It does not bundle lini, and it will not until the two numbers above exist. A document kit that
grows a Rust toolchain to draw a box is a document kit that stopped being one file.

## Done when

- lini's WASM build is measured and the numbers are in this file.
- One consumer renders a `lini` fenced block end to end, with the fallback tested by giving it a
  renderer that throws.
- `docs/` in at least two repositories carry a lini diagram, drawn from source in the repository.
